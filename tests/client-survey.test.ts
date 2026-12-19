import { describe, expect, it } from 'vitest';
import { DEFAULT_SURVEY_QUESTIONS as Q, buildSurveyOverview, sanitizeSurveyAnswers, summarizeSurvey } from '../src/lib/clientSurvey';

const full = {
  nps: 9,
  ratings: { results: 5, communication: 5, deadlines: 4, reports: 4, value: 5 },
  perceived: ['Mais ligações e mensagens', 'opção inventada'],
  valued: '  Atenção e rapidez ',
  improve: 'Mais posts',
  priority: 'Atrair mais clientes novos',
  interests: ['Site profissional', 'Nenhum por enquanto'],
  testimonial: { text: 'Recomendo demais!', allowPublic: true },
  hack: 'ignorado',
};

describe('Pesquisa de satisfação', () => {
  it('limpa as respostas: só opções válidas, textos aparados, campos extras fora', () => {
    const r = sanitizeSurveyAnswers(Q, full);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.answers.perceived).toEqual(['Mais ligações e mensagens']);
    expect(r.answers.valued).toBe('Atenção e rapidez');
    expect(r.answers).not.toHaveProperty('hack');
  });

  it('exige nota, todas as estrelas e a prioridade', () => {
    expect(sanitizeSurveyAnswers(Q, { ...full, nps: 11 }).ok).toBe(false);
    expect(sanitizeSurveyAnswers(Q, { ...full, ratings: { results: 5 } }).ok).toBe(false);
    expect(sanitizeSurveyAnswers(Q, { ...full, priority: 'qualquer' }).ok).toBe(false);
  });

  it('resume e calcula o NPS com a resposta mais recente de cada cliente', () => {
    const r = sanitizeSurveyAnswers(Q, full);
    if (!r.ok) throw new Error('inválido');
    const s = summarizeSurvey(Q, r.answers);
    expect(s).toMatchObject({ nps: 9, npsGroup: 'promoter', ratingAvg: 4.6, interests: ['Site profissional'] });

    const mk = (id: string, clientId: string, nps: number, at: number, extra: any = {}) =>
      ({ id, clientId, clientName: clientId, status: 'answered', answeredAt: at, summary: { ...s, nps, npsGroup: nps >= 9 ? 'promoter' : nps >= 7 ? 'passive' : 'detractor', ...extra } }) as any;
    const o = buildSurveyOverview([
      mk('1', 'A', 3, 1, { improve: 'Demora', testimonial: null }), // antiga do A: superada pela nota 10
      mk('2', 'A', 10, 5),
      mk('3', 'B', 5, 4, { testimonial: null }),
      mk('4', 'C', 8, 3, { testimonial: { text: 'x', allowPublic: false } }),
      { id: '5', clientId: 'D', status: 'pending' } as any,
    ]);
    expect(o).toMatchObject({ promoters: 1, passives: 1, detractors: 1, nps: 0, pendingCount: 1, answeredCount: 4 });
    expect(o.alerts.map((a) => a.surveyId)).toEqual(['3']);
    expect(o.testimonials.map((t) => t.clientName)).toEqual(['A']);
    expect(o.interestCounts[0]).toMatchObject({ label: 'Site profissional', count: 3, clients: ['A', 'B', 'C'] });
  });
});

import { buildSurveyWhatsAppMessage, waNumber } from '../src/lib/clientSurvey';

describe('Pesquisa no WhatsApp', () => {
  const origin = 'https://lumiere-os.vercel.app';
  it('quem já tem acesso recebe o link direto da pesquisa', () => {
    const msg = buildSurveyWhatsAppMessage({ origin, agencyName: 'GF', company: { id: 'r', name: 'Ruy Advogados', contactName: 'Jéssica Souza', portalAccess: 'active', inviteToken: 'tok' } });
    expect(msg).toContain('Oi, Jéssica!');
    expect(msg).toContain(`${origin}/portal/pesquisa`);
    expect(msg).not.toContain('convite');
  });
  it('quem ainda não entrou recebe o link da pesquisa e como fazer o primeiro acesso', () => {
    const msg = buildSurveyWhatsAppMessage({ origin, agencyName: 'GF', company: { id: 'r', name: 'X', email: 'x@y.com', portalAccess: 'invited', inviteToken: 'a b' }, reminder: true });
    expect(msg).toContain(`${origin}/portal/pesquisa`);
    expect(msg).toContain('Primeiro acesso');
    expect(msg).toContain('x@y.com');
    expect(msg).not.toContain('convite');
    expect(msg).toContain('lembrar');
    expect(msg.startsWith('Oi! Tudo bem?')).toBe(true);
  });
  it('monta o número do WhatsApp com 55', () => {
    expect(waNumber('(17) 99614-0963')).toBe('5517996140963');
    expect(waNumber('+55 61 99228-0123')).toBe('5561992280123');
    expect(waNumber('123')).toBe('');
  });
});
