import type { Request } from "express";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { resolvePlatformAdmin, verifyIdToken } from "../shared/auth.js";

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

/** Papéis que podem gastar créditos da Lumi do salão. */
export const LUMI_USAGE_ROLES = new Set(["owner", "admin", "manager", "receptionist", "attendant"]);
/** Papéis que podem ver a carteira e o extrato. */
export const LUMI_WALLET_ROLES = new Set(["owner", "admin", "manager"]);

export class LumiAccessError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface LumiCaller {
  uid: string;
  salonId: string;
  role: string;
  isPlatformAdmin: boolean;
  salonData: Record<string, unknown>;
}

/**
 * Valida o token e descobre o salão do usuário pelo perfil no servidor.
 * O salonId enviado pelo cliente só é aceito se for o mesmo do perfil
 * (ou se o usuário for administrador da plataforma).
 */
export async function resolveLumiCaller(
  req: Request,
  allowedRoles: Set<string>,
  requestedSalonId?: unknown
): Promise<LumiCaller> {
  let decoded: { uid: string };
  try {
    decoded = await verifyIdToken(req);
  } catch {
    throw new LumiAccessError(401, "Faça login novamente para usar a Lumi.");
  }

  const db = getAdminDb();
  const requested = typeof requestedSalonId === "string" && requestedSalonId ? requestedSalonId : "";
  if (requested && !SAFE_ID_REGEX.test(requested)) throw new LumiAccessError(400, "salonId inválido.");

  const [userSnap, isPlatformAdmin] = await Promise.all([
    db.doc(`users/${decoded.uid}`).get(),
    resolvePlatformAdmin(decoded, db),
  ]);
  const userData = userSnap.data() || {};
  const profileSalonId = typeof userData.salonId === "string" ? userData.salonId : "";
  const salonId = requested || profileSalonId;
  if (!salonId) throw new LumiAccessError(403, "Usuário sem salão vinculado.");

  const salonSnap = await db.doc(`salons/${salonId}`).get();
  if (!salonSnap.exists) throw new LumiAccessError(404, "Salão não encontrado.");
  const salonData = salonSnap.data() || {};

  if (salonData.ownerId === decoded.uid) {
    return { uid: decoded.uid, salonId, role: "owner", isPlatformAdmin, salonData };
  }
  if (isPlatformAdmin && requested) {
    return { uid: decoded.uid, salonId, role: "platform_admin", isPlatformAdmin, salonData };
  }

  const role = String(userData.role || "").toLowerCase();
  if (profileSalonId !== salonId || !allowedRoles.has(role)) {
    throw new LumiAccessError(403, "Seu perfil não tem permissão para usar este recurso da Lumi.");
  }
  return { uid: decoded.uid, salonId, role, isPlatformAdmin, salonData };
}

export async function requirePlatformAdmin(req: Request): Promise<{ uid: string }> {
  let decoded: { uid: string };
  try {
    decoded = await verifyIdToken(req);
  } catch {
    throw new LumiAccessError(401, "Autenticação requerida.");
  }
  const ok = await resolvePlatformAdmin(decoded, getAdminDb());
  if (!ok) throw new LumiAccessError(403, "Apenas administradores da plataforma.");
  return { uid: decoded.uid };
}
