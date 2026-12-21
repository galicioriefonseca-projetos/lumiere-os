import { whatsappAutoSendBlocked } from "./usageAlerts.js";
import type { Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { decryptSecret, sendCloudText } from "../whatsapp/cloudApi.js";
import { formatBrazilPhoneE164 } from "../services/crmWebhookSync.js";
import { notifySalonManagers } from "../services/fcmNotifications.js";
import {
  cancelOutgoingReservation,
  isWhatsAppMessageLimitReached,
  tryReserveOutgoing,
} from "../whatsapp/usageCounter.js";
import { runLumi } from "./runLumi.js";
import {
  AVAILABILITY_DAYS,
  HANDOFF_DEFAULT_TEXT,
  MAX_AUTO_REPLIES_PER_CONVERSATION_DAY,
  addDaysYmd,
  bookingConfirmedText,
  buildAttendantPrompt,
  buildAvailabilityText,
  checkBooking,
  formatDayLabel,
  parseAttendantDecision,
  saoPauloClock,
  shouldAutoReplyNow,
  slotTakenText,
  workingHoursToText,
  type AttendantClock,
  type AttendantDecision,
  type AttendantProfessional,
  type AttendantService,
  type AutoReplySchedule,
} from "../../src/lib/lumiAttendant.js";
import type { Appointment, WorkingHours } from "../../src/types/index.js";

/**
 * Lumi Atendente: responde o WhatsApp do salão sozinha.
 *
 * Fluxo de uma mensagem recebida:
 *  1. trava por id da mensagem (a Meta reenvia eventos);
 *  2. espera alguns segundos: se o cliente mandou outra mensagem logo depois, só a última responde (todas entram no contexto);
 *  3. confere se está ligada, se a conversa está com a Lumi (não com uma pessoa) e o horário escolhido;
 *  4. monta o contexto real (serviços, preços, agenda livre, conversa) e pede uma decisão em JSON à IA;
 *  5. o SERVIDOR executa: confere a agenda antes de marcar, passa para a equipe quando precisa e envia pelo WhatsApp.
 */

const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const DEBOUNCE_MS = 4_000;
const ATTENDANT_UID = "lumi_attendant";

/** send: responde sozinha · approve: escreve a resposta e a equipe aprova com um toque. */
export type AutoReplyMode = "send" | "approve";

export interface AttendantSettings {
  autoReplyEnabled: boolean;
  autoReplyMode: AutoReplyMode;
  autoReplySchedule: AutoReplySchedule;
  agentName: string;
  tone: string;
  greetingMessage: string;
  qualificationInstructions: string;
  handoffOnPriceObjection: boolean;
  handoffOnHumanRequest: boolean;
  autoScheduleViaWhatsapp: boolean;
}

export async function loadAttendantSettings(adminDb: Firestore, salonId: string): Promise<AttendantSettings> {
  const snap = await adminDb.doc(`salons/${salonId}/crmSettings/config`).get().catch(() => null);
  const ai = (snap?.exists ? snap.data()?.aiConfig : null) || {};
  const schedule = ["always", "outside_hours", "inside_hours"].includes(ai.autoReplySchedule) ? ai.autoReplySchedule : "always";
  return {
    autoReplyEnabled: ai.autoReplyEnabled === true,
    autoReplySchedule: schedule as AutoReplySchedule,
    // Começa no modo "aprovar": a equipe vê a resposta antes de ir para a cliente
    autoReplyMode: ai.autoReplyMode === "send" ? "send" : "approve",
    agentName: String(ai.agentName || "Lumi").slice(0, 40),
    tone: ["acolhedor", "sofisticado", "objetivo"].includes(ai.tone) ? ai.tone : "acolhedor",
    greetingMessage: String(ai.greetingMessage || ""),
    qualificationInstructions: String(ai.qualificationInstructions || ""),
    handoffOnPriceObjection: ai.handoffOnPriceObjection !== false,
    handoffOnHumanRequest: ai.handoffOnHumanRequest !== false,
    // Agendar sozinha vem ligado; o salão pode deixar a Lumi só tirando dúvidas
    autoScheduleViaWhatsapp: ai.autoScheduleViaWhatsapp !== false,
  };
}

interface SalonContext {
  salonName: string;
  salonAddress: string;
  salonPhone: string;
  workingHours: WorkingHours | undefined;
  services: AttendantService[];
  professionals: AttendantProfessional[];
  appointments: Appointment[];
}

async function loadSalonContext(adminDb: Firestore, salonId: string, clock: AttendantClock): Promise<SalonContext> {
  const lastDay = addDaysYmd(clock.today, AVAILABILITY_DAYS);
  const [salonSnap, servicesSnap, prosSnap, apptSnap] = await Promise.all([
    adminDb.doc(`salons/${salonId}`).get(),
    adminDb.collection(`salons/${salonId}/services`).limit(120).get(),
    adminDb.collection(`salons/${salonId}/professionals`).limit(60).get(),
    adminDb
      .collection(`salons/${salonId}/appointments`)
      .where("date", ">=", clock.today)
      .where("date", "<=", lastDay)
      .get(),
  ]);
  const salon = salonSnap.data() || {};
  const address = typeof salon.address === "string" ? salon.address : [salon.address?.street, salon.address?.number, salon.address?.neighborhood, salon.address?.city].filter(Boolean).join(", ");
  return {
    salonName: String(salon.name || "Salão"),
    salonAddress: String(address || ""),
    salonPhone: String(salon.phone || ""),
    workingHours: salon.workingHours,
    services: servicesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
      .filter((s: any) => s.active !== false && !s.deletedAt && s.name)
      .map((s: any) => ({
        id: s.id,
        name: String(s.name),
        price: Number(s.price || 0),
        durationMinutes: Number(s.durationMinutes || s.duration || 30),
        description: s.description ? String(s.description) : undefined,
      })),
    professionals: prosSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
      .filter((p: any) => p.isActive !== false && p.active !== false && !p.deletedAt && p.status !== "inactive" && p.name)
      .map((p: any) => ({ id: p.id, name: String(p.name).split(" ")[0] + (String(p.name).split(" ")[1] ? ` ${String(p.name).split(" ")[1]}` : "") })),
    appointments: apptSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Appointment) })),
  };
}

function phoneTail(raw: string) {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-8) : digits;
}

async function loadTranscript(adminDb: Firestore, salonId: string, conversationId: string) {
  const snap = await adminDb
    .collection(`salons/${salonId}/crmConversations/${conversationId}/messages`)
    .orderBy("createdAt", "desc")
    .limit(16)
    .get();
  return snap.docs
    .map((d) => d.data())
    .reverse()
    .filter((m) => m.direction === "inbound" || m.direction === "outbound")
    .map((m) => ({ from: (m.direction === "inbound" ? "client" : "salon") as "client" | "salon", text: String(m.body || "") }));
}

export interface AttendantOutcome {
  outcome: "replied" | "booked" | "slot_taken" | "handoff" | "skipped" | "error" | "no_credits" | "drafted";
  reply: string;
  decision?: AttendantDecision | null;
  booking?: { appointmentId?: string; serviceName: string; date: string; time: string; professionalName: string; price: number } | null;
  creditsCharged?: number;
  detail?: string;
}

/**
 * Decide a resposta com a IA e confere a agenda. Não envia nada nem grava agendamento
 * (isso fica com quem chama), para servir também ao simulador da tela.
 */
export async function decideAttendantReply(params: {
  adminDb: Firestore;
  salonId: string;
  settings: AttendantSettings;
  transcript: { from: "client" | "salon"; text: string }[];
  clientName?: string;
  clientPhone?: string;
  clock?: AttendantClock;
  ctx?: SalonContext;
}): Promise<AttendantOutcome & { check?: ReturnType<typeof checkBooking> }> {
  const clock = params.clock || saoPauloClock();
  const ctx = params.ctx || (await loadSalonContext(params.adminDb, params.salonId, clock));
  const tail = phoneTail(params.clientPhone || "");
  const upcoming = tail
    ? ctx.appointments
        .filter((a) => phoneTail(String(a.clientPhone || "")) === tail && a.status !== "canceled" && a.status !== "no_show" && !(a as { isBlock?: boolean }).isBlock)
        .map((a) => `${a.serviceName} em ${formatDayLabel(a.date)} às ${a.time}${a.professionalName ? ` com ${a.professionalName}` : ""}`)
    : [];

  const { system, user } = buildAttendantPrompt({
    agentName: params.settings.agentName,
    tone: params.settings.tone,
    salonName: ctx.salonName,
    salonAddress: ctx.salonAddress,
    salonPhone: ctx.salonPhone,
    greetingMessage: params.settings.greetingMessage,
    instructions:
      params.settings.qualificationInstructions +
      (params.settings.autoScheduleViaWhatsapp ? "" : "\nNÃO agende pelo WhatsApp: quando o cliente quiser marcar, passe para a equipe (handoff)."),
    handoffOnPriceObjection: params.settings.handoffOnPriceObjection,
    handoffOnHumanRequest: params.settings.handoffOnHumanRequest,
    workingHoursText: workingHoursToText(ctx.workingHours),
    services: ctx.services,
    professionals: ctx.professionals,
    availabilityText: buildAvailabilityText({ professionals: ctx.professionals, workingHours: ctx.workingHours, appointments: ctx.appointments, clock }),
    clientName: params.clientName,
    upcomingAppointments: upcoming,
    transcript: params.transcript,
    isFirstReply: !params.transcript.some((m) => m.from === "salon"),
    sendsDirectly: params.settings.autoReplyMode === "send",
    clock,
  });

  let text = "";
  let creditsCharged = 0;
  try {
    const result = await runLumi({
      salonId: params.salonId,
      uid: ATTENDANT_UID,
      feature: "auto_reply",
      system,
      messages: [{ role: "user", content: user }],
      temperature: 0.3,
    });
    text = result.text;
    creditsCharged = result.creditsCharged;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "LUMI_NO_CREDITS" || code === "LUMI_MONTHLY_LIMIT") {
      return { outcome: "no_credits", reply: "", detail: code };
    }
    return { outcome: "error", reply: "", detail: err instanceof Error ? err.message : "Falha na IA." };
  }

  const decision = parseAttendantDecision(text);
  if (!decision) {
    return { outcome: "handoff", reply: HANDOFF_DEFAULT_TEXT, decision: null, creditsCharged, detail: "Resposta da IA fora do formato." };
  }
  if (decision.action === "handoff") {
    return { outcome: "handoff", reply: decision.reply.trim() || HANDOFF_DEFAULT_TEXT, decision, creditsCharged };
  }
  if (decision.action === "book") {
    if (!params.settings.autoScheduleViaWhatsapp) {
      return { outcome: "handoff", reply: HANDOFF_DEFAULT_TEXT, decision, creditsCharged, detail: "Agendamento automático desligado." };
    }
    const b = decision.booking;
    const check = checkBooking({
      serviceId: String(b?.serviceId || ""),
      date: String(b?.date || ""),
      time: String(b?.time || ""),
      professionalId: b?.professionalId || undefined,
      services: ctx.services,
      professionals: ctx.professionals,
      workingHours: ctx.workingHours,
      appointments: ctx.appointments,
      clock,
    });
    if (check.ok === true) {
      return {
        outcome: "booked",
        reply: bookingConfirmedText({
          serviceName: check.service.name,
          date: String(b?.date),
          time: String(b?.time),
          professionalName: check.professional.name,
          salonName: ctx.salonName,
          clientName: String(b?.clientName || params.clientName || ""),
        }),
        decision,
        creditsCharged,
        check,
        booking: { serviceName: check.service.name, date: String(b?.date), time: String(b?.time), professionalName: check.professional.name, price: check.service.price },
      };
    }
    const alt = slotTakenText({ date: String(b?.date || ""), time: String(b?.time || ""), alternatives: check.alternatives });
    if (alt) return { outcome: "slot_taken", reply: alt, decision, creditsCharged, check };
    return { outcome: "handoff", reply: HANDOFF_DEFAULT_TEXT, decision, creditsCharged, check, detail: `Agendamento recusado: ${check.reason}` };
  }
  const reply = decision.reply.trim();
  if (!reply) return { outcome: "handoff", reply: HANDOFF_DEFAULT_TEXT, decision, creditsCharged, detail: "Resposta vazia." };
  return { outcome: "replied", reply, decision, creditsCharged };
}

export interface LumiDraft {
  text: string;
  kind: "reply" | "booking";
  booking: {
    serviceId: string;
    serviceName: string;
    professionalId: string;
    professionalName: string;
    date: string;
    time: string;
    price: number;
    clientName: string;
  } | null;
  runId: string;
  createdAt: number;
}

type ConvData = Record<string, any>;

/** Grava um agendamento conferido (usado pela Lumi e pela aprovação no Inbox). */
async function createLumiAppointment(params: {
  adminDb: Firestore;
  salonId: string;
  conversationId: string;
  conv: ConvData;
  check: Extract<ReturnType<typeof checkBooking>, { ok: true }>;
  date: string;
  time: string;
  clientName: string;
  createdBy: string;
  note: string;
}) {
  const { adminDb, salonId, conv, check } = params;
  const clientName = String(params.clientName || conv.clientName || "Cliente WhatsApp").trim().slice(0, 80);
  const apptRef = adminDb.collection(`salons/${salonId}/appointments`).doc();
  const now = Date.now();
  await apptRef.set({
    id: apptRef.id,
    clientId: String(conv.clientId || "") || `client_guest_${apptRef.id.slice(0, 10)}`,
    clientName,
    clientPhone: String(conv.clientPhone || ""),
    professionalId: check.professional.id,
    professionalName: check.professional.name,
    serviceId: check.service.id,
    serviceName: check.service.name,
    serviceDuration: check.service.durationMinutes,
    price: check.service.price,
    date: params.date,
    time: params.time,
    status: "scheduled",
    source: "whatsapp_lumi",
    createdBy: params.createdBy,
    createdByUid: params.createdBy,
    createdByName: params.createdBy === ATTENDANT_UID ? "Lumi (WhatsApp)" : params.note.replace(/^Sugerido pela Lumi e aprovado por /, "") || "Equipe",
    notes: params.note,
    createdAt: now,
    updatedAt: now,
  });
  if (conv.opportunityId && SAFE_ID.test(String(conv.opportunityId))) {
    await adminDb
      .doc(`salons/${salonId}/crmOpportunities/${String(conv.opportunityId)}`)
      .set(
        {
          stage: "scheduled",
          linkedAppointmentId: apptRef.id,
          linkedAppointmentDate: params.date,
          linkedAppointmentTime: params.time,
          estimatedValue: check.service.price,
          valueSource: "appointment",
          serviceInterest: check.service.name,
          waitingSince: 0,
          updatedAt: now,
        },
        { merge: true }
      )
      .catch(() => null);
  }
  if (clientName && (!conv.clientName || /^Contato /.test(String(conv.clientName)))) {
    await adminDb.doc(`salons/${salonId}/crmConversations/${params.conversationId}`).set({ clientName }, { merge: true }).catch(() => null);
  }
  return { appointmentId: apptRef.id };
}

/** Envia um texto pelo WhatsApp oficial e registra no CRM. */
async function sendAndRecordOutbound(params: {
  adminDb: Firestore;
  salonId: string;
  conversationId: string;
  conv: ConvData;
  wa: Record<string, any>;
  text: string;
  sender: { type: "ai" | "attendant"; id: string; name: string };
  handlingMode: "ai" | "handoff" | "human";
  status: "awaiting_reply" | "in_service";
}): Promise<{ ok: boolean; error?: string }> {
  const { adminDb, salonId, conversationId, conv, wa } = params;
  const accessToken = decryptSecret(wa.accessToken);
  const toPhone = formatBrazilPhoneE164(String(conv.clientPhone || ""));
  if (!accessToken || !toPhone) return { ok: false, error: "token ou telefone ausente" };
  // Confere o limite de mensagens do mês (definido pela proprietária) e já conta o envio.
  const { reservation, limitError } = await tryReserveOutgoing(salonId, "service");
  if (limitError) return { ok: false, error: limitError.message };
  const sent = await sendCloudText(String(wa.phoneNumberId), accessToken, toPhone, params.text);
  if (!sent.ok && reservation) await cancelOutgoingReservation(salonId, reservation);
  const now = Date.now();
  const msgRef = adminDb.collection(`salons/${salonId}/crmConversations/${conversationId}/messages`).doc();
  await msgRef.set({
    id: msgRef.id,
    conversationId,
    direction: "outbound",
    senderType: params.sender.type,
    senderId: params.sender.id,
    senderName: params.sender.name,
    body: params.text,
    mediaType: "text",
    deliveryStatus: sent.ok ? "sent" : "failed",
    ...(sent.waMessageId ? { waMessageId: sent.waMessageId } : {}),
    ...(sent.ok ? {} : { deliveryError: sent.error || "Falha no envio." }),
    createdAt: now,
  });
  if (sent.waMessageId) {
    await adminDb
      .doc(`salons/${salonId}/whatsappMessages/${sent.waMessageId}`)
      .set({ waMessageId: sent.waMessageId, kind: "lumi_attendant", sentWith: "text", conversationId, crmMessageId: msgRef.id, toPhone, status: "accepted", createdAt: now, updatedAt: now })
      .catch(() => null);
  }
  await adminDb.doc(`salons/${salonId}/crmConversations/${conversationId}`).set(
    {
      status: params.status,
      handlingMode: params.handlingMode,
      lumiDraft: null,
      lastMessageText: params.text.slice(0, 500),
      lastMessageAt: now,
      lastMessageDirection: "outbound",
      ...(conv.firstResponseAt ? {} : { firstResponseAt: now, firstResponseMs: Math.max(1000, now - Number(conv.lastInboundAt || now)) }),
      updatedAt: now,
    },
    { merge: true }
  );
  return { ok: Boolean(sent.ok), error: sent.ok ? undefined : sent.error || "falha no envio" };
}

/**
 * Inbox: a equipe aprova (e pode editar) o rascunho da Lumi.
 * Se o rascunho marca horário, a agenda é conferida de novo antes de gravar.
 */
export async function sendLumiDraft(params: {
  salonId: string;
  conversationId: string;
  text: string;
  book: boolean;
  actor: { uid: string; name: string };
}): Promise<
  | { ok: true; appointmentId?: string }
  | { ok: false; status: number; error: string; alternatives?: string[] }
> {
  const adminDb = getAdminDb();
  const { salonId, conversationId } = params;
  if (!SAFE_ID.test(salonId) || !SAFE_ID.test(conversationId)) return { ok: false, status: 400, error: "Conversa inválida." };
  const convRef = adminDb.doc(`salons/${salonId}/crmConversations/${conversationId}`);
  const conv = (await convRef.get()).data();
  if (!conv) return { ok: false, status: 404, error: "Conversa não encontrada." };
  const draft = conv.lumiDraft as LumiDraft | null | undefined;
  if (!draft) return { ok: false, status: 409, error: "Esse rascunho já foi enviado ou descartado." };
  const text = String(params.text || "").trim().slice(0, 1000);
  if (!text) return { ok: false, status: 400, error: "Escreva a mensagem antes de enviar." };

  const wa = (await adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get()).data() || {};
  if (!wa.enabled || !wa.phoneNumberId || !wa.accessToken) return { ok: false, status: 409, error: "O WhatsApp oficial não está conectado." };

  let appointmentId: string | undefined;
  if (params.book && draft.booking) {
    const clock = saoPauloClock();
    const ctx = await loadSalonContext(adminDb, salonId, clock);
    const check = checkBooking({
      serviceId: draft.booking.serviceId,
      date: draft.booking.date,
      time: draft.booking.time,
      professionalId: draft.booking.professionalId,
      services: ctx.services,
      professionals: ctx.professionals,
      workingHours: ctx.workingHours,
      appointments: ctx.appointments,
      clock,
    });
    if (check.ok !== true) {
      return { ok: false, status: 409, error: "Esse horário não está mais livre. Escolha outro com a cliente.", alternatives: check.alternatives };
    }
    const created = await createLumiAppointment({
      adminDb,
      salonId,
      conversationId,
      conv,
      check,
      date: draft.booking.date,
      time: draft.booking.time,
      clientName: draft.booking.clientName,
      createdBy: params.actor.uid,
      note: `Sugerido pela Lumi e aprovado por ${params.actor.name}`,
    });
    appointmentId = created.appointmentId;
  }

  const sent = await sendAndRecordOutbound({
    adminDb,
    salonId,
    conversationId,
    conv,
    wa,
    text,
    sender: { type: "attendant", id: params.actor.uid, name: params.actor.name },
    handlingMode: "ai",
    status: "in_service",
  });
  if (SAFE_ID.test(draft.runId)) {
    await adminDb
      .doc(`salons/${salonId}/lumiAttendantRuns/${draft.runId}`)
      .set(
        {
          outcome: appointmentId ? "booked" : "replied",
          approvedBy: params.actor.uid,
          edited: text !== draft.text,
          ...(appointmentId && draft.booking ? { booking: { ...draft.booking, appointmentId } } : {}),
          approvedAt: Date.now(),
        },
        { merge: true }
      )
      .catch(() => null);
  }
  if (!sent.ok) return { ok: false, status: 502, error: `Não foi possível enviar pelo WhatsApp: ${sent.error}` };
  return { ok: true, appointmentId };
}

export async function discardLumiDraft(salonId: string, conversationId: string) {
  const adminDb = getAdminDb();
  if (!SAFE_ID.test(salonId) || !SAFE_ID.test(conversationId)) return;
  const convRef = adminDb.doc(`salons/${salonId}/crmConversations/${conversationId}`);
  const draft = (await convRef.get()).data()?.lumiDraft as LumiDraft | undefined;
  await convRef.set({ lumiDraft: null, updatedAt: Date.now() }, { merge: true });
  if (draft?.runId && SAFE_ID.test(draft.runId)) {
    await adminDb.doc(`salons/${salonId}/lumiAttendantRuns/${draft.runId}`).set({ outcome: "discarded" }, { merge: true }).catch(() => null);
  }
}

/**
 * Chamado pelo webhook do WhatsApp depois de gravar a mensagem no CRM.
 * Nunca lança erro (o webhook precisa responder 200 à Meta).
 */
export async function handleInboundForAutoReply(params: {
  salonId: string;
  conversationId: string;
  waMessageId?: string;
  receivedAt: number;
  debounceMs?: number;
}): Promise<AttendantOutcome> {
  const adminDb = getAdminDb();
  const { salonId, conversationId } = params;
  if (!SAFE_ID.test(salonId) || !SAFE_ID.test(conversationId)) return { outcome: "skipped", reply: "", detail: "ids inválidos" };

  try {
    const settings = await loadAttendantSettings(adminDb, salonId);
    if (!settings.autoReplyEnabled) return { outcome: "skipped", reply: "", detail: "desligada" };

    const waSnap = await adminDb.doc(`salons/${salonId}/integrations/whatsapp`).get();
    const wa = waSnap.data() || {};
    if (!wa.enabled || !wa.phoneNumberId || !wa.accessToken) return { outcome: "skipped", reply: "", detail: "WhatsApp oficial não conectado" };
    if (await whatsappAutoSendBlocked(salonId)) return { outcome: "skipped", reply: "", detail: "limite mensal do WhatsApp atingido" };
    if (await isWhatsAppMessageLimitReached(salonId)) return { outcome: "skipped", reply: "", detail: "limite de mensagens do mês atingido" };

    // 1) Uma execução por mensagem (a Meta pode reenviar o mesmo evento)
    const runId = params.waMessageId && SAFE_ID.test(params.waMessageId.replace(/[^a-zA-Z0-9_-]/g, "_"))
      ? params.waMessageId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120)
      : `${conversationId}_${params.receivedAt}`;
    const runRef = adminDb.doc(`salons/${salonId}/lumiAttendantRuns/${runId}`);
    try {
      await runRef.create({ conversationId, status: "processing", receivedAt: params.receivedAt, createdAt: Date.now() });
    } catch {
      return { outcome: "skipped", reply: "", detail: "já processada" };
    }
    const finish = (o: AttendantOutcome) =>
      runRef
        .set(
          {
            status: "done",
            outcome: o.outcome,
            reply: o.reply.slice(0, 1000),
            creditsCharged: o.creditsCharged || 0,
            detail: o.detail || "",
            ...(o.booking ? { booking: o.booking } : {}),
            day: saoPauloClock().today,
            finishedAt: Date.now(),
          },
          { merge: true }
        )
        .catch(() => null)
        .then(() => o);

    // 2) Agrupa mensagens seguidas: só a última responde
    await new Promise((r) => setTimeout(r, params.debounceMs ?? DEBOUNCE_MS));
    const convRef = adminDb.doc(`salons/${salonId}/crmConversations/${conversationId}`);
    const conv = (await convRef.get()).data() || {};
    if (Number(conv.lastInboundAt || 0) > params.receivedAt) return finish({ outcome: "skipped", reply: "", detail: "agrupada com a mensagem seguinte" });

    // 3) Conversa com a Lumi? horário? teto diário?
    if (conv.aiPausedForClient || (conv.handlingMode && conv.handlingMode !== "ai")) {
      return finish({ outcome: "skipped", reply: "", detail: `conversa com a equipe (${conv.handlingMode || "pausada"})` });
    }
    const clock = saoPauloClock();
    const salonSnap = await adminDb.doc(`salons/${salonId}`).get();
    if (!shouldAutoReplyNow(settings.autoReplySchedule, salonSnap.data()?.workingHours, clock)) {
      return finish({ outcome: "skipped", reply: "", detail: "fora do horário escolhido" });
    }
    const todayRuns = await adminDb
      .collection(`salons/${salonId}/lumiAttendantRuns`)
      .where("conversationId", "==", conversationId)
      .where("day", "==", clock.today)
      .get()
      .catch(() => null);
    const repliedToday = todayRuns ? todayRuns.docs.filter((d) => ["replied", "booked", "slot_taken"].includes(String(d.data().outcome))).length : 0;

    const transcript = await loadTranscript(adminDb, salonId, conversationId);
    const lastClient = [...transcript].reverse().find((m) => m.from === "client");
    let outcome: AttendantOutcome & { check?: ReturnType<typeof checkBooking> };
    if (repliedToday >= MAX_AUTO_REPLIES_PER_CONVERSATION_DAY) {
      outcome = { outcome: "handoff", reply: HANDOFF_DEFAULT_TEXT, detail: "limite diário de respostas da Lumi nesta conversa" };
    } else if (!lastClient?.text.trim() || /^(Mensagem recebida|\[(áudio|imagem|vídeo|documento|figurinha)\])$/i.test(lastClient.text.trim())) {
      outcome = { outcome: "handoff", reply: "Recebi sua mensagem! Vou pedir para alguém da equipe te responder por aqui. 😊", detail: "mensagem sem texto (áudio, imagem…)" };
    } else {
      const ctx = await loadSalonContext(adminDb, salonId, clock);
      outcome = await decideAttendantReply({
        adminDb,
        salonId,
        settings,
        transcript,
        clientName: /^Contato \d{0,4}$/.test(String(conv.clientName || "")) ? "" : String(conv.clientName || ""),
        clientPhone: String(conv.clientPhone || ""),
        clock,
        ctx,
      });

      // 4) Modo "enviar": grava o agendamento só depois da conferência do servidor
      if (settings.autoReplyMode === "send" && outcome.outcome === "booked" && outcome.check?.ok === true && outcome.booking) {
        const created = await createLumiAppointment({
          adminDb,
          salonId,
          conversationId,
          conv,
          check: outcome.check,
          date: outcome.booking.date,
          time: outcome.booking.time,
          clientName: String(outcome.decision?.booking?.clientName || ""),
          createdBy: ATTENDANT_UID,
          note: "Agendado pela Lumi Atendente no WhatsApp",
        });
        outcome.booking.appointmentId = created.appointmentId;
      }
    }

    if (outcome.outcome === "skipped" || outcome.outcome === "error") return finish(outcome);

    // 5) Sem créditos: não responde (a equipe responde) e avisa o salão uma vez por dia
    if (outcome.outcome === "no_credits") {
      const flagRef = adminDb.doc(`salons/${salonId}/lumiAttendantRuns/no_credits_${clock.today}`);
      const first = await flagRef.create({ createdAt: Date.now(), day: clock.today, outcome: "flag" }).then(() => true).catch(() => false);
      if (first) {
        await notifySalonManagers({
          salonId,
          title: "A Lumi Atendente parou: sem créditos",
          body: "Mensagens no WhatsApp estão esperando a equipe. Compre créditos para a Lumi voltar a responder.",
          type: "lumi_attendant_no_credits",
          actionUrl: "/dashboard/assinatura",
          urgent: true,
        }).catch(() => null);
      }
      return finish(outcome);
    }

    // 6a) Modo "aprovar": a resposta fica como rascunho no Inbox; nada vai para a cliente sem a equipe
    if (settings.autoReplyMode === "approve") {
      const now = Date.now();
      if (outcome.outcome === "handoff") {
        await convRef.set({ handlingMode: "handoff", status: "awaiting_reply", lumiDraft: null, updatedAt: now }, { merge: true });
      } else {
        const b = outcome.decision?.booking;
        const draft: LumiDraft = {
          text: outcome.reply.slice(0, 1000),
          kind: outcome.outcome === "booked" ? "booking" : "reply",
          booking:
            outcome.outcome === "booked" && outcome.check?.ok === true && outcome.booking
              ? {
                  serviceId: outcome.check.service.id,
                  serviceName: outcome.check.service.name,
                  professionalId: outcome.check.professional.id,
                  professionalName: outcome.check.professional.name,
                  date: outcome.booking.date,
                  time: outcome.booking.time,
                  price: outcome.check.service.price,
                  clientName: String(b?.clientName || "").slice(0, 80),
                }
              : null,
          runId,
          createdAt: now,
        };
        await convRef.set({ lumiDraft: draft, updatedAt: now }, { merge: true });
      }
      const name = String(conv.clientName || "Uma cliente");
      await notifySalonManagers({
        salonId,
        title: outcome.outcome === "handoff" ? `${name} precisa da equipe no WhatsApp` : `A Lumi escreveu uma resposta para ${name}`,
        body:
          outcome.outcome === "handoff"
            ? outcome.decision?.handoffReason || outcome.detail || "A Lumi passou a conversa para vocês."
            : `Confira e envie com um toque: “${outcome.reply.slice(0, 90)}${outcome.reply.length > 90 ? "…" : ""}”`,
        type: outcome.outcome === "handoff" ? "lumi_attendant_handoff" : "lumi_attendant_draft",
        actionUrl: "/dashboard/crm",
        tag: `lumi-${conversationId}`,
        urgent: outcome.outcome === "handoff",
      }).catch(() => null);
      return finish(outcome.outcome === "handoff" ? outcome : { ...outcome, outcome: "drafted", detail: `rascunho: ${outcome.outcome}` });
    }

    // 6b) Modo "enviar": envia pelo WhatsApp e registra no CRM
    const handoff = outcome.outcome === "handoff";
    const sent = await sendAndRecordOutbound({
      adminDb,
      salonId,
      conversationId,
      conv,
      wa,
      text: outcome.reply,
      sender: { type: "ai", id: ATTENDANT_UID, name: settings.agentName },
      handlingMode: handoff ? "handoff" : "ai",
      status: handoff ? "awaiting_reply" : "in_service",
    });
    if (!sent.ok && sent.error === "token ou telefone ausente") return finish({ ...outcome, outcome: "error", detail: sent.error });

    if (handoff) {
      await notifySalonManagers({
        salonId,
        title: `${String(conv.clientName || "Um cliente")} precisa da equipe no WhatsApp`,
        body: outcome.decision?.handoffReason || outcome.detail || "A Lumi passou a conversa para vocês.",
        type: "lumi_attendant_handoff",
        actionUrl: "/dashboard/crm",
        tag: `handoff-${conversationId}`,
        urgent: true,
      }).catch(() => null);
    } else if (outcome.outcome === "booked" && outcome.booking) {
      await notifySalonManagers({
        salonId,
        title: `Lumi agendou: ${outcome.booking.serviceName}`,
        body: `${String(outcome.decision?.booking?.clientName || conv.clientName || "Cliente")} · ${formatDayLabel(outcome.booking.date)} às ${outcome.booking.time} com ${outcome.booking.professionalName}`,
        type: "lumi_attendant_booking",
        actionUrl: "/dashboard/agenda",
        tag: `booking-${outcome.booking.appointmentId || conversationId}`,
      }).catch(() => null);
    }

    return finish(sent.ok ? outcome : { ...outcome, outcome: "error", detail: sent.error || "falha no envio" });
  } catch (err) {
    console.error("[Lumi Atendente]", salonId, conversationId, err);
    return { outcome: "error", reply: "", detail: err instanceof Error ? err.message : "erro" };
  }
}

/** Resultados dos últimos 30 dias para o painel. */
export async function attendantStats(adminDb: Firestore, salonId: string) {
  const clock = saoPauloClock();
  const since = addDaysYmd(clock.today, -29);
  const snap = await adminDb.collection(`salons/${salonId}/lumiAttendantRuns`).where("day", ">=", since).get();
  const counts = { replied: 0, booked: 0, slot_taken: 0, handoff: 0, no_credits: 0, error: 0, skipped: 0, drafted: 0, discarded: 0 };
  let bookedValue = 0;
  let credits = 0;
  const conversations = new Set<string>();
  for (const d of snap.docs) {
    const r = d.data();
    const o = String(r.outcome || "") as keyof typeof counts;
    if (o in counts) counts[o] += 1;
    if (o === "booked") bookedValue += Number(r.booking?.price || 0);
    credits += Number(r.creditsCharged || 0);
    if (r.conversationId && o !== "skipped") conversations.add(String(r.conversationId));
  }
  return { since, counts, bookedValue, credits, conversations: conversations.size };
}
