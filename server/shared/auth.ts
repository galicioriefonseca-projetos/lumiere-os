import { env } from "../config/env.js";
import { getAdminAuth, getAdminDb, isFirebaseAdminCredentialError } from "./firebaseAdmin.js";

export async function verifyIdToken(reqOrHeader: any): Promise<any> {
  let authHeader = '';
  if (typeof reqOrHeader === 'string') {
    authHeader = reqOrHeader;
  } else if (reqOrHeader && typeof reqOrHeader === 'object') {
    authHeader = reqOrHeader.headers?.authorization || reqOrHeader.headers?.Authorization || '';
  }

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Autenticação requerida (Token ausente).");
  }
  const token = authHeader.split("Bearer ")[1]?.trim();
  if (!token) {
    throw new Error("Autenticação requerida (Token inválido).");
  }
  const adminAuth = getAdminAuth();
  const decodedToken = await adminAuth.verifyIdToken(token);
  return decodedToken;
}

function normalizeEmail(email: unknown): string {
  return String(email || "").trim().toLowerCase();
}

function hasVerifiedEmail(user: { email?: string; email_verified?: boolean } | null | undefined): boolean {
  return Boolean(user && user.email && user.email_verified === true);
}

/** E-mail do token está em PLATFORM_ADMIN_EMAIL (aceita lista separada por vírgula) e foi verificado pelo Firebase. */
export function isVerifiedPlatformAdminEmail(user: { email?: string; email_verified?: boolean } | null | undefined): boolean {
  const configured = String(env.app.platformAdminEmail || "")
    .split(",")
    .map(normalizeEmail)
    .filter(Boolean);
  return configured.length > 0 && hasVerifiedEmail(user) && configured.includes(normalizeEmail(user?.email));
}

/** E-mail pertence à lista AGENCY_OWNER_EMAILS (comparação sem verificação, para dados já gravados). */
export function isAgencyOwnerEmail(email: unknown): boolean {
  const normalized = normalizeEmail(email);
  return Boolean(normalized) && env.app.agencyOwnerEmails.includes(normalized);
}

/** Usuário autenticado com e-mail verificado que está em AGENCY_OWNER_EMAILS. */
export function isVerifiedAgencyOwner(user: { email?: string; email_verified?: boolean } | null | undefined): boolean {
  return hasVerifiedEmail(user) && isAgencyOwnerEmail(user?.email);
}

export async function resolvePlatformAdmin(user: any, adminDb: any): Promise<boolean> {
  if (!user || !user.uid) return false;

  // 1. Custom Claims
  if (user.role === "platform_admin") return true;
  if (user.platform_admin === true) return true;

  // 2. platformAdmins/{uid}
  try {
    const platformAdminSnap = await adminDb.collection("platformAdmins").doc(user.uid).get();
    if (platformAdminSnap.exists) return true;
  } catch (err) {
    if (isFirebaseAdminCredentialError(err)) throw err;
    console.warn(`[Platform Admin] Erro ao consultar platformAdmins/${user.uid}:`, err);
  }

  // 3. users/{uid}.role === "platform_admin"
  try {
    const userSnap = await adminDb.collection("users").doc(user.uid).get();
    if (userSnap.exists) {
      const uData = userSnap.data();
      if (uData?.role === "platform_admin") {
        return true;
      }
    }
  } catch (err) {
    if (isFirebaseAdminCredentialError(err)) throw err;
    console.warn(`[Platform Admin] Erro ao consultar users/${user.uid}:`, err);
  }

  // 4. Fallback PLATFORM_ADMIN_EMAIL (temporário, sem VITE_*): exige e-mail verificado
  if (isVerifiedPlatformAdminEmail(user)) {
    return true;
  }

  return false;
}

export async function canManageBilling(
  user: any,
  salonId: string,
  salonData: any
): Promise<{ authorized: boolean; role?: string; reason?: string }> {
  const uid = user?.uid;

  if (!uid) {
    return { authorized: false, reason: "ID de usuário ausente." };
  }

  const adminDb = getAdminDb();

  // 1. Primeiro resolve platform admin globalmente
  const platformAdmin = await resolvePlatformAdmin(user, adminDb);
  if (platformAdmin) {
    return { authorized: true, role: "platform_admin" };
  }

  // 2. Proprietário direto do salão no Firestore (salonData.ownerId)
  if (salonData?.ownerId === uid) {
    return { authorized: true, role: "owner" };
  }

  // 3. Usuário registrado com role autorizada ("owner" ou "admin") associada ao salão correspondente
  try {
    const userSnap = await adminDb.collection("users").doc(uid).get();
    if (userSnap.exists) {
      const uData = userSnap.data();
      const userSalonId = uData?.salonId;
      const userRole = uData?.role;

      if (userSalonId === salonId) {
        const allowedRoles = ["owner", "admin"];
        if (allowedRoles.includes(userRole)) {
          return { authorized: true, role: userRole };
        } else {
          return {
            authorized: false,
            role: userRole,
            reason: `Seu perfil (${userRole}) não possui permissão de faturamento.`,
          };
        }
      }
    }
  } catch (err) {
    if (isFirebaseAdminCredentialError(err)) throw err;
    console.error(
      `[Billing Auth] Erro ao consultar documento do usuário users/${uid}:`,
      err
    );
  }

  return {
    authorized: false,
    reason: "Você não tem permissão para gerenciar o faturamento deste salão.",
  };
}
