import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { adminLimiter } from "../middleware/rateLimiter.js";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { isClaudeConfigured } from "../lumi/claudeClient.js";
import { getLumiCreditConfig, saveLumiCreditConfig } from "../lumi/creditConfig.js";
import { addCredits, getWallet, listLedger } from "../lumi/creditWallet.js";
import { LUMI_WALLET_ROLES, LumiAccessError, requirePlatformAdmin, resolveLumiCaller } from "../lumi/lumiAccess.js";

/**
 * Carteira de créditos da Lumi IA.
 *  GET  /api/lumi/wallet               -> saldo, extrato e pacotes (dono/gerente)
 *  GET  /api/lumi/admin/config         -> configuração comercial (Master)
 *  PUT  /api/lumi/admin/config         -> salva configuração (Master)
 *  GET  /api/lumi/admin/wallet/:salonId -> carteira de um salão (Master)
 *  POST /api/lumi/admin/grant          -> concede/ajusta créditos manualmente (Master)
 */

const router = Router();
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function handleError(res: Response, err: unknown) {
  if (err instanceof LumiAccessError) return res.status(err.status).json({ error: err.message });
  if (err instanceof z.ZodError) {
    return res.status(400).json({ error: "Dados inválidos.", issues: err.issues.slice(0, 5) });
  }
  console.error("[Lumi wallet]", err);
  return res.status(500).json({ error: err instanceof Error ? err.message : "Erro interno." });
}

router.get("/wallet", adminLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, LUMI_WALLET_ROLES, req.query.salonId);
    const [wallet, ledger, config] = await Promise.all([
      getWallet(caller.salonId),
      listLedger(caller.salonId, 30),
      getLumiCreditConfig(),
    ]);
    return res.json({
      salonId: caller.salonId,
      wallet,
      ledger,
      enabled: config.enabled && isClaudeConfigured(),
      packs: config.packs.filter((p) => p.active),
    });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get("/admin/config", adminLimiter, async (req: Request, res: Response) => {
  try {
    await requirePlatformAdmin(req);
    const config = await getLumiCreditConfig();
    return res.json({ config, claudeConfigured: isClaudeConfigured() });
  } catch (err) {
    return handleError(res, err);
  }
});

router.put("/admin/config", adminLimiter, async (req: Request, res: Response) => {
  try {
    const { uid } = await requirePlatformAdmin(req);
    const config = await saveLumiCreditConfig(req.body?.config, uid);
    return res.json({ config });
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
