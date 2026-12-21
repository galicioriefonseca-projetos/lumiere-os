import { whatsappEstimate } from "../lumi/usageAlerts.js";
import {
  getWhatsAppUsageStatus,
  releaseWhatsAppMessageLimit,
  setWhatsAppMessageLimit,
} from "../whatsapp/usageCounter.js";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { adminLimiter } from "../middleware/rateLimiter.js";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { isClaudeConfigured } from "../lumi/claudeClient.js";
import {
  LUMI_FEATURES,
  SALON_FEATURES,
  PERSONAL_FEATURES,
  LUMI_FEATURE_LABELS,
  LumiPricingError,
  cheapestCreditBrl,
  getLumiCreditConfig,
  pricingProblems,
  saveLumiCreditConfig,
  worstCaseCostBrl,
  type LumiCreditConfig,
} from "../lumi/creditConfig.js";
import {
  addCredits,
  getMonthlyUsage,
  getWallet,
  listLedger,
  monthKey,
  setMonthlyLimit,
  setWhatsappMonthlyLimit,
  type MonthlyUsage,
} from "../lumi/creditWallet.js";
import { PurchaseError, createCreditPurchase, createPersonalPurchase, listPendingPurchases } from "../lumi/creditPurchase.js";
import { verifyIdToken } from "../shared/auth.js";
import { aiLimiter } from "../middleware/rateLimiter.js";
import { lumiErrorResponse, runLumi } from "../lumi/runLumi.js";
import {
  getActiveSalonId,
  getUserWallet,
  grantBonus,
  listUserLedger,
  reclaimBonus,
  reclaimStaleBonuses,
  resolveProfessionalUser,
} from "../lumi/userWallet.js";
import { LUMI_WALLET_ROLES, LumiAccessError, requirePlatformAdmin, resolveLumiCaller } from "../lumi/lumiAccess.js";

/**
 * Carteira de créditos da Lumi IA.
 *  GET  /api/lumi/wallet                -> saldo, preços, consumo do mês, projeção, estimativa WhatsApp
 *  PUT  /api/lumi/wallet/limit          -> limite mensal de créditos do salão
 *  GET  /api/lumi/whatsapp-usage        -> contador de mensagens do WhatsApp do mês (CRM)
 *  PUT  /api/lumi/wallet/whatsapp-message-limit         -> limite de mensagens enviadas no mês
 *  POST /api/lumi/wallet/whatsapp-message-limit/release -> libera o limite no mês corrente
 *  POST /api/lumi/purchase              -> gera a fatura do Asaas para um pacote (dono/admin)
 *  GET  /api/lumi/admin/config          -> regras comerciais (Master)
 *  PUT  /api/lumi/admin/config          -> salva regras; recusa preço abaixo do custo (Master)
 *  GET  /api/lumi/admin/wallet/:salonId -> carteira de um salão (Master)
 *  POST /api/lumi/admin/grant           -> concede/ajusta créditos manualmente (Master)
 */

const router = Router();
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function handleError(res: Response, err: unknown) {
  if (err instanceof LumiAccessError) return res.status(err.status).json({ error: err.message });
  if (err instanceof LumiPricingError) return res.status(400).json({ error: err.message, problems: err.problems });
  if (err instanceof z.ZodError) {
    return res.status(400).json({ error: "Dados inválidos.", issues: err.issues.slice(0, 5) });
  }
  console.error("[Lumi wallet]", err);
  return res.status(500).json({ error: err instanceof Error ? err.message : "Erro interno." });
}

function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Dia atual e total de dias do mês, no fuso de São Paulo. */
function monthProgress(month: string) {
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const day = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", day: "2-digit" }).format(new Date())
  );
  return { day, daysInMonth };
}

router.get("/wallet", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, LUMI_WALLET_ROLES, req.query.salonId);
    const month = monthKey();
    const [wallet, ledger, config, current, previous, pendingPurchases] = await Promise.all([
      getWallet(caller.salonId),
      listLedger(caller.salonId, 30),
      getLumiCreditConfig(),
      getMonthlyUsage(caller.salonId, month),
      getMonthlyUsage(caller.salonId, previousMonth(month)),
      listPendingPurchases(caller.salonId).catch(() => []),
    ]);
    const { day, daysInMonth } = monthProgress(month);
    const projectedCredits = day > 0 ? Math.round((current.totalCredits / day) * daysInMonth) : current.totalCredits;
    const avgCreditBrl = cheapestCreditBrl(config);

    return res.json({
      salonId: caller.salonId,
      wallet,
      ledger,
      enabled: config.enabled && isClaudeConfigured(),
      packs: config.packs.filter((p) => p.active),
      pendingPurchases,
      /** Valor de referência de 1 crédito (pacote mais vantajoso), para estimativas em R$. */
      creditValueBrl: Number(avgCreditBrl.toFixed(4)),
      actions: SALON_FEATURES.map((f) => ({
        feature: f,
        label: LUMI_FEATURE_LABELS[f],
        credits: config.actionPrices[f],
      })),
      usage: {
        current,
        previous,
        day,
        daysInMonth,
        projectedCredits,
      },
      whatsapp: {
        current: whatsappEstimate(config, current),
        previous: whatsappEstimate(config, previous),
      },
    });
  } catch (err) {
    return handleError(res, err);
  }
});

const purchaseSchema = z.object({
  packId: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  cpfCnpj: z.string().max(20).optional(),
});

router.post("/purchase", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, new Set(["owner", "admin"]), req.body?.salonId);
    const { packId, cpfCnpj } = purchaseSchema.parse(req.body);
    const result = await createCreditPurchase(caller.salonId, caller.salonData, caller.uid, packId, cpfCnpj);
    return res.json(result);
  } catch (err) {
    if (err instanceof PurchaseError) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return handleError(res, err);
  }
});

const limitSchema = z.object({ monthlyLimitCredits: z.number().int().min(0).max(1_000_000) });

router.put("/wallet/limit", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, new Set(["owner", "admin"]), req.body?.salonId);
    const { monthlyLimitCredits } = limitSchema.parse(req.body);
    await setMonthlyLimit(caller.salonId, monthlyLimitCredits, caller.uid);
    return res.json({ monthlyLimitCredits });
  } catch (err) {
    return handleError(res, err);
  }
});

const whatsappLimitSchema = z.object({ whatsappMonthlyLimitBrl: z.number().min(0).max(100_000) });

/** Teto mensal do WhatsApp (custo estimado). Ao atingir, só os envios automáticos param. */
router.put("/wallet/whatsapp-limit", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, new Set(["owner", "admin"]), req.body?.salonId);
    const { whatsappMonthlyLimitBrl } = whatsappLimitSchema.parse(req.body);
    await setWhatsappMonthlyLimit(caller.salonId, whatsappMonthlyLimitBrl, caller.uid);
    return res.json({ whatsappMonthlyLimitBrl });
  } catch (err) {
    return handleError(res, err);
  }
});

// ---------------------------------------------------------------------------
// Contador e limite de mensagens do WhatsApp (CRM)
// ---------------------------------------------------------------------------

/** Contador do mês: respostas x franquia grátis, modelos, o que a Meta cobrou e o limite do salão. */
router.get("/whatsapp-usage", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, LUMI_WALLET_ROLES, req.query.salonId);
    const config = await getLumiCreditConfig();
    const [status, usage] = await Promise.all([
      getWhatsAppUsageStatus(caller.salonId, config.whatsappRates.serviceFreePerMonth),
      getMonthlyUsage(caller.salonId, monthKey()),
    ]);
    return res.json({
      salonId: caller.salonId,
      canManageLimit: ["owner", "admin", "platform_admin"].includes(caller.role),
      ...status,
      estimate: whatsappEstimate(config, usage),
    });
  } catch (err) {
    return handleError(res, err);
  }
});

const whatsappMessageLimitSchema = z.object({
  limitMessages: z.number().int().min(0).max(1_000_000),
});

/** Limite de mensagens enviadas pelo sistema por mês (0 = sem limite). Volta a contar todo dia 1º. */
router.put("/wallet/whatsapp-message-limit", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, new Set(["owner", "admin"]), req.body?.salonId);
    const { limitMessages } = whatsappMessageLimitSchema.parse(req.body);
    await setWhatsAppMessageLimit(caller.salonId, limitMessages, caller.uid);
    return res.json({ limitMessages });
  } catch (err) {
    return handleError(res, err);
  }
});

const whatsappReleaseSchema = z
  .object({
    extraMessages: z.number().int().min(1).max(100_000).optional(),
    untilMonthEnd: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.extraMessages) || v.untilMonthEnd === true, {
    message: "Informe quantas mensagens liberar ou libere até o fim do mês.",
  });

/** Libera o envio depois do limite, só neste mês. A proprietária confirma que as próximas podem ser cobradas. */
router.post("/wallet/whatsapp-message-limit/release", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, new Set(["owner", "admin"]), req.body?.salonId);
    const params = whatsappReleaseSchema.parse(req.body);
    const release = await releaseWhatsAppMessageLimit(caller.salonId, params, caller.uid);
    return res.json({ release });
  } catch (err) {
    return handleError(res, err);
  }
});

function adminView(config: LumiCreditConfig) {
  const model = env.anthropic.model;
  const perCredit = cheapestCreditBrl(config);
  return {
    config,
    model,
    claudeConfigured: isClaudeConfigured(),
    cheapestCreditBrl: Number(perCredit.toFixed(4)),
    problems: pricingProblems(config, model),
    actions: LUMI_FEATURES.map((f) => {
      const worst = worstCaseCostBrl(config, model, f);
      const revenue = config.actionPrices[f] * perCredit;
      return {
        feature: f,
        label: LUMI_FEATURE_LABELS[f],
        credits: config.actionPrices[f],
        worstCaseCostBrl: Number(worst.toFixed(4)),
        minRevenueBrl: Number(revenue.toFixed(4)),
        margin: worst > 0 ? Number((revenue / worst).toFixed(1)) : null,
      };
    }),
  };
}

router.get("/admin/config", adminLimiter, async (req: Request, res: Response) => {
  try {
    await requirePlatformAdmin(req);
    return res.json(adminView(await getLumiCreditConfig()));
  } catch (err) {
    return handleError(res, err);
  }
});

router.put("/admin/config", adminLimiter, async (req: Request, res: Response) => {
  try {
    const { uid } = await requirePlatformAdmin(req);
    const config = await saveLumiCreditConfig(req.body?.config, uid, env.anthropic.model);
    return res.json(adminView(config));
  } catch (err) {
    return handleError(res, err);
  }
});

router.get("/admin/wallet/:salonId", adminLimiter, async (req: Request, res: Response) => {
  try {
    await requirePlatformAdmin(req);
    const salonId = String(req.params.salonId || "");
    if (!SAFE_ID_REGEX.test(salonId)) return res.status(400).json({ error: "salonId inválido." });
    const [wallet, ledger] = await Promise.all([getWallet(salonId), listLedger(salonId, 50)]);
    return res.json({ salonId, wallet, ledger });
  } catch (err) {
    return handleError(res, err);
  }
});

const grantSchema = z.object({
  salonId: z.string().regex(SAFE_ID_REGEX),
  credits: z.number().int().min(-100_000).max(100_000).refine((v) => v !== 0, "Informe uma quantidade."),
  note: z.string().trim().min(3).max(200),
});

router.post("/admin/grant", adminLimiter, async (req: Request, res: Response) => {
  try {
    const { uid } = await requirePlatformAdmin(req);
    const input = grantSchema.parse(req.body);
    const salonSnap = await getAdminDb().doc(`salons/${input.salonId}`).get();
    if (!salonSnap.exists) return res.status(404).json({ error: "Salão não encontrado." });
    const result = await addCredits(input.salonId, input.credits, input.credits > 0 ? "grant" : "adjustment", {
      uid,
      note: input.note,
    });
    return res.json({ balance: result.balance });
  } catch (err) {
    return handleError(res, err);
  }
});

// ===========================================================================
// Carteira pessoal (profissional)
// ===========================================================================

async function requireUser(req: Request): Promise<string> {
  try {
    const decoded = await verifyIdToken(req);
    return decoded.uid;
  } catch {
    throw new LumiAccessError(401, "Faça login novamente.");
  }
}

router.get("/me/wallet", adminLimiter, async (req: Request, res: Response) => {
  try {
    const uid = await requireUser(req);
    await reclaimStaleBonuses(uid);
    const db = getAdminDb();
    const [wallet, ledger, config, activeSalonId, pendingSnap, userSnap] = await Promise.all([
      getUserWallet(uid),
      listUserLedger(uid, 20),
      getLumiCreditConfig(),
      getActiveSalonId(uid),
      db.collection(`users/${uid}/lumiPurchases`).where("status", "==", "pending").limit(20).get(),
      db.doc(`users/${uid}`).get(),
    ]);
    let salonName = "";
    if (activeSalonId) salonName = String((await db.doc(`salons/${activeSalonId}`).get()).data()?.name || "");
    const bonus = activeSalonId ? wallet.bonus[activeSalonId] || 0 : 0;
    const pendingPurchases = pendingSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Record<string, unknown> & { id: string })
      .filter((p) => Date.now() - Number(p.createdAt || 0) < 3 * 86_400_000)
      .map((p) => ({
        id: p.id,
        credits: Number(p.credits || 0),
        priceBrl: Number(p.priceBrl || 0),
        invoiceUrl: String(p.invoiceUrl || ""),
        createdAt: Number(p.createdAt || 0),
      }));
    const lumiBilling = (userSnap.data()?.lumiBilling || {}) as { asaasCustomerId?: string };
    return res.json({
      purchased: wallet.purchased,
      bonus,
      salonName,
      total: bonus + wallet.purchased,
      ledger,
      enabled: config.enabled && isClaudeConfigured(),
      packs: config.packs.filter((p) => p.active),
      pendingPurchases,
      hasBillingProfile: Boolean(lumiBilling.asaasCustomerId),
      actions: PERSONAL_FEATURES.map((f) => ({ feature: f, label: LUMI_FEATURE_LABELS[f], credits: config.actionPrices[f] })),
    });
  } catch (err) {
    return handleError(res, err);
  }
});

const personalPurchaseSchema = z.object({
  packId: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  cpf: z.string().max(20).optional(),
});

router.post("/me/purchase", adminLimiter, async (req: Request, res: Response) => {
  try {
    const uid = await requireUser(req);
    const { packId, cpf } = personalPurchaseSchema.parse(req.body);
    return res.json(await createPersonalPurchase(uid, packId, cpf));
  } catch (err) {
    if (err instanceof PurchaseError) return res.status(err.status).json({ error: err.message });
    return handleError(res, err);
  }
});

const PRO_VOICE = `Você é a Lumi, assistente do LumièreOS para profissionais da beleza (cabeleireiros, manicures, esteticistas, barbeiros, maquiadores).
Escreva em português do Brasil, natural e próximo, sem exageros. Nunca invente preços, promoções, resultados garantidos ou dados que não foram informados.`;

const captionSchema = z.object({
  service: z.string().trim().min(2).max(120),
  details: z.string().trim().max(600).optional(),
  tone: z.enum(["descontraido", "elegante", "tecnico"]).default("descontraido"),
  city: z.string().trim().max(60).optional(),
  withHashtags: z.boolean().default(true),
});

router.post("/me/caption", aiLimiter, async (req: Request, res: Response) => {
  try {
    const uid = await requireUser(req);
    const input = captionSchema.parse(req.body);
    const result = await runLumi({
      salonId: "",
      uid,
      personal: true,
      feature: "pro_caption",
      temperature: 0.8,
      system: PRO_VOICE,
      messages: [
        {
          role: "user",
          content: `Escreva uma legenda de Instagram para a foto de um trabalho meu.
Serviço: ${input.service}
${input.details ? `Detalhes: ${input.details}` : ""}
${input.city ? `Cidade: ${input.city}` : ""}
Tom: ${input.tone}
Regras: até 600 caracteres; gancho na primeira linha; termine com uma chamada para agendar pelo direct ou WhatsApp, sem pressão.${
            input.withHashtags ? " No fim, 5 a 8 hashtags relevantes (inclua a cidade se informada)." : " Sem hashtags."
          }
Responda só com a legenda.`,
        },
      ],
    });
    return res.json({ text: result.text, creditsCharged: result.creditsCharged, creditsBalance: result.balanceAfter });
  } catch (err) {
    if (err instanceof LumiAccessError || err instanceof z.ZodError) return handleError(res, err);
    const { status, body } = lumiErrorResponse(err);
    return res.status(status).json(body);
  }
});

const followupSchema = z.object({
  clientFirstName: z.string().trim().min(1).max(40),
  service: z.string().trim().min(2).max(120),
  goal: z.enum(["retorno", "agradecimento", "avaliacao", "manutencao"]),
  daysSince: z.number().int().min(0).max(730).optional(),
  notes: z.string().trim().max(300).optional(),
});

const FOLLOWUP_GOALS: Record<string, string> = {
  retorno: "convidar a cliente a voltar e agendar de novo",
  agradecimento: "agradecer pela visita de forma calorosa",
  avaliacao: "pedir, com delicadeza, uma avaliação no Google",
  manutencao: "lembrar que está na hora da manutenção do serviço",
};

router.post("/me/followup", aiLimiter, async (req: Request, res: Response) => {
  try {
    const uid = await requireUser(req);
    const input = followupSchema.parse(req.body);
    const result = await runLumi({
      salonId: "",
      uid,
      personal: true,
      feature: "pro_followup",
      temperature: 0.7,
      system: PRO_VOICE,
      messages: [
        {
          role: "user",
          content: `Escreva uma mensagem curta de WhatsApp para minha cliente ${input.clientFirstName}.
Serviço feito: ${input.service}${input.daysSince !== undefined ? ` (há ${input.daysSince} dias)` : ""}.
Objetivo: ${FOLLOWUP_GOALS[input.goal]}.
${input.notes ? `Observações minhas: ${input.notes}` : ""}
Regras: até 300 caracteres, tom pessoal, no máximo 1 emoji, sem parecer propaganda. Responda só com a mensagem.`,
        },
      ],
    });
    return res.json({ text: result.text, creditsCharged: result.creditsCharged, creditsBalance: result.balanceAfter });
  } catch (err) {
    if (err instanceof LumiAccessError || err instanceof z.ZodError) return handleError(res, err);
    const { status, body } = lumiErrorResponse(err);
    return res.status(status).json(body);
  }
});

// ===========================================================================
// Equipe: bonificação de créditos pelo salão
// ===========================================================================

const TEAM_ROLES = new Set(["owner", "admin", "manager"]);

router.get("/team", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, TEAM_ROLES, req.query.salonId);
    const db = getAdminDb();
    const profs = await db.collection(`salons/${caller.salonId}/professionals`).limit(100).get();
    const rows = await Promise.all(
      profs.docs
        .filter((d) => {
          const p = d.data();
          return p.isActive !== false && p.active !== false && !p.deletedAt && p.source !== "tutorial_seed";
        })
        .map(async (d) => {
          const uid = await resolveProfessionalUser(caller.salonId, d.id);
          const wallet = uid ? await getUserWallet(uid) : null;
          return {
            professionalId: d.id,
            name: String(d.data().name || "Profissional"),
            hasAccount: Boolean(uid),
            bonusBalance: wallet ? wallet.bonus[caller.salonId] || 0 : 0,
          };
        })
    );
    const salonWallet = await getWallet(caller.salonId);
    return res.json({ salonBalance: salonWallet.balance, professionals: rows });
  } catch (err) {
    return handleError(res, err);
  }
});

const bonusSchema = z.object({
  professionalId: z.string().regex(SAFE_ID_REGEX),
  credits: z.number().int().min(1).max(10_000),
  reason: z.string().trim().min(3).max(160),
});

router.post("/team/bonus", adminLimiter, async (req: Request, res: Response) => {
  // Bonificação de créditos para profissionais foi retirada a pedido dos salões (dez/2026).
  // Créditos já bonificados continuam valendo e voltam ao salão quando o profissional é desligado.
  if (process.env.LUMI_TEAM_BONUS_ENABLED !== "true") {
    return res.status(410).json({ error: "A bonificação de créditos para profissionais foi desativada." });
  }
  try {
    const caller = await resolveLumiCaller(req, TEAM_ROLES, req.body?.salonId);
    const input = bonusSchema.parse(req.body);
    const db = getAdminDb();
    const profSnap = await db.doc(`salons/${caller.salonId}/professionals/${input.professionalId}`).get();
    if (!profSnap.exists) return res.status(404).json({ error: "Profissional não encontrado." });
    const prof = profSnap.data() || {};
    if (prof.isActive === false || prof.active === false || prof.deletedAt) {
      return res.status(400).json({ error: "Este profissional está inativo." });
    }
    const uid = await resolveProfessionalUser(caller.salonId, input.professionalId);
    if (!uid) {
      return res.status(400).json({ error: "Este profissional ainda não tem acesso ao sistema. Envie o convite primeiro." });
    }
    const result = await grantBonus({
      salonId: caller.salonId,
      uid,
      credits: input.credits,
      reason: input.reason,
      grantedBy: caller.uid,
      professionalName: String(prof.name || "profissional"),
    });
    return res.json(result);
  } catch (err) {
    if ((err as { code?: string })?.code === "LUMI_NO_CREDITS") {
      const { status, body } = lumiErrorResponse(err);
      return res.status(status).json(body);
    }
    return handleError(res, err);
  }
});

const reclaimSchema = z.object({ professionalId: z.string().regex(SAFE_ID_REGEX) });

/** Chamado ao inativar/excluir um profissional: devolve ao salão a bonificação não usada. */
router.post("/team/reclaim", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, TEAM_ROLES, req.body?.salonId);
    const { professionalId } = reclaimSchema.parse(req.body);
    const uid = await resolveProfessionalUser(caller.salonId, professionalId);
    if (!uid) return res.json({ returned: 0 });
    const returned = await reclaimBonus(caller.salonId, uid, "profissional desligado", caller.uid);
    return res.json({ returned });
  } catch (err) {
    return handleError(res, err);
  }
});

export { router as lumiRoutes };
