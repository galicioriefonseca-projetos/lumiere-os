import crypto from "node:crypto";
import {
  getAdminAuth,
  getAdminDb,
  getFirebaseAdminCredentialConfig,
  isFirebaseAdminCredentialError,
} from "../shared/firebaseAdmin.js";

export const DEMO_SALON_ID = "tutorial_lumiere_studio";
export const CANONICAL_DEMO_EMAIL = "demo@lumiereos.com.br";
export const DEMO_DISPLAY_NAME = "Apresentação LumièreOS";

export interface DemoLoginResult {
  mode: "custom_token" | "ephemeral_demo";
  salonId: string;
  email: string;
  displayName: string;
  customToken?: string;
  credential?: string;
}

export function isDemoEmail(email?: string | null): boolean {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized === CANONICAL_DEMO_EMAIL ||
    normalized === "demo@example.com" ||
    normalized === "leandropfonseca20@gmail.com" ||
    /^demo\.[a-z0-9]+@demo\.lumiereos\.com\.br$/i.test(normalized)
  );
}

function generateEphemeralDemoCredentials(): { email: string; credential: string } {
  const tokenHex = crypto.randomBytes(5).toString("hex");
  const secretPart = crypto.randomBytes(18).toString("base64url");
  return {
    email: `demo.${tokenHex}@demo.lumiereos.com.br`,
    credential: `${secretPart}Aa9!`,
  };
}

function hasUsableAdminCredentials(): boolean {
  try {
    getFirebaseAdminCredentialConfig();
    return true;
  } catch {
    return false;
  }
}

export async function provisionDemoLoginSession(): Promise<DemoLoginResult> {
  if (!hasUsableAdminCredentials()) {
    const { email, credential } = generateEphemeralDemoCredentials();
    return {
      mode: "ephemeral_demo",
      salonId: DEMO_SALON_ID,
      email,
      credential,
      displayName: DEMO_DISPLAY_NAME,
    };
  }

  try {
    const adminAuth = getAdminAuth();
    const adminDb = getAdminDb();

    let uid = "";
    try {
      const existing = await adminAuth.getUserByEmail(CANONICAL_DEMO_EMAIL);
      uid = existing.uid;
    } catch (lookupErr: unknown) {
      const code =
        typeof lookupErr === "object" && lookupErr !== null && "code" in lookupErr
          ? String((lookupErr as { code?: unknown }).code || "")
          : "";

      if (code === "auth/user-not-found") {
        const created = await adminAuth.createUser({
          email: CANONICAL_DEMO_EMAIL,
          emailVerified: true,
          displayName: DEMO_DISPLAY_NAME,
        });
        uid = created.uid;
      } else {
        throw lookupErr;
      }
    }

    await adminAuth.setCustomUserClaims(uid, { is_demo: true });

    const now = Date.now();
    await Promise.all([
      adminDb
        .collection("users")
        .doc(uid)
        .set(
          {
            id: uid,
            email: CANONICAL_DEMO_EMAIL,
            fullName: DEMO_DISPLAY_NAME,
            role: "owner",
            salonId: DEMO_SALON_ID,
            isActive: true,
            status: "active",
            isDemoUser: true,
            updatedAt: now,
          },
          { merge: true }
        ),
      adminDb
        .collection("salons")
        .doc(DEMO_SALON_ID)
        .set(
          {
            id: DEMO_SALON_ID,
            name: "Lumiere Beauty Studio — Demo",
            businessName: "Lumiere Beauty Studio — Demo",
            slug: "lumiere-beauty-studio-demo",
            city: "Fernandópolis",
            state: "SP",
            phone: "17999999999",
            plan: "performance",
            subscriptionStatus: "active",
            activationStatus: "active",
            isActive: true,
            isDemo: true,
            isTutorial: true,
            ownerId: uid,
            ownerEmail: CANONICAL_DEMO_EMAIL,
            ownerName: DEMO_DISPLAY_NAME,
            professionalsLimit: 30,
            professionalLimit: 30,
            maxProfessionals: 30,
            updatedAt: now,
          },
          { merge: true }
        ),
    ]);

    const customToken = await adminAuth.createCustomToken(uid, { is_demo: true });

    return {
      mode: "custom_token",
      salonId: DEMO_SALON_ID,
      email: CANONICAL_DEMO_EMAIL,
      displayName: DEMO_DISPLAY_NAME,
      customToken,
    };
  } catch (err: unknown) {
    if (isFirebaseAdminCredentialError(err)) {
      const { email, credential } = generateEphemeralDemoCredentials();
      return {
        mode: "ephemeral_demo",
        salonId: DEMO_SALON_ID,
        email,
        credential,
        displayName: DEMO_DISPLAY_NAME,
      };
    }
    throw err;
  }
}
