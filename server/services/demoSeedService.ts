/**
 * Prepara os dados da conta demonstração com o Firebase Admin.
 *
 * A demonstração é somente leitura para quem a visita (regras do Firestore + bloqueio no
 * servidor). Os dados de exemplo são regravados aqui uma vez por dia (fuso de São Paulo),
 * para que "hoje" na agenda seja sempre hoje, e qualquer documento que não faça parte
 * dos dados de exemplo é apagado.
 */
import type { CollectionReference, DocumentReference, Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import {
  buildTutorialSeed,
  DEMO_SALON_ID,
  DEMO_SEED_VERSION,
  type SeedWrite,
} from "../../src/lib/demo/tutorialSeed.js";

export const DEMO_TIMEZONE = "America/Sao_Paulo";
const BATCH_SIZE = 400;

export function todayInSaoPaulo(date: Date = new Date()): string {
  // en-CA formata como YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DEMO_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out;
  }
  return value;
}

async function pruneCollection(db: Firestore, col: CollectionReference, keep: Set<string>): Promise<number> {
  let removed = 0;
  const refs: DocumentReference[] = await col.listDocuments();
  for (const ref of refs) {
    if (!keep.has(ref.path)) {
      await db.recursiveDelete(ref);
      removed += 1;
      continue;
    }
    for (const sub of await ref.listCollections()) {
      removed += await pruneCollection(db, sub, keep);
    }
  }
  return removed;
}

export interface DemoSeedResult {
  seeded: boolean;
  day: string;
  writes?: number;
  removed?: number;
}

export async function ensureDemoSeed(opts: {
  uid: string;
  email: string;
  name: string;
  force?: boolean;
}): Promise<DemoSeedResult> {
  const db = getAdminDb();
  const day = todayInSaoPaulo();
  const salonRef = db.collection("salons").doc(DEMO_SALON_ID);
  const snap = await salonRef.get();
  const current = snap.exists ? snap.data() || {} : {};

  if (
    !opts.force &&
    current.demoSeedDay === day &&
    Number(current.demoSeedVersion || 0) === DEMO_SEED_VERSION &&
    current.ownerId === opts.uid
  ) {
    return { seeded: false, day };
  }

  const writes: SeedWrite[] = buildTutorialSeed({
    uid: opts.uid,
    email: opts.email,
    name: opts.name,
    now: Date.now(),
    todayStr: day,
  });

  const keep = new Set(writes.map((w) => w.path));
  let removed = 0;
  for (const col of await salonRef.listCollections()) {
    removed += await pruneCollection(db, col, keep);
  }

  for (let i = 0; i < writes.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const w of writes.slice(i, i + BATCH_SIZE)) {
      const data = stripUndefined(w.data) as Record<string, unknown>;
      // Documento do salão em merge (preserva createdAt); o resto é regravado por inteiro.
      if (w.merge || w.path === `salons/${DEMO_SALON_ID}`) batch.set(db.doc(w.path), data, { merge: true });
      else batch.set(db.doc(w.path), data);
    }
    await batch.commit();
  }

  return { seeded: true, day, writes: writes.length, removed };
}
