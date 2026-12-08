import { z } from "zod";
import { getAdminDb } from "../shared/firebaseAdmin.js";

/**
 * Configuração comercial dos créditos da Lumi IA.
 * Fica em settings/lumiAi (editável pelo painel Master). Os valores padrão abaixo
 * são SUGESTÕES de partida, não preços decididos.
 *
 * Princípio: a plataforma não banca o uso. Cada chamada debita da carteira do
 * salão um valor >= custo real (tokens x preço do modelo x câmbio x markup).
 */

export const modelPriceSchema = z.object({
  /** USD por milhão de tokens de entrada */
  inputPerMTok: z.number().nonnegative(),
  /** USD por milhão de tokens de saída */
  outputPerMTok: z.number().nonnegative(),
});

export const creditPackSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  credits: z.number().int().positive().max(1_000_000),
  priceBrl: z.number().positive().max(100_000),
  active: z.boolean().default(true),
});

export const lumiCreditConfigSchema = z.object({
  enabled: z.boolean(),
  /** Câmbio conservador (para cima) usado para converter o custo em USD para BRL. */
  usdToBrl: z.number().positive().max(50),
  /** Multiplicador sobre o custo real; >= 1 garante que nenhuma chamada sai no prejuízo. */
  markup: z.number().min(1).max(100),
  /** Valor de referência de 1 crédito em BRL (base do cálculo de consumo). */
  creditValueBrl: z.number().positive().max(100),
  /** Créditos mínimos debitados por chamada. */
  minCreditsPerCall: z.number().int().min(1).max(1000),
  /** Preços por modelo (USD por milhão de tokens), conferidos na página oficial da Anthropic. */
  modelPrices: z.record(z.string(), modelPriceSchema),
  packs: z.array(creditPackSchema).max(10),
});

export type LumiCreditConfig = z.infer<typeof lumiCreditConfigSchema>;
export type CreditPack = z.infer<typeof creditPackSchema>;

export const DEFAULT_LUMI_CREDIT_CONFIG: LumiCreditConfig = {
  enabled: true,
  usdToBrl: 6.5,
  markup: 4,
  creditValueBrl: 0.05,
  minCreditsPerCall: 1,
  modelPrices: {
    // Fonte: platform.claude.com/docs/en/about-claude/pricing (consultado em 08/12/2026)
    "claude-haiku-5-5": { inputPerMTok: 0.1, outputPerMTok: 0.5 },
    "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10 },
  },
  packs: [
    { id: "p100", credits: 100, priceBrl: 19.9, active: true },
    { id: "p300", credits: 300, priceBrl: 49.9, active: true },
    { id: "p1000", credits: 1000, priceBrl: 129.9, active: true },
  ],
};

const CONFIG_DOC = "settings/lumiAi";
let cached: { value: LumiCreditConfig; at: number } | null = null;
const CACHE_MS = 60_000;

export async function getLumiCreditConfig(): Promise<LumiCreditConfig> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  let value = DEFAULT_LUMI_CREDIT_CONFIG;
  try {
    const snap = await getAdminDb().doc(CONFIG_DOC).get();
    if (snap.exists) {
      const parsed = lumiCreditConfigSchema.safeParse({ ...DEFAULT_LUMI_CREDIT_CONFIG, ...stripMeta(snap.data() || {}) });
      if (parsed.success) value = parsed.data;
      else console.warn("[Lumi] settings/lumiAi inválido; usando padrão.", parsed.error.issues[0]);
    }
  } catch (err) {
    console.warn("[Lumi] Falha ao ler settings/lumiAi; usando padrão.", err);
  }
  cached = { value, at: Date.now() };
  return value;
}

export async function saveLumiCreditConfig(input: unknown, updatedBy: string): Promise<LumiCreditConfig> {
  const parsed = lumiCreditConfigSchema.parse(input);
  await getAdminDb()
    .doc(CONFIG_DOC)
    .set({ ...parsed, updatedAt: Date.now(), updatedBy }, { merge: false });
  cached = { value: parsed, at: Date.now() };
  return parsed;
}

/** Preço do modelo; se desconhecido, usa o mais caro configurado (nunca subestima custo). */
export function priceForModel(config: LumiCreditConfig, model: string) {
  const exact = config.modelPrices[model];
  if (exact) return exact;
  const all = Object.values(config.modelPrices);
  if (all.length === 0) return { inputPerMTok: 10, outputPerMTok: 50 };
  return all.reduce((max, p) => (p.outputPerMTok > max.outputPerMTok ? p : max), all[0]);
}

export function costUsd(
  config: LumiCreditConfig,
  model: string,
  usage: { inputTokens: number; outputTokens: number; cacheCreationInputTokens?: number; cacheReadInputTokens?: number }
): number {
  const price = priceForModel(config, model);
  // Cache (se usado) é cobrado como entrada cheia: conservador.
  const inputTokens = usage.inputTokens + (usage.cacheCreationInputTokens || 0) * 1.25 + (usage.cacheReadInputTokens || 0);
  return (inputTokens * price.inputPerMTok + usage.outputTokens * price.outputPerMTok) / 1_000_000;
}

export function creditsForCost(config: LumiCreditConfig, usd: number): number {
  const brlWithMarkup = usd * config.usdToBrl * config.markup;
  return Math.max(config.minCreditsPerCall, Math.ceil(brlWithMarkup / config.creditValueBrl));
}

function stripMeta(data: Record<string, unknown>) {
  const { updatedAt: _u, updatedBy: _b, ...rest } = data;
  return rest;
}
