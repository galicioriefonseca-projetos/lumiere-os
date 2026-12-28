import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { getAdminAuth, getAdminDb, isFirebaseAdminCredentialError } from "../shared/firebaseAdmin.js";
import { resolvePlatformAdmin, verifyIdToken } from "../shared/auth.js";
import { adminLimiter } from "../middleware/rateLimiter.js";
import { sanitizeMemberPermissions, MEMBER_PERMISSIONS, ROLE_LABEL } from "../../src/lib/memberPermissions.js";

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
    const callerGrantedTeam =
      caller.salonId === salonId && caller.accessBlocked !== true && (caller.permissions || {}).area_team === true;
    const callerManages =
      callerIsOwner ||
      callerGrantedTeam ||
      (caller.salonId === salonId &&
        MANAGERS.has(String(caller.role || "")) &&
        caller.accessBlocked !== true &&
        (caller.permissions || {}).area_team !== false);
    if (!isMaster && !callerManages) return res.status(403).json({ error: "Só a gerência pode bloquear acessos." });

    if (!targetSnap.exists) return res.status(404).json({ error: "Essa pessoa ainda não tem conta no sistema." });
    const target = targetSnap.data() || {};
    if (target.salonId !== salonId) return res.status(403).json({ error: "Essa conta não pertence a este salão." });
    if (userId === callerUid) return res.status(400).json({ error: "Você não pode bloquear o seu próprio acesso." });
    if (userId === salon.ownerId || target.role === "owner") return res.status(400).json({ error: "O acesso da proprietária não pode ser bloqueado." });
    if (!isMaster && !callerIsOwner && target.role === "manager") {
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

const permissionsSchema = z.object({
  salonId: z.string().regex(SAFE_ID),
  userId: z.string().regex(SAFE_ID),
  permissions: z.record(z.string(), z.boolean()),
});

/**
 * Só a proprietária (ou o admin da plataforma) define o que cada pessoa pode fazer,
 * inclusive a gerente. Grava em users/{uid}.permissions só as diferenças do papel:
 * false = tirada, true = liberada a mais.
 */
router.post("/permissions", adminLimiter, async (req: Request, res: Response) => {
  const parsed = permissionsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pedido inválido." });
  const { salonId, userId } = parsed.data;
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
    const callerIsOwner =
      salon.ownerId === callerUid || (caller.salonId === salonId && (caller.role === "owner" || caller.role === "admin"));
    if (!isMaster && !callerIsOwner) {
      return res.status(403).json({ error: "Só a proprietária pode definir as permissões da equipe." });
    }
    if (!targetSnap.exists) return res.status(404).json({ error: "Essa pessoa ainda não tem conta no sistema." });
    const target = targetSnap.data() || {};
    if (target.salonId !== salonId) return res.status(403).json({ error: "Essa conta não pertence a este salão." });
    if (userId === salon.ownerId || target.role === "owner" || target.role === "admin") {
      return res.status(400).json({ error: "A proprietária sempre tem acesso total." });
    }

    const permissions = sanitizeMemberPermissions(parsed.data.permissions, String(target.role || ""));
    const now = Date.now();
    const byName = String(caller.fullName || caller.name || decoded.email?.split("@")[0] || "Proprietária").slice(0, 80);
    // Substitui o mapa inteiro (sem merge), para que liberar de novo apague a restrição.
    await adminDb.doc(`users/${userId}`).update({
      permissions,
      permissionsUpdatedAt: now,
      permissionsUpdatedByName: byName,
      updatedAt: now,
    });

    const removed = MEMBER_PERMISSIONS.filter((p) => permissions[p.key] === false).map((p) => p.label);
    const granted = MEMBER_PERMISSIONS.filter((p) => permissions[p.key] === true).map((p) => p.label);
    const targetName = String(target.fullName || target.name || target.email || "membro da equipe");
    const logRef = adminDb.collection(`salons/${salonId}/auditLogs`).doc();
    await logRef
      .set({
        id: logRef.id,
        salonId,
        userId: callerUid,
        userName: byName,
        userEmail: String(decoded.email || ""),
        userRole: isMaster ? "platform_admin" : "owner",
        action: "update",
        targetEntity: "user",
        targetId: userId,
        description:
          removed.length || granted.length
            ? `${byName} ajustou as permissões de ${targetName} (${ROLE_LABEL[String(target.role)] || target.role}):` +
              (granted.length ? ` liberou a mais ${granted.join(", ")}.` : "") +
              (removed.length ? ` tirou ${removed.join(", ")}.` : "")
            : `${byName} deixou ${targetName} com as permissões padrão do papel.`,
        details: { permissions },
        createdAt: now,
      })
      .catch(() => null);

    return res.json({ ok: true, permissions });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) return res.status(503).json({ error: "Serviço administrativo indisponível." });
    const message = err instanceof Error ? err.message : "";
    const status = /token|auth/i.test(message) ? 401 : 500;
    console.error("[team/permissions]", salonId, err);
    return res.status(status).json({ error: status === 401 ? "Sessão expirada. Entre de novo." : "Não foi possível salvar as permissões." });
  }
});

const removeSchema = z.object({
  salonId: z.string().regex(SAFE_ID),
  userId: z.string().regex(SAFE_ID),
});

/**
 * Tira uma conta da equipe do salão (ex.: conta de teste ou pessoa que saiu).
 * Não apaga o login nem o histórico: só desliga a conta deste salão.
 * Só a proprietária (ou o admin da plataforma).
 */
router.post("/remove", adminLimiter, async (req: Request, res: Response) => {
  const parsed = removeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pedido inválido." });
  const { salonId, userId } = parsed.data;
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
    const callerIsOwner =
      salon.ownerId === callerUid || (caller.salonId === salonId && (caller.role === "owner" || caller.role === "admin"));
    if (!isMaster && !callerIsOwner) return res.status(403).json({ error: "Só a proprietária pode tirar alguém da equipe." });
    if (!targetSnap.exists) return res.status(404).json({ error: "Conta não encontrada." });
    const target = targetSnap.data() || {};
    if (target.salonId !== salonId) return res.status(403).json({ error: "Essa conta não pertence a este salão." });
    if (userId === callerUid || userId === salon.ownerId || target.role === "owner" || target.role === "admin") {
      return res.status(400).json({ error: "A conta da proprietária não pode ser tirada da equipe." });
    }

    const now = Date.now();
    const byName = String(caller.fullName || caller.name || decoded.email?.split("@")[0] || "Proprietária").slice(0, 80);
    const { FieldValue } = await import("firebase-admin/firestore");
    await adminDb.doc(`users/${userId}`).update({
      salonId: FieldValue.delete(),
      role: FieldValue.delete(),
      permissions: FieldValue.delete(),
      removedFromSalonId: salonId,
      removedFromSalonAt: now,
      removedFromSalonByName: byName,
      updatedAt: now,
    });
    // Desativa (não apaga) o cadastro de profissional ligado, para a agenda e o histórico continuarem
    const profs = await adminDb.collection(`salons/${salonId}/professionals`).where("userId", "==", userId).get().catch(() => null);
    const direct = await adminDb.doc(`salons/${salonId}/professionals/${userId}`).get().catch(() => null);
    const refs = [...(profs?.docs.map((d) => d.ref) || []), ...(direct?.exists ? [direct.ref] : [])];
    await Promise.all(refs.map((ref) => ref.set({ isActive: false, status: "inactive", userId: null, updatedAt: now }, { merge: true }).catch(() => null)));
    await getAdminAuth().revokeRefreshTokens(userId).catch(() => null);

    const targetName = String(target.fullName || target.name || target.email || "membro da equipe");
    const logRef = adminDb.collection(`salons/${salonId}/auditLogs`).doc();
    await logRef
      .set({
        id: logRef.id,
        salonId,
        userId: callerUid,
        userName: byName,
        userEmail: String(decoded.email || ""),
        userRole: isMaster ? "platform_admin" : "owner",
        action: "delete",
        targetEntity: "user",
        targetId: userId,
        description: `${byName} tirou ${targetName} (${String(target.email || "")}) da equipe.`,
        createdAt: now,
      })
      .catch(() => null);
    return res.json({ ok: true });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) return res.status(503).json({ error: "Serviço administrativo indisponível." });
    const message = err instanceof Error ? err.message : "";
    const status = /token|auth/i.test(message) ? 401 : 500;
    console.error("[team/remove]", salonId, err);
    return res.status(status).json({ error: status === 401 ? "Sessão expirada. Entre de novo." : "Não foi possível tirar da equipe." });
  }
});

const policySchema = z.object({
  salonId: z.string().regex(SAFE_ID),
  professionalsCanContactClients: z.boolean(),
});

/** Regras do salão para a equipe. Só a proprietária (ou o admin da plataforma) muda. */
router.post("/policy", adminLimiter, async (req: Request, res: Response) => {
  const parsed = policySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pedido inválido." });
  const { salonId, professionalsCanContactClients } = parsed.data;
  try {
    const decoded = (await verifyIdToken(req)) as { uid?: string; email?: string };
    const callerUid = String(decoded.uid || "");
    const adminDb = getAdminDb();
    const [salonSnap, callerSnap] = await Promise.all([
      adminDb.doc(`salons/${salonId}`).get(),
      adminDb.doc(`users/${callerUid}`).get(),
    ]);
    const salon = salonSnap.data() || {};
    const caller = callerSnap.data() || {};
    const isMaster = await resolvePlatformAdmin(decoded, adminDb);
    const callerIsOwner =
      salon.ownerId === callerUid || (caller.salonId === salonId && (caller.role === "owner" || caller.role === "admin"));
    if (!isMaster && !callerIsOwner) return res.status(403).json({ error: "Só a proprietária muda essa regra." });

    const now = Date.now();
    const byName = String(caller.fullName || caller.name || decoded.email?.split("@")[0] || "Proprietária").slice(0, 80);
    await adminDb.doc(`salons/${salonId}`).set(
      { teamPolicy: { professionalsCanContactClients, updatedAt: now, updatedByName: byName } },
      { merge: true }
    );
    const logRef = adminDb.collection(`salons/${salonId}/auditLogs`).doc();
    await logRef
      .set({
        id: logRef.id,
        salonId,
        userId: callerUid,
        userName: byName,
        userEmail: String(decoded.email || ""),
        userRole: isMaster ? "platform_admin" : "owner",
        action: "update",
        targetEntity: "salon",
        targetId: salonId,
        description: professionalsCanContactClients
          ? `${byName} liberou as profissionais para ver os dados e falar com as clientes.`
          : `${byName} restringiu os dados e o contato das clientes ao salão.`,
        createdAt: now,
      })
      .catch(() => null);
    return res.json({ ok: true });
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) return res.status(503).json({ error: "Serviço administrativo indisponível." });
    const message = err instanceof Error ? err.message : "";
    const status = /token|auth/i.test(message) ? 401 : 500;
    console.error("[team/policy]", salonId, err);
    return res.status(status).json({ error: status === 401 ? "Sessão expirada. Entre de novo." : "Não foi possível salvar." });
  }
});

export { router as teamRoutes };
