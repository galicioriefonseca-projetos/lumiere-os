import { getAdminDb } from "./firebaseAdmin.js";
import { hasMemberPermission, type MemberPermissionKey, type MemberPermissions } from "../../src/lib/memberPermissions.js";

/**
 * Confere no servidor se esta pessoa não tem a permissão (pelo papel e pelos ajustes da proprietária).
 * Dona e admin da plataforma nunca são barrados.
 */
export async function memberPermissionDenied(
  ctx: { uid: string; isPlatformAdmin?: boolean; isSalonOwner?: boolean },
  keys: MemberPermissionKey[]
): Promise<boolean> {
  if (ctx.isPlatformAdmin || ctx.isSalonOwner || !ctx.uid || keys.length === 0) return false;
  const snap = await getAdminDb().doc(`users/${ctx.uid}`).get().catch(() => null);
  const data = snap?.data() || {};
  const perms = (data.permissions || {}) as MemberPermissions;
  // Papel + ajustes da proprietária (tirada = false, liberada a mais = true)
  return keys.some((k) => !hasMemberPermission({ role: String(data.role || ""), permissions: perms }, k));
}

/**
 * A proprietária liberou a mais alguma destas permissões para esta pessoa
 * (vale mesmo que o papel dela não tenha). Conta bloqueada ou de outro salão não vale.
 */
export async function memberPermissionGranted(
  uid: string,
  salonId: string,
  keys: MemberPermissionKey[]
): Promise<boolean> {
  if (!uid || !salonId || keys.length === 0) return false;
  const snap = await getAdminDb().doc(`users/${uid}`).get().catch(() => null);
  const data = snap?.data() || {};
  if (data.salonId !== salonId || data.accessBlocked === true) return false;
  const perms = (data.permissions || {}) as Record<string, unknown>;
  return keys.some((k) => perms[k] === true);
}

export const NO_PERMISSION_ERROR = "Você não tem permissão para isso. Fale com a proprietária.";
