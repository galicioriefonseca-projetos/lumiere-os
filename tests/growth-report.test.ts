import { describe, expect, it } from 'vitest';
import { addMonthsYmd, buildGrowthReport } from '../src/lib/growthReport';

const rep = (periodKey: string, gmb: Record<string, number>, extra: Record<string, unknown> = {}) =>
  ({
    id: periodKey,
    salonId: 'a',
    clientName: 'X',
    title: periodKey,
    period: periodKey,
    summary: '',
    metrics: {},
    status: 'published',
    createdBy: 'a',
    createdAt: 1,
    updatedAt: 1,
    periodKey,
    gmbMetrics: gmb,
    ...extra,
  }) as any;

const now = new Date(2026, 11, 10);

describe('Jornada de Crescimento', () => {
  it('compara o primeiro e o último mês com dado e soma os resultados', () => {
    const g = buildGrowthReport({
      now,
      reports: [
        rep('2026-03', { calls: 10, directionRequests: 20, reviewsCount: 40, rating: 4.6, rankingPosition: 7 }, { workDone: { posts: 4, photos: 10 } }),
        rep('2026-06', { calls: 15, directionRequests: 30, reviewsCount: 70 }, { workDone: { posts: 4 } }),
        rep('2026-11', { calls: 30, directionRequests: 25, reviewsCount: 112, rating: 4.9, rankingPosition: 2 }, { workDone: { posts: 5, reviewsAnswered: 12 } }),
      ],
    });
    const calls = g.comparisons.find((c) => c.key === 'calls')!;
    expect(calls).toMatchObject({ before: 10, after: 30, changePct: 200, improved: true, beforePeriod: 'mar/26', afterPeriod: 'nov/26' });
    expect(g.comparisons.find((c) => c.key === 'rankingPosition')!.improved).toBe(true);
    expect(g.totals.calls).toBe(55);
    expect(g.work.posts).toBe(13);
    expect(g.work.photos).toBe(10);
    // índice: média de ligações (+200%), rotas (+25%) e interações (30 → 55: +83,3%)
    expect(g.growthIndexPct).toBe(102.8);
    const ids = g.milestones.map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(['months_6', 'reviews_100', 'rating_48', 'rank_top3', 'calls_x2']));
  });

  it('caso real do Ruy: campos zerados não viram base e as fontes não se misturam', () => {
    const g = buildGrowthReport({
      now,
      reports: [
        rep('2026-07', { calls: 1, chatClicks: 5, directionRequests: 37, websiteClicks: 5, searchImpressions: 105, mapsImpressions: 184, rankingPosition: 20 }),
        rep('2026-08', { calls: 1, chatClicks: 1, directionRequests: 35, websiteClicks: 5, bookings: 0, totalInteractions: 0, peopleViewedProfile: 0, searchImpressions: 120, mapsImpressions: 79 }),
        rep('2026-11', { calls: 1, chatClicks: 4, directionRequests: 69, websiteClicks: 8, bookings: 0, totalInteractions: 82, peopleViewedProfile: 431 }, { workDone: { posts: 11, photos: 20 } }),
        rep('2026-12', {}, { localScoreMetrics: { score: 92, competition: { position: 34 }, pillars: { reputation: 90 } } }),
      ],
    });
    const by = (k: string) => g.comparisons.find((c) => c.key === k);
    // interações = ligações + mensagens + agendamentos + rotas + site (48 → 82), igual ao Google
    expect(by('totalInteractions')).toMatchObject({ before: 48, after: 82, beforePeriod: 'jul/26' });
    // visualizações: julho vem das aparições (105 + 184), agosto zerado não é usado como 0
    expect(by('peopleViewedProfile')).toMatchObject({ before: 289, after: 431 });
    // agendamentos 0 → 0 não aparece
    expect(by('bookings')).toBeUndefined();
    // posição do Local Score (34º) não é comparada com a do mapa (20º)
    expect(by('rankingPosition')).toBeUndefined();
    expect(g.work).toMatchObject({ posts: 11, monthsWithWork: 1, workMonths: ['nov/26'] });
  });

  it('otimização única: compara ANTES com DEPOIS, sem totais nem marcos de meses', () => {
    const g = buildGrowthReport({
      now,
      contracts: [{ id: 'p', title: 'Otimização do Perfil no Google', contractType: 'project', startDate: '2026-10-05', endDate: '2026-11-04', status: 'active' } as any],
      reports: [
        rep('2026-09', { calls: 2, directionRequests: 10, websiteClicks: 1 }, { projectStage: 'before', updatedAt: 1 }),
        rep('2026-09', {}, { id: 'ls1', projectStage: 'before', updatedAt: 2, localScoreMetrics: { score: 41, pillars: { reputation: 40, optimization: 30, media: 20, registry: 50 } } }),
        rep('2026-10', { calls: 3, directionRequests: 12 }), // mensal no meio: não entra no antes e depois
        rep('2026-11', { calls: 6, directionRequests: 25, websiteClicks: 4 }, { projectStage: 'after', workDone: { posts: 4, photos: 15, notes: 'Categorias, descrição, 15 fotos e produtos cadastrados.' } }),
        rep('2026-11', {}, { id: 'ls2', projectStage: 'after', updatedAt: 3, localScoreMetrics: { score: 78, pillars: { reputation: 60, optimization: 95, media: 70, registry: 85 } } }),
      ],
    });
    expect(g.mode).toBe('project');
    expect(g.project).toMatchObject({ hasBefore: true, hasAfter: true, hasFollowup: false, beforeLabel: 'set/26', afterLabel: 'nov/26' });
    expect(g.project?.deliveryNotes).toContain('15 fotos');
    const calls = g.comparisons.find((c) => c.key === 'calls')!;
    expect(calls).toMatchObject({ before: 2, after: 6, beforePeriod: 'Antes', afterPeriod: 'Depois' });
    expect(g.comparisons.find((c) => c.key === 'localScore')).toMatchObject({ before: 41, after: 78 });
    expect(g.milestones.some((m) => m.id.startsWith('months_'))).toBe(false);
    expect(g.suggestions[0].id).toBe('followup');
  });

  it('otimização com acompanhamento: o depois passa a ser o acompanhamento mais recente', () => {
    const g = buildGrowthReport({
      now,
      reports: [
        rep('2026-06', { calls: 2 }, { projectStage: 'before' }),
        rep('2026-08', { calls: 5 }, { projectStage: 'after' }),
        rep('2026-10', { calls: 7 }, { projectStage: 'followup' }),
        rep('2026-11', { calls: 9 }, { projectStage: 'followup' }),
      ],
    });
    expect(g.comparisons.find((c) => c.key === 'calls')).toMatchObject({ before: 2, after: 9, afterPeriod: 'Acompanhamento (nov/26)' });
    expect(g.suggestions.some((s) => s.id === 'followup')).toBe(false);
  });

  it('perfil criado do zero: o antes é zero, aparece como novo e soma desde a criação', () => {
    const g = buildGrowthReport({
      now,
      contracts: [{ id: 'p', title: 'Criação do perfil', contractType: 'project', newProfile: true, startDate: '2026-09-01', endDate: '2026-09-30', status: 'active' } as any],
      reports: [rep('2026-10', { calls: 6, directionRequests: 20, reviewsCount: 8, rating: 5 }, { projectStage: 'after' })],
    });
    expect(g.newProfile).toBe(true);
    expect(g.comparisons.find((c) => c.key === 'calls')).toMatchObject({ before: 0, after: 6, changePct: null, beforePeriod: 'Antes (não existia)' });
    expect(g.comparisons.find((c) => c.key === 'rating')).toBeUndefined();
    expect(g.growthIndexPct).toBeNull();
    expect(g.milestones[0].id).toBe('new_profile');
    expect(g.milestones.some((m) => m.title === 'Primeiras 8 avaliações')).toBe(true);
    expect(g.totals.calls).toBe(6);
  });

  it('mês de reorganização: marcado no gráfico, fora das comparações e com marco de recuperação', () => {
    const g = buildGrowthReport({
      now,
      reports: [
        rep('2026-07', { calls: 4, directionRequests: 30 }),
        rep('2026-08', { calls: 1, directionRequests: 9 }, { transitionMonth: true, transitionNote: 'Troca da categoria principal' }),
        rep('2026-09', { calls: 6, directionRequests: 40 }),
        rep('2026-10', { calls: 2, directionRequests: 12 }, { transitionMonth: true }),
      ],
    });
    // ago e out ficam fora: compara jul (4) com set (6)
    expect(g.comparisons.find((c) => c.key === 'calls')).toMatchObject({ before: 4, after: 6, afterPeriod: 'set/26' });
    expect(g.excludedTransitionLabel).toBe('out/26');
    expect(g.transitionMonths).toEqual([{ label: 'ago/26', note: 'Troca da categoria principal' }, { label: 'out/26', note: '' }]);
    expect(g.series.find((p) => p.key === '2026-08')?.transition).toBe(true);
    expect(g.milestones.some((m) => m.id === 'recovered_2026-08')).toBe(true);
    // a queda do mês de reorganização não vira sugestão de "recuperar"
    expect(g.suggestions.some((s) => s.id.startsWith('recover_'))).toBe(false);
  });

  it('otimização entregue num mês de reorganização: avisa e sugere o próximo relatório', () => {
    const g = buildGrowthReport({
      now,
      reports: [
        rep('2026-09', { calls: 5, directionRequests: 30 }, { projectStage: 'before' }),
        rep('2026-10', { calls: 2, directionRequests: 10 }, { projectStage: 'after', transitionMonth: true }),
      ],
    });
    expect(g.project?.afterIsTransition).toBe(true);
    expect(g.suggestions[0]).toMatchObject({ id: 'followup', title: 'Ver o resultado no próximo relatório' });
    expect(g.suggestions.some((s) => s.id.startsWith('recover_'))).toBe(false);
  });

  it('não inventa: sem dois meses com a métrica, não há comparação nem índice', () => {
    const g = buildGrowthReport({ now, reports: [rep('2026-11', { calls: 30 })] });
    expect(g.comparisons).toEqual([]);
    expect(g.growthIndexPct).toBeNull();
    expect(g.hasData).toBe(true);
    expect(buildGrowthReport({ now, reports: [] }).hasData).toBe(false);
  });

  it('ignora rascunhos e junta relatórios do mesmo mês', () => {
    const g = buildGrowthReport({
      now,
      reports: [
        rep('2026-10', { calls: 10 }),
        rep('2026-11', { calls: 20 }, { updatedAt: 1 }),
        rep('2026-11', { reviewsCount: 50 }, { id: 'b', updatedAt: 2 }),
        rep('2026-12', { calls: 999 }, { status: 'draft' }),
      ],
    });
    expect(g.reportsCount).toBe(2);
    expect(g.series[1].values).toMatchObject({ calls: 20, reviewsCount: 50 });
  });

  it('contrato: prazo, progresso e janela de renovação', () => {
    const contract = (endDate: string) =>
      ({ id: 'k', salonId: 'a', clientName: 'X', title: 'GMN 12 meses', contractType: 'retainer_monthly', monthlyValue: 500, startDate: '2026-01-15', endDate, status: 'active', scope: '', createdBy: 'a', createdAt: 1, updatedAt: 1 }) as any;
    const soon = buildGrowthReport({ now, reports: [], contracts: [contract('2027-01-14')] }).partnership;
    expect(soon).toMatchObject({ status: 'renewal_window', monthsTotal: 12, daysToEnd: 35, monthsElapsed: 10 });
    expect(soon.progressPct).toBeGreaterThan(85);
    expect(buildGrowthReport({ now, reports: [], contracts: [contract('Indeterminado (Recorrente)')] }).partnership.status).toBe('open_ended');
    expect(buildGrowthReport({ now, reports: [], contracts: [contract('2026-11-30')] }).partnership.status).toBe('ended');
    expect(buildGrowthReport({ now, reports: [] }).partnership.status).toBe('no_contract');
  });

  it('soma meses para o fim do contrato', () => {
    expect(addMonthsYmd('2026-01-15', 12)).toBe('2027-01-14');
    expect(addMonthsYmd('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsYmd('Indeterminado', 6)).toBeNull();
  });
});

describe('Resultados: conquistas, pontos de atenção e plano', () => {
  it('traz o plano escrito pela agência no relatório mais recente', () => {
    const g = buildGrowthReport({
      now,
      reports: [
        rep('2026-06', { calls: 7, directionRequests: 40 }, { nextSteps: 'Plano antigo' }),
        rep('2026-11', { calls: 3, directionRequests: 55 }, { nextSteps: 'Postagens semanais e fotos novas.' }),
      ],
    });
    expect(g.agencyPlan).toEqual({ period: 'nov/26', text: 'Postagens semanais e fotos novas.' });
    expect(g.comparisons.find((c) => c.key === 'calls')!.improved).toBe(false);
    expect(g.comparisons.find((c) => c.key === 'directionRequests')!.improved).toBe(true);
  });
});
