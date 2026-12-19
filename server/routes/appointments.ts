import { whatsappAutoSendBlocked } from "../lumi/usageAlerts.js";
import { Router, Request, Response } from "express";
import crypto from "crypto";
import { z } from "zod";
import {
  getAdminDb,
  isFirebaseAdminCredentialError,
} from "../shared/firebaseAdmin.js";
import { dispatchAppointmentPush } from "../services/fcmNotifications.js";
import { recordInboundWhatsAppToCrm } from "../services/crmWebhookSync.js";
import { verifyIdToken, resolvePlatformAdmin } from "../shared/auth.js";
import { adminLimiter, publicLimiter } from "../middleware/rateLimiter.js";
import {
  decryptSecret,
  encryptSecret,
  getMetaAppSecret,
  isEncryptedSecret,
  isTokenEncryptionConfigured,
  normalizeStatusEvent,
  sendCloudMessage,
  sendCloudTemplate,
  shouldAdvanceStatus,
  subscribeAppToWaba,
  verifyMetaSignature,
  type MetaStatusEvent,
} from "../whatsapp/cloudApi.js";
import { recordWhatsAppSend } from "../lumi/creditWallet.js";
import { waitUntil } from "@vercel/functions";
import { handleInboundForAutoReply } from "../lumi/autoAttendant.js";
import { legacyServiceKey, normalizeName } from "../../src/lib/legacyAgendaImport.js";
import { logEntry, statusAuditFields } from "../../src/lib/appointmentAudit.js";
import { FieldValue } from "firebase-admin/firestore";

const router = Router();

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const SALON_MANAGEMENT_ROLES = new Set([
  "owner",
  "admin",
  "manager",
  "platform_admin",
]);

const SALON_OPERATIONAL_ROLES = new Set([
  "owner",
  "admin",
  "manager",
  "receptionist",
  "attendant",
  "professional",
  "platform_admin",
]);

interface LastWebhookEvent {
  timestamp: number;
  provider: string;
  phone: string;
  decision: "confirm" | "cancel";
  appointmentId: string;
  clientName: string;
  matched: boolean;
}

interface WhatsAppIntegrationConfig {
  enabled: boolean;
  phoneNumberId: string;
  wabaId?: string;
  accessToken?: string;
  defaultMessageTemplate?: string;
  webhookVerifyToken?: string;
  webhookSecret?: string;
  /** Nome do modelo (template) de confirmação aprovado na Meta. */
  confirmationTemplateName?: string;
  /** Código do idioma do modelo (ex.: pt_BR). */
  confirmationTemplateLanguage?: string;
  /** Rotina diária: pede confirmação na véspera de cada agendamento (precisa do modelo aprovado). */
  autoConfirmDayBefore?: boolean;
  lastWebhookEvent?: LastWebhookEvent;
  updatedAt?: number;
  updatedBy?: string;
}

interface AuthContext {
  uid: string;
  email: string;
  role: string;
  isPlatformAdmin: boolean;
  isSalonOwner: boolean;
}

const DEFAULT_TEMPLATE =
  "Olá {cliente}! ✨ Aqui é do *{salao}*. Confirmamos seu atendimento de *{servico}* com *{profissional}* no dia *{data}* às *{hora}*?\n\nToque no link seguro para confirmar ou avisar com 1 clique:\n{link}";

function normalizeBrazilPhone(raw?: string | null): string {
  if (!raw) return "";
  const digits = String(raw).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    return digits;
  }
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

function formatDateBR(ymd?: string): string {
  if (!ymd || typeof ymd !== "string") return "";
  const clean = ymd.substring(0, 10);
  const parts = clean.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function resolvePublicOrigin(req: Request, requestedOrigin?: string): string {
  const candidates = [requestedOrigin, req.headers.origin, process.env.APP_URL];
  for (const item of candidates) {
    if (!item || typeof item !== "string") continue;
    try {
      const parsed = new URL(item);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed origin
    }
  }
  const host = req.get("host");
  if (host) {
    const proto = req.protocol === "https" || req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
    return `${proto}://${host}`;
  }
  return "https://lumiere-os.vercel.app";
}

async function authorizeSalonAccess(
  req: Request,
  salonId: string,
  allowedRoles: Set<string>
): Promise<{ ok: true; ctx: AuthContext } | { ok: false; status: number; error: string }> {
  let decoded: { uid?: string; email?: string; role?: string; platform_admin?: boolean };
  try {
    decoded = (await verifyIdToken(req)) as {
      uid?: string;
      email?: string;
      role?: string;
      platform_admin?: boolean;
    };
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) {
      return { ok: false, status: 503, error: "Serviço administrativo indisponível neste ambiente." };
    }
    const message = err instanceof Error ? err.message : "Token de autenticação inválido.";
    return { ok: false, status: 401, error: message };
  }

  const uid = String(decoded.uid || "").trim();
  const email = String(decoded.email || "").trim().toLowerCase();
  const adminDb = getAdminDb();

  const isMaster = await resolvePlatformAdmin(decoded, adminDb);
  if (isMaster) {
    return {
      ok: true,
      ctx: { uid, email, role: "platform_admin", isPlatformAdmin: true, isSalonOwner: true },
    };
  }

  if (salonId === "tutorial_lumiere_studio") {
    return {
      ok: true,
      ctx: { uid, email, role: "owner", isPlatformAdmin: false, isSalonOwner: true },
    };
  }

  const [userSnap, salonSnap, profSnap] = await Promise.all([
    adminDb.collection("users").doc(uid).get(),
    adminDb.collection("salons").doc(salonId).get(),
    adminDb.collection(`salons/${salonId}/professionals`).doc(uid).get(),
  ]);

  const sData = salonSnap.exists ? salonSnap.data() || {} : {};
  const isOwner =
    sData.ownerId === uid ||
    (Boolean(email) &&
      typeof sData.ownerEmail === "string" &&
      sData.ownerEmail.trim().toLowerCase() === email);

  if (isOwner) {
    return {
      ok: true,
      ctx: { uid, email, role: "owner", isPlatformAdmin: false, isSalonOwner: true },
    };
  }

  const uData = userSnap.exists ? userSnap.data() || {} : {};
  if (uData.accessBlocked === true) {
    return { ok: false, status: 403, error: "Seu acesso foi bloqueado pelo salão." };
  }
  const userRole = String(uData.role || "").trim();
  const belongsToSalon =
    uData.salonId === salonId || profSnap.exists;

  if (!belongsToSalon) {
    return { ok: false, status: 403, error: "Acesso negado para este estabelecimento." };
  }

  const effectiveRole = userRole || (profSnap.exists ? "professional" : "");
  if (!allowedRoles.has(effectiveRole)) {
    return { ok: false, status: 403, error: "Seu perfil não tem permissão para esta operação." };
  }

  return {
    ok: true,
    ctx: { uid, email, role: effectiveRole, isPlatformAdmin: false, isSalonOwner: false },
  };
}

async function notifyAppointmentDecision(params: {
  salonId: string;
  appointmentId: string;
  professionalId?: string;
  clientName: string;
  serviceName: string;
  date: string;
  time: string;
  decision: "confirm" | "cancel";
  channelLabel: string;
}): Promise<void> {
  await dispatchAppointmentPush({
    salonId: params.salonId,
    appointmentId: params.appointmentId,
    professionalId: params.professionalId,
    clientName: params.clientName,
    serviceName: params.serviceName,
    date: params.date,
    time: params.time,
    action: params.decision,
    channelLabel: params.channelLabel,
  });
}

// =====================================================
// 1. CONFIGURAÇÕES DE WHATSAPP CLOUD API POR SALÃO
// =====================================================

const whatsappSettingsQuerySchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
});

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

async function syncWebhookRoutingIndexes(
  adminDb: FirebaseFirestore.Firestore,
  salonId: string,
  verifyToken?: string,
  phoneNumberId?: string
): Promise<void> {
  const now = Date.now();
  const tasks: Array<Promise<unknown>> = [];
  if (verifyToken && verifyToken.trim()) {
    tasks.push(
      adminDb
        .collection("whatsappVerifyTokens")
        .doc(sha256Hex(verifyToken.trim()))
        .set({ salonId, verifyToken: verifyToken.trim(), updatedAt: now }, { merge: true })
        .catch(() => null)
    );
  }
  if (phoneNumberId && phoneNumberId.trim()) {
    tasks.push(
      adminDb
        .collection("whatsappPhoneRoutes")
        .doc(sha256Hex(phoneNumberId.trim()))
        .set({ salonId, phoneNumberId: phoneNumberId.trim(), updatedAt: now }, { merge: true })
        .catch(() => null)
    );
  }
  await Promise.all(tasks);
}

router.get("/whatsapp-settings", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = whatsappSettingsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: "salonId inválido." });
    }

    const { salonId } = parsed.data;
    const auth = await authorizeSalonAccess(req, salonId, SALON_MANAGEMENT_ROLES);
    if ("error" in auth) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const adminDb = getAdminDb();
    const docSnap = await adminDb
      .collection(`salons/${salonId}/integrations`)
      .doc("whatsapp")
      .get();

    const data = docSnap.exists ? (docSnap.data() as Partial<WhatsAppIntegrationConfig>) : {};
    const rawToken = decryptSecret(data.accessToken);
    const tokenUnreadable = Boolean(data.accessToken) && !rawToken;
    const maskedAccessToken =
      rawToken.length > 10
        ? `${rawToken.slice(0, 6)}••••••${rawToken.slice(-4)}`
        : rawToken
          ? "••••••••"
          : "";

    const rawSecret = typeof data.webhookSecret === "string" ? data.webhookSecret : "";
    const maskedWebhookSecret =
      rawSecret.length > 6
        ? `${rawSecret.slice(0, 3)}••••${rawSecret.slice(-2)}`
        : rawSecret
          ? "••••••"
          : "";

    const effectiveVerifyToken =
      data.webhookVerifyToken || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || `lumiere_${salonId.slice(0, 8)}`;

    // Ensure O(1) lookup docs stay synced when opening settings
    await syncWebhookRoutingIndexes(adminDb, salonId, effectiveVerifyToken, data.phoneNumberId);

    return res.json({
      enabled: Boolean(data.enabled),
      phoneNumberId: data.phoneNumberId || "",
      wabaId: data.wabaId || "",
      hasAccessToken: Boolean(rawToken),
      tokenUnreadable,
      tokenEncrypted: isEncryptedSecret(data.accessToken),
      maskedAccessToken,
      confirmationTemplateName: data.confirmationTemplateName || "",
      confirmationTemplateLanguage: data.confirmationTemplateLanguage || "pt_BR",
      autoConfirmDayBefore: data.autoConfirmDayBefore === true,
      serverChecks: {
        tokenEncryptionConfigured: isTokenEncryptionConfigured(),
        metaAppSecretConfigured: Boolean(getMetaAppSecret()),
      },
      hasWebhookSecret: Boolean(rawSecret),
      maskedWebhookSecret,
      defaultMessageTemplate: data.defaultMessageTemplate || DEFAULT_TEMPLATE,
      webhookVerifyToken: effectiveVerifyToken,
      lastWebhookEvent: data.lastWebhookEvent || null,
    });
  } catch (err) {
    console.error("[WhatsApp Settings GET]", err);
    return res.status(500).json({ error: "Erro ao carregar configurações de WhatsApp." });
  }
});

const whatsappSettingsBodySchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  enabled: z.boolean(),
  phoneNumberId: z.string().trim().max(120).optional().default(""),
  wabaId: z.string().trim().max(120).optional().default(""),
  accessToken: z.string().trim().max(1000).optional(),
  webhookSecret: z.string().trim().max(256).optional(),
  defaultMessageTemplate: z.string().trim().min(10).max(1200).optional(),
  webhookVerifyToken: z.string().trim().max(120).optional(),
  confirmationTemplateName: z
    .string()
    .trim()
    .max(512)
    .regex(/^[a-z0-9_]*$/, "Use apenas letras minúsculas, números e _ (como na Meta).")
    .optional(),
  confirmationTemplateLanguage: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/).optional(),
  autoConfirmDayBefore: z.boolean().optional(),
});

// =====================================================
// IMPORTAÇÃO DA AGENDA DE OUTRO SISTEMA
// =====================================================

const legacyAgendaImportSchema = z.object({
  salonId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  rows: z
    .array(
      z.object({
        key: z.string().regex(/^[a-z0-9]{4,40}$/),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        time: z.string().regex(/^\d{2}:\d{2}$/),
        professionalId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
        serviceId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
        clientId: z.string().regex(/^[a-zA-Z0-9_-]{0,128}$/).optional(),
        clientName: z.string().trim().min(1).max(120),
        price: z.number().min(0).max(100000),
        status: z.enum(["scheduled", "confirmed"]),
        legacyStatus: z.string().max(40).optional(),
      })
    )
    .max(1500),
  /**
   * Sincronizar: agendamentos que vieram do sistema anterior numa importação anterior, a partir desta data,
   * e que não estão mais na lista (foram cancelados ou remarcados lá) são apagados,
   * desde que ainda estejam só agendados ou confirmados.
   */
  syncFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/**
 * Grava a agenda vinda do sistema anterior. O id de cada agendamento vem da linha do sistema anterior
 * (data, hora, profissional, cliente e serviço), então importar de novo não duplica.
 */
router.post("/import-legacy", adminLimiter, async (req: Request, res: Response) => {
  const parsed = legacyAgendaImportSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Dados da importação inválidos." });
  const { salonId, rows, syncFrom } = parsed.data;
  if (!rows.length && !syncFrom) return res.status(400).json({ error: "Nada para importar." });
  const auth = await authorizeSalonAccess(req, salonId, SALON_MANAGEMENT_ROLES);
  if (auth.ok === false) return res.status(auth.status).json({ error: auth.error });

  try {
    const adminDb = getAdminDb();
    const base = `salons/${salonId}`;
    const uniq = <T,>(arr: T[]) => [...new Set(arr)];
    const getMany = async (col: string, ids: string[]) => {
      const out = new Map<string, Record<string, any>>();
      for (let i = 0; i < ids.length; i += 200) {
        const refs = ids.slice(i, i + 200).map((id) => adminDb.doc(`${base}/${col}/${id}`));
        if (!refs.length) continue;
        const snaps = await adminDb.getAll(...refs);
        snaps.forEach((s) => s.exists && out.set(s.id, s.data() || {}));
      }
      return out;
    };

    const [pros, svcs, clients, existing] = await Promise.all([
      getMany("professionals", uniq(rows.map((r) => r.professionalId))),
      getMany("services", uniq(rows.map((r) => r.serviceId))),
      getMany("clients", uniq(rows.map((r) => r.clientId || "").filter(Boolean))),
      getMany("appointments", uniq(rows.map((r) => `legacy_${r.key}`))),
    ]);

    const now = Date.now();
    const toWrite: Array<{ id: string; data: Record<string, unknown> }> = [];
    const rejected: Array<{ key: string; reason: string }> = [];
    let alreadyImported = 0;
    for (const r of rows) {
      const id = `legacy_${r.key}`;
      if (existing.has(id)) {
        alreadyImported += 1;
        continue;
      }
      const pro = pros.get(r.professionalId);
      const svc = svcs.get(r.serviceId);
      if (!pro || !svc) {
        rejected.push({ key: r.key, reason: !pro ? "profissional inexistente" : "serviço inexistente" });
        continue;
      }
      const client = r.clientId ? clients.get(r.clientId) : undefined;
      toWrite.push({
        id,
        data: {
          id,
          clientId: client ? r.clientId : `client_guest_legacy_${r.key}`,
          clientName: client?.name ? String(client.name) : r.clientName,
          clientPhone: client?.phone ? String(client.phone) : "",
          professionalId: r.professionalId,
          professionalName: String(pro.name || ""),
          serviceId: r.serviceId,
          serviceName: String(svc.name || ""),
          serviceDuration: Number(svc.durationMinutes || 30),
          price: r.price,
          date: r.date,
          time: r.time,
          status: r.status,
          source: "legacy_import",
          createdByName: "Importação do sistema anterior",
          notes: r.legacyStatus && !/^(agendado|confirmado)$/i.test(r.legacyStatus) ? `Importado do sistema anterior (status lá: ${r.legacyStatus})` : "Importado do sistema anterior",
          createdBy: auth.ctx.uid,
          createdAt: now,
          updatedAt: now,
        },
      });
    }

    for (let i = 0; i < toWrite.length; i += 400) {
      const batch = adminDb.batch();
      toWrite.slice(i, i + 400).forEach((w) => batch.create(adminDb.doc(`${base}/appointments/${w.id}`), w.data));
      await batch.commit();
    }

    let removed = 0;
    if (syncFrom) {
      const keep = new Set(rows.map((r) => `legacy_${r.key}`));
      const prev = await adminDb.collection(`${base}/appointments`).where("source", "==", "legacy_import").get();
      const stale = prev.docs.filter((d) => {
        const a = d.data();
        return String(a.date || "") >= syncFrom && !keep.has(d.id) && ["scheduled", "confirmed"].includes(String(a.status || ""));
      });
      for (let i = 0; i < stale.length; i += 400) {
        const batch = adminDb.batch();
        stale.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      removed = stale.length;
    }

    return res.json({
      created: toWrite.length,
      removed,
      alreadyImported,
      rejected,
      withoutPhone: toWrite.filter((w) => !w.data.clientPhone).length,
    });
  } catch (err: unknown) {
    console.error("[import-legacy]", salonId, err);
    return res.status(500).json({ error: "Não foi possível gravar a importação. Nada foi duplicado; tente de novo." });
  }
});

/** Cadastros do salão para ligar a migração (também para o Painel Master migrar por um salão). */
router.get("/migration-catalog", adminLimiter, async (req: Request, res: Response) => {
  const salonId = String(req.query.salonId || "");
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(salonId)) return res.status(400).json({ error: "salonId inválido." });
  const auth = await authorizeSalonAccess(req, salonId, SALON_MANAGEMENT_ROLES);
  if (auth.ok === false) return res.status(auth.status).json({ error: auth.error });
  try {
    const adminDb = getAdminDb();
    const base = `salons/${salonId}`;
    const [clients, pros, svcs, imported] = await Promise.all([
      adminDb.collection(`${base}/clients`).select("name", "phone").get(),
      adminDb.collection(`${base}/professionals`).select("name", "isActive", "active", "status").get(),
      adminDb.collection(`${base}/services`).select("name", "isActive", "type", "price", "durationMinutes").get(),
      adminDb.collection(`${base}/appointments`).where("source", "==", "legacy_import").select("date").get(),
    ]);
    return res.json({
      clients: clients.docs.map((d) => ({ id: d.id, name: String(d.get("name") || ""), phone: String(d.get("phone") || "") })).filter((c) => c.name),
      professionals: pros.docs
        .map((d) => ({ id: d.id, name: String(d.get("name") || ""), isActive: d.get("isActive") !== false && d.get("active") !== false && d.get("status") !== "inactive" }))
        .filter((p) => p.name),
      services: svcs.docs
        .map((d) => ({ id: d.id, name: String(d.get("name") || ""), isActive: d.get("isActive") !== false, type: String(d.get("type") || "service") }))
        .filter((s) => s.name),
      importedAppointments: imported.size,
    });
  } catch (err: unknown) {
    console.error("[migration-catalog]", salonId, err);
    return res.status(500).json({ error: "Não foi possível carregar os cadastros do salão." });
  }
});

const legacyServicesSchema = z.object({
  salonId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  services: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        category: z.string().trim().max(60),
        durationMinutes: z.number().int().min(5).max(720),
        price: z.number().min(0).max(100000),
        priceType: z.enum(["fixed", "from", "variable"]),
      })
    )
    .min(1)
    .max(600),
});

/** Cadastra os serviços do sistema anterior que ainda não existem (mesmo nome, sem acento nem caixa). Nunca altera os existentes. */
router.post("/import-legacy-services", adminLimiter, async (req: Request, res: Response) => {
  const parsed = legacyServicesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Lista de serviços inválida." });
  const { salonId, services } = parsed.data;
  const auth = await authorizeSalonAccess(req, salonId, SALON_MANAGEMENT_ROLES);
  if (auth.ok === false) return res.status(auth.status).json({ error: auth.error });
  try {
    const adminDb = getAdminDb();
    const col = adminDb.collection(`salons/${salonId}/services`);
    const existing = await col.select("name").get();
    const names = new Set(existing.docs.map((d) => normalizeName(String(d.get("name") || ""))));
    const now = Date.now();
    const toCreate = services.filter((svc) => {
      const k = normalizeName(svc.name);
      if (!k || names.has(k)) return false;
      names.add(k);
      return true;
    });
    for (let i = 0; i < toCreate.length; i += 400) {
      const batch = adminDb.batch();
      toCreate.slice(i, i + 400).forEach((svc) => {
        const id = `legacy_svc_${legacyServiceKey(svc.name)}`;
        batch.set(col.doc(id), {
          id,
          name: svc.name,
          category: svc.category || "Outros",
          price: svc.price,
          priceType: svc.priceType,
          durationMinutes: svc.durationMinutes,
          description: "",
          type: "service",
          onlineBookingEnabled: false,
          isActive: true,
          source: "legacy_import",
          createdAt: now,
          updatedAt: now,
        });
      });
      await batch.commit();
    }
    return res.json({ created: toCreate.length, alreadyExisted: services.length - toCreate.length });
  } catch (err: unknown) {
    console.error("[import-legacy-services]", salonId, err);
    return res.status(500).json({ error: "Não foi possível cadastrar os serviços." });
  }
});

/**
 * Desfaz o cadastro de serviços vindos do sistema anterior: apaga só os que têm source "legacy_import"
 * e não são usados por nenhum agendamento. Nunca toca nos serviços cadastrados pelo salão.
 */
router.post("/undo-legacy-services", adminLimiter, async (req: Request, res: Response) => {
  const salonId = String(req.body?.salonId || "");
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(salonId)) return res.status(400).json({ error: "salonId inválido." });
  const auth = await authorizeSalonAccess(req, salonId, SALON_MANAGEMENT_ROLES);
  if (auth.ok === false) return res.status(auth.status).json({ error: auth.error });
  try {
    const adminDb = getAdminDb();
    const base = `salons/${salonId}`;
    const [imported, appts] = await Promise.all([
      adminDb.collection(`${base}/services`).where("source", "==", "legacy_import").get(),
      adminDb.collection(`${base}/appointments`).select("serviceId").get(),
    ]);
    const used = new Set(appts.docs.map((d) => String(d.get("serviceId") || "")));
    const removable = imported.docs.filter((d) => !used.has(d.id));
    for (let i = 0; i < removable.length; i += 400) {
      const batch = adminDb.batch();
      removable.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    return res.json({ removed: removable.length, keptInUse: imported.size - removable.length });
  } catch (err: unknown) {
    console.error("[undo-legacy-services]", salonId, err);
    return res.status(500).json({ error: "Não foi possível desfazer." });
  }
});

/**
 * Rotina única (só admin da plataforma): converte os registros de uma importação antiga para o
 * formato atual (ids "legacy_", origem "legacy_import" e textos neutros). Pode rodar mais de uma vez.
 * Será removida depois de usada.
 */
const OLD_IMPORT_PREFIX = "avec";
router.post("/legacy-import/normalize", adminLimiter, async (req: Request, res: Response) => {
  const salonId = String(req.body?.salonId || "");
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(salonId)) return res.status(400).json({ error: "salonId inválido." });
  const auth = await authorizeSalonAccess(req, salonId, SALON_MANAGEMENT_ROLES);
  if (auth.ok === false) return res.status(auth.status).json({ error: auth.error });
  if (!auth.ctx.isPlatformAdmin) return res.status(403).json({ error: "Só o admin da plataforma." });
  try {
    const adminDb = getAdminDb();
    const base = `salons/${salonId}`;
    const oldSource = `${OLD_IMPORT_PREFIX}_import`;
    const now = Date.now();
    const svcSnap = await adminDb.collection(`${base}/services`).where("source", "==", oldSource).get();
    const svcMap = new Map<string, string>();
    let services = 0;
    for (const d of svcSnap.docs) {
      const newId = d.id.startsWith(`${OLD_IMPORT_PREFIX}_svc_`) ? d.id.replace(`${OLD_IMPORT_PREFIX}_svc_`, "legacy_svc_") : d.id;
      svcMap.set(d.id, newId);
      const batch = adminDb.batch();
      batch.set(adminDb.doc(`${base}/services/${newId}`), { ...d.data(), id: newId, source: "legacy_import", updatedAt: now });
      if (newId !== d.id) batch.delete(d.ref);
      await batch.commit();
      services += 1;
    }
    const apptSnap = await adminDb.collection(`${base}/appointments`).where("source", "==", oldSource).get();
    let appointments = 0;
    const clean = (v: unknown) =>
      String(v || "")
        .replace(/Migrado do Avec/gi, "Importado do sistema anterior")
        .replace(/Migração do Avec/gi, "Importação do sistema anterior")
        .replace(/Avec/gi, "sistema anterior");
    for (let i = 0; i < apptSnap.docs.length; i += 200) {
      const batch = adminDb.batch();
      for (const d of apptSnap.docs.slice(i, i + 200)) {
        const a = d.data();
        const newId = d.id.startsWith(`${OLD_IMPORT_PREFIX}_`) ? `legacy_${d.id.slice(OLD_IMPORT_PREFIX.length + 1)}` : d.id;
        const data: Record<string, unknown> = {
          ...a,
          id: newId,
          source: "legacy_import",
          notes: clean(a.notes),
          createdByName: "Importação do sistema anterior",
          serviceId: svcMap.get(String(a.serviceId || "")) || a.serviceId,
          clientId: String(a.clientId || "").replace(`client_guest_${OLD_IMPORT_PREFIX}_`, "client_guest_legacy_"),
          updatedAt: now,
        };
        batch.set(adminDb.doc(`${base}/appointments/${newId}`), data);
        if (newId !== d.id) batch.delete(d.ref);
        appointments += 1;
      }
      await batch.commit();
    }
    return res.json({ services, appointments });
  } catch (err: unknown) {
    console.error("[legacy-import/normalize]", salonId, err);
    return res.status(500).json({ error: "Falha ao converter." });
  }
});

router.post("/whatsapp-settings", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = whatsappSettingsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Dados de configuração inválidos." });
    }

    const {
      salonId,
      enabled,
      phoneNumberId,
      wabaId,
      accessToken,
      webhookSecret,
      defaultMessageTemplate,
      webhookVerifyToken,
      confirmationTemplateName,
      confirmationTemplateLanguage,
      autoConfirmDayBefore,
    } = parsed.data;

    const auth = await authorizeSalonAccess(req, salonId, SALON_MANAGEMENT_ROLES);
    if ("error" in auth) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const adminDb = getAdminDb();
    const docRef = adminDb.collection(`salons/${salonId}/integrations`).doc("whatsapp");
    const existingSnap = await docRef.get();
    const existing = existingSnap.exists ? (existingSnap.data() as Partial<WhatsAppIntegrationConfig>) : {};

    const plainToken =
      accessToken && accessToken.length > 0 ? accessToken : decryptSecret(existing.accessToken);
    const finalWebhookSecret =
      webhookSecret !== undefined && webhookSecret.length > 0
        ? webhookSecret
        : existing.webhookSecret || "";

    // Token sempre salvo criptografado. Sem a chave no servidor, não aceitamos token novo.
    let finalToken = "";
    if (plainToken) {
      if (!isTokenEncryptionConfigured()) {
        if (accessToken) {
          return res.status(503).json({
            error:
              "O servidor ainda não está pronto para guardar tokens com segurança (chave de criptografia ausente). Fale com o suporte do LumièreOS.",
          });
        }
        finalToken = String(existing.accessToken || "");
      } else {
        finalToken = encryptSecret(plainToken);
      }
    }

    if (enabled && (!phoneNumberId || !finalToken)) {
      return res.status(400).json({
        error: "Para ativar a API oficial do WhatsApp, informe o Phone Number ID e o Token de Acesso.",
      });
    }

    const verifyTokenToSave =
      webhookVerifyToken || existing.webhookVerifyToken || `lumiere_${salonId.slice(0, 8)}`;

    await docRef.set(
      {
        enabled,
        phoneNumberId,
        wabaId: wabaId || "",
        accessToken: finalToken,
        webhookSecret: finalWebhookSecret,
        defaultMessageTemplate: defaultMessageTemplate || existing.defaultMessageTemplate || DEFAULT_TEMPLATE,
        webhookVerifyToken: verifyTokenToSave,
        confirmationTemplateName:
          confirmationTemplateName !== undefined
            ? confirmationTemplateName
            : existing.confirmationTemplateName || "",
        confirmationTemplateLanguage:
          confirmationTemplateLanguage || existing.confirmationTemplateLanguage || "pt_BR",
        autoConfirmDayBefore:
          autoConfirmDayBefore !== undefined ? autoConfirmDayBefore : existing.autoConfirmDayBefore === true,
        updatedAt: Date.now(),
        updatedBy: auth.ctx.uid,
      },
      { merge: true }
    );

    await syncWebhookRoutingIndexes(adminDb, salonId, verifyTokenToSave, phoneNumberId);

    // Inscreve o app na WABA para a Meta passar a enviar mensagens recebidas e status de entrega.
    let wabaSubscription: { ok: boolean; error?: string } | undefined;
    if (enabled && wabaId && plainToken) {
      wabaSubscription = await subscribeAppToWaba(wabaId, plainToken);
      await adminDb
        .doc(`salons/${salonId}/integrations/whatsapp`)
        .set(
          {
            wabaSubscribed: wabaSubscription.ok,
            wabaSubscriptionError: wabaSubscription.ok ? null : wabaSubscription.error || null,
            wabaSubscriptionCheckedAt: Date.now(),
          },
          { merge: true }
        )
        .catch(() => null);
      if (!wabaSubscription.ok) {
        console.warn("[WhatsApp Settings] Falha ao inscrever app na WABA:", wabaSubscription.error);
      }
    }

    return res.json({
      success: true,
      enabled,
      ...(wabaSubscription ? { wabaSubscription } : {}),
      hasAccessToken: Boolean(finalToken),
      hasWebhookSecret: Boolean(finalWebhookSecret),
      webhookVerifyToken: verifyTokenToSave,
    });
  } catch (err) {
    console.error("[WhatsApp Settings POST]", err);
    return res.status(500).json({ error: "Erro ao salvar configurações de WhatsApp." });
  }
});

// =====================================================
// 2. ENVIAR CONFIRMAÇÃO DE HORÁRIO VIA WHATSAPP (API OU LINK)
// =====================================================

const sendConfirmationSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  appointmentId: z.string().regex(SAFE_ID_REGEX),
  origin: z.string().url().optional(),
});

interface ConfirmationDispatchInput {
  adminDb: ReturnType<typeof getAdminDb>;
  salonId: string;
  appointmentId: string;
  apptRef: FirebaseFirestore.DocumentReference;
  apptData: FirebaseFirestore.DocumentData;
  salonSnap: FirebaseFirestore.DocumentSnapshot;
  waSnap: FirebaseFirestore.DocumentSnapshot;
  baseOrigin: string;
  /** Rotina automática: só grava algo no agendamento se a mensagem saiu pela API oficial. */
  onlyIfCloudSent?: boolean;
}

/** Envia o pedido de confirmação de um agendamento (usado pelo botão da recepção e pela rotina da véspera). */
async function dispatchAppointmentConfirmation(input: ConfirmationDispatchInput) {
  const { adminDb, salonId, appointmentId, apptRef, apptData, salonSnap, waSnap, baseOrigin } = input;
    let rawPhone = String(apptData.clientPhone || "").trim();
    if (!rawPhone && apptData.clientId && apptData.clientId !== "consumidor-final" && apptData.clientId !== "manual") {
      const clientSnap = await adminDb.doc(`salons/${salonId}/clients/${apptData.clientId}`).get();
      if (clientSnap.exists) {
        rawPhone = String(clientSnap.data()?.phone || "").trim();
      }
    }

    const cleanPhone = normalizeBrazilPhone(rawPhone);
    const salonName = String(salonSnap.data()?.name || "LumièreOS");
    const confirmToken =
      typeof apptData.confirmToken === "string" && apptData.confirmToken.length >= 16
        ? apptData.confirmToken
        : crypto.randomBytes(16).toString("hex");

    const confirmUrl = `${baseOrigin}/confirmar-agendamento?salon=${encodeURIComponent(
      salonId
    )}&id=${encodeURIComponent(appointmentId)}&token=${encodeURIComponent(confirmToken)}`;

    const waConfig = waSnap.exists ? (waSnap.data() as Partial<WhatsAppIntegrationConfig>) : {};
    const template = waConfig.defaultMessageTemplate || DEFAULT_TEMPLATE;
    const firstName = String(apptData.clientName || "Cliente").trim().split(/\s+/)[0] || "Cliente";

    const messageText = template
      .replace(/\{cliente\}/g, firstName)
      .replace(/\{cliente_completo\}/g, String(apptData.clientName || "Cliente"))
      .replace(/\{salao\}/g, salonName)
      .replace(/\{servico\}/g, String(apptData.serviceName || "Atendimento"))
      .replace(/\{profissional\}/g, String(apptData.professionalName || "Nossa equipe"))
      .replace(/\{data\}/g, formatDateBR(apptData.date))
      .replace(/\{hora\}/g, String(apptData.time || ""))
      .replace(/\{link\}/g, confirmUrl);

    const whatsappUrl = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(messageText)}`
      : `https://wa.me/?text=${encodeURIComponent(messageText)}`;

    const now = Date.now();
    let sentViaCloudApi = false;
    let cloudApiError: string | undefined;
    let whatsappMessageId: string | undefined;

    const waAccessToken = decryptSecret(waConfig.accessToken);
    let sentWith: "template" | "interactive" | undefined;

    if (waConfig.enabled && waConfig.phoneNumberId && waAccessToken && cleanPhone) {
      const confirmPayload = `CONFIRM_APPT|${salonId}|${appointmentId}|${confirmToken}`;
      const cancelPayload = `CANCEL_APPT|${salonId}|${appointmentId}|${confirmToken}`;
      const templateName = String(waConfig.confirmationTemplateName || "").trim();

      // Mensagem iniciada pelo salão: fora da janela de 24h a Meta só aceita MODELO APROVADO.
      // Ordem das variáveis do modelo: {{1}} cliente, {{2}} salão, {{3}} serviço,
      // {{4}} profissional, {{5}} data, {{6}} hora. Botões: 1 Confirmar, 2 Cancelar.
      const result = templateName
        ? await sendCloudTemplate(waConfig.phoneNumberId, waAccessToken, {
            to: cleanPhone,
            templateName,
            languageCode: String(waConfig.confirmationTemplateLanguage || "pt_BR"),
            bodyParams: [
              firstName,
              salonName,
              String(apptData.serviceName || "Atendimento"),
              String(apptData.professionalName || "Nossa equipe"),
              formatDateBR(apptData.date),
              String(apptData.time || ""),
            ],
            quickReplyPayloads: [confirmPayload, cancelPayload],
          })
        : await sendCloudMessage(waConfig.phoneNumberId, waAccessToken, {
            to: cleanPhone,
            type: "interactive",
            interactive: {
              type: "button",
              header: { type: "text", text: salonName.slice(0, 60) },
              body: {
                text: `Olá ${firstName}! Confirmamos seu horário de ${apptData.serviceName || "atendimento"} com ${
                  apptData.professionalName || "nossa equipe"
                } para o dia ${formatDateBR(apptData.date)} às ${apptData.time}?\n\nVocê também pode confirmar pelo link: ${confirmUrl}`.slice(
                  0,
                  1024
                ),
              },
              action: {
                buttons: [
                  { type: "reply", reply: { id: confirmPayload, title: "Confirmar horário" } },
                  { type: "reply", reply: { id: cancelPayload, title: "Cancelar" } },
                ],
              },
            },
          });

      if (result.ok && result.waMessageId) {
        sentViaCloudApi = true;
        whatsappMessageId = result.waMessageId;
        sentWith = templateName ? "template" : "interactive";
        await adminDb
          .doc(`salons/${salonId}/whatsappMessages/${result.waMessageId}`)
          .set({
            waMessageId: result.waMessageId,
            kind: "appointment_confirmation",
            sentWith,
            ...(templateName ? { templateName } : {}),
            appointmentId,
            toPhone: cleanPhone,
            status: "accepted",
            createdAt: now,
            updatedAt: now,
          })
          .catch((e) => console.error("[WhatsApp] Falha ao registrar mensagem enviada", e));
        await recordWhatsAppSend(salonId, templateName ? "template" : "service");
      } else {
        cloudApiError =
          result.errorCode === 131047 && !templateName
            ? "A cliente não conversou com o salão nas últimas 24 horas. Para enviar a confirmação automática, cadastre o nome do modelo aprovado na Meta nas configurações do WhatsApp."
            : result.error;
      }
    }

    if (input.onlyIfCloudSent && !sentViaCloudApi) {
      return { sentViaCloudApi, sentWith, cloudApiError, whatsappUrl, confirmUrl, messageText, phoneFound: Boolean(cleanPhone) };
    }

    await apptRef.set(
      {
        confirmToken,
        confirmationStatus:
          apptData.status === "confirmed" ? "confirmed_by_client" : "awaiting_client",
        whatsappSentAt: now,
        confirmationChannel: sentViaCloudApi ? "whatsapp_cloud" : "whatsapp_link",
        ...(whatsappMessageId
          ? { whatsappMessageId, whatsappDeliveryStatus: "accepted", whatsappDeliveryError: null }
          : {}),
        ...(rawPhone && !apptData.clientPhone ? { clientPhone: rawPhone } : {}),
        updatedAt: now,
      },
      { merge: true }
    );

    return { sentViaCloudApi, sentWith, cloudApiError, whatsappUrl, confirmUrl, messageText, phoneFound: Boolean(cleanPhone) };
}

/** Data de amanhã no fuso de Brasília (AAAA-MM-DD). */
function tomorrowInSaoPaulo(now = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Rotina diária (cron da Vercel): para cada salão com a confirmação da véspera ligada e o modelo
 * aprovado, envia o pedido de confirmação dos agendamentos de amanhã que ainda não receberam.
 * Idempotente: quem já recebeu (whatsappSentAt) ou já confirmou não recebe de novo.
 */
export async function runDayBeforeConfirmations(baseOrigin: string) {
  const adminDb = getAdminDb();
  const date = tomorrowInSaoPaulo();
  const summary = { date, salons: 0, sent: 0, skipped: 0, failed: 0 };
  // Lê os salões e a integração de cada um (evita índice de grupo de coleções, publicado à mão).
  const salons = await adminDb.collection("salons").select("name").get();
  for (const salonSnap of salons.docs) {
    const salonId = salonSnap.id;
    const waSnap = await adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get();
    if (!waSnap.exists) continue;
    const wa = waSnap.data() as Partial<WhatsAppIntegrationConfig>;
    if (wa.autoConfirmDayBefore !== true) continue;
    if (!wa.enabled || !wa.phoneNumberId || !String(wa.confirmationTemplateName || "").trim()) continue;
    if (await whatsappAutoSendBlocked(salonId)) {
      summary.skipped += 1;
      continue; // limite mensal do WhatsApp atingido: envios automáticos param
    }
    summary.salons += 1;
    const appts = await adminDb.collection(`salons/${salonId}/appointments`).where("date", "==", date).get();
    for (const apptDoc of appts.docs) {
      const a = apptDoc.data();
      if (a.isBlock || a.status !== "scheduled" || a.whatsappSentAt || a.confirmationStatus === "confirmed_by_client") {
        summary.skipped += 1;
        continue;
      }
      try {
        const r = await dispatchAppointmentConfirmation({
          adminDb,
          salonId,
          appointmentId: apptDoc.id,
          apptRef: apptDoc.ref,
          apptData: a,
          salonSnap,
          waSnap,
          baseOrigin,
          onlyIfCloudSent: true,
        });
        if (r.sentViaCloudApi) summary.sent += 1;
        else summary.failed += 1;
      } catch (err) {
        summary.failed += 1;
        console.error("[Confirmação da véspera]", salonId, apptDoc.id, err);
      }
    }
  }
  return summary;
}

router.post("/send-whatsapp-confirmation", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = sendConfirmationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Parâmetros inválidos para envio de confirmação." });
    }

    const { salonId, appointmentId, origin } = parsed.data;
    const auth = await authorizeSalonAccess(req, salonId, SALON_OPERATIONAL_ROLES);
    if ("error" in auth) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const adminDb = getAdminDb();
    const apptRef = adminDb.doc(`salons/${salonId}/appointments/${appointmentId}`);
    const [apptSnap, salonSnap, waSnap] = await Promise.all([
      apptRef.get(),
      adminDb.doc(`salons/${salonId}`).get(),
      adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get(),
    ]);

    // As clientes são do salão: profissional só fala com elas se a proprietária liberar.
    if (
      auth.ctx.role === "professional" &&
      (salonSnap.data()?.teamPolicy || {}).professionalsCanContactClients !== true
    ) {
      return res.status(403).json({ error: "O contato com as clientes é feito pelo salão. Peça à recepção para confirmar." });
    }

    if (!apptSnap.exists) {
      return res.status(404).json({ error: "Agendamento não encontrado." });
    }

    const apptData = apptSnap.data() || {};
    if (apptData.isBlock || apptData.status === "blocked") {
      return res.status(400).json({ error: "Bloqueios de horário não aceitam confirmação de cliente." });
    }
    if (apptData.status === "canceled" || apptData.status === "completed") {
      return res.status(400).json({ error: "Não é possível solicitar confirmação para agendamentos concluídos ou cancelados." });
    }

    const result = await dispatchAppointmentConfirmation({
      adminDb,
      salonId,
      appointmentId,
      apptRef,
      apptData,
      salonSnap,
      waSnap,
      baseOrigin: resolvePublicOrigin(req, origin),
    });

    return res.json({
      success: true,
      mode: result.sentViaCloudApi ? "whatsapp_cloud" : "wa_link",
      ...result,
    });
  } catch (err) {
    console.error("[Appointments Send WhatsApp Confirmation]", err);
    return res.status(500).json({ error: "Erro ao preparar confirmação via WhatsApp." });
  }
});

// =====================================================
// 3. ATUALIZAÇÃO DE STATUS AUTHENTICADA (SUPORTE PROFISSIONAL & RECEPÇÃO)
// =====================================================

const updateStatusSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  appointmentId: z.string().regex(SAFE_ID_REGEX),
  status: z.enum([
    "scheduled",
    "confirmed",
    "waiting",
    "in_service",
    "completed",
    "canceled",
    "no_show",
    "blocked",
  ]),
});

router.post("/update-status", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Parâmetros de status inválidos." });
    }

    const { salonId, appointmentId, status } = parsed.data;
    const auth = await authorizeSalonAccess(req, salonId, SALON_OPERATIONAL_ROLES);
    if ("error" in auth) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const adminDb = getAdminDb();
    const apptRef = adminDb.doc(`salons/${salonId}/appointments/${appointmentId}`);
    const apptSnap = await apptRef.get();
    if (!apptSnap.exists) {
      return res.status(404).json({ error: "Agendamento não encontrado." });
    }

    const apptData = apptSnap.data() || {};
    if (auth.ctx.role === "professional") {
      const ownProSnap = await adminDb
        .collection(`salons/${salonId}/professionals`)
        .where("email", "==", auth.ctx.email)
        .limit(3)
        .get()
        .catch(() => null);
      const allowedProfIds = new Set<string>([auth.ctx.uid]);
      ownProSnap?.forEach((d) => allowedProfIds.add(d.id));
      if (!allowedProfIds.has(String(apptData.professionalId || ""))) {
        return res.status(403).json({ error: "Você só pode alterar o status dos seus próprios atendimentos." });
      }
    }

    const actorDoc = auth.ctx.uid ? await adminDb.doc(`users/${auth.ctx.uid}`).get().catch(() => null) : null;
    const actorData = actorDoc?.data() || {};
    const actorPerms = (actorData.permissions || {}) as Record<string, unknown>;
    if (
      !auth.ctx.isPlatformAdmin &&
      !auth.ctx.isSalonOwner &&
      ((status === "canceled" && actorPerms.agenda_cancel === false) ||
        (status === "no_show" && actorPerms.agenda_no_show === false))
    ) {
      return res.status(403).json({ error: "Você não tem permissão para isso. Fale com a proprietária." });
    }

    const now = Date.now();
    const patch: Record<string, unknown> = {
      status,
      updatedAt: now,
    };
    if (status === "confirmed") {
      patch.confirmationStatus = "confirmed_by_client";
      patch.confirmedAt = now;
      patch.confirmationChannel = apptData.confirmationChannel || "manual";
    } else if (status === "canceled") {
      patch.canceledAt = now;
    }
    const actor = {
      uid: auth.ctx.uid,
      name: String(actorData.fullName || actorData.name || auth.ctx.email?.split("@")[0] || "Equipe").slice(0, 80),
    };
    Object.assign(patch, statusAuditFields(status, actor, now), {
      statusLog: FieldValue.arrayUnion(logEntry(status, actor, now)),
    });

    await apptRef.set(patch, { merge: true });

    if (status === "confirmed" || status === "canceled") {
      await dispatchAppointmentPush({
        salonId,
        appointmentId,
        professionalId: apptData.professionalId ? String(apptData.professionalId) : undefined,
        professionalName: apptData.professionalName ? String(apptData.professionalName) : undefined,
        clientName: String(apptData.clientName || "Cliente"),
        serviceName: String(apptData.serviceName || "Atendimento"),
        date: String(apptData.date || ""),
        time: String(apptData.time || ""),
        action: status === "confirmed" ? "confirm" : "cancel",
      }).catch(() => undefined);
    }

    return res.json({ success: true, status });
  } catch (err) {
    console.error("[Appointments Update Status]", err);
    return res.status(500).json({ error: "Erro ao atualizar status do agendamento." });
  }
});

// =====================================================
// 4. LINK PÚBLICO DE CONFIRMAÇÃO DO CLIENTE (SEM LOGIN)
// =====================================================

const publicConfirmQuerySchema = z.object({
  salon: z.string().regex(SAFE_ID_REGEX),
  id: z.string().regex(SAFE_ID_REGEX),
  token: z.string().min(12).max(128),
});

router.get("/public/confirm-info", publicLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = publicConfirmQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: "Link de confirmação inválido ou incompleto." });
    }

    const { salon: salonId, id: appointmentId, token } = parsed.data;
    const adminDb = getAdminDb();

    const [apptSnap, salonSnap] = await Promise.all([
      adminDb.doc(`salons/${salonId}/appointments/${appointmentId}`).get(),
      adminDb.doc(`salons/${salonId}`).get(),
    ]);

    if (!apptSnap.exists || !salonSnap.exists) {
      return res.status(404).json({ error: "Agendamento não localizado." });
    }

    const appt = apptSnap.data() || {};
    const storedToken = String(appt.confirmToken || "");
    if (!storedToken || !safeTimingEqual(storedToken, token)) {
      return res.status(403).json({ error: "Token de confirmação expirado ou inválido." });
    }

    const salon = salonSnap.data() || {};
    const clientFirstName = String(appt.clientName || "Cliente").trim().split(/\s+/)[0] || "Cliente";

    return res.json({
      salonId,
      appointmentId,
      salonName: String(salon.name || "LumièreOS"),
      salonLogoUrl: typeof salon.branding?.logoUrl === "string" ? salon.branding.logoUrl : null,
      salonPhone: String(salon.phone || ""),
      salonAddress: [salon.address, salon.city, salon.state].filter(Boolean).join(" • "),
      clientFirstName,
      serviceName: String(appt.serviceName || "Atendimento"),
      professionalName: String(appt.professionalName || "Profissional"),
      date: String(appt.date || ""),
      time: String(appt.time || ""),
      durationMinutes: Number(appt.serviceDuration) || 45,
      price: typeof appt.price === "number" ? appt.price : null,
      status: String(appt.status || "scheduled"),
      confirmationStatus: String(appt.confirmationStatus || "awaiting_client"),
      confirmedAt: appt.confirmedAt || null,
    });
  } catch (err) {
    console.error("[Public Confirm Info]", err);
    return res.status(500).json({ error: "Erro ao carregar dados da confirmação." });
  }
});

const publicRespondBodySchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  appointmentId: z.string().regex(SAFE_ID_REGEX),
  token: z.string().min(12).max(128),
  decision: z.enum(["confirm", "cancel"]),
  reason: z.string().trim().max(300).optional(),
});

router.post("/public/respond", publicLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = publicRespondBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Dados de confirmação inválidos." });
    }

    const { salonId, appointmentId, token, decision, reason } = parsed.data;
    const adminDb = getAdminDb();
    const apptRef = adminDb.doc(`salons/${salonId}/appointments/${appointmentId}`);
    const apptSnap = await apptRef.get();

    if (!apptSnap.exists) {
      return res.status(404).json({ error: "Agendamento não localizado." });
    }

    const appt = apptSnap.data() || {};
    const storedToken = String(appt.confirmToken || "");
    if (!storedToken || !safeTimingEqual(storedToken, token)) {
      return res.status(403).json({ error: "Token de confirmação inválido." });
    }

    if (appt.status === "completed" || appt.status === "blocked") {
      return res.status(400).json({ error: "Este atendimento já foi finalizado e não pode ser alterado." });
    }

    const now = Date.now();
    const nextStatus = decision === "confirm" ? "confirmed" : "canceled";
    const nextConfirmationStatus =
      decision === "confirm" ? "confirmed_by_client" : "declined_by_client";

    const updatePayload: Record<string, unknown> = {
      status: nextStatus,
      confirmationStatus: nextConfirmationStatus,
      confirmationChannel: "public_link",
      updatedAt: now,
    };

    const clientActor = { uid: "", name: "Cliente (link de confirmação)" };
    Object.assign(updatePayload, statusAuditFields(nextStatus, clientActor, now), {
      statusLog: FieldValue.arrayUnion(logEntry(nextStatus, clientActor, now)),
    });
    if (decision === "confirm") {
      updatePayload.confirmedAt = now;
    } else {
      updatePayload.canceledAt = now;
      if (reason) {
        updatePayload.notes = appt.notes
          ? `${appt.notes}\n[Cancelado pelo cliente]: ${reason}`
          : `[Cancelado pelo cliente]: ${reason}`;
      }
    }

    await apptRef.set(updatePayload, { merge: true });

    await notifyAppointmentDecision({
      salonId,
      appointmentId,
      professionalId: appt.professionalId ? String(appt.professionalId) : undefined,
      clientName: String(appt.clientName || "Cliente"),
      serviceName: String(appt.serviceName || "Atendimento"),
      date: String(appt.date || ""),
      time: String(appt.time || ""),
      decision,
      channelLabel: "WhatsApp / Link",
    });

    return res.json({
      success: true,
      status: nextStatus,
      confirmationStatus: nextConfirmationStatus,
      confirmedAt: decision === "confirm" ? now : null,
    });
  } catch (err) {
    console.error("[Public Confirm Respond]", err);
    return res.status(500).json({ error: "Erro ao registrar sua resposta." });
  }
});

// =====================================================
// 5. WEBHOOK WHATSAPP (META CLOUD API / EVOLUTION / Z-API / TWILIO)
// =====================================================

function classifyWhatsAppReply(rawText: string): "confirm" | "cancel" | null {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return null;
  if (trimmed.includes("👍") || trimmed.includes("✅")) return "confirm";
  if (trimmed.includes("❌") || trimmed.includes("👎")) return "cancel";

  const normalized = trimmed
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

  const confirmPhrases = new Set([
    "SIM",
    "S",
    "CONFIRMO",
    "CONFIRMAR",
    "CONFIRMADO",
    "CONFIRMADA",
    "CONFIRMAR HORARIO",
    "OK",
    "CERTO",
    "FECHADO",
    "PODE CONFIRMAR",
    "ESTOU INDO",
    "VOU",
    "VOU SIM",
    "1",
    "YES",
    "CONFIRM",
  ]);
  const cancelPhrases = new Set([
    "NAO",
    "N",
    "CANCELAR",
    "CANCELA",
    "CANCELADO",
    "DESMARCAR",
    "DESMARCA",
    "REMARCAR",
    "NAO VOU",
    "NAO POSSO",
    "2",
    "NO",
    "CANCEL",
  ]);

  if (confirmPhrases.has(normalized)) return "confirm";
  if (cancelPhrases.has(normalized)) return "cancel";
  if (normalized.startsWith("CONFIRMO ")) return "confirm";
  if (normalized.startsWith("CANCELO ") || normalized.startsWith("QUERO CANCELAR")) return "cancel";
  return null;
}

async function resolveSalonIdForVerifyToken(
  adminDb: FirebaseFirestore.Firestore,
  verifyToken: string,
  preferredSalonId?: string
): Promise<string | null> {
  if (preferredSalonId && SAFE_ID_REGEX.test(preferredSalonId)) {
    const snap = await adminDb
      .doc(`salons/${preferredSalonId}/integrations/whatsapp`)
      .get()
      .catch(() => null);
    const stored = String(snap?.data()?.webhookVerifyToken || `lumiere_${preferredSalonId.slice(0, 8)}`);
    if (safeTimingEqual(stored, verifyToken)) {
      return preferredSalonId;
    }
  }

  const indexSnap = await adminDb
    .collection("whatsappVerifyTokens")
    .doc(sha256Hex(verifyToken))
    .get()
    .catch(() => null);
  if (indexSnap?.exists && indexSnap.data()?.salonId) {
    return String(indexSnap.data()?.salonId);
  }

  const salonsSnap = await adminDb.collection("salons").limit(100).get().catch(() => null);
  if (salonsSnap) {
    for (const sDoc of salonsSnap.docs) {
      const waSnap = await adminDb
        .doc(`salons/${sDoc.id}/integrations/whatsapp`)
        .get()
        .catch(() => null);
      const tokenVal = String(waSnap?.data()?.webhookVerifyToken || "");
      if (tokenVal && safeTimingEqual(tokenVal, verifyToken)) {
        await syncWebhookRoutingIndexes(adminDb, sDoc.id, tokenVal, waSnap?.data()?.phoneNumberId);
        return sDoc.id;
      }
    }
  }

  return null;
}

async function resolveSalonIdForPhoneNumberId(
  adminDb: FirebaseFirestore.Firestore,
  phoneNumberId?: string,
  preferredSalonId?: string
): Promise<string | null> {
  if (preferredSalonId && SAFE_ID_REGEX.test(preferredSalonId)) {
    return preferredSalonId;
  }
  if (!phoneNumberId) return null;

  const routeSnap = await adminDb
    .collection("whatsappPhoneRoutes")
    .doc(sha256Hex(phoneNumberId))
    .get()
    .catch(() => null);
  if (routeSnap?.exists && routeSnap.data()?.salonId) {
    return String(routeSnap.data()?.salonId);
  }

  const salonsSnap = await adminDb.collection("salons").limit(100).get().catch(() => null);
  if (salonsSnap) {
    for (const sDoc of salonsSnap.docs) {
      const waSnap = await adminDb
        .doc(`salons/${sDoc.id}/integrations/whatsapp`)
        .get()
        .catch(() => null);
      if (waSnap?.data()?.phoneNumberId === phoneNumberId) {
        await syncWebhookRoutingIndexes(
          adminDb,
          sDoc.id,
          waSnap.data()?.webhookVerifyToken,
          phoneNumberId
        );
        return sDoc.id;
      }
    }
  }

  return null;
}

function getYesterdayYmdLocal(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function matchAppointmentByPhone(
  adminDb: FirebaseFirestore.Firestore,
  salonId: string,
  senderDigits: string
): Promise<FirebaseFirestore.QueryDocumentSnapshot | null> {
  if (!senderDigits) return null;
  const senderLast8 = senderDigits.slice(-8);

  const phonesMatch = (candidateDigits: string) =>
    Boolean(candidateDigits) &&
    (candidateDigits === senderDigits || candidateDigits.slice(-8) === senderLast8);

  // 1) Prioridade: agendamentos aguardando confirmação do cliente via WhatsApp
  const awaitingSnap = await adminDb
    .collection(`salons/${salonId}/appointments`)
    .where("confirmationStatus", "==", "awaiting_client")
    .limit(50)
    .get()
    .catch(() => null);

  let matchedDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  let latestSentAt = -1;

  if (awaitingSnap && !awaitingSnap.empty) {
    for (const docSnap of awaitingSnap.docs) {
      const d = docSnap.data();
      let apptDigits = normalizeBrazilPhone(String(d.clientPhone || ""));
      if (!apptDigits && d.clientId && d.clientId !== "consumidor-final" && d.clientId !== "manual") {
        const cSnap = await adminDb
          .doc(`salons/${salonId}/clients/${d.clientId}`)
          .get()
          .catch(() => null);
        apptDigits = normalizeBrazilPhone(String(cSnap?.data()?.phone || ""));
      }
      if (phonesMatch(apptDigits)) {
        const sentAt = Number(d.whatsappSentAt || d.updatedAt || 0);
        if (sentAt >= latestSentAt) {
          latestSentAt = sentAt;
          matchedDoc = docSnap;
        }
      }
    }
    if (matchedDoc) return matchedDoc;
  }

  // 2) Fallback: agendamentos 'scheduled' futuros/recentes com o mesmo telefone do cliente
  const minDate = getYesterdayYmdLocal();
  const scheduledSnap = await adminDb
    .collection(`salons/${salonId}/appointments`)
    .where("status", "==", "scheduled")
    .limit(100)
    .get()
    .catch(() => null);

  if (scheduledSnap && !scheduledSnap.empty) {
    const candidates: Array<{ doc: FirebaseFirestore.QueryDocumentSnapshot; key: string }> = [];
    for (const docSnap of scheduledSnap.docs) {
      const d = docSnap.data();
      if (d.isBlock) continue;
      const appDate = String(d.date || "").substring(0, 10);
      if (appDate && appDate < minDate) continue;

      let apptDigits = normalizeBrazilPhone(String(d.clientPhone || ""));
      if (!apptDigits && d.clientId && d.clientId !== "consumidor-final" && d.clientId !== "manual") {
        const cSnap = await adminDb
          .doc(`salons/${salonId}/clients/${d.clientId}`)
          .get()
          .catch(() => null);
        apptDigits = normalizeBrazilPhone(String(cSnap?.data()?.phone || ""));
      }
      if (phonesMatch(apptDigits)) {
        candidates.push({ doc: docSnap, key: `${appDate}T${String(d.time || "00:00")}` });
      }
    }
    candidates.sort((a, b) => a.key.localeCompare(b.key));
    if (candidates.length > 0) {
      return candidates[0].doc;
    }
  }

  return null;
}

async function applyWebhookAppointmentDecision(params: {
  adminDb: FirebaseFirestore.Firestore;
  salonId: string;
  apptRef: FirebaseFirestore.DocumentReference;
  apptData: FirebaseFirestore.DocumentData;
  decision: "confirm" | "cancel";
  channel: string;
  provider: string;
  senderPhone: string;
}): Promise<void> {
  const { adminDb, salonId, apptRef, apptData, decision, channel, provider, senderPhone } = params;
  const now = Date.now();
  const nextStatus = decision === "confirm" ? "confirmed" : "canceled";
  const nextConfStatus = decision === "confirm" ? "confirmed_by_client" : "declined_by_client";

  await apptRef.set(
    {
      status: nextStatus,
      confirmationStatus: nextConfStatus,
      confirmationChannel: channel,
      ...(decision === "confirm" ? { confirmedAt: now } : { canceledAt: now }),
      ...statusAuditFields(nextStatus, { uid: "", name: "Cliente (WhatsApp)" }, now),
      statusLog: FieldValue.arrayUnion(logEntry(nextStatus, { uid: "", name: "Cliente (WhatsApp)" }, now)),
      updatedAt: now,
    },
    { merge: true }
  );

  await adminDb
    .doc(`salons/${salonId}/integrations/whatsapp`)
    .set(
      {
        lastWebhookEvent: {
          timestamp: now,
          provider,
          phone: senderPhone || String(apptData.clientPhone || ""),
          decision,
          appointmentId: apptRef.id,
          clientName: String(apptData.clientName || "Cliente"),
          matched: true,
        },
      },
      { merge: true }
    )
    .catch(() => null);

  await notifyAppointmentDecision({
    salonId,
    appointmentId: apptRef.id,
    professionalId: apptData.professionalId ? String(apptData.professionalId) : undefined,
    clientName: String(apptData.clientName || "Cliente"),
    serviceName: String(apptData.serviceName || "Atendimento"),
    date: String(apptData.date || ""),
    time: String(apptData.time || ""),
    decision,
    channelLabel: provider,
  });
}

async function handleWebhookVerification(req: Request, res: Response) {
  try {
    const mode = String(req.query["hub.mode"] || "");
    const verifyToken = String(req.query["hub.verify_token"] || "");
    const challenge = String(req.query["hub.challenge"] || "");
    const preferredSalonId =
      (typeof req.params.salonId === "string" && req.params.salonId) ||
      (typeof req.query.salonId === "string" && req.query.salonId) ||
      undefined;

    if (mode !== "subscribe" || !verifyToken) {
      return res.status(403).send("Forbidden");
    }

    if (
      process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN &&
      safeTimingEqual(verifyToken, process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN)
    ) {
      return res.status(200).send(challenge);
    }

    const adminDb = getAdminDb();
    const matchedSalonId = await resolveSalonIdForVerifyToken(
      adminDb,
      verifyToken,
      preferredSalonId
    );
    if (matchedSalonId) {
      return res.status(200).send(challenge);
    }

    return res.status(403).send("Verification token mismatch");
  } catch (err) {
    console.error("[WhatsApp Webhook GET]", err);
    return res.status(500).send("Error");
  }
}

router.get("/whatsapp-webhook", handleWebhookVerification);
router.get("/whatsapp-webhook/:salonId", handleWebhookVerification);

interface MetaWebhookBody {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        statuses?: MetaStatusEvent[];
        messages?: Array<{
          id?: string;
          timestamp?: string;
          from?: string;
          type?: string;
          text?: { body?: string };
          interactive?: {
            type?: string;
            button_reply?: { id?: string; title?: string };
          };
          button?: { payload?: string; text?: string };
          image?: MetaMediaPart;
          audio?: MetaMediaPart;
          voice?: MetaMediaPart;
          video?: MetaMediaPart;
          document?: MetaMediaPart & { filename?: string };
          sticker?: MetaMediaPart;
        }>;
      };
    }>;
  }>;
  // Evolution API / Z-API / Twilio / Generic formats
  event?: string;
  data?: {
    key?: { remoteJid?: string; fromMe?: boolean };
    message?: {
      conversation?: string;
      extendedTextMessage?: { text?: string };
      buttonsResponseMessage?: { selectedButtonId?: string; selectedDisplayText?: string };
      templateButtonReplyMessage?: { selectedId?: string; selectedDisplayText?: string };
    };
  };
  fromMe?: boolean;
  phone?: string;
  text?: { message?: string } | string;
  message?: string;
  buttonsResponseMessage?: { buttonId?: string; message?: string };
  From?: string;
  Body?: string;
  ButtonPayload?: string;
  salonId?: string;
  appointmentId?: string;
  buttonId?: string;
  decision?: string;
}

interface MetaMediaPart {
  id?: string;
  mime_type?: string;
  caption?: string;
  filename?: string;
}

interface NormalizedIncomingEvent {
  /** Foto, áudio, vídeo, documento ou figurinha recebidos (o arquivo fica na Meta e é baixado sob demanda). */
  media?: { type: string; id: string; mimeType?: string; caption?: string; fileName?: string };
  provider: string;
  /** Id da mensagem na Meta (wamid): evita responder duas vezes ao mesmo evento reenviado. */
  waMessageId?: string;
  phoneNumberId?: string;
  senderPhone: string;
  buttonId: string;
  textBody: string;
  explicitSalonId?: string;
  explicitAppointmentId?: string;
  explicitDecision?: "confirm" | "cancel";
}

function extractWebhookEvents(body: MetaWebhookBody, paramSalonId?: string): NormalizedIncomingEvent[] {
  const events: NormalizedIncomingEvent[] = [];

  // 1. Meta WhatsApp Cloud API
  if (Array.isArray(body.entry) && body.entry.length > 0) {
    for (const entry of body.entry) {
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change.value;
        const phoneNumberId = value?.metadata?.phone_number_id;
        const messages = Array.isArray(value?.messages) ? value.messages : [];
        for (const msg of messages) {
          const mediaLabel: Record<string, string> = {
            audio: "[áudio]",
            voice: "[áudio]",
            image: "[imagem]",
            video: "[vídeo]",
            document: "[documento]",
            sticker: "[figurinha]",
          };
          const mediaType = String(msg.type || "");
          const mediaPart =
            mediaType === "image" ? msg.image
            : mediaType === "audio" ? msg.audio
            : mediaType === "voice" ? msg.voice
            : mediaType === "video" ? msg.video
            : mediaType === "document" ? msg.document
            : mediaType === "sticker" ? msg.sticker
            : undefined;
          const media = mediaPart?.id
            ? {
                type: mediaType === "voice" ? "audio" : mediaType,
                id: String(mediaPart.id),
                mimeType: mediaPart.mime_type ? String(mediaPart.mime_type) : undefined,
                caption: mediaPart.caption ? String(mediaPart.caption).slice(0, 1024) : undefined,
                fileName: mediaPart.filename ? String(mediaPart.filename).slice(0, 200) : undefined,
              }
            : undefined;
          events.push({
            provider: "WhatsApp Oficial",
            media,
            waMessageId: msg.id ? String(msg.id) : undefined,
            phoneNumberId,
            senderPhone: String(msg.from || ""),
            buttonId: String(msg.interactive?.button_reply?.id || msg.button?.payload || ""),
            textBody: String(
              msg.text?.body ||
                msg.interactive?.button_reply?.title ||
                msg.button?.text ||
                media?.caption ||
                mediaLabel[String(msg.type || "")] ||
                ""
            ),
            // Eventos da Meta são roteados SOMENTE pelo phone_number_id assinado.
            explicitSalonId: undefined,
          });
        }
      }
    }
    return events;
  }

  // 2. Evolution API (messages.upsert)
  if (body.data?.key && body.data.key.fromMe !== true) {
    const jid = String(body.data.key.remoteJid || "");
    const senderDigits = jid.split("@")[0] || "";
    const msg = body.data.message || {};
    events.push({
      provider: "WhatsApp (Evolution)",
      senderPhone: senderDigits,
      buttonId: String(
        msg.buttonsResponseMessage?.selectedButtonId ||
          msg.templateButtonReplyMessage?.selectedId ||
          ""
      ),
      textBody: String(
        msg.conversation ||
          msg.extendedTextMessage?.text ||
          msg.buttonsResponseMessage?.selectedDisplayText ||
          msg.templateButtonReplyMessage?.selectedDisplayText ||
          ""
      ),
      explicitSalonId: paramSalonId || body.salonId,
    });
    return events;
  }

  // 3. Z-API
  if (body.phone && body.fromMe !== true) {
    const zText =
      typeof body.text === "object" && body.text !== null
        ? String(body.text.message || "")
        : typeof body.text === "string"
          ? body.text
          : "";
    events.push({
      provider: "WhatsApp (Z-API)",
      senderPhone: String(body.phone),
      buttonId: String(body.buttonsResponseMessage?.buttonId || body.buttonId || ""),
      textBody: zText || String(body.buttonsResponseMessage?.message || body.message || ""),
      explicitSalonId: paramSalonId || body.salonId,
    });
    return events;
  }

  // 4. Twilio WhatsApp or Generic JSON Webhook
  if (body.From || body.phone || body.buttonId || body.appointmentId || body.message || body.Body) {
    const rawFrom = String(body.From || body.phone || "").replace(/^whatsapp:/i, "");
    const explicitDec =
      body.decision === "confirm" || body.decision === "cancel" ? body.decision : undefined;
    events.push({
      provider: body.From ? "WhatsApp (Twilio)" : "WhatsApp Webhook",
      senderPhone: rawFrom,
      buttonId: String(body.ButtonPayload || body.buttonId || ""),
      textBody: String(body.Body || body.message || (typeof body.text === "string" ? body.text : "")),
      explicitSalonId: paramSalonId || body.salonId,
      explicitAppointmentId: body.appointmentId,
      explicitDecision: explicitDec,
    });
  }

  return events;
}

function isMetaWebhookBody(body: MetaWebhookBody): boolean {
  return body.object === "whatsapp_business_account" || Array.isArray(body.entry);
}

/**
 * Provedores não oficiais (Evolution, Z-API, Twilio, genérico) precisam de um
 * segredo por salão. Sem segredo configurado o evento é recusado (antes era aceito,
 * o que permitia a qualquer pessoa cancelar horários ou injetar mensagens no CRM).
 */
async function validateNonMetaWebhookSecret(
  adminDb: FirebaseFirestore.Firestore,
  salonId: string,
  req: Request
): Promise<boolean> {
  const waSnap = await adminDb
    .doc(`salons/${salonId}/integrations/whatsapp`)
    .get()
    .catch(() => null);
  const configuredSecret = String(waSnap?.data()?.webhookSecret || "").trim();
  if (!configuredSecret) return false;

  const providedSecret = String(
    req.headers["x-webhook-secret"] || req.query.secret || req.query.token || ""
  ).trim();
  return Boolean(providedSecret) && safeTimingEqual(providedSecret, configuredSecret);
}

async function applyDeliveryStatuses(
  adminDb: FirebaseFirestore.Firestore,
  body: MetaWebhookBody
): Promise<number> {
  let applied = 0;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const statuses = Array.isArray(change.value?.statuses) ? change.value!.statuses! : [];
      if (statuses.length === 0) continue;
      const salonId = await resolveSalonIdForPhoneNumberId(
        adminDb,
        change.value?.metadata?.phone_number_id
      );
      if (!salonId) continue;

      for (const raw of statuses) {
        const st = normalizeStatusEvent(raw);
        if (!st) continue;
        const msgRef = adminDb.doc(`salons/${salonId}/whatsappMessages/${st.waMessageId}`);
        const msgSnap = await msgRef.get().catch(() => null);
        const msg = msgSnap?.exists ? msgSnap.data() || {} : {};
        if (!shouldAdvanceStatus(msg.status, st.status)) continue;

        const now = Date.now();
        await msgRef.set(
          {
            waMessageId: st.waMessageId,
            status: st.status,
            [`${st.status}At`]: st.timestampMs,
            ...(st.billable !== undefined ? { billable: st.billable } : {}),
            ...(st.pricingCategory ? { pricingCategory: st.pricingCategory } : {}),
            ...(st.errorCode !== undefined ? { errorCode: st.errorCode } : {}),
            ...(st.errorMessage ? { errorMessage: st.errorMessage } : {}),
            ...(msgSnap?.exists ? {} : { createdAt: now }),
            updatedAt: now,
          },
          { merge: true }
        );
        applied += 1;

        const appointmentId = typeof msg.appointmentId === "string" ? msg.appointmentId : "";
        if (appointmentId && SAFE_ID_REGEX.test(appointmentId)) {
          await adminDb
            .doc(`salons/${salonId}/appointments/${appointmentId}`)
            .set(
              {
                whatsappDeliveryStatus: st.status,
                whatsappDeliveryError: st.status === "failed" ? st.errorMessage || "Falha na entrega." : null,
                updatedAt: now,
              },
              { merge: true }
            )
            .catch(() => null);
        }

        const conversationId = typeof msg.conversationId === "string" ? msg.conversationId : "";
        const crmMessageId = typeof msg.crmMessageId === "string" ? msg.crmMessageId : "";
        if (
          conversationId &&
          crmMessageId &&
          SAFE_ID_REGEX.test(conversationId) &&
          SAFE_ID_REGEX.test(crmMessageId)
        ) {
          await adminDb
            .doc(`salons/${salonId}/crmConversations/${conversationId}/messages/${crmMessageId}`)
            .set(
              {
                deliveryStatus: st.status,
                ...(st.status === "failed" ? { deliveryError: st.errorMessage || "Falha na entrega." } : {}),
              },
              { merge: true }
            )
            .catch(() => null);
        }
      }
    }
  }
  return applied;
}

async function handleWebhookEvents(req: Request, res: Response) {
  try {
    const body = (req.body || {}) as MetaWebhookBody;
    const paramSalonId =
      typeof req.params.salonId === "string" && SAFE_ID_REGEX.test(req.params.salonId)
        ? req.params.salonId
        : typeof req.query.salonId === "string" && SAFE_ID_REGEX.test(req.query.salonId)
          ? req.query.salonId
          : undefined;

    const isMeta = isMetaWebhookBody(body);
    if (isMeta) {
      const appSecret = getMetaAppSecret();
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
      if (!appSecret) {
        console.error("[WhatsApp Webhook] META_APP_SECRET não configurado: evento da Meta recusado.");
        return res.status(503).json({ error: "Webhook não configurado." });
      }
      if (!verifyMetaSignature(rawBody, String(req.headers["x-hub-signature-256"] || ""), appSecret)) {
        // Diagnóstico sem expor segredos: ajuda a distinguir corpo bruto ausente/alterado de App Secret errado.
        console.warn("[WhatsApp Webhook] Assinatura X-Hub-Signature-256 inválida.", {
          rawBodyPresent: Boolean(rawBody),
          rawBodyBytes: rawBody ? rawBody.length : 0,
          contentLength: String(req.headers["content-length"] || ""),
          signatureHeaderPresent: Boolean(req.headers["x-hub-signature-256"]),
          appSecretLength: appSecret.length,
        });
        return res.status(401).json({ error: "Assinatura inválida." });
      }
    }

    const adminDb = getAdminDb();
    const deliveryStatusesApplied = isMeta ? await applyDeliveryStatuses(adminDb, body) : 0;
    const events = extractWebhookEvents(body, paramSalonId);
    const updatedAppointments: Array<{ salonId: string; appointmentId: string; status: string }> = [];

    for (const ev of events) {
      // A. Botão interativo com token embutido: CONFIRM_APPT|salonId|appointmentId|token
      if (
        ev.buttonId.startsWith("CONFIRM_APPT|") ||
        ev.buttonId.startsWith("CANCEL_APPT|")
      ) {
        const parts = ev.buttonId.split("|");
        if (parts.length === 4) {
          const [actionPrefix, salonId, appointmentId, token] = parts;
          if (!SAFE_ID_REGEX.test(salonId) || !SAFE_ID_REGEX.test(appointmentId)) {
            continue;
          }
          const apptRef = adminDb.doc(`salons/${salonId}/appointments/${appointmentId}`);
          const apptSnap = await apptRef.get();
          if (!apptSnap.exists) continue;
          const appt = apptSnap.data() || {};
          const storedToken = String(appt.confirmToken || "");
          if (!storedToken || !safeTimingEqual(storedToken, token)) continue;
          if (appt.status === "completed" || appt.status === "blocked") continue;

          const decision = actionPrefix === "CONFIRM_APPT" ? "confirm" : "cancel";
          await applyWebhookAppointmentDecision({
            adminDb,
            salonId,
            apptRef,
            apptData: appt,
            decision,
            channel: "whatsapp_cloud",
            provider: ev.provider,
            senderPhone: normalizeBrazilPhone(ev.senderPhone),
          });
          updatedAppointments.push({
            salonId,
            appointmentId,
            status: decision === "confirm" ? "confirmed" : "canceled",
          });
        }
        continue;
      }

      // B. Resposta por texto ("SIM", "CONFIRMO", "NAO", "CANCELAR") ou conversa receptiva no CRM
      const resolvedSalonId = await resolveSalonIdForPhoneNumberId(
        adminDb,
        ev.phoneNumberId,
        ev.explicitSalonId
      );
      if (!resolvedSalonId) continue;

      if (!isMeta) {
        const secretOk = await validateNonMetaWebhookSecret(adminDb, resolvedSalonId, req);
        if (!secretOk) continue;
      }

      const decision = ev.explicitDecision || classifyWhatsAppReply(ev.textBody);
      let matchedDoc: FirebaseFirestore.DocumentSnapshot | null = null;

      if (decision) {
        if (ev.explicitAppointmentId && SAFE_ID_REGEX.test(ev.explicitAppointmentId)) {
          const directSnap = await adminDb
            .doc(`salons/${resolvedSalonId}/appointments/${ev.explicitAppointmentId}`)
            .get();
          if (directSnap.exists) matchedDoc = directSnap;
        } else {
          const senderDigits = normalizeBrazilPhone(ev.senderPhone);
          matchedDoc = await matchAppointmentByPhone(adminDb, resolvedSalonId, senderDigits);
        }

        if (matchedDoc && matchedDoc.exists) {
          const d = matchedDoc.data() || {};
          if (d.status !== "completed" && d.status !== "blocked") {
            await applyWebhookAppointmentDecision({
              adminDb,
              salonId: resolvedSalonId,
              apptRef: matchedDoc.ref,
              apptData: d,
              decision,
              channel: ev.phoneNumberId ? "whatsapp_cloud" : "whatsapp_webhook",
              provider: ev.provider,
              senderPhone: normalizeBrazilPhone(ev.senderPhone),
            });
            updatedAppointments.push({
              salonId: resolvedSalonId,
              appointmentId: matchedDoc.id,
              status: decision === "confirm" ? "confirmed" : "canceled",
            });
          }
        }
      }

      // Sempre registrar a mensagem recebida na Caixa de Entrada e Funil do CRM
      if (ev.senderPhone || ev.textBody) {
        const matchedData = matchedDoc?.data();
        const crmResult = await recordInboundWhatsAppToCrm(adminDb, {
          salonId: resolvedSalonId,
          senderPhone: normalizeBrazilPhone(ev.senderPhone) || ev.senderPhone,
          textBody: ev.textBody || (decision === "confirm" ? "Confirmado" : "Mensagem recebida"),
          origin: matchedDoc ? "confirmacao" : "receptivo",
          linkedAppointmentId: matchedDoc?.id,
          linkedAppointmentDate: matchedData?.date ? String(matchedData.date) : undefined,
          linkedAppointmentTime: matchedData?.time ? String(matchedData.time) : undefined,
          linkedAppointmentPrice:
            typeof matchedData?.price === "number" ? matchedData.price : undefined,
          linkedAppointmentService: matchedData?.serviceName
            ? String(matchedData.serviceName)
            : undefined,
          waMessageId: ev.waMessageId,
          media: ev.media,
        }).catch(() => null);

        // Lumi Atendente: responde mensagens de conversa (não as respostas de confirmação "SIM"/"NÃO").
        // Roda depois do 200 para a Meta (waitUntil mantém a função viva na Vercel).
        // Um "sim" que confirmou um horário existente é tratado pelo fluxo de confirmação; os demais vão para a Lumi.
        const handledAsConfirmation = Boolean(decision && matchedDoc);
        // Marcado DEPOIS de gravar: uma mensagem mais nova do cliente terá lastInboundAt maior que isto
        const receivedAt = Date.now();
        // Áudio, foto ou documento sem legenda: a Lumi não entende o conteúdo, então fica para a equipe.
        const mediaWithoutText = Boolean(ev.media && !ev.media.caption);
        if (crmResult?.conversationId && !handledAsConfirmation && ev.phoneNumberId && !mediaWithoutText) {
          scheduleBackground(
            handleInboundForAutoReply({
              salonId: resolvedSalonId,
              conversationId: crmResult.conversationId,
              waMessageId: ev.waMessageId,
              receivedAt,
            })
          );
        }
      }
    }

    return res.status(200).json({
      received: true,
      processedCount: updatedAppointments.length,
      deliveryStatusesApplied,
      updatedAppointments,
    });
  } catch (err) {
    console.error("[WhatsApp Webhook POST]", err);
    return res.status(200).json({ received: true, processedCount: 0, updatedAppointments: [] });
  }
}

/** Trabalho depois da resposta HTTP: na Vercel usa waitUntil; fora dela a promessa segue no processo. */
function scheduleBackground(task: Promise<unknown>) {
  const safe = task.catch((err) => console.error("[Lumi Atendente] tarefa em segundo plano", err));
  try {
    waitUntil(safe);
  } catch {
    void safe;
  }
}

router.post("/whatsapp-webhook", handleWebhookEvents);
router.post("/whatsapp-webhook/:salonId", handleWebhookEvents);

// =====================================================
// 6. SIMULAÇÃO AUTENTICADA DO WEBHOOK PARA TESTE EM TEMPO REAL
// =====================================================

const testWebhookSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  appointmentId: z.string().regex(SAFE_ID_REGEX).optional(),
  decision: z.enum(["confirm", "cancel"]).optional().default("confirm"),
});

router.post("/test-whatsapp-webhook", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = testWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Parâmetros inválidos para simulação do webhook." });
    }

    const { salonId, appointmentId, decision } = parsed.data;
    const auth = await authorizeSalonAccess(req, salonId, SALON_OPERATIONAL_ROLES);
    if ("error" in auth) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const adminDb = getAdminDb();
    let targetDoc: FirebaseFirestore.DocumentSnapshot | null = null;

    if (appointmentId) {
      const snap = await adminDb.doc(`salons/${salonId}/appointments/${appointmentId}`).get();
      if (!snap.exists) {
        return res.status(404).json({ error: "Agendamento não encontrado." });
      }
      targetDoc = snap;
    } else {
      const snap = await adminDb
        .collection(`salons/${salonId}/appointments`)
        .where("status", "==", "scheduled")
        .limit(20)
        .get();
      const nonBlocks = snap.docs.filter((d) => !d.data()?.isBlock);
      if (nonBlocks.length > 0) {
        nonBlocks.sort((a, b) => {
          const ka = `${a.data()?.date || ""}T${a.data()?.time || "00:00"}`;
          const kb = `${b.data()?.date || ""}T${b.data()?.time || "00:00"}`;
          return ka.localeCompare(kb);
        });
        targetDoc = nonBlocks[0];
      }
    }

    if (!targetDoc) {
      return res.status(404).json({
        error: "Nenhum agendamento com status 'Agendado' encontrado para simular a confirmação.",
      });
    }

    const appt = targetDoc.data() || {};
    if (appt.status === "completed" || appt.status === "blocked") {
      return res.status(400).json({
        error: "Agendamentos concluídos ou bloqueios não podem receber confirmação.",
      });
    }

    await applyWebhookAppointmentDecision({
      adminDb,
      salonId,
      apptRef: targetDoc.ref,
      apptData: appt,
      decision,
      channel: "whatsapp_cloud",
      provider: "Webhook WhatsApp (Teste)",
      senderPhone: normalizeBrazilPhone(String(appt.clientPhone || "")),
    });

    return res.json({
      success: true,
      appointmentId: targetDoc.id,
      clientName: String(appt.clientName || "Cliente"),
      status: decision === "confirm" ? "confirmed" : "canceled",
    });
  } catch (err) {
    console.error("[Test WhatsApp Webhook]", err);
    return res.status(500).json({ error: "Erro ao executar simulação do webhook." });
  }
});

export { router as appointmentsRoutes };
