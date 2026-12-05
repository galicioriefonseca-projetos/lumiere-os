import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ doc: {} as Record<string, any> | null, envKey: '' as string | undefined }));

vi.mock('../../server/shared/firebaseAdmin.js', () => ({
  getAdminDb: () => ({
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: state.doc !== null, data: () => state.doc || {} }),
      }),
    }),
  }),
}));

vi.mock('../../server/config/env.js', () => ({
  env: {
    asaas: {
      get apiKey() { return state.envKey; },
      webhookToken: 'env-webhook-token',
    },
  },
}));

import { getAsaasSettings, modeFromApiKey, cleanAsaasApiKey } from '../../server/billing/asaasConfig.js';

describe('Asaas config (fonte única das credenciais)', () => {
  beforeEach(() => {
    state.doc = { apiKey: '$aact_hmlg_OLDKEY', mode: 'sandbox', webhookToken: 'doc-token', productId: 'prod_1' };
    state.envKey = '$aact_prod_NEWKEY';
    delete process.env.ASAAS_ENV;
    delete process.env.ASAAS_MODE;
  });

  it('usa a chave da Vercel antes da chave legada do Firestore', async () => {
    const s = await getAsaasSettings();
    expect(s.apiKey).toBe('$aact_prod_NEWKEY');
    expect(s.apiKeySource).toBe('env');
  });

  it('define o ambiente pelo prefixo da chave, ignorando o modo salvo no Firestore', async () => {
    const s = await getAsaasSettings();
    expect(s.mode).toBe('production');
  });

  it('cai para o Firestore só quando a Vercel não tem chave', async () => {
    state.envKey = '';
    const s = await getAsaasSettings();
    expect(s.apiKey).toBe('$aact_hmlg_OLDKEY');
    expect(s.apiKeySource).toBe('firestore');
    expect(s.mode).toBe('sandbox');
  });

  it('não expõe segredos em settingsDoc e prioriza o token do webhook da Vercel', async () => {
    const s = await getAsaasSettings();
    expect(s.settingsDoc).toEqual({ mode: 'sandbox', productId: 'prod_1' });
    expect(s.webhookToken).toBe('env-webhook-token');
  });

  it('reconhece prefixos e limpa chave colada em duplicidade', () => {
    expect(modeFromApiKey('$aact_prod_x')).toBe('production');
    expect(modeFromApiKey('$aact_hmlg_x')).toBe('sandbox');
    expect(modeFromApiKey('$aact_YTU5x')).toBeNull();
    expect(cleanAsaasApiKey(' $aact_prod_abc$aact_prod_abc ')).toBe('$aact_prod_abc');
  });
});
