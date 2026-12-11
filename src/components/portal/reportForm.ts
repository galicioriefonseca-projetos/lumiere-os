import type { ClientReport } from '@/types';

/**
 * Estado e regras do formulário de relatório do Portal do Cliente.
 * O relatório de DESEMPENHO segue os números do painel "Desempenho" do Perfil da Empresa no Google.
 * Posição no ranking e palavra-chave auditada ficam no relatório LocalScore.
 */

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export function periodLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return '';
  return `${MONTHS[m - 1]} / ${y}`;
}

/** Relatórios normalmente são do mês que acabou de fechar. */
export function defaultPeriodInput(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export type ReportType = 'google_meu_negocio' | 'general' | 'meta_ads' | 'local_score';
type Num = number | '';

export interface ReportFormState {
  title: string;
  clientId: string;
  clientName: string;
  clientEmail: string;
  period: string;
  periodInput: string;
  summary: string;
  reportType: ReportType;
  // Tráfego pago / geral
  leads: number;
  reach: number;
  conversions: number;
  investment: number;
  revenue: number;
  roas: number;
  // Interações no perfil
  calls: Num;
  chatClicks: Num;
  bookings: Num;
  directionRequests: Num;
  websiteClicks: Num;
  // Quem viu o perfil
  peopleViewedProfile: Num;
  searchMobile: Num;
  mapsMobile: Num;
  searchDesktop: Num;
  mapsDesktop: Num;
  // Pesquisas (uma por linha: "termo: quantidade")
  topKeywordsStr: string;
  // Reputação (opcional)
  rating: Num;
  reviewsCount: Num;
  newReviews: Num;
  // Trabalho da agência no mês
  workPosts: Num;
  workPhotos: Num;
  workReviewsAnswered: Num;
  workProfileUpdates: Num;
  workNotes: string;
  nextSteps: string;
  /** Otimização única: '' = relatório mensal normal. */
  projectStage: '' | 'before' | 'after' | 'followup';
  /** Mês de reorganização do perfil (queda esperada). */
  transitionMonth: boolean;
  transitionNote: string;
  externalUrl: string;
  status: string;
}

export function emptyReportForm(overrides: Partial<ReportFormState> = {}): ReportFormState {
  const periodInput = overrides.periodInput || defaultPeriodInput();
  return {
    title: '',
    clientId: '',
    clientName: '',
    clientEmail: '',
    period: periodLabel(periodInput),
    periodInput,
    summary: '',
    reportType: 'google_meu_negocio',
    leads: 0,
    reach: 0,
    conversions: 0,
    investment: 0,
    revenue: 0,
    roas: 0,
    calls: '',
    chatClicks: '',
    bookings: '',
    directionRequests: '',
    websiteClicks: '',
    peopleViewedProfile: '',
    searchMobile: '',
    mapsMobile: '',
    searchDesktop: '',
    mapsDesktop: '',
    topKeywordsStr: '',
    rating: '',
    reviewsCount: '',
    newReviews: '',
    workPosts: '',
    workPhotos: '',
    workReviewsAnswered: '',
    workProfileUpdates: '',
    workNotes: '',
    nextSteps: '',
    projectStage: '',
    transitionMonth: false,
    transitionNote: '',
    externalUrl: '',
    status: 'published',
    ...overrides,
  };
}

const n = (v: Num | undefined | null) => (v === '' || v == null || !Number.isFinite(Number(v)) ? 0 : Number(v));
const opt = (v: unknown): Num => (v === undefined || v === null || v === '' ? '' : Number(v));

export function interactionsOf(f: Pick<ReportFormState, 'calls' | 'chatClicks' | 'bookings' | 'directionRequests' | 'websiteClicks'>) {
  return n(f.calls) + n(f.chatClicks) + n(f.bookings) + n(f.directionRequests) + n(f.websiteClicks);
}

/** "termo: 120" por linha (ou separados por vírgula). Quantidade é opcional. */
export function parseKeywords(str: string): Array<{ keyword: string; count?: number }> {
  return str
    .split(/\n|,(?![^:]*\d\s*$)/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^(.*?)[\s:–-]+(\d[\d.]*)\s*$/);
      if (m) return { keyword: m[1].trim(), count: Number(m[2].replace(/\./g, '')) };
      return { keyword: line };
    })
    .filter((k) => k.keyword.length > 0)
    .slice(0, 20);
}

export function formatKeywords(list: unknown): string {
  if (!Array.isArray(list)) return '';
  return list
    .map((k) => (typeof k === 'string' ? k : k?.keyword ? `${k.keyword}${k.count ? `: ${k.count}` : ''}` : ''))
    .filter(Boolean)
    .join('\n');
}

function breakdown(f: ReportFormState) {
  const parts = {
    searchMobile: n(f.searchMobile),
    mapsMobile: n(f.mapsMobile),
    searchDesktop: n(f.searchDesktop),
    mapsDesktop: n(f.mapsDesktop),
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  if (total === 0) return undefined;
  const pct = (v: number) => Math.round((v / total) * 100);
  return {
    searchMobile: { count: parts.searchMobile, percentage: pct(parts.searchMobile) },
    mapsMobile: { count: parts.mapsMobile, percentage: pct(parts.mapsMobile) },
    searchDesktop: { count: parts.searchDesktop, percentage: pct(parts.searchDesktop) },
    mapsDesktop: { count: parts.mapsDesktop, percentage: pct(parts.mapsDesktop) },
  };
}

export function buildGmbMetrics(f: ReportFormState) {
  const bd = breakdown(f);
  return {
    totalInteractions: interactionsOf(f),
    calls: n(f.calls),
    chatClicks: n(f.chatClicks),
    bookings: n(f.bookings),
    directionRequests: n(f.directionRequests),
    websiteClicks: n(f.websiteClicks),
    peopleViewedProfile: n(f.peopleViewedProfile),
    // Pesquisa x Maps (somando celular e computador), para os gráficos existentes.
    searchImpressions: n(f.searchMobile) + n(f.searchDesktop),
    mapsImpressions: n(f.mapsMobile) + n(f.mapsDesktop),
    ...(bd ? { platformBreakdown: bd } : {}),
    topKeywords: parseKeywords(f.topKeywordsStr),
    ...(f.rating !== '' ? { rating: n(f.rating) } : {}),
    ...(f.reviewsCount !== '' ? { reviewsCount: n(f.reviewsCount) } : {}),
    ...(f.newReviews !== '' ? { newReviews: n(f.newReviews) } : {}),
  };
}

export function buildWorkDone(f: ReportFormState) {
  const w = {
    posts: n(f.workPosts),
    photos: n(f.workPhotos),
    reviewsAnswered: n(f.workReviewsAnswered),
    profileUpdates: n(f.workProfileUpdates),
    notes: f.workNotes.trim(),
  };
  const empty = !w.posts && !w.photos && !w.reviewsAnswered && !w.profileUpdates && !w.notes;
  return empty ? undefined : w;
}

export function reportToForm(rep: ClientReport): ReportFormState {
  const g = rep.gmbMetrics || {};
  const bd = g.platformBreakdown || {};
  const periodInput = rep.periodKey || defaultPeriodInput();
  return emptyReportForm({
    title: rep.title,
    clientId: rep.clientId || '',
    clientName: rep.clientName,
    clientEmail: rep.clientEmail || '',
    period: rep.period,
    periodInput,
    summary: rep.summary || '',
    reportType: (rep.reportType as ReportType) || (rep.gmbMetrics ? 'google_meu_negocio' : 'general'),
    leads: rep.metrics?.leads || 0,
    reach: rep.metrics?.reach || 0,
    conversions: rep.metrics?.conversions || 0,
    investment: rep.metrics?.investment || 0,
    revenue: rep.metrics?.revenue || 0,
    roas: rep.metrics?.roas || 0,
    calls: opt(g.calls),
    chatClicks: opt(g.chatClicks),
    bookings: opt(g.bookings),
    directionRequests: opt(g.directionRequests),
    websiteClicks: opt(g.websiteClicks),
    peopleViewedProfile: opt(g.peopleViewedProfile),
    searchMobile: opt(bd.searchMobile?.count),
    mapsMobile: opt(bd.mapsMobile?.count),
    searchDesktop: opt(bd.searchDesktop?.count),
    mapsDesktop: opt(bd.mapsDesktop?.count),
    topKeywordsStr: formatKeywords(g.topKeywords),
    rating: opt(g.rating),
    reviewsCount: opt(g.reviewsCount),
    newReviews: opt(g.newReviews),
    workPosts: opt(rep.workDone?.posts),
    workPhotos: opt(rep.workDone?.photos),
    workReviewsAnswered: opt(rep.workDone?.reviewsAnswered),
    workProfileUpdates: opt(rep.workDone?.profileUpdates),
    workNotes: rep.workDone?.notes || '',
    nextSteps: rep.nextSteps || '',
    projectStage: rep.projectStage || '',
    transitionMonth: Boolean(rep.transitionMonth),
    transitionNote: rep.transitionNote || '',
    externalUrl: rep.externalUrl || '',
    status: rep.status,
  });
}

/** Relatório de desempenho imediatamente anterior do mesmo cliente. */
export function findPreviousReport(reports: ClientReport[], clientId: string, periodInput: string, excludeId?: string) {
  return reports
    .filter(
      (r) =>
        r.id !== excludeId &&
        r.clientId === clientId &&
        r.gmbMetrics &&
        r.reportType !== 'local_score' &&
        (r.periodKey || '') < periodInput
    )
    .sort((a, b) => String(b.periodKey || '').localeCompare(String(a.periodKey || '')))[0];
}

export function variation(current: number, previous?: number): number | null {
  if (previous === undefined || previous === null || !Number.isFinite(previous) || previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/** Resumo sugerido só com os números digitados (nada inventado). */
export function suggestSummary(f: ReportFormState, prev?: ClientReport): string {
  const total = interactionsOf(f);
  const pg = prev?.gmbMetrics;
  const prevTotal = pg
    ? pg.totalInteractions ||
      Number(pg.calls || 0) + Number(pg.chatClicks || 0) + Number(pg.bookings || 0) + Number(pg.directionRequests || 0) + Number(pg.websiteClicks || 0)
    : undefined;
  const parts: string[] = [];
  const v = variation(total, prevTotal);
  parts.push(
    `Em ${f.period || 'o período'}, o perfil no Google gerou ${total} interações de clientes` +
      (v !== null ? ` (${v >= 0 ? '+' : ''}${v}% em relação ao mês anterior)` : '') +
      '.'
  );
  const items: Array<[string, number]> = [
    ['ligações', n(f.calls)],
    ['pedidos de rota', n(f.directionRequests)],
    ['conversas', n(f.chatClicks)],
    ['cliques no site', n(f.websiteClicks)],
    ['agendamentos', n(f.bookings)],
  ];
  const top = items.filter(([, val]) => val > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (top.length) parts.push(`Destaques: ${top.map(([k, val]) => `${val} ${k}`).join(', ')}.`);
  if (n(f.peopleViewedProfile) > 0) parts.push(`${n(f.peopleViewedProfile)} pessoas viram o perfil.`);
  const kw = parseKeywords(f.topKeywordsStr)[0];
  if (kw) parts.push(`A pesquisa que mais trouxe pessoas foi "${kw.keyword}".`);
  const work = buildWorkDone(f);
  if (work) {
    const w: string[] = [];
    if (work.posts) w.push(`${work.posts} postagens`);
    if (work.photos) w.push(`${work.photos} fotos`);
    if (work.reviewsAnswered) w.push(`${work.reviewsAnswered} avaliações respondidas`);
    if (work.profileUpdates) w.push(`${work.profileUpdates} atualizações no perfil`);
    if (w.length) parts.push(`Neste mês realizamos: ${w.join(', ')}.`);
  }
  return parts.join(' ');
}
