import { Router, Request, Response } from "express";
import { z } from "zod";
import type { Firestore } from "firebase-admin/firestore";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { env } from "../config/env.js";
import { getAdminDb, isFirebaseAdminCredentialError } from "../shared/firebaseAdmin.js";
import { resolvePlatformAdmin, verifyIdToken } from "../shared/auth.js";
import { adminLimiter, connectorLimiter } from "../middleware/rateLimiter.js";
import {
  DEMO_SALON_ID,
  IntegrationKeyDoc,
  MAX_ACTIVE_CONNECTOR_KEYS,
  extractConnectorKey,
  generateConnectorKey,
  hashesMatch,
  isKeyActive,
  isValidKeyHash,
  isValidSalonId,
  parseConnectorKey,
} from "../mcp/connectorKeys.js";
import { registerCrmTools } from "../mcp/crmTools.js";

const router = Router();

const KEY_MANAGER_ROLES = new Set(["owner", "admin"]);
const LAST_USED_WRITE_INTERVAL_MS = 60 * 60 * 1000;

function keysPath(salonId: string): string {
  return `salons/${salonId}/integrationKeys`;
}

function sendError(res: Response, error: unknown, fallback: string) {
  if (isFirebaseAdminCredentialError(error)) {
    return res.status(500).json({ ok: false, error: "Servidor sem credencial do Firebase configurada." });
  }
  const typed = error as { status?: number; message?: string };
  if (typed && typeof typed.status === "number") {
    return res.status(typed.status).json({ ok: false, error: typed.message || fallback });
  }
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Autenticação requerida")) {
    return res.status(401).json({ ok: false, error: message });
  }
  console.error("[Claude Connector]", fallback, error);
  return res.status(500).json({ ok: false, error: fallback });
}

/** Só o dono do salão, um admin do salão ou admin da plataforma gerenciam chaves. */
async function authorizeKeyManager(req: Request, salonId: string) {
  if (!isValidSalonId(salonId)) throw { status: 400, message: "salonId inválido." };
  if (salonId === DEMO_SALON_ID) {
    throw { status: 403, message: "A conta demonstração não pode criar chaves do conector." };
  }
  const decoded = await verifyIdToken(req);
  const adminDb = getAdminDb();
  const salonSnap = await adminDb.doc(`salons/${salonId}`).get();
  if (!salonSnap.exists) throw { status: 404, message: "Salão não encontrado." };

  if (salonSnap.data()?.ownerId === decoded.uid) return { adminDb, uid: decoded.uid as string };
  if (await resolvePlatformAdmin(decoded, adminDb)) return { adminDb, uid: decoded.uid as string };

  const userSnap = await adminDb.doc(`users/${decoded.uid}`).get();
  const uData = userSnap.data();
  if (uData?.salonId === salonId && KEY_MANAGER_ROLES.has(String(uData?.role || "").toLowerCase())) {
    return { adminDb, uid: decoded.uid as string };
  }
  throw { status: 403, message: "Só o dono ou um admin do salão pode gerenciar o conector do Claude." };
}

function connectorUrlFor(rawKey: string): string {
  const base = String(env.app.url || "").replace(/\/+$/, "");
  return `${base}/api/mcp/${rawKey}`;
}

const createKeySchema = z.object({
  salonId: z.string().min(1).max(128),
  label: z.string().trim().min(1).max(60).default("Claude"),
});

const revokeKeySchema = z.object({
  salonId: z.string().min(1).max(128),
  keyId: z.string().refine(isValidKeyHash, "keyId inválido."),
});

// =====================================================
// Gerenciar chaves (tela de configurações do CRM)
// =====================================================

router.get("/integrations/claude-keys", adminLimiter, async (req: Request, res: Response) => {
  try {
    const salonId = String(req.query.salonId || "");
    const { adminDb } = await authorizeKeyManager(req, salonId);
    const snap = await adminDb.collection(keysPath(salonId)).orderBy("createdAt", "desc").limit(20).get();
    const keys = snap.docs.map((d) => {
      const data = d.data() as Partial<IntegrationKeyDoc>;
      return {
        id: d.id,
        label: data.label || "Claude",
        suffix: data.suffix || "",
        createdAt: data.createdAt || null,
        lastUsedAt: data.lastUsedAt || null,
        revokedAt: data.revokedAt || null,
      };
    });
    return res.json({ ok: true, keys });
  } catch (error) {
    return sendError(res, error, "Não foi possível listar as chaves do conector.");
  }
});

router.post("/integrations/claude-keys", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = createKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || "Dados inválidos." });
    }
    const { salonId, label } = parsed.data;
    const { adminDb, uid } = await authorizeKeyManager(req, salonId);

    const existing = await adminDb.collection(keysPath(salonId)).limit(50).get();
    const activeCount = existing.docs.filter((d) => isKeyActive(d.data() as Partial<IntegrationKeyDoc>)).length;
    if (activeCount >= MAX_ACTIVE_CONNECTOR_KEYS) {
      return res.status(409).json({
        ok: false,
        error: `Limite de ${MAX_ACTIVE_CONNECTOR_KEYS} chaves ativas. Revogue uma antes de criar outra.`,
      });
    }

    const { rawKey, hash, suffix } = generateConnectorKey(salonId);
    const doc: IntegrationKeyDoc = {
      label,
      suffix,
      scopes: ["crm"],
      createdAt: new Date().toISOString(),
      createdByUid: uid,
      lastUsedAt: null,
      revokedAt: null,
    };
    await adminDb.doc(`${keysPath(salonId)}/${hash}`).set(doc);

    // A chave em texto puro só aparece nesta resposta. Nunca é gravada nem registrada em log.
    return res.status(201).json({
      ok: true,
      key: { id: hash, label, suffix, createdAt: doc.createdAt },
      secret: rawKey,
      connectorUrl: connectorUrlFor(rawKey),
    });
  } catch (error) {
    return sendError(res, error, "Não foi possível criar a chave do conector.");
  }
});

router.post("/integrations/claude-keys/revoke", adminLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = revokeKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || "Dados inválidos." });
    }
    const { salonId, keyId } = parsed.data;
    const { adminDb } = await authorizeKeyManager(req, salonId);
    const ref = adminDb.doc(`${keysPath(salonId)}/${keyId}`);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ ok: false, error: "Chave não encontrada." });
    await ref.update({ revokedAt: new Date().toISOString() });
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error, "Não foi possível revogar a chave do conector.");
  }
});

// =====================================================
// Endpoint MCP (usado pelo Claude)
// =====================================================

async function resolveSalonFromKey(adminDb: Firestore, rawKey: string | null): Promise<string | null> {
  const parsed = parseConnectorKey(rawKey);
  if (!parsed || parsed.salonId === DEMO_SALON_ID) return null;
  const ref = adminDb.doc(`${keysPath(parsed.salonId)}/${parsed.hash}`);
  const snap = await ref.get();
  if (!snap.exists || !hashesMatch(snap.id, parsed.hash)) return null;
  const data = snap.data() as Partial<IntegrationKeyDoc>;
  if (!isKeyActive(data)) return null;

  const lastUsed = data.lastUsedAt ? Date.parse(data.lastUsedAt) : 0;
  if (!lastUsed || Date.now() - lastUsed > LAST_USED_WRITE_INTERVAL_MS) {
    ref.update({ lastUsedAt: new Date().toISOString() }).catch((err: unknown) => {
      console.warn("[Claude Connector] Não foi possível marcar o último uso da chave.", err);
    });
  }
  return parsed.salonId;
}

function jsonRpcError(res: Response, status: number, message: string) {
  return res.status(status).json({ jsonrpc: "2.0", error: { code: -32001, message }, id: null });
}

async function handleMcp(req: Request, res: Response) {
  let adminDb: Firestore;
  let salonId: string | null;
  try {
    adminDb = getAdminDb();
    salonId = await resolveSalonFromKey(adminDb, extractConnectorKey(req.headers.authorization, req.params.key));
  } catch (error) {
    console.error("[Claude Connector] Falha ao validar a chave.", isFirebaseAdminCredentialError(error) ? "credencial" : error);
    return jsonRpcError(res, 500, "Erro interno ao validar a chave do conector.");
  }
  if (!salonId) return jsonRpcError(res, 401, "Chave do conector inválida ou revogada.");

  const server = new McpServer({ name: "lumiereos-crm", version: "1.0.0" });
  registerCrmTools(server, adminDb, salonId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("[Claude Connector] Falha ao processar requisição MCP.", error);
    if (!res.headersSent) jsonRpcError(res, 500, "Erro interno no conector.");
  }
}

function methodNotAllowed(_req: Request, res: Response) {
  res.setHeader("Allow", "POST");
  return jsonRpcError(res, 405, "Método não permitido. Use POST.");
}

router.post("/mcp", connectorLimiter, handleMcp);
router.post("/mcp/:key", connectorLimiter, handleMcp);
router.get(["/mcp", "/mcp/:key"], connectorLimiter, methodNotAllowed);
router.delete(["/mcp", "/mcp/:key"], connectorLimiter, methodNotAllowed);

export { router as mcpRoutes };
