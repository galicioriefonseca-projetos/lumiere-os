import React from 'react';
import { Info, Star, Trophy, MapPin, AlertTriangle, TrendingUp, Lightbulb, CheckCircle2 } from 'lucide-react';
import type { LocalScoreMetrics, LocalScoreSeverity } from '../../types';

const BANDS = [
  { min: 85, label: 'Excelente', color: '#10B981' },
  { min: 70, label: 'Bom', color: '#22C55E' },
  { min: 55, label: 'Razoável', color: '#EAB308' },
  { min: 40, label: 'Fraco', color: '#F97316' },
  { min: 0, label: 'Crítico', color: '#EF4444' },
];

export function scoreBand(score: number) {
  return BANDS.find((b) => score >= b.min) || BANDS[BANDS.length - 1];
}

export function formatReportDate(iso: string): string {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Aviso obrigatório: a nota LocalScore não é dado oficial do Google. */
export function LocalScoreDisclaimer({ reportDate, compact = false }: { reportDate?: string; compact?: boolean }) {
  const date = formatReportDate(reportDate || '');
  return (
    <div className={`flex gap-2 rounded-xl border border-sky-200 bg-sky-50 ${compact ? 'p-2' : 'p-3'} text-[11px] leading-relaxed text-sky-900`}>
      <Info className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" />
      <p>
        A <strong className="text-sky-950">nota LocalScore não é uma métrica oficial do Google</strong>: é um índice independente
        calculado pela plataforma LocalScore (localscore.com.br) e não representa a sua posição nas buscas. Os números foram obtidos
        dos dados do seu Perfil da Empresa no Google e do relatório LocalScore{date ? ` de ${date}` : ''}.
      </p>
    </div>
  );
}

function ScoreGauge({ score, label }: { score: number; label: string }) {
  const band = scoreBand(score);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.min(100, Math.max(0, score)) / 100);
  return (
    <div className="relative w-36 h-36 shrink-0" role="img" aria-label={`Nota LocalScore ${score} de 100, ${label}`}>
      <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90">
        <circle cx="64" cy="64" r={radius} fill="none" stroke="#E5E2DC" strokeWidth="12" />
        <circle
          cx="64"
          cy="64"
          r={radius}
          fill="none"
          stroke={band.color}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-bold text-white leading-none">{score}</span>
        <span className="text-[10px] text-[#8FAEA2] mt-0.5">de 100</span>
        <span className="text-xs font-semibold mt-1" style={{ color: band.color }}>{label || band.label}</span>
      </div>
    </div>
  );
}

function PillarBar({ name, value }: { name: string; value: number }) {
  const band = scoreBand(value);
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-[#8FAEA2]">{name}</span>
        <span className="font-semibold text-white">{value}</span>
      </div>
      <div className="h-2 rounded-full bg-[#EFECE6] overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${value}%`, backgroundColor: band.color }} />
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="bg-black/30 p-2.5 rounded-xl border border-white/5">
      <span className="text-[10px] text-[#8FAEA2] block">{label}</span>
      <span className="text-sm font-bold text-white block">{value}</span>
      {hint && <span className="text-[10px] text-[#8FAEA2] block mt-0.5">{hint}</span>}
    </div>
  );
}

const SEVERITY: Record<LocalScoreSeverity, { label: string; className: string; icon: React.ReactNode }> = {
  critical: { label: 'Prioridade', className: 'border-red-200 bg-red-50 text-red-900', icon: <AlertTriangle className="w-3.5 h-3.5 text-red-600" /> },
  important: { label: 'Importante', className: 'border-amber-200 bg-amber-50 text-amber-900', icon: <TrendingUp className="w-3.5 h-3.5 text-amber-600" /> },
  opportunity: { label: 'Oportunidade', className: 'border-emerald-200 bg-emerald-50 text-emerald-900', icon: <Lightbulb className="w-3.5 h-3.5 text-emerald-600" /> },
};

const daysText = (days: number | null) =>
  days === null || days === undefined ? '—' : days === 0 ? 'hoje' : days === 1 ? 'há 1 dia' : `há ${days} dias`;

export default function LocalScoreReportView({ metrics }: { metrics: LocalScoreMetrics }) {
  const m = metrics;
  const comp = m.competition;
  const geo = m.geogrid;
  const order: LocalScoreSeverity[] = ['critical', 'important', 'opportunity'];
  const recommendations = [...(m.recommendations || [])].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));

  return (
    <div className="space-y-4">
      <LocalScoreDisclaimer reportDate={m.reportDate} compact />

      {/* Nota geral e pilares */}
      <section className="flex flex-col sm:flex-row items-center gap-5 bg-[#04140F]/90 p-4 rounded-xl border border-white/10">
        <ScoreGauge score={m.score} label={m.scoreLabel} />
        <div className="w-full space-y-2.5">
          <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">Pilares do perfil</h5>
          <PillarBar name="Reputação" value={m.pillars.reputation} />
          <PillarBar name="Otimização" value={m.pillars.optimization} />
          <PillarBar name="Mídia" value={m.pillars.media} />
          <PillarBar name="Saúde cadastral" value={m.pillars.registry} />
        </div>
      </section>

      {/* Avaliações e mídia */}
      <section className="space-y-1.5">
        <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider flex items-center gap-1.5">
          <Star className="w-3.5 h-3.5" /> Avaliações e fotos
        </h5>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <Stat
            label="Avaliações"
            value={m.reviews.count.toLocaleString('pt-BR')}
            hint={m.reviews.recommendedCount ? `Referência: ${m.reviews.recommendedCount}` : undefined}
          />
          <Stat label="Nota média" value={`${m.reviews.rating.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} ★`} />
          <Stat label="Última avaliação" value={daysText(m.reviews.lastReviewDays)} hint="Ideal: até 90 dias" />
          {m.reviews.respondedOf ? (
            <Stat label="Avaliações respondidas" value={`${m.reviews.respondedCount ?? 0} de ${m.reviews.respondedOf}`} />
          ) : null}
          <Stat
            label="Fotos e vídeos"
            value={`${m.media.photos} fotos · ${m.media.videos} vídeos`}
            hint={m.media.recommendedPhotos ? `Referência: ${m.media.recommendedPhotos} fotos` : undefined}
          />
          <Stat label="Última foto do proprietário" value={daysText(m.media.lastOwnerPhotoDays)} />
        </div>
      </section>

      {/* Próximos passos */}
      {recommendations.length > 0 && (
        <section className="space-y-1.5">
          <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">Próximos passos</h5>
          <div className="space-y-2">
            {recommendations.map((r, i) => {
              const sev = SEVERITY[r.severity] || SEVERITY.opportunity;
              return (
                <div key={i} className={`rounded-xl border p-3 space-y-1.5 ${sev.className}`}>
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider">
                    {sev.icon} {sev.label}
                  </div>
                  <p className="text-sm font-semibold text-[#171717]">{r.title}</p>
                  {r.why && <p className="text-xs opacity-90">{r.why}</p>}
                  {r.steps.length > 0 && (
                    <ul className="space-y-1 pt-0.5">
                      {r.steps.map((s, j) => (
                        <li key={j} className="flex gap-1.5 text-xs text-zinc-700">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-zinc-400" /> {s}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Concorrência */}
      {comp && (
        <section className="space-y-1.5">
          <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5" /> Concorrência local{comp.radiusKm ? ` · raio de ${comp.radiusKm} km` : ''}
          </h5>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Sua posição em reputação" value={comp.position && comp.total ? `${comp.position}º de ${comp.total}` : '—'} />
            <Stat label="Média do segmento" value={comp.segmentAverageReviews != null ? `${comp.segmentAverageReviews} avaliações` : '—'} />
            <Stat label="Mais avaliado" value={comp.leaderReviews != null ? `${comp.leaderReviews} avaliações` : '—'} />
          </div>
          {m.showCompetitorNames && comp.competitors.length > 0 && (
            <div className="rounded-xl border border-white/5 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-black/30 text-[#8FAEA2]">
                  <tr>
                    <th className="text-left font-medium p-2">Pos.</th>
                    <th className="text-left font-medium p-2">Negócio</th>
                    <th className="text-right font-medium p-2">Nota</th>
                    <th className="text-right font-medium p-2">Avaliações</th>
                  </tr>
                </thead>
                <tbody>
                  {comp.competitors.map((c) => (
                    <tr key={`${c.position}-${c.name}`} className="border-t border-white/5">
                      <td className="p-2 text-[#8FAEA2]">{c.position}º</td>
                      <td className="p-2 text-white">{c.name}</td>
                      <td className="p-2 text-right text-white">{c.rating != null ? c.rating.toLocaleString('pt-BR', { minimumFractionDigits: 1 }) : '—'}</td>
                      <td className="p-2 text-right text-white">{c.reviews}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[10px] text-[#8FAEA2]">
            A posição considera o volume e a qualidade das avaliações no raio pesquisado. Não é a posição na pesquisa do Google, que muda conforme o lugar de quem pesquisa.
          </p>
        </section>
      )}

      {/* Visibilidade no mapa */}
      {geo && (
        <section className="space-y-1.5">
          <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" /> Visibilidade no mapa · “{geo.keyword}”
          </h5>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Aparece no Top 3" value={geo.top3Percentage != null ? `${geo.top3Percentage}% da região` : '—'} />
            <Stat label="Pontos com presença" value={geo.coverage || '—'} />
            <Stat label="Posição média" value={geo.averagePosition != null ? geo.averagePosition.toLocaleString('pt-BR') : '—'} />
          </div>
          {geo.scanDate && <p className="text-[10px] text-[#8FAEA2]">Medição de {formatReportDate(geo.scanDate)} em uma grade de pontos ao redor do negócio.</p>}
        </section>
      )}


    </div>
  );
}
