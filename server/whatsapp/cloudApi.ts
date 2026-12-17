import crypto from "crypto";

/**
 * WhatsApp Cloud API (Meta) — utilitários compartilhados.
 *
 * - Versão da Graph API configurável (WHATSAPP_GRAPH_API_VERSION). A v20.0 foi
 *   removida pela Meta em 24/09/2026; o padrão aqui é a v25.0.
 * - Tokens de acesso dos salões guardados criptografados (AES-256-GCM) com a chave
 *   WHATSAPP_TOKEN_ENCRYPTION_KEY. Tokens antigos em texto puro continuam lidos
 *   (compatibilidade) e são recriptografados no próximo salvamento.
 * - Assinatura do webhook validada com o App Secret da Meta (META_APP_SECRET)
 *   sobre o corpo BRUTO da requisição, como a Meta exige.
 */

const DEFAULT_GRAPH_VERSION = "v25.0";
const ENCRYPTED_PREFIX = "enc:v1:";

export function getGraphApiVersion(): string {
  const raw = String(process.env.WHATSAPP_GRAPH_API_VERSION || "").trim();
  return /^v\d{2,3}\.\d$/.test(raw) ? raw : DEFAULT_GRAPH_VERSION;
}

export function graphMessagesUrl(phoneNumberId: string): string {
  return `https://graph.facebook.com/${getGraphApiVersion()}/${encodeURIComponent(phoneNumberId)}/messages`;
}

// ---------------------------------------------------------------------------
// Criptografia do token
// ---------------------------------------------------------------------------

function getEncryptionKey(): Buffer | null {
  const raw = String(process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY || "").trim();
  if (!raw) return null;
  // Aceita qualquer segredo longo; deriva 32 bytes estáveis com SHA-256.
  if (raw.length < 32) return null;
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function isTokenEncryptionConfigured(): boolean {
  return getEncryptionKey() !== null;
}

export function isEncryptedSecret(value: unknown): boolean {
  return typeof value === "string" && value.startsWith(ENCRYPTED_PREFIX);
}

export function encryptSecret(plain: string): string {
  const key = getEncryptionKey();
  if (!key) {
    throw new Error("WHATSAPP_TOKEN_ENCRYPTION_KEY ausente ou curta (mínimo 32 caracteres).");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${Buffer.concat([iv, tag, enc]).toString("base64")}`;
}

/** Retorna o segredo em texto puro, ou "" se não for possível decifrar. */
export function decryptSecret(stored: unknown): string {
  if (typeof stored !== "string" || !stored) return "";
  if (!stored.startsWith(ENCRYPTED_PREFIX)) return stored; // legado: texto puro
  const key = getEncryptionKey();
  if (!key) return "";
  try {
    const buf = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), "base64");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Assinatura do webhook (X-Hub-Signature-256)
// ---------------------------------------------------------------------------

export function getMetaAppSecret(): string {
  return String(process.env.META_APP_SECRET || "").trim();
}

export function verifyMetaSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!rawBody || !appSecret) return false;
  const header = String(signatureHeader || "").trim();
  if (!header.startsWith("sha256=")) return false;
  const expected = `sha256=${crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
  const a = Buffer.from(header, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

export interface CloudSendResult {
  ok: boolean;
  waMessageId?: string;
  errorCode?: number;
  error?: string;
}

const FRIENDLY_ERRORS: Record<number, string> = {
  131047:
    "Fora da janela de 24 horas: a cliente não mandou mensagem recentemente. Use um modelo aprovado pela Meta.",
  131026: "O número não pode receber mensagens (sem WhatsApp ou app desatualizado).",
  131049: "A Meta segurou a entrega para não saturar a cliente. Tente de novo depois de 24 horas.",
  131056: "Muitas mensagens para o mesmo número em pouco tempo. Aguarde e tente de novo.",
  132000: "Os dados enviados não batem com as variáveis do modelo aprovado.",
  132001: "Modelo não encontrado ou ainda não aprovado nesse idioma.",
  132015: "O modelo foi pausado pela Meta por baixa qualidade.",
  132016: "O modelo foi desativado pela Meta.",
  190: "Token de acesso inválido ou expirado. Gere um token permanente novo.",
  131031: "A conta do WhatsApp Business está bloqueada ou restrita.",
  131042: "Problema de pagamento na conta do WhatsApp Business (cadastre uma forma de pagamento na Meta).",
  368: "A conta foi temporariamente restrita pela Meta por violação de política.",
};

export function friendlyWhatsAppError(code?: number, fallback?: string): string {
  if (code && FRIENDLY_ERRORS[code]) return FRIENDLY_ERRORS[code];
  return fallback || "A API do WhatsApp retornou uma falha.";
}

export async function sendCloudMessage(
  phoneNumberId: string,
  accessToken: string,
  payload: Record<string, unknown>
): Promise<CloudSendResult> {
  try {
    const response = await fetch(graphMessagesUrl(phoneNumberId), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
    });
    const json = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; code?: number };
    };
    if (response.ok && json.messages?.[0]?.id) {
      return { ok: true, waMessageId: json.messages[0].id };
    }
    const code = typeof json.error?.code === "number" ? json.error.code : undefined;
    return {
      ok: false,
      errorCode: code,
      error: friendlyWhatsAppError(code, json.error?.message || `HTTP ${response.status}`),
    };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Erro de rede com a Cloud API." };
  }
}

// ---------------------------------------------------------------------------
// Mídia (fotos, áudios, documentos)
// ---------------------------------------------------------------------------

/** Tipos de mídia que a Meta aceita no envio (limites da Cloud API). */
export const WHATSAPP_SEND_MEDIA: Record<string, { type: "image" | "document" | "audio"; maxBytes: number }> = {
  "image/jpeg": { type: "image", maxBytes: 5 * 1024 * 1024 },
  "image/png": { type: "image", maxBytes: 5 * 1024 * 1024 },
  "application/pdf": { type: "document", maxBytes: 100 * 1024 * 1024 },
  "audio/mpeg": { type: "audio", maxBytes: 16 * 1024 * 1024 },
  "audio/mp4": { type: "audio", maxBytes: 16 * 1024 * 1024 },
  "audio/aac": { type: "audio", maxBytes: 16 * 1024 * 1024 },
  "audio/ogg": { type: "audio", maxBytes: 16 * 1024 * 1024 },
};

/**
 * Baixa uma mídia recebida. A Meta guarda a mídia por cerca de 30 dias; a URL devolvida
 * pelo id vale poucos minutos, por isso é pedida de novo a cada download.
 */
export async function downloadCloudMedia(
  mediaId: string,
  accessToken: string
): Promise<{ ok: true; bytes: Buffer; mimeType: string } | { ok: false; status: number; error: string }> {
  try {
    const infoRes = await fetch(
      `https://graph.facebook.com/${getGraphApiVersion()}/${encodeURIComponent(mediaId)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const info = (await infoRes.json().catch(() => ({}))) as { url?: string; mime_type?: string; error?: { message?: string } };
    if (!infoRes.ok || !info.url) {
      return { ok: false, status: infoRes.status === 404 ? 410 : 502, error: "Mídia indisponível. A Meta guarda arquivos por cerca de 30 dias." };
    }
    const fileRes = await fetch(info.url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!fileRes.ok) return { ok: false, status: 502, error: "Não foi possível baixar a mídia da Meta." };
    const bytes = Buffer.from(await fileRes.arrayBuffer());
    return { ok: true, bytes, mimeType: info.mime_type || fileRes.headers.get("content-type") || "application/octet-stream" };
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : "Erro de rede com a Meta." };
  }
}

/** Sobe um arquivo para a Meta e devolve o id da mídia, usado no envio. */
export async function uploadCloudMedia(
  phoneNumberId: string,
  accessToken: string,
  bytes: Buffer,
  mimeType: string,
  fileName: string
): Promise<{ ok: true; mediaId: string } | { ok: false; error: string }> {
  try {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", mimeType);
    form.append("file", new Blob([new Uint8Array(bytes)], { type: mimeType }), fileName);
    const res = await fetch(
      `https://graph.facebook.com/${getGraphApiVersion()}/${encodeURIComponent(phoneNumberId)}/media`,
      { method: "POST", headers: { Authorization: `Bearer ${accessToken}` }, body: form }
    );
    const json = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string; code?: number } };
    if (res.ok && json.id) return { ok: true, mediaId: json.id };
    return { ok: false, error: friendlyWhatsAppError(json.error?.code, json.error?.message || `HTTP ${res.status}`) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Erro de rede com a Meta." };
  }
}

export function sendCloudText(phoneNumberId: string, accessToken: string, to: string, body: string) {
  return sendCloudMessage(phoneNumberId, accessToken, {
    to,
    type: "text",
    text: { body: body.slice(0, 4096) },
  });
}

export interface TemplateSendParams {
  to: string;
  templateName: string;
  languageCode: string;
  bodyParams: string[];
  /** Payloads dos botões de resposta rápida, na ordem em que aparecem no modelo. */
  quickReplyPayloads?: string[];
}

export function buildTemplatePayload(p: TemplateSendParams): Record<string, unknown> {
  const components: Array<Record<string, unknown>> = [];
  if (p.bodyParams.length > 0) {
    components.push({
      type: "body",
      parameters: p.bodyParams.map((text) => ({ type: "text", text: text.slice(0, 1000) || "-" })),
    });
  }
  (p.quickReplyPayloads || []).forEach((payload, index) => {
    components.push({
      type: "button",
      sub_type: "quick_reply",
      index: String(index),
      parameters: [{ type: "payload", payload }],
    });
  });
  return {
    to: p.to,
    type: "template",
    template: {
      name: p.templateName,
      language: { code: p.languageCode },
      ...(components.length > 0 ? { components } : {}),
    },
  };
}

export function sendCloudTemplate(phoneNumberId: string, accessToken: string, p: TemplateSendParams) {
  return sendCloudMessage(phoneNumberId, accessToken, buildTemplatePayload(p));
}

// ---------------------------------------------------------------------------
// Status de entrega (webhook "statuses")
// ---------------------------------------------------------------------------

export interface MetaStatusEvent {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  pricing?: { billable?: boolean; category?: string; pricing_model?: string; type?: string };
  errors?: Array<{ code?: number; title?: string; message?: string }>;
}

export interface NormalizedStatus {
  waMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestampMs: number;
  billable?: boolean;
  pricingCategory?: string;
  errorCode?: number;
  errorMessage?: string;
}

export function normalizeStatusEvent(s: MetaStatusEvent): NormalizedStatus | null {
  const id = String(s.id || "");
  const status = String(s.status || "");
  if (!id || !["sent", "delivered", "read", "failed"].includes(status)) return null;
  const ts = Number(s.timestamp);
  const err = Array.isArray(s.errors) ? s.errors[0] : undefined;
  return {
    waMessageId: id,
    status: status as NormalizedStatus["status"],
    timestampMs: Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now(),
    ...(typeof s.pricing?.billable === "boolean" ? { billable: s.pricing.billable } : {}),
    ...(s.pricing?.category ? { pricingCategory: String(s.pricing.category) } : {}),
    ...(typeof err?.code === "number" ? { errorCode: err.code } : {}),
    ...(err ? { errorMessage: friendlyWhatsAppError(err.code, err.message || err.title) } : {}),
  };
}

const STATUS_RANK: Record<NormalizedStatus["status"], number> = {
  sent: 1,
  delivered: 2,
  read: 3,
  failed: 4,
};

/** Status só avança (sent → delivered → read); "failed" sempre vence. */
export function shouldAdvanceStatus(current: unknown, next: NormalizedStatus["status"]): boolean {
  if (next === "failed") return true;
  const cur = typeof current === "string" && current in STATUS_RANK ? STATUS_RANK[current as NormalizedStatus["status"]] : 0;
  if (cur === STATUS_RANK.failed) return false;
  return STATUS_RANK[next] > cur;
}

// ---------------------------------------------------------------------------
// Inscrição do app na conta do WhatsApp (WABA)
// ---------------------------------------------------------------------------

/**
 * A Meta só envia webhooks (mensagens recebidas, status) de uma WABA para apps inscritos nela.
 * POST /{waba-id}/subscribed_apps inscreve o app dono do token. É idempotente.
 */
export async function subscribeAppToWaba(
  wabaId: string,
  accessToken: string
): Promise<{ ok: boolean; error?: string }> {
  if (!/^\d{5,30}$/.test(wabaId)) return { ok: false, error: "WABA ID inválido." };
  try {
    const response = await fetch(
      `https://graph.facebook.com/${getGraphApiVersion()}/${encodeURIComponent(wabaId)}/subscribed_apps`,
      { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const json = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      error?: { message?: string; code?: number };
    };
    if (response.ok && json.success !== false) return { ok: true };
    const code = typeof json.error?.code === "number" ? json.error.code : undefined;
    return { ok: false, error: friendlyWhatsAppError(code, json.error?.message || `HTTP ${response.status}`) };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Erro de rede com a Graph API." };
  }
}
