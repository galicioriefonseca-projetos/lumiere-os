import { env } from "../config/env.js";

/**
 * Cliente mínimo da API de Mensagens da Anthropic (Claude), via fetch.
 * Retorna o texto e o uso real de tokens, que é a base do débito de créditos.
 */

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

export type ClaudeContentBlock =
  | { type: "text"; text: string }
  | {
      type: "document";
      source: { type: "base64"; media_type: "application/pdf"; data: string };
    };

export interface ClaudeMessage {
  role: "user" | "assistant";
  content: string | ClaudeContentBlock[];
}

export interface ClaudeRequest {
  system?: string;
  messages: ClaudeMessage[];
  maxTokens: number;
  temperature?: number;
  model?: string;
}

export interface ClaudeUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
}

export interface ClaudeResult {
  text: string;
  model: string;
  usage: ClaudeUsage;
  stopReason: string | null;
}

export class ClaudeApiError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.retryable = status === 503 || status === 504;
  }
}

export function isClaudeConfigured(): boolean {
  const key = env.anthropic.apiKey;
  return Boolean(key && key.trim().length > 20);
}

interface AnthropicResponseBody {
  model?: string;
  stop_reason?: string | null;
  content?: Array<{ type: string; text?: string }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
  error?: { type?: string; message?: string };
}

export async function callClaude(req: ClaudeRequest): Promise<ClaudeResult> {
  if (!isClaudeConfigured()) {
    throw new ClaudeApiError("ANTHROPIC_API_KEY não configurada no servidor.", 503);
  }

  const model = req.model || env.anthropic.model;
  const controller = new AbortController();
  // Margem abaixo do limite de 30 s da função na Vercel.
  const timeout = setTimeout(() => controller.abort(), 25_000);

  let response: Response;
  try {
    response = await fetch(ANTHROPIC_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": String(env.anthropic.apiKey),
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify({
        model,
        max_tokens: req.maxTokens,
        ...(req.system ? { system: req.system } : {}),
        ...(typeof req.temperature === "number" ? { temperature: req.temperature } : {}),
        messages: req.messages,
      }),
    });
  } catch (err) {
    const aborted = (err as { name?: string })?.name === "AbortError";
    throw new ClaudeApiError(
      aborted ? "A Lumi demorou demais para responder. Tente novamente." : "Falha de conexão com a Lumi IA.",
      504
    );
  } finally {
    clearTimeout(timeout);
  }

  const body = (await response.json().catch(() => ({}))) as AnthropicResponseBody;
  if (!response.ok) {
    console.error("[Lumi/Claude] erro da API", response.status, body?.error?.type, body?.error?.message);
    const friendly =
      response.status === 429 || response.status === 529
        ? "A Lumi está com alta demanda agora. Tente novamente em instantes."
        : "A Lumi não conseguiu responder agora. Tente novamente.";
    // Nunca repassa 401/403 da Anthropic (o app interpretaria como sessão expirada).
    const busy = response.status === 429 || response.status === 529;
    throw new ClaudeApiError(friendly, busy ? 503 : 502);
  }

  const text = (body.content || [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("")
    .trim();

  return {
    text,
    model: body.model || model,
    stopReason: body.stop_reason ?? null,
    usage: {
      inputTokens: Number(body.usage?.input_tokens || 0),
      outputTokens: Number(body.usage?.output_tokens || 0),
      cacheCreationInputTokens: Number(body.usage?.cache_creation_input_tokens || 0),
      cacheReadInputTokens: Number(body.usage?.cache_read_input_tokens || 0),
    },
  };
}

/** Extrai o primeiro objeto JSON de uma resposta (tolera ```json ... ```). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("Resposta da Lumi sem JSON.");
  return JSON.parse(candidate.slice(start, end + 1));
}
