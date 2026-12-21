import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "../shared/firebaseAdmin.js";

/**
 * Carteira de créditos da Lumi IA por salão.
 *
 * salons/{salonId}/lumiWallet/main        -> { balance, monthlyLimitCredits, totais, updatedAt }
 * salons/{salonId}/lumiLedger/{id}        -> extrato (uso, concessão, compra, ajuste)
 * salons/{salonId}/usageMonthly/{YYYY-MM} -> consumo do mês por ação + mensagens WhatsApp
 *
 * Escrita só pelo servidor (as regras do Firestore negam por padrão).
 * Fluxo de uso: reserva o preço fixo ANTES de chamar a IA; se a IA responder,
 * confirma (extrato + consumo do mês); se falhar, devolve. Saldo nunca negativo.
 */

export type LedgerType = "usage" | "grant" | "purchase" | "adjustment" | "bonus_out" | "bonus_return";

export interface LedgerEntry {
  type: LedgerType;
  credits: number; // positivo = entrada, negativo = saída
  balanceAfter: number;
  feature?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  uid?: string;
  note?: string;
  reference?: string;
  createdAt: number;
}

export class InsufficientCreditsError extends Error {
  status = 402;
  code = "LUMI_NO_CREDITS";
  needed: number;
  balance: number;
  constructor(needed: number, balance: number) {
    super(
      balance <= 0
        ? "Sua carteira da Lumi está sem créditos. Recarregue para continuar usando a IA."
        : `Créditos insuficientes: esta ação custa ${needed} crédito(s) e sua carteira tem ${balance}.`
    );
    this.needed = needed;
    this.balance = balance;
  }
}

export class MonthlyLimitError extends Error {
  status = 402;
  code = "LUMI_MONTHLY_LIMIT";
  constructor(limit: number) {
    super(
      `O limite mensal de ${limit} créditos da Lumi definido pelo salão foi atingido. O responsável pode ajustá-lo em Minha assinatura → Créditos Lumi IA.`
    );
  }
}

/** Mês corrente no fuso de São Paulo (YYYY-MM). */
export function monthKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

const walletRef = (db: Firestore, salonId: string) => db.doc(`salons/${salonId}/lumiWallet/main`);
const ledgerCol = (db: Firestore, salonId: string) => db.collection(`salons/${salonId}/lumiLedger`);
const usageRef = (db: Firestore, salonId: string, month: string) =>
  db.doc(`salons/${salonId}/usageMonthly/${month}`);

export async function getWallet(salonId: string) {
  const snap = await walletRef(getAdminDb(), salonId).get();
  const d = snap.exists ? snap.data() || {} : {};
  return {
    balance: Number(d.balance || 0),
    monthlyLimitCredits: Number(d.monthlyLimitCredits || 0),
    whatsappMonthlyLimitBrl: Number(d.whatsappMonthlyLimitBrl || 0),
    whatsappMonthlyLimitMessages: Number(d.whatsappMonthlyLimitMessages || 0),
    whatsappAlertAtMessages: Number(d.whatsappAlertAtMessages || 0),
    totalPurchased: Number(d.totalPurchased || 0),
    totalGranted: Number(d.totalGranted || 0),
    totalConsumed: Number(d.totalConsumed || 0),
    updatedAt: Number(d.updatedAt || 0),
  };
}

export async function setMonthlyLimit(salonId: string, credits: number, uid: string) {
  await walletRef(getAdminDb(), salonId).set(
    { monthlyLimitCredits: Math.max(0, Math.trunc(credits)), monthlyLimitUpdatedBy: uid, updatedAt: Date.now() },
    { merge: true }
  );
}

export async function setWhatsappMonthlyLimit(salonId: string, brl: number, uid: string) {
  await walletRef(getAdminDb(), salonId).set(
    { whatsappMonthlyLimitBrl: Math.max(0, Math.round(brl * 100) / 100), whatsappLimitUpdatedBy: uid, updatedAt: Date.now() },
    { merge: true }
  );
}

/** Confere limites e avisos sem bloquear quem chamou (import dinâmico evita dependência circular). */
function scheduleUsageAlerts(salonId: string) {
  void import("./usageAlerts.js").then((m) => m.checkUsageAlerts(salonId)).catch(() => null);
}

export async function listLedger(salonId: string, limit = 30) {
  const snap = await ledgerCol(getAdminDb(), salonId).orderBy("createdAt", "desc").limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as LedgerEntry) }));
}

export interface MonthlyUsage {
  month: string;
  totalCredits: number;
  lumi: Record<string, { count: number; credits: number }>;
  whatsapp: {
    template: number;
    service: number;
    /** Confirmadas como cobradas pela Meta no webhook de status, por categoria. */
    billable: Record<string, number>;
    /** Confirmadas como grátis pela Meta no webhook de status, por categoria. */
    free: Record<string, number>;
  };
}

function countMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) out[k] = n;
    }
  }
  return out;
}

export async function getMonthlyUsage(salonId: string, month: string): Promise<MonthlyUsage> {
  const snap = await usageRef(getAdminDb(), salonId, month).get();
  const d = snap.exists ? snap.data() || {} : {};
  const lumi: MonthlyUsage["lumi"] = {};
  for (const [k, v] of Object.entries((d.lumi || {}) as Record<string, { count?: number; credits?: number }>)) {
    lumi[k] = { count: Number(v?.count || 0), credits: Number(v?.credits || 0) };
  }
  return {
    month,
    totalCredits: Number(d.totalCredits || 0),
    lumi,
    whatsapp: {
      template: Number(d.whatsapp?.template || 0),
      service: Number(d.whatsapp?.service || 0),
      billable: countMap(d.whatsapp?.billable),
      free: countMap(d.whatsapp?.free),
    },
  };
}

/**
 * Reserva o preço da ação. Lança InsufficientCreditsError ou MonthlyLimitError.
 */
export async function reserveCredits(salonId: string, credits: number): Promise<void> {
  const db = getAdminDb();
  const month = monthKey();
  await db.runTransaction(async (tx) => {
    const ref = walletRef(db, salonId);
    const [snap, usageSnap] = await Promise.all([tx.get(ref), tx.get(usageRef(db, salonId, month))]);
    const data = snap.data() || {};
    const balance = Number(data.balance || 0);
    const limit = Number(data.monthlyLimitCredits || 0);
    const usedThisMonth = Number(usageSnap.data()?.totalCredits || 0);
    if (limit > 0 && usedThisMonth + credits > limit) throw new MonthlyLimitError(limit);
    if (balance < credits) throw new InsufficientCreditsError(credits, balance);
    tx.set(ref, { balance: balance - credits, updatedAt: Date.now() }, { merge: true });
  });
}

/** Devolve uma reserva (a IA falhou). */
export async function releaseReservation(salonId: string, credits: number): Promise<void> {
  await walletRef(getAdminDb(), salonId).set(
    { balance: FieldValue.increment(credits), updatedAt: Date.now() },
    { merge: true }
  );
}

/** Confirma a reserva: extrato + consumo do mês. Retorna o saldo atual. */
export async function commitReservation(
  salonId: string,
  credits: number,
  entry: Omit<LedgerEntry, "type" | "credits" | "balanceAfter" | "createdAt"> & { feature: string }
): Promise<number> {
  const db = getAdminDb();
  const month = monthKey();
  const committed = await db.runTransaction(async (tx) => {
    const ref = walletRef(db, salonId);
    const snap = await tx.get(ref);
    const data = snap.data() || {};
    const balance = Number(data.balance || 0);
    tx.set(ref, { totalConsumed: Number(data.totalConsumed || 0) + credits, updatedAt: Date.now() }, { merge: true });
    tx.set(
      usageRef(db, salonId, month),
      {
        month,
        totalCredits: FieldValue.increment(credits),
        lumi: { [entry.feature]: { count: FieldValue.increment(1), credits: FieldValue.increment(credits) } },
        updatedAt: Date.now(),
      },
      { merge: true }
    );
    tx.set(ledgerCol(db, salonId).doc(), {
      ...stripUndefined(entry),
      type: "usage",
      credits: -credits,
      balanceAfter: balance,
      createdAt: Date.now(),
    });
    return balance;
  });
  scheduleUsageAlerts(salonId);
  return committed;
}

/**
 * Conta uma mensagem de WhatsApp enviada pela API oficial, sem conferir limite.
 * Os envios do sistema usam `reserveOutgoing` (server/whatsapp/usageCounter.ts), que confere o
 * limite de mensagens do mês e já conta. Mantido por compatibilidade.
 */
export async function recordWhatsAppSend(salonId: string, kind: "template" | "service"): Promise<void> {
  const month = monthKey();
  await usageRef(getAdminDb(), salonId, month)
    .set({ month, whatsapp: { [kind]: FieldValue.increment(1) }, updatedAt: Date.now() }, { merge: true })
    .catch((e) => console.warn("[usageMonthly] falha ao contar mensagem", e));
  scheduleUsageAlerts(salonId);
}

/**
 * Credita a carteira (concessão manual, compra, ajuste).
 * Com `idempotencyKey`, a mesma operação nunca credita duas vezes.
 */
export async function addCredits(
  salonId: string,
  credits: number,
  type: Exclude<LedgerType, "usage" | "bonus_out" | "bonus_return">,
  meta: { uid?: string; note?: string; reference?: string; idempotencyKey?: string }
): Promise<{ balance: number; duplicated: boolean }> {
  if (!Number.isInteger(credits) || credits === 0) throw new Error("Quantidade de créditos inválida.");
  const db = getAdminDb();
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, salonId);
    const entryRef = meta.idempotencyKey
      ? ledgerCol(db, salonId).doc(meta.idempotencyKey.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120))
      : ledgerCol(db, salonId).doc();
    const [snap, existing] = await Promise.all([tx.get(ref), tx.get(entryRef)]);
    const data = snap.data() || {};
    if (meta.idempotencyKey && existing.exists) {
      return { balance: Number(data.balance || 0), duplicated: true };
    }
    const balance = Number(data.balance || 0) + credits;
    if (balance < 0) throw new Error("O ajuste deixaria a carteira negativa.");
    const patch: Record<string, number> = { balance, updatedAt: Date.now() };
    if (type === "purchase") patch.totalPurchased = Number(data.totalPurchased || 0) + credits;
    if (type === "grant") patch.totalGranted = Number(data.totalGranted || 0) + credits;
    tx.set(ref, patch, { merge: true });
    tx.set(entryRef, {
      ...stripUndefined({ uid: meta.uid, note: meta.note, reference: meta.reference }),
      type,
      credits,
      balanceAfter: balance,
      createdAt: Date.now(),
    });
    return { balance, duplicated: false };
  });
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
