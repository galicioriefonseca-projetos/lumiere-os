import resolveInviteHandler from "./routes/invites/resolve.js";
import { ensureDemoSeed } from "./services/demoSeedService.js";
import { CANONICAL_DEMO_EMAIL, DEMO_DISPLAY_NAME, getOrCreateDemoUid } from "./services/demoAccountService.js";
import { demoReadOnlyGuard } from "./middleware/demoReadOnly.js";
import acceptInviteHandler from "./routes/invites/accept.js";
import asaasSettingsHandler from "./routes/billing/settings.js";
import asaasTestConnectionHandler from "./routes/billing/test-connection.js";
import asaasCreateCheckoutHandler from "./routes/billing/create-checkout.js";
import asaasCustomerDataHandler from "./routes/billing/customer-data.js";
import asaasWebhookHandler from "./routes/billing/webhook.js";
import asaasChangePlanHandler from "./routes/billing/change-plan.js";
import asaasChangeCycleHandler from "./routes/billing/change-cycle.js";
import asaasUpdatePaymentMethodHandler from "./routes/billing/update-payment-method.js";
import asaasRealSubscriptionHandler from "./routes/billing/real-subscription.js";
import asaasSubscriptionStatusHandler from "./routes/billing/subscription-status.js";
import { validateSetupTokenHandler, completeCompanySetupHandler } from "./routes/billing/setup-company.js";
import manualConfirmHandler from "./routes/billing/manual-confirm.js";
import applyCouponHandler from "./routes/billing/apply-coupon.js";
import seedDemoSalonHandler from "./routes/admin/seed-demo-salon.js";

import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { authRoutes } from "./routes/auth.js";
import { pushRoutes } from "./routes/push.js";
import { aiRoutes } from "./routes/ai.js";
import { lumiRoutes } from "./routes/lumi.js";
import { nfseRoutes } from "./routes/billing/nfse.js";
import { clientPortalRoutes } from "./routes/clientPortal.js";
import { contextConfigRoutes } from "./routes/contextConfig.js";
import { pwaRoutes } from "./routes/pwa.js";
import { brandingRoutes } from "./routes/branding.js";
import { clientsRoutes } from "./routes/clients.js";
import { appointmentsRoutes, runDayBeforeConfirmations } from "./routes/appointments.js";
import { runDailyClientDeliveryNotifications } from "./services/clientDeliveryNotifications.js";
import { operationsRoutes } from "./routes/operations.js";
import { inventoryRoutes } from "./routes/inventory.js";
import { crmRoutes } from "./routes/crm.js";
import { teamRoutes } from "./routes/team.js";
import { mcpRoutes } from "./routes/mcp.js";
import { getFirebaseAdmin, getAdminDb, getAdminAuth, getAdminMessaging } from "./firebaseAdmin.js";

// Carregar variáveis de ambiente
dotenv.config();

console.log("[Lumière Server] Iniciando...");
import { env } from "./config/env.js";
import { publicLimiter, authLimiter, billingLimiter, aiLimiter, adminLimiter } from "./middleware/rateLimiter.js";

console.log("[Lumière Server] NODE_ENV:", env.app.env);

const app = express();

// Trust Vercel Proxy to get the real client IP
app.set("trust proxy", 1);

export default app;

// Middleware básico JSON com limite expandido para 25mb para suportar PDFs em base64
// Guarda o corpo bruto (Buffer) apenas para webhooks que exigem assinatura sobre os bytes
// originais (ex.: WhatsApp Cloud API / Meta: X-Hub-Signature-256).
app.use(
  express.json({
    limit: '25mb',
    verify: (req, _res, buf) => {
      const url = (req as { url?: string }).url || '';
      if (url.includes('whatsapp-webhook')) {
        (req as { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      }
    },
  })
);
app.use(express.urlencoded({ limit: '25mb', extended: true }));

// Habilitar CORS de forma nativa e segura
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  next();
});

// Conta demonstração: somente leitura (antes de qualquer rota que grava).
app.use(demoReadOnlyGuard);

// Rotas principais (suportando tanto chamadas via /api quanto chamadas diretas de Serverless Functions da Vercel)
app.use("/api/auth", authRoutes);
app.use("/auth", authRoutes);

app.use("/api", pushRoutes);
app.use(pushRoutes);

app.use("/api/ai", aiRoutes);
app.use("/api", aiRoutes);
app.use(aiRoutes);

app.use("/api/client-portal", clientPortalRoutes);
app.use("/client-portal", clientPortalRoutes);

app.use("/api/context-config", contextConfigRoutes);
app.use("/context-config", contextConfigRoutes);

app.use("/api/pwa", pwaRoutes);
app.use("/api/branding", brandingRoutes);
app.use("/branding", brandingRoutes);
app.use("/pwa", pwaRoutes);

app.use("/api/clients", clientsRoutes);
app.use("/clients", clientsRoutes);

app.use("/api/appointments", appointmentsRoutes);
app.use("/appointments", appointmentsRoutes);

app.use("/api/operations", operationsRoutes);
app.use("/operations", operationsRoutes);

app.use("/api/inventory", inventoryRoutes);
app.use("/inventory", inventoryRoutes);

app.use("/api/lumi", lumiRoutes);

app.use("/api/crm", crmRoutes);
app.use("/api/team", teamRoutes);
app.use("/crm", crmRoutes);

// Conector do Claude (MCP) e gestão das chaves do conector.
app.use("/api", mcpRoutes);

app.get(["/api/health", "/health"], publicLimiter, (req, res) => {
  res.json({ status: "online", timestamp: Date.now(), service: "Lumiere Backend API" });
});

// Cron diário da Vercel (vercel.json): deixa os dados da conta demonstração prontos antes do
// primeiro visitante do dia. Se CRON_SECRET existir, a Vercel manda "Authorization: Bearer <segredo>".
// Sem segredo, só aceita o agente da Vercel. É idempotente: no máximo 1 leitura se já foi feito hoje.
app.get(["/api/cron/demo-seed", "/cron/demo-seed"], publicLimiter, async (req, res) => {
  const secret = process.env.CRON_SECRET || "";
  const auth = String(req.headers.authorization || "");
  const ua = String(req.headers["user-agent"] || "");
  const allowed = secret ? auth === `Bearer ${secret}` : ua.startsWith("vercel-cron/");
  if (!allowed) return res.status(401).json({ ok: false, error: "Não autorizado." });
  try {
    const uid = await getOrCreateDemoUid();
    const result = await ensureDemoSeed({ uid, email: CANONICAL_DEMO_EMAIL, name: DEMO_DISPLAY_NAME });
    return res.json({ ok: true, ...result });
  } catch (err) {
    console.error("[Cron demo-seed]", err);
    return res.status(500).json({ ok: false, error: "Falha ao preparar a conta demonstração." });
  }
});

// Cron diário: pede confirmação pelo WhatsApp dos agendamentos de amanhã (salões que ligaram a opção).
app.get(["/api/cron/day-before-confirmations", "/cron/day-before-confirmations"], publicLimiter, async (req, res) => {
  const secret = process.env.CRON_SECRET || "";
  const auth = String(req.headers.authorization || "");
  const ua = String(req.headers["user-agent"] || "");
  const allowed = secret ? auth === `Bearer ${secret}` : ua.startsWith("vercel-cron/");
  if (!allowed) return res.status(401).json({ ok: false, error: "Não autorizado." });
  try {
    const base = process.env.APP_URL || "https://lumiere-os.vercel.app";
    // Avisos de entrega do dia aos clientes da agência (independente da confirmação)
    const clientDeliveries = await runDailyClientDeliveryNotifications().catch((err) => {
      console.error("[Cron avisos de entrega]", err);
      return { error: true };
    });
    const summary = await runDayBeforeConfirmations(base);
    console.log("[Cron confirmação da véspera]", summary, clientDeliveries);
    return res.json({ ok: true, ...summary, clientDeliveries });
  } catch (err) {
    console.error("[Cron confirmação da véspera]", err);
    return res.status(500).json({ ok: false, error: "Falha na rotina de confirmação." });
  }
});

// ==========================================
// AUTENTICAÇÃO E PERMISSÕES DE FATURAMENTO
// ==========================================

async function resolvePlatformAdmin(user: any, adminDb: any): Promise<boolean> {
  if (!user || !user.uid) return false;
  if (user.role === "platform_admin") return true;
  if (user.platform_admin === true) return true;

  try {
    const platformAdminSnap = await adminDb.collection("platformAdmins").doc(user.uid).get();
    if (platformAdminSnap.exists) return true;
  } catch (err) {
    console.warn(`[Platform Admin Check] Erro ao consultar platformAdmins/${user.uid}:`, err);
  }

  try {
    const userSnap = await adminDb.collection("users").doc(user.uid).get();
    if (userSnap.exists && userSnap.data()?.role === "platform_admin") return true;
  } catch (err) {
    console.warn(`[Platform Admin Check] Erro ao consultar users/${user.uid}:`, err);
  }

  const platformAdminEmail = env.app.platformAdminEmail;
  if (user.email && platformAdminEmail && user.email === platformAdminEmail) return true;
  return false;
}

async function canManageBilling(user: any, salonId: string, salonData: any): Promise<{ authorized: boolean; role?: string; reason?: string }> {
  const uid = user?.uid;
  if (!uid) return { authorized: false, reason: "ID de usuário ausente." };

  const adminDb = getAdminDb();
  const platformAdmin = await resolvePlatformAdmin(user, adminDb);
  if (platformAdmin) return { authorized: true, role: "platform_admin" };

  if (salonData?.ownerId === uid) return { authorized: true, role: "owner" };

  try {
    const userSnap = await adminDb.collection("users").doc(uid).get();
    if (userSnap.exists) {
      const uData = userSnap.data();
      const userSalonId = uData?.salonId;
      const userRole = uData?.role;
      if (userSalonId === salonId) {
        const allowedRoles = ["owner", "admin", "manager"];
        if (allowedRoles.includes(userRole)) return { authorized: true, role: userRole };
        return { authorized: false, role: userRole, reason: `Seu perfil (${userRole}) não possui permissão de faturamento.` };
      }
    }
  } catch (err) {
    console.error(`[Billing Auth] Erro ao consultar documento do usuário users/${uid}:`, err);
  }

  return { authorized: false, reason: "Você não tem permissão para gerenciar o faturamento deste salão." };
}

async function isPlatformAdminUser(user: any): Promise<boolean> {
  const adminDb = getAdminDb();
  return resolvePlatformAdmin(user, adminDb);
}

// Billing / Asaas endpoints
app.get("/api/billing/settings", adminLimiter, (req, res) => asaasSettingsHandler(req as any, res as any));
app.post("/api/billing/settings", adminLimiter, (req, res) => asaasSettingsHandler(req as any, res as any));
app.post("/api/billing/test-connection", adminLimiter, (req, res) => asaasTestConnectionHandler(req as any, res as any));
app.post("/api/billing/create-checkout", billingLimiter, (req, res) => asaasCreateCheckoutHandler(req as any, res as any));
app.get("/api/billing/customer-data", billingLimiter, (req, res) => asaasCustomerDataHandler(req as any, res as any));
app.post("/api/billing/customer-data", billingLimiter, (req, res) => asaasCustomerDataHandler(req as any, res as any));
app.post("/api/billing/webhook", (req, res) => asaasWebhookHandler(req as any, res as any));
app.post("/api/billing/change-plan", billingLimiter, (req, res) => asaasChangePlanHandler(req as any, res as any));
app.post("/api/billing/change-cycle", billingLimiter, (req, res) => asaasChangeCycleHandler(req as any, res as any));
app.post("/api/billing/update-payment-method", billingLimiter, (req, res) => asaasUpdatePaymentMethodHandler(req as any, res as any));
app.get("/api/billing/real-subscription", billingLimiter, (req, res) => asaasRealSubscriptionHandler(req as any, res as any));
app.get("/api/billing/subscription-status", billingLimiter, (req, res) => asaasSubscriptionStatusHandler(req as any, res as any));
app.get("/api/billing/setup-token", billingLimiter, (req, res) => validateSetupTokenHandler(req as any, res as any));
app.post("/api/billing/complete-setup", billingLimiter, (req, res) => completeCompanySetupHandler(req as any, res as any));
app.post("/api/billing/manual-confirm", adminLimiter, (req, res) => manualConfirmHandler(req as any, res as any));
app.use("/api/billing/nfse", nfseRoutes);
app.post("/api/billing/apply-coupon", billingLimiter, (req, res) => applyCouponHandler(req as any, res as any));

// Administração de dados fictícios da conta Lumiere Beauty
app.post("/api/admin/seed-demo-salon", adminLimiter, (req, res) => seedDemoSalonHandler(req as any, res as any));

app.get("/api/invites/resolve", publicLimiter, (req, res) => resolveInviteHandler(req as any, res as any));
app.post("/api/invites/accept", publicLimiter, (req, res) => acceptInviteHandler(req as any, res as any));

// Middleware para rotas de API não encontradas
app.use("/api/*", (req, res) => {
  res.status(404).json({ error: `Rota de API não encontrada: ${req.method} ${req.originalUrl}` });
});
