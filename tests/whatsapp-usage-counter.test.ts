import { describe, expect, it, vi } from 'vitest';

vi.mock('../server/shared/firebaseAdmin.js', () => ({ getAdminDb: () => ({}) }));
vi.mock('../server/services/fcmNotifications.js', () => ({ notifySalonManagers: async () => ({ inAppCreated: true, pushSentCount: 0 }) }));

import {
  effectiveLimit,
  readLimitSettings,
  readMonthCounts,
  sentTotal,
} from '../server/whatsapp/usageCounter.js';
import { whatsappEstimate } from '../server/lumi/usageAlerts.js';
import { DEFAULT_LUMI_CREDIT_CONFIG } from '../server/lumi/creditConfig.js';
import type { MonthlyUsage } from '../server/lumi/creditWallet.js';

const usage = (wa: Partial<MonthlyUsage['whatsapp']>): MonthlyUsage => ({
  month: '2026-12',
  totalCredits: 0,
  lumi: {},
  whatsapp: { template: 0, service: 0, billable: {}, free: {}, ...wa },
});

describe('contador do WhatsApp: leitura dos dados', () => {
  it('lê contagens ausentes como zero e ignora valores inválidos', () => {
    const c = readMonthCounts({ whatsapp: { service: 12, billable: { service: 3, utility: 'x', marketing: -1 } } });
    expect(c).toEqual({ template: 0, service: 12, billable: { service: 3 }, free: {} });
    expect(sentTotal({ ...c, template: 5 })).toBe(17);
  });

  it('lê o limite e a liberação do mês', () => {
    const s = readLimitSettings({
      whatsappMonthlyLimitMessages: 1000,
      whatsappLimitRelease: { month: '2026-12', extraMessages: 200, untilMonthEnd: false },
    });
    expect(s.limitMessages).toBe(1000);
    expect(s.release?.extraMessages).toBe(200);
  });
});

describe('contador do WhatsApp: limite efetivo', () => {
  it('sem limite definido não bloqueia', () => {
    expect(effectiveLimit({ limitMessages: 0, release: null }, '2026-12')).toBeNull();
  });

  it('soma a liberação só no mesmo mês', () => {
    const settings = { limitMessages: 1000, release: { month: '2026-12', extraMessages: 100, untilMonthEnd: false } };
    expect(effectiveLimit(settings, '2026-12')).toBe(1100);
    // No mês seguinte a liberação não vale mais (o limite volta ao normal no dia 1º)
    expect(effectiveLimit(settings, '2027-01')).toBe(1000);
  });

  it('liberar até o fim do mês remove o limite naquele mês', () => {
    const settings = { limitMessages: 1000, release: { month: '2026-12', extraMessages: 0, untilMonthEnd: true } };
    expect(effectiveLimit(settings, '2026-12')).toBeNull();
    expect(effectiveLimit(settings, '2027-01')).toBe(1000);
  });
});

describe('estimativa de custo (regra da Meta desde 01/10/2026)', () => {
  const config = DEFAULT_LUMI_CREDIT_CONFIG;
  const perMsgBrl = 0.0068 * config.usdToBrl;

  it('respostas dentro da franquia de 1.000 não custam nada', () => {
    const e = whatsappEstimate(config, usage({ service: 1000 }));
    expect(e.freeServiceMessages).toBe(1000);
    expect(e.paidServiceMessages).toBe(0);
    expect(e.estimatedBrl).toBe(0);
  });

  it('cobra as respostas acima da franquia', () => {
    const e = whatsappEstimate(config, usage({ service: 1010 }));
    expect(e.paidServiceMessages).toBe(10);
    expect(e.estimatedBrl).toBeCloseTo(10 * perMsgBrl, 2);
  });

  it('usa o que a Meta confirmou como cobrado quando for maior que a contagem local', () => {
    const e = whatsappEstimate(config, usage({ service: 900, billable: { service: 20 } }));
    expect(e.paidServiceMessages).toBe(20);
  });

  it('modelos são cobrados desde o primeiro, sem contar duas vezes os já confirmados', () => {
    const e = whatsappEstimate(config, usage({ template: 5, billable: { utility: 3 }, free: { utility: 1 } }));
    // 3 confirmados como cobrados + 1 sem confirmação (estimado como utilidade); 1 grátis fica fora
    expect(e.pendingTemplates).toBe(1);
    expect(e.estimatedBrl).toBeCloseTo(4 * perMsgBrl, 2);
  });
});
