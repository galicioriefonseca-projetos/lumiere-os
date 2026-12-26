import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Award,
  CalendarClock,
  Compass,
  Eye,
  FileDown,
  Flag,
  Handshake,
  Minus,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  GrowthReport,
  ATTENTION_GUIDE,
  METRIC_DEFS,
  MetricKey,
  formatMetric,
  parseYmd,
} from '@/lib/growthReport';
import GrowthLineChart from './GrowthLineChart';

interface Props {
  report: GrowthReport;
  agencyName: string;
  clientName: string;
  /** "print": versão do relatório completo (sem botões, tudo aberto). */
  variant?: 'portal' | 'print';
  onOpenFullReport?: () => void;
  /** Aviso "Renovação em X dias": só a agência vê (pré-visualização). */
  showRenewal?: boolean;
}

const card = 'rounded-2xl border border-[#E5E2DC] bg-white p-5 sm:p-6';
const muted = 'text-[#6B6B6B]';

function fmtDate(ymd: string | null): string {
  const d = parseYmd(ymd);
  return d ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function Change({ pct, diff, improved, decimals, lowerIsBetter, absolute, absoluteFromZero = false }: { pct: number | null; diff: number; improved: boolean; decimals: number; lowerIsBetter: boolean; absolute: boolean; absoluteFromZero?: boolean }) {
  if (pct === null && diff > 0 && !lowerIsBetter && absoluteFromZero) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border-emerald-200">
        <ArrowUpRight className="w-3.5 h-3.5" /> novo
      </span>
    );
  }
  if (diff === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#77746D]">
        <Minus className="w-3.5 h-3.5" /> estável
      </span>
    );
  }
  const Icon = improved ? ArrowUpRight : ArrowDownRight;
  const color = improved ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-red-700 bg-red-50 border-red-200';
  const text = lowerIsBetter
    ? `${Math.abs(diff)} ${Math.abs(diff) === 1 ? 'posição' : 'posições'}`
    : pct !== null && !absolute
      ? `${pct > 0 ? '+' : ''}${formatMetric(pct, Math.abs(pct) < 10 ? 1 : 0)}%`
      : `${diff > 0 ? '+' : ''}${formatMetric(diff, decimals)}`;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${color}`}>
      <Icon className="w-3.5 h-3.5" /> {text}
    </span>
  );
}

export default function GrowthJourneyView({ report, agencyName, clientName, variant = 'portal', onOpenFullReport, showRenewal = false }: Props) {
  const isPrint = variant === 'print';
  const { partnership: p, work } = report;

  const chartOptions = useMemo(
    () =>
      METRIC_DEFS.filter((d) => report.series.filter((s) => s.values[d.key] !== undefined).length >= 2).map((d) => d.key),
    [report.series]
  );
  const [chartKey, setChartKey] = useState<MetricKey | null>(null);
  const activeChartKey = chartKey && chartOptions.includes(chartKey) ? chartKey : chartOptions[0] || null;
  const activeDef = METRIC_DEFS.find((d) => d.key === activeChartKey);
  const chartPoints = activeChartKey
    ? report.series
        .filter((s) => s.values[activeChartKey] !== undefined)
        .map((s) => ({ label: s.label, value: s.values[activeChartKey] as number, transition: s.transition }))
    : [];

  const workItems = [
    { label: 'Publicações no Google', value: work.posts },
    { label: 'Fotos publicadas', value: work.photos },
    { label: 'Avaliações respondidas', value: work.reviewsAnswered },
    { label: 'Atualizações no perfil', value: work.profileUpdates },
    { label: 'Entregas concluídas', value: work.deliverablesDone },
    { label: 'Materiais aprovados', value: work.approvalsApproved },
    { label: 'Missões da agência feitas', value: work.agencyMissionsDone },
    { label: 'Missões suas concluídas', value: work.clientMissionsDone },
  ].filter((w) => w.value > 0);

  const totalItems = (
    [
      ['calls', 'ligações'],
      ['directionRequests', 'pedidos de rota'],
      ['websiteClicks', 'cliques no site'],
      ['chatClicks', 'mensagens'],
      ['bookings', 'agendamentos'],
    ] as Array<[MetricKey, string]>
  ).filter(([k]) => (report.totals[k] || 0) > 0);

  const statusInfo: Record<typeof p.status, { label: string; tone: string } | null> = {
    no_contract: null,
    open_ended: { label: 'Parceria contínua', tone: 'bg-[#F6F5F2] text-[#44423E] border-[#E5E2DC]' },
    active: { label: 'Contrato em andamento', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
    renewal_window: showRenewal ? {
      label: p.daysToEnd === 0 ? 'Renovação: termina hoje' : `Renovação em ${plural(p.daysToEnd || 0, 'dia', 'dias')}`,
      tone: 'bg-amber-50 text-amber-800 border-amber-200',
    } : { label: 'Contrato em andamento', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
    ended: showRenewal ? { label: 'Contrato encerrado', tone: 'bg-red-50 text-red-800 border-red-200' } : null,
  };
  const isProject = report.mode === 'project';
  const proj = report.project;
  const badge = isProject
    ? proj?.hasAfter
      ? { label: proj.hasFollowup ? 'Otimização entregue · acompanhamento' : 'Otimização entregue', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
      : { label: 'Otimização em andamento', tone: 'bg-amber-50 text-amber-800 border-amber-200' }
    : statusInfo[p.status];
  // Primeiro as conquistas, depois os pontos de atenção (com explicação) e por fim o plano
  const wins = report.comparisons.filter((c) => c.improved || c.diff === 0);
  const attention = report.comparisons.filter((c) => !c.improved && c.diff !== 0);
  // O índice só aparece como manchete quando é positivo; as quedas ficam explicadas uma a uma
  const showIndex = report.growthIndexPct !== null && report.growthIndexPct >= 0;
  // Totais acumulados só fazem sentido na gestão mensal
  const showTotals = (!isProject || report.newProfile) && totalItems.length > 0;

  if (!report.hasData && p.status === 'no_contract') {
    return (
      <div className={`${card} text-center py-12`}>
        <div className="w-12 h-12 rounded-2xl bg-[#F6F1E6] border border-[#E9DCC0] flex items-center justify-center mx-auto mb-3">
          <TrendingUp className="w-6 h-6 text-[#8A6D36]" />
        </div>
        <h3 className="text-base font-semibold text-[#171717]">{isProject ? 'O antes e depois da sua otimização aparece aqui' : 'Sua jornada de crescimento começa aqui'}</h3>
        <p className={`text-sm ${muted} max-w-md mx-auto mt-1`}>
          Assim que a {agencyName} publicar os primeiros relatórios, você vai ver aqui a evolução da sua empresa mês a mês.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* 1. Parceria */}
      <section className={card}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
              <Handshake className="w-3.5 h-3.5" /> {isProject ? 'Projeto de otimização' : 'Jornada de crescimento'}
            </p>
            <h3 className="text-xl font-semibold text-[#171717]">
              {clientName} + {agencyName}
            </h3>
            {isProject ? (
              <p className={`text-sm ${muted}`}>
                {p.contractTitle || 'Otimização do Perfil da Empresa no Google'}
                {p.startDate && ` · início em ${fmtDate(p.startDate)}`}
                {p.endDate && ` · prazo de entrega: ${fmtDate(p.endDate)}`}
              </p>
            ) : (
              <p className={`text-sm ${muted}`}>
                {p.startDate ? `Juntos desde ${fmtDate(p.startDate)}` : 'Parceria em andamento'}
                {p.monthsElapsed > 0 && ` · ${plural(p.monthsElapsed, 'mês', 'meses')} de trabalho`}
                {report.reportsCount > 0 && ` · ${plural(report.reportsCount, 'mês relatado', 'meses relatados')}`}
              </p>
            )}
          </div>
          <div className="flex flex-col items-start sm:items-end gap-2">
            {badge && (
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${badge.tone}`}>
                <CalendarClock className="w-3.5 h-3.5" /> {badge.label}
              </span>
            )}
            {report.newProfile && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E9DCC0] bg-[#F6F1E6] px-3 py-1 text-xs font-semibold text-[#6E5426]">
                <Sparkles className="w-3.5 h-3.5" /> Perfil criado do zero
              </span>
            )}
            {!isPrint && onOpenFullReport && (
              <button
                type="button"
                onClick={onOpenFullReport}
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
                style={{ backgroundColor: '#171717', color: '#FFFFFF' }}
              >
                <FileDown className="w-4 h-4" /> Relatório completo (PDF)
              </button>
            )}
          </div>
        </div>

        {isProject && proj && (
          <ol className="mt-5 grid grid-cols-3 gap-2 text-center">
            {[
              report.newProfile && !proj.hasBefore
                ? { label: 'Antes', done: true, sub: 'perfil não existia' }
                : { label: 'Antes', done: proj.hasBefore, sub: proj.beforeLabel || 'diagnóstico' },
              { label: 'Otimização', done: proj.hasAfter, sub: '30 dias de trabalho' },
              { label: 'Depois', done: proj.hasAfter, sub: proj.hasAfter ? proj.afterLabel || 'entregue' : 'na entrega' },
            ].map((stepItem, i) => (
              <li key={stepItem.label} className={`rounded-xl border px-2 py-3 ${stepItem.done ? 'border-[#E9DCC0] bg-[#F6F1E6]' : 'border-[#EFECE6] bg-[#FCFBF9]'}`}>
                <span className={`mx-auto flex w-6 h-6 items-center justify-center rounded-full text-[11px] font-semibold ${stepItem.done ? '' : 'border border-[#D8D4CC] text-[#9E9889]'}`} style={stepItem.done ? { backgroundColor: '#8A6D36', color: '#FFFFFF' } : undefined}>
                  {stepItem.done ? '✓' : i + 1}
                </span>
                <span className="mt-1.5 block text-xs font-semibold text-[#171717]">{stepItem.label}</span>
                <span className={`block text-[11px] ${muted}`}>{stepItem.sub}</span>
              </li>
            ))}
          </ol>
        )}

        {!isProject && p.monthsTotal !== null && p.progressPct !== null && (
          <div className="mt-5 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 text-xs">
              <span className="font-semibold text-[#171717]">
                Mês {Math.min(p.monthsTotal, Math.max(1, p.monthsElapsed + 1))} de {p.monthsTotal}
                {p.contractTitle ? ` · ${p.contractTitle}` : ''}
              </span>
              <span className={muted}>
                {fmtDate(p.startDate)} → {fmtDate(p.endDate)}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#F1EEE8] overflow-hidden">
              <div className="h-full rounded-full" style={{ width: `${p.progressPct}%`, background: 'linear-gradient(90deg,#C9A45C,#8A6D36)' }} />
            </div>
          </div>
        )}
      </section>

      {/* 2. Índice de crescimento + totais */}
      {(showIndex || showTotals) && (
        <section className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          {showIndex && report.growthIndexPct !== null && (
            <div className={`${card} ${showTotals ? 'lg:col-span-2' : 'lg:col-span-5'} flex flex-col justify-between`} style={{ background: 'linear-gradient(160deg,#FFFDF8,#F6F1E6)' }}>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
                <TrendingUp className="w-3.5 h-3.5" /> {isProject ? 'Melhora média' : 'Índice de crescimento'}
              </p>
              <p className={`mt-3 text-5xl font-semibold tracking-tight text-[#171717]`}>
                {report.growthIndexPct > 0 ? '+' : ''}
                {formatMetric(report.growthIndexPct, Math.abs(report.growthIndexPct) < 10 ? 1 : 0)}%
              </p>
              <p className={`mt-2 text-xs ${muted} leading-relaxed`}>
                {isProject ? 'Média da variação do antes para o depois de' : `Média da variação entre ${report.firstPeriod} e ${report.lastPeriod} de`}: {report.growthIndexMetrics.join(', ').toLowerCase()}.
              </p>
            </div>
          )}
          {showTotals && (
            <div className={`${card} ${showIndex ? 'lg:col-span-3' : 'lg:col-span-5'}`}>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
                <Sparkles className="w-3.5 h-3.5" /> {report.newProfile ? 'Desde a criação, o seu perfil gerou' : 'Desde o início, o seu perfil gerou'}
              </p>
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-4">
                {totalItems.map(([k, label]) => (
                  <div key={k}>
                    <p className="text-3xl font-semibold text-[#171717]">{formatMetric(report.totals[k] || 0)}</p>
                    <p className={`text-xs ${muted}`}>{label}</p>
                  </div>
                ))}
              </div>
              <p className={`mt-4 text-[11px] ${muted}`}>Soma dos meses relatados pela agência ({report.firstPeriod} a {report.lastPeriod}).</p>
            </div>
          )}
        </section>
      )}

      {/* 3. O que cresceu (primeiro as conquistas) */}
      {wins.length > 0 && (
        <section className={card}>
          <h4 className="inline-flex items-center gap-1.5 text-base font-semibold text-[#171717]"><ArrowUpRight className="w-4 h-4 text-emerald-700" /> {isProject ? 'O que melhorou do antes para o depois' : 'O que cresceu'}</h4>
          <p className={`text-xs ${muted} mt-0.5`}>
            {isProject && report.newProfile && !proj?.hasBefore
              ? `Antes: o perfil não existia no Google. Depois: o relatório de ${proj?.hasFollowup ? 'acompanhamento' : 'entrega'}${proj?.afterLabel ? ` (${proj.afterLabel})` : ''}.`
              : isProject
              ? `Relatório de antes da otimização${proj?.beforeLabel ? ` (${proj.beforeLabel})` : ''} comparado com o de ${proj?.hasFollowup ? 'acompanhamento' : 'depois'}${proj?.afterLabel ? ` (${proj.afterLabel})` : ''}.`
              : report.newProfile
                ? 'Antes: o perfil não existia no Google. Agora: o último mês medido.'
                : 'Primeiro e último mês em que cada número foi medido.'}
          </p>
          {report.excludedTransitionLabel && (
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {report.excludedTransitionLabel} foi o mês de reorganização do perfil e ficou fora desta comparação: a queda nesse período é esperada e passageira. Ele aparece no gráfico abaixo.
            </p>
          )}
          {isProject && proj?.afterIsTransition && (
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              O "depois" é do mês da reorganização do perfil, quando os números costumam cair por um tempo. O efeito real da otimização aparece no próximo relatório de acompanhamento.
            </p>
          )}
          <div className="mt-4 grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
            {wins.map((c) => (
              <div key={c.key} className="rounded-xl border border-[#EFECE6] bg-[#FCFBF9] p-3 sm:p-4" style={{ breakInside: 'avoid' }}>
                <div className="flex flex-col-reverse items-start sm:flex-row sm:items-start justify-between gap-1.5 sm:gap-2">
                  <p className="text-xs font-medium text-[#44423E]">{c.label}</p>
                  <Change pct={c.changePct} diff={c.diff} improved={c.improved} decimals={c.decimals} lowerIsBetter={c.lowerIsBetter} absolute={METRIC_DEFS.find((d) => d.key === c.key)?.kind === 'level'} absoluteFromZero={c.before === 0 && METRIC_DEFS.find((d) => d.key === c.key)?.kind === 'monthly'} />
                </div>
                <div className="mt-2 sm:mt-3 flex items-end gap-2 sm:gap-3">
                  <div>
                    <p className={`text-[10px] uppercase tracking-wide ${muted}`}>{c.beforePeriod}</p>
                    <p className="text-lg font-medium text-[#9E9889]">
                      {c.lowerIsBetter ? `${formatMetric(c.before)}º` : formatMetric(c.before, c.decimals)}
                    </p>
                  </div>
                  <span className="pb-1 text-[#C9A45C]">→</span>
                  <div>
                    <p className={`text-[10px] uppercase tracking-wide ${muted}`}>{c.afterPeriod}</p>
                    <p className="text-xl sm:text-2xl font-semibold text-[#171717]">
                      {c.lowerIsBetter ? `${formatMetric(c.after)}º` : formatMetric(c.after, c.decimals)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 5. Trabalho entregue + marcos (o esforço por trás do resultado) */}
      {(workItems.length > 0 || report.milestones.length > 0 || Boolean(isProject && proj?.deliveryNotes)) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {(workItems.length > 0 || Boolean(isProject && proj?.deliveryNotes)) && (
            <div className={card} style={{ breakInside: 'avoid' }}>
              <h4 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#171717]">
                <Flag className="w-4 h-4 text-[#8A6D36]" /> {isProject ? 'O que fizemos na otimização' : 'Trabalho realizado na parceria'}
              </h4>
              {isProject && proj?.deliveryNotes && (
                <p className="mt-2 text-sm text-[#44423E] whitespace-pre-line leading-relaxed">{proj.deliveryNotes}</p>
              )}
              {!isProject && work.monthsWithWork > 0 && work.monthsWithWork < report.reportsCount && (
                <p className={`text-[11px] ${muted} mt-0.5`}>
                  Publicações e fotos registradas nos relatórios de {work.workMonths.join(', ')} ({work.monthsWithWork} de {report.reportsCount} meses).
                </p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                {workItems.map((w) => (
                  <div key={w.label} className="flex items-baseline gap-2">
                    <span className="text-2xl font-semibold text-[#171717]">{formatMetric(w.value)}</span>
                    <span className={`text-xs ${muted}`}>{w.label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {report.milestones.length > 0 && (
            <div className={card} style={{ breakInside: 'avoid' }}>
              <h4 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#171717]">
                <Award className="w-4 h-4 text-[#8A6D36]" /> Marcos conquistados
              </h4>
              <ul className="mt-4 space-y-3">
                {report.milestones.map((m) => (
                  <li key={m.id} className="flex items-start gap-3">
                    <span className="mt-0.5 w-7 h-7 shrink-0 rounded-full bg-[#F6F1E6] border border-[#E9DCC0] flex items-center justify-center">
                      <Award className="w-3.5 h-3.5 text-[#8A6D36]" />
                    </span>
                    <span>
                      <span className="block text-sm font-semibold text-[#171717]">{m.title}</span>
                      <span className={`block text-xs ${muted}`}>{m.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* 4. Pontos de atenção: transparente, com o porquê e o plano */}
      {attention.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5 sm:p-6" style={{ breakInside: 'avoid' }}>
          <h4 className="inline-flex items-center gap-1.5 text-base font-semibold text-[#171717]">
            <Eye className="w-4 h-4 text-amber-700" /> Pontos que estamos acompanhando de perto
          </h4>
          <p className={`text-sm ${muted} mt-1`}>
            Sendo transparentes com você: {attention.length === 1 ? 'este número caiu' : 'estes números caíram'} no período. Veja o que costuma causar isso e o que já estamos fazendo.
          </p>
          <div className="mt-4 space-y-3">
            {attention.map((c) => {
              const guide = ATTENTION_GUIDE[c.key];
              return (
                <div key={c.key} className="rounded-xl border border-amber-200/80 bg-white p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold text-[#171717]">{c.label}</p>
                    <p className="text-sm text-[#44423E]">
                      {c.beforePeriod}: <strong>{c.lowerIsBetter ? `${formatMetric(c.before)}º` : formatMetric(c.before, c.decimals)}</strong>
                      <span className="mx-1.5 text-amber-600">→</span>
                      {c.afterPeriod}: <strong>{c.lowerIsBetter ? `${formatMetric(c.after)}º` : formatMetric(c.after, c.decimals)}</strong>
                    </p>
                  </div>
                  <p className={`mt-2 text-sm ${muted} leading-relaxed`}>
                    <strong className="text-[#44423E]">Por que acontece:</strong> {guide.why}
                  </p>
                  <p className="mt-1 text-sm text-[#44423E] leading-relaxed">
                    <strong className="text-emerald-800">O que vamos fazer:</strong> {guide.plan}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Gráfico mês a mês */}
      {!isProject && activeChartKey && activeDef && (
        <section className={card} style={{ breakInside: 'avoid' }}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h4 className="text-sm font-semibold text-[#171717]">Evolução mês a mês · {activeDef.label}</h4>
            {!isPrint && chartOptions.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {chartOptions.map((k) => {
                  const def = METRIC_DEFS.find((d) => d.key === k)!;
                  const active = k === activeChartKey;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setChartKey(k)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active ? 'border-[#B89B5E] bg-[#F6F1E6] text-[#6E5426]' : 'border-[#E5E2DC] text-[#6B6B6B] hover:border-[#B89B5E]/60'
                      }`}
                    >
                      {def.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="mt-4">
            <GrowthLineChart points={chartPoints} decimals={activeDef.decimals || 0} invert={activeDef.lowerIsBetter} />
          </div>
        </section>
      )}

      {report.transitionMonths.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5" style={{ breakInside: 'avoid' }}>
          <h4 className="text-sm font-semibold text-[#171717]">Por que houve uma queda?</h4>
          <p className={`mt-1 text-xs ${muted} leading-relaxed`}>
            Mudanças grandes no perfil, como categoria, nome, endereço ou uma nova verificação, podem fazer o Google reavaliar o perfil. Nesse período os números
            costumam oscilar e depois voltam a subir. Por isso esses meses aparecem marcados e não entram nas comparações.
          </p>
          <ul className="mt-3 space-y-1.5">
            {report.transitionMonths.map((t) => (
              <li key={t.label} className="text-sm text-[#171717]">
                <strong>{t.label}</strong>
                {t.note ? `: ${t.note}` : ': reorganização do perfil'}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 5. Local Score por pilar */}
      {report.localScorePillars && report.localScorePillars.length > 0 && (
        <section className={card} style={{ breakInside: 'avoid' }}>
          <h4 className="text-sm font-semibold text-[#171717]">Local Score por pilar</h4>
          <div className="mt-4 space-y-3">
            {report.localScorePillars.map((pl) => (
              <div key={pl.label}>
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-[#44423E]">{pl.label}</span>
                  <span className={muted}>
                    {Math.round(pl.before)} → <strong className="text-[#171717]">{Math.round(pl.after)}</strong>/100
                  </span>
                </div>
                <div className="relative mt-1.5 h-2 rounded-full bg-[#F1EEE8] overflow-hidden">
                  <div className="absolute inset-y-0 left-0 rounded-full bg-[#E3D6BA]" style={{ width: `${Math.min(100, pl.before)}%` }} />
                  <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, pl.after)}%`, background: 'linear-gradient(90deg,#C9A45C,#8A6D36)', opacity: 0.9 }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 8. Como vamos seguir: fecha com confiança */}
      <section className={card} style={{ breakInside: 'avoid', background: 'linear-gradient(160deg,#FFFFFF,#F2FAF6)' }}>
        <h4 className="inline-flex items-center gap-1.5 text-base font-semibold text-[#171717]">
          <Compass className="w-4 h-4 text-emerald-700" /> Como vamos seguir
        </h4>
        <p className="mt-2 text-sm text-[#44423E] leading-relaxed">
          {attention.length > 0
            ? `Oscilações fazem parte do caminho de qualquer perfil no Google, e ${wins.length > 0 ? `o seu já mostra ${wins.length === 1 ? 'um ponto de crescimento' : `${wins.length} pontos de crescimento`}` : 'o trabalho de base já está feito'}. A ${agencyName} acompanha seus números todo mês e ajusta o trabalho sempre que algo muda. Você não está sozinho(a) nisso.`
            : `Seu perfil está no caminho certo. A ${agencyName} segue acompanhando seus números todo mês para manter e ampliar esse resultado.`}
        </p>
        {report.agencyPlan && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Plano da {agencyName} · {report.agencyPlan.period}</p>
            <p className="mt-1.5 text-sm text-[#171717] whitespace-pre-line leading-relaxed">{report.agencyPlan.text}</p>
          </div>
        )}
        {report.suggestions.length > 0 && (
          <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            {report.suggestions.map((sg, i) => (
              <div key={sg.id} className="rounded-xl border border-[#EFECE6] bg-white p-4">
                <p className="text-[11px] font-semibold text-emerald-800">{String(i + 1).padStart(2, '0')}</p>
                <p className="mt-1 text-sm font-semibold text-[#171717]">{sg.title}</p>
                <p className={`mt-1 text-xs ${muted}`}>{sg.detail}</p>
              </div>
            ))}
          </div>
        )}
        <p className={`mt-4 text-sm ${muted}`}>Ficou com alguma dúvida sobre esses números? Chame a gente no WhatsApp que explicamos com calma.</p>
      </section>
    </div>
  );
}
