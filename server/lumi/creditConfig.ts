import { z } from "zod";
import { getAdminDb } from "../shared/firebaseAdmin.js";

/**
 * Regras comerciais dos créditos da Lumi IA (settings/lumiAi, editável no Master).
 *
 * Modelo: PREÇO FIXO POR AÇÃO. O dono do salão sabe antes quanto cada ação custa.
 * Cada ação tem um teto de entrada e de saída (ACTION_LIMITS), então o custo real
 * no pior caso é conhecido. A configuração só é aceita se:
 *   preço da ação (créditos) x preço do crédito no pacote mais barato
 *     >= custo real no pior caso x margem mínima
 * Ou seja: a plataforma não banca nenhuma ação.
 *
 * Os valores padrão são SUGESTÕES de partida, não preços decididos.
 */

export const LUMI_FEATURES = [
  "daily_insights",
  "campaign_copy",
  "report_diagnosis",
  "catalog_pdf",
  "crm_assist",
  "pro_caption",
  "pro_followup",
  "auto_reply",
] as const;
export type LumiFeature = (typeof LUMI_FEATURES)[number];

/** Ações pagas pela carteira do salão. */
export const SALON_FEATURES: LumiFeature[] = [
  "daily_insights",
  "campaign_copy",
  "report_diagnosis",
  "catalog_pdf",
  "crm_assist",
  "auto_reply",
];
/** Ações pagas pela carteira pessoal (profissional). Não leem dados do salão. */
export const PERSONAL_FEATURES: LumiFeature[] = ["pro_caption", "pro_followup"];

export const LUMI_FEATURE_LABELS: Record<LumiFeature, string> = {
  daily_insights: "Análise diária do painel",
  campaign_copy: "Texto de campanha",
  report_diagnosis: "Diagnóstico de relatório",
  catalog_pdf: "Importação de catálogo em PDF",
  crm_assist: "Sugestão de resposta no CRM",
  pro_caption: "Legenda para Instagram (profissional)",
  pro_followup: "Mensagem de retorno ao cliente (profissional)",
  auto_reply: "Resposta automática no WhatsApp (Lumi Atendente)",
};

/** Tetos por ação (tokens). O servidor recusa entradas maiores e limita a saída. */
export const ACTION_LIMITS: Record<LumiFeature, { maxInputTokens: number; maxOutputTokens: number }> = {
  daily_insights: { maxInputTokens: 3_000, maxOutputTokens: 1_200 },
  campaign_copy: { maxInputTokens: 2_000, maxOutputTokens: 300 },
  report_diagnosis: { maxInputTokens: 2_000, maxOutputTokens: 400 },
  catalog_pdf: { maxInputTokens: 100_000, maxOutputTokens: 8_000 },
  crm_assist: { maxInputTokens: 15_000, maxOutputTokens: 700 },
  pro_caption: { maxInputTokens: 1_500, maxOutputTokens: 500 },
  pro_followup: { maxInputTokens: 1_500, maxOutputTokens: 300 },
  // Conversa + catálogo + agenda de 7 dias
  auto_reply: { maxInputTokens: 9_000, maxOutputTokens: 600 },
};

export const modelPriceSchema = z.object({
  inputPerMTok: z.number().nonnegative(),
  outputPerMTok: z.number().nonnegative(),
});

export const creditPackSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  credits: z.number().int().positive().max(1_000_000),
  priceBrl: z.number().positive().max(100_000),
  active: z.boolean().default(true),
});

const actionPricesSchema = z.object({
  daily_insights: z.number().int().min(1).max(10_000),
  campaign_copy: z.number().int().min(1).max(10_000),
  report_diagnosis: z.number().int().min(1).max(10_000),
  catalog_pdf: z.number().int().min(1).max(10_000),
  crm_assist: z.number().int().min(1).max(10_000),
  pro_caption: z.number().int().min(1).max(10_000),
  pro_followup: z.number().int().min(1).max(10_000),
  auto_reply: z.number().int().min(1).max(10_000),
});

export const lumiCreditConfigSchema = z.object({
  enabled: z.boolean(),
  /** Câmbio conservador (para cima) para converter custos em USD. */
  usdToBrl: z.number().positive().max(50),
  /** Margem mínima exigida sobre o custo real no pior caso (ex.: 3 = 3x). */
  minMargin: z.number().min(1).max(100),
  /** Créditos cobrados por ação. */
  actionPrices: actionPricesSchema,
  /** USD por milhão de tokens, conferidos na página oficial da Anthropic. */
  modelPrices: z.record(z.string(), modelPriceSchema),
  packs: z.array(creditPackSchema).min(1).max(10),
  /** Tarifas da Meta (USD por mensagem entregue), só para ESTIMATIVA do custo do WhatsApp do salão. */
  whatsappRates: z.object({
    /** Modelo de utilidade (ex.: confirmação de horário). Cobrado desde a 1ª mensagem (01/10/2026). */
    utilityTemplateUsd: z.number().min(0).max(5),
    /** Modelo de marketing. Sem valor, a estimativa usa o de utilidade (fica abaixo do real). */
    marketingTemplateUsd: z.number().min(0).max(5).optional(),
    /** Modelo de autenticação. Sem valor, a estimativa usa o de utilidade. */
    authenticationTemplateUsd: z.number().min(0).max(5).optional(),
    /** Resposta (mensagem de serviço) entregue além da franquia grátis do mês. */
    serviceUsd: z.number().min(0).max(5),
    /**
     * Franquia grátis de respostas por número por mês. Desde 01/10/2026 a Meta dá 1.000
     * (developers.facebook.com/docs/whatsapp/pricing/updates-to-pricing). Também é o número do
     * aviso "franquia grátis atingida" no CRM.
     */
    serviceFreePerMonth: z.number().int().min(0).max(1_000_000),
  }),
});

export type LumiCreditConfig = z.infer<typeof lumiCreditConfigSchema>;
export type CreditPack = z.infer<typeof creditPackSchema>;

export const DEFAULT_LUMI_CREDIT_CONFIG: LumiCreditConfig = {
  enabled: true,
  usdToBrl: 6.5,
  minMargin: 3,
  actionPrices: {
    daily_insights: 2,
    campaign_copy: 1,
    report_diagnosis: 2,
    catalog_pdf: 5,
    crm_assist: 1,
    pro_caption: 1,
    pro_followup: 1,
    auto_reply: 1,
  },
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
  whatsappRates: {
    // Referência pública para o Brasil (utilidade, faixa até 250 mil/mês). Conferir a tabela oficial da Meta.
    utilityTemplateUsd: 0.0068,
    // Desde 01/10/2026: 1.000 respostas grátis por número por mês; depois, preço por resposta entregue.
    serviceUsd: 0.0068,
    serviceFreePerMonth: 1000,
  },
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
      const data = snap.data() || {};
      const parsed = lumiCreditConfigSchema.safeParse({
        ...DEFAULT_LUMI_CREDIT_CONFIG,
        ...data,
        actionPrices: { ...DEFAULT_LUMI_CREDIT_CONFIG.actionPrices, ...(data.actionPrices || {}) },
        whatsappRates: { ...DEFAULT_LUMI_CREDIT_CONFIG.whatsappRates, ...(data.whatsappRates || {}) },
      });
      if (parsed.success) value = parsed.data;
      else console.warn("[Lumi] settings/lumiAi inválido; usando padrão.", parsed.error.issues[0]);
    }
  } catch (err) {
    console.warn("[Lumi] Falha ao ler settings/lumiAi; usando padrão.", err);
  }
  cached = { value, at: Date.now() };
  return value;
}

export class LumiPricingError extends Error {
  status = 400;
  problems: string[];
  constructor(problems: string[]) {
    super(`Preços abaixo do custo: ${problems.join(" ")}`);
    this.problems = problems;
  }
}

export async function saveLumiCreditConfig(
  input: unknown,
  updatedBy: string,
  model: string
): Promise<LumiCreditConfig> {
  const parsed = lumiCreditConfigSchema.parse(input);
  const problems = pricingProblems(parsed, model);
  if (problems.length > 0) throw new LumiPricingError(problems);
  await getAdminDb()
    .doc(CONFIG_DOC)
    .set({ ...parsed, updatedAt: Date.now(), updatedBy });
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
  const inputTokens =
    usage.inputTokens + (usage.cacheCreationInputTokens || 0) * 1.25 + (usage.cacheReadInputTokens || 0);
  return (inputTokens * price.inputPerMTok + usage.outputTokens * price.outputPerMTok) / 1_000_000;
}

/** Custo real máximo de uma ação, em BRL. */
export function worstCaseCostBrl(config: LumiCreditConfig, model: string, feature: LumiFeature): number {
  const lim = ACTION_LIMITS[feature];
  return costUsd(config, model, { inputTokens: lim.maxInputTokens, outputTokens: lim.maxOutputTokens }) * config.usdToBrl;
}

/** Menor valor pelo qual um crédito é vendido (pacote ativo mais barato por crédito). */
export function cheapestCreditBrl(config: LumiCreditConfig): number {
  const active = config.packs.filter((p) => p.active);
  const list = active.length > 0 ? active : config.packs;
  return Math.min(...list.map((p) => p.priceBrl / p.credits));
}

/** Lista de ações cujo preço não cobre o custo real x margem mínima. */
export function pricingProblems(config: LumiCreditConfig, model: string): string[] {
  const perCredit = cheapestCreditBrl(config);
  const problems: string[] = [];
  for (const f of LUMI_FEATURES) {
    const revenue = config.actionPrices[f] * perCredit;
    const needed = worstCaseCostBrl(config, model, f) * config.minMargin;
    if (revenue < needed) {
      const minCredits = Math.ceil(needed / perCredit);
      problems.push(`${LUMI_FEATURE_LABELS[f]} precisa custar pelo menos ${minCredits} crédito(s).`);
    }
  }
  return problems;
}
