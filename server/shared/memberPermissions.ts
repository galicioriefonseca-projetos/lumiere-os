import { getAdminDb } from "./firebaseAdmin.js";
import type { MemberPermissionKey } from "../../src/lib/memberPermissions.js";

/**
 * Confere no servidor se a proprietária tirou uma permissão desta pessoa.
 * Dona e admin da plataforma nunca são barrados.
 */
export async function memberPermissionDenied(
  ctx: { uid: string; isPlatformAdmin?: boolean; isSalonOwner?: boolean },
  keys: MemberPermissionKey[]
): Promise<boolean> {
  if (ctx.isPlatformAdmin || ctx.isSalonOwner || !ctx.uid || keys.length === 0) return false;
  const snap = await getAdminDb().doc(`users/${ctx.uid}`).get().catch(() => null);
  const perms = (snap?.data()?.permissions || {}) as Record<string, unknown>;
  return keys.some((k) => perms[k] === false);
}

export const NO_PERMISSION_ERROR = "Você não tem permissão para isso. Fale com a proprietária.";
