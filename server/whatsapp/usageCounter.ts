import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { monthKey } from "../lumi/creditWallet.js";

/**
 * Contador de mensagens do WhatsApp (API oficial da Meta) e limite mensal definido pela proprietária.
 *
 * Regra de cobrança da Meta (developers.facebook.com/docs/whatsapp/pricing/updates-to-pricing,
 * consultada em 21/12/2026), em vigor desde 01/10/2026:
 *  - Cada número de WhatsApp do negócio tem 1.000 mensagens de SERVIÇO (respostas, fora de modelo)
 *    grátis por mês. A partir da 1.001ª, a Meta cobra cada mensagem entregue. O saldo não acumula.
 *  - Modelos de utilidade passaram a ser cobrados mesmo dentro da janela de 24h. Modelos de marketing
 *    e autenticação já eram cobrados.
 *  - Sem forma de pagamento na conta da Meta, as respostas param depois das 1.000 grátis.
 *  - No webhook de status: pricing.billable (true = cobrada), pricing.category (service, utility,
 *    marketing...), pricing.type ("regular" ou "free_customer_service").
 *
 * Dados:
 *  salons/{salonId}/usageMonthly/{YYYY-MM}.whatsapp   (um mês por documento: zera todo dia 1º)
 *     service   -> respostas/textos enviados pelo salão
 *     template  -> modelos enviados pelo salão (ex.: confirmação de horário)
 *     billable  -> { [categoria]: n } confirmadas como COBRADAS pela Meta (webhook)
 *     free      -> { [categoria]: n } confirmadas como GRÁTIS pela Meta (webhook)
 *  salons/{salonId}/lumiWallet/main
 *     whatsappMonthlyLimitMessages -> limite de mensagens enviadas no mês (0 = sem limite)
 *     whatsappLimitRelease         -> { month, extraMessages, untilMonthEnd } liberação do mês
 *
 * A franquia grátis (1.000) fica em settings/lumiAi.whatsappRates.serviceFreePerMonth, editável no
 * Master, porque é regra da Meta e pode mudar. Cada salão usa o próprio número, então o contador do
 * salão é o contador do número.
 *
 * Escrita só pelo servidor.
 */

const usageRef = (db: Firestore, salonId: string, month: string) => db.doc(`salons/${salonId}/usageMonthly/${month}`);
const walletRef = (db: Firestore, salonId: string) => db.doc(`salons/${salonId}/lumiWallet/main`);

export type OutgoingKind = "service" | "template";

export interface WhatsAppLimitRelease {
  month: string;
  extraMessages: number;
  untilMonthEnd: boolean;
  releasedBy?: string;
  releasedAt?: number;
}

export interface WhatsAppLimitSettings {
  limitMessages: number;
  release: WhatsAppLimitRelease | null;
}

export interface WhatsAppMonthCounts {
  template: number;
  service: number;
  billable: Record<string, number>;
  free: Record<string, number>;
}

export class WhatsAppMessageLimitError extends Error {
  status = 402;
  code = "WHATSAPP_MESSAGE_LIMIT";
  limit: number;
  constructor(limit: number) {
    super(
      `O salão chegou ao limite de ${limit} mensagens do WhatsApp definido para este mês. As próximas mensagens podem ser cobradas pela Meta. A proprietária pode liberar mais mensagens no CRM.`
    );
    this.limit = limit;
  }
}

function toCountMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) out[k] = n;
    }
  }
  return out;
}

export function readMonthCounts(data: FirebaseFirestore.DocumentData | undefined): WhatsAppMonthCounts {
  const wa = (data?.whatsapp || {}) as Record<string, unknown>;
  return {
    template: Math.max(0, Number(wa.template || 0)),
    service: Math.max(0, Number(wa.service || 0)),
    billable: toCountMap(wa.billable),
    free: toCountMap(wa.free),
  };
}

export function readLimitSettings(data: FirebaseFirestore.DocumentData | undefined): WhatsAppLimitSettings {
  const r = (data?.whatsappLimitRelease || null) as Partial<WhatsAppLimitRelease> | null;
  return {
    limitMessages: Math.max(0, Math.trunc(Number(data?.whatsappMonthlyLimitMessages || 0))),
    release:
      r && typeof r.month === "string"
        ? {
            month: r.month,
            extraMessages: Math.max(0, Math.trunc(Number(r.extraMessages || 0))),
            untilMonthEnd: r.untilMonthEnd === true,
            ...(r.releasedBy ? { releasedBy: String(r.releasedBy) } : {}),
            ...(r.releasedAt ? { releasedAt: Number(r.releasedAt) } : {}),
          }
        : null,
  };
}

/** Limite que vale no mês, já somada a liberação feita pela proprietária. null = sem limite. */
export function effectiveLimit(settings: WhatsAppLimitSettings, month: string): number | null {
  if (settings.limitMessages <= 0) return null;
  const release = settings.release && settings.release.month === month ? settings.release : null;
  if (release?.untilMonthEnd) return null;
  return settings.limitMessages + (release?.extraMessages || 0);
}

/** Total que conta para o limite: tudo o que o salão enviou pela API no mês. */
export const sentTotal = (c: WhatsAppMonthCounts) => c.service + c.template;

/** Situação do mês para o CRM e para os avisos. */
export async function getWhatsAppUsageStatus(salonId: string, freeServicePerMonth: number) {
  const db = getAdminDb();
  const month = monthKey();
  const [usageSnap, walletSnap] = await Promise.all([usageRef(db, salonId, month).get(), walletRef(db, salonId).get()]);
  const counts = readMonthCounts(usageSnap.data());
  const settings = readLimitSettings(walletSnap.data());
  const limit = effectiveLimit(settings, month);
  const release = settings.release && settings.release.month === month ? settings.release : null;
  const total = sentTotal(counts);
  return {
    month,
    counts,
    sentTotal: total,
    freeServicePerMonth,
    /** Respostas enviadas além da franquia grátis (pela contagem do LumièreOS). */
    serviceOverFranchise: Math.max(0, counts.service - freeServicePerMonth),
    franchiseReached: freeServicePerMonth > 0 && counts.service >= freeServicePerMonth,
    /** Respostas que a própria Meta já informou como cobradas. */
    serviceBillableConfirmed: counts.billable.service || 0,
    limitMessages: settings.limitMessages,
    release,
    effectiveLimit: limit,
    blocked: limit !== null && total >= limit,
  };
}

/**
 * Reserva o envio de uma mensagem pela API. Em transação: confere o limite do mês e já conta o envio.
 * Se a Meta recusar o envio, chame `cancelOutgoingReservation` (nada foi enviado, nada é cobrado).
 * Lança WhatsAppMessageLimitError quando o limite foi atingido.
 */
export async function reserveOutgoing(salonId: string, kind: OutgoingKind): Promise<{ month: string; kind: OutgoingKind }> {
  const db = getAdminDb();
  const month = monthKey();
  await db.runTransaction(async (tx) => {
    const [usageSnap, walletSnap] = await Promise.all([tx.get(usageRef(db, salonId, month)), tx.get(walletRef(db, salonId))]);
    const limit = effectiveLimit(readLimitSettings(walletSnap.data()), month);
    if (limit !== null && sentTotal(readMonthCounts(usageSnap.data())) >= limit) throw new WhatsAppMessageLimitError(limit);
    tx.set(usageRef(db, salonId, month), { month, whatsapp: { [kind]: FieldValue.increment(1) }, updatedAt: Date.now() }, { merge: true });
  });
  scheduleAlerts(salonId);
  return { month, kind };
}

export type OutgoingReservation = { month: string; kind: OutgoingKind };

/**
 * Versão tolerante para os pontos de envio: devolve o erro de limite em vez de lançar e, se o
 * Firestore falhar, segue sem contar (o envio para a cliente não pode cair por causa do contador).
 */
export async function tryReserveOutgoing(
  salonId: string,
  kind: OutgoingKind
): Promise<{ reservation: OutgoingReservation | null; limitError: WhatsAppMessageLimitError | null }> {
  try {
    return { reservation: await reserveOutgoing(salonId, kind), limitError: null };
  } catch (err) {
    if (err instanceof WhatsAppMessageLimitError) return { reservation: null, limitError: err };
    console.warn("[whatsappUsage] falha ao conferir o limite; envio segue sem contar", err);
    return { reservation: null, limitError: null };
  }
}

/** Desfaz a reserva quando a Meta recusou o envio. */
export async function cancelOutgoingReservation(salonId: string, reservation: { month: string; kind: OutgoingKind }): Promise<void> {
  await usageRef(getAdminDb(), salonId, reservation.month)
    .set({ whatsapp: { [reservation.kind]: FieldValue.increment(-1) }, updatedAt: Date.now() }, { merge: true })
    .catch((e) => console.warn("[whatsappUsage] falha ao desfazer reserva", e));
}

/** True quando o limite do mês já foi atingido (para pular rotinas automáticas sem tentar enviar). */
export async function isWhatsAppMessageLimitReached(salonId: string): Promise<boolean> {
  try {
    const db = getAdminDb();
    const month = monthKey();
    const [usageSnap, walletSnap] = await Promise.all([usageRef(db, salonId, month).get(), walletRef(db, salonId).get()]);
    const limit = effectiveLimit(readLimitSettings(walletSnap.data()), month);
    return limit !== null && sentTotal(readMonthCounts(usageSnap.data())) >= limit;
  } catch {
    return false;
  }
}

const CATEGORY_REGEX = /^[a-z_]{1,40}$/;

/**
 * Registra o que a Meta informou no webhook de status (pricing.billable / pricing.category).
 * Conta cada mensagem uma única vez (marca `pricingCountedAt` no registro da mensagem).
 */
export async function recordWhatsAppPricing(
  salonId: string,
  waMessageId: string,
  billable: boolean,
  category: string | undefined,
  timestampMs: number
): Promise<boolean> {
  const db = getAdminDb();
  const cat = category && CATEGORY_REGEX.test(category) ? category : "unknown";
  const month = monthKey(new Date(timestampMs));
  const msgRef = db.doc(`salons/${salonId}/whatsappMessages/${waMessageId}`);
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(msgRef);
      if (snap.exists && snap.data()?.pricingCountedAt) return false;
      tx.set(msgRef, { waMessageId, pricingCountedAt: Date.now(), pricingMonth: month }, { merge: true });
      tx.set(
        usageRef(db, salonId, month),
        { month, whatsapp: { [billable ? "billable" : "free"]: { [cat]: FieldValue.increment(1) } }, updatedAt: Date.now() },
        { merge: true }
      );
      return true;
    });
  } catch (e) {
    console.warn("[whatsappUsage] falha ao registrar cobrança da Meta", e);
    return false;
  }
}

export async function setWhatsAppMessageLimit(salonId: string, limitMessages: number, uid: string): Promise<void> {
  await walletRef(getAdminDb(), salonId).set(
    {
      whatsappMonthlyLimitMessages: Math.max(0, Math.trunc(limitMessages)),
      whatsappMessageLimitUpdatedBy: uid,
      updatedAt: Date.now(),
    },
    { merge: true }
  );
  scheduleAlerts(salonId);
}

/**
 * Libera o envio depois de atingir o limite, só no mês corrente: soma `extraMessages`
 * ao limite ou libera até o fim do mês. No dia 1º o limite volta ao normal.
 */
export async function releaseWhatsAppMessageLimit(
  salonId: string,
  params: { extraMessages?: number; untilMonthEnd?: boolean },
  uid: string
): Promise<WhatsAppLimitRelease> {
  const db = getAdminDb();
  const month = monthKey();
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, salonId);
    const settings = readLimitSettings((await tx.get(ref)).data());
    const current = settings.release && settings.release.month === month ? settings.release : null;
    const release: WhatsAppLimitRelease = {
      month,
      extraMessages: (current?.extraMessages || 0) + Math.max(0, Math.trunc(params.extraMessages || 0)),
      untilMonthEnd: params.untilMonthEnd === true || current?.untilMonthEnd === true,
      releasedBy: uid,
      releasedAt: Date.now(),
    };
    tx.set(ref, { whatsappLimitRelease: release, updatedAt: Date.now() }, { merge: true });
    return release;
  });
}

/** Avisos sem bloquear quem chamou (import dinâmico evita dependência circular). */
function scheduleAlerts(salonId: string) {
  void import("../lumi/usageAlerts.js").then((m) => m.checkUsageAlerts(salonId)).catch(() => null);
}
