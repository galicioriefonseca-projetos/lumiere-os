/**
 * Jornada de Crescimento do cliente da agência.
 *
 * Função pura: recebe o que o portal já carrega (relatórios publicados, contratos,
 * entregas, aprovações e missões) e monta o resumo de evolução. Nada é estimado:
 * métrica sem dado não entra, e cada número vem de um relatório lançado pela agência.
 */
import type {
  ClientApproval,
  ClientContract,
  ClientDeliverable,
  ClientMission,
  ClientReport,
} from '@/types';

const DAY = 86_400_000;
export const RENEWAL_WINDOW_DAYS = 60;

export type MetricKey =
  | 'calls'
  | 'directionRequests'
  | 'websiteClicks'
  | 'chatClicks'
  | 'bookings'
  | 'totalInteractions'
  | 'peopleViewedProfile'
  | 'searchImpressions'
  | 'mapsImpressions'
  | 'reviewsCount'
  | 'rating'
  | 'rankingPosition'
  | 'localScore';

interface MetricDef {
  key: MetricKey;
  label: string;
  /** "monthly": valor do período (ligações no mês). "level": posição atual (nota, total de avaliações). */
  kind: 'monthly' | 'level';
  /** Menor é melhor (posição no mapa). */
  lowerIsBetter?: boolean;
  decimals?: number;
  /** Entra no índice de crescimento (só métricas de resultado mensal). */
  inIndex?: boolean;
}

export const METRIC_DEFS: MetricDef[] = [
  { key: 'calls', label: 'Ligações pelo Google', kind: 'monthly', inIndex: true },
  { key: 'directionRequests', label: 'Pedidos de rota', kind: 'monthly', inIndex: true },
  { key: 'websiteClicks', label: 'Cliques no site', kind: 'monthly', inIndex: true },
  { key: 'chatClicks', label: 'Mensagens pelo perfil', kind: 'monthly', inIndex: true },
  { key: 'bookings', label: 'Agendamentos pelo perfil', kind: 'monthly', inIndex: true },
  { key: 'totalInteractions', label: 'Interações no perfil', kind: 'monthly', inIndex: true },
  { key: 'peopleViewedProfile', label: 'Pessoas que viram o perfil', kind: 'monthly', inIndex: true },
  { key: 'searchImpressions', label: 'Aparições na Pesquisa', kind: 'monthly' },
  { key: 'mapsImpressions', label: 'Aparições no Maps', kind: 'monthly' },
  { key: 'reviewsCount', label: 'Avaliações no Google', kind: 'level' },
  { key: 'rating', label: 'Nota média', kind: 'level', decimals: 1 },
  { key: 'rankingPosition', label: 'Posição no mapa', kind: 'level', lowerIsBetter: true },
  { key: 'localScore', label: 'Local Score', kind: 'level' },
];

const SUMMABLE: MetricKey[] = ['calls', 'directionRequests', 'websiteClicks', 'chatClicks', 'bookings'];
const INTERACTION_PARTS = ['calls', 'chatClicks', 'bookings', 'directionRequests', 'websiteClicks'] as const;

export interface MetricComparison {
  key: MetricKey;
  label: string;
  before: number;
  after: number;
  beforePeriod: string;
  afterPeriod: string;
  /** Variação percentual (null quando o "antes" é zero). */
  changePct: number | null;
  /** Diferença absoluta. */
  diff: number;
  improved: boolean;
  lowerIsBetter: boolean;
  decimals: number;
}

export interface GrowthMilestone {
  id: string;
  title: string;
  detail: string;
}

export interface GrowthSuggestion {
  id: string;
  title: string;
  detail: string;
}

export interface MonthlyPoint {
  key: string;
  label: string;
  values: Partial<Record<MetricKey, number>>;
  /** Mês de reorganização do perfil: aparece no gráfico, mas não entra nas comparações. */
  transition?: boolean;
  transitionNote?: string;
}

export type ProjectStage = 'before' | 'after' | 'followup';

export interface GrowthReport {
  /** recurring = gestão mensal; project = otimização única (antes e depois). */
  mode: 'recurring' | 'project';
  project: {
    hasBefore: boolean;
    hasAfter: boolean;
    hasFollowup: boolean;
    beforeLabel: string | null;
    afterLabel: string | null;
    /** Resumo do que foi feito, escrito pela agência no relatório "Depois". */
    deliveryNotes: string;
    /** O "depois" disponível é de um mês de reorganização (resultado real vem no próximo relatório). */
    afterIsTransition: boolean;
  } | null;
  /** Perfil criado do zero: o "antes" é zero (o perfil não existia). */
  newProfile: boolean;
  /** Meses de reorganização marcados pela agência. */
  transitionMonths: { label: string; note: string }[];
  /** Mês mais recente deixado fora das comparações por ser de reorganização. */
  excludedTransitionLabel: string | null;
  partnership: {
    startDate: string | null;
    endDate: string | null;
    monthsElapsed: number;
    monthsTotal: number | null;
    progressPct: number | null;
    daysToEnd: number | null;
    status: 'no_contract' | 'open_ended' | 'active' | 'renewal_window' | 'ended';
    contractTitle: string | null;
    monthlyValue: number | null;
  };
  reportsCount: number;
  firstPeriod: string | null;
  lastPeriod: string | null;
  comparisons: MetricComparison[];
  /** Soma dos resultados de todos os meses relatados. */
  totals: Partial<Record<MetricKey, number>>;
  /** Média das variações das métricas de resultado mensal (null se não houver base). */
  growthIndexPct: number | null;
  growthIndexMetrics: string[];
  work: {
    posts: number;
    photos: number;
    reviewsAnswered: number;
    profileUpdates: number;
    deliverablesDone: number;
    approvalsApproved: number;
    agencyMissionsDone: number;
    clientMissionsDone: number;
    clientMissionsPending: number;
    monthsWithWork: number;
    workMonths: string[];
  };
  localScorePillars: { label: string; before: number; after: number }[] | null;
  milestones: GrowthMilestone[];
  suggestions: GrowthSuggestion[];
  series: MonthlyPoint[];
  /** Próximos passos escritos pela agência no relatório mais recente que tiver esse texto. */
  agencyPlan: { period: string; text: string } | null;
  hasData: boolean;
}

/**
 * Explicação honesta e plano de ação para cada indicador que caiu.
 * As causas são as mais comuns (sem afirmar o motivo exato); o plano é o que a agência faz.
 */
export const ATTENTION_GUIDE: Record<MetricKey, { why: string; plan: string }> = {
  calls: {
    why: 'Ligações costumam variar com a época do ano e com quem passa a falar com você por mensagem ou WhatsApp em vez de ligar.',
    plan: 'Vamos reforçar postagens com chamada para ligar e conferir se o telefone está em destaque e certo no perfil.',
  },
  directionRequests: {
    why: 'Pedidos de rota caem em feriados, férias e fim de ano, quando as pessoas circulam menos pela região.',
    plan: 'Vamos atualizar fotos da fachada e do acesso e reforçar o endereço e pontos de referência nas postagens.',
  },
  websiteClicks: {
    why: 'Cliques no site oscilam conforme a procura do mês e quando a pessoa já resolve tudo pelo próprio perfil, ligando ou mandando mensagem.',
    plan: 'Vamos incluir o link do site nas postagens certas e conferir se o site abre rápido no celular.',
  },
  chatClicks: {
    why: 'Mensagens pelo perfil acompanham a procura do mês e a rapidez das respostas, que o Google leva em conta.',
    plan: 'Vamos revisar o recurso de mensagens e combinar com você uma forma de responder mais rápido.',
  },
  bookings: {
    why: 'Agendamentos variam com a agenda do mês e com a época do ano.',
    plan: 'Vamos destacar o botão de agendamento nas postagens e conferir se o link de agendamento está funcionando.',
  },
  totalInteractions: {
    why: 'As interações somam ligações, rotas, mensagens e cliques; quando a procura do mês diminui, elas caem juntas.',
    plan: 'Vamos manter a frequência de postagens, fotos novas e respostas às avaliações, que ajudam o Google a mostrar mais o seu perfil.',
  },
  peopleViewedProfile: {
    why: 'A procura no Google muda ao longo do ano, e o próprio Google muda com frequência a forma de mostrar os resultados.',
    plan: 'Vamos seguir com postagens frequentes, fotos novas e respostas às avaliações, que são sinais que o Google usa para mostrar o perfil.',
  },
  searchImpressions: {
    why: 'As aparições na Pesquisa acompanham quantas pessoas procuram o seu tipo de serviço no mês e as mudanças do Google.',
    plan: 'Vamos revisar as palavras usadas na descrição, nos serviços e nas postagens para aparecer em mais buscas.',
  },
  mapsImpressions: {
    why: 'As aparições no Maps mudam conforme o local de onde a pessoa pesquisa e a atividade dos concorrentes próximos.',
    plan: 'Vamos reforçar categorias, serviços e fotos do local, e manter o perfil sempre atualizado.',
  },
  reviewsCount: {
    why: 'O Google às vezes remove avaliações que considera fora das regras dele, mesmo que sejam verdadeiras.',
    plan: 'Vamos incentivar avaliações novas com a ferramenta de pedir avaliações e responder todas elas.',
  },
  rating: {
    why: 'Uma ou duas avaliações mais baixas já mexem na média, principalmente quando há poucas avaliações.',
    plan: 'Vamos responder cada avaliação com cuidado e incentivar quem foi bem atendido a avaliar também.',
  },
  rankingPosition: {
    why: 'A posição no mapa muda conforme o ponto de onde a pessoa pesquisa e o que os concorrentes estão fazendo.',
    plan: 'Vamos reforçar palavras-chave, categorias e a frequência de postagens para recuperar e subir posições.',
  },
  localScore: {
    why: 'O Local Score reúne vários pontos do perfil; uma mudança em um deles já altera a nota.',
    plan: 'Vamos atacar primeiro o pilar com a menor nota e acompanhar a melhora no próximo relatório.',
  },
};

const MONTHS_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Converte "YYYY-MM-DD" em data local; textos como "Indeterminado" viram null. */
export function parseYmd(value: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toYmd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Soma meses a uma data YYYY-MM-DD (usado para "contrato de 12 meses"). */
export function addMonthsYmd(ymd: string, months: number): string | null {
  const d = parseYmd(ymd);
  if (!d) return null;
  const target = new Date(d.getFullYear(), d.getMonth() + months, d.getDate());
  // Dia 31 em mês curto: termina no último dia do mês certo
  if (target.getDate() !== d.getDate()) {
    target.setDate(0);
    return toYmd(target);
  }
  target.setDate(target.getDate() - 1);
  return toYmd(target);
}

function monthsBetween(a: Date, b: Date): number {
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months -= 1;
  return Math.max(0, months);
}

/** Chave do mês do relatório (YYYY-MM) para ordenar e não contar o mesmo mês duas vezes. */
function reportMonthKey(r: ClientReport): string {
  if (r.periodKey && /^\d{4}-\d{2}/.test(r.periodKey)) return r.periodKey.slice(0, 7);
  if (r.year && r.month) return `${r.year}-${String(r.month).padStart(2, '0')}`;
  const start = parseYmd(r.startDate) || parseYmd(r.endDate);
  if (start) return toYmd(start).slice(0, 7);
  const t = r.publishedAt || r.createdAt;
  if (t) {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return '0000-00';
}

function monthLabel(key: string, fallback?: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return fallback || key;
  return `${MONTHS_PT[Number(m[2]) - 1]}/${m[1].slice(2)}`;
}

function metricValue(r: ClientReport, key: MetricKey): number | null {
  const g = r.gmbMetrics || {};
  const ls = r.localScoreMetrics || null;
  switch (key) {
    case 'localScore':
      return ls ? num(ls.score) : null;
    case 'reviewsCount':
      return num(g.reviewsCount) ?? (ls ? num(ls.reviews?.count) : null);
    case 'rating':
      return num(g.rating) ?? (ls ? num(ls.reviews?.rating) : null);
    case 'rankingPosition': {
      // Só a posição lançada no relatório do Google; a do Local Score mede outra busca e não é comparável
      const v = num(g.rankingPosition);
      return v && v > 0 ? v : null;
    }
    case 'totalInteractions': {
      // Mesma regra do Google e da aba Relatórios: soma de ligações, mensagens, agendamentos, rotas e cliques no site
      const parts = INTERACTION_PARTS.map((k) => num((g as Record<string, unknown>)[k]));
      if (parts.some((v) => v !== null)) return parts.reduce<number>((sum, v) => sum + (v || 0), 0);
      const stored = num(g.totalInteractions);
      return stored && stored > 0 ? stored : null;
    }
    case 'peopleViewedProfile': {
      const stored = num(g.peopleViewedProfile);
      if (stored && stored > 0) return stored;
      const impressions = (num(g.searchImpressions) || 0) + (num(g.mapsImpressions) || 0);
      if (impressions > 0) return impressions;
      const pb = g.platformBreakdown;
      const fromDevices = pb ? [pb.searchMobile, pb.mapsMobile, pb.searchDesktop, pb.mapsDesktop].reduce((sum, d) => sum + (num(d?.count) || 0), 0) : 0;
      return fromDevices > 0 ? fromDevices : null;
    }
    case 'searchImpressions':
    case 'mapsImpressions': {
      // Zero aqui é campo não preenchido (um perfil com rotas e ligações não tem zero visualizações)
      const v = num((g as Record<string, unknown>)[key]);
      return v && v > 0 ? v : null;
    }
    default:
      return num((g as Record<string, unknown>)[key]);
  }
}

function pickContract(contracts: ClientContract[]): ClientContract | null {
  const valid = (contracts || []).filter((c) => c && c.status !== 'canceled');
  if (!valid.length) return null;
  const rank = (c: ClientContract) => (c.status === 'active' || c.status === 'signed' ? 1 : 0);
  return [...valid].sort((a, b) => {
    const r = rank(b) - rank(a);
    if (r !== 0) return r;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  })[0];
}

function contractEnd(c: ClientContract): Date | null {
  const end = parseYmd(c.endDate);
  if (end) return end;
  const months = num(c.durationMonths);
  if (months && c.startDate) {
    const ymd = addMonthsYmd(c.startDate, months);
    return ymd ? parseYmd(ymd) : null;
  }
  return null;
}

export interface GrowthInput {
  reports: ClientReport[];
  contracts?: ClientContract[];
  deliverables?: ClientDeliverable[];
  approvals?: ClientApproval[];
  missions?: ClientMission[];
  now?: Date;
}

export function buildGrowthReport(input: GrowthInput): GrowthReport {
  const now = input.now || new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  // 1) Um relatório por mês (o mais recente daquele mês), do mais antigo ao mais novo
  const byMonth = new Map<string, ClientReport>();
  for (const r of input.reports || []) {
    if (!r || (r.status && r.status !== 'published')) continue;
    const key = reportMonthKey(r);
    const prev = byMonth.get(key);
    if (!prev || (r.updatedAt || r.createdAt || 0) >= (prev.updatedAt || prev.createdAt || 0)) {
      // Mantém os dados do mês somando o que faltar no outro relatório (ex.: um GMN e um Local Score)
      byMonth.set(key, prev ? mergeReports(prev, r) : r);
    } else {
      byMonth.set(key, mergeReports(r, prev));
    }
  }
  const months = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b));

  // Projeto de otimização única: relatórios marcados como Antes / Depois / Acompanhamento
  const published = (input.reports || []).filter((r) => r && (!r.status || r.status === 'published'));
  const byTime = (a: ClientReport, b: ClientReport) => (a.updatedAt || a.createdAt || 0) - (b.updatedAt || b.createdAt || 0);
  const mergeStage = (stage: ProjectStage) => {
    const list = published.filter((r) => r.projectStage === stage).sort(byTime);
    if (!list.length) return null;
    if (stage === 'followup') {
      // vários acompanhamentos: fica o mês mais recente (juntando os relatórios daquele mês)
      const lastKey = list.map(reportMonthKey).sort().pop();
      return list.filter((r) => reportMonthKey(r) === lastKey).reduce((acc, r) => mergeReports(acc, r));
    }
    return list.reduce((acc, r) => mergeReports(acc, r));
  };
  const stageBefore = mergeStage('before');
  const stageAfter = mergeStage('after');
  const stageFollowup = mergeStage('followup');
  const contractForMode = pickContract(input.contracts || []);
  const mode: GrowthReport['mode'] =
    contractForMode?.contractType === 'project' || published.some((r) => r.projectStage) ? 'project' : 'recurring';
  const newProfile = Boolean((input.contracts || []).some((c) => c && c.status !== 'canceled' && c.newProfile));

  // 2) Série mensal
  const series: MonthlyPoint[] = months.map(([key, r]) => {
    const values: Partial<Record<MetricKey, number>> = {};
    for (const def of METRIC_DEFS) {
      const v = metricValue(r, def.key);
      if (v !== null) values[def.key] = v;
    }
    const monthReports = published.filter((x) => reportMonthKey(x) === key);
    const flagged = monthReports.find((x) => x.transitionMonth);
    return {
      key,
      label: monthLabel(key, r.period),
      values,
      ...(flagged ? { transition: true, transitionNote: String(flagged.transitionNote || '').trim() } : {}),
    };
  });

  // 3) Antes x agora: para cada métrica, o primeiro e o último mês que têm o dado.
  //    No projeto: o relatório "Antes" contra o "Depois" (ou o acompanhamento mais recente).
  const comparisons: MetricComparison[] = [];
  const stageEnd = stageFollowup || stageAfter;
  const stagePoint = (r: ClientReport | null, label: string): MonthlyPoint | null => {
    if (!r) return null;
    const values: Partial<Record<MetricKey, number>> = {};
    for (const def of METRIC_DEFS) {
      const v = metricValue(r, def.key);
      if (v !== null) values[def.key] = v;
    }
    return { key: label, label, values };
  };
  // Perfil criado do zero: o "antes" é zero em tudo que se mede (o perfil não existia)
  const zeroPoint: MonthlyPoint = {
    key: 'antes',
    label: 'Antes (não existia)',
    values: { calls: 0, directionRequests: 0, websiteClicks: 0, chatClicks: 0, bookings: 0, totalInteractions: 0, peopleViewedProfile: 0, searchImpressions: 0, mapsImpressions: 0, reviewsCount: 0 },
  };
  const pairStart = mode === 'project' ? (newProfile && !stageBefore ? zeroPoint : stagePoint(stageBefore, 'Antes')) : null;
  const pairEnd = mode === 'project' ? stagePoint(stageEnd, stageFollowup ? `Acompanhamento (${monthLabel(reportMonthKey(stageFollowup))})` : 'Depois') : null;
  // Gestão mensal: meses de reorganização ficam fora (a queda é esperada e passageira)
  const comparableSeries = series.filter((p) => !p.transition);
  const lastPoint = series[series.length - 1];
  const excludedTransitionLabel = mode === 'recurring' && lastPoint?.transition ? lastPoint.label : null;
  const recurringBase = newProfile && mode === 'recurring' ? [zeroPoint, ...comparableSeries] : comparableSeries;
  for (const def of METRIC_DEFS) {
    const points =
      pairStart && pairEnd
        ? [pairStart, pairEnd].filter((p) => p.values[def.key] !== undefined)
        : recurringBase.filter((p) => p.values[def.key] !== undefined);
    if (points.length < 2) continue;
    const first = points[0];
    const last = points[points.length - 1];
    const before = first.values[def.key] as number;
    const after = last.values[def.key] as number;
    if (before === 0 && after === 0) continue; // nada a comparar (ex.: agendamentos 0 → 0)
    if (first === zeroPoint && def.key === 'rating') continue;
    const diff = after - before;
    const changePct = before !== 0 ? Number((((after - before) / Math.abs(before)) * 100).toFixed(1)) : null;
    const improved = def.lowerIsBetter ? after < before : after > before;
    comparisons.push({
      key: def.key,
      label: def.label,
      before,
      after,
      beforePeriod: first.label,
      afterPeriod: last.label,
      changePct,
      diff,
      improved,
      lowerIsBetter: Boolean(def.lowerIsBetter),
      decimals: def.decimals || 0,
    });
  }

  // 4) Índice de crescimento: média das variações das métricas de resultado mensal com base > 0
  const indexParts = comparisons.filter(
    (c) => METRIC_DEFS.find((d) => d.key === c.key)?.inIndex && c.before > 0 && c.changePct !== null
  );
  const growthIndexPct = indexParts.length
    ? Number((indexParts.reduce((s, c) => s + (c.changePct as number), 0) / indexParts.length).toFixed(1))
    : null;

  // 5) Totais acumulados (soma dos meses relatados)
  const totals: Partial<Record<MetricKey, number>> = {};
  for (const key of SUMMABLE) {
    const vals = series.map((p) => p.values[key]).filter((v): v is number => typeof v === 'number');
    if (vals.length) totals[key] = vals.reduce((s, v) => s + v, 0);
  }

  // 6) Trabalho entregue
  const work = {
    posts: 0,
    photos: 0,
    reviewsAnswered: 0,
    profileUpdates: 0,
    deliverablesDone: (input.deliverables || []).filter((d) => d.status === 'completed' && (!d.dueDate || d.dueDate <= toYmd(new Date()))).length,
    approvalsApproved: (input.approvals || []).filter((a) => a.status === 'approved').length,
    agencyMissionsDone: 0,
    clientMissionsDone: 0,
    clientMissionsPending: 0,
    /** Meses relatados que trazem o trabalho feito (publicações, fotos…). */
    monthsWithWork: 0,
    workMonths: [] as string[],
  };
  for (const [key, r] of months) {
    const w = r.workDone || {};
    if ([w.posts, w.photos, w.reviewsAnswered, w.profileUpdates].some((v) => (num(v) || 0) > 0)) {
      work.monthsWithWork += 1;
      work.workMonths.push(monthLabel(key, r.period));
    }
    work.posts += num(r.workDone?.posts) || 0;
    work.photos += num(r.workDone?.photos) || 0;
    work.reviewsAnswered += num(r.workDone?.reviewsAnswered) || 0;
    work.profileUpdates += num(r.workDone?.profileUpdates) || 0;
  }
  for (const m of input.missions || []) {
    const isClient = m.owner === 'client' || m.owner === 'both';
    if (m.status === 'done') {
      if (m.owner === 'agency' || (m.owner === 'both' && m.doneBy === 'agency')) work.agencyMissionsDone += 1;
      else work.clientMissionsDone += 1;
    } else if (isClient) {
      work.clientMissionsPending += 1;
    }
  }

  // 7) Pilares do Local Score (primeiro x último relatório com Local Score)
  const lsMonths = months.filter(([, r]) => r.localScoreMetrics?.pillars);
  let localScorePillars: GrowthReport['localScorePillars'] = null;
  if (lsMonths.length >= 1) {
    const firstP = lsMonths[0][1].localScoreMetrics!.pillars;
    const lastP = lsMonths[lsMonths.length - 1][1].localScoreMetrics!.pillars;
    const labels: Record<string, string> = {
      reputation: 'Reputação',
      optimization: 'Otimização',
      media: 'Fotos e vídeos',
      registry: 'Cadastros',
    };
    localScorePillars = (Object.keys(labels) as Array<keyof typeof firstP>)
      .filter((k) => num(lastP?.[k]) !== null)
      .map((k) => ({ label: labels[k], before: num(firstP?.[k]) ?? 0, after: num(lastP?.[k]) ?? 0 }));
  }

  // 8) Parceria e contrato
  const contract = pickContract(input.contracts || []);
  const contractStart = contract ? parseYmd(contract.startDate) : null;
  const firstReportMonth = months.length ? parseYmd(`${months[0][0]}-01`) : null;
  // Projeto: começa no início do contrato (o relatório "Antes" costuma ser do mês anterior)
  const start = mode === 'project' && contractStart ? contractStart :
    contractStart && firstReportMonth
      ? (contractStart < firstReportMonth ? contractStart : firstReportMonth)
      : contractStart || firstReportMonth;
  const end = contract ? contractEnd(contract) : null;
  const monthsElapsed = start ? monthsBetween(start, today) : 0;
  const monthsTotal = contractStart && end ? Math.max(1, monthsBetween(contractStart, new Date(end.getTime() + DAY))) : null;
  const daysToEnd = end ? Math.round((end.getTime() - today.getTime()) / DAY) : null;
  let status: GrowthReport['partnership']['status'] = 'no_contract';
  if (contract) {
    if (!end) status = 'open_ended';
    else if (daysToEnd !== null && daysToEnd < 0) status = 'ended';
    else if (daysToEnd !== null && daysToEnd <= RENEWAL_WINDOW_DAYS) status = 'renewal_window';
    else status = 'active';
  }
  const progressPct =
    contractStart && end
      ? Math.max(0, Math.min(100, Math.round(((today.getTime() - contractStart.getTime()) / (end.getTime() - contractStart.getTime() || 1)) * 100)))
      : null;

  // 9) Marcos conquistados (só com dado real)
  const milestones: GrowthMilestone[] = [];
  const cmp = (k: MetricKey) => comparisons.find((c) => c.key === k);
  for (const m of mode === 'project' ? [] : [24, 12, 6, 3]) {
    if (monthsElapsed >= m) {
      milestones.push({
        id: `months_${m}`,
        title: m >= 12 ? `${m / 12} ${m === 12 ? 'ano' : 'anos'} de parceria` : `${m} meses de parceria`,
        detail: `Trabalhando juntos desde ${start ? start.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : ''}.`,
      });
      break;
    }
  }
  if (newProfile) {
    milestones.unshift({
      id: 'new_profile',
      title: 'Perfil criado do zero',
      detail: start ? `A empresa passou a existir no Google em ${start.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}.` : 'A empresa passou a existir no Google com a nossa parceria.',
    });
  }
  // Reorganização: o mês seguinte superou o mês anterior à mudança
  for (let i = 1; i < series.length - 1; i += 1) {
    if (!series[i].transition) continue;
    const beforeT = series[i - 1].values.totalInteractions;
    const afterT = series.slice(i + 1).find((p) => !p.transition)?.values.totalInteractions;
    if (typeof beforeT === 'number' && typeof afterT === 'number' && afterT > beforeT) {
      milestones.push({
        id: `recovered_${series[i].key}`,
        title: 'Voltou mais forte depois da reorganização',
        detail: `Interações: ${beforeT} antes da mudança, ${series[i].values.totalInteractions ?? '—'} no mês da reorganização (${series[i].label}) e ${afterT} depois.`,
      });
      break;
    }
  }
  const reviews = cmp('reviewsCount');
  if (reviews) {
    const crossed = [1000, 500, 300, 200, 100, 50].find((t) => reviews.before < t && reviews.after >= t);
    if (crossed && reviews.before === 0) {
      milestones.push({ id: `reviews_first_${crossed}`, title: `Primeiras ${reviews.after} avaliações`, detail: 'Começou do zero e já tem avaliações de clientes reais.' });
    } else if (crossed) {
      milestones.push({ id: `reviews_${crossed}`, title: `${crossed} avaliações no Google`, detail: mode === 'project' ? `Eram ${reviews.before} antes da otimização; agora são ${reviews.after}.` : `Eram ${reviews.before} em ${reviews.beforePeriod}; agora são ${reviews.after}.` });
    } else if (reviews.diff > 0 && reviews.before === 0) {
      milestones.push({ id: 'reviews_first', title: `Primeiras ${reviews.after} avaliações`, detail: 'Começou do zero e já tem avaliações de clientes reais.' });
    } else if (reviews.diff > 0) {
      milestones.push({ id: 'reviews_growth', title: `+${reviews.diff} avaliações`, detail: mode === 'project' ? `De ${reviews.before} para ${reviews.after}.` : `De ${reviews.before} para ${reviews.after} desde ${reviews.beforePeriod}.` });
    }
  }
  const rating = cmp('rating');
  if (rating && rating.after >= 4.8 && rating.before < 4.8) {
    milestones.push({ id: 'rating_48', title: `Nota ${formatMetric(rating.after, 1)} no Google`, detail: `Subiu de ${formatMetric(rating.before, 1)} para ${formatMetric(rating.after, 1)}.` });
  }
  const rank = cmp('rankingPosition');
  if (rank && rank.after <= 3 && rank.before > 3) {
    milestones.push({ id: 'rank_top3', title: `Top ${rank.after} no mapa`, detail: `Saiu da posição ${rank.before} para a ${rank.after}.` });
  }
  const ls = cmp('localScore');
  if (ls && ls.diff >= 10) {
    milestones.push({ id: 'localscore_up', title: `Local Score +${Math.round(ls.diff)} pontos`, detail: `De ${Math.round(ls.before)} para ${Math.round(ls.after)}.` });
  }
  const calls = cmp('calls');
  if (calls && calls.before > 0 && calls.after >= calls.before * 2) {
    milestones.push({ id: 'calls_x2', title: 'Ligações dobraram', detail: `De ${calls.before} para ${calls.after} por mês.` });
  }
  const clientMissions = (input.missions || []).filter((m) => m.owner === 'client' || m.owner === 'both');
  if (clientMissions.length >= 3 && clientMissions.every((m) => m.status === 'done')) {
    milestones.push({ id: 'missions_all', title: 'Todas as missões concluídas', detail: 'Você fez a sua parte em todas as tarefas combinadas.' });
  }

  // 10) Próximo capítulo: o que trabalhar a seguir, a partir dos próprios dados
  const suggestions: GrowthSuggestion[] = [];
  if (localScorePillars?.length) {
    const weakest = [...localScorePillars].sort((a, b) => a.after - b.after)[0];
    if (weakest && weakest.after < 80) {
      suggestions.push({ id: 'pillar', title: `Fortalecer ${weakest.label.toLowerCase()}`, detail: `É o pilar mais baixo do Local Score hoje (${Math.round(weakest.after)}/100).` });
    }
  }
  const afterIsTransitionFlag = Boolean(mode === 'project' && !stageFollowup && stageAfter && (stageAfter.transitionMonth || series.find((p) => p.key === reportMonthKey(stageAfter))?.transition));
  const dropped = afterIsTransitionFlag ? undefined : comparisons
    .filter((c) => METRIC_DEFS.find((d) => d.key === c.key)?.kind === 'monthly' && !c.improved && c.changePct !== null && c.changePct <= -10)
    .sort((a, b) => (a.changePct as number) - (b.changePct as number))[0];
  if (dropped) {
    suggestions.push({ id: `recover_${dropped.key}`, title: `Recuperar ${dropped.label.toLowerCase()}`, detail: `Caiu ${formatMetric(Math.abs(dropped.changePct as number), 0)}% entre ${dropped.beforePeriod} e ${dropped.afterPeriod}.` });
  }
  if (work.clientMissionsPending > 0) {
    suggestions.push({ id: 'missions', title: `Concluir ${work.clientMissionsPending} ${work.clientMissionsPending === 1 ? 'missão' : 'missões'} da sua parte`, detail: 'Cada missão feita acelera o resultado do trabalho da agência.' });
  }
  if (rank && rank.after > 3) {
    suggestions.push({ id: 'rank', title: 'Chegar ao top 3 do mapa', detail: `Hoje a posição é ${rank.after}. O top 3 concentra a maior parte dos cliques.` });
  }

  if (mode === 'project' && stageAfter && !stageFollowup) {
    suggestions.unshift(
      afterIsTransitionFlag
        ? {
            id: 'followup',
            title: 'Ver o resultado no próximo relatório',
            detail: 'O mês da entrega teve a reorganização do perfil. O relatório de acompanhamento do mês seguinte mostra o efeito real da otimização.',
          }
        : {
            id: 'followup',
            title: 'Medir de novo em 60 a 90 dias',
            detail: 'Um relatório de acompanhamento mostra como o perfil continuou depois da entrega da otimização.',
          }
    );
  }

  return {
    mode,
    project:
      mode === 'project'
        ? {
            hasBefore: Boolean(stageBefore),
            hasAfter: Boolean(stageAfter),
            hasFollowup: Boolean(stageFollowup),
            beforeLabel: stageBefore ? monthLabel(reportMonthKey(stageBefore), stageBefore.period) : null,
            afterLabel: stageEnd ? monthLabel(reportMonthKey(stageEnd), stageEnd.period) : null,
            deliveryNotes: String(stageAfter?.workDone?.notes || '').trim(),
            afterIsTransition: afterIsTransitionFlag,
          }
        : null,
    newProfile,
    transitionMonths: series.filter((p) => p.transition).map((p) => ({ label: p.label, note: p.transitionNote || '' })),
    excludedTransitionLabel,
    partnership: {
      startDate: start ? toYmd(start) : null,
      endDate: end ? toYmd(end) : null,
      monthsElapsed,
      monthsTotal,
      progressPct,
      daysToEnd,
      status,
      contractTitle: contract?.title || null,
      monthlyValue: contract ? num(contract.monthlyValue) : null,
    },
    reportsCount: months.length,
    firstPeriod: series[0]?.label || null,
    lastPeriod: series[series.length - 1]?.label || null,
    comparisons,
    totals,
    growthIndexPct,
    growthIndexMetrics: indexParts.map((c) => c.label),
    work,
    localScorePillars,
    milestones,
    suggestions: suggestions.slice(0, 3),
    series,
    agencyPlan: (() => {
      for (let i = months.length - 1; i >= 0; i--) {
        const text = String(months[i][1].nextSteps || '').trim();
        if (text) return { period: series[i]?.label || months[i][1].period || '', text };
      }
      return null;
    })(),
    hasData: months.length > 0,
  };
}

/** Junta dois relatórios do mesmo mês: o mais novo manda, o outro completa o que faltar. */
function mergeReports(older: ClientReport, newer: ClientReport): ClientReport {
  return {
    ...older,
    ...newer,
    gmbMetrics: { ...(older.gmbMetrics || {}), ...(newer.gmbMetrics || {}) },
    localScoreMetrics: newer.localScoreMetrics || older.localScoreMetrics || null,
    workDone: {
      posts: (num(older.workDone?.posts) || 0) + (num(newer.workDone?.posts) || 0),
      photos: (num(older.workDone?.photos) || 0) + (num(newer.workDone?.photos) || 0),
      reviewsAnswered: (num(older.workDone?.reviewsAnswered) || 0) + (num(newer.workDone?.reviewsAnswered) || 0),
      profileUpdates: (num(older.workDone?.profileUpdates) || 0) + (num(newer.workDone?.profileUpdates) || 0),
      notes: newer.workDone?.notes || older.workDone?.notes || '',
    },
  };
}

export function formatMetric(value: number, decimals = 0): string {
  return value.toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
