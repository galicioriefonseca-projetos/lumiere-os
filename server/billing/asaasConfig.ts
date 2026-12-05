import { getAdminDb } from '../shared/firebaseAdmin.js';
import { env } from '../config/env.js';

export type AsaasMode = 'sandbox' | 'production';

export interface AsaasRuntimeSettings {
  mode: AsaasMode;
  apiKey: string;
  webhookToken: string;
  /** De onde veio a chave: variável da Vercel (recomendado) ou Firestore (legado). */
  apiKeySource: 'env' | 'firestore' | 'none';
  /** Campos não secretos do documento settings/asaas (productId, offers…). */
  settingsDoc: Record<string, any>;
}

/** Remove espaços e cópias coladas em duplicidade da chave ("$aact_...$aact_..."). */
export function cleanAsaasApiKey(raw: unknown): string {
  let key = String(raw || '').trim();
  const secondIndex = key.indexOf('$aact_', 1);
  if (secondIndex > 0) key = key.slice(0, secondIndex).trim();
  return key;
}

/**
 * Ambiente pelo prefixo da chave (docs.asaas.com/docs/autenticação):
 * $aact_prod_ → produção (api.asaas.com/v3); $aact_hmlg_ → sandbox (api-sandbox.asaas.com/v3).
 * Chave e URL precisam ser do mesmo ambiente, senão a API responde 401 invalid_environment.
 */
export function modeFromApiKey(apiKey: string): AsaasMode | null {
  if (apiKey.startsWith('$aact_prod_')) return 'production';
  if (apiKey.startsWith('$aact_hmlg_')) return 'sandbox';
  return null;
}

function modeFromEnv(): AsaasMode | null {
  const raw = String(process.env.ASAAS_ENV || process.env.ASAAS_MODE || '').trim().toLowerCase();
  if (['production', 'prod', 'producao', 'produção'].includes(raw)) return 'production';
  if (['sandbox', 'hmlg', 'homologacao', 'homologação', 'test'].includes(raw)) return 'sandbox';
  return null;
}

/**
 * Fonte única das credenciais do Asaas.
 * Ordem: ASAAS_API_KEY / ASAAS_WEBHOOK_TOKEN da Vercel → (legado) documento settings/asaas.
 * O documento do Firestore continua guardando só configurações não secretas.
 */
export async function getAsaasSettings(db = getAdminDb()): Promise<AsaasRuntimeSettings> {
  const snap = await db.collection('settings').doc('asaas').get();
  const docData: Record<string, any> = snap.exists ? snap.data() || {} : {};

  const envKey = cleanAsaasApiKey(env.asaas.apiKey);
  const docKey = cleanAsaasApiKey(docData.apiKey);
  const apiKey = envKey || docKey;
  const apiKeySource: AsaasRuntimeSettings['apiKeySource'] = envKey ? 'env' : docKey ? 'firestore' : 'none';

  if (apiKeySource === 'firestore') {
    console.warn('[Asaas] Usando chave legada do Firestore (settings/asaas). Configure ASAAS_API_KEY na Vercel.');
  }

  const mode: AsaasMode =
    modeFromApiKey(apiKey) ||
    modeFromEnv() ||
    (docData.mode === 'production' ? 'production' : 'sandbox');

  const webhookToken = String(env.asaas.webhookToken || docData.webhookToken || '').trim();

  const { apiKey: _omitKey, webhookToken: _omitToken, webhookSecret: _omitSecret, ...settingsDoc } = docData;

  return { mode, apiKey, webhookToken, apiKeySource, settingsDoc };
}
