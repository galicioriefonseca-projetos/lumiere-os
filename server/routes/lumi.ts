import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { adminLimiter } from "../middleware/rateLimiter.js";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { isClaudeConfigured } from "../lumi/claudeClient.js";
import {
  LUMI_FEATURES,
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
  type MonthlyUsage,
} from "../lumi/creditWallet.js";
import { PurchaseError, createCreditPurchase, listPendingPurchases } from "../lumi/creditPurchase.js";
import { LUMI_WALLET_ROLES, LumiAccessError, requirePlatformAdmin, resolveLumiCaller } from "../lumi/lumiAccess.js";

/**
 * Carteira de créditos da Lumi IA.
 *  GET  /api/lumi/wallet                -> saldo, preços, consumo do mês, projeção, estimativa WhatsApp
 *  PUT  /api/lumi/wallet/limit          -> limite mensal de créditos do salão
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

function whatsappEstimate(config: LumiCreditConfig, usage: MonthlyUsage) {
  const r = config.whatsappRates;
  const billableService = Math.max(0, usage.whatsapp.service - r.serviceFreePerMonth);
  const usd = usage.whatsapp.template * r.utilityTemplateUsd + billableService * r.serviceUsd;
  return {
    templates: usage.whatsapp.template,
    serviceMessages: usage.whatsapp.service,
    freeServiceMessages: r.serviceFreePerMonth,
    estimatedBrl: Number((usd * config.usdToBrl).toFixed(2)),
    perTemplateBrl: Number((r.utilityTemplateUsd * config.usdToBrl).toFixed(4)),
    perServiceBrl: Number((r.serviceUsd * config.usdToBrl).toFixed(4)),
  };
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
      actions: LUMI_FEATURES.map((f) => ({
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

const purchaseSchema = z.object({ packId: z.string().regex(/^[a-z0-9_-]{2,40}$/) });

router.post("/purchase", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, new Set(["owner", "admin"]), req.body?.salonId);
    const { packId } = purchaseSchema.parse(req.body);
    const result = await createCreditPurchase(caller.salonId, caller.salonData, caller.uid, packId);
    return res.json(result);
  } catch (err) {
    if (err instanceof PurchaseError) return res.status(err.status).json({ error: err.message });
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

export { router as lumiRoutes };
