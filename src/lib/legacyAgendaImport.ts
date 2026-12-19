/**
 * Importação da agenda de outro sistema para o LumièreOS.
 *
 * O sistema anterior exporta a agenda (visão de lista) em Excel, um dia por arquivo, com as colunas
 * Data/Hora · Profissional · Cliente · Serviço · Valor · Status · Ação.
 * Aqui juntamos vários arquivos (ou texto colado), ligamos cada linha aos cadastros do
 * LumièreOS pelo nome e geramos uma chave estável para a importação nunca duplicar.
 * Funções puras: a gravação é feita no servidor.
 */

export interface LegacyRawRow {
  date: string; // AAAA-MM-DD
  time: string; // HH:MM
  professional: string;
  client: string;
  service: string;
  price: number;
  status: string;
  source: string; // arquivo de origem, para a recepção achar a linha
}

export interface NamedRef {
  id: string;
  name: string;
}

export type ImportRowState = 'ready' | 'review' | 'skipped';

export interface ImportPlanRow extends LegacyRawRow {
  key: string;
  state: ImportRowState;
  reasons: string[];
  professionalId: string;
  serviceId: string;
  clientId: string;
  /** true quando a cliente não existe no LumièreOS: entra só com o nome. */
  newClient: boolean;
  targetStatus: 'scheduled' | 'confirmed';
}

export function normalizeName(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const HEADER_ALIASES: Record<keyof Omit<LegacyRawRow, 'source' | 'date' | 'time'> | 'datetime' | 'date' | 'time', string[]> = {
  datetime: ['data hora', 'data e hora', 'datahora'],
  date: ['data', 'dia'],
  time: ['hora', 'horario', 'inicio'],
  professional: ['profissional', 'colaborador', 'profissionais'],
  client: ['cliente', 'clientes', 'nome do cliente'],
  service: ['servico', 'servicos', 'procedimento'],
  price: ['valor', 'preco', 'valor r'],
  status: ['status', 'situacao'],
};

function findColumn(headers: string[], aliases: string[]): number {
  const norm = headers.map(normalizeName);
  return norm.findIndex((h) => aliases.includes(h));
}

/** "15/12/2026 08:00", "15/12/202608:00", "2026-12-15T08:00", ou data e hora separadas. */
export function parseLegacyDateTime(dateCell: string, timeCell = ''): { date: string; time: string } | null {
  const text = `${dateCell || ''} ${timeCell || ''}`.trim();
  let m = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s*(\d{1,2})[:h](\d{2})/);
  if (m) {
    const [, d, mo, y, h, mi] = m;
    return { date: `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, time: `${h.padStart(2, '0')}:${mi}` };
  }
  m = text.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) {
    const [, y, mo, d, h, mi] = m;
    return { date: `${y}-${mo}-${d}`, time: `${h}:${mi}` };
  }
  return null;
}

export function parseBrMoney(value: string): number {
  const clean = String(value || '').replace(/[^\d,.-]/g, '');
  if (!clean) return 0;
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** Lê uma tabela (cabeçalho + linhas) exportada do sistema anterior. */
export function parseLegacyTable(headers: string[], rows: string[][], source: string): { rows: LegacyRawRow[]; error?: string } {
  const col = {
    datetime: findColumn(headers, HEADER_ALIASES.datetime),
    date: findColumn(headers, HEADER_ALIASES.date),
    time: findColumn(headers, HEADER_ALIASES.time),
    professional: findColumn(headers, HEADER_ALIASES.professional),
    client: findColumn(headers, HEADER_ALIASES.client),
    service: findColumn(headers, HEADER_ALIASES.service),
    price: findColumn(headers, HEADER_ALIASES.price),
    status: findColumn(headers, HEADER_ALIASES.status),
  };
  const dateCol = col.datetime >= 0 ? col.datetime : col.date;
  if (dateCol < 0 || col.professional < 0 || col.client < 0 || col.service < 0) {
    return { rows: [], error: `${source}: não encontrei as colunas Data/Hora, Profissional, Cliente e Serviço.` };
  }
  const out: LegacyRawRow[] = [];
  for (const r of rows) {
    const dt = parseLegacyDateTime(r[dateCol] || '', col.datetime >= 0 ? '' : col.time >= 0 ? r[col.time] || '' : '');
    const client = String(r[col.client] || '').trim();
    if (!dt || !client) continue;
    out.push({
      date: dt.date,
      time: dt.time,
      professional: String(r[col.professional] || '').trim(),
      client,
      service: String(r[col.service] || '').trim(),
      price: col.price >= 0 ? parseBrMoney(r[col.price] || '') : 0,
      status: col.status >= 0 ? String(r[col.status] || '').trim() : '',
      source,
    });
  }
  return { rows: out };
}

/** Texto copiado da tabela do sistema anterior (colunas separadas por tabulação) ou CSV com ";". */
export function splitPastedTable(text: string): { headers: string[]; rows: string[][] } {
  const lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim());
  if (!lines.length) return { headers: [], rows: [] };
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const cells = lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, '')));
  return { headers: cells[0], rows: cells.slice(1) };
}

function hashKey(text: string): string {
  let h1 = 5381;
  let h2 = 52711;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = (h1 * 33) ^ c;
    h2 = (h2 * 33) ^ c;
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

export function legacyRowKey(r: Pick<LegacyRawRow, 'date' | 'time' | 'professional' | 'client' | 'service'>): string {
  return hashKey([r.date, r.time, normalizeName(r.professional), normalizeName(r.client), normalizeName(r.service)].join('|'));
}

const SKIP_STATUS = ['cancelado', 'cancelada', 'falta', 'faltou', 'nao compareceu', 'bloqueio', 'bloqueado'];

function matchByName(name: string, list: NamedRef[], allowFirstName: boolean): { id: string; ambiguous: boolean } {
  const target = normalizeName(name);
  if (!target) return { id: '', ambiguous: false };
  const exact = list.filter((x) => normalizeName(x.name) === target);
  if (exact.length === 1) return { id: exact[0].id, ambiguous: false };
  if (exact.length > 1) return { id: exact[0].id, ambiguous: true };
  if (!allowFirstName) return { id: '', ambiguous: false };
  // Profissionais: "DUH MAFRA" no sistema anterior x "Duh" no LumièreOS
  const first = target.split(' ')[0];
  const byFirst = list.filter((x) => normalizeName(x.name).split(' ')[0] === first);
  if (byFirst.length === 1) return { id: byFirst[0].id, ambiguous: false };
  return { id: '', ambiguous: byFirst.length > 1 };
}

/**
 * Junta as linhas, tira duplicadas e liga aos cadastros.
 * Cancelados, faltas, bloqueios e dias anteriores a `fromDate` ficam de fora.
 */
export function buildImportPlan(params: {
  rows: LegacyRawRow[];
  clients: NamedRef[];
  professionals: NamedRef[];
  services: NamedRef[];
  fromDate: string;
}): ImportPlanRow[] {
  const seen = new Set<string>();
  const plan: ImportPlanRow[] = [];
  const sorted = [...params.rows].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  for (const r of sorted) {
    const key = legacyRowKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    const reasons: string[] = [];
    const status = normalizeName(r.status);
    let state: ImportRowState = 'ready';
    if (SKIP_STATUS.some((s) => status.startsWith(s))) {
      state = 'skipped';
      reasons.push(`Status no sistema anterior: ${r.status}`);
    } else if (r.date < params.fromDate) {
      state = 'skipped';
      reasons.push('Antes da data da virada');
    }
    const pro = matchByName(r.professional, params.professionals, true);
    const svc = matchByName(r.service, params.services, false);
    const cli = matchByName(r.client, params.clients, false);
    if (state !== 'skipped') {
      if (!pro.id) {
        state = 'review';
        reasons.push(pro.ambiguous ? `Mais de um profissional combina com "${r.professional}"` : `Profissional "${r.professional}" não encontrado`);
      }
      if (!svc.id) {
        state = 'review';
        reasons.push(`Serviço "${r.service}" não encontrado`);
      }
      if (cli.ambiguous) {
        state = 'review';
        reasons.push(`Há mais de uma cliente chamada "${r.client}"`);
      }
    }
    plan.push({
      ...r,
      key,
      state,
      reasons,
      professionalId: pro.ambiguous ? '' : pro.id,
      serviceId: svc.id,
      clientId: cli.ambiguous ? '' : cli.id,
      newClient: !cli.id,
      targetStatus: status.startsWith('confirmad') ? 'confirmed' : 'scheduled',
    });
  }
  return plan;
}

export function summarizePlan(plan: ImportPlanRow[]) {
  const ready = plan.filter((r) => r.state === 'ready');
  return {
    total: plan.length,
    ready: ready.length,
    review: plan.filter((r) => r.state === 'review').length,
    skipped: plan.filter((r) => r.state === 'skipped').length,
    newClients: new Set(ready.filter((r) => r.newClient).map((r) => normalizeName(r.client))).size,
    days: new Set(ready.map((r) => r.date)).size,
    lastDate: ready.length ? ready[ready.length - 1].date : '',
  };
}

/** Recalcula o estado de uma linha depois que a recepção escolhe profissional, serviço ou cliente à mão. */
export function resolvePlanRow(row: ImportPlanRow, patch: Partial<Pick<ImportPlanRow, 'professionalId' | 'serviceId' | 'clientId'>>): ImportPlanRow {
  const next = { ...row, ...patch };
  if (next.state === 'skipped') return next;
  const reasons: string[] = [];
  if (!next.professionalId) reasons.push(`Profissional "${row.professional}" não encontrado`);
  if (!next.serviceId) reasons.push(`Serviço "${row.service}" não encontrado`);
  return { ...next, newClient: !next.clientId, reasons, state: reasons.length ? 'review' : 'ready' };
}

// =====================================================
// CATÁLOGO DE SERVIÇOS DO SISTEMA ANTERIOR
// =====================================================

export interface LegacyServiceRow {
  name: string;
  category: string;
  durationMinutes: number;
  price: number;
  priceType: 'fixed' | 'from' | 'variable';
}

/** "A partir de 250,00" → a partir de; "Sob consulta" → variável. */
export function parseLegacyServicePrice(raw: string): { price: number; priceType: LegacyServiceRow['priceType'] } {
  const text = String(raw || '').trim();
  if (/sob consulta|^\?$/i.test(text)) return { price: 0, priceType: 'variable' };
  if (/a partir de|^>/i.test(text)) return { price: parseBrMoney(text), priceType: 'from' };
  return { price: parseBrMoney(text), priceType: 'fixed' };
}

/**
 * Lista de serviços copiada do sistema anterior (Agenda → Serviços, 500 por página).
 * Colunas: Serviço · Categoria · Descrição · Duração (min) · Valor (R$).
 * Nomes repetidos ficam só uma vez (o primeiro).
 */
export function parseLegacyServices(headers: string[], rows: string[][]): { services: LegacyServiceRow[]; duplicates: string[]; error?: string } {
  const name = findColumn(headers, ['servico', 'servicos', 'nome']);
  const category = findColumn(headers, ['categoria']);
  const duration = findColumn(headers, ['duracao min', 'duracao', 'tempo']);
  const price = findColumn(headers, ['valor r', 'valor', 'preco']);
  if (name < 0) return { services: [], duplicates: [], error: 'Não encontrei a coluna Serviço.' };
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const services: LegacyServiceRow[] = [];
  for (const r of rows) {
    const n = String(r[name] || '').replace(/\s*Agendamento Online$/i, '').trim();
    if (!n) continue;
    const key = normalizeName(n);
    if (seen.has(key)) {
      duplicates.push(n);
      continue;
    }
    seen.add(key);
    const p = parseLegacyServicePrice(price >= 0 ? r[price] || '' : '');
    const d = Number(String(duration >= 0 ? r[duration] || '' : '').replace(/\D/g, ''));
    services.push({
      name: n.slice(0, 120),
      category: String(category >= 0 ? r[category] || '' : '').trim().slice(0, 60) || 'Outros',
      durationMinutes: d > 0 && d <= 720 ? d : 30,
      price: p.price,
      priceType: p.priceType,
    });
  }
  return { services, duplicates };
}

export function legacyServiceKey(name: string): string {
  return hashKey(`svc|${normalizeName(name)}`);
}
