import { describe, expect, it } from 'vitest';
import { sanitizeLocalScoreMetrics, scoreLabelFor } from '../server/portal/localScore.js';

describe('LocalScore: dados que vão para o cliente', () => {
  const aiOutput = {
    reportDate: '06/12/2026',
    profileName: 'Essenza Studio di Bellezza',
    category: 'Salão de Beleza',
    score: '55',
    pillars: { reputation: 76, optimization: 100, media: 92, registry: 100 },
    reviews: { count: 13, rating: '5,0', lastReviewDays: 338, respondedCount: 13, respondedOf: 13, recommendedCount: 130 },
    media: { photos: 86, videos: 44, lastOwnerPhotoDays: 18, recommendedPhotos: 100 },
    competition: {
      radiusKm: 10, position: 21, total: 21, segmentAverageReviews: 45, leaderReviews: 123,
      competitors: [{ position: 1, name: 'RÔ Stylo Mulher', rating: 5, reviews: 123 }, { position: 0, name: '', reviews: 1 }],
    },
    geogrid: { keyword: 'Mechas e luzes', top3Percentage: 100, coverage: '9/9', averagePosition: 1.9, scanDate: '2026-11-18' },
    recommendations: [
      { severity: 'critical', title: 'Última avaliação recebida há 338 dias', why: 'Sem avaliações recentes a nota fica segurada.', steps: ['Envie o link de avaliação', 'SERVIÇO PARA OFERECER: Estratégia de Captação'] },
      { severity: 'important', title: 'Serviço para oferecer: Tour Virtual 360°', why: 'x', steps: [] },
      { severity: 'bogus', title: 'Poucas fotos', why: 'Mais fotos geram mais rotas.', steps: ['Publique 5 a 10 fotos por mês'] },
    ],
  };

  it('mantém os números do relatório', () => {
    const m = sanitizeLocalScoreMetrics(aiOutput);
    expect(m.reportDate).toBe('2026-12-06');
    expect(m.score).toBe(55);
    expect(m.scoreLabel).toBe('Razoável');
    expect(m.pillars).toEqual({ reputation: 76, optimization: 100, media: 92, registry: 100 });
    expect(m.reviews.rating).toBe(5);
    expect(m.competition?.position).toBe(21);
    expect(m.geogrid?.averagePosition).toBe(1.9);
  });

  it('nunca leva o material de venda da agência para o cliente', () => {
    const m = sanitizeLocalScoreMetrics(aiOutput);
    const all = JSON.stringify(m.recommendations).toLowerCase();
    expect(all).not.toContain('serviço para oferecer');
    expect(m.recommendations.map((r) => r.title)).toEqual(['Última avaliação recebida há 338 dias', 'Poucas fotos']);
    expect(m.recommendations[1].severity).toBe('opportunity');
  });

  it('descarta concorrentes inválidos e limita valores fora da escala', () => {
    const m = sanitizeLocalScoreMetrics({ ...aiOutput, score: 180, competition: aiOutput.competition });
    expect(m.score).toBe(100);
    expect(m.competition?.competitors).toHaveLength(1);
  });

  it('não inventa dados quando a entrada é vazia', () => {
    const m = sanitizeLocalScoreMetrics(null);
    expect(m.score).toBe(0);
    expect(m.competition).toBeNull();
    expect(m.geogrid).toBeNull();
    expect(m.recommendations).toEqual([]);
  });

  it('classifica as faixas de nota como o LocalScore', () => {
    expect([30, 45, 55, 70, 85].map(scoreLabelFor)).toEqual(['Crítico', 'Fraco', 'Razoável', 'Bom', 'Excelente']);
  });
});
