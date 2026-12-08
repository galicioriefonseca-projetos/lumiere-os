import { env } from "../config/env.js";
import { callClaude, ClaudeApiError, isClaudeConfigured, type ClaudeMessage, type ClaudeResult } from "./claudeClient.js";
import {
  ACTION_LIMITS,
  cheapestCreditBrl,
  costUsd,
  getLumiCreditConfig,
  worstCaseCostBrl,
  type LumiFeature,
} from "./creditConfig.js";
import { commitReservation, releaseReservation, reserveCredits } from "./creditWallet.js";
import { commitUserCredits, releaseUserCredits, reserveUserCredits, type UserReservation } from "./userWallet.js";

export type { LumiFeature } from "./creditConfig.js";

export class LumiUnavailableError extends Error {
  status = 503;
  code = "LUMI_UNAVAILABLE";
}

export class LumiInputTooLargeError extends Error {
  status = 413;
  code = "LUMI_INPUT_TOO_LARGE";
}

export interface RunLumiInput {
  /** Carteira do salão que paga. Ignorado quando `personal` é true. */
  salonId: string;
  uid: string;
  /** true = cobra da carteira pessoal do usuário (bonificação do salão atual primeiro, depois compra própria). */
  personal?: boolean;
  feature: LumiFeature;
  system?: string;
  messages: ClaudeMessage[];
  temperature?: number;
  /** Tokens de entrada estimados (ex.: PDF). Se omitido, estima pelo texto. */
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

/** Preço da ação para o modelo atual, ou erro se a configuração não cobrir o custo. */
export async function priceForAction(feature: LumiFeature) {
  const config = await getLumiCreditConfig();
  const model = env.anthropic.model;
  const credits = config.actionPrices[feature];
  const covered = credits * cheapestCreditBrl(config) >= worstCaseCostBrl(config, model, feature) * config.minMargin;
  return { config, model, credits, covered };
}

/**
 * Executa uma ação da Lumi cobrando PREÇO FIXO da carteira do salão:
 * 1) recusa entrada maior que o teto da ação;
 * 2) reserva o preço; 3) chama o Claude (saída limitada ao teto);
 * 4) sucesso = confirma (extrato + consumo do mês); falha = devolve.
 */
export async function runLumi(input: RunLumiInput): Promise<RunLumiResult> {
  const { config, model, credits, covered } = await priceForAction(input.feature);
  if (!config.enabled) throw new LumiUnavailableError("A Lumi IA está desativada no momento.");
  if (!isClaudeConfigured()) throw new LumiUnavailableError("A Lumi IA ainda não foi configurada no servidor.");
  if (!covered) {
    console.error("[Lumi] Preço da ação abaixo do custo para o modelo atual", input.feature, model);
    throw new LumiUnavailableError("Esta função da Lumi está em manutenção. Tente mais tarde.");
  }

  const limits = ACTION_LIMITS[input.feature];
  if (estimateInputTokens(input) > limits.maxInputTokens) {
    throw new LumiInputTooLargeError("O conteúdo enviado é grande demais para esta função da Lumi.");
  }

  let userReservation: UserReservation | null = null;
  if (input.personal) userReservation = await reserveUserCredits(input.uid, credits);
  else await reserveCredits(input.salonId, credits);

  let result: ClaudeResult;
  try {
    result = await callClaude({
      system: input.system,
      messages: input.messages,
      maxTokens: limits.maxOutputTokens,
      temperature: input.temperature,
      model,
    });
  } catch (err) {
    const release = userReservation
      ? releaseUserCredits(userReservation)
      : releaseReservation(input.salonId, credits);
    await release.catch((e) => console.error("[Lumi] falha ao devolver reserva", input.salonId, input.uid, credits, e));
    if (err instanceof ClaudeApiError) throw err;
    throw new ClaudeApiError("A Lumi não conseguiu responder agora.", 500);
  }

  const realUsd = costUsd(config, result.model, result.usage);
  const usageEntry = {
    feature: input.feature,
    model: result.model,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    costUsd: Number(realUsd.toFixed(6)),
  };
  const balanceAfter = userReservation
    ? await commitUserCredits(userReservation, usageEntry)
    : await commitReservation(input.salonId, credits, { ...usageEntry, uid: input.uid });

  return { ...result, creditsCharged: credits, balanceAfter };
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
