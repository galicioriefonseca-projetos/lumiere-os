import { auth } from '@/lib/firebase';

export interface LumiWallet {
  balance: number;
  monthlyLimitCredits: number;
  /** Teto mensal do WhatsApp em R$ (custo estimado). 0 = sem teto. */
  whatsappMonthlyLimitBrl?: number;
  totalPurchased: number;
  totalGranted: number;
  totalConsumed: number;
  updatedAt: number;
}

export interface LumiLedgerEntry {
  id: string;
  type: 'usage' | 'grant' | 'purchase' | 'adjustment' | 'bonus_out' | 'bonus_return';
  credits: number;
  balanceAfter: number;
  feature?: string;
  note?: string;
  createdAt: number;
}

export interface LumiCreditPack {
  id: string;
  credits: number;
  priceBrl: number;
  active: boolean;
}

export type LumiFeature = 'daily_insights' | 'campaign_copy' | 'report_diagnosis' | 'catalog_pdf' | 'crm_assist' | 'auto_reply';

export interface LumiCreditConfig {
  enabled: boolean;
  usdToBrl: number;
  minMargin: number;
  actionPrices: Record<LumiFeature, number>;
  modelPrices: Record<string, { inputPerMTok: number; outputPerMTok: number }>;
  packs: LumiCreditPack[];
  whatsappRates: {
    utilityTemplateUsd: number;
    marketingTemplateUsd?: number;
    authenticationTemplateUsd?: number;
    /** Legado (modelo de conversas encerrado em 01/07/2025). */
    serviceUsd: number;
    serviceFreePerMonth: number;
  };
}

export interface LumiActionPrice {
  feature: LumiFeature;
  label: string;
  credits: number;
}

export interface LumiMonthlyUsage {
  month: string;
  totalCredits: number;
  lumi: Record<string, { count: number; credits: number }>;
  whatsapp: { template: number; service: number; billable?: Record<string, number>; free?: Record<string, number> };
}

export interface WhatsAppCostEstimate {
  templates: number;
  serviceMessages: number;
  /** Franquia grátis de respostas por mês (Meta: 1.000 por número desde 01/10/2026). */
  freeServiceMessages: number;
  /** Respostas além da franquia (cobradas). */
  paidServiceMessages?: number;
  /** Mensagens que a Meta confirmou como cobradas. */
  billableConfirmed?: number;
  /** Modelos enviados sem confirmação da Meta ainda (estimados como utilidade). */
  pendingTemplates?: number;
  estimatedBrl: number;
  perTemplateBrl: number;
  perServiceBrl: number;
}

export interface LumiWalletResponse {
  salonId: string;
  wallet: LumiWallet;
  ledger: LumiLedgerEntry[];
  enabled: boolean;
  packs: LumiCreditPack[];
  pendingPurchases: Array<{ id: string; credits: number; priceBrl: number; invoiceUrl: string; createdAt: number }>;
  creditValueBrl: number;
  actions: LumiActionPrice[];
  usage: {
    current: LumiMonthlyUsage;
    previous: LumiMonthlyUsage;
    day: number;
    daysInMonth: number;
    projectedCredits: number;
  };
  whatsapp: { current: WhatsAppCostEstimate; previous: WhatsAppCostEstimate };
}

export interface LumiAdminView {
  config: LumiCreditConfig;
  model: string;
  claudeConfigured: boolean;
  cheapestCreditBrl: number;
  problems: string[];
  actions: Array<{
    feature: LumiFeature;
    label: string;
    credits: number;
    worstCaseCostBrl: number;
    minRevenueBrl: number;
    margin: number | null;
  }>;
}

/** Erro da API da Lumi com o código opcional enviado pelo servidor. */
export class LumiApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'LumiApiError';
    this.code = code;
  }
}

/** O servidor pede CPF/CNPJ quando o cadastro de cobrança do salão não tem um válido. */
export const LUMI_DOCUMENT_REQUIRED = 'BILLING_DOCUMENT_REQUIRED';

async function authedFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sessão expirada. Faça login novamente.');
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) {
    const problems = (data as { problems?: string[] })?.problems;
    throw new LumiApiError(
      problems?.length ? problems.join(' ') : data?.error || 'Falha na comunicação com o servidor.',
      data?.code
    );
  }
  return data;
}

export const LUMI_FEATURE_LABELS: Record<string, string> = {
  daily_insights: 'Análise diária do painel',
  campaign_copy: 'Texto de campanha',
  report_diagnosis: 'Diagnóstico de relatório',
  catalog_pdf: 'Importação de catálogo PDF',
  crm_assist: 'Sugestão de resposta no CRM',
  pro_caption: 'Legenda para Instagram',
  pro_followup: 'Mensagem de retorno ao cliente',
  auto_reply: 'Resposta automática no WhatsApp',
};

export function describeLedgerEntry(e: LumiLedgerEntry): string {
  if (e.type === 'usage') return LUMI_FEATURE_LABELS[e.feature || ''] || 'Uso da Lumi IA';
  if (e.type === 'purchase') return e.note || 'Compra de créditos';
  if (e.type === 'grant') return e.note || 'Créditos concedidos';
  if (e.type === 'bonus_out') return e.note || 'Bonificação para a equipe';
  if (e.type === 'bonus_return') return e.note || 'Bonificação devolvida';
  return e.note || 'Ajuste de créditos';
}

export function getLumiWallet() {
  return authedFetch<LumiWalletResponse>('/api/lumi/wallet');
}

export function purchaseLumiCredits(packId: string, cpfCnpj?: string) {
  return authedFetch<{ purchaseId: string; invoiceUrl: string; reused: boolean }>('/api/lumi/purchase', {
    method: 'POST',
    body: JSON.stringify(cpfCnpj ? { packId, cpfCnpj } : { packId }),
  });
}

export function setLumiMonthlyLimit(monthlyLimitCredits: number) {
  return authedFetch<{ monthlyLimitCredits: number }>('/api/lumi/wallet/limit', {
    method: 'PUT',
    body: JSON.stringify({ monthlyLimitCredits }),
  });
}

export function setWhatsappMonthlyLimit(whatsappMonthlyLimitBrl: number) {
  return authedFetch<{ whatsappMonthlyLimitBrl: number }>('/api/lumi/wallet/whatsapp-limit', {
    method: 'PUT',
    body: JSON.stringify({ whatsappMonthlyLimitBrl }),
  });
}

// ---------------------------------------------------------------------------
// Contador e limite de mensagens do WhatsApp (CRM)
// ---------------------------------------------------------------------------

export interface WhatsAppLimitRelease {
  month: string;
  extraMessages: number;
  untilMonthEnd: boolean;
  releasedAt?: number;
}

export interface WhatsAppUsageResponse {
  salonId: string;
  canManageLimit: boolean;
  month: string;
  counts: { template: number; service: number; billable: Record<string, number>; free: Record<string, number> };
  /** Tudo o que o salão enviou pelo sistema no mês (respostas + modelos). É o que conta para o limite. */
  sentTotal: number;
  /** Franquia grátis de respostas por número por mês (Meta: 1.000 desde 01/10/2026). */
  freeServicePerMonth: number;
  serviceOverFranchise: number;
  franchiseReached: boolean;
  /** Respostas que a própria Meta já informou como cobradas. */
  serviceBillableConfirmed: number;
  limitMessages: number;
  release: WhatsAppLimitRelease | null;
  /** Limite do mês já com a liberação; null = sem limite. */
  effectiveLimit: number | null;
  blocked: boolean;
  estimate: WhatsAppCostEstimate;
}

/** Código do servidor quando o limite de mensagens iniciadas pelo salão foi atingido. */
export const WHATSAPP_MESSAGE_LIMIT = 'WHATSAPP_MESSAGE_LIMIT';

export function getWhatsAppUsage(salonId: string) {
  return authedFetch<WhatsAppUsageResponse>(`/api/lumi/whatsapp-usage?salonId=${encodeURIComponent(salonId)}`);
}

export function setWhatsAppMessageLimit(salonId: string, limitMessages: number) {
  return authedFetch<{ limitMessages: number }>('/api/lumi/wallet/whatsapp-message-limit', {
    method: 'PUT',
    body: JSON.stringify({ salonId, limitMessages }),
  });
}

export function releaseWhatsAppMessageLimit(
  salonId: string,
  params: { extraMessages?: number; untilMonthEnd?: boolean }
) {
  return authedFetch<{ release: WhatsAppLimitRelease }>('/api/lumi/wallet/whatsapp-message-limit/release', {
    method: 'POST',
    body: JSON.stringify({ salonId, ...params }),
  });
}

export function getLumiAdminConfig() {
  return authedFetch<LumiAdminView>('/api/lumi/admin/config');
}

export function saveLumiAdminConfig(config: LumiCreditConfig) {
  return authedFetch<LumiAdminView>('/api/lumi/admin/config', {
    method: 'PUT',
    body: JSON.stringify({ config }),
  });
}

export function getLumiAdminWallet(salonId: string) {
  return authedFetch<{ salonId: string; wallet: LumiWallet; ledger: LumiLedgerEntry[] }>(
    `/api/lumi/admin/wallet/${encodeURIComponent(salonId)}`
  );
}

export function grantLumiCredits(salonId: string, credits: number, note: string) {
  return authedFetch<{ balance: number }>('/api/lumi/admin/grant', {
    method: 'POST',
    body: JSON.stringify({ salonId, credits, note }),
  });
}

// ===========================================================================
// Carteira pessoal (profissional) e bonificação da equipe
// ===========================================================================

export interface LumiPersonalWallet {
  purchased: number;
  bonus: number;
  salonName: string;
  total: number;
  ledger: Array<{ id: string; type: string; credits: number; note?: string; feature?: string; createdAt: number }>;
  enabled: boolean;
  packs: LumiCreditPack[];
  pendingPurchases: Array<{ id: string; credits: number; priceBrl: number; invoiceUrl: string; createdAt: number }>;
  hasBillingProfile: boolean;
  actions: Array<{ feature: string; label: string; credits: number }>;
}

export function getMyLumiWallet() {
  return authedFetch<LumiPersonalWallet>('/api/lumi/me/wallet');
}

export function purchaseMyLumiCredits(packId: string, cpf?: string) {
  return authedFetch<{ purchaseId: string; invoiceUrl: string; reused: boolean }>('/api/lumi/me/purchase', {
    method: 'POST',
    body: JSON.stringify({ packId, ...(cpf ? { cpf } : {}) }),
  });
}

export function generateProCaption(input: {
  service: string;
  details?: string;
  tone: 'descontraido' | 'elegante' | 'tecnico';
  city?: string;
  withHashtags: boolean;
}) {
  return authedFetch<{ text: string; creditsCharged: number; creditsBalance: number }>('/api/lumi/me/caption', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function generateProFollowup(input: {
  clientFirstName: string;
  service: string;
  goal: 'retorno' | 'agradecimento' | 'avaliacao' | 'manutencao';
  daysSince?: number;
  notes?: string;
}) {
  return authedFetch<{ text: string; creditsCharged: number; creditsBalance: number }>('/api/lumi/me/followup', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface LumiTeamMember {
  professionalId: string;
  name: string;
  hasAccount: boolean;
  bonusBalance: number;
}

export function getLumiTeam() {
  return authedFetch<{ salonBalance: number; professionals: LumiTeamMember[] }>('/api/lumi/team');
}

export function grantLumiBonus(professionalId: string, credits: number, reason: string) {
  return authedFetch<{ salonBalance: number; userBonus: number }>('/api/lumi/team/bonus', {
    method: 'POST',
    body: JSON.stringify({ professionalId, credits, reason }),
  });
}

/** Devolve ao salão a bonificação não usada. Chamar ANTES de inativar/excluir a ficha. */
export async function reclaimLumiBonus(professionalId: string): Promise<number> {
  try {
    const r = await authedFetch<{ returned: number }>('/api/lumi/team/reclaim', {
      method: 'POST',
      body: JSON.stringify({ professionalId }),
    });
    return r.returned;
  } catch (err) {
    console.warn('[Lumi] Não foi possível devolver a bonificação agora; será devolvida automaticamente depois.', err);
    return 0;
  }
}
