import { auth } from '@/lib/firebase';

export interface LumiWallet {
  balance: number;
  monthlyLimitCredits: number;
  totalPurchased: number;
  totalGranted: number;
  totalConsumed: number;
  updatedAt: number;
}

export interface LumiLedgerEntry {
  id: string;
  type: 'usage' | 'grant' | 'purchase' | 'adjustment';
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

export type LumiFeature = 'daily_insights' | 'campaign_copy' | 'report_diagnosis' | 'catalog_pdf' | 'crm_assist';

export interface LumiCreditConfig {
  enabled: boolean;
  usdToBrl: number;
  minMargin: number;
  actionPrices: Record<LumiFeature, number>;
  modelPrices: Record<string, { inputPerMTok: number; outputPerMTok: number }>;
  packs: LumiCreditPack[];
  whatsappRates: { utilityTemplateUsd: number; serviceUsd: number; serviceFreePerMonth: number };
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
  whatsapp: { template: number; service: number };
}

export interface WhatsAppCostEstimate {
  templates: number;
  serviceMessages: number;
  freeServiceMessages: number;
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

async function authedFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sessão expirada. Faça login novamente.');
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    const problems = (data as { problems?: string[] })?.problems;
    throw new Error(problems?.length ? problems.join(' ') : data?.error || 'Falha na comunicação com o servidor.');
  }
  return data;
}

export const LUMI_FEATURE_LABELS: Record<string, string> = {
  daily_insights: 'Análise diária do painel',
  campaign_copy: 'Texto de campanha',
  report_diagnosis: 'Diagnóstico de relatório',
  catalog_pdf: 'Importação de catálogo PDF',
  crm_assist: 'Sugestão de resposta no CRM',
};

export function describeLedgerEntry(e: LumiLedgerEntry): string {
  if (e.type === 'usage') return LUMI_FEATURE_LABELS[e.feature || ''] || 'Uso da Lumi IA';
  if (e.type === 'purchase') return e.note || 'Compra de créditos';
  if (e.type === 'grant') return e.note || 'Créditos concedidos';
  return e.note || 'Ajuste de créditos';
}

export function getLumiWallet() {
  return authedFetch<LumiWalletResponse>('/api/lumi/wallet');
}

export function purchaseLumiCredits(packId: string) {
  return authedFetch<{ purchaseId: string; invoiceUrl: string; reused: boolean }>('/api/lumi/purchase', {
    method: 'POST',
    body: JSON.stringify({ packId }),
  });
}

export function setLumiMonthlyLimit(monthlyLimitCredits: number) {
  return authedFetch<{ monthlyLimitCredits: number }>('/api/lumi/wallet/limit', {
    method: 'PUT',
    body: JSON.stringify({ monthlyLimitCredits }),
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
