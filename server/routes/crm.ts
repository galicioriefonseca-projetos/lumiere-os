import { whatsappAutoSendBlocked } from "../lumi/usageAlerts.js";
import { Router, Request, Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { getAdminDb, isFirebaseAdminCredentialError } from "../shared/firebaseAdmin.js";
import { resolvePlatformAdmin, verifyIdToken } from "../shared/auth.js";
import { adminLimiter, aiLimiter } from "../middleware/rateLimiter.js";
import { formatBrazilPhoneE164 } from "../services/crmWebhookSync.js";
import {
  decryptSecret,
  downloadCloudMedia,
  sendCloudMessage,
  sendCloudText,
  uploadCloudMedia,
  WHATSAPP_SEND_MEDIA,
} from "../whatsapp/cloudApi.js";
import { extractJson } from "../lumi/claudeClient.js";
import { lumiErrorResponse, runLumi } from "../lumi/runLumi.js";
import {
  cancelOutgoingReservation,
  isWhatsAppMessageLimitReached,
  tryReserveOutgoing,
} from "../whatsapp/usageCounter.js";
import { attendantStats, decideAttendantReply, discardLumiDraft, loadAttendantSettings, sendLumiDraft } from "../lumi/autoAttendant.js";

const router = Router();

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const FRONT_DESK_ROLES = new Set([
  "owner",
  "admin",
  "manager",
  "receptionist",
  "attendant",
  "platform_admin",
]);

function phoneTail(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-8) : digits;
}

async function authorizeSalon(req: Request, salonId: string) {
  const decoded = await verifyIdToken(req);
  const adminDb = getAdminDb();

  if (!SAFE_ID_REGEX.test(salonId)) {
    throw { status: 400, message: "salonId inválido." };
  }

  const salonSnap = await adminDb.doc(`salons/${salonId}`).get();
  if (!salonSnap.exists) {
    throw { status: 404, message: "Salão não encontrado." };
  }

  const isPlatform = await resolvePlatformAdmin(decoded, adminDb);
  if (isPlatform) {
    return { adminDb, uid: decoded.uid, role: "platform_admin", salonData: salonSnap.data() };
  }

  if (salonSnap.data()?.ownerId === decoded.uid) {
    return { adminDb, uid: decoded.uid, role: "owner", salonData: salonSnap.data() };
  }

  const userSnap = await adminDb.doc(`users/${decoded.uid}`).get();
  const uData = userSnap.data();
  if (
    uData?.salonId === salonId &&
    uData?.accessBlocked !== true &&
    (FRONT_DESK_ROLES.has(String(uData?.role || "").toLowerCase()) || (uData?.permissions || {}).area_crm === true)
  ) {
    return { adminDb, uid: decoded.uid, role: String(uData.role), salonData: salonSnap.data() };
  }

  throw { status: 403, message: "Sem permissão operacional para acessar o CRM deste salão." };
}

async function sendWhatsAppCloudText(
  phoneNumberId: string,
  storedAccessToken: string,
  toPhone: string,
  textBody: string
): Promise<{ ok: boolean; waMessageId?: string; error?: string; errorCode?: number }> {
  const accessToken = decryptSecret(storedAccessToken);
  if (!accessToken) {
    return { ok: false, error: "Token do WhatsApp ilegível no servidor. Salve o token novamente." };
  }
  return sendCloudText(phoneNumberId, accessToken, toPhone, textBody);
}

// =====================================================
// 1. SEND MESSAGE VIA CLOUD API OR LINK + SLA TRACKING
// =====================================================

const sendMessageSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  conversationId: z.string().regex(SAFE_ID_REGEX),
  body: z.string().min(1).max(4000),
  attendantId: z.string().optional(),
  attendantName: z.string().optional(),
  useSignature: z.boolean().optional(),
  senderType: z.enum(["attendant", "ai"]).optional(),
});

router.post("/messages/send", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Payload inválido.", details: parsed.error.flatten() });
    }

    const { salonId, conversationId, body, attendantId, attendantName, useSignature, senderType } =
      parsed.data;

    const { adminDb, uid } = await authorizeSalon(req, salonId);
    const convRef = adminDb.doc(`salons/${salonId}/crmConversations/${conversationId}`);
    const convSnap = await convRef.get();
    if (!convSnap.exists) {
      return res.status(404).json({ error: "Conversa não encontrada." });
    }
    const convData = convSnap.data() || {};

    const cleanPhone = formatBrazilPhoneE164(String(convData.clientPhone || ""));
    const finalSenderType = senderType || "attendant";
    const resolvedName = attendantName?.trim() || "Equipe";
    const formattedBody =
      useSignature && finalSenderType === "attendant"
        ? `*${resolvedName}:*\n${body.trim()}`
        : body.trim();

    let sentViaCloudApi = false;
    let waMessageId: string | undefined;
    let cloudApiError: string | undefined;

    const waSnap = await adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get();
    const waConfig = waSnap.exists ? waSnap.data() : null;
    if (waConfig?.enabled && waConfig?.phoneNumberId && waConfig?.accessToken && cleanPhone) {
      // Limite de mensagens do mês definido pela proprietária: confere e já conta o envio.
      const { reservation, limitError } = await tryReserveOutgoing(salonId, "service");
      if (limitError) {
        return res.status(402).json({ code: limitError.code, error: limitError.message, limit: limitError.limit });
      }
      const cloudRes = await sendWhatsAppCloudText(
        String(waConfig.phoneNumberId),
        String(waConfig.accessToken),
        cleanPhone,
        formattedBody
      );
      if (!cloudRes.ok && reservation) await cancelOutgoingReservation(salonId, reservation);
      sentViaCloudApi = cloudRes.ok;
      waMessageId = cloudRes.waMessageId;
      cloudApiError = cloudRes.error;
    }

    const now = Date.now();
    const msgRef = adminDb
      .collection(`salons/${salonId}/crmConversations/${conversationId}/messages`)
      .doc();

    await msgRef.set({
      id: msgRef.id,
      conversationId,
      direction: "outbound",
      senderType: finalSenderType,
      senderId: attendantId || uid,
      senderName: finalSenderType === "ai" ? "Lumi IA" : resolvedName,
      body: formattedBody,
      mediaType: "text",
      deliveryStatus: sentViaCloudApi ? "sent" : "queued",
      ...(waMessageId ? { waMessageId } : {}),
      ...(cloudApiError ? { deliveryError: cloudApiError } : {}),
      createdAt: now,
    });

    if (waMessageId) {
      await adminDb
        .doc(`salons/${salonId}/whatsappMessages/${waMessageId}`)
        .set({
          waMessageId,
          kind: "crm_reply",
          sentWith: "text",
          conversationId,
          crmMessageId: msgRef.id,
          toPhone: cleanPhone,
          status: "accepted",
          createdAt: now,
          updatedAt: now,
        })
        .catch(() => null);
    }

    // Compute SLA firstResponseMs if this is the first response after lastInboundAt
    const firstResponseMs =
      !convData.firstResponseAt && convData.lastInboundAt
        ? Math.max(1000, now - Number(convData.lastInboundAt))
        : Number(convData.firstResponseMs || 0);

    await convRef.set(
      {
        status: "in_service",
        handlingMode: finalSenderType === "ai" ? "ai" : "human",
        // Quem respondeu à mão: o rascunho da Lumi para esta conversa perde o sentido
        lumiDraft: null,
        assignedAttendantId: convData.assignedAttendantId || attendantId || uid,
        assignedAttendantName: convData.assignedAttendantName || resolvedName,
        unreadCount: 0,
        lastMessageText: body.trim().slice(0, 500),
        lastMessageAt: now,
        lastMessageDirection: "outbound",
        ...(convData.firstResponseAt ? {} : { firstResponseAt: now, firstResponseMs }),
        updatedAt: now,
      },
      { merge: true }
    );

    if (convData.opportunityId) {
      const oppRef = adminDb.doc(
        `salons/${salonId}/crmOpportunities/${String(convData.opportunityId)}`
      );
      const oppSnap = await oppRef.get();
      const oppStage = oppSnap.data()?.stage;
      await oppRef.set(
        {
          waitingSince: 0,
          ...(oppStage === "awaiting_reply" ? { stage: "in_service" } : {}),
          updatedAt: now,
        },
        { merge: true }
      );
    }

    const waLink = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(formattedBody)}`
      : "";

    return res.json({
      success: true,
      mode: sentViaCloudApi ? "whatsapp_cloud" : "wa_link",
      sentViaCloudApi,
      waLink,
      cloudApiError,
    });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) {
      return res.status(503).json({
        code: "ADMIN_UNAVAILABLE",
        error: "Firebase Admin indisponível no sandbox local.",
      });
    }
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : (err as { message?: string })?.message || "Erro ao enviar mensagem.";
    return res.status(status).json({ error: message });
  }
});

// =====================================================
// 1b. MÍDIA: ver/ouvir o que a cliente mandou e enviar foto, PDF ou áudio
// =====================================================

const mediaQuerySchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  conversationId: z.string().regex(SAFE_ID_REGEX),
  messageId: z.string().regex(SAFE_ID_REGEX),
});

/** Baixa da Meta a mídia de uma mensagem. Só a recepção e a gestão (o CRM) acessam. */
router.get("/media", adminLimiter, async (req: Request, res: Response) => {
  const parsed = mediaQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Parâmetros inválidos." });
  const { salonId, conversationId, messageId } = parsed.data;
  try {
    const { adminDb } = await authorizeSalon(req, salonId);
    const [msgSnap, waSnap] = await Promise.all([
      adminDb.doc(`salons/${salonId}/crmConversations/${conversationId}/messages/${messageId}`).get(),
      adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get(),
    ]);
    const mediaId = String(msgSnap.data()?.mediaId || "");
    if (!mediaId) return res.status(404).json({ error: "Esta mensagem não tem arquivo." });
    const token = decryptSecret(String(waSnap.data()?.accessToken || ""));
    if (!token) return res.status(503).json({ error: "WhatsApp não configurado neste salão." });
    const media = await downloadCloudMedia(mediaId, token);
    if (media.ok === false) return res.status(media.status).json({ error: media.error });
    res.setHeader("Content-Type", media.mimeType);
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.status(200).send(media.bytes);
  } catch (err: unknown) {
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    const message = (err as { message?: string })?.message || "Erro ao abrir o arquivo.";
    return res.status(status).json({ error: message });
  }
});

// Limite da Vercel: o corpo da requisição tem no máximo ~4,5 MB (o base64 cresce 33%).
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;

const sendMediaSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  conversationId: z.string().regex(SAFE_ID_REGEX),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(100),
  dataBase64: z.string().min(1).max(Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 16),
  caption: z.string().max(1000).optional(),
  attendantName: z.string().max(80).optional(),
});

router.post("/messages/send-media", adminLimiter, async (req: Request, res: Response) => {
  const parsed = sendMediaSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Arquivo inválido ou maior que 3 MB." });
  const { salonId, conversationId, fileName, caption, attendantName } = parsed.data;
  const mimeType = parsed.data.mimeType.split(";")[0].trim().toLowerCase();
  const kind = WHATSAPP_SEND_MEDIA[mimeType];
  if (!kind) {
    return res.status(415).json({ error: "Formato não aceito pelo WhatsApp. Envie JPG, PNG, PDF ou áudio MP3/M4A/OGG." });
  }
  try {
    const { adminDb, uid } = await authorizeSalon(req, salonId);
    const bytes = Buffer.from(parsed.data.dataBase64, "base64");
    if (bytes.length === 0 || bytes.length > Math.min(MAX_UPLOAD_BYTES, kind.maxBytes)) {
      return res.status(413).json({ error: "O arquivo precisa ter até 3 MB." });
    }
    const convRef = adminDb.doc(`salons/${salonId}/crmConversations/${conversationId}`);
    const [convSnap, waSnap] = await Promise.all([convRef.get(), adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get()]);
    if (!convSnap.exists) return res.status(404).json({ error: "Conversa não encontrada." });
    const conv = convSnap.data() || {};
    const wa = waSnap.data() || {};
    const to = formatBrazilPhoneE164(String(conv.clientPhone || ""));
    const token = decryptSecret(String(wa.accessToken || ""));
    if (!wa.enabled || !wa.phoneNumberId || !token || !to) {
      return res.status(503).json({ error: "WhatsApp oficial não está conectado neste salão." });
    }

    const { reservation, limitError } = await tryReserveOutgoing(salonId, "service");
    if (limitError) {
      return res.status(402).json({ code: limitError.code, error: limitError.message, limit: limitError.limit });
    }
    const upload = await uploadCloudMedia(String(wa.phoneNumberId), token, bytes, mimeType, fileName);
    if (upload.ok === false) {
      if (reservation) await cancelOutgoingReservation(salonId, reservation);
      return res.status(502).json({ error: upload.error });
    }

    const mediaObject: Record<string, unknown> = { id: upload.mediaId };
    if (caption && kind.type !== "audio") mediaObject.caption = caption;
    if (kind.type === "document") mediaObject.filename = fileName;
    const sent = await sendCloudMessage(String(wa.phoneNumberId), token, { to, type: kind.type, [kind.type]: mediaObject });
    if (!sent.ok) {
      if (reservation) await cancelOutgoingReservation(salonId, reservation);
      return res.status(502).json({ error: sent.error || "A Meta recusou o envio." });
    }

    const now = Date.now();
    const name = attendantName?.trim() || "Equipe";
    const label = kind.type === "image" ? "[foto]" : kind.type === "audio" ? "[áudio]" : `[${fileName}]`;
    const msgRef = adminDb.collection(`salons/${salonId}/crmConversations/${conversationId}/messages`).doc();
    await msgRef.set({
      id: msgRef.id,
      conversationId,
      direction: "outbound",
      senderType: "attendant",
      senderId: uid,
      senderName: name,
      body: caption || label,
      mediaType: kind.type,
      mediaId: upload.mediaId,
      mediaMime: mimeType,
      mediaFileName: fileName,
      mediaCaption: caption || "",
      deliveryStatus: "sent",
      waMessageId: sent.waMessageId,
      createdAt: now,
    });
    if (sent.waMessageId) {
      await adminDb
        .doc(`salons/${salonId}/whatsappMessages/${sent.waMessageId}`)
        .set({ waMessageId: sent.waMessageId, kind: "crm_reply", sentWith: kind.type, conversationId, crmMessageId: msgRef.id, toPhone: to, status: "accepted", createdAt: now, updatedAt: now })
        .catch(() => null);
    }
    await convRef.set(
      {
        status: "in_service",
        handlingMode: "human",
        lumiDraft: null,
        assignedAttendantId: conv.assignedAttendantId || uid,
        assignedAttendantName: conv.assignedAttendantName || name,
        unreadCount: 0,
        lastMessageText: (caption || label).slice(0, 500),
        lastMessageAt: now,
        lastMessageDirection: "outbound",
        updatedAt: now,
      },
      { merge: true }
    );
    return res.json({ success: true, messageId: msgRef.id });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) return res.status(503).json({ error: "Serviço indisponível." });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    const message = (err as { message?: string })?.message || "Erro ao enviar o arquivo.";
    return res.status(status).json({ error: message });
  }
});

// =====================================================
// 2. LUMI IA COPILOT FOR CRM (Claude, cobrado da carteira de créditos)
// =====================================================

const aiAssistSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  clientName: z.string().min(1).max(160),
  clientVisitsCount: z.number().min(0).default(0),
  action: z.enum(["suggest_reply", "qualify_opportunity", "recovery_draft"]),
  transcript: z
    .array(
      z.object({
        direction: z.enum(["inbound", "outbound", "system"]),
        // Mensagens longas são cortadas para caber no teto de entrada da Lumi.
        body: z.string().transform((v) => v.slice(0, 1000)),
      })
    )
    .max(20),
  tone: z.enum(["acolhedor", "sofisticado", "objetivo"]).optional(),
  customInstructions: z.string().max(1500).optional(),
  opportunityId: z.string().optional(),
});

const crmAssistResultSchema = z.object({
  suggestedReply: z.string().max(2000).default(""),
  detectedService: z.string().max(200).default(""),
  estimatedValue: z.coerce.number().min(0).max(1_000_000).catch(0),
  recommendedStage: z
    .enum(["awaiting_reply", "in_service", "interested", "scheduled", "lost", "other"])
    .catch("in_service"),
  handoffRecommended: z.boolean().catch(false),
  intentSummary: z.string().max(600).default(""),
});

router.post("/ai/assist", aiLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = aiAssistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Parâmetros inválidos para a Lumi IA." });
    }

    const { salonId, clientName, clientVisitsCount, action, transcript, tone, customInstructions, opportunityId } =
      parsed.data;

    const { adminDb, salonData, uid } = await authorizeSalon(req, salonId);

    // Fetch real active services from Firestore so AI never invents services or prices
    const servicesSnap = await adminDb
      .collection(`salons/${salonId}/services`)
      .limit(80)
      .get();
    const serviceCatalog = servicesSnap.docs
      .map((d) => d.data())
      .filter((s) => s.active !== false)
      .map((s) => `- ${s.name}: R$ ${Number(s.price || 0).toFixed(2)}`)
      .join("\n");

    const settingsSnap = await adminDb.doc(`salons/${salonId}/crmSettings/config`).get();
    const aiSettings = settingsSnap.exists ? settingsSnap.data()?.aiConfig : null;

    const resolvedTone = tone || aiSettings?.tone || "sofisticado";
    const resolvedInstructions =
      customInstructions || aiSettings?.qualificationInstructions || "";
    const agentName = aiSettings?.agentName || "Lumi";

    const conversationText = transcript
      .map((m) =>
        `${m.direction === "inbound" ? clientName : m.direction === "outbound" ? "Salão" : "Sistema"}: ${m.body}`
      )
      .join("\n");

    const actionGoal =
      action === "recovery_draft"
        ? "Crie uma mensagem elegante e breve de retomada (follow-up) no WhatsApp para reativar o interesse deste contato sem parecer robótico."
        : action === "qualify_opportunity"
          ? "Qualifique a conversa identificando o serviço mais provável do catálogo, estime o valor realista em reais e recomende a etapa do funil."
          : "Sugira a melhor próxima resposta pronta para ser enviada no WhatsApp pela equipe do salão.";

    const prompt = `Você é ${agentName}, copiloto comercial do salão "${String(salonData?.name || "Lumière Atelier")}".
Tom de voz obrigatório: ${resolvedTone}.
Instruções específicas do salão: ${resolvedInstructions || "Atendimento humano, acolhedor e elegante."}

Cliente: ${clientName} (visitas recentes registradas: ${clientVisitsCount})
Objetivo da ação (${action}): ${actionGoal}

Catálogo REAL de serviços (nunca invente valores fora desta lista; se não houver menção, retorne estimatedValue 0):
${serviceCatalog || "Nenhum serviço cadastrado no catálogo."}

Histórico recente da conversa:
${conversationText || "Sem mensagens prévias."}

Responda estritamente no JSON estruturado solicitado.`;

    const lumi = await runLumi({
      salonId,
      uid,
      feature: "crm_assist",
      system: `Você é ${agentName}, copiloto comercial de um salão de beleza no LumièreOS. Escreva em português do Brasil. Nunca invente serviços ou preços fora do catálogo fornecido. Responda SOMENTE com JSON válido.`,
      messages: [
        {
          role: "user",
          content: `${prompt}

Formato do JSON:
{"suggestedReply":"","detectedService":"","estimatedValue":0,"recommendedStage":"awaiting_reply|in_service|interested|scheduled|lost|other","handoffRecommended":false,"intentSummary":""}`,
        },
      ],
    });
    const resultJson = crmAssistResultSchema.parse(extractJson(lumi.text));

    if (opportunityId && SAFE_ID_REGEX.test(opportunityId)) {
      const oppRef = adminDb.doc(`salons/${salonId}/crmOpportunities/${opportunityId}`);
      const oppSnap = await oppRef.get();
      if (oppSnap.exists) {
        const updatePayload: Record<string, unknown> = {
          updatedAt: Date.now(),
        };
        if (resultJson.detectedService) {
          updatePayload.serviceInterest = String(resultJson.detectedService);
        }
        if (typeof resultJson.estimatedValue === "number" && resultJson.estimatedValue > 0) {
          updatePayload.estimatedValue = resultJson.estimatedValue;
          updatePayload.valueSource = "ai";
        }
        await oppRef.set(updatePayload, { merge: true });
      }
    }

    return res.json({
      success: true,
      creditsCharged: lumi.creditsCharged,
      creditsBalance: lumi.balanceAfter,
      suggestedReply: String(resultJson.suggestedReply || ""),
      detectedService: String(resultJson.detectedService || ""),
      estimatedValue: Number(resultJson.estimatedValue || 0),
      recommendedStage: resultJson.recommendedStage || "in_service",
      handoffRecommended: Boolean(resultJson.handoffRecommended),
      intentSummary: String(resultJson.intentSummary || ""),
    });
  } catch (err: unknown) {
    if (err instanceof z.ZodError || (err instanceof Error && err.message.includes("JSON"))) {
      return res.status(502).json({ error: "A Lumi respondeu em formato inesperado. Tente novamente." });
    }
    const code = (err as { code?: string })?.code;
    if (code === "LUMI_NO_CREDITS" || code === "LUMI_UNAVAILABLE" || code === "LUMI_MONTHLY_LIMIT" || code === "LUMI_INPUT_TOO_LARGE") {
      const { status, body } = lumiErrorResponse(err);
      return res.status(status).json(body);
    }
    console.error("[CRM AI Assist Error]", err);
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : (err as { message?: string })?.message || "Erro ao consultar a Lumi IA.";
    return res.status(status).json({ error: message });
  }
});

// =====================================================
// 3. CAMPAIGN AUDIENCE EVALUATION & SAFE DISPATCH
// =====================================================

const evaluateSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  campaignType: z.enum([
    "confirmation",
    "birthday",
    "service_return",
    "inactive_clients",
    "post_service_csat",
    "promotion",
  ]),
  messageTemplate: z.string().min(1),
  dailyLimit: z.number().min(1).max(500).default(50),
  inactiveMonths: z.number().min(1).max(24).default(3),
  defaultReturnDays: z.number().min(1).max(365).default(45),
  promoServiceName: z.string().max(160).optional(),
});

router.post("/campaigns/evaluate", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = evaluateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Parâmetros inválidos para avaliação." });
    }
    const {
      salonId,
      campaignType,
      messageTemplate,
      dailyLimit,
      inactiveMonths,
      defaultReturnDays,
      promoServiceName,
    } = parsed.data;

    const { adminDb, salonData } = await authorizeSalon(req, salonId);
    const salonName = String(salonData?.name || "Nosso Salão");

    const [clientsSnap, apptsSnap] = await Promise.all([
      adminDb.collection(`salons/${salonId}/clients`).limit(500).get(),
      adminDb.collection(`salons/${salonId}/appointments`).limit(800).get(),
    ]);

    const clients = clientsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as Array<
      Record<string, unknown> & { id: string }
    >;
    const appointments = apptsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as Array<
      Record<string, unknown> & { id: string }
    >;

    const today = new Date();
    const todayYmd = today.toISOString().slice(0, 10);
    const tomorrowYmd = new Date(today.getTime() + 86400000).toISOString().slice(0, 10);
    const currentMonth = todayYmd.slice(5, 7);

    const renderMsg = (cName: string, service?: string, date?: string, time?: string) => {
      const first = cName.trim().split(/\s+/)[0] || "Cliente";
      return messageTemplate
        .replace(/\{cliente\}/g, first)
        .replace(/\{cliente_completo\}/g, cName)
        .replace(/\{salao\}/g, salonName)
        .replace(/\{servico\}/g, service || "seu atendimento")
        .replace(/\{data\}/g, date || "")
        .replace(/\{hora\}/g, time || "");
    };

    const candidates: Array<{
      clientId: string;
      clientName: string;
      clientPhone: string;
      reason: string;
      renderedMessage: string;
      eligible: boolean;
      blockedReason?: string;
    }> = [];

    if (campaignType === "confirmation") {
      appointments
        .filter(
          (a) =>
            !a.isBlock &&
            (a.date === todayYmd || a.date === tomorrowYmd) &&
            a.status === "scheduled"
        )
        .forEach((a) => {
          const client = clients.find((c) => c.id === a.clientId);
          const phone = String(a.clientPhone || client?.phone || "");
          const dateBr = String(a.date || "").split("-").reverse().join("/");
          const cName = String(a.clientName || "Cliente");
          candidates.push({
            clientId: String(a.clientId || a.id),
            clientName: cName,
            clientPhone: phone,
            reason: `Horário ${dateBr} às ${String(a.time || "")}`,
            renderedMessage: renderMsg(cName, String(a.serviceName || ""), dateBr, String(a.time || "")),
            eligible: Boolean(phone),
            blockedReason: phone ? undefined : "Sem WhatsApp cadastrado",
          });
        });
    } else if (campaignType === "birthday") {
      clients
        .filter(
          (c) =>
            !c.deletedAt &&
            !c.archived &&
            String(c.birthDate || "").slice(5, 7) === currentMonth
        )
        .forEach((c) => {
          const bDate = String(c.birthDate || "");
          const cName = String(c.name || "Cliente");
          const phone = String(c.phone || "");
          candidates.push({
            clientId: c.id,
            clientName: cName,
            clientPhone: phone,
            reason: `Aniversário ${bDate.slice(8, 10)}/${bDate.slice(5, 7)}`,
            renderedMessage: renderMsg(cName),
            eligible: Boolean(phone),
            blockedReason: phone ? undefined : "Sem WhatsApp cadastrado",
          });
        });
    } else if (campaignType === "post_service_csat") {
      appointments
        .filter((a) => !a.isBlock && a.status === "completed")
        .slice(0, dailyLimit)
        .forEach((a) => {
          const client = clients.find((c) => c.id === a.clientId);
          const phone = String(a.clientPhone || client?.phone || "");
          const cName = String(a.clientName || "Cliente");
          candidates.push({
            clientId: String(a.clientId || a.id),
            clientName: cName,
            clientPhone: phone,
            reason: `Concluiu ${String(a.serviceName || "")}`,
            renderedMessage: renderMsg(cName, String(a.serviceName || "")),
            eligible: Boolean(phone),
            blockedReason: phone ? undefined : "Sem telefone",
          });
        });
    } else if (campaignType === "promotion") {
      const nextWeekYmd = new Date(today.getTime() + 7 * 86400000).toISOString().slice(0, 10);
      clients
        .filter((c) => !c.deletedAt && !c.archived)
        .forEach((c) => {
          const cName = String(c.name || "Cliente");
          const phone = String(c.phone || "");
          const hasUpcoming = appointments.some(
            (a) =>
              a.clientId === c.id &&
              String(a.date || "") >= todayYmd &&
              String(a.date || "") <= nextWeekYmd &&
              a.status !== "canceled" &&
              a.status !== "no_show"
          );
          const lastCompleted = appointments
            .filter((a) => a.clientId === c.id && a.status === "completed")
            .sort((x, y) => String(y.date || "").localeCompare(String(x.date || "")))[0];
          candidates.push({
            clientId: c.id,
            clientName: cName,
            clientPhone: phone,
            reason: promoServiceName ? `Oferta: ${promoServiceName}` : "Base ativa elegível",
            renderedMessage: renderMsg(
              cName,
              promoServiceName || String(lastCompleted?.serviceName || "nossos serviços")
            ),
            eligible: Boolean(phone) && !hasUpcoming,
            blockedReason: !phone ? "Sem WhatsApp" : hasUpcoming ? "Já possui horário próximo" : undefined,
          });
        });
    } else {
      const minDays =
        campaignType === "inactive_clients" ? inactiveMonths * 30 : Math.max(7, defaultReturnDays - 8);
      clients
        .filter((c) => !c.deletedAt && !c.archived)
        .forEach((c) => {
          const cName = String(c.name || "Cliente");
          const phone = String(c.phone || "");
          const completed = appointments
            .filter((a) => a.clientId === c.id && a.status === "completed")
            .sort((x, y) => String(y.date || "").localeCompare(String(x.date || "")));
          const hasFuture = appointments.some(
            (a) =>
              a.clientId === c.id &&
              String(a.date || "") >= todayYmd &&
              a.status !== "canceled" &&
              a.status !== "no_show"
          );
          const refDate = String(
            completed[0]?.date ||
              new Date(Number(c.createdAt || today.getTime())).toISOString().slice(0, 10)
          );
          const elapsedDays = Math.round(
            (today.getTime() - new Date(`${refDate}T12:00:00`).getTime()) / 86400000
          );
          if (elapsedDays < minDays) return;
          candidates.push({
            clientId: c.id,
            clientName: cName,
            clientPhone: phone,
            reason: `Última visita há ${elapsedDays} dias`,
            renderedMessage: renderMsg(cName, String(completed[0]?.serviceName || "")),
            eligible: Boolean(phone) && !hasFuture,
            blockedReason: !phone ? "Sem WhatsApp" : hasFuture ? "Já possui horário futuro" : undefined,
          });
        });
    }

    const eligibleCount = candidates.filter((c) => c.eligible).length;
    return res.json({
      success: true,
      totalEvaluated: candidates.length,
      eligibleCount,
      estimatedDaysToClear: eligibleCount > 0 ? Math.max(1, Math.ceil(eligibleCount / dailyLimit)) : 0,
      candidates: candidates.slice(0, dailyLimit),
    });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) {
      return res.status(503).json({
        code: "ADMIN_UNAVAILABLE",
        error: "Firebase Admin indisponível no sandbox local.",
      });
    }
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : (err as { message?: string })?.message || "Erro ao avaliar público.";
    return res.status(status).json({ error: message });
  }
});

const dispatchSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  campaignId: z.string().regex(SAFE_ID_REGEX),
  campaignType: z.enum([
    "confirmation",
    "birthday",
    "service_return",
    "inactive_clients",
    "post_service_csat",
    "promotion",
  ]),
  recipients: z
    .array(
      z.object({
        clientId: z.string().optional(),
        clientName: z.string(),
        clientPhone: z.string(),
        renderedMessage: z.string(),
      })
    )
    .max(50),
});

router.post("/campaigns/dispatch", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = dispatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Payload de disparo inválido." });
    }
    const { salonId, campaignId, campaignType, recipients } = parsed.data;
    const { adminDb } = await authorizeSalon(req, salonId);
    if (await whatsappAutoSendBlocked(salonId)) {
      return res.status(402).json({
        error: "O limite mensal do WhatsApp definido pelo salão foi atingido. A proprietária pode ajustá-lo em Minha assinatura → Créditos e gastos.",
      });
    }
    if (await isWhatsAppMessageLimitReached(salonId)) {
      return res.status(402).json({
        code: "WHATSAPP_MESSAGE_LIMIT",
        error: "O salão chegou ao limite de mensagens do WhatsApp deste mês. As próximas podem ser cobradas pela Meta. A proprietária pode liberar mais mensagens no CRM.",
      });
    }

    const waSnap = await adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get();
    const waConfig = waSnap.exists ? waSnap.data() : null;
    const cloudEnabled = Boolean(
      waConfig?.enabled && waConfig?.phoneNumberId && waConfig?.accessToken
    );

    const now = Date.now();
    let sentCloudCount = 0;
    const waLinks: Array<{ clientName: string; waLink: string }> = [];

    for (const recipient of recipients) {
      const cleanPhone = formatBrazilPhoneE164(recipient.clientPhone);
      if (!cleanPhone) continue;

      let status: "sent" | "failed" = "sent";
      let statusReason = "Registrado via fila do CRM";

      if (cloudEnabled) {
        const { reservation, limitError } = await tryReserveOutgoing(salonId, "service");
        const cloudRes = !limitError
          ? await sendWhatsAppCloudText(
              String(waConfig!.phoneNumberId),
              String(waConfig!.accessToken),
              cleanPhone,
              recipient.renderedMessage
            )
          : { ok: false, error: "Limite de mensagens do mês atingido. A proprietária pode liberar mais no CRM." };
        if (cloudRes.ok) {
          sentCloudCount += 1;
          statusReason = "Enviado via WhatsApp Cloud API";
        } else {
          if (reservation) await cancelOutgoingReservation(salonId, reservation);
          status = "failed";
          statusReason = cloudRes.error || "Falha na Cloud API";
        }
      } else {
        waLinks.push({
          clientName: recipient.clientName,
          waLink: `https://wa.me/${cleanPhone}?text=${encodeURIComponent(recipient.renderedMessage)}`,
        });
      }

      const dispRef = adminDb.collection(`salons/${salonId}/crmCampaignDispatches`).doc();
      await dispRef.set({
        id: dispRef.id,
        campaignId,
        campaignType,
        clientId: recipient.clientId || "",
        clientName: recipient.clientName,
        clientPhone: cleanPhone,
        status,
        statusReason,
        renderedMessage: recipient.renderedMessage,
        dispatchedAt: now,
        createdAt: now,
      });

      // Optionally sync conversation tail match
      const pTail = phoneTail(cleanPhone);
      if (pTail) {
        const convRef = adminDb.doc(`salons/${salonId}/crmConversations/wa_${pTail}`);
        const convSnap = await convRef.get();
        if (convSnap.exists) {
          await adminDb
            .collection(`salons/${salonId}/crmConversations/wa_${pTail}/messages`)
            .doc()
            .set({
              direction: "outbound",
              senderType: "system",
              senderName: `Campanha (${campaignType})`,
              body: recipient.renderedMessage,
              mediaType: "text",
              deliveryStatus: cloudEnabled && status === "sent" ? "sent" : "queued",
              createdAt: now,
            });
        }
      }
    }

    const campRef = adminDb.doc(`salons/${salonId}/crmCampaigns/${campaignId}`);
    const campSnap = await campRef.get();
    const prevMetrics = campSnap.exists ? campSnap.data()?.metrics || {} : {};
    await campRef.set(
      {
        lastRunAt: now,
        updatedAt: now,
        metrics: {
          ...prevMetrics,
          sentCount: Number(prevMetrics.sentCount || 0) + recipients.length,
          deliveredCount: Number(prevMetrics.deliveredCount || 0) + recipients.length,
        },
      },
      { merge: true }
    );

    return res.json({
      success: true,
      dispatchedCount: recipients.length,
      sentCloudCount,
      queuedWaLinksCount: waLinks.length,
      waLinks: waLinks.slice(0, 10),
    });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) {
      return res.status(503).json({
        code: "ADMIN_UNAVAILABLE",
        error: "Firebase Admin indisponível no sandbox local.",
      });
    }
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : (err as { message?: string })?.message || "Erro ao disparar campanha.";
    return res.status(status).json({ error: message });
  }
});

// =====================================================
// LUMI ATENDENTE: simulador e resultados
// =====================================================

const simulateSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  clientName: z.string().max(80).optional(),
  messages: z
    .array(z.object({ from: z.enum(["client", "salon"]), text: z.string().min(1).max(1000) }))
    .min(1)
    .max(20),
});

/** Testa a Lumi Atendente sem enviar nada nem gravar agendamento (cobra 1 resposta da carteira). */
router.post("/lumi-attendant/simulate", aiLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = simulateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Conversa de teste inválida." });
    const { salonId, messages, clientName } = parsed.data;
    const { adminDb } = await authorizeSalon(req, salonId);
    const settings = await loadAttendantSettings(adminDb, salonId);
    const result = await decideAttendantReply({ adminDb, salonId, settings, transcript: messages, clientName });
    if (result.outcome === "no_credits") {
      return res.status(402).json({ error: "Sem créditos da Lumi para testar. Compre créditos ou peça uma cortesia.", code: "LUMI_NO_CREDITS" });
    }
    if (result.outcome === "error") {
      return res.status(503).json({ error: result.detail || "A Lumi não conseguiu responder agora." });
    }
    return res.json({
      outcome: result.outcome,
      reply: result.reply,
      action: result.decision?.action || "handoff",
      handoffReason: result.decision?.handoffReason || result.detail || "",
      booking: result.booking || null,
      creditsCharged: result.creditsCharged || 0,
    });
  } catch (err: unknown) {
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    const message = (err as { message?: string })?.message || "Erro ao testar a Lumi.";
    return res.status(status).json({ error: message });
  }
});

router.get("/lumi-attendant/stats", adminLimiter, async (req: Request, res: Response) => {
  try {
    const salonId = String(req.query.salonId || "");
    const { adminDb } = await authorizeSalon(req, salonId);
    const [stats, waSnap, settings] = await Promise.all([
      attendantStats(adminDb, salonId),
      adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get(),
      loadAttendantSettings(adminDb, salonId),
    ]);
    const wa = waSnap.data() || {};
    return res.json({
      ...stats,
      whatsappConnected: Boolean(wa.enabled && wa.phoneNumberId && wa.accessToken),
      enabled: settings.autoReplyEnabled,
    });
  } catch (err: unknown) {
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    return res.status(status).json({ error: (err as { message?: string })?.message || "Erro ao carregar resultados." });
  }
});

const draftActionSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  conversationId: z.string().regex(SAFE_ID_REGEX),
  action: z.enum(["send", "discard"]),
  text: z.string().max(1000).optional(),
  book: z.boolean().optional(),
});

/** Inbox: enviar (editado ou não) ou descartar a resposta que a Lumi escreveu. */
router.post("/lumi-attendant/draft", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = draftActionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Pedido inválido." });
    const { salonId, conversationId, action, text, book } = parsed.data;
    const { uid, adminDb } = await authorizeSalon(req, salonId);
    if (action === "discard") {
      await discardLumiDraft(salonId, conversationId);
      return res.json({ ok: true });
    }
    const userData = (await adminDb.doc(`users/${uid}`).get().catch(() => null))?.data() || {};
    const actorName = String(userData.name || userData.displayName || "Equipe").split(" ")[0].slice(0, 40);
    const result = await sendLumiDraft({ salonId, conversationId, text: text || "", book: book !== false, actor: { uid, name: actorName } });
    if (result.ok === false) return res.status(result.status).json({ error: result.error, alternatives: result.alternatives || [] });
    return res.json({ ok: true, appointmentId: result.appointmentId || null });
  } catch (err: unknown) {
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    return res.status(status).json({ error: (err as { message?: string })?.message || "Erro ao enviar o rascunho." });
  }
});

export { router as crmRoutes };
