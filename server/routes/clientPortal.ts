import { aiLimiter, publicLimiter } from "../middleware/rateLimiter.js";
import { LOCAL_SCORE_PROMPT, sanitizeLocalScoreMetrics } from "../portal/localScore.js";
import { Router } from "express";
import { getAdminDb, getAdminAuth, isFirebaseAdminCredentialError } from "../firebaseAdmin.js";
import { verifyIdToken, resolvePlatformAdmin, isAgencyOwnerEmail, isVerifiedAgencyOwner } from "../shared/auth.js";
import { env } from "../config/env.js";
import { notifyClientDeliveriesForDay, todayInBrazil } from "../services/clientDeliveryNotifications.js";
import { withDeveloperAuth } from "../shared/gemini.js";
import crypto from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { notifySalonManagers } from "../services/fcmNotifications.js";
import { sendEmail } from "../shared/email.js";
import {
  DEFAULT_SURVEY_QUESTIONS,
  DEFAULT_SURVEY_TITLE,
  SURVEY_TEMPLATE_VERSION,
  defaultSurveyIntro,
  sanitizeSurveyAnswers,
  summarizeSurvey,
  type SurveyQuestion,
} from "../../src/lib/clientSurvey.js";

export const clientPortalRoutes = Router();

function removeUndefinedProperties(obj: any): any {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(removeUndefinedProperties);
  }
  const cleanObj: any = {};
  for (const key of Object.keys(obj)) {
    if (obj[key] !== undefined) {
      cleanObj[key] = removeUndefinedProperties(obj[key]);
    }
  }
  return cleanObj;
}

// Helper para validar acesso do usuário ao tenant (salonId)
// Apenas contas de agência (AGENCY_OWNER_EMAILS) e admins têm acesso à gestão do portal
async function getAuthenticatedUserAndSalon(req: any, requireAgency: boolean = true) {
  const user = await verifyIdToken(req);
  const adminDb = getAdminDb();
  
  const userSnap = await adminDb.collection("users").doc(user.uid).get();
  const userData = userSnap.exists ? userSnap.data() : null;

  const isMaster = await resolvePlatformAdmin(user, adminDb);
  let salonId = userData?.salonId || (isMaster ? req.query?.salonId || req.body?.salonId : null);

  // Validação de acesso à agência / portal
  const userEmail = String(user.email || "").toLowerCase().trim();
  // Contas da agência vêm de AGENCY_OWNER_EMAILS (servidor) e exigem e-mail verificado
  const isOwnerEmail = isVerifiedAgencyOwner(user);
  let isAgency = isMaster || isOwnerEmail;
  // Agência GF de fato (rotas que mexem com OUTROS salões): admin, e-mail da agência
  // verificado ou conta vinculada ao salão cujo dono está em AGENCY_OWNER_EMAILS.
  // Diferente de isAgency, não aceita qualquer dono/gerente nem segmento "agency".
  let isGfAgency = isMaster || isOwnerEmail;

  if (!isAgency && salonId) {
    const salonSnap = await adminDb.collection("salons").doc(salonId).get();
    if (salonSnap.exists) {
      const sData = salonSnap.data() || {};
      const ownerEmail = String(sData.ownerEmail || '').toLowerCase();
      const agencyRole = String(userData?.role || "").toLowerCase();
      if (
        isAgencyOwnerEmail(ownerEmail) &&
        (sData.ownerId === user.uid || (userData?.salonId === salonId && ["owner", "manager", "admin"].includes(agencyRole)))
      ) {
        isGfAgency = true;
      }
      if (
        isAgencyOwnerEmail(ownerEmail) ||
        sData.segment === 'agency' || 
        sData.businessType === 'agency' ||
        sData.enabledModules?.clientPortal === true ||
        ['owner', 'manager', 'platform_admin'].includes(userData?.role)
      ) {
        isAgency = true;
      }
    }
  }

  // Garantir que se for a conta da agência e não tiver salonId, cria/resolve o salão da agência
  if (isAgency && !salonId) {
    const agencySalonsSnap = await adminDb.collection("salons")
      .where("ownerEmail", "==", userEmail)
      .limit(1)
      .get();
    if (!agencySalonsSnap.empty) {
      salonId = agencySalonsSnap.docs[0].id;
    } else {
      const defaultAgencyId = `agency_${user.uid}`;
      salonId = defaultAgencyId;
      const agencyRef = adminDb.collection("salons").doc(defaultAgencyId);
      const agencyDoc = await agencyRef.get();
      if (!agencyDoc.exists) {
        await agencyRef.set({
          id: defaultAgencyId,
          name: "GF Marketing & Gestão GMN",
          ownerEmail: userEmail,
          ownerName: user.name || "Galicio Fonseca",
          segment: "agency",
          businessType: "agency",
          enabledModules: { clientPortal: true },
          createdAt: Date.now(),
          updatedAt: Date.now()
        });
      }
    }
  }

  // Se a rota exige privilégio de gestão da agência:
  if (requireAgency) {
    if (!isAgency) {
      throw new Error("Acesso à gestão do Portal do Cliente exclusivo para a agência ou administrador.");
    }
  } else {
    // Acesso liberado para a agência ou cliente convidado da agência ou usuário com portal liberado
    let isClient = userData?.role === 'client' || userData?.portalAccessEnabled === true || Boolean(userData?.agencySalonId) || Boolean(userData?.clientId);
    if (!isAgency && !isClient) {
      // 1. Verificar em portal_clients_by_email (coleção raiz direta, rápida e sem necessidade de collectionGroup index)
      const portalClientDoc = await adminDb.collection("portal_clients_by_email").doc(userEmail).get();
      if (portalClientDoc.exists && portalClientDoc.data()?.portalAccessEnabled !== false) {
        isClient = true;
      }

      // 2. Verificar em invites raiz por clientEmail
      if (!isClient) {
        const inviteSnap = await adminDb.collection("invites")
          .where("clientEmail", "==", userEmail)
          .limit(1)
          .get();
        if (!inviteSnap.empty) {
          isClient = true;
        }
      }

      // 3. Se tiver salonId no perfil do usuário, buscar na subcoleção desse salão diretamente
      if (!isClient && userData?.salonId) {
        const directClientSnap = await adminDb.collection(`salons/${userData.salonId}/clients`)
          .where("email", "==", userEmail)
          .limit(1)
          .get();
        if (!directClientSnap.empty && directClientSnap.docs[0].data()?.portalAccessEnabled) {
          isClient = true;
        }
      }

      // 4. Fallback seguro com try-catch para collectionGroup (não quebra a aplicação caso o índice esteja pendente)
      if (!isClient) {
        try {
          const clientSnap = await adminDb.collectionGroup("clients")
            .where("email", "==", userEmail)
            .limit(1)
            .get();
          if (!clientSnap.empty && clientSnap.docs[0].data()?.portalAccessEnabled) {
            isClient = true;
          }
        } catch (cgErr: any) {
          console.warn("[ClientPortal] collectionGroup clients check skipped/pending index:", cgErr?.message || cgErr);
        }
      }
    }
    if (!isAgency && !isClient) {
      throw new Error("Acesso exclusivo para clientes cadastrados ou gestores da agência.");
    }
  }

  return {
    user,
    userData,
    isMaster,
    isAgency,
    isGfAgency,
    salonId: String(salonId || "").trim()
  };
}

function inviteExpired(expiresAt: any): boolean {
  if (!expiresAt) return false;
  const ms = typeof expiresAt === "number" ? expiresAt : typeof expiresAt?.toMillis === "function" ? expiresAt.toMillis() : Number(expiresAt);
  return Number.isFinite(ms) && ms > 0 && Date.now() > ms;
}

/** Rotas que leem ou alteram contas de outros salões: só a agência GF ou admin. */
async function getGfAgencyContext(req: any) {
  const ctx = await getAuthenticatedUserAndSalon(req, true);
  if (!ctx.isGfAgency) {
    throw new Error("Acesso exclusivo da agência GF ou do administrador da plataforma.");
  }
  return ctx;
}

// ----------------------------------------------------
// 0. LOGIN DOS CLIENTES DA AGÊNCIA (tela /cliente)
// O cliente entra com o e-mail que a agência cadastrou: com Google, ou criando a senha
// pelo link que chega no e-mail. Sem convites nem links que expiram.
// ----------------------------------------------------
type PortalClientMatch = {
  salonId: string;
  clientId: string;
  name: string;
  contactName: string;
  phone: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Salões da agência: os que pertencem a e-mails de AGENCY_OWNER_EMAILS. */
async function getAgencySalonIds(adminDb: any): Promise<string[]> {
  const emails = env.app.agencyOwnerEmails.slice(0, 30);
  if (emails.length === 0) return [];
  const snap = await adminDb.collection("salons").where("ownerEmail", "in", emails).get();
  return snap.docs.map((d: any) => d.id);
}

function toPortalMatch(salonId: string, doc: any): PortalClientMatch | null {
  const c = doc.data() || {};
  const name = String(c.name || c.contactName || "").trim();
  // Cadastro vazio, arquivado ou com o acesso desligado não entra
  if (!name || c.archived === true || c.portalAccessEnabled === false) return null;
  return {
    salonId,
    clientId: doc.id,
    name,
    contactName: String(c.contactName || c.name || "").trim(),
    phone: String(c.phone || "").trim(),
  };
}

/** Acha o cadastro do cliente da agência pelo e-mail. */
export async function findPortalClientByEmail(adminDb: any, rawEmail: string): Promise<PortalClientMatch | null> {
  const email = String(rawEmail || "").toLowerCase().trim();
  if (!EMAIL_RE.test(email)) return null;

  const byEmail = await adminDb.collection("portal_clients_by_email").doc(email).get();
  if (byEmail.exists) {
    const p = byEmail.data() || {};
    if (p.portalAccessEnabled !== false && p.salonId && p.clientId) {
      const clientDoc = await adminDb.collection(`salons/${p.salonId}/clients`).doc(String(p.clientId)).get();
      if (clientDoc.exists) {
        const match = toPortalMatch(String(p.salonId), clientDoc);
        if (match) return match;
      }
    }
  }

  for (const salonId of await getAgencySalonIds(adminDb)) {
    const snap = await adminDb.collection(`salons/${salonId}/clients`).where("email", "==", email).limit(5).get();
    for (const doc of snap.docs) {
      const match = toPortalMatch(salonId, doc);
      if (match) return match;
    }
  }
  return null;
}

/** Liga a conta (uid) ao cadastro do cliente. Quem já usa o LumièreOS em outro salão mantém o papel. */
async function linkPortalUser(adminDb: any, user: { uid: string; email?: string; name?: string }, match: PortalClientMatch) {
  const now = Date.now();
  const email = String(user.email || "").toLowerCase().trim();
  const userRef = adminDb.collection("users").doc(user.uid);
  const snap = await userRef.get();
  const existing = snap.exists ? snap.data() || {} : {};
  const existingRole = String(existing.role || "").toLowerCase().trim();
  const isOtherLumiereUser = Boolean(existingRole && existingRole !== "client" && existing.salonId && existing.salonId !== match.salonId);

  if (isOtherLumiereUser) {
    await userRef.set({ portalAccessEnabled: true, agencySalonId: match.salonId, clientId: match.clientId, updatedAt: now }, { merge: true });
  } else {
    await userRef.set(
      {
        id: user.uid,
        email,
        fullName: existing.fullName || match.contactName || user.name || match.name,
        phone: existing.phone || match.phone || "",
        role: "client",
        salonId: match.salonId,
        clientId: match.clientId,
        companyName: match.name,
        onboardingStatus: "completed",
        isActive: true,
        updatedAt: now,
        ...(snap.exists ? {} : { createdAt: now }),
      },
      { merge: true }
    );
  }

  await adminDb.collection(`salons/${match.salonId}/clients`).doc(match.clientId).set(
    { portalUserId: user.uid, portalAccessEnabled: true, lastPortalLoginAt: now, updatedAt: now },
    { merge: true }
  );
  await adminDb.collection("portal_clients_by_email").doc(email).set(
    { salonId: match.salonId, clientId: match.clientId, email, companyName: match.name, contactName: match.contactName, portalAccessEnabled: true, updatedAt: now },
    { merge: true }
  );
}

/** Depois de entrar (Google ou senha): confere o cadastro e libera a Área do Cliente. */
clientPortalRoutes.post("/portal-login", publicLimiter, async (req, res) => {
  try {
    const user = await verifyIdToken(req);
    const adminDb = getAdminDb();
    const email = String(user.email || "").toLowerCase().trim();

    const userSnap = await adminDb.collection("users").doc(user.uid).get();
    const userData = userSnap.exists ? userSnap.data() || {} : {};
    const linkedSalonId = String(userData.agencySalonId || (userData.role === "client" ? userData.salonId : "") || "");
    const linkedClientId = String(userData.clientId || "");

    // Conta já ligada: só confere se o acesso continua liberado
    if (linkedSalonId && linkedClientId) {
      const clientDoc = await adminDb.collection(`salons/${linkedSalonId}/clients`).doc(linkedClientId).get();
      const match = clientDoc.exists ? toPortalMatch(linkedSalonId, clientDoc) : null;
      if (match) {
        await clientDoc.ref.set({ lastPortalLoginAt: Date.now() }, { merge: true });
        return res.json({ ok: true, redirect: "/portal" });
      }
      if (clientDoc.exists && clientDoc.data()?.portalAccessEnabled === false) {
        return res.status(403).json({ error: "Seu acesso à Área do Cliente está pausado. Fale com a GF Soluções Digitais." });
      }
    }

    // Primeira entrada: o e-mail precisa estar confirmado (Google ou link de senha) e cadastrado pela agência
    // portalFirstAccess: conta criada pelo "primeiro acesso"; só entra quem definiu a senha pelo link do e-mail
    if (!user.email_verified && (user as any).portalFirstAccess !== true) {
      return res.status(403).json({ error: "Confirme seu e-mail pelo link de criar senha antes de entrar." });
    }
    const match = await findPortalClientByEmail(adminDb, email);
    if (!match) {
      return res.status(404).json({
        error: "Este e-mail não está cadastrado na Área do Cliente. Use o e-mail que você passou para a GF ou fale com a gente.",
      });
    }
    await linkPortalUser(adminDb, user, match);
    return res.json({ ok: true, redirect: "/portal" });
  } catch (error: any) {
    console.error("[ClientPortal portal-login]", error);
    return res.status(500).json({ error: "Não foi possível abrir a Área do Cliente agora. Tente de novo em instantes." });
  }
});

/**
 * Primeiro acesso / esqueci a senha. Se o e-mail for de um cliente cadastrado e ainda não tiver conta,
 * cria a conta (sem senha). O link para definir a senha é enviado pelo navegador (Firebase), então
 * quem define a senha prova que é dono do e-mail. A resposta é sempre igual, para não revelar cadastros.
 */
clientPortalRoutes.post("/first-access", publicLimiter, async (req, res) => {
  const email = String(req.body?.email || "").toLowerCase().trim();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Informe um e-mail válido." });
  try {
    const adminDb = getAdminDb();
    const match = await findPortalClientByEmail(adminDb, email);
    if (match) {
      const adminAuth = getAdminAuth();
      let record: any = null;
      try {
        record = await adminAuth.getUserByEmail(email);
      } catch (err: any) {
        if (err?.code !== "auth/user-not-found") throw err;
      }
      if (!record) {
        const created = await adminAuth.createUser({ email, emailVerified: false, displayName: match.contactName || match.name });
        await adminAuth.setCustomUserClaims(created.uid, { portalFirstAccess: true });
      } else if (!record.emailVerified && !record.customClaims?.portalFirstAccess) {
        // Conta antiga com e-mail não confirmado e sem perfil no LumièreOS: troca a senha por uma aleatória,
        // para que só quem receber o link no e-mail consiga entrar.
        const profile = await adminDb.collection("users").doc(record.uid).get();
        const role = profile.exists ? String(profile.data()?.role || "") : "";
        if (!role || role === "client") {
          await adminAuth.updateUser(record.uid, { password: crypto.randomBytes(24).toString("base64url") });
          await adminAuth.setCustomUserClaims(record.uid, { ...(record.customClaims || {}), portalFirstAccess: true });
        }
      }
    }
  } catch (error) {
    console.error("[ClientPortal first-access]", error);
  }
  return res.json({ ok: true });
});

// ----------------------------------------------------
// 1. RESOLVER CONVITE DO CLIENTE (PÚBLICO)
// ----------------------------------------------------
clientPortalRoutes.get("/resolve-invite", publicLimiter, async (req, res) => {
  try {
    const token = String(req.query.token || req.query.inviteId || "").trim();
    if (!token) {
      return res.status(400).json({ error: "Token de convite não informado." });
    }

    const adminDb = getAdminDb();
    const inviteRef = adminDb.collection("invites").doc(token);
    const inviteSnap = await inviteRef.get();

    if (!inviteSnap.exists) {
      // Tenta na subcoleção de fallback se houver
      return res.status(404).json({ error: "Convite não encontrado ou expirado." });
    }

    const inviteData = inviteSnap.data() || {};

    if (inviteData.inviteType !== "client" && inviteData.role !== "client") {
      return res.status(400).json({ error: "Este link não é um convite de Área do Cliente." });
    }

    if (inviteData.status === "canceled") {
      return res.status(410).json({ error: "Este convite foi cancelado pela agência." });
    }

    if (inviteData.status !== "accepted" && inviteExpired(inviteData.expiresAt)) {
      return res.status(410).json({ error: "Este convite expirou. Solicite um novo link à agência." });
    }

    // Busca os dados da agência (salon)
    const salonSnap = await adminDb.collection("salons").doc(inviteData.salonId).get();
    const salonData = salonSnap.exists ? salonSnap.data() : null;

    return res.json({
      token,
      salonId: inviteData.salonId,
      agencyName: salonData?.name || "Agência de Marketing",
      agencyEmail: salonData?.ownerEmail || "",
      agencyPhone: salonData?.phone || "",
      clientName: inviteData.clientName || "",
      clientEmail: inviteData.clientEmail || "",
      companyName: inviteData.companyName || inviteData.clientName || "",
      status: inviteData.status || "pending"
    });
  } catch (error: any) {
    console.error("[ClientPortal resolve-invite]", error);
    return res.status(500).json({ error: "Erro ao validar convite." });
  }
});

// ----------------------------------------------------
// 2. ACEITAR CONVITE / CADASTRAR OU VINCULAR CLIENTE
// ----------------------------------------------------
clientPortalRoutes.post("/accept-invite", publicLimiter, async (req, res) => {
  try {
    const { token, fullName, companyName, phone } = req.body || {};
    const user = await verifyIdToken(req);

    if (!token) {
      return res.status(400).json({ error: "Token de convite obrigatório." });
    }

    const adminDb = getAdminDb();
    const inviteRef = adminDb.collection("invites").doc(token);
    const inviteSnap = await inviteRef.get();

    if (!inviteSnap.exists) {
      return res.status(404).json({ error: "Convite não localizado." });
    }

    const inviteData = inviteSnap.data() || {};
    if (inviteData.inviteType !== "client" && inviteData.role !== "client") {
      return res.status(400).json({ error: "Este link não é um convite de Área do Cliente." });
    }
    if (inviteData.status === "canceled") {
      return res.status(410).json({ error: "Este convite foi cancelado pela agência." });
    }
    // Convite já usado só pode ser reaberto pela mesma conta que o aceitou
    if (inviteData.status === "accepted" && inviteData.acceptedByUid && inviteData.acceptedByUid !== user.uid) {
      return res.status(409).json({ error: "Este convite já foi usado por outra conta. Peça um novo link à agência." });
    }
    if (inviteData.status !== "accepted" && inviteExpired(inviteData.expiresAt)) {
      return res.status(410).json({ error: "Convite expirado." });
    }

    const salonId = inviteData.salonId;
    const now = Date.now();
    const finalClientName = fullName || inviteData.clientName || user.name || "Cliente";
    const finalCompanyName = companyName || inviteData.companyName || finalClientName;

    // 1. Perfil do usuário. Quem já usa o LumièreOS (dono, gerente, profissional…) NÃO perde o papel
    // nem o salão: só ganha acesso ao portal da agência (agencySalonId), como no "Ativar Portal".
    const userRef = adminDb.collection("users").doc(user.uid);
    const existingUserSnap = await userRef.get();
    const existingUser = existingUserSnap.exists ? existingUserSnap.data() || {} : {};
    const existingRole = String(existingUser.role || "").toLowerCase().trim();
    const isExistingLumiereUser = Boolean(existingRole && existingRole !== "client" && existingUser.salonId && existingUser.salonId !== salonId);

    if (isExistingLumiereUser) {
      await userRef.set({
        portalAccessEnabled: true,
        agencySalonId: salonId,
        updatedAt: now
      }, { merge: true });
    } else {
      await userRef.set({
        id: user.uid,
        email: user.email,
        fullName: finalClientName,
        phone: phone || inviteData.clientPhone || "",
        role: "client",
        salonId,
        companyName: finalCompanyName,
        onboardingStatus: "completed",
        isActive: true,
        updatedAt: now,
        ...(existingUserSnap.exists ? {} : { createdAt: now })
      }, { merge: true });
    }

    // 2. Se houver clientId associado ao convite, vincula. Senão cria/atualiza registro na coleção de clientes da agência
    let clientId = inviteData.clientId;
    if (!clientId) {
      // Buscar cliente existente pelo e-mail do convite (ou pelo e-mail da conta, se confirmado)
      const lookupEmail = String(inviteData.clientEmail || (user.email_verified ? user.email : "") || "").toLowerCase().trim();
      const existingClientsSnap = lookupEmail
        ? await adminDb.collection(`salons/${salonId}/clients`).where("email", "==", lookupEmail).limit(1).get()
        : ({ empty: true, docs: [] } as any);

      if (!existingClientsSnap.empty) {
        clientId = existingClientsSnap.docs[0].id;
      } else {
        const newClientRef = adminDb.collection(`salons/${salonId}/clients`).doc();
        clientId = newClientRef.id;
        await newClientRef.set({
          id: clientId,
          name: finalCompanyName,
          contactName: finalClientName,
          email: user.email.toLowerCase(),
          phone: phone || inviteData.clientPhone || "",
          portalUserId: user.uid,
          portalAccessEnabled: true,
          portalRegisteredAt: now,
          status: "active",
          crmStage: "active",
          createdAt: now,
          updatedAt: now
        });
      }
    }

    // Vincula o clientId no documento do usuário
    await userRef.update({
      clientId
    });

    // 3. Marca o convite como aceito
    await inviteRef.update({
      status: "accepted",
      acceptedByUid: user.uid,
      acceptedByEmail: user.email,
      acceptedAt: now,
      clientId,
      updatedAt: now
    });

    return res.json({
      success: true,
      salonId,
      clientId,
      redirect: "/portal"
    });
  } catch (error: any) {
    console.error("[ClientPortal accept-invite]", error);
    return res.status(500).json({ error: error?.message || "Erro ao aceitar convite." });
  }
});

// ----------------------------------------------------
// 3. CRIAR CONVITE (AGÊNCIA)
// ----------------------------------------------------
clientPortalRoutes.post("/invites", async (req, res) => {
  try {
    const { salonId, isMaster, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) {
      return res.status(403).json({ error: "Salão/Agência não vinculado." });
    }

    const { clientName, clientEmail, clientPhone, companyName, clientId, notes } = req.body || {};

    const adminDb = getAdminDb();
    const token = `cli_${crypto.randomBytes(16).toString("hex")}`;
    const now = Date.now();
    const expiresAt = now + (30 * 24 * 60 * 60 * 1000); // 30 dias

    // Busca nome da agência
    const salonSnap = await adminDb.collection("salons").doc(salonId).get();
    const salonData = salonSnap.data() || {};
    const agencyName = salonData.name || "Agência LumièreOS";

    const invitePayload = {
      inviteId: token,
      token,
      salonId,
      agencyName,
      inviteType: "client",
      role: "client",
      clientName: clientName || companyName,
      companyName: companyName || clientName,
      clientEmail: clientEmail ? String(clientEmail).trim().toLowerCase() : "",
      clientPhone: clientPhone || "",
      clientId: clientId || null,
      notes: notes || "",
      status: "pending",
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now,
      expiresAt
    };

    // Salva na coleção global de invites
    await adminDb.collection("invites").doc(token).set(invitePayload);

    // Salva também no histórico de convites da agência
    await adminDb.collection(`salons/${salonId}/client_invites`).doc(token).set(invitePayload);

    // Se houver um clientId associado, atualiza o cliente com o último convite gerado
    if (clientId) {
      await adminDb.collection(`salons/${salonId}/clients`).doc(clientId).set({
        lastInviteToken: token,
        lastInviteCreatedAt: now,
        portalAccessEnabled: true
      }, { merge: true });
    }

    return res.json({
      success: true,
      invite: invitePayload,
      inviteLink: `/portal/convite?token=${token}`
    });
  } catch (error: any) {
    console.error("[ClientPortal create-invite]", error);
    return res.status(500).json({ error: error?.message || "Erro ao criar convite." });
  }
});

// ----------------------------------------------------
// 3.1 CADASTRAR CLIENTE E GERAR CONVITE IMEDIATO
// ----------------------------------------------------
clientPortalRoutes.post("/clients-with-invite", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const {
      name,
      contactName,
      email,
      phone,
      notes
    } = req.body || {};

    if (!name && !contactName) {
      return res.status(400).json({ error: "O nome do cliente ou da empresa é obrigatório." });
    }

    const adminDb = getAdminDb();
    const now = Date.now();
    const clientRef = adminDb.collection(`salons/${salonId}/clients`).doc();
    const token = `cli_${crypto.randomBytes(16).toString("hex")}`;
    const expiresAt = now + (30 * 24 * 60 * 60 * 1000); // 30 dias

    // Busca nome da agência
    const salonSnap = await adminDb.collection("salons").doc(salonId).get();
    const salonData = salonSnap.data() || {};
    const agencyName = salonData.name || "Agência LumièreOS";

    const finalName = (name || contactName).trim();
    const finalContact = (contactName || name).trim();
    const finalEmail = email ? String(email).trim().toLowerCase() : "";
    const finalPhone = phone ? String(phone).trim() : "";

    const clientPayload = {
      id: clientRef.id,
      name: finalName,
      contactName: finalContact,
      email: finalEmail,
      phone: finalPhone,
      notes: notes || "",
      crmStage: "active",
      status: "active",
      archived: false,
      portalAccessEnabled: true,
      lastInviteToken: token,
      lastInviteCreatedAt: now,
      createdAt: now,
      updatedAt: now,
      createdBy: user.uid
    };

    await clientRef.set(clientPayload);

    const invitePayload = {
      inviteId: token,
      token,
      salonId,
      agencyName,
      inviteType: "client",
      role: "client",
      clientName: finalContact,
      companyName: finalName,
      clientEmail: finalEmail,
      clientPhone: finalPhone,
      clientId: clientRef.id,
      notes: notes || "",
      status: "pending",
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now,
      expiresAt
    };

    await adminDb.collection("invites").doc(token).set(invitePayload);
    await adminDb.collection(`salons/${salonId}/client_invites`).doc(token).set(invitePayload);

    if (finalEmail) {
      await adminDb.collection("portal_clients_by_email").doc(finalEmail).set({
        salonId,
        clientId: clientRef.id,
        email: finalEmail,
        companyName: finalName,
        contactName: finalContact,
        portalAccessEnabled: true,
        updatedAt: now
      }, { merge: true });
    }

    return res.json({
      success: true,
      client: clientPayload,
      invite: invitePayload,
      inviteToken: token,
      inviteLink: `/portal/convite?token=${token}`
    });
  } catch (error: any) {
    console.error("[ClientPortal clients-with-invite]", error);
    return res.status(500).json({ error: error?.message || "Erro ao cadastrar cliente e gerar convite." });
  }
});

// ----------------------------------------------------
// 3.2 LISTAR CLIENTES DA AGÊNCIA (PARA SELEÇÃO DE RELATÓRIOS E PORTAL)
// ----------------------------------------------------
clientPortalRoutes.get("/clients", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    const snap = await adminDb.collection(`salons/${salonId}/clients`).get();
    const clients: any[] = [];
    snap.forEach(doc => clients.push({ id: doc.id, ...doc.data() }));
    clients.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    return res.json({ clients });
  } catch (error: any) {
    console.error("[ClientPortal get-clients]", error);
    return res.status(500).json({ error: "Erro ao obter clientes." });
  }
});

// ----------------------------------------------------
// 3.3 LISTAR USUÁRIOS/SALÕES DO LUMIÈREOS PARA ATIVAÇÃO NO PORTAL (AGÊNCIA)
// ----------------------------------------------------
clientPortalRoutes.get("/system-users", async (req, res) => {
  try {
    // A tela do portal pede esta lista para qualquer conta com portal; só a agência GF
    // (ou o administrador) recebe os salões. Para as demais, lista vazia em vez de erro.
    const ctx = await getAuthenticatedUserAndSalon(req, true);
    if (!ctx.isGfAgency) return res.json({ users: [], restricted: true });
    const { salonId } = ctx;
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();

    // 1. Buscar todos os salões cadastrados no LumièreOS
    const salonsSnap = await adminDb.collection("salons").get();
    const salonsMap = new Map<string, any>();
    salonsSnap.forEach(doc => {
      salonsMap.set(doc.id, { id: doc.id, ...doc.data() });
    });

    // 2. Buscar clientes já vinculados à agência
    const agencyClientsSnap = await adminDb.collection(`salons/${salonId}/clients`).get();
    const agencyClientsByEmail = new Map<string, any>();
    const agencyClientsByUserId = new Map<string, any>();
    const agencyClientsBySalonId = new Map<string, any>();

    agencyClientsSnap.forEach(doc => {
      const cData: any = { id: doc.id, ...doc.data() };
      if (cData.email) agencyClientsByEmail.set(String(cData.email).toLowerCase().trim(), cData);
      if (cData.portalUserId) agencyClientsByUserId.set(cData.portalUserId, cData);
      if (cData.salonId) agencyClientsBySalonId.set(cData.salonId, cData);
    });

    // 3. Buscar relatórios da agência para contabilizar por cliente
    const reportsSnap = await adminDb.collection(`salons/${salonId}/reports`).get();
    const reportsCountByClientId = new Map<string, number>();
    reportsSnap.forEach(doc => {
      const r = doc.data();
      if (r.clientId) {
        reportsCountByClientId.set(r.clientId, (reportsCountByClientId.get(r.clientId) || 0) + 1);
      }
    });

    // 4. Buscar usuários do sistema (apenas contas de proprietários/empresas)
    const usersSnap = await adminDb.collection("users").get();
    const users: any[] = [];
    const seenEmails = new Set<string>();

    usersSnap.forEach(doc => {
      const uData = doc.data();
      const uEmail = String(uData.email || "").toLowerCase().trim();
      if (!uEmail || seenEmails.has(uEmail)) return;

      // Não mostrar a própria conta da agência como cliente a ser ativado
      if (isAgencyOwnerEmail(uEmail)) return;

      const role = String(uData.role || "").toLowerCase().trim();

      // REGRA: Apenas contas de proprietários/empresas podem ser ativadas. Profissionais/colaboradores NÃO têm acesso ao portal.
      const isStaffOrProfessional = 
        role === "staff" || 
        role === "professional" || 
        role === "receptionist" || 
        role === "employee" || 
        role === "colaborador" ||
        role === "client"; // Clientes puros já pertencem à gestão de convites da agência

      if (isStaffOrProfessional) {
        return; // Exclui profissionais e colaboradores da listagem de ativação do portal
      }

      const userSalon = uData.salonId ? salonsMap.get(uData.salonId) : null;

      // Só o dono do salão aparece (gerentes, admins internos e contas sem papel ficam de fora)
      const isSalonOwner = role === "owner" || (userSalon && userSalon.ownerId === doc.id);
      if (!isSalonOwner) return;

      seenEmails.add(uEmail);
      const linkedClient = agencyClientsByUserId.get(doc.id) || agencyClientsByEmail.get(uEmail) || (uData.salonId ? agencyClientsBySalonId.get(uData.salonId) : null);

      // Ativo só se ESTA conta foi ativada (não basta o salão estar ativo)
      const isPortalActive = Boolean(
        uData.portalAccessEnabled ||
        (linkedClient?.portalAccessEnabled && (linkedClient?.portalUserId === doc.id || String(linkedClient?.email || "").toLowerCase().trim() === uEmail))
      );

      users.push({
        userId: doc.id,
        name: uData.fullName || uData.name || userSalon?.ownerName || "Proprietário Lumière",
        email: uEmail,
        phone: uData.phone || userSalon?.phone || "",
        role: "owner", // Exclusivamente proprietário/dono da empresa
        salonId: uData.salonId || "",
        salonName: userSalon?.name || uData.companyName || uData.salonName || "Salão LumièreOS",
        city: userSalon?.city || "",
        state: userSalon?.state || "",
        portalAccessEnabled: isPortalActive,
        linkedClientId: linkedClient?.id || null,
        reportsCount: linkedClient?.id ? (reportsCountByClientId.get(linkedClient.id) || 0) : 0,
        createdAt: uData.createdAt || userSalon?.createdAt || Date.now()
      });
    });

    return res.json({ users });
  } catch (error: any) {
    console.error("[ClientPortal get-system-users]", error);
    return res.status(500).json({ error: error?.message || "Erro ao listar usuários do sistema." });
  }
});

// ----------------------------------------------------
// 3.4 ATIVAR / DESATIVAR PORTAL DO CLIENTE PARA USUÁRIO EXISTENTE DO LUMIÈRE (AGÊNCIA)
// ----------------------------------------------------
clientPortalRoutes.post("/system-users/:userId/toggle-portal", async (req, res) => {
  try {
    const { salonId: agencySalonId } = await getGfAgencyContext(req);
    if (!agencySalonId) return res.status(403).json({ error: "Agência não identificada." });

    const { userId } = req.params;
    const { enable, companyName, notes } = req.body || {};
    const shouldEnable = Boolean(enable);

    const adminDb = getAdminDb();
    const userRef = adminDb.collection("users").doc(userId);
    const userSnap = await userRef.get();

    if (!userSnap.exists) {
      return res.status(404).json({ error: "Usuário não encontrado no sistema LumièreOS." });
    }

    const userData = userSnap.data() || {};
    const userRole = String(userData.role || "").toLowerCase().trim();

    // Apenas contas de proprietários da empresa podem ser ativadas
    if (userRole === "staff" || userRole === "professional" || userRole === "receptionist" || userRole === "employee" || userRole === "colaborador") {
      return res.status(400).json({ 
        error: "Apenas a conta da empresa (proprietário) pode ter o Portal do Cliente ativado. Profissionais e colaboradores não possuem acesso à área do cliente." 
      });
    }

    const userSalonId = userData.salonId;
    let userSalonData: any = null;
    if (userSalonId) {
      const salonSnap = await adminDb.collection("salons").doc(userSalonId).get();
      if (salonSnap.exists) userSalonData = salonSnap.data();
    }

    // Ativar só para o dono do salão (desativar continua permitido para limpar acessos indevidos)
    const isSalonOwner = userRole === "owner" || userSalonData?.ownerId === userId;
    if (shouldEnable && !isSalonOwner) {
      return res.status(400).json({
        error: "Apenas o proprietário do salão pode ter o Portal do Cliente ativado. Gerentes e colaboradores não têm acesso.",
      });
    }

    const finalCompanyName = companyName || userSalonData?.name || userData.companyName || userData.fullName || "Cliente";
    const finalEmail = String(userData.email || "").toLowerCase().trim();
    const finalPhone = userData.phone || userSalonData?.phone || "";
    const finalContact = userData.fullName || userData.name || finalCompanyName;
    const now = Date.now();

    // 1. Buscar se já existe documento em salons/{agencySalonId}/clients
    let clientRef: any = null;
    let clientId: string = "";

    const existingClientsSnap = await adminDb.collection(`salons/${agencySalonId}/clients`)
      .where("portalUserId", "==", userId)
      .limit(1)
      .get();

    if (!existingClientsSnap.empty) {
      clientRef = existingClientsSnap.docs[0].ref;
      clientId = existingClientsSnap.docs[0].id;
    } else {
      // Buscar pelo email
      const byEmailSnap = await adminDb.collection(`salons/${agencySalonId}/clients`)
        .where("email", "==", finalEmail)
        .limit(1)
        .get();

      if (!byEmailSnap.empty) {
        clientRef = byEmailSnap.docs[0].ref;
        clientId = byEmailSnap.docs[0].id;
      } else {
        clientRef = adminDb.collection(`salons/${agencySalonId}/clients`).doc();
        clientId = clientRef.id;
      }
    }

    if (shouldEnable) {
      // Salva / atualiza cadastro do cliente na agência
      await clientRef.set({
        id: clientId,
        name: finalCompanyName,
        contactName: finalContact,
        email: finalEmail,
        phone: finalPhone,
        notes: notes || `Cliente sincronizado do LumièreOS (${finalCompanyName})`,
        portalUserId: userId,
        portalAccessEnabled: true,
        status: "active",
        crmStage: "active",
        origin: "lumiere_user",
        salonId: userSalonId || null,
        city: userSalonData?.city || "",
        state: userSalonData?.state || "",
        activatedAt: now,
        updatedAt: now,
        createdAt: now
      }, { merge: true });

      // Atualiza o usuário
      await userRef.set({
        portalAccessEnabled: true,
        agencySalonId,
        clientId,
        updatedAt: now
      }, { merge: true });

      // Atualiza o salão do usuário
      if (userSalonId) {
        await adminDb.collection("salons").doc(userSalonId).set({
          clientPortalActive: true,
          agencySalonId,
          updatedAt: now
        }, { merge: true });
      }

      // Vincula relatórios existentes que tenham o mesmo email ou nome da empresa
      const reportsSnap = await adminDb.collection(`salons/${agencySalonId}/reports`).get();
      const batch = adminDb.batch();
      let reportsLinked = 0;

      reportsSnap.forEach(doc => {
        const rData = doc.data();
        const matchesEmail = rData.clientEmail && String(rData.clientEmail).toLowerCase().trim() === finalEmail;
        const matchesName = rData.clientName && String(rData.clientName).toLowerCase().includes(finalCompanyName.toLowerCase());
        if ((matchesEmail || matchesName) && rData.clientId !== clientId) {
          batch.update(doc.ref, { clientId, clientEmail: finalEmail, clientName: finalCompanyName, updatedAt: now });
          reportsLinked++;
        }
      });

      if (reportsLinked > 0) {
        await batch.commit();
      }

      // Limpa qualquer relatório de exemplo anterior criado automaticamente com dados de teste
      try {
        const testReportsSnap = await adminDb.collection(`salons/${agencySalonId}/reports`)
          .where("clientId", "==", clientId)
          .get();
        const deleteBatch = adminDb.batch();
        let deletedCount = 0;
        testReportsSnap.forEach(doc => {
          const r = doc.data();
          if (r.summary && String(r.summary).includes("275 interações diretas, 1.034 pessoas")) {
            deleteBatch.delete(doc.ref);
            deletedCount++;
          }
        });
        if (deletedCount > 0) {
          await deleteBatch.commit();
        }
      } catch (e) {}

      return res.json({
        success: true,
        portalAccessEnabled: true,
        clientId,
        companyName: finalCompanyName,
        message: `Portal do Cliente ativado com sucesso para ${finalCompanyName}!`
      });
    } else {
      // Desativar portal
      await clientRef.set({
        portalAccessEnabled: false,
        status: "inactive",
        updatedAt: now
      }, { merge: true });

      await userRef.set({
        portalAccessEnabled: false,
        updatedAt: now
      }, { merge: true });

      if (userSalonId) {
        await adminDb.collection("salons").doc(userSalonId).set({
          clientPortalActive: false,
          updatedAt: now
        }, { merge: true });
      }

      return res.json({
        success: true,
        portalAccessEnabled: false,
        clientId,
        message: `Portal do Cliente desativado para ${finalCompanyName}.`
      });
    }
  } catch (error: any) {
    console.error("[ClientPortal toggle-portal]", error);
    return res.status(500).json({ error: error?.message || "Erro ao alterar ativação do portal." });
  }
});

// ----------------------------------------------------
// 4. LISTAR CONVITES DA AGÊNCIA
// ----------------------------------------------------
clientPortalRoutes.get("/invites", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) {
      return res.status(403).json({ error: "Agência não identificada." });
    }

    const adminDb = getAdminDb();
    const snap = await adminDb.collection("invites")
      .where("salonId", "==", salonId)
      .where("inviteType", "==", "client")
      .get();

    const invites: any[] = [];
    snap.forEach(doc => {
      invites.push({ id: doc.id, ...doc.data() });
    });

    invites.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    return res.json({ invites });
  } catch (error: any) {
    console.error("[ClientPortal list-invites]", error);
    return res.status(500).json({ error: "Erro ao listar convites." });
  }
});

// ----------------------------------------------------
// 5. CANCELAR CONVITE DA AGÊNCIA
// ----------------------------------------------------
clientPortalRoutes.delete("/invites/:token", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { token } = req.params;

    if (!salonId || !token) {
      return res.status(400).json({ error: "Parâmetros inválidos." });
    }

    const adminDb = getAdminDb();
    const inviteRef = adminDb.collection("invites").doc(token);
    const snap = await inviteRef.get();

    if (snap.exists && snap.data()?.salonId === salonId) {
      await inviteRef.update({
        status: "canceled",
        updatedAt: Date.now()
      });
      await adminDb.collection(`salons/${salonId}/client_invites`).doc(token).set({
        status: "canceled",
        updatedAt: Date.now()
      }, { merge: true });
    }

    return res.json({ success: true });
  } catch (error: any) {
    console.error("[ClientPortal cancel-invite]", error);
    return res.status(500).json({ error: "Erro ao cancelar convite." });
  }
});

// ----------------------------------------------------
// 6. DADOS DO PORTAL DO CLIENTE (VISÃO DO CLIENTE LOGADO OU PREVIEW DA AGÊNCIA)
// ----------------------------------------------------
clientPortalRoutes.get("/client-view", publicLimiter, async (req, res) => {
  try {
    const adminDb = getAdminDb();
    const guestToken = String(req.query.token || "").trim();

    // O portal agora exige login. O link antigo (?token=) serve só para criar o acesso:
    // sem sessão, devolvemos o caminho do convite em vez dos dados do cliente.
    const hasSession = String(req.headers.authorization || "").startsWith("Bearer ");
    if (!hasSession) {
      if (guestToken) {
        return res.status(401).json({
          error: "Para ver sua Área do Cliente, crie seu acesso ou entre com seu e-mail.",
          requiresLogin: true,
          inviteUrl: `/portal/convite?token=${encodeURIComponent(guestToken)}`,
        });
      }
      return res.status(401).json({ error: "Entre com sua conta para ver a Área do Cliente.", requiresLogin: true });
    }

    const { salonId: authenticatedSalonId, user, userData, isAgency, isGfAgency } = await getAuthenticatedUserAndSalon(req, false);
    
    // REGRA MANDATÓRIA: Apenas proprietários da empresa têm acesso ao portal do cliente. Profissionais/staff não têm acesso.
    const userRole = String(userData?.role || "").toLowerCase().trim();
    const isStaffOrProfessional = userRole === "staff" || userRole === "professional" || userRole === "receptionist" || userRole === "employee" || userRole === "colaborador" || userRole === "manager" || userRole === "admin";
    if (isStaffOrProfessional && !isGfAgency) {
      return res.status(403).json({ 
        error: "Acesso restrito ao proprietário da empresa. Profissionais e colaboradores não possuem acesso ao Portal do Cliente (GMN)." 
      });
    }

    let finalSalonId = authenticatedSalonId;
    let finalClientId = userData?.clientId;
    let isPreview = false;

    // Modo preview ("Ver Portal como Cliente"): só a agência GF/admin pode abrir o portal de qualquer cliente.
    // Antes, qualquer dono/gerente podia passar ?salonId= de outro salão e ver relatórios e contratos de todos.
    const requestedSalonId = req.query.salonId ? String(req.query.salonId) : authenticatedSalonId;
    const canPreviewOwnSalon = userRole === "owner" && requestedSalonId === authenticatedSalonId;
    if (isGfAgency || canPreviewOwnSalon) {
      if (req.query.salonId || req.query.clientId) {
        isPreview = true;
        if (req.query.salonId) finalSalonId = String(req.query.salonId);
        if (req.query.clientId) finalClientId = String(req.query.clientId);
      }
    }

    const userEmail = String(user.email || "").toLowerCase().trim();

    // Se não for modo preview e for um cliente (ou usuário Lumière com portal ativado), buscar onde estão seus dados
    if (!isPreview) {
      if (userData?.agencySalonId) {
        finalSalonId = userData.agencySalonId;
      } else if (userData?.salonId && (userData?.role === 'client' || userData?.clientId)) {
        finalSalonId = userData.salonId;
        finalClientId = userData.clientId || finalClientId;
      } else {
        // 1. Tentar resolver por documento direto em portal_clients_by_email
        const portalClientDoc = await adminDb.collection("portal_clients_by_email").doc(userEmail).get();
        if (portalClientDoc.exists) {
          const pData = portalClientDoc.data() || {};
          finalSalonId = pData.salonId || finalSalonId;
          finalClientId = pData.clientId || finalClientId;
        }

        // 2. Tentar resolver por convite na coleção raiz invites
        if (!finalSalonId) {
          const inviteSnap = await adminDb.collection("invites")
            .where("clientEmail", "==", userEmail)
            .limit(1)
            .get();
          if (!inviteSnap.empty) {
            const iData = inviteSnap.docs[0].data() || {};
            finalSalonId = iData.salonId || finalSalonId;
            finalClientId = iData.clientId || finalClientId;
          }
        }

        // 3. Se usuário tem salonId associado, buscar em salons/{salonId}/clients diretamente
        if (!finalSalonId && userData?.salonId) {
          const directClientSnap = await adminDb.collection(`salons/${userData.salonId}/clients`)
            .where("email", "==", userEmail)
            .limit(1)
            .get();
          if (!directClientSnap.empty) {
            finalSalonId = userData.salonId;
            finalClientId = directClientSnap.docs[0].id;
          }
        }

        // 4. Fallback seguro com try-catch para collectionGroup
        if (!finalSalonId) {
          try {
            const clientSnap = await adminDb.collectionGroup("clients")
              .where("email", "==", userEmail)
              .limit(1)
              .get();
            if (!clientSnap.empty) {
              const cDoc = clientSnap.docs[0];
              finalClientId = cDoc.id;
              finalSalonId = cDoc.ref.parent.parent?.id || finalSalonId;
            }
          } catch (cgErr: any) {
            console.warn("[ClientPortal client-view] collectionGroup query skipped/pending index:", cgErr?.message || cgErr);
          }
        }
      }
    }

    if (!finalSalonId) {
      return res.status(403).json({ error: "Nenhuma agência associada a este usuário." });
    }

    // Busca agência
    const salonSnap = await adminDb.collection("salons").doc(finalSalonId).get();
    const salonData = salonSnap.data() || {};
    const isGfAgencySalon = env.app.agencyOwnerEmails.includes(String(salonData.ownerEmail || "").toLowerCase());

    // Busca informações do cliente na agência
    let clientInfo: any = null;
    if (finalClientId) {
      const clientSnap = await adminDb.collection(`salons/${finalSalonId}/clients`).doc(finalClientId).get();
      if (clientSnap.exists) {
        clientInfo = clientSnap.data();
      }
    } else {
      // Tentar localizar pelo email do usuário logado
      const clientByEmailSnap = await adminDb.collection(`salons/${finalSalonId}/clients`)
        .where("email", "==", userEmail)
        .limit(1)
        .get();
      if (!clientByEmailSnap.empty) {
        clientInfo = clientByEmailSnap.docs[0].data();
        finalClientId = clientByEmailSnap.docs[0].id;
      }
    }

    // Busca relatórios
    let reportsQuery = adminDb.collection(`salons/${finalSalonId}/reports`);
    const reportsSnap = await reportsQuery.get();
    let reports: any[] = [];
    const userClientId = finalClientId || userData?.clientId || null;

    reportsSnap.forEach(doc => {
      const data = doc.data();
      if (!isPreview) {
        // Apenas relatórios publicados vinculados estritamente ao cliente logado
        const matchesClientId = Boolean(data.clientId && userClientId && String(data.clientId) === String(userClientId));
        const matchesClientEmail = Boolean(data.clientEmail && userEmail && String(data.clientEmail).toLowerCase().trim() === userEmail);
        const matchesClientName = Boolean(clientInfo?.name && data.clientName && String(data.clientName).toLowerCase().includes(String(clientInfo.name).toLowerCase()));

        if (data.status === "published" && (matchesClientId || matchesClientEmail || matchesClientName)) {
          reports.push({ id: doc.id, ...data });
        }
      } else {
        if (!finalClientId || data.clientId === finalClientId) {
          reports.push({ id: doc.id, ...data });
        }
      }
    });

    reports.sort((a, b) => {
      const timeA = a.startDate ? new Date(a.startDate).getTime() : (a.year && a.month ? new Date(a.year, a.month - 1, 1).getTime() : (a.createdAt || 0));
      const timeB = b.startDate ? new Date(b.startDate).getTime() : (b.year && b.month ? new Date(b.year, b.month - 1, 1).getTime() : (b.createdAt || 0));
      return timeB - timeA;
    });

    // Busca contratos
    const contractsSnap = await adminDb.collection(`salons/${finalSalonId}/contracts`).get();
    let contracts: any[] = [];
    contractsSnap.forEach(doc => {
      const data = doc.data();
      if (!isPreview) {
        const matchesClientId = Boolean(data.clientId && userClientId && String(data.clientId) === String(userClientId));
        const matchesClientEmail = Boolean(data.clientEmail && userEmail && String(data.clientEmail).toLowerCase().trim() === userEmail);
        const matchesClientName = Boolean(clientInfo?.name && data.clientName && String(data.clientName).toLowerCase().includes(String(clientInfo.name).toLowerCase()));

        if (matchesClientId || matchesClientEmail || matchesClientName) {
          contracts.push({ id: doc.id, ...data });
        }
      } else {
        if (!finalClientId || data.clientId === finalClientId) {
          contracts.push({ id: doc.id, ...data });
        }
      }
    });
    contracts.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    // Busca Aprovações
    const approvalsSnap = await adminDb.collection(`salons/${finalSalonId}/approvals`).get();
    const approvals: any[] = [];
    approvalsSnap.forEach(doc => {
      const data = doc.data();
      if ((isPreview && !finalClientId) || data.clientId === finalClientId || (data.clientEmail && String(data.clientEmail).toLowerCase() === userEmail)) {
        approvals.push({ id: doc.id, ...data });
      }
    });

    // Busca Tickets
    const ticketsSnap = await adminDb.collection(`salons/${finalSalonId}/tickets`).get();
    const tickets: any[] = [];
    ticketsSnap.forEach(doc => {
      const data = doc.data();
      if ((isPreview && !finalClientId) || data.clientId === finalClientId || (data.clientEmail && String(data.clientEmail).toLowerCase() === userEmail)) {
        tickets.push({ id: doc.id, ...data });
      }
    });

    // Busca Entregáveis
    const deliverablesSnap = await adminDb.collection(`salons/${finalSalonId}/deliverables`).get();
    const deliverables: any[] = [];
    deliverablesSnap.forEach(doc => {
      const data = doc.data();
      // Programado (feito com data futura) só aparece para o cliente quando o dia chega
      if (data.status === "completed" && String(data.dueDate || "") > todayInBrazil()) return;
      if ((isPreview && !finalClientId) || data.clientId === finalClientId || (data.clientEmail && String(data.clientEmail).toLowerCase() === userEmail)) {
        deliverables.push({ id: doc.id, ...data });
      }
    });

    return res.json({
      agency: {
        id: finalSalonId,
        // Salão da GF: aparece com o nome da marca para o cliente
        name: isGfAgencySalon ? "GF Soluções Digitais" : salonData.name || "Agência de Marketing",
        isGf: isGfAgencySalon,
        ownerName: salonData.ownerName || "",
        phone: salonData.phone || "",
        email: salonData.ownerEmail || salonData.email || "",
        city: salonData.city || "",
        state: salonData.state || ""
      },
      client: {
        id: finalClientId || user.uid,
        // Na pré-visualização da agência, os dados são os do cliente, não os de quem está vendo
        name: (isPreview ? clientInfo?.name : userData?.companyName || clientInfo?.name || userData?.fullName) || "Cliente",
        contactName: (isPreview ? clientInfo?.contactName || clientInfo?.name : userData?.fullName || clientInfo?.contactName) || "",
        email: user.email,
        phone: userData?.phone || clientInfo?.phone || "",
        googleReviewUrl: String(clientInfo?.googleReviewUrl || ""),
        googleProfileUrl: String(clientInfo?.googleProfileUrl || "")
      },
      reports,
      contracts,
      approvals,
      tickets,
      deliverables,
      missions: finalClientId
        ? (await adminDb.collection(`salons/${finalSalonId}/clientMissions`).where("clientId", "==", finalClientId).get())
            .docs.map((d: any) => ({ id: d.id, ...d.data() }))
            .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
        : [],
      surveys: await listClientSurveys(adminDb, finalSalonId, finalClientId || null, userEmail, isPreview),
      agencyReviewUrl: String(salonData?.portalSettings?.agencyReviewUrl || ""),
      isPreview
    });
  } catch (error: any) {
    console.error("[ClientPortal client-view]", error);
    return res.status(500).json({ error: error?.message || "Erro ao carregar Área do Cliente." });
  }
});

// ----------------------------------------------------
// 7. CRUD DE RELATÓRIOS (AGÊNCIA)
// ----------------------------------------------------
clientPortalRoutes.get("/reports", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    const snap = await adminDb.collection(`salons/${salonId}/reports`).get();
    const reports: any[] = [];
    snap.forEach(doc => {
      const r = doc.data();
      if (r.summary && String(r.summary).includes("275 interações diretas, 1.034 pessoas")) {
        doc.ref.delete().catch(() => {});
        return;
      }
      reports.push({ id: doc.id, ...r });
    });
    reports.sort((a, b) => {
      const timeA = a.startDate ? new Date(a.startDate).getTime() : (a.year && a.month ? new Date(a.year, a.month - 1, 1).getTime() : (a.createdAt || 0));
      const timeB = b.startDate ? new Date(b.startDate).getTime() : (b.year && b.month ? new Date(b.year, b.month - 1, 1).getTime() : (b.createdAt || 0));
      return timeB - timeA;
    });

    return res.json({ reports });
  } catch (error: any) {
    console.error("[ClientPortal get-reports]", error);
    return res.status(500).json({ error: "Erro ao obter relatórios." });
  }
});

/** Otimização única: momento do relatório. Qualquer outro valor vira relatório mensal (null). */
function normalizeProjectStage(v: unknown): "before" | "after" | "followup" | null {
  return v === "before" || v === "after" || v === "followup" ? v : null;
}

clientPortalRoutes.post("/reports", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const {
      title,
      clientId,
      clientName,
      clientEmail,
      period,
      summary,
      reportType,
      metrics,
      gmbMetrics,
      localScoreMetrics,
      startDate,
      endDate,
      month,
      year,
      externalUrl,
      fileUrl,
      status
    } = req.body || {};
    const isLocalScoreReport = reportType === "local_score";
    const projectStage = normalizeProjectStage(req.body?.projectStage);

    if (!title || !period) {
      return res.status(400).json({ error: "Título e período são obrigatórios." });
    }

    if (!clientId || clientId === 'auto' || clientId === 'general' || String(clientId).trim() === '') {
      return res.status(400).json({ error: "É obrigatório selecionar primeiramente o cliente da agência para vincular este relatório." });
    }

    const adminDb = getAdminDb();
    const cleanClientId = String(clientId).trim();
    const clientSnap = await adminDb.collection(`salons/${salonId}/clients`).doc(cleanClientId).get();
    
    if (!clientSnap.exists) {
      return res.status(404).json({ error: "Cliente selecionado não foi encontrado no cadastro da agência." });
    }

    const clientDocData = clientSnap.data() || {};
    const finalClientName = clientDocData.name || clientDocData.companyName || clientName || "Cliente";
    const finalClientEmail = String(clientDocData.email || clientEmail || "").toLowerCase().trim();
    const now = Date.now();

    // Inferir startDate e endDate se não fornecidos
    let finalStartDate = startDate;
    let finalEndDate = endDate;
    let finalMonth = month ? Number(month) : null;
    let finalYear = year ? Number(year) : null;

    if (!finalStartDate || !finalEndDate || !finalMonth || !finalYear) {
      const match = period.match(/(janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro).*?(\d{4})/i);
      if (match) {
        const monthNames = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
        const matchedName = match[1].toLowerCase().replace('marco', 'março');
        const mIndex = monthNames.indexOf(matchedName) + 1;
        const yr = parseInt(match[2], 10);
        finalMonth = finalMonth || mIndex;
        finalYear = finalYear || yr;
        const paddedMonth = String(mIndex).padStart(2, '0');
        const lastDay = new Date(yr, mIndex, 0).getDate();
        finalStartDate = finalStartDate || `${yr}-${paddedMonth}-01`;
        finalEndDate = finalEndDate || `${yr}-${paddedMonth}-${String(lastDay).padStart(2, '0')}`;
      } else {
        const isoNow = new Date(now).toISOString().slice(0, 10);
        finalStartDate = finalStartDate || isoNow;
        finalEndDate = finalEndDate || isoNow;
      }
    }

    // Chave única para o mês e ano do relatório (ex: "2026-06", "2026-07")
    // Isso garante que meses anteriores ou futuros fiquem perfeitamente isolados e não se misturem
    const periodKey = finalYear && finalMonth ? `${finalYear}-${String(finalMonth).padStart(2, '0')}` : null;

    // Se já existir relatório para esse mesmo cliente e mesmo mês/ano, atualiza o documento existente para não duplicar
    let reportRef: any = null;
    if (periodKey) {
      const existingReportSnap = await adminDb.collection(`salons/${salonId}/reports`)
        .where("clientId", "==", cleanClientId)
        .where("periodKey", "==", periodKey)
        .limit(5)
        .get();
      // Um relatório por tipo por mês: o LocalScore de outubro não pode sobrescrever o de desempenho de outubro.
      const wantedType = reportType || (gmbMetrics ? "google_meu_negocio" : "general");
      // ...e o "Antes" de uma otimização não pode sobrescrever o "Depois" do mesmo mês
      const sameType = existingReportSnap.docs.find(
        (d: any) =>
          (d.data()?.reportType || (d.data()?.gmbMetrics ? "google_meu_negocio" : "general")) === wantedType &&
          (d.data()?.projectStage || null) === projectStage
      );

      if (sameType) {
        reportRef = sameType.ref;
      }
    }

    if (!reportRef) {
      reportRef = adminDb.collection(`salons/${salonId}/reports`).doc();
    }

    const reportData = {
      id: reportRef.id,
      salonId,
      clientId: cleanClientId,
      clientName: finalClientName,
      clientEmail: finalClientEmail,
      title: title.trim(),
      period: period.trim(),
      periodKey: periodKey || `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`,
      startDate: finalStartDate,
      endDate: finalEndDate,
      month: finalMonth,
      year: finalYear,
      summary: summary || "",
      reportType: reportType || (gmbMetrics ? "google_meu_negocio" : "general"),
      localScoreMetrics: isLocalScoreReport ? sanitizeLocalScoreMetrics(localScoreMetrics) : null,
      metrics: {
        leads: Number(metrics?.leads || 0),
        reach: Number(metrics?.reach || 0),
        conversions: Number(metrics?.conversions || 0),
        investment: Number(metrics?.investment || 0),
        revenue: Number(metrics?.revenue || 0),
        roas: Number(metrics?.roas || 0),
        cpc: Number(metrics?.cpc || 0),
        cpl: Number(metrics?.cpl || 0)
      },
      gmbMetrics: gmbMetrics && !isLocalScoreReport ? {
        totalInteractions: Number(gmbMetrics.totalInteractions || 0),
        calls: Number(gmbMetrics.calls || 0),
        chatClicks: Number(gmbMetrics.chatClicks || 0),
        bookings: Number(gmbMetrics.bookings || 0),
        directionRequests: Number(gmbMetrics.directionRequests || 0),
        websiteClicks: Number(gmbMetrics.websiteClicks || 0),
        peopleViewedProfile: Number(gmbMetrics.peopleViewedProfile || 0),
        mapsImpressions: Number(gmbMetrics.mapsImpressions || 0),
        searchImpressions: Number(gmbMetrics.searchImpressions || 0),
        monthlyInteractions: Array.isArray(gmbMetrics.monthlyInteractions) ? gmbMetrics.monthlyInteractions : [],
        platformBreakdown: gmbMetrics.platformBreakdown ? {
          searchMobile: gmbMetrics.platformBreakdown.searchMobile ? {
            count: Number(gmbMetrics.platformBreakdown.searchMobile.count || 0),
            percentage: Number(gmbMetrics.platformBreakdown.searchMobile.percentage || 0)
          } : undefined,
          mapsMobile: gmbMetrics.platformBreakdown.mapsMobile ? {
            count: Number(gmbMetrics.platformBreakdown.mapsMobile.count || 0),
            percentage: Number(gmbMetrics.platformBreakdown.mapsMobile.percentage || 0)
          } : undefined,
          searchDesktop: gmbMetrics.platformBreakdown.searchDesktop ? {
            count: Number(gmbMetrics.platformBreakdown.searchDesktop.count || 0),
            percentage: Number(gmbMetrics.platformBreakdown.searchDesktop.percentage || 0)
          } : undefined,
          mapsDesktop: gmbMetrics.platformBreakdown.mapsDesktop ? {
            count: Number(gmbMetrics.platformBreakdown.mapsDesktop.count || 0),
            percentage: Number(gmbMetrics.platformBreakdown.mapsDesktop.percentage || 0)
          } : undefined
        } : undefined,
        rankingPosition: gmbMetrics.rankingPosition ? Number(gmbMetrics.rankingPosition) : undefined,
        targetKeyword: String(gmbMetrics.targetKeyword || "").trim(),
        topKeywords: Array.isArray(gmbMetrics.topKeywords) ? gmbMetrics.topKeywords : [],
        rating: gmbMetrics.rating ? Number(gmbMetrics.rating) : undefined,
        reviewsCount: gmbMetrics.reviewsCount ? Number(gmbMetrics.reviewsCount) : undefined,
        newReviews: gmbMetrics.newReviews != null ? Number(gmbMetrics.newReviews) : undefined
      } : null,
      workDone: req.body?.workDone && typeof req.body.workDone === "object" ? {
        posts: Number(req.body.workDone.posts || 0),
        photos: Number(req.body.workDone.photos || 0),
        reviewsAnswered: Number(req.body.workDone.reviewsAnswered || 0),
        profileUpdates: Number(req.body.workDone.profileUpdates || 0),
        notes: String(req.body.workDone.notes || "").slice(0, 1000)
      } : undefined,
      nextSteps: typeof req.body?.nextSteps === "string" ? req.body.nextSteps.slice(0, 1500) : undefined,
      projectStage,
      transitionMonth: req.body?.transitionMonth === true,
      transitionNote: req.body?.transitionMonth === true ? String(req.body?.transitionNote || "").trim().slice(0, 200) : "",
      externalUrl: externalUrl || "",
      fileUrl: fileUrl || "",
      status: status === "draft" ? "draft" : "published",
      publishedAt: status === "draft" ? null : now,
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now
    };

    await reportRef.set(removeUndefinedProperties(reportData));
    return res.json({ success: true, report: reportData });
  } catch (error: any) {
    console.error("[ClientPortal create-report]", error);
    return res.status(500).json({ error: "Erro ao salvar relatório." });
  }
});

clientPortalRoutes.put("/reports/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    const reportRef = adminDb.collection(`salons/${salonId}/reports`).doc(id);
    const snap = await reportRef.get();
    if (!snap.exists) return res.status(404).json({ error: "Relatório não encontrado." });

    const updatePayload: any = {
      ...req.body,
      updatedAt: Date.now()
    };
    delete updatePayload.id;
    delete updatePayload.salonId;
    if ("projectStage" in updatePayload) updatePayload.projectStage = normalizeProjectStage(updatePayload.projectStage);
    if ("transitionMonth" in updatePayload) {
      updatePayload.transitionMonth = updatePayload.transitionMonth === true;
      updatePayload.transitionNote = updatePayload.transitionMonth ? String(updatePayload.transitionNote || "").trim().slice(0, 200) : "";
    }
    if ("localScoreMetrics" in updatePayload) {
      const isLocalScoreUpdate = (updatePayload.reportType || snap.data()?.reportType) === "local_score";
      updatePayload.localScoreMetrics = isLocalScoreUpdate ? sanitizeLocalScoreMetrics(updatePayload.localScoreMetrics) : null;
      if (isLocalScoreUpdate) updatePayload.gmbMetrics = null;
    }

    await reportRef.update(removeUndefinedProperties(updatePayload));
    return res.json({ success: true });
  } catch (error: any) {
    console.error("[ClientPortal update-report]", error);
    return res.status(500).json({ error: "Erro ao atualizar relatório." });
  }
});

clientPortalRoutes.delete("/reports/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    await adminDb.collection(`salons/${salonId}/reports`).doc(id).delete();
    return res.json({ success: true });
  } catch (error: any) {
    console.error("[ClientPortal delete-report]", error);
    return res.status(500).json({ error: "Erro ao excluir relatório." });
  }
});

// ----------------------------------------------------
// 7.1 RECONHECIMENTO AUTOMÁTICO DE PDF (GEMINI AI)
// ----------------------------------------------------
clientPortalRoutes.post("/reports/parse-pdf", aiLimiter, async (req, res) => {
  try {
    // Leitura por IA gasta créditos do Gemini: só a agência GF ou admin
    const { salonId } = await getGfAgencyContext(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const { pdfBase64, rawText, fileName, clientId, reportType } = req.body || {};
    const isLocalScore = reportType === "local_score";
    if (!pdfBase64 && !rawText) {
      return res.status(400).json({ error: "Arquivo PDF ou texto do Google Meu Negócio não fornecido." });
    }

    if (!clientId || clientId === 'auto' || String(clientId).trim() === '') {
      return res.status(400).json({ error: "Selecione primeiramente qual é o cliente ao qual este relatório pertence antes de processar o PDF." });
    }

    const adminDb = getAdminDb();
    const cleanClientId = String(clientId).trim();
    const clientSnap = await adminDb.collection(`salons/${salonId}/clients`).doc(cleanClientId).get();
    if (!clientSnap.exists) {
      return res.status(404).json({ error: "Cliente selecionado não foi localizado no cadastro da agência." });
    }
    const clientDoc = clientSnap.data() || {};

    const apiKey = env.gemini.apiKey;
    if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey.includes("SUA_API_KEY")) {
      return res.status(400).json({
        error: "Chave de API do Gemini não configurada. Configure GEMINI_API_KEY nas variáveis de ambiente."
      });
    }

    // Limpar prefixo data:application/pdf;base64, caso venha de FileReader
    const cleanBase64 = pdfBase64 && pdfBase64.includes(",") ? pdfBase64.split(",")[1] : pdfBase64;

    const contentsParts: any[] = [];
    if (cleanBase64) {
      contentsParts.push({
        inlineData: {
          mimeType: 'application/pdf',
          data: cleanBase64
        }
      });
    }
    if (rawText) {
      contentsParts.push({
        text: `DADOS EXTRAÍDOS DO GOOGLE MEU NEGÓCIO:\n${rawText}`
      });
    }

    const prompt = `Você é um analista sênior de inteligência de dados especializado em relatórios de desempenho do Google Meu Negócio / Perfil da Empresa (Google Business Profile - GBP) e Google Maps.
Analise com extrema atenção e precisão o documento ou texto fornecido pelo Google.
O relatório contém dados oficiais de desempenho do Perfil da Empresa no Google:
- "Visão geral": Métricas de ações do cliente (Chamadas, Cliques no chat, Agendamentos, Orientações/rotas no mapa, Cliques no website)
- "Interações no Perfil da Empresa": número total consolidado de interações e o histórico mensal (mês a mês)
- "Como as pessoas descobriram sua empresa": número total de pessoas que visualizaram o Perfil da Empresa
- "Detalhes sobre a plataforma e o dispositivo":
  * Pesquisa Google – dispositivos móveis (quantidade e porcentagem)
  * Google Maps – dispositivos móveis (quantidade e porcentagem)
  * Pesquisa Google – computadores (quantidade e porcentagem)
  * Google Maps – computadores (quantidade e porcentagem)
- Avaliação média em estrelas e quantidade de avaliações (se presentes)
- Consultas de pesquisa / palavras-chave mais utilizadas pelos clientes

Retorne ESTRITAMENTE um objeto JSON válido (sem blocos markdown e sem textos adicionais antes ou depois) com a seguinte estrutura:
{
  "businessName": string,
  "period": string,
  "startDate": string,
  "endDate": string,
  "month": number,
  "year": number,
  "totalInteractions": number,
  "calls": number,
  "chatClicks": number,
  "bookings": number,
  "directionRequests": number,
  "websiteClicks": number,
  "monthlyInteractions": [
    { "month": string, "interactions": number }
  ],
  "peopleViewedProfile": number,
  "searchImpressions": number,
  "mapsImpressions": number,
  "totalImpressions": number,
  "platformBreakdown": {
    "searchMobile": { "count": number, "percentage": number },
    "mapsMobile": { "count": number, "percentage": number },
    "searchDesktop": { "count": number, "percentage": number },
    "mapsDesktop": { "count": number, "percentage": number }
  },
  "rating": number,
  "reviewsCount": number,
  "targetKeyword": string,
  "topKeywords": [
    { "keyword": string, "count": number }
  ],
  "summary": string
}

Regras:
1. "businessName": Nome comercial do estabelecimento/salão/clínica.
2. "period": Mês e ano de referência por extenso em português (ex: "Outubro de 2026" ou "Novembro de 2026").
3. "startDate": Data de início do mês em formato ISO YYYY-MM-DD (ex: "2026-10-01").
4. "endDate": Data de término em formato ISO YYYY-MM-DD (ex: "2026-10-31").
5. "month": Número do mês (1 a 12).
6. "year": Ano (ex: 2026).
7. "totalInteractions": Número total de Interações no Perfil da Empresa (ex: 275).
8. "calls": Quantidade de ligações/chamadas iniciadas pelo perfil.
9. "chatClicks": Quantidade de cliques no chat/mensagens.
10. "bookings": Quantidade de agendamentos solicitados pelo perfil.
11. "directionRequests": Quantidade de solicitações de rotas/orientações no Google Maps/GPS.
12. "websiteClicks": Quantidade de cliques no website.
13. "monthlyInteractions": Array com a relação mês a mês do histórico de interações (ex: [{"month": "junho de 2026", "interactions": 63}, {"month": "julho de 2026", "interactions": 32}, ...]).
14. "peopleViewedProfile": Número de pessoas que visualizaram o Perfil da Empresa (ex: 1034).
15. "platformBreakdown": Decomposição exata de plataformas e dispositivos com "count" e "percentage".
16. "searchImpressions": Soma das visualizações em Pesquisa Google (dispositivos móveis + computadores).
17. "mapsImpressions": Soma das visualizações em Google Maps (dispositivos móveis + computadores).
18. "totalImpressions": Total geral de impressões/visualizações (ou igual a peopleViewedProfile se não houver distinção).
19. "summary": Um resumo executivo claro, motivador e estratégico em português do Brasil (3 a 5 frases), explicando detalhadamente ao dono do estabelecimento o impacto comercial dessas métricas (quantos clientes ligaram, pediram rotas até o salão, visitaram o site e de onde vieram) e orientações práticas para expandir ainda mais a visibilidade local.`;

    contentsParts.push({ text: isLocalScore ? LOCAL_SCORE_PROMPT : prompt });

    // Plano B quando a IA está indisponível: só números encontrados no texto colado.
    // Nada é inventado; o que não for encontrado vem zerado para a agência revisar.
    const parseGmbLocally = (text: string, cName: string) => {
      const findNum = (regex: RegExp) => {
        const m = text.match(regex);
        if (m && m[1]) {
          const n = Number(m[1].replace(/\D/g, ''));
          return isNaN(n) ? 0 : n;
        }
        return 0;
      };
      const totalInt = findNum(/intera[çc][õo]es[^\d]*(\d[\d.]*)/i);
      const cls = findNum(/chamadas?[^\d]*(\d[\d.]*)/i) || findNum(/liga[çc][õo]es[^\d]*(\d[\d.]*)/i);
      const cht = findNum(/chat[^\d]*(\d[\d.]*)/i);
      const bks = findNum(/agendamentos?[^\d]*(\d[\d.]*)/i);
      const dirs = findNum(/(?:rotas?|orienta[çc][õo]es)[^\d]*(\d[\d.]*)/i);
      const webs = findNum(/website[^\d]*(\d[\d.]*)/i);
      const views = findNum(/visualizaram[^\d]*(\d[\d.]*)/i);

      return {
        businessName: cName || "",
        period: "",
        startDate: "",
        endDate: "",
        totalInteractions: totalInt,
        calls: cls,
        chatClicks: cht,
        bookings: bks,
        directionRequests: dirs,
        websiteClicks: webs,
        monthlyInteractions: [],
        peopleViewedProfile: views,
        searchImpressions: 0,
        mapsImpressions: 0,
        totalImpressions: views,
        topKeywords: [],
        summary: "",
        needsReview: true
      };
    };

    const modelsToTry = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.1-flash-lite'];
    let parsedData: any = null;
    let lastError: any = null;
    // Orçamento de tempo: a função da Vercel é encerrada no maxDuration (vercel.json).
    // Sem isso, um modelo lento consumia o tempo todo e o usuário só via "Não foi possível ler o PDF".
    const deadline = Date.now() + 52_000;
    const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`TIMEOUT ${label}`)), ms)),
      ]);

    for (const modelName of modelsToTry) {
      if (deadline - Date.now() < 6_000) break;
      try {
        parsedData = await withDeveloperAuth(apiKey, async (ai) => {
          let attempt = 0;
          while (attempt < 2) {
            attempt++;
            const remaining = deadline - Date.now() - 2_000;
            if (remaining < 4_000) throw new Error('TIMEOUT orçamento esgotado');
            try {
              const response = await withTimeout(
                ai.models.generateContent({
                  model: modelName,
                  contents: [{ role: 'user', parts: contentsParts }],
                  config: { responseMimeType: 'application/json' }
                }),
                Math.min(35_000, remaining),
                modelName
              );
              const responseText = response.text || '';
              try {
                return JSON.parse(responseText.trim());
              } catch (e) {
                const match = responseText.match(/\{[\s\S]*\}/);
                if (match) return JSON.parse(match[0]);
                throw new Error('Falha ao interpretar JSON retornado pela inteligência artificial.');
              }
            } catch (err: any) {
              const msg = String(err?.message || err);
              if (msg.startsWith('TIMEOUT')) throw err; // lento demais: passa para o próximo modelo
              if ((msg.includes('503') || msg.includes('429') || msg.includes('high demand') || msg.includes('UNAVAILABLE')) && attempt < 2) {
                await new Promise(r => setTimeout(r, 1500 * attempt));
                continue;
              }
              throw err;
            }
          }
          throw new Error(`Esgotadas as tentativas para o modelo ${modelName}`);
        });
        if (parsedData) break;
      } catch (err: any) {
        lastError = err;
        console.warn(`[ClientPortal parse-pdf] Modelo ${modelName} falhou:`, err?.message || err);
      }
    }

    const busyMessage =
      'A IA de leitura de PDF está sobrecarregada agora (instabilidade do Google Gemini). Tente de novo em 1 ou 2 minutos.';
    if (isLocalScore) {
      if (!parsedData) {
        console.error("[ClientPortal parse-pdf] LocalScore sem leitura:", lastError?.message || lastError);
        return res.status(503).json({ error: busyMessage, retryable: true });
      }
      return res.json({
        success: true,
        reportType: "local_score",
        parsedData: sanitizeLocalScoreMetrics(parsedData),
        client: { id: cleanClientId, name: clientDoc.name || clientDoc.companyName || "Cliente", email: clientDoc.email || "" },
        detectedClientId: cleanClientId
      });
    }

    // Se todos os modelos falharam por 503 / alta demanda, mas temos texto bruto, usar o parser local (sem inventar números)
    if (!parsedData && rawText) {
      console.warn("[ClientPortal parse-pdf] IA temporariamente indisponível (503 alta demanda). Ativando parser local resiliente de GMN.");
      parsedData = parseGmbLocally(rawText, clientDoc.name || clientDoc.companyName || "Cliente");
    }

    if (!parsedData) {
      console.error("[ClientPortal parse-pdf] Sem leitura:", lastError?.message || lastError);
      return res.status(503).json({ error: busyMessage, retryable: true });
    }

    // Buscar relatórios anteriores do cliente selecionado para calcular o Comparativo de Meses
    const targetClientId = cleanClientId;
    let comparison = null;

    const priorReportsSnap = await adminDb.collection(`salons/${salonId}/reports`)
      .where("clientId", "==", targetClientId)
      .get();

    const existingReports: any[] = [];
    priorReportsSnap.forEach(doc => {
      existingReports.push({ id: doc.id, ...doc.data() });
    });

    const getReportTimeKey = (r: any): number => {
      if (r.startDate) return new Date(r.startDate).getTime();
      if (r.year && r.month) return new Date(r.year, r.month - 1, 1).getTime();
      return r.createdAt || 0;
    };

    existingReports.sort((a, b) => getReportTimeKey(b) - getReportTimeKey(a));

    const currentReportTime = parsedData.startDate 
      ? new Date(parsedData.startDate).getTime() 
      : (parsedData.year && parsedData.month ? new Date(parsedData.year, parsedData.month - 1, 1).getTime() : Date.now());

    // Encontra estritamente o mês que antecede cronologicamente o mês do relatório que está sendo inserido
    const priorMonthReport = existingReports.find(r => getReportTimeKey(r) < currentReportTime);

    if (priorMonthReport) {
      const prev = priorMonthReport;
      const prevGmb = prev.gmbMetrics || {};
      const prevInteractions = prevGmb.totalInteractions || 0;
      const prevCalls = prevGmb.calls || prev.metrics?.leads || 0;
      const prevChat = prevGmb.chatClicks || 0;
      const prevBookings = prevGmb.bookings || 0;
      const prevRoutes = prevGmb.directionRequests || 0;
      const prevWeb = prevGmb.websiteClicks || 0;
      const prevViewers = prevGmb.peopleViewedProfile || (prevGmb.searchImpressions || 0) + (prevGmb.mapsImpressions || 0) || prev.metrics?.reach || 0;

      const calcDiff = (curr: number, prior: number) => {
        if (!prior || prior === 0) return curr > 0 ? 100 : 0;
        return Number((((curr - prior) / prior) * 100).toFixed(1));
      };

      comparison = {
        previousPeriod: prev.period || 'Mês anterior',
        totalInteractionsDiffPct: calcDiff(parsedData.totalInteractions || 0, prevInteractions),
        callsDiffPct: calcDiff(parsedData.calls || 0, prevCalls),
        chatClicksDiffPct: calcDiff(parsedData.chatClicks || 0, prevChat),
        bookingsDiffPct: calcDiff(parsedData.bookings || 0, prevBookings),
        directionRequestsDiffPct: calcDiff(parsedData.directionRequests || 0, prevRoutes),
        websiteClicksDiffPct: calcDiff(parsedData.websiteClicks || 0, prevWeb),
        peopleViewedProfileDiffPct: calcDiff(parsedData.peopleViewedProfile || parsedData.totalImpressions || 0, prevViewers),
        reviewsDiff: (parsedData.reviewsCount || 0) - (prevGmb.reviewsCount || 0)
      };
    }

    return res.json({
      success: true,
      parsedData,
      comparison,
      client: {
        id: targetClientId,
        name: clientDoc.name || clientDoc.companyName || "Cliente",
        email: clientDoc.email || ""
      },
      detectedClientId: targetClientId
    });
  } catch (error: any) {
    console.error("[ClientPortal parse-pdf] Erro:", error);
    return res.status(500).json({ error: error.message || "Erro ao processar PDF com IA." });
  }
});

// ----------------------------------------------------
// 7.2 COMPARATIVO MENSAL HISTÓRICO DE RELATÓRIOS
// ----------------------------------------------------
clientPortalRoutes.get("/reports/comparison", async (req, res) => {
  try {
    const { salonId, userData, isAgency } = await getAuthenticatedUserAndSalon(req, false);
    const clientId = req.query.clientId as string;

    if (!salonId || !clientId) {
      return res.status(400).json({ error: "salonId e clientId são obrigatórios." });
    }

    // Se for usuário cliente, impedir consulta de relatórios de outros clientes
    if (!isAgency && userData?.role === 'client') {
      if (userData.clientId && String(userData.clientId) !== String(clientId)) {
        return res.status(403).json({ error: "Acesso negado. Você só pode acessar os relatórios da sua empresa." });
      }
    }

    const adminDb = getAdminDb();
    const reportsSnap = await adminDb.collection(`salons/${salonId}/reports`)
      .where("clientId", "==", clientId)
      .where("status", "==", "published")
      .get();

    const reports: any[] = [];
    reportsSnap.forEach(doc => {
      reports.push({ id: doc.id, ...doc.data() });
    });

    // Ordenar do mais antigo ao mais recente
    reports.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    const calcDiff = (curr: number, prior: number) => {
      if (!prior || prior === 0) return curr > 0 ? 100 : 0;
      return Number((((curr - prior) / prior) * 100).toFixed(1));
    };

    // Calcular evolução mês a mês
    const reportsWithComparison = reports.map((rep, index) => {
      if (index === 0) {
        return {
          ...rep,
          isBaseline: true,
          comparison: null
        };
      }

      const prev = reports[index - 1];
      const prevGmb = prev.gmbMetrics || {};
      const currGmb = rep.gmbMetrics || {};

      const callsDiff = calcDiff(currGmb.calls || 0, prevGmb.calls || 0);
      const routesDiff = calcDiff(currGmb.directionRequests || 0, prevGmb.directionRequests || 0);
      const websiteDiff = calcDiff(currGmb.websiteClicks || 0, prevGmb.websiteClicks || 0);
      const searchDiff = calcDiff(currGmb.searchImpressions || 0, prevGmb.searchImpressions || 0);
      const mapsDiff = calcDiff(currGmb.mapsImpressions || 0, prevGmb.mapsImpressions || 0);
      const reviewsDiff = (currGmb.reviewsCount || 0) - (prevGmb.reviewsCount || 0);

      return {
        ...rep,
        isBaseline: false,
        comparison: {
          previousPeriod: prev.period,
          callsDiffPct: callsDiff,
          directionRequestsDiffPct: routesDiff,
          websiteClicksDiffPct: websiteDiff,
          searchImpressionsDiffPct: searchDiff,
          mapsImpressionsDiffPct: mapsDiff,
          reviewsDiff: reviewsDiff
        }
      };
    });

    // Reverter para apresentar do mais recente ao mais antigo na UI
    reportsWithComparison.reverse();

    return res.json({
      success: true,
      reports: reportsWithComparison,
      totalMonths: reports.length
    });
  } catch (error: any) {
    console.error("[ClientPortal comparison]", error);
    return res.status(500).json({ error: "Erro ao gerar comparativo mensal." });
  }
});

// ----------------------------------------------------
// 8. CRUD DE CONTRATOS (AGÊNCIA)
// ----------------------------------------------------
clientPortalRoutes.get("/contracts", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    const snap = await adminDb.collection(`salons/${salonId}/contracts`).get();
    const contracts: any[] = [];
    snap.forEach(doc => contracts.push({ id: doc.id, ...doc.data() }));
    contracts.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    return res.json({ contracts });
  } catch (error: any) {
    console.error("[ClientPortal get-contracts]", error);
    return res.status(500).json({ error: "Erro ao obter contratos." });
  }
});

clientPortalRoutes.post("/contracts", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const {
      title,
      clientId,
      clientName,
      clientEmail,
      contractType,
      monthlyValue,
      startDate,
      endDate,
      status,
      scope,
      signedDocumentUrl,
      paymentTerms,
      durationMonths
    } = req.body || {};

    if (!title) {
      return res.status(400).json({ error: "Título do contrato é obrigatório." });
    }

    const adminDb = getAdminDb();
    const contractRef = adminDb.collection(`salons/${salonId}/contracts`).doc();
    const now = Date.now();

    const contractData = {
      id: contractRef.id,
      salonId,
      clientId: clientId || null,
      clientName: clientName || "Geral",
      clientEmail: clientEmail || "",
      title: title.trim(),
      contractType: contractType || "retainer_monthly",
      monthlyValue: Number(monthlyValue || 0),
      startDate: startDate || new Date().toISOString().slice(0, 10),
      endDate: endDate || "Indeterminado (Recorrente)",
      status: status || "active",
      durationMonths: Number.isFinite(Number(durationMonths)) && Number(durationMonths) > 0 ? Math.min(120, Math.round(Number(durationMonths))) : null,
      newProfile: req.body?.newProfile === true,
      scope: scope || "",
      signedDocumentUrl: signedDocumentUrl || "",
      paymentTerms: paymentTerms || "Mensal via Pix / Boleto",
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now
    };

    await contractRef.set(contractData);
    return res.json({ success: true, contract: contractData });
  } catch (error: any) {
    console.error("[ClientPortal create-contract]", error);
    return res.status(500).json({ error: "Erro ao salvar contrato." });
  }
});

clientPortalRoutes.put("/contracts/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    const contractRef = adminDb.collection(`salons/${salonId}/contracts`).doc(id);
    const snap = await contractRef.get();
    if (!snap.exists) return res.status(404).json({ error: "Contrato não encontrado." });

    const updatePayload: any = {
      ...req.body,
      updatedAt: Date.now()
    };
    delete updatePayload.id;
    delete updatePayload.salonId;
    delete updatePayload.signedFile; // só muda pelo envio do PDF

    await contractRef.update(updatePayload);
    return res.json({ success: true });
  } catch (error: any) {
    console.error("[ClientPortal update-contract]", error);
    return res.status(500).json({ error: "Erro ao atualizar contrato." });
  }
});

clientPortalRoutes.delete("/contracts/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    await adminDb.collection(`salons/${salonId}/contracts`).doc(id).delete();
    await deleteContractFile(adminDb, salonId, id).catch(() => undefined);
    return res.json({ success: true });
  } catch (error: any) {
    console.error("[ClientPortal delete-contract]", error);
    return res.status(500).json({ error: "Erro ao excluir contrato." });
  }
});

// ----------------------------------------------------
// 8b. PDF DO CONTRATO ASSINADO
// Guardado no próprio Firestore (em partes de ~700 KB), sem depender de link externo.
// ----------------------------------------------------
const CONTRACT_PDF_MAX_BYTES = 3 * 1024 * 1024; // limite do corpo da requisição na Vercel (~4,5 MB em base64)
const CONTRACT_PDF_CHUNK_CHARS = 700_000;

function contractFileRefs(adminDb: any, salonId: string, contractId: string) {
  const fileRef = adminDb.collection(`salons/${salonId}/contractFiles`).doc(contractId);
  return { fileRef, chunksRef: fileRef.collection("chunks") };
}

async function deleteContractFile(adminDb: any, salonId: string, contractId: string) {
  const { fileRef, chunksRef } = contractFileRefs(adminDb, salonId, contractId);
  const chunks = await chunksRef.get();
  const batch = adminDb.batch();
  chunks.docs.forEach((d: any) => batch.delete(d.ref));
  batch.delete(fileRef);
  await batch.commit();
}

clientPortalRoutes.post("/contracts/:id/file", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const { id } = req.params;
    const fileName = String(req.body?.fileName || "contrato.pdf").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 120) || "contrato.pdf";
    const dataBase64 = String(req.body?.dataBase64 || "").replace(/^data:application\/pdf;base64,/, "");
    if (!dataBase64) return res.status(400).json({ error: "Envie o arquivo PDF." });

    const buffer = Buffer.from(dataBase64, "base64");
    if (buffer.length > CONTRACT_PDF_MAX_BYTES) {
      return res.status(413).json({ error: "O PDF passa de 3 MB. Comprima o arquivo e tente de novo." });
    }
    if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return res.status(400).json({ error: "O arquivo enviado não é um PDF." });
    }

    const adminDb = getAdminDb();
    const contractRef = adminDb.collection(`salons/${salonId}/contracts`).doc(id);
    const contractSnap = await contractRef.get();
    if (!contractSnap.exists) return res.status(404).json({ error: "Contrato não encontrado." });

    await deleteContractFile(adminDb, salonId, id);
    const { fileRef, chunksRef } = contractFileRefs(adminDb, salonId, id);
    const b64 = buffer.toString("base64");
    const parts: string[] = [];
    for (let i = 0; i < b64.length; i += CONTRACT_PDF_CHUNK_CHARS) parts.push(b64.slice(i, i + CONTRACT_PDF_CHUNK_CHARS));
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const meta = { name: fileName.toLowerCase().endsWith(".pdf") ? fileName : `${fileName}.pdf`, size: buffer.length, sha256, uploadedAt: Date.now(), uploadedBy: user.uid };

    // Partes primeiro; o registro principal por último (se algo falhar, o contrato não aponta para arquivo quebrado)
    for (let i = 0; i < parts.length; i += 1) {
      await chunksRef.doc(String(i).padStart(3, "0")).set({ index: i, data: parts[i] });
    }
    await fileRef.set({ ...meta, chunks: parts.length, contractId: id });
    await contractRef.update({ signedFile: meta, updatedAt: Date.now() });
    return res.json({ success: true, signedFile: meta });
  } catch (error: any) {
    console.error("[ClientPortal upload-contract-file]", error);
    return res.status(500).json({ error: "Erro ao salvar o PDF do contrato." });
  }
});

clientPortalRoutes.delete("/contracts/:id/file", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const adminDb = getAdminDb();
    await deleteContractFile(adminDb, salonId, req.params.id);
    const contractRef = adminDb.collection(`salons/${salonId}/contracts`).doc(req.params.id);
    if ((await contractRef.get()).exists) {
      await contractRef.update({ signedFile: FieldValue.delete(), updatedAt: Date.now() });
    }
    return res.json({ success: true });
  } catch (error: any) {
    console.error("[ClientPortal delete-contract-file]", error);
    return res.status(500).json({ error: "Erro ao remover o PDF." });
  }
});

/** Baixa o PDF: a agência dona do contrato ou o cliente a quem o contrato pertence. */
clientPortalRoutes.get("/contracts/:id/file", async (req, res) => {
  try {
    const { salonId, user, userData, isAgency } = await getAuthenticatedUserAndSalon(req, false);
    const adminDb = getAdminDb();
    const { id } = req.params;
    const email = String(user.email || "").toLowerCase().trim();

    // Cliente que entrou pelo convite pode estar ligado só pelo e-mail
    const byEmailSnap = email ? await adminDb.collection("portal_clients_by_email").doc(email).get() : null;
    const byEmail = byEmailSnap?.exists ? byEmailSnap.data() || {} : {};
    const candidates = [salonId, userData?.agencySalonId, byEmail.salonId].filter((v, i, a): v is string => Boolean(v) && a.indexOf(v) === i);
    let ownerSalonId = "";
    let contract: any = null;
    for (const sid of candidates) {
      const snap = await adminDb.collection(`salons/${sid}/contracts`).doc(id).get();
      if (snap.exists) {
        ownerSalonId = sid;
        contract = snap.data();
        break;
      }
    }
    if (!contract) return res.status(404).json({ error: "Contrato não encontrado." });

    const isAgencyOfContract = Boolean(isAgency) && ownerSalonId === salonId && userData?.role !== "client";
    const isContractClient =
      (contract.clientId && (contract.clientId === userData?.clientId || contract.clientId === userData?.agencyClientId)) ||
      (contract.clientEmail && String(contract.clientEmail).toLowerCase().trim() === email) ||
      (contract.clientId && byEmail.clientId === contract.clientId && byEmail.salonId === ownerSalonId);
    if (!isAgencyOfContract && !isContractClient) {
      return res.status(403).json({ error: "Você não tem acesso a este contrato." });
    }

    const { fileRef, chunksRef } = contractFileRefs(adminDb, ownerSalonId, id);
    const fileSnap = await fileRef.get();
    if (!fileSnap.exists) return res.status(404).json({ error: "Este contrato ainda não tem PDF anexado." });
    const meta = fileSnap.data() || {};
    const chunks = await chunksRef.orderBy("index").get();
    const buffer = Buffer.from(chunks.docs.map((d: any) => d.data().data).join(""), "base64");

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(meta.name || "contrato.pdf")}`);
    return res.end(buffer);
  } catch (error: any) {
    console.error("[ClientPortal download-contract-file]", error);
    return res.status(500).json({ error: "Erro ao abrir o PDF." });
  }
});

// ----------------------------------------------------
// 8c. PESQUISA DE SATISFAÇÃO + BRIEFING
// ----------------------------------------------------
function escapeHtml(v: unknown) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

/** Pesquisas visíveis ao cliente (ou na pré-visualização): pendentes e respondidas, sem as canceladas. */
async function listClientSurveys(adminDb: any, salonId: string, clientId: string | null, email: string, isPreview: boolean) {
  try {
    const col = adminDb.collection(`salons/${salonId}/clientSurveys`);
    const snap = clientId ? await col.where("clientId", "==", clientId).get() : email && !isPreview ? await col.where("clientEmail", "==", email).get() : null;
    if (!snap) return [];
    return snap.docs
      .map((d: any) => ({ id: d.id, ...d.data() }))
      .filter((s: any) => s.status !== "canceled")
      .sort((a: any, b: any) => (b.sentAt || 0) - (a.sentAt || 0));
  } catch (err) {
    console.warn("[ClientPortal surveys] leitura ignorada:", err);
    return [];
  }
}

clientPortalRoutes.get("/surveys", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const snap = await getAdminDb().collection(`salons/${salonId}/clientSurveys`).get();
    const surveys = snap.docs.map((d: any) => ({ id: d.id, ...d.data() })).sort((a: any, b: any) => (b.sentAt || 0) - (a.sentAt || 0));
    const salonSnap = await getAdminDb().collection("salons").doc(salonId).get();
    return res.json({ surveys, agencyReviewUrl: String(salonSnap.data()?.portalSettings?.agencyReviewUrl || "") });
  } catch (error: any) {
    console.error("[ClientPortal surveys list]", error);
    return res.status(500).json({ error: "Erro ao carregar pesquisas." });
  }
});

clientPortalRoutes.post("/surveys", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const clientId = String(req.body?.clientId || "").trim();
    if (!clientId) return res.status(400).json({ error: "Escolha a empresa que vai receber a pesquisa." });

    const adminDb = getAdminDb();
    const clientSnap = await adminDb.collection(`salons/${salonId}/clients`).doc(clientId).get();
    if (!clientSnap.exists) return res.status(404).json({ error: "Empresa não encontrada." });
    const client = clientSnap.data() || {};
    const salonSnap = await adminDb.collection("salons").doc(salonId).get();
    const agencyName = salonSnap.data()?.name || "nossa agência";

    const col = adminDb.collection(`salons/${salonId}/clientSurveys`);
    const pending = await col.where("clientId", "==", clientId).where("status", "==", "pending").limit(1).get();
    if (!pending.empty) {
      return res.status(409).json({ error: "Esta empresa já tem uma pesquisa esperando resposta." });
    }

    const ref = col.doc();
    const now = Date.now();
    const survey = {
      id: ref.id,
      salonId,
      clientId,
      clientName: String(client.name || client.companyName || "Cliente"),
      clientEmail: String(client.email || "").toLowerCase().trim(),
      title: String(req.body?.title || "").trim().slice(0, 120) || DEFAULT_SURVEY_TITLE,
      intro: String(req.body?.intro || "").trim().slice(0, 600) || defaultSurveyIntro(agencyName),
      questions: DEFAULT_SURVEY_QUESTIONS,
      templateVersion: SURVEY_TEMPLATE_VERSION,
      status: "pending",
      sentAt: now,
      sentBy: user.uid,
      answeredAt: null,
      answers: null,
      summary: null,
      createdAt: now,
      updatedAt: now,
    };
    await ref.set(survey);
    return res.json({ success: true, survey });
  } catch (error: any) {
    console.error("[ClientPortal surveys create]", error);
    return res.status(500).json({ error: "Erro ao enviar a pesquisa." });
  }
});

clientPortalRoutes.delete("/surveys/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const ref = getAdminDb().collection(`salons/${salonId}/clientSurveys`).doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Pesquisa não encontrada." });
    // Respondida fica guardada como histórico; pendente é cancelada (some do portal do cliente)
    if (snap.data()?.status === "answered") return res.status(409).json({ error: "Pesquisa já respondida fica no histórico." });
    await ref.update({ status: "canceled", updatedAt: Date.now() });
    return res.json({ success: true });
  } catch (error: any) {
    console.error("[ClientPortal surveys cancel]", error);
    return res.status(500).json({ error: "Erro ao cancelar a pesquisa." });
  }
});

/** Link de avaliação da agência no Google, mostrado a quem dá nota 9 ou 10. */
clientPortalRoutes.put("/surveys-settings", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const url = String(req.body?.agencyReviewUrl || "").trim();
    if (url && !/^https:\/\/[^\s]+$/i.test(url)) return res.status(400).json({ error: "Cole um link que comece com https://" });
    await getAdminDb().collection("salons").doc(salonId).set({ portalSettings: { agencyReviewUrl: url } }, { merge: true });
    return res.json({ success: true, agencyReviewUrl: url });
  } catch (error: any) {
    console.error("[ClientPortal surveys settings]", error);
    return res.status(500).json({ error: "Erro ao salvar o link." });
  }
});

/** O cliente responde. Só quem é o cliente da pesquisa; a pré-visualização da agência não responde. */
clientPortalRoutes.post("/surveys/:id/answer", async (req, res) => {
  try {
    const user = await verifyIdToken(req);
    const adminDb = getAdminDb();
    const salonId = String(req.body?.salonId || "").trim();
    if (!salonId) return res.status(400).json({ error: "Agência não informada." });

    const ref = adminDb.collection(`salons/${salonId}/clientSurveys`).doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Pesquisa não encontrada." });
    const survey = snap.data() || {};
    if (survey.status === "answered") return res.status(409).json({ error: "Esta pesquisa já foi respondida. Obrigado!" });
    if (survey.status !== "pending") return res.status(410).json({ error: "Esta pesquisa não está mais disponível." });

    const email = String(user.email || "").toLowerCase().trim();
    const userSnap = await adminDb.collection("users").doc(user.uid).get();
    const userData = userSnap.exists ? userSnap.data() || {} : {};
    let allowed =
      (survey.clientEmail && survey.clientEmail === email) ||
      (userData.clientId && userData.clientId === survey.clientId && [userData.salonId, userData.agencySalonId].includes(salonId));
    if (!allowed && email) {
      const byEmail = await adminDb.collection("portal_clients_by_email").doc(email).get();
      const b = byEmail.exists ? byEmail.data() || {} : {};
      allowed = b.clientId === survey.clientId && b.salonId === salonId;
    }
    if (!allowed) {
      const clientDoc = await adminDb.collection(`salons/${salonId}/clients`).doc(survey.clientId).get();
      allowed = clientDoc.exists && String(clientDoc.data()?.email || "").toLowerCase().trim() === email && Boolean(email);
    }
    if (!allowed) return res.status(403).json({ error: "Só a empresa que recebeu a pesquisa pode responder." });

    const questions: SurveyQuestion[] = Array.isArray(survey.questions) && survey.questions.length ? survey.questions : DEFAULT_SURVEY_QUESTIONS;
    const result = sanitizeSurveyAnswers(questions, req.body?.answers);
    if ("error" in result) return res.status(400).json({ error: result.error });
    const summary = summarizeSurvey(questions, result.answers);
    const now = Date.now();

    await ref.update({ status: "answered", answers: result.answers, summary, answeredAt: now, answeredByEmail: email, answeredByUid: user.uid, updatedAt: now });

    // Avisos para a agência (não bloqueiam a resposta do cliente)
    const clientName = String(survey.clientName || "Cliente");
    const isAlert = summary.npsGroup === "detractor";
    const npsText = summary.nps !== null ? `nota ${summary.nps}/10` : "sem nota";
    const title = isAlert ? `⚠️ ${clientName} deu ${npsText} na pesquisa` : `${clientName} respondeu a pesquisa (${npsText})`;
    const body = isAlert
      ? (summary.improve ? `"${summary.improve.slice(0, 120)}". Vale ligar hoje.` : "Vale ligar hoje para entender o que aconteceu.")
      : summary.interests.length
        ? `Interesse em: ${summary.interests.join(", ")}.`
        : "Veja as respostas no painel.";
    const actionUrl = "/dashboard/portal-clientes?tab=surveys";
    await notifySalonManagers({ salonId, title, body, type: "client_survey_answered", actionUrl, tag: `survey-${req.params.id}`, urgent: isAlert, extra: { surveyId: req.params.id, clientName } }).catch((err) =>
      console.warn("[ClientPortal surveys notify]", err)
    );

    const salonSnap = await adminDb.collection("salons").doc(salonId).get();
    const salon = salonSnap.data() || {};
    const to = String(salon.ownerEmail || salon.email || "");
    if (to) {
      const rows = [
        ["Nota de indicação", summary.nps !== null ? `${summary.nps}/10` : "—"],
        ["Média das áreas", summary.ratingAvg !== null ? `${summary.ratingAvg} de 5` : "—"],
        ["Prioridade", summary.priorities.join(", ") || "—"],
        ["Interesse em", summary.interests.join(", ") || "—"],
        ["O que mais valoriza", summary.valued || "—"],
        ["O que melhorar", summary.improve || "—"],
      ];
      const appUrl = String(env.app?.url || process.env.APP_URL || "https://lumiere-os.vercel.app").replace(/\/$/, "");
      await sendEmail({
        to,
        subject: title.replace("⚠️ ", "Atenção: "),
        html: `<div style="font-family:Arial,sans-serif;color:#171717;max-width:560px">
          <h2 style="margin:0 0 4px">${escapeHtml(clientName)} respondeu a pesquisa</h2>
          <p style="color:#6B6B6B;margin:0 0 16px">${escapeHtml(survey.title || "Pesquisa de satisfação")}</p>
          ${isAlert ? '<p style="background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;padding:10px 12px;border-radius:8px">Nota baixa: vale ligar hoje para entender o que aconteceu.</p>' : ""}
          <table style="border-collapse:collapse;width:100%;font-size:14px">${rows
            .map(([k, v]) => `<tr><td style="padding:8px;border-bottom:1px solid #EEE;color:#6B6B6B;width:42%">${escapeHtml(k)}</td><td style="padding:8px;border-bottom:1px solid #EEE">${escapeHtml(v)}</td></tr>`)
            .join("")}</table>
          <p style="margin-top:20px"><a href="${appUrl}${actionUrl}" style="background:#171717;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Ver respostas completas</a></p>
        </div>`,
      }).catch((err: unknown) => console.warn("[ClientPortal surveys email]", err));
    }

    return res.json({ success: true, summary, agencyReviewUrl: String(salon?.portalSettings?.agencyReviewUrl || "") });
  } catch (error: any) {
    console.error("[ClientPortal surveys answer]", error);
    return res.status(500).json({ error: "Erro ao enviar suas respostas. Tente de novo." });
  }
});

// ----------------------------------------------------
// 9. SEED DE DEMONSTRAÇÃO PARA AGÊNCIA DE MARKETING
// ----------------------------------------------------
clientPortalRoutes.post("/seed-agency-demo", async (req, res) => {
  try {
    const { salonId, user } = await getGfAgencyContext(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const adminDb = getAdminDb();
    const now = Date.now();

    // 1. Atualizar salon para segmento de agência
    await adminDb.collection("salons").doc(salonId).set({
      businessType: "agency",
      segment: "agency",
      enabledModules: {
        clientPortal: true,
        appointments: true,
        clients: true,
        financial: true,
        services: true,
        team: true,
        checklists: true,
        goals: true,
        commissions: true,
        pricing: true
      },
      updatedAt: now
    }, { merge: true });

    // 2. Criar 2 clientes de exemplo com CRM completo
    const client1Ref = adminDb.collection(`salons/${salonId}/clients`).doc("demo_cli_acme");
    await client1Ref.set({
      id: "demo_cli_acme",
      name: "Acme Odontologia Integrada",
      contactName: "Dra. Carolina Mendes",
      email: "contato@acmeodonto.com.br",
      phone: "(11) 98765-4321",
      crmStage: "active",
      source: "instagram",
      sourceLabel: "Campanhas Meta Ads",
      portalAccessEnabled: true,
      tags: ["Tráfego Pago", "Fee Mensal", "Google Meu Negócio"],
      createdAt: now - 30 * 86400000,
      updatedAt: now
    }, { merge: true });

    const client2Ref = adminDb.collection(`salons/${salonId}/clients`).doc("demo_cli_lumina");
    await client2Ref.set({
      id: "demo_cli_lumina",
      name: "Lumina Estética Avançada",
      contactName: "Dra. Renata Vasconcelos",
      email: "diretoria@luminaestetica.com.br",
      phone: "(11) 99123-8899",
      crmStage: "active",
      source: "google",
      sourceLabel: "SEO & Google Ads",
      portalAccessEnabled: true,
      tags: ["Social Media", "Landing Page", "Performance"],
      createdAt: now - 45 * 86400000,
      updatedAt: now
    }, { merge: true });

    // 3. Criar relatórios de exemplo com histórico multimensal para comparação
    const repAugRef = adminDb.collection(`salons/${salonId}/reports`).doc("demo_rep_ago_acme");
    await repAugRef.set({
      id: "demo_rep_ago_acme",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      clientEmail: "contato@acmeodonto.com.br",
      title: "Desempenho Google Meu Negócio - Agosto/2026",
      period: "Agosto / 2026",
      startDate: "2026-08-01",
      endDate: "2026-08-31",
      month: 8,
      year: 2026,
      summary: "Início do trabalho de SEO Local no Google Maps. Aumento de relevância para termos locais e primeiros picos de rotas geradas.",
      reportType: "google_meu_negocio",
      metrics: {
        leads: 95,
        reach: 52000,
        conversions: 22,
        investment: 3000,
        revenue: 16500,
        roas: 5.5,
        cpc: 1.25,
        cpl: 31.5
      },
      gmbMetrics: {
        directionRequests: 140,
        calls: 58,
        websiteClicks: 110,
        mapsImpressions: 8900,
        searchImpressions: 5400,
        rankingPosition: 4,
        targetKeyword: "Dentista Invisalign & Implantes",
        topKeywords: [
          { keyword: "dentista perto de mim", count: 180 },
          { keyword: "clinica odontologica centro", count: 95 },
          { keyword: "implante dentario preco", count: 70 }
        ],
        rating: 4.8,
        reviewsCount: 72
      },
      externalUrl: "https://lookerstudio.google.com",
      status: "published",
      publishedAt: now - 60 * 86400000,
      createdBy: user.uid,
      createdAt: now - 60 * 86400000,
      updatedAt: now - 60 * 86400000
    }, { merge: true });

    const repSepRef = adminDb.collection(`salons/${salonId}/reports`).doc("demo_rep_set_acme");
    await repSepRef.set({
      id: "demo_rep_set_acme",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      clientEmail: "contato@acmeodonto.com.br",
      title: "Desempenho Google Meu Negócio - Setembro/2026",
      period: "Setembro / 2026",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
      month: 9,
      year: 2026,
      summary: "Crescimento sólido com otimização de fotos e palavras-chave. As solicitações de rota saltaram para 175 e ligações subiram para 74.",
      reportType: "google_meu_negocio",
      metrics: {
        leads: 120,
        reach: 68000,
        conversions: 29,
        investment: 3500,
        revenue: 22400,
        roas: 6.4,
        cpc: 1.18,
        cpl: 29.1
      },
      gmbMetrics: {
        directionRequests: 175,
        calls: 74,
        websiteClicks: 138,
        mapsImpressions: 11200,
        searchImpressions: 7100,
        rankingPosition: 3,
        targetKeyword: "Dentista Invisalign & Implantes",
        topKeywords: [
          { keyword: "dentista perto de mim", count: 240 },
          { keyword: "implante dentario preco", count: 130 },
          { keyword: "clinica odontologica centro", count: 110 }
        ],
        rating: 4.8,
        reviewsCount: 80
      },
      externalUrl: "https://lookerstudio.google.com",
      status: "published",
      publishedAt: now - 30 * 86400000,
      createdBy: user.uid,
      createdAt: now - 30 * 86400000,
      updatedAt: now - 30 * 86400000
    }, { merge: true });

    const rep1Ref = adminDb.collection(`salons/${salonId}/reports`).doc("demo_rep_out_acme");
    await rep1Ref.set({
      id: "demo_rep_out_acme",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      clientEmail: "contato@acmeodonto.com.br",
      title: "Desempenho Google Meu Negócio & Campanhas Meta Ads - Outubro/2026",
      period: "Outubro / 2026",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      month: 10,
      year: 2026,
      summary: "Excelente mês de tração! A ficha no Google Maps alcançou o Top 2 local com 218 rotas traçadas e 94 ligações telefônicas diretas. Campanhas focadas em implantes e Invisalign geraram 148 leads qualificados.",
      reportType: "google_meu_negocio",
      metrics: {
        leads: 148,
        reach: 84200,
        conversions: 36,
        investment: 4200,
        revenue: 29800,
        roas: 7.1,
        cpc: 1.15,
        cpl: 28.37
      },
      gmbMetrics: {
        directionRequests: 218,
        calls: 94,
        websiteClicks: 165,
        mapsImpressions: 14200,
        searchImpressions: 8900,
        rankingPosition: 2,
        targetKeyword: "Dentista Invisalign & Implantes",
        topKeywords: [
          { keyword: "dentista perto de mim", count: 312 },
          { keyword: "implante dentario preco", count: 184 },
          { keyword: "clinica odontologica centro", count: 142 },
          { keyword: "invisalign parcelado", count: 96 }
        ],
        rating: 4.9,
        reviewsCount: 88
      },
      externalUrl: "https://lookerstudio.google.com",
      status: "published",
      publishedAt: now,
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now
    }, { merge: true });

    const rep2Ref = adminDb.collection(`salons/${salonId}/reports`).doc("demo_rep_out_lumina");
    await rep2Ref.set({
      id: "demo_rep_out_lumina",
      salonId,
      clientId: "demo_cli_lumina",
      clientName: "Lumina Estética Avançada",
      clientEmail: "diretoria@luminaestetica.com.br",
      title: "Relatório de Ranqueamento no Google Maps & Tráfego Local",
      period: "Outubro / 2026",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      month: 10,
      year: 2026,
      summary: "A Lumina conquistou o 1º Lugar no ranking do Google Maps para 'Clínica de Estética & Botox Facial' na região. 185 rotas no Waze/Maps e 76 ligações diretas geradas organicamente.",
      reportType: "google_meu_negocio",
      metrics: {
        leads: 92,
        reach: 125000,
        conversions: 41,
        investment: 3100,
        revenue: 18400,
        roas: 5.9,
        cpc: 0.88,
        cpl: 33.69
      },
      gmbMetrics: {
        directionRequests: 185,
        calls: 76,
        websiteClicks: 142,
        mapsImpressions: 19800,
        searchImpressions: 12400,
        rankingPosition: 1,
        targetKeyword: "Clínica de Estética & Botox Facial",
        topKeywords: [
          { keyword: "clinica de estetica facial", count: 420 },
          { keyword: "botox valor da aplicacao", count: 295 },
          { keyword: "harmonizacao orofacial", count: 180 },
          { keyword: "drenagem linfatica corporal", count: 115 }
        ],
        rating: 5.0,
        reviewsCount: 104
      },
      externalUrl: "https://lookerstudio.google.com",
      status: "published",
      publishedAt: now,
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now
    }, { merge: true });

    // 4. Criar contratos de exemplo
    const cont1Ref = adminDb.collection(`salons/${salonId}/contracts`).doc("demo_cont_acme");
    await cont1Ref.set({
      id: "demo_cont_acme",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      clientEmail: "contato@acmeodonto.com.br",
      title: "Contrato de Prestação de Serviços de Marketing Digital & Gestão de Tráfego",
      contractType: "retainer_monthly",
      monthlyValue: 3500,
      startDate: "2026-01-10",
      endDate: "12 meses (Renovação Automática)",
      status: "active",
      scope: "Gestão completa de campanhas Meta Ads e Google Ads, criação de 8 criativos mensais, otimização contínua de Google Meu Negócio e reunião quinzenal de alinhamento estratégico.",
      signedDocumentUrl: "https://drive.google.com",
      paymentTerms: "Vencimento dia 10 de cada mês via Pix",
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now
    }, { merge: true });

    const cont2Ref = adminDb.collection(`salons/${salonId}/contracts`).doc("demo_cont_lumina");
    await cont2Ref.set({
      id: "demo_cont_lumina",
      salonId,
      clientId: "demo_cli_lumina",
      clientName: "Lumina Estética Avançada",
      clientEmail: "diretoria@luminaestetica.com.br",
      title: "Contrato de Social Media, Branding e Aquisição de Clientes",
      contractType: "retainer_monthly",
      monthlyValue: 2800,
      startDate: "2026-03-01",
      endDate: "Indeterminado",
      status: "active",
      scope: "Produção de 12 posts/carrosséis no feed, 16 roteiros para Reels, monitoramento de mensagens e gestão de anúncios para captação de novos procedimentos estéticos.",
      signedDocumentUrl: "https://drive.google.com",
      paymentTerms: "Vencimento dia 05 de cada mês via Boleto/Pix",
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now
    }, { merge: true });

    // 5. Criar convite de demonstração pronto
    const inviteToken = "cli_demo_convite_acme";
    await adminDb.collection("invites").doc(inviteToken).set({
      inviteId: inviteToken,
      token: inviteToken,
      salonId,
      agencyName: "GF Marketing Digital",
      inviteType: "client",
      role: "client",
      clientName: "Dra. Carolina Mendes",
      companyName: "Acme Odontologia Integrada",
      clientEmail: "contato@acmeodonto.com.br",
      clientPhone: "(11) 98765-4321",
      clientId: "demo_cli_acme",
      status: "pending",
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + 30 * 86400000
    }, { merge: true });

    // 6. Criar aprovações de demonstração
    const appr1Ref = adminDb.collection(`salons/${salonId}/approvals`).doc("demo_appr_gmn");
    await appr1Ref.set({
      id: "demo_appr_gmn",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      title: "Publicação no Google Meu Negócio: Clareamento a Laser & Condições de Fim de Ano",
      type: "gmn_post",
      copyText: "✨ Sorriso renovado para o fim de ano! Agende sua avaliação de clareamento a laser na Acme Odonto com condições facilitadas. Vagas limitadas no perfil oficial do Google!",
      mediaUrl: "https://images.unsplash.com/photo-1606811841689-23dfddce3e95?auto=format&fit=crop&w=800&q=80",
      status: "pending",
      createdBy: user.uid,
      createdAt: now - 86400000,
      updatedAt: now - 86400000
    }, { merge: true });

    const appr2Ref = adminDb.collection(`salons/${salonId}/approvals`).doc("demo_appr_insta");
    await appr2Ref.set({
      id: "demo_appr_insta",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      title: "Carrossel Instagram: 5 Mitos sobre Alinhadores Invisíveis",
      type: "instagram_post",
      copyText: "Você sabia que os alinhadores transparentes tratam o sorriso sem fios de metal e sem restrições alimentares? Arraste para o lado e confira os 5 principais mitos desvendados. Agende no link da bio!",
      mediaUrl: "https://images.unsplash.com/photo-1588776814546-1ffcf47267a5?auto=format&fit=crop&w=800&q=80",
      status: "approved",
      approvedAt: now - 3600000,
      createdBy: user.uid,
      createdAt: now - 2 * 86400000,
      updatedAt: now - 3600000
    }, { merge: true });

    const appr3Ref = adminDb.collection(`salons/${salonId}/approvals`).doc("demo_appr_landing");
    await appr3Ref.set({
      id: "demo_appr_landing",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      title: "Nova Seção de Depoimentos & Botão WhatsApp Flutuante na Landing Page",
      type: "landing_page",
      previewUrl: "https://acmeodonto.com.br/implantes",
      copyText: "Estrutura completa com copywriting focado em conversão de pacientes particulares, carregamento ultra-rápido no celular e rastreamento de cliques no WhatsApp configurado.",
      mediaUrl: "https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=800&q=80",
      status: "pending",
      createdBy: user.uid,
      createdAt: now - 12000000,
      updatedAt: now - 12000000
    }, { merge: true });

    // 7. Criar cronograma de entregáveis de demonstração
    const deliv1Ref = adminDb.collection(`salons/${salonId}/deliverables`).doc("demo_deliv_gmn");
    await deliv1Ref.set({
      id: "demo_deliv_gmn",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      title: "Otimização semanal de fotos e palavras-chave locais no Google Meu Negócio",
      category: "google_meu_negocio",
      dueDate: new Date(now + 3 * 86400000).toISOString().slice(0, 10),
      status: "pending",
      notes: "Atualização de atributos de atendimento, catálogo de procedimentos e post semanal de novidades.",
      createdAt: now
    }, { merge: true });

    const deliv2Ref = adminDb.collection(`salons/${salonId}/deliverables`).doc("demo_deliv_insta");
    await deliv2Ref.set({
      id: "demo_deliv_insta",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      title: "Disparo de 3 Reels com roteiro de retenção e edição dinâmica para Instagram",
      category: "instagram",
      dueDate: new Date(now + 6 * 86400000).toISOString().slice(0, 10),
      status: "in_progress",
      notes: "Temas: mitos de clareamento, bastidores do consultório e passo a passo dos alinhadores.",
      createdAt: now
    }, { merge: true });

    const deliv3Ref = adminDb.collection(`salons/${salonId}/deliverables`).doc("demo_deliv_site");
    await deliv3Ref.set({
      id: "demo_deliv_site",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Acme Odontologia Integrada",
      title: "Publicação e testes de conversão da Landing Page de Implantes",
      category: "site_landing_page",
      dueDate: new Date(now - 1 * 86400000).toISOString().slice(0, 10),
      status: "completed",
      completedAt: now - 86400000,
      deliverableUrl: "https://acmeodonto.com.br/implantes",
      notes: "Subida em ambiente de produção com SSL ativo e meta-pixel verificado.",
      createdAt: now - 3 * 86400000
    }, { merge: true });

    // 8. Criar tickets de suporte de demonstração
    const ticket1Ref = adminDb.collection(`salons/${salonId}/tickets`).doc("demo_ticket_1");
    await ticket1Ref.set({
      id: "demo_ticket_1",
      salonId,
      clientId: "demo_cli_acme",
      clientName: "Dra. Carolina Mendes",
      clientEmail: "contato@acmeodonto.com.br",
      subject: "Ajuste no horário de atendimento do feriado no Google Meu Negócio",
      category: "google_meu_negocio",
      priority: "media",
      status: "in_progress",
      messages: [
        {
          id: "msg_1",
          senderRole: "client",
          senderName: "Dra. Carolina Mendes",
          text: "Olá equipe da agência! Gostaria de confirmar se no próximo feriado de sexta-feira nosso perfil no Google estará marcado com aviso de horário especial.",
          createdAt: now - 18000000
        },
        {
          id: "msg_2",
          senderRole: "agency",
          senderName: "Gestor de Contas",
          text: "Olá Dra. Carolina! Perfeito, já atualizamos os horários especiais de feriado no painel do Google Meu Negócio sem afetar seu ranqueamento local.",
          createdAt: now - 9000000
        }
      ],
      createdAt: now - 18000000,
      updatedAt: now - 9000000
    }, { merge: true });

    return res.json({
      success: true,
      message: "Ambiente completo de Agência de Marketing inicializado com sucesso!",
      inviteToken
    });
  } catch (error: any) {
    console.error("[ClientPortal seed-agency-demo]", error);
    return res.status(500).json({ error: "Erro ao gerar dados de demonstração." });
  }
});

// ----------------------------------------------------
// 10. APROVAÇÕES (Fluxo de Trabalho)
// ----------------------------------------------------
clientPortalRoutes.get("/approvals", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const adminDb = getAdminDb();
    const snap = await adminDb.collection(`salons/${salonId}/approvals`).get();
    const data: any[] = [];
    snap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
    data.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return res.json({ data });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao buscar aprovações." });
  }
});

clientPortalRoutes.post("/approvals", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    
    const adminDb = getAdminDb();
    const ref = adminDb.collection(`salons/${salonId}/approvals`).doc();
    const now = Date.now();
    const payload = {
      id: ref.id,
      salonId,
      ...req.body,
      status: req.body?.status || 'pending',
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now
    };
    await ref.set(payload);
    return res.json({ success: true, data: payload });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao criar aprovação." });
  }
});

clientPortalRoutes.patch("/approvals/:id/review", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req, false);
    const { id } = req.params;
    const { status, clientFeedback } = req.body || {};

    if (!['approved', 'revisions_requested'].includes(status)) {
      return res.status(400).json({ error: "Status de revisão inválido." });
    }

    const adminDb = getAdminDb();
    const ref = adminDb.collection(`salons/${salonId}/approvals`).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Item de aprovação não encontrado." });

    const now = Date.now();
    const updateData: any = {
      status,
      updatedAt: now
    };

    if (status === 'approved') {
      updateData.approvedAt = now;
      if (clientFeedback) updateData.clientFeedback = clientFeedback;
    } else {
      updateData.feedbackAt = now;
      updateData.clientFeedback = clientFeedback || "Alteração solicitada pelo cliente.";
    }

    await ref.update(updateData);
    return res.json({ success: true, data: { ...snap.data(), ...updateData } });
  } catch (error: any) {
    console.error("[ClientPortal review-approval]", error);
    return res.status(500).json({ error: "Erro ao registrar revisão de aprovação." });
  }
});

clientPortalRoutes.delete("/approvals/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const adminDb = getAdminDb();
    await adminDb.collection(`salons/${salonId}/approvals`).doc(id).delete();
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao excluir aprovação." });
  }
});

// ----------------------------------------------------
// 11. TICKETS DE SUPORTE
// ----------------------------------------------------
clientPortalRoutes.get("/tickets", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req, false);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const adminDb = getAdminDb();
    const snap = await adminDb.collection(`salons/${salonId}/tickets`).get();
    const data: any[] = [];
    snap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
    data.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    return res.json({ data });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao buscar tickets." });
  }
});

clientPortalRoutes.post("/tickets", async (req, res) => {
  try {
    const { salonId, user, userData } = await getAuthenticatedUserAndSalon(req, false);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    
    const { subject, category, priority, initialMessage, clientId, clientName, clientEmail } = req.body || {};
    if (!subject) return res.status(400).json({ error: "Assunto do ticket é obrigatório." });

    const adminDb = getAdminDb();
    const ref = adminDb.collection(`salons/${salonId}/tickets`).doc();
    const now = Date.now();

    const isAgency = userData?.salonId === salonId && (userData?.role === 'admin' || userData?.role === 'owner');
    const senderRole = isAgency ? 'agency' : 'client';
    const senderName = req.body?.senderName || user.displayName || (senderRole === 'client' ? 'Cliente' : 'Agência');

    const messages = [];
    if (initialMessage && initialMessage.trim()) {
      messages.push({
        id: `msg_${now}`,
        senderRole,
        senderName,
        text: initialMessage.trim(),
        createdAt: now
      });
    }

    const payload = {
      id: ref.id,
      salonId,
      clientId: clientId || null,
      clientName: clientName || (senderRole === 'client' ? (user.displayName || "Cliente") : "Cliente"),
      clientEmail: clientEmail || user.email || "",
      subject: subject.trim(),
      category: category || 'geral',
      priority: priority || 'media',
      status: 'open',
      messages,
      createdAt: now,
      updatedAt: now
    };
    await ref.set(payload);
    return res.json({ success: true, data: payload });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao criar ticket." });
  }
});

clientPortalRoutes.post("/tickets/:id/messages", async (req, res) => {
  try {
    const { salonId, user, userData } = await getAuthenticatedUserAndSalon(req, false);
    const { id } = req.params;
    const { text, senderName } = req.body || {};

    if (!text || !text.trim()) {
      return res.status(400).json({ error: "Mensagem não pode ser vazia." });
    }

    const adminDb = getAdminDb();
    const ref = adminDb.collection(`salons/${salonId}/tickets`).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Ticket não encontrado." });

    const ticketData = snap.data() || {};
    const now = Date.now();
    
    const isAgency = userData?.salonId === salonId && (userData?.role === 'admin' || userData?.role === 'owner');
    const senderRole = isAgency ? 'agency' : 'client';
    const finalSenderName = senderName || user.displayName || (senderRole === 'client' ? 'Cliente' : 'Equipe da Agência');

    const newMessage = {
      id: `msg_${now}`,
      senderRole,
      senderName: finalSenderName,
      text: text.trim(),
      createdAt: now
    };

    const updatedMessages = [...(ticketData.messages || []), newMessage];
    const updatePayload: any = {
      messages: updatedMessages,
      updatedAt: now
    };

    // Se o cliente responder e estiver fechado/resolvido, reabre para in_progress
    if (senderRole === 'client' && (ticketData.status === 'resolved' || ticketData.status === 'closed')) {
      updatePayload.status = 'in_progress';
    }

    await ref.update(updatePayload);
    return res.json({ success: true, message: newMessage, status: updatePayload.status || ticketData.status });
  } catch (error: any) {
    console.error("[ClientPortal add-ticket-message]", error);
    return res.status(500).json({ error: "Erro ao enviar mensagem." });
  }
});

clientPortalRoutes.patch("/tickets/:id/status", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    const { status } = req.body || {};

    if (!['open', 'in_progress', 'resolved', 'closed'].includes(status)) {
      return res.status(400).json({ error: "Status inválido." });
    }

    const adminDb = getAdminDb();
    const ref = adminDb.collection(`salons/${salonId}/tickets`).doc(id);
    await ref.update({ status, updatedAt: Date.now() });
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao atualizar status do ticket." });
  }
});

// ----------------------------------------------------
// 12. ENTREGÁVEIS (CRONOGRAMA)
// ----------------------------------------------------
clientPortalRoutes.get("/deliverables", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const adminDb = getAdminDb();
    const snap = await adminDb.collection(`salons/${salonId}/deliverables`).get();
    const data: any[] = [];
    snap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
    data.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return res.json({ data });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao buscar entregáveis." });
  }
});

const DELIVERABLE_CATEGORIES = ["google_meu_negocio", "site_landing_page", "instagram", "geral"];

clientPortalRoutes.post("/deliverables", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });

    const b = req.body || {};
    const title = String(b.title || "").trim().slice(0, 160);
    // Vários dias de uma vez (ex.: postagens programadas): um registro por dia
    const rawDates: unknown[] = Array.isArray(b.dueDates) && b.dueDates.length ? b.dueDates : [b.dueDate];
    const cleanDates = rawDates.map((d) => String(d || "").trim());
    const dueDates = [...new Set(cleanDates)].sort();
    if (!title || dueDates.length === 0 || cleanDates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) {
      return res.status(400).json({ error: "Informe o que foi feito e escolha pelo menos um dia." });
    }
    if (dueDates.length > 62) return res.status(400).json({ error: "Escolha no máximo 62 dias de uma vez." });
    const category = DELIVERABLE_CATEGORIES.includes(b.category) ? b.category : "geral";
    const status = b.status === "completed" ? "completed" : "pending";
    const deliverableUrl = String(b.deliverableUrl || "").trim();
    if (deliverableUrl && !/^https:\/\/[^\s]+$/i.test(deliverableUrl)) {
      return res.status(400).json({ error: "O link precisa começar com https://" });
    }

    const adminDb = getAdminDb();
    const clientId = b.clientId ? String(b.clientId) : null;
    let clientName = String(b.clientName || "").trim() || "Geral";
    if (clientId) {
      const clientSnap = await adminDb.collection(`salons/${salonId}/clients`).doc(clientId).get();
      if (!clientSnap.exists) return res.status(404).json({ error: "Cliente não encontrado." });
      clientName = String(clientSnap.data()?.name || clientName);
    }

    const now = Date.now();
    const notes = String(b.notes || "").trim().slice(0, 500);
    const batch = adminDb.batch();
    const created = dueDates.map((dueDate) => {
      const ref = adminDb.collection(`salons/${salonId}/deliverables`).doc();
      const payload = {
        id: ref.id,
        salonId,
        clientId,
        clientName,
        title,
        dueDate,
        category,
        status,
        notes,
        deliverableUrl,
        completedAt: status === "completed" ? now : null,
        createdAt: now
      };
      batch.set(ref, payload);
      return payload;
    });
    await batch.commit();
    // Entrega marcada como feita hoje: o cliente recebe o aviso na hora
    let notified = 0;
    if (status === "completed" && clientId && dueDates.includes(todayInBrazil())) {
      notified = (await notifyClientDeliveriesForDay({ salonId, ymd: todayInBrazil(), clientId }).catch(() => ({ pushSent: 0 }))).pushSent;
    }
    return res.json({ success: true, data: created[0], items: created, notified });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao salvar a entrega." });
  }
});

/**
 * Apaga cadastros de cliente vazios (sem nome nem dados), criados por engano.
 * Só apaga documentos que têm apenas campos técnicos.
 */
clientPortalRoutes.post("/clients/cleanup-empty", async (req, res) => {
  try {
    const { salonId } = await getGfAgencyContext(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const technical = new Set(["id", "portalAccessEnabled", "status", "updatedAt", "archived", "createdAt", "salonId"]);
    const snap = await getAdminDb().collection(`salons/${salonId}/clients`).get();
    const empty = snap.docs.filter((d) => {
      const data = d.data() || {};
      return Object.keys(data).every((k) => technical.has(k) || data[k] === "" || data[k] === null);
    });
    for (let i = 0; i < empty.length; i += 400) {
      const batch = getAdminDb().batch();
      empty.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    return res.json({ success: true, deleted: empty.length, ids: empty.map((d) => d.id) });
  } catch (error: any) {
    console.error("[ClientPortal cleanup-empty]", error);
    return res.status(500).json({ error: error.message || "Erro ao limpar cadastros vazios." });
  }
});

/** Link "Avalie no Google" do próprio cliente, para ele pedir avaliações pelo portal. */
clientPortalRoutes.put("/clients/:id/review-link", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const patch: Record<string, string | number> = { updatedAt: Date.now() };
    for (const key of ["googleReviewUrl", "googleProfileUrl"] as const) {
      if (req.body?.[key] === undefined) continue;
      const url = String(req.body[key] || "").trim();
      if (url && !/^https:\/\/[^\s]+$/i.test(url)) return res.status(400).json({ error: "Cole um link que comece com https://" });
      patch[key] = url;
    }
    const ref = getAdminDb().collection(`salons/${salonId}/clients`).doc(String(req.params.id));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Cliente não encontrado." });
    await ref.set(patch, { merge: true });
    const saved: Record<string, unknown> = { ...snap.data(), ...patch };
    return res.json({ success: true, googleReviewUrl: String(saved.googleReviewUrl || ""), googleProfileUrl: String(saved.googleProfileUrl || "") });
  } catch (error: any) {
    console.error("[ClientPortal review link]", error);
    return res.status(500).json({ error: "Erro ao salvar o link." });
  }
});

clientPortalRoutes.patch("/deliverables/:id/status", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    const { status } = req.body || {};

    if (!['pending', 'in_progress', 'completed'].includes(status)) {
      return res.status(400).json({ error: "Status inválido." });
    }

    const adminDb = getAdminDb();
    const ref = adminDb.collection(`salons/${salonId}/deliverables`).doc(id);
    const updateData: any = { status };
    if (status === 'completed') {
      updateData.completedAt = Date.now();
    }
    await ref.update(updateData);
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao atualizar entregável." });
  }
});

clientPortalRoutes.delete("/deliverables/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    const adminDb = getAdminDb();
    await adminDb.collection(`salons/${salonId}/deliverables`).doc(id).delete();
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao excluir entregável." });
  }
});

// ----------------------------------------------------
// 13. PEDIDOS DE SERVIÇOS EXTRAS (UP-SELL)
// ----------------------------------------------------
clientPortalRoutes.get("/service-requests", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const adminDb = getAdminDb();
    const snap = await adminDb.collection(`salons/${salonId}/serviceRequests`).get();
    const data: any[] = [];
    snap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
    data.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return res.json({ data });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao buscar pedidos de serviços." });
  }
});

clientPortalRoutes.post("/service-requests", async (req, res) => {
  try {
    const ctx = await getAuthenticatedUserAndSalon(req, false);
    const { user } = ctx;
    // Pedido do cliente vai para a agência dele (agencySalonId), não para o salão que ele usa no LumièreOS
    const salonId = resolveAgencySalonForUser(ctx);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    
    const { serviceId, serviceName, category, notes, clientName, clientEmail, clientPhone } = req.body || {};
    const clientId = ctx.userData?.clientId || req.body?.clientId;
    if (!serviceName) return res.status(400).json({ error: "Nome do serviço é obrigatório." });

    const adminDb = getAdminDb();
    const ref = adminDb.collection(`salons/${salonId}/serviceRequests`).doc();
    const now = Date.now();
    const payload = {
      id: ref.id,
      salonId,
      clientId: clientId || user.uid,
      clientName: clientName || user.displayName || "Cliente",
      clientEmail: clientEmail || user.email || "",
      clientPhone: clientPhone || "",
      serviceId: serviceId || "custom",
      serviceName,
      category: category || "geral",
      notes: notes || "",
      status: 'requested',
      createdAt: now,
      updatedAt: now
    };
    await ref.set(payload);
    return res.json({ success: true, data: payload });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao criar pedido de serviço." });
  }
});

clientPortalRoutes.patch("/service-requests/:id/status", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const { id } = req.params;
    const { status } = req.body || {};

    if (!['requested', 'in_review', 'quoted', 'accepted', 'declined'].includes(status)) {
      return res.status(400).json({ error: "Status inválido." });
    }

    const adminDb = getAdminDb();
    await adminDb.collection(`salons/${salonId}/serviceRequests`).doc(id).update({
      status,
      updatedAt: Date.now()
    });
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao atualizar pedido de serviço." });
  }
});



// ----------------------------------------------------
// 13.1 SERVIÇOS QUE A AGÊNCIA OFERECE NO PORTAL (catálogo editável)
// salons/{agencyId}/portalServices/{id}
// ----------------------------------------------------
const portalServiceText = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Salão da agência para quem está logado: a própria agência, ou a agência do cliente. */
function resolveAgencySalonForUser(ctx: { salonId: string; userData: any; isAgency: boolean }) {
  if (ctx.isAgency) return ctx.salonId;
  return String(ctx.userData?.agencySalonId || ctx.salonId || "");
}

clientPortalRoutes.get("/portal-services", async (req, res) => {
  try {
    const ctx = await getAuthenticatedUserAndSalon(req, false);
    const salonId = resolveAgencySalonForUser(ctx);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const snap = await getAdminDb().collection(`salons/${salonId}/portalServices`).get();
    let data = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
    if (!ctx.isAgency) data = data.filter((s: any) => s.active !== false);
    data.sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name)));
    return res.json({ data });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao buscar os serviços." });
  }
});

clientPortalRoutes.post("/portal-services", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    if (!salonId) return res.status(403).json({ error: "Agência não identificada." });
    const b = req.body || {};
    const name = portalServiceText(b.name, 120);
    if (!name) return res.status(400).json({ error: "Dê um nome ao serviço." });
    const deliverables = (Array.isArray(b.deliverables) ? b.deliverables : String(b.deliverables || "").split("\n"))
      .map((x: unknown) => portalServiceText(x, 200))
      .filter(Boolean)
      .slice(0, 12);
    const col = getAdminDb().collection(`salons/${salonId}/portalServices`);
    const id = typeof b.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(b.id) ? b.id : col.doc().id;
    const now = Date.now();
    const payload = {
      id,
      name,
      category: portalServiceText(b.category, 60) || "Outros",
      description: portalServiceText(b.description, 600),
      deliverables,
      estimatedDelivery: portalServiceText(b.estimatedDelivery, 80),
      active: b.active !== false,
      order: Number.isFinite(Number(b.order)) ? Number(b.order) : now,
      updatedAt: now,
      updatedBy: user.uid,
    };
    await col.doc(id).set(payload, { merge: true });
    return res.json({ success: true, data: payload });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao salvar o serviço." });
  }
});

clientPortalRoutes.delete("/portal-services/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const id = String(req.params.id || "");
    if (!salonId || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return res.status(400).json({ error: "Serviço inválido." });
    await getAdminDb().collection(`salons/${salonId}/portalServices`).doc(id).delete();
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao excluir o serviço." });
  }
});

// ----------------------------------------------------
// MISSÕES DO CLIENTE (plano de ação compartilhado agência + cliente)
// salons/{agencyId}/clientMissions/{id}
// ----------------------------------------------------
type MissionOwner = "client" | "agency" | "both";
const MISSION_OWNERS: MissionOwner[] = ["client", "agency", "both"];
const MISSION_SEVERITIES = ["critical", "high", "medium", "low"];

function sanitizeMissionInput(raw: any) {
  const title = String(raw?.title || "").trim().slice(0, 160);
  if (title.length < 3) return null;
  const owner: MissionOwner = MISSION_OWNERS.includes(raw?.owner) ? raw.owner : "client";
  const steps = Array.isArray(raw?.steps)
    ? raw.steps.map((s: unknown) => String(s || "").trim().slice(0, 300)).filter(Boolean).slice(0, 10)
    : [];
  const dueDate = typeof raw?.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate) ? raw.dueDate : null;
  return {
    title,
    why: String(raw?.why || "").trim().slice(0, 800),
    steps,
    owner,
    severity: MISSION_SEVERITIES.includes(raw?.severity) ? raw.severity : "medium",
    dueDate,
    sourceReportId: typeof raw?.sourceReportId === "string" ? raw.sourceReportId.slice(0, 128) : null,
  };
}

/** Lista missões da agência para um cliente. */
clientPortalRoutes.get("/missions", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    const clientId = String(req.query.clientId || "");
    if (!salonId || !clientId) return res.status(400).json({ error: "Cliente não informado." });
    const snap = await getAdminDb().collection(`salons/${salonId}/clientMissions`).where("clientId", "==", clientId).get();
    const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    data.sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || 0) - (b.createdAt || 0));
    return res.json({ data });
  } catch (error: any) {
    return res.status(403).json({ error: error?.message || "Erro ao buscar missões." });
  }
});

/** Cria uma ou várias missões (ex.: importadas do plano de ação do LocalScore). */
clientPortalRoutes.post("/missions", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    const clientId = String(req.body?.clientId || "").trim();
    if (!salonId || !/^[a-zA-Z0-9_-]{1,128}$/.test(clientId)) return res.status(400).json({ error: "Cliente inválido." });
    const adminDb = getAdminDb();
    const clientSnap = await adminDb.doc(`salons/${salonId}/clients/${clientId}`).get();
    if (!clientSnap.exists) return res.status(404).json({ error: "Cliente não encontrado." });

    const items = (Array.isArray(req.body?.items) ? req.body.items : [req.body]).map(sanitizeMissionInput).filter(Boolean);
    if (items.length === 0) return res.status(400).json({ error: "Informe ao menos uma missão com título." });
    if (items.length > 30) return res.status(400).json({ error: "Máximo de 30 missões por vez." });

    const existing = await adminDb.collection(`salons/${salonId}/clientMissions`).where("clientId", "==", clientId).get();
    let order = existing.size;
    const now = Date.now();
    const batch = adminDb.batch();
    const created: any[] = [];
    for (const item of items) {
      const ref = adminDb.collection(`salons/${salonId}/clientMissions`).doc();
      const doc = {
        id: ref.id,
        salonId,
        clientId,
        ...item,
        status: "pending",
        order: order++,
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      };
      batch.set(ref, doc);
      created.push(doc);
    }
    await batch.commit();
    return res.json({ success: true, data: created });
  } catch (error: any) {
    console.error("[ClientPortal missions create]", error);
    return res.status(500).json({ error: "Erro ao criar missões." });
  }
});

/** Agência edita, conclui (missões da agência) ou confirma a conclusão do cliente. */
clientPortalRoutes.patch("/missions/:id", async (req, res) => {
  try {
    const { salonId, user } = await getAuthenticatedUserAndSalon(req);
    const ref = getAdminDb().doc(`salons/${salonId}/clientMissions/${req.params.id}`);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Missão não encontrada." });
    const body = req.body || {};
    const now = Date.now();
    const patch: Record<string, unknown> = { updatedAt: now };
    if (body.title !== undefined || body.why !== undefined || body.steps !== undefined || body.owner !== undefined || body.dueDate !== undefined || body.severity !== undefined) {
      const merged = sanitizeMissionInput({ ...snap.data(), ...body });
      if (!merged) return res.status(400).json({ error: "Título inválido." });
      Object.assign(patch, { title: merged.title, why: merged.why, steps: merged.steps, owner: merged.owner, dueDate: merged.dueDate, severity: merged.severity });
    }
    if (body.status === "done" || body.status === "pending") {
      patch.status = body.status;
      patch.doneAt = body.status === "done" ? now : null;
      patch.doneBy = body.status === "done" ? "agency" : null;
      if (body.status === "pending") patch.agencyVerified = false;
    }
    if (typeof body.agencyVerified === "boolean") {
      patch.agencyVerified = body.agencyVerified;
      patch.verifiedAt = body.agencyVerified ? now : null;
      patch.verifiedBy = body.agencyVerified ? user.uid : null;
    }
    if (typeof body.agencyNote === "string") patch.agencyNote = body.agencyNote.trim().slice(0, 500);
    await ref.update(patch);
    return res.json({ success: true, data: { ...snap.data(), ...patch } });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao atualizar missão." });
  }
});

clientPortalRoutes.delete("/missions/:id", async (req, res) => {
  try {
    const { salonId } = await getAuthenticatedUserAndSalon(req);
    await getAdminDb().doc(`salons/${salonId}/clientMissions/${req.params.id}`).delete();
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: "Erro ao excluir missão." });
  }
});

/**
 * Resolve agência + cliente de quem está no portal (link de acesso ou conta logada).
 * Usado só para o cliente marcar as próprias missões.
 */
async function resolvePortalClient(req: any): Promise<{ salonId: string; clientId: string }> {
  const adminDb = getAdminDb();
  const { user, userData } = await getAuthenticatedUserAndSalon(req, false);
  const email = String(user.email || "").toLowerCase().trim();
  let salonId = String(userData?.agencySalonId || (userData?.role === "client" ? userData?.salonId : "") || "");
  let clientId = String(userData?.clientId || "");
  if (!salonId || !clientId) {
    const p = await adminDb.collection("portal_clients_by_email").doc(email).get();
    if (p.exists) {
      salonId = salonId || String(p.data()?.salonId || "");
      clientId = clientId || String(p.data()?.clientId || "");
    }
  }
  if (salonId && !clientId && email) {
    const byEmail = await adminDb.collection(`salons/${salonId}/clients`).where("email", "==", email).limit(1).get();
    if (!byEmail.empty) clientId = byEmail.docs[0].id;
  }
  if (!salonId || !clientId) throw Object.assign(new Error("Não encontramos seu cadastro de cliente na agência."), { status: 403 });
  return { salonId, clientId };
}

/** Cliente marca/desmarca a própria missão (só missões do cliente ou compartilhadas). */
clientPortalRoutes.post("/client-missions/:id/status", publicLimiter, async (req, res) => {
  try {
    const { salonId, clientId } = await resolvePortalClient(req);
    const ref = getAdminDb().doc(`salons/${salonId}/clientMissions/${req.params.id}`);
    const snap = await ref.get();
    const m = snap.data() || {};
    if (!snap.exists || m.clientId !== clientId) return res.status(404).json({ error: "Missão não encontrada." });
    if (m.owner === "agency") return res.status(403).json({ error: "Esta missão é da agência." });
    const status = req.body?.status === "done" ? "done" : "pending";
    const now = Date.now();
    const patch: Record<string, unknown> = {
      status,
      doneAt: status === "done" ? now : null,
      doneBy: status === "done" ? "client" : null,
      updatedAt: now,
    };
    if (status === "pending") patch.agencyVerified = false;
    if (typeof req.body?.clientNote === "string") patch.clientNote = req.body.clientNote.trim().slice(0, 500);
    await ref.update(patch);
    return res.json({ success: true, data: { ...m, ...patch } });
  } catch (error: any) {
    return res.status(error?.status || 500).json({ error: error?.message || "Erro ao atualizar missão." });
  }
});
