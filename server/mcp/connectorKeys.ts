import crypto from "crypto";

/**
 * Chaves do conector do Claude (MCP).
 *
 * Formato entregue ao dono do salão (uma única vez): `lmk.<salonId>.<segredo>`.
 * O servidor guarda apenas o SHA-256 da chave inteira, como id do documento em
 * `salons/{salonId}/integrationKeys/{hash}`. A coleção é só do servidor: as regras do
 * Firestore já negam acesso de cliente a subcoleções não listadas.
 */

export const CONNECTOR_KEY_PREFIX = "lmk";
export const CONNECTOR_KEY_SCOPES = ["crm"] as const;
export type ConnectorKeyScope = (typeof CONNECTOR_KEY_SCOPES)[number];
export const MAX_ACTIVE_CONNECTOR_KEYS = 5;
export const DEMO_SALON_ID = "tutorial_lumiere_studio";

const SALON_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SECRET_REGEX = /^[A-Za-z0-9_-]{43}$/;
const HASH_REGEX = /^[a-f0-9]{64}$/;

export interface ParsedConnectorKey {
  salonId: string;
  hash: string;
}

export interface IntegrationKeyDoc {
  label: string;
  suffix: string;
  scopes: ConnectorKeyScope[];
  createdAt: string;
  createdByUid: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
}

export function hashConnectorKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");
}

export function isValidSalonId(salonId: string): boolean {
  return SALON_ID_REGEX.test(salonId);
}

export function isValidKeyHash(hash: string): boolean {
  return HASH_REGEX.test(hash);
}

/** Gera uma chave nova para o salão. Devolve o texto puro (mostrar uma vez) e o hash a guardar. */
export function generateConnectorKey(salonId: string): { rawKey: string; hash: string; suffix: string } {
  if (!isValidSalonId(salonId)) {
    throw new Error("salonId inválido para gerar chave do conector.");
  }
  const secret = crypto.randomBytes(32).toString("base64url");
  const rawKey = `${CONNECTOR_KEY_PREFIX}.${salonId}.${secret}`;
  return { rawKey, hash: hashConnectorKey(rawKey), suffix: secret.slice(-4) };
}

/** Lê a chave sem consultar o banco. Devolve null se o formato não confere. */
export function parseConnectorKey(rawKey: unknown): ParsedConnectorKey | null {
  if (typeof rawKey !== "string") return null;
  const trimmed = rawKey.trim();
  if (trimmed.length > 200) return null;
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;
  const [prefix, salonId, secret] = parts;
  if (prefix !== CONNECTOR_KEY_PREFIX) return null;
  if (!isValidSalonId(salonId) || !SECRET_REGEX.test(secret)) return null;
  return { salonId, hash: hashConnectorKey(trimmed) };
}

/** Comparação em tempo constante entre dois hashes hex de mesmo tamanho. */
export function hashesMatch(a: string, b: string): boolean {
  if (!isValidKeyHash(a) || !isValidKeyHash(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** Extrai a chave do cabeçalho `Authorization: Bearer ...` ou do parâmetro de rota. */
export function extractConnectorKey(authHeader: unknown, pathKey: unknown): string | null {
  if (typeof pathKey === "string" && pathKey.trim()) return pathKey.trim();
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }
  return null;
}

export function isKeyActive(doc: Partial<IntegrationKeyDoc> | undefined): boolean {
  return Boolean(doc) && !doc?.revokedAt && Array.isArray(doc?.scopes) && doc!.scopes!.includes("crm");
}
