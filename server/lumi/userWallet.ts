import { type Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { InsufficientCreditsError } from "./creditWallet.js";

/**
 * Carteira pessoal da Lumi (profissionais e qualquer usuário), presa à PESSOA (uid).
 *
 * users/{uid}/lumiWallet/main -> {
 *   purchased: créditos comprados pela própria pessoa (sempre dela),
 *   bonus: { [salonId]: créditos bonificados pelo salão (voltam ao salão no desligamento) },
 *   totalConsumed, updatedAt
 * }
 * users/{uid}/lumiLedger/{id} -> extrato pessoal
 *
 * Ao usar, gasta primeiro a bonificação do salão ATUAL (vínculo ativo) e depois a compra própria.
 * Escrita só pelo servidor (as regras do Firestore negam por padrão).
 */

export interface UserWalletData {
  purchased: number;
  bonus: Record<string, number>;
  totalConsumed: number;
  updatedAt: number;
}

const walletRef = (db: Firestore, uid: string) => db.doc(`users/${uid}/lumiWallet/main`);
const ledgerCol = (db: Firestore, uid: string) => db.collection(`users/${uid}/lumiLedger`);
const salonWalletRef = (db: Firestore, salonId: string) => db.doc(`salons/${salonId}/lumiWallet/main`);
const salonLedgerCol = (db: Firestore, salonId: string) => db.collection(`salons/${salonId}/lumiLedger`);

function parseWallet(d: Record<string, unknown> | undefined): UserWalletData {
  const bonusRaw = (d?.bonus || {}) as Record<string, unknown>;
  const bonus: Record<string, number> = {};
  for (const [k, v] of Object.entries(bonusRaw)) {
    const n = Number(v || 0);
    if (n > 0) bonus[k] = n;
  }
  return {
    purchased: Number(d?.purchased || 0),
    bonus,
    totalConsumed: Number(d?.totalConsumed || 0),
    updatedAt: Number(d?.updatedAt || 0),
  };
}

export async function getUserWallet(uid: string): Promise<UserWalletData> {
  const snap = await walletRef(getAdminDb(), uid).get();
  return parseWallet(snap.data());
}

export async function listUserLedger(uid: string, limit = 30) {
  const snap = await ledgerCol(getAdminDb(), uid).orderBy("createdAt", "desc").limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
}

// ---------------------------------------------------------------------------
// Vínculo com o salão
// ---------------------------------------------------------------------------

function isActiveDoc(d: Record<string, unknown> | undefined) {
  if (!d) return false;
  return d.isActive !== false && d.active !== false && !d.deletedAt && d.status !== "inactive";
}

/** Salão com o qual a pessoa tem vínculo ATIVO agora (ou null). */
export async function getActiveSalonId(uid: string): Promise<string | null> {
  const db = getAdminDb();
  const userSnap = await db.doc(`users/${uid}`).get();
  const user = userSnap.data() || {};
  const salonId = typeof user.salonId === "string" ? user.salonId : "";
  if (!salonId || user.isActive === false) return null;

  const salonSnap = await db.doc(`salons/${salonId}`).get();
  if (!salonSnap.exists) return null;
  if (salonSnap.data()?.ownerId === uid) return salonId;

  const byId = await db.doc(`salons/${salonId}/professionals/${uid}`).get();
  if (byId.exists) return isActiveDoc(byId.data()) ? salonId : null;
  const byField = await db.collection(`salons/${salonId}/professionals`).where("userId", "==", uid).limit(1).get();
  if (!byField.empty) return isActiveDoc(byField.docs[0].data()) ? salonId : null;

  // Gerente/recepção sem ficha de profissional: vale o vínculo do perfil.
  return ["manager", "admin", "receptionist", "attendant"].includes(String(user.role || "")) ? salonId : null;
}

/** Descobre o usuário (uid) ligado a uma ficha de profissional do salão. */
export async function resolveProfessionalUser(salonId: string, professionalId: string): Promise<string | null> {
  const db = getAdminDb();
  const snap = await db.doc(`salons/${salonId}/professionals/${professionalId}`).get();
  if (!snap.exists) return null;
  const d = snap.data() || {};
  const candidates = [d.userId, d.linkedUserId, d.professionalId, professionalId].filter(
    (v): v is string => typeof v === "string" && v.length > 0
  );
  for (const uid of candidates) {
    const u = await db.doc(`users/${uid}`).get();
    if (u.exists && u.data()?.salonId === salonId) return uid;
  }
  if (typeof d.email === "string" && d.email) {
    const byEmail = await db.collection("users").where("email", "==", d.email.toLowerCase()).limit(2).get();
    const match = byEmail.docs.find((u) => u.data().salonId === salonId);
    if (match) return match.id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Bonificação: transfere da carteira do salão para a da pessoa
// ---------------------------------------------------------------------------

export async function grantBonus(params: {
  salonId: string;
  uid: string;
  credits: number;
  reason: string;
  grantedBy: string;
  professionalName: string;
}): Promise<{ salonBalance: number; userBonus: number }> {
  const { salonId, uid, credits, reason, grantedBy, professionalName } = params;
  if (!Number.isInteger(credits) || credits <= 0) throw new Error("Quantidade de créditos inválida.");
  const db = getAdminDb();
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const sRef = salonWalletRef(db, salonId);
    const uRef = walletRef(db, uid);
    const [sSnap, uSnap] = await Promise.all([tx.get(sRef), tx.get(uRef)]);
    const salonBalance = Number(sSnap.data()?.balance || 0);
    if (salonBalance < credits) throw new InsufficientCreditsError(credits, salonBalance);
    const w = parseWallet(uSnap.data());
    const userBonus = (w.bonus[salonId] || 0) + credits;

    tx.set(
      sRef,
      {
        balance: salonBalance - credits,
        totalBonusGiven: Number(sSnap.data()?.totalBonusGiven || 0) + credits,
        updatedAt: now,
      },
      { merge: true }
    );
    tx.set(uRef, { bonus: { [salonId]: userBonus }, updatedAt: now }, { merge: true });
    tx.set(salonLedgerCol(db, salonId).doc(), {
      type: "bonus_out",
      credits: -credits,
      balanceAfter: salonBalance - credits,
      note: `Bonificação para ${professionalName}: ${reason}`,
      uid: grantedBy,
      reference: uid,
      createdAt: now,
    });
    tx.set(ledgerCol(db, uid).doc(), {
      type: "bonus_in",
      credits,
      salonId,
      note: reason,
      uid: grantedBy,
      createdAt: now,
    });
    return { salonBalance: salonBalance - credits, userBonus };
  });
}

/**
 * Devolve ao salão a bonificação ainda não usada (desligamento).
 * Idempotente: sem saldo bonificado, não faz nada.
 */
export async function reclaimBonus(salonId: string, uid: string, reason: string, by: string): Promise<number> {
  const db = getAdminDb();
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const sRef = salonWalletRef(db, salonId);
    const uRef = walletRef(db, uid);
    const [sSnap, uSnap] = await Promise.all([tx.get(sRef), tx.get(uRef)]);
    const w = parseWallet(uSnap.data());
    const amount = w.bonus[salonId] || 0;
    if (amount <= 0) return 0;
    const salonBalance = Number(sSnap.data()?.balance || 0) + amount;
    tx.set(sRef, { balance: salonBalance, updatedAt: now }, { merge: true });
    tx.set(uRef, { bonus: { [salonId]: 0 }, updatedAt: now }, { merge: true });
    tx.set(salonLedgerCol(db, salonId).doc(), {
      type: "bonus_return",
      credits: amount,
      balanceAfter: salonBalance,
      note: `Bonificação não usada devolvida (${reason})`,
      uid: by,
      reference: uid,
      createdAt: now,
    });
    tx.set(ledgerCol(db, uid).doc(), {
      type: "bonus_return",
      credits: -amount,
      salonId,
      note: `Devolvido ao salão (${reason})`,
      createdAt: now,
    });
    return amount;
  });
}

/** Devolve bonificações de salões com os quais a pessoa não tem mais vínculo ativo. */
export async function reclaimStaleBonuses(uid: string): Promise<void> {
  const wallet = await getUserWallet(uid);
  const salons = Object.keys(wallet.bonus);
  if (salons.length === 0) return;
  const active = await getActiveSalonId(uid);
  for (const salonId of salons) {
    if (salonId !== active) {
      await reclaimBonus(salonId, uid, "vínculo encerrado", "system").catch((e) =>
        console.error("[Lumi] falha ao devolver bonificação", salonId, uid, e)
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Consumo (reserva -> confirma/devolve), bonificação do salão atual primeiro
// ---------------------------------------------------------------------------

export interface UserReservation {
  uid: string;
  salonId: string | null;
  fromBonus: number;
  fromPurchased: number;
}

export async function reserveUserCredits(uid: string, credits: number): Promise<UserReservation> {
  await reclaimStaleBonuses(uid);
  const salonId = await getActiveSalonId(uid);
  const db = getAdminDb();
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, uid);
    const w = parseWallet((await tx.get(ref)).data());
    const bonusAvail = salonId ? w.bonus[salonId] || 0 : 0;
    const total = bonusAvail + w.purchased;
    if (total < credits) throw new InsufficientCreditsError(credits, total);
    const fromBonus = Math.min(bonusAvail, credits);
    const fromPurchased = credits - fromBonus;
    const patch: Record<string, unknown> = { purchased: w.purchased - fromPurchased, updatedAt: Date.now() };
    if (salonId && fromBonus > 0) patch.bonus = { [salonId]: bonusAvail - fromBonus };
    tx.set(ref, patch, { merge: true });
    return { uid, salonId, fromBonus, fromPurchased };
  });
}

export async function releaseUserCredits(r: UserReservation): Promise<void> {
  const db = getAdminDb();
  await db.runTransaction(async (tx) => {
    const ref = walletRef(db, r.uid);
    const w = parseWallet((await tx.get(ref)).data());
    const patch: Record<string, unknown> = { purchased: w.purchased + r.fromPurchased, updatedAt: Date.now() };
    if (r.salonId && r.fromBonus > 0) patch.bonus = { [r.salonId]: (w.bonus[r.salonId] || 0) + r.fromBonus };
    tx.set(ref, patch, { merge: true });
  });
}

export async function commitUserCredits(
  r: UserReservation,
  entry: { feature: string; model?: string; inputTokens?: number; outputTokens?: number; costUsd?: number }
): Promise<number> {
  const db = getAdminDb();
  const credits = r.fromBonus + r.fromPurchased;
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, r.uid);
    const w = parseWallet((await tx.get(ref)).data());
    tx.set(ref, { totalConsumed: w.totalConsumed + credits, updatedAt: Date.now() }, { merge: true });
    tx.set(ledgerCol(db, r.uid).doc(), {
      type: "usage",
      credits: -credits,
      fromBonus: r.fromBonus,
      fromPurchased: r.fromPurchased,
      ...(r.salonId ? { salonId: r.salonId } : {}),
      ...Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined)),
      createdAt: Date.now(),
    });
    const bonusLeft = r.salonId ? w.bonus[r.salonId] || 0 : 0;
    return bonusLeft + w.purchased;
  });
}

/** Credita compra própria (idempotente pelo id do pagamento). */
export async function addPurchasedUserCredits(
  uid: string,
  credits: number,
  meta: { paymentId: string; note: string }
): Promise<{ duplicated: boolean }> {
  const db = getAdminDb();
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, uid);
    const entryRef = ledgerCol(db, uid).doc(`asaas_${meta.paymentId}`.replace(/[^A-Za-z0-9_-]/g, "_"));
    const [snap, existing] = await Promise.all([tx.get(ref), tx.get(entryRef)]);
    if (existing.exists) return { duplicated: true };
    const w = parseWallet(snap.data());
    tx.set(ref, { purchased: w.purchased + credits, updatedAt: Date.now() }, { merge: true });
    tx.set(entryRef, {
      type: "purchase",
      credits,
      note: meta.note,
      reference: meta.paymentId,
      createdAt: Date.now(),
    });
    return { duplicated: false };
  });
}

/** Estorno de compra própria: retira só o que ainda está no saldo comprado. */
export async function removePurchasedUserCredits(uid: string, credits: number, paymentId: string): Promise<number> {
  const db = getAdminDb();
  return db.runTransaction(async (tx) => {
    const ref = walletRef(db, uid);
    const entryRef = ledgerCol(db, uid).doc(`asaas_refund_${paymentId}`.replace(/[^A-Za-z0-9_-]/g, "_"));
    const [snap, existing] = await Promise.all([tx.get(ref), tx.get(entryRef)]);
    if (existing.exists) return 0;
    const w = parseWallet(snap.data());
    const amount = Math.min(credits, w.purchased);
    tx.set(ref, { purchased: w.purchased - amount, updatedAt: Date.now() }, { merge: true });
    tx.set(entryRef, {
      type: "refund",
      credits: -amount,
      note: "Estorno de compra",
      reference: paymentId,
      createdAt: Date.now(),
    });
    return amount;
  });
}
