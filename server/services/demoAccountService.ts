import { getAdminAuth, getAdminDb } from "../shared/firebaseAdmin.js";
import { ensureDemoSeed } from "./demoSeedService.js";

export const DEMO_SALON_ID = "tutorial_lumiere_studio";
export const CANONICAL_DEMO_EMAIL = "demo@lumiereos.com.br";
export const DEMO_DISPLAY_NAME = "Apresentação LumièreOS";

export interface DemoLoginResult {
  mode: "custom_token";
  salonId: string;
  email: string;
  displayName: string;
  customToken: string;
}

export function isDemoEmail(email?: string | null): boolean {
  return String(email || "").trim().toLowerCase() === CANONICAL_DEMO_EMAIL;
}

/** uid da conta demonstração (criada na primeira vez). */
export async function getOrCreateDemoUid(): Promise<string> {
  const adminAuth = getAdminAuth();
  try {
    const existing = await adminAuth.getUserByEmail(CANONICAL_DEMO_EMAIL);
    return existing.uid;
  } catch (lookupErr: unknown) {
    const code =
      typeof lookupErr === "object" && lookupErr !== null && "code" in lookupErr
        ? String((lookupErr as { code?: unknown }).code || "")
        : "";
    if (code !== "auth/user-not-found") throw lookupErr;
    const created = await adminAuth.createUser({
      email: CANONICAL_DEMO_EMAIL,
      emailVerified: true,
      displayName: DEMO_DISPLAY_NAME,
    });
    return created.uid;
  }
}

/**
 * Sessão da conta demonstração: conta única e somente leitura (marca `is_demo` no token).
 * As regras do Firestore e o servidor recusam qualquer gravação dela; os dados de exemplo
 * são regravados aqui, pelo Admin SDK, uma vez por dia.
 */
export async function provisionDemoLoginSession(): Promise<DemoLoginResult> {
  const adminAuth = getAdminAuth();
  const adminDb = getAdminDb();
  const uid = await getOrCreateDemoUid();

  await adminAuth.setCustomUserClaims(uid, { is_demo: true });

  await adminDb.collection("users").doc(uid).set(
    {
      id: uid,
      email: CANONICAL_DEMO_EMAIL,
      fullName: DEMO_DISPLAY_NAME,
      role: "owner",
      salonId: DEMO_SALON_ID,
      isActive: true,
      status: "active",
      isDemoUser: true,
      updatedAt: Date.now(),
    },
    { merge: true }
  );

  await ensureDemoSeed({ uid, email: CANONICAL_DEMO_EMAIL, name: DEMO_DISPLAY_NAME });

  const customToken = await adminAuth.createCustomToken(uid, { is_demo: true });
  return {
    mode: "custom_token",
    salonId: DEMO_SALON_ID,
    email: CANONICAL_DEMO_EMAIL,
    displayName: DEMO_DISPLAY_NAME,
    customToken,
  };
}
