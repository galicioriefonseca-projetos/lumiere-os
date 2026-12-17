import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { getAdminAuth, getAdminDb, isFirebaseAdminCredentialError } from "../shared/firebaseAdmin.js";
import { resolvePlatformAdmin, verifyIdToken } from "../shared/auth.js";
import { adminLimiter } from "../middleware/rateLimiter.js";

const router = Router();
const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MANAGERS = new Set(["owner", "admin", "manager"]);

const accessSchema = z.object({
  salonId: z.string().regex(SAFE_ID),
  userId: z.string().regex(SAFE_ID),
  blocked: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});

/**
 * Bloqueia ou libera o acesso de alguém da equipe ao sistema, sem apagar o profissional
 * (a agenda e o histórico continuam). Bloquear desativa o login no Firebase e derruba as sessões abertas.
 */
router.post("/access", adminLimiter, async (req: Request, res: Response) => {
  const parsed = accessSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pedido inválido." });
  const { salonId, userId, blocked, reason } = parsed.data;
  try {
    const decoded = (await verifyIdToken(req)) as { uid?: string; email?: string };
    const callerUid = String(decoded.uid || "");
    const adminDb = getAdminDb();
    const [salonSnap, callerSnap, targetSnap] = await Promise.all([
      adminDb.doc(`salons/${salonId}`).get(),
      adminDb.doc(`users/${callerUid}`).get(),
      adminDb.doc(`users/${userId}`).get(),
    ]);
    const salon = salonSnap.data() || {};
    const caller = callerSnap.data() || {};
    const isMaster = await resolvePlatformAdmin(decoded, adminDb);
    const callerIsOwner = salon.ownerId === callerUid;
    const callerManages = callerIsOwner || (caller.salonId === salonId && MANAGERS.has(String(caller.role || "")) && caller.accessBlocked !== true);
    if (!isMaster && !callerManages) return res.status(403).json({ error: "Só a gerência pode bloquear acessos." });

    if (!targetSnap.exists) return res.status(404).json({ error: "Essa pessoa ainda não tem conta no sistema." });
    const target = targetSnap.data() || {};
    if (target.salonId !== salonId) return res.status(403).json({ error: "Essa conta não pertence a este salão." });
    if (userId === callerUid) return res.status(400).json({ error: "Você não pode bloquear o seu próprio acesso." });
    if (userId === salon.ownerId || target.role === "owner") return res.status(400).json({ error: "O acesso da proprietária não pode ser bloqueado." });
    if (!isMaster && !callerIsOwner && target.role === "manager" && caller.role === "manager") {
      return res.status(403).json({ error: "Só a proprietária pode bloquear outra gerente." });
    }

    const now = Date.now();
    const byName = String(caller.fullName || caller.name || decoded.email?.split("@")[0] || "Gerência").slice(0, 80);
    await adminDb.doc(`users/${userId}`).set(
      blocked
        ? { accessBlocked: true, accessBlockedAt: now, accessBlockedByName: byName, accessBlockedReason: reason || "", updatedAt: now }
        : { accessBlocked: false, accessUnblockedAt: now, accessUnblockedByName: byName, updatedAt: now },
      { merge: true }
    );
    const auth = getAdminAuth();
    await auth.updateUser(userId, { disabled: blocked }).catch((err: unknown) => {
      if ((err as { code?: string })?.code !== "auth/user-not-found") throw err;
    });
    if (blocked) await auth.revokeRefreshTokens(userId).catch(() => null);

    // Marca no cadastro do profissional ligado, para a tela mostrar o selo
    const profs = await adminDb.collection(`salons/${salonId}/professionals`).where("userId", "==", userId).get().catch(() => null);
    const direct = await adminDb.doc(`salons/${salonId}/professionals/${userId}`).get().catch(() => null);
    const refs = [...(profs?.docs.map((d) => d.ref) || []), ...(direct?.exists ? [direct.ref] : [])];
    await Promise.all(refs.map((ref) => ref.set({ accessBlocked: blocked, updatedAt: now }, { merge: true }).catch(() => null)));

    return res.json({ ok: true, blocked });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) return res.status(503).json({ error: "Serviço administrativo indisponível." });
    const message = err instanceof Error ? err.message : "Erro ao alterar o acesso.";
    const status = /token|auth/i.test(message) ? 401 : 500;
    console.error("[team/access]", salonId, err);
    return res.status(status).json({ error: status === 401 ? "Sessão expirada. Entre de novo." : "Não foi possível alterar o acesso." });
  }
});

export { router as teamRoutes };
