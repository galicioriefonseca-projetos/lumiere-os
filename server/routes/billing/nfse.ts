import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { adminLimiter } from "../../middleware/rateLimiter.js";
import { LumiAccessError, requirePlatformAdmin } from "../../lumi/lumiAccess.js";
import {
  NfseError,
  getNfseSettings,
  issueInvoiceForPayment,
  listPaymentsWithInvoices,
  saveNfseSettings,
} from "../../billing/subscriptionInvoices.js";

/**
 * NFS-e das mensalidades (Painel Master).
 *  GET  /api/billing/nfse/settings
 *  PUT  /api/billing/nfse/settings
 *  GET  /api/billing/nfse/payments?salonId=
 *  POST /api/billing/nfse/issue { salonId, paymentId }
 */
const router = Router();
const SAFE_ID = /^[a-zA-Z0-9_-]{1,160}$/;

function fail(res: Response, err: unknown) {
  if (err instanceof LumiAccessError || err instanceof NfseError) return res.status(err.status).json({ error: err.message });
  if (err instanceof z.ZodError) return res.status(400).json({ error: "Dados inválidos.", issues: err.issues.slice(0, 5) });
  console.error("[NFS-e route]", err);
  return res.status(500).json({ error: err instanceof Error ? err.message : "Erro interno." });
}

router.get("/settings", adminLimiter, async (req: Request, res: Response) => {
  try {
    await requirePlatformAdmin(req);
    return res.json({ settings: await getNfseSettings() });
  } catch (err) {
    return fail(res, err);
  }
});

router.put("/settings", adminLimiter, async (req: Request, res: Response) => {
  try {
    const { uid } = await requirePlatformAdmin(req);
    return res.json({ settings: await saveNfseSettings(req.body?.settings, uid) });
  } catch (err) {
    return fail(res, err);
  }
});

router.get("/payments", adminLimiter, async (req: Request, res: Response) => {
  try {
    await requirePlatformAdmin(req);
    const salonId = String(req.query.salonId || "");
    if (!SAFE_ID.test(salonId)) return res.status(400).json({ error: "salonId inválido." });
    return res.json({ payments: await listPaymentsWithInvoices(salonId) });
  } catch (err) {
    return fail(res, err);
  }
});

const issueSchema = z.object({ salonId: z.string().regex(SAFE_ID), paymentId: z.string().regex(SAFE_ID) });

router.post("/issue", adminLimiter, async (req: Request, res: Response) => {
  try {
    await requirePlatformAdmin(req);
    const { salonId, paymentId } = issueSchema.parse(req.body);
    return res.json(await issueInvoiceForPayment(salonId, paymentId));
  } catch (err) {
    return fail(res, err);
  }
});

export { router as nfseRoutes };
