/**
 * Lumi Atendente (WhatsApp): partes puras e testáveis.
 * Horários livres, validação de agendamento, formato da decisão da IA e montagem do prompt.
 * O servidor (server/lumi/autoAttendant.ts) carrega os dados, chama a IA e executa.
 */
import { z } from 'zod';
import { getAvailableSlots, minutesToTime, timeToMinutes } from './availability.js';
import type { Appointment, WorkingHours, WeekDay } from '../types/index.js';

export const ATTENDANT_TZ = 'America/Sao_Paulo';
/** Antecedência mínima para a Lumi marcar um horário de hoje. */
export const BOOKING_LEAD_MINUTES = 60;
/** Quantos dias à frente a Lumi enxerga a agenda. */
export const AVAILABILITY_DAYS = 7;
/** Teto de respostas automáticas por conversa por dia (evita loop e conta alta). */
export const MAX_AUTO_REPLIES_PER_CONVERSATION_DAY = 15;

export type AutoReplySchedule = 'always' | 'outside_hours' | 'inside_hours';

export interface AttendantService {
  id: string;
  name: string;
  price: number;
  durationMinutes: number;
  description?: string;
}

export interface AttendantProfessional {
  id: string;
  name: string;
}

export interface AttendantClock {
  /** Data de hoje no fuso de São Paulo (YYYY-MM-DD). */
  today: string;
  /** Minutos desde 00:00 agora, no fuso de São Paulo. */
  nowMinutes: number;
}

const WEEKDAYS: WeekDay[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_LABEL: Record<WeekDay, string> = { sun: 'dom', mon: 'seg', tue: 'ter', wed: 'qua', thu: 'qui', fri: 'sex', sat: 'sáb' };

/** Relógio de São Paulo (independe do fuso do servidor). */
export function saoPauloClock(at: Date = new Date()): AttendantClock {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ATTENDANT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return { today: `${get('year')}-${get('month')}-${get('day')}`, nowMinutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function weekdayOf(ymd: string): WeekDay {
  const [y, m, d] = ymd.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export function formatDayLabel(ymd: string): string {
  const [, m, d] = ymd.split('-');
  return `${WEEKDAY_LABEL[weekdayOf(ymd)]} ${d}/${m}`;
}

/** O salão está aberto agora? (para a opção "responder só fora do horário"). */
export function isWithinWorkingHours(workingHours: WorkingHours | undefined, clock: AttendantClock): boolean {
  const day = workingHours?.[weekdayOf(clock.today)];
  if (!day?.open) return false;
  return clock.nowMinutes >= timeToMinutes(day.start) && clock.nowMinutes < timeToMinutes(day.end);
}

export function shouldAutoReplyNow(schedule: AutoReplySchedule | undefined, workingHours: WorkingHours | undefined, clock: AttendantClock): boolean {
  if (!schedule || schedule === 'always') return true;
  const open = isWithinWorkingHours(workingHours, clock);
  return schedule === 'outside_hours' ? !open : open;
}

/** Horários de início livres (grade de 30 min) para uma duração, sem horários que já passaram hoje. */
export function freeStartsFor(params: {
  date: string;
  professionalId: string;
  durationMinutes: number;
  workingHours: WorkingHours;
  appointments: Appointment[];
  clock: AttendantClock;
}): string[] {
  const { date, professionalId, durationMinutes, workingHours, appointments, clock } = params;
  if (date < clock.today) return [];
  const slots = getAvailableSlots(date, professionalId, durationMinutes, workingHours, appointments);
  if (date !== clock.today) return slots;
  return slots.filter((t) => timeToMinutes(t) >= clock.nowMinutes + BOOKING_LEAD_MINUTES);
}

/** Junta inícios livres de 30 em 30 min em janelas "09:00–12:00". */
export function startsToWindows(starts: string[]): { start: string; end: string }[] {
  const windows: { start: string; end: string }[] = [];
  for (const t of starts) {
    const m = timeToMinutes(t);
    const last = windows[windows.length - 1];
    if (last && timeToMinutes(last.end) === m) last.end = minutesToTime(m + 30);
    else windows.push({ start: t, end: minutesToTime(m + 30) });
  }
  return windows;
}

/** Texto compacto dos horários livres dos próximos dias, por profissional. */
export function buildAvailabilityText(params: {
  professionals: AttendantProfessional[];
  workingHours: WorkingHours | undefined;
  appointments: Appointment[];
  clock: AttendantClock;
  days?: number;
}): string {
  const { professionals, workingHours, appointments, clock, days = AVAILABILITY_DAYS } = params;
  if (!workingHours || professionals.length === 0) return 'Agenda não disponível (sem horário de funcionamento ou profissionais cadastrados).';
  const lines: string[] = [];
  for (let i = 0; i < days; i += 1) {
    const date = addDaysYmd(clock.today, i);
    const perProf = professionals
      .map((p) => {
        const windows = startsToWindows(freeStartsFor({ date, professionalId: p.id, durationMinutes: 30, workingHours, appointments, clock }));
        return windows.length ? `${p.name} [${p.id}]: ${windows.map((w) => `${w.start}-${w.end}`).join(', ')}` : '';
      })
      .filter(Boolean);
    if (!workingHours[weekdayOf(date)]?.open) lines.push(`${formatDayLabel(date)} (${date}): fechado`);
    else lines.push(`${formatDayLabel(date)} (${date}): ${perProf.length ? perProf.join(' | ') : 'sem horários livres'}`);
  }
  return lines.join('\n');
}

export type BookingCheck =
  | { ok: true; professional: AttendantProfessional; service: AttendantService }
  | { ok: false; reason: 'unknown_service' | 'outside_range' | 'slot_taken'; alternatives: string[]; service?: AttendantService };

/**
 * Confere na agenda real se o horário pedido cabe para o serviço.
 * Profissional vazio = qualquer um livre. Nunca confia na IA: o servidor decide.
 */
export function checkBooking(params: {
  serviceId: string;
  date: string;
  time: string;
  professionalId?: string;
  services: AttendantService[];
  professionals: AttendantProfessional[];
  workingHours: WorkingHours | undefined;
  appointments: Appointment[];
  clock: AttendantClock;
}): BookingCheck {
  const service = params.services.find((s) => s.id === params.serviceId);
  if (!service) return { ok: false, reason: 'unknown_service', alternatives: [] };
  const maxDate = addDaysYmd(params.clock.today, AVAILABILITY_DAYS - 1);
  if (!params.workingHours || !/^\d{4}-\d{2}-\d{2}$/.test(params.date) || params.date < params.clock.today || params.date > maxDate) {
    return { ok: false, reason: 'outside_range', alternatives: [], service };
  }
  const candidates = params.professionalId
    ? params.professionals.filter((p) => p.id === params.professionalId)
    : params.professionals;
  const pool = candidates.length ? candidates : params.professionals;
  const startsBy = pool.map((p) => ({
    p,
    starts: freeStartsFor({
      date: params.date,
      professionalId: p.id,
      durationMinutes: service.durationMinutes || 30,
      workingHours: params.workingHours!,
      appointments: params.appointments,
      clock: params.clock,
    }),
  }));
  const hit = startsBy.find((x) => x.starts.includes(params.time));
  if (hit) return { ok: true, professional: hit.p, service };
  // Alternativas no mesmo dia, mais próximas do horário pedido
  const wanted = timeToMinutes(params.time);
  const alternatives = Array.from(new Set(startsBy.flatMap((x) => x.starts)))
    .sort((a, b) => Math.abs(timeToMinutes(a) - wanted) - Math.abs(timeToMinutes(b) - wanted))
    .slice(0, 3)
    .sort();
  return { ok: false, reason: 'slot_taken', alternatives, service };
}

// ---------------------------------------------------------------------------
// Decisão da IA
// ---------------------------------------------------------------------------

export const attendantDecisionSchema = z.object({
  reply: z.string().max(1200).default(''),
  action: z.enum(['reply', 'book', 'handoff']).default('reply'),
  booking: z
    .object({
      serviceId: z.string().max(128).default(''),
      date: z.string().max(10).default(''),
      time: z.string().max(5).default(''),
      professionalId: z.string().max(128).optional().default(''),
      clientName: z.string().max(80).optional().default(''),
    })
    .nullable()
    .optional(),
  handoffReason: z.string().max(200).optional().default(''),
});
export type AttendantDecision = z.infer<typeof attendantDecisionSchema>;

/** Lê o JSON da resposta da IA (aceita texto em volta do objeto). */
export function parseAttendantDecision(text: string): AttendantDecision | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = attendantDecisionSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface AttendantPromptInput {
  agentName: string;
  tone: string;
  salonName: string;
  salonAddress?: string;
  salonPhone?: string;
  greetingMessage?: string;
  instructions?: string;
  handoffOnPriceObjection: boolean;
  handoffOnHumanRequest: boolean;
  workingHoursText: string;
  services: AttendantService[];
  professionals: AttendantProfessional[];
  availabilityText: string;
  clientName?: string;
  upcomingAppointments: string[];
  transcript: { from: 'client' | 'salon'; text: string }[];
  isFirstReply: boolean;
  /** true quando a mensagem vai direto para a cliente (modo enviar); no modo aprovar quem envia é a equipe. */
  sendsDirectly?: boolean;
  clock: AttendantClock;
}

export function workingHoursToText(workingHours: WorkingHours | undefined): string {
  if (!workingHours) return 'Não informado.';
  return (['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as WeekDay[])
    .map((d) => {
      const h = workingHours[d];
      if (!h?.open) return `${WEEKDAY_LABEL[d]}: fechado`;
      const pause = h.breakStart && h.breakEnd ? ` (pausa ${h.breakStart}-${h.breakEnd})` : '';
      return `${WEEKDAY_LABEL[d]}: ${h.start}-${h.end}${pause}`;
    })
    .join('; ');
}

const formatPrice = (n: number) => `R$ ${Number(n || 0).toFixed(2).replace('.', ',')}`;

export function buildAttendantPrompt(input: AttendantPromptInput): { system: string; user: string } {
  const handoffRules = [
    'o cliente reclamar de um atendimento ou relatar um problema',
    'o assunto envolver saúde, alergia, reação ou gestação',
    'o cliente quiser remarcar ou cancelar um horário',
    'a dúvida não puder ser respondida com as informações abaixo',
    input.handoffOnHumanRequest ? 'o cliente pedir para falar com uma pessoa' : '',
    input.handoffOnPriceObjection ? 'o cliente pedir desconto ou achar caro' : '',
  ].filter(Boolean);

  const intro = input.sendsDirectly
    ? input.isFirstReply
      ? `Esta é a primeira resposta: diga seu nome de forma leve, deixando claro que é a assistente virtual do ${input.salonName} (ex.: "Oi! Aqui é a ${input.agentName}, assistente virtual do ${input.salonName} 😊"). Não repita isso depois.`
      : 'Não se apresente de novo.'
    : 'Você está escrevendo a mensagem que a equipe da recepção vai revisar e enviar com o próprio nome: escreva como a recepcionista, sem se apresentar e sem falar que é IA.';

  const system = `Você escreve as respostas do WhatsApp do salão "${input.salonName}". Tom: ${input.tone}.

COMO ESCREVER (o salão quer atendimento humanizado; resposta com cara de robô é erro):
- Escreva como uma recepcionista simpática digitando no celular: frases curtas, português do dia a dia ("pra", "tá", "certinho"), no máximo 2 ou 3 frases.
- Responda primeiro exatamente o que a cliente perguntou. Uma pergunta sua por vez.
- Use o primeiro nome da cliente de vez em quando, quando souber. Acompanhe o jeito dela: se ela é breve, seja breve.
- Nada de listas, tópicos, negrito, "Prezada", "Como posso ajudar você hoje?", "Fico à disposição" ou textos de cardápio. Para opções de horário, fale numa frase: "tenho às 14h ou às 16h30, qual fica melhor?".
- No máximo 1 emoji, e nem toda mensagem precisa de um.
- Não comece toda mensagem com "Olá" nem repita o que a cliente acabou de dizer.
Exemplo robótico (NÃO): "Olá! Temos os seguintes horários disponíveis: • 14:00 • 15:00 • 16:00. Por favor, selecione uma opção."
Exemplo humano (SIM): "Amanhã tenho às 14h ou às 16h com a Ana, Maria. Qual fica melhor pra você?"

REGRAS:
1. Use SOMENTE as informações fornecidas (serviços, preços, durações, endereço, horário de funcionamento e horários livres). Nunca invente preço, serviço, promoção, profissional ou horário.
2. ${intro} Se a cliente perguntar se está falando com um robô ou uma pessoa, nunca minta.
3. Para agendar: descubra o serviço, o dia e o horário e o nome da cliente. Ofereça no máximo 3 opções tiradas dos HORÁRIOS LIVRES, respeitando a duração do serviço.
4. Use action "book" SOMENTE quando a cliente confirmar claramente um serviço, um dia e um horário que você ofereceu, e você souber o nome dela. Na resposta do "book", não confirme o horário: o sistema confere a agenda e confirma.
5. Use action "handoff" (passar para a equipe) quando: ${handoffRules.join('; ')}. Na resposta, avise com naturalidade que alguém da equipe já continua.
6. Nunca peça CPF, cartão ou senha. Não fale de assuntos fora do salão.
Responda SOMENTE com um JSON válido:
{"reply":"texto para a cliente","action":"reply|book|handoff","booking":{"serviceId":"","date":"AAAA-MM-DD","time":"HH:MM","professionalId":"","clientName":""},"handoffReason":""}
Em "booking", professionalId pode ficar vazio se a cliente não tiver preferência. Fora do "book", booking pode ser null.`;

  const services = input.services.length
    ? input.services
        .map((s) => `- ${s.name} [id ${s.id}]: ${formatPrice(s.price)}, ${s.durationMinutes || 30} min${s.description ? ` (${s.description.slice(0, 120)})` : ''}`)
        .join('\n')
    : 'Nenhum serviço cadastrado: passe para a equipe se pedirem preço ou agendamento.';

  const transcript = input.transcript.map((m) => `${m.from === 'client' ? 'Cliente' : 'Salão'}: ${m.text.slice(0, 600)}`).join('\n');

  const user = `HOJE: ${formatDayLabel(input.clock.today)} (${input.clock.today}), agora ${minutesToTime(input.clock.nowMinutes)}.
SALÃO: ${input.salonName}${input.salonAddress ? ` · Endereço: ${input.salonAddress}` : ''}${input.salonPhone ? ` · Telefone: ${input.salonPhone}` : ''}
HORÁRIO DE FUNCIONAMENTO: ${input.workingHoursText}
${input.instructions ? `INSTRUÇÕES DO SALÃO: ${input.instructions.slice(0, 1200)}\n` : ''}${input.greetingMessage && input.isFirstReply ? `SAUDAÇÃO SUGERIDA: ${input.greetingMessage.slice(0, 300)}\n` : ''}
SERVIÇOS:
${services}

PROFISSIONAIS: ${input.professionals.map((p) => `${p.name} [id ${p.id}]`).join(', ') || 'nenhum'}

HORÁRIOS LIVRES (janelas em que o profissional está livre; o serviço precisa caber inteiro):
${input.availabilityText}

CLIENTE: ${input.clientName || 'nome ainda não informado'}
${input.upcomingAppointments.length ? `HORÁRIOS JÁ MARCADOS DESTE CLIENTE: ${input.upcomingAppointments.join('; ')}` : 'Sem horários marcados.'}

CONVERSA (mais antiga primeiro):
${transcript}`;

  return { system, user };
}

/** Mensagens que o próprio sistema envia (não dependem da IA). */
export function bookingConfirmedText(params: { serviceName: string; date: string; time: string; professionalName: string; salonName: string; clientName?: string }) {
  const first = String(params.clientName || '').trim().split(/\s+/)[0];
  return `Prontinho${first ? `, ${first}` : ''}! Ficou marcado ${params.serviceName} ${formatDayLabel(params.date)} às ${params.time} com ${params.professionalName.split(' ')[0]} 💛 Se precisar mudar alguma coisa, é só me chamar aqui.`;
}

export function slotTakenText(params: { date: string; time: string; alternatives: string[] }) {
  if (!params.alternatives.length) return '';
  const alts = params.alternatives.slice(0, 3);
  const list = alts.length > 1 ? `${alts.slice(0, -1).join(', ')} ou ${alts[alts.length - 1]}` : alts[0];
  return `Poxa, ${params.time} acabou de ser preenchido. Nesse dia ainda tenho ${list}, algum serve pra você?`;
}

export const HANDOFF_DEFAULT_TEXT = 'Vou chamar alguém da equipe pra te ajudar com isso, tá? Já já te respondem aqui.';
