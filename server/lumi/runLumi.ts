import { env } from "../config/env.js";
import { callClaude, ClaudeApiError, isClaudeConfigured, type ClaudeMessage, type ClaudeResult } from "./claudeClient.js";
import { costUsd, creditsForCost, getLumiCreditConfig } from "./creditConfig.js";
import { reserveCredits, settleReservation } from "./creditWallet.js";

export type LumiFeature =
  | "daily_insights"
  | "campaign_copy"
  | "report_diagnosis"
  | "catalog_pdf"
  | "crm_assist";

export class LumiUnavailableError extends Error {
  status = 503;
  code = "LUMI_UNAVAILABLE";
}

export interface RunLumiInput {
  salonId: string;
  uid: string;
  feature: LumiFeature;
  system?: string;
  messages: ClaudeMessage[];
  maxTokens: number;
  temperature?: number;
  /** Tokens de entrada estimados (ex.: páginas de PDF). Se omitido, estima pelo texto. */
  estimatedInputTokens?: number;
}

export interface RunLumiResult extends ClaudeResult {
  creditsCharged: number;
  balanceAfter: number;
}

/** Estimativa conservadora: ~3 caracteres por token em português. */
function estimateInputTokens(input: RunLumiInput): number {
  if (input.estimatedInputTokens) return input.estimatedInputTokens;
  let chars = (input.system || "").length;
  for (const m of input.messages) {
    if (typeof m.content === "string") chars += m.content.length;
    else for (const b of m.content) if (b.type === "text") chars += b.text.length;
  }
  return Math.ceil(chars / 3) + 50;
}

/**
 * Executa uma chamada da Lumi cobrando da carteira do salão:
 * 1) reserva o máximo possível (entrada estimada + max_tokens de saída);
 * 2) chama o Claude;
 * 3) cobra o uso real e devolve o restante. Em erro, devolve tudo.
 */
export async function runLumi(input: RunLumiInput): Promise<RunLumiResult> {
  const config = await getLumiCreditConfig();
  if (!config.enabled) throw new LumiUnavailableError("A Lumi IA está desativada no momento.");
  if (!isClaudeConfigured()) throw new LumiUnavailableError("A Lumi IA ainda não foi configurada no servidor.");

  const model = env.anthropic.model;
  const maxCostUsd = costUsd(config, model, {
    inputTokens: estimateInputTokens(input),
    outputTokens: input.maxTokens,
  });
  const reserved = creditsForCost(config, maxCostUsd);
  await reserveCredits(input.salonId, reserved);

  let result: ClaudeResult;
  try {
    result = await callClaude({
      system: input.system,
      messages: input.messages,
      maxTokens: input.maxTokens,
      temperature: input.temperature,
      model,
    });
  } catch (err) {
    await settleReservation(input.salonId, reserved, 0, { feature: input.feature, uid: input.uid }).catch((e) =>
      console.error("[Lumi] falha ao devolver reserva", input.salonId, reserved, e)
    );
    if (err instanceof ClaudeApiError) throw err;
    throw new ClaudeApiError("A Lumi não conseguiu responder agora.", 500);
  }

  const realUsd = costUsd(config, result.model, result.usage);
  const charged = creditsForCost(config, realUsd);
  const balanceAfter = await settleReservation(input.salonId, reserved, charged, {
    feature: input.feature,
    uid: input.uid,
    model: result.model,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    costUsd: Number(realUsd.toFixed(6)),
  });

  return { ...result, creditsCharged: Math.min(charged, reserved), balanceAfter };
}

/** Converte erros da Lumi em resposta HTTP padronizada. */
export function lumiErrorResponse(err: unknown): { status: number; body: Record<string, unknown> } {
  const e = err as { status?: number; code?: string; message?: string; needed?: number; balance?: number };
  const status = typeof e?.status === "number" ? e.status : 500;
  const body: Record<string, unknown> = {
    error: e?.message || "Falha ao usar a Lumi IA.",
  };
  if (e?.code) body.code = e.code;
  if (typeof e?.needed === "number") body.creditsNeeded = e.needed;
  if (typeof e?.balance === "number") body.creditsBalance = e.balance;
  return { status, body };
}
