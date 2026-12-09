import React from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { Gauge, ArrowUpRight, ArrowDownRight, Minus, ChevronRight } from 'lucide-react';
import type { ClientReport } from '../../types';
import { LocalScoreDisclaimer, formatReportDate, scoreBand } from './LocalScoreReportView';

function reportTime(r: ClientReport): number {
  const d = r.localScoreMetrics?.reportDate;
  if (d) return new Date(`${d}T12:00:00`).getTime();
  return r.publishedAt || r.createdAt || 0;
}

/** Evolução da nota LocalScore do cliente ao longo dos relatórios publicados. */
export default function LocalScoreEvolutionCard({
  reports,
  onOpenReport,
}: {
  reports: ClientReport[];
  onOpenReport: (report: ClientReport) => void;
}) {
  const items = reports
    .filter((r) => r.reportType === 'local_score' && r.localScoreMetrics)
    .sort((a, b) => reportTime(a) - reportTime(b));
  if (items.length === 0) return null;

  const latest = items[items.length - 1];
  const previous = items.length > 1 ? items[items.length - 2] : null;
  const score = latest.localScoreMetrics!.score;
  const delta = previous ? score - previous.localScoreMetrics!.score : null;
  const band = scoreBand(score);
  const chartData = items.map((r) => ({
    label: formatReportDate(r.localScoreMetrics!.reportDate).slice(0, 5) || r.period,
    score: r.localScoreMetrics!.score,
  }));

  return (
    <section className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#DFC498]/10 flex items-center justify-center">
            <Gauge className="w-5 h-5 text-[#DFC498]" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">Nota LocalScore do seu perfil</h3>
            <p className="text-[11px] text-[#8FAEA2]">Qualidade e completude do Perfil da Empresa no Google</p>
          </div>
        </div>
        <div className="flex items-end gap-3">
          <div className="text-right">
            <span className="text-3xl font-bold text-white leading-none">{score}</span>
            <span className="text-xs text-[#8FAEA2]">/100</span>
            <span className="block text-xs font-semibold" style={{ color: band.color }}>{latest.localScoreMetrics!.scoreLabel}</span>
          </div>
          {delta !== null && (
            <span
              className={`flex items-center gap-0.5 text-xs font-semibold px-2 py-1 rounded-lg ${
                delta > 0 ? 'bg-emerald-50 text-emerald-700' : delta < 0 ? 'bg-red-50 text-red-700' : 'bg-zinc-100 text-zinc-600'
              }`}
              title="Comparado ao relatório anterior"
            >
              {delta > 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : delta < 0 ? <ArrowDownRight className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
              {delta > 0 ? `+${delta}` : delta}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onOpenReport(latest)}
        className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] text-sm font-bold py-2.5 transition-colors"
      >
        Ver relatório LocalScore completo <ChevronRight className="w-4 h-4" />
      </button>

      {items.length > 1 && (
        <div className="h-40" aria-label="Gráfico da evolução da nota LocalScore">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
              <CartesianGrid stroke="#EFECE6" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: '#8FAEA2', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis domain={[0, 100]} ticks={[0, 40, 55, 70, 85, 100]} tick={{ fill: '#8FAEA2', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{ background: '#FFFFFF', border: '1px solid #E5E2DC', borderRadius: 12, fontSize: 12, color: '#171717' }}
                labelStyle={{ color: '#9F844A' }}
                formatter={(value: any) => [`${value}/100`, 'Nota']}
              />
              <Line type="monotone" dataKey="score" stroke="#B89B5E" strokeWidth={2.5} dot={{ r: 4, fill: '#B89B5E' }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {items.length > 1 && (
      <div className="space-y-1.5">
        <p className="text-[11px] text-[#8FAEA2]">Relatórios anteriores</p>
        {[...items].reverse().slice(1).map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onOpenReport(r)}
            className="w-full flex items-center justify-between gap-3 text-left bg-[#FAF9F7] hover:bg-[#F5F1E9] border border-[#E5E2DC] rounded-xl px-3 py-2 transition-colors"
          >
            <span className="text-xs text-[#171717]">
              {r.title}
              <span className="text-zinc-500"> · {formatReportDate(r.localScoreMetrics!.reportDate) || r.period}</span>
            </span>
            <span className="flex items-center gap-1 text-xs font-semibold text-[#9F844A]">
              {r.localScoreMetrics!.score}/100 <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </button>
        ))}
      </div>
      )}

      <LocalScoreDisclaimer reportDate={latest.localScoreMetrics!.reportDate} compact />
    </section>
  );
}
