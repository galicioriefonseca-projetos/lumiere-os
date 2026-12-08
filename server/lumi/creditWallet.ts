import type { Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "../shared/firebaseAdmin.js";

/**
 * Carteira de créditos da Lumi IA por salão.
 *
 * salons/{salonId}/lumiWallet/main   -> { balance, totalPurchased, totalGranted, totalConsumed, updatedAt }
 * salons/{salonId}/lumiLedger/{id}   -> extrato (débito, estorno, concessão, compra)
 *
 * Escrita só pelo servidor (regras do Firestore negam por padrão).
 * Fluxo de uso: reserva o máximo estimado ANTES de chamar a IA, depois acerta
 * pelo uso real e devolve a diferença. O saldo nunca fica negativo.
 */

export type LedgerType = "usage" | "grant" | "purchase" | "adjustment";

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
        : `Créditos insuficientes: esta ação pode usar até ${needed} créditos e sua carteira tem ${balance}.`
    );
    this.needed = needed;
    this.balance = balance;
  }
}

const walletRef = (db: Firestore, salonId: string) => db.doc(`salons/${salonId}/lumiWallet/main`);
const ledgerCol = (db: Firestore, salonId: string) => db.collection(`salons/${salonId}/lumiLedger`);

export async function getWallet(salonId: string) {
  const snap = await walletRef(getAdminDb(), salonId).get();
  const d = snap.exists ? snap.data() || {} : {};
  return {
    balance: Number(d.balance || 0),
    totalPurchased: Number(d.totalPurchased || 0),
    totalGranted: Number(d.totalGranted || 0),
    totalConsumed: Number(d.totalConsumed || 0),
    updatedAt: Number(d.updatedAt || 0),
  };
}

export async function listLedger(salonId: string, limit = 30) {
  const snap = await ledgerCol(getAdminDb(), salonId).orderBy("createdAt", "desc").limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as LedgerEntry) }));
}

/** Reserva créditos (debita o máximo estimado). Lança InsufficientCreditsError. */
export async function reserveCredits(salonId: string, credits: number): Promise<number> {
  const db = getAdminDb();
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, salonId);
    const snap = await tx.get(ref);
    const balance = Number(snap.data()?.balance || 0);
    if (balance < credits) throw new InsufficientCreditsError(credits, balance);
    tx.set(ref, { balance: balance - credits, updatedAt: Date.now() }, { merge: true });
    return balance - credits;
  });
}

/**
 * Acerta a reserva: devolve (reserved - charged) e grava UMA linha no extrato
 * com o consumo real. charged = 0 devolve tudo e não grava extrato.
 */
export async function settleReservation(
  salonId: string,
  reserved: number,
  charged: number,
  entry: Omit<LedgerEntry, "type" | "credits" | "balanceAfter" | "createdAt">
): Promise<number> {
  const db = getAdminDb();
  const finalCharge = Math.max(0, Math.min(charged, reserved));
  const refund = reserved - finalCharge;
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, salonId);
    const snap = await tx.get(ref);
    const data = snap.data() || {};
    const balance = Number(data.balance || 0) + refund;
    tx.set(
      ref,
      {
        balance,
        totalConsumed: Number(data.totalConsumed || 0) + finalCharge,
        updatedAt: Date.now(),
      },
      { merge: true }
    );
    if (finalCharge > 0) {
      tx.set(ledgerCol(db, salonId).doc(), {
        ...stripUndefined(entry),
        type: "usage",
        credits: -finalCharge,
        balanceAfter: balance,
        createdAt: Date.now(),
      });
    }
    return balance;
  });
}

/**
 * Credita a carteira (concessão manual, compra, ajuste).
 * Com `idempotencyKey`, a mesma operação nunca credita duas vezes
 * (o id do lançamento no extrato é a própria chave).
 */
export async function addCredits(
  salonId: string,
  credits: number,
  type: Exclude<LedgerType, "usage">,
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
