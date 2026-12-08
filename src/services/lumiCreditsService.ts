import { auth } from '@/lib/firebase';

export interface LumiWallet {
  balance: number;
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

export interface LumiCreditConfig {
  enabled: boolean;
  usdToBrl: number;
  markup: number;
  creditValueBrl: number;
  minCreditsPerCall: number;
  modelPrices: Record<string, { inputPerMTok: number; outputPerMTok: number }>;
  packs: LumiCreditPack[];
}

async function authedFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sessão expirada. Faça login novamente.');
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error || 'Falha na comunicação com o servidor.');
  return data;
}

export const LUMI_FEATURE_LABELS: Record<string, string> = {
  daily_insights: 'Análise diária do painel',
  campaign_copy: 'Texto de campanha',
  report_diagnosis: 'Diagnóstico de relatório',
  catalog_pdf: 'Importação de catálogo PDF',
  crm_assist: 'Copiloto do CRM',
};

export function describeLedgerEntry(e: LumiLedgerEntry): string {
  if (e.type === 'usage') return LUMI_FEATURE_LABELS[e.feature || ''] || 'Uso da Lumi IA';
  if (e.type === 'purchase') return e.note || 'Compra de créditos';
  if (e.type === 'grant') return e.note || 'Créditos concedidos';
  return e.note || 'Ajuste de créditos';
}

export function getLumiWallet() {
  return authedFetch<{
    salonId: string;
    wallet: LumiWallet;
    ledger: LumiLedgerEntry[];
    enabled: boolean;
    packs: LumiCreditPack[];
  }>('/api/lumi/wallet');
}

export function getLumiAdminConfig() {
  return authedFetch<{ config: LumiCreditConfig; claudeConfigured: boolean }>('/api/lumi/admin/config');
}

export function saveLumiAdminConfig(config: LumiCreditConfig) {
  return authedFetch<{ config: LumiCreditConfig }>('/api/lumi/admin/config', {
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
