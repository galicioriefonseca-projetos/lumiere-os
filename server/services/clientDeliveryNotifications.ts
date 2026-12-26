import { getAdminDb, getAdminMessaging } from "../shared/firebaseAdmin.js";
import { env } from "../config/env.js";
import { DEAD_TOKEN_CODES, collectTokensFromDoc, pruneDeadToken } from "./fcmNotifications.js";

/**
 * Aviso no celular do cliente da agência no dia em que uma entrega fica pronta
 * (ex.: postagem programada no perfil do Google). Cada entrega avisa uma vez só.
 */

/** Data de hoje no horário de Brasília, no formato AAAA-MM-DD. */
export function todayInBrazil(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

interface DeliveryDoc {
  ref: FirebaseFirestore.DocumentReference;
  clientId: string;
  title: string;
  category: string;
}

export function buildDeliveryPushCopy(items: Array<{ title: string; category: string }>, agencyName: string) {
  const onlyGoogle = items.every((i) => i.category === "google_meu_negocio");
  const isPost = (t: string) => /post/i.test(t);
  if (items.length === 1) {
    const item = items[0];
    if (item.category === "google_meu_negocio" && isPost(item.title)) {
      return { title: "Sua postagem foi publicada no Google ✅", body: "Já está no ar no seu perfil do Google. Toque para ver e conferir no perfil." };
    }
    return { title: `${agencyName}: entrega feita hoje ✅`, body: `${item.title}. Toque para ver os detalhes.` };
  }
  return {
    title: onlyGoogle ? `Seu perfil do Google foi atualizado hoje ✅` : `${agencyName}: ${items.length} entregas feitas hoje ✅`,
    body: `${items.map((i) => i.title).slice(0, 3).join(", ")}${items.length > 3 ? "…" : ""}. Toque para conferir.`,
  };
}

/** Avisa os clientes de uma agência sobre as entregas concluídas com a data informada. */
export async function notifyClientDeliveriesForDay(params: {
  salonId: string;
  ymd: string;
  clientId?: string;
}): Promise<{ clients: number; pushSent: number }> {
  const adminDb = getAdminDb();
  const snap = await adminDb.collection(`salons/${params.salonId}/deliverables`).where("dueDate", "==", params.ymd).get();

  const byClient = new Map<string, DeliveryDoc[]>();
  snap.forEach((doc) => {
    const d = doc.data() || {};
    if (d.status !== "completed" || d.clientNotifiedAt || !d.clientId) return;
    if (params.clientId && d.clientId !== params.clientId) return;
    const list = byClient.get(d.clientId) || [];
    list.push({ ref: doc.ref, clientId: d.clientId, title: String(d.title || "Entrega"), category: String(d.category || "geral") });
    byClient.set(d.clientId, list);
  });
  if (byClient.size === 0) return { clients: 0, pushSent: 0 };

  const salonSnap = await adminDb.doc(`salons/${params.salonId}`).get();
  const agencyName = String(salonSnap.data()?.name || "Sua agência");
  const messaging = getAdminMessaging();
  let pushSent = 0;

  for (const [clientId, items] of byClient) {
    // Marca antes de enviar: mesmo com falha, ninguém recebe o mesmo aviso duas vezes
    const now = Date.now();
    await Promise.all(items.map((i) => i.ref.set({ clientNotifiedAt: now }, { merge: true })));

    const tokenSources = new Map<string, FirebaseFirestore.DocumentReference[]>();
    const usersSnap = await adminDb.collection("users").where("clientId", "==", clientId).get();
    usersSnap.forEach((u) => {
      const data = u.data() || {};
      if (data.salonId && data.salonId !== params.salonId) return;
      collectTokensFromDoc(u, tokenSources);
    });
    if (tokenSources.size === 0) continue;

    const copy = buildDeliveryPushCopy(items, agencyName);
    const link = "/portal?tab=growth";
    await Promise.all(
      Array.from(tokenSources.entries()).map(async ([token, refs]) => {
        try {
          await messaging.send({
            token,
            notification: { title: copy.title, body: copy.body },
            data: { type: "client_delivery", title: copy.title, body: copy.body, click_action: link },
            webpush: {
              headers: { Urgency: "normal" },
              notification: {
                title: copy.title,
                body: copy.body,
                icon: "/icons/icon-192x192.png",
                badge: "/icons/icon-192x192.png",
                tag: `client-delivery-${params.ymd}`,
                renotify: true,
              },
              fcmOptions: { link },
            },
          });
          pushSent += 1;
        } catch (err: unknown) {
          const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code?: unknown }).code || "") : "";
          if (DEAD_TOKEN_CODES.has(code)) await pruneDeadToken(token, refs);
        }
      })
    );
  }
  return { clients: byClient.size, pushSent };
}

/** Rotina diária: todas as agências, entregas com a data de hoje. */
export async function runDailyClientDeliveryNotifications(): Promise<{ salons: number; clients: number; pushSent: number }> {
  const adminDb = getAdminDb();
  const emails = env.app.agencyOwnerEmails.slice(0, 30);
  if (emails.length === 0) return { salons: 0, clients: 0, pushSent: 0 };
  const salons = await adminDb.collection("salons").where("ownerEmail", "in", emails).get();
  const ymd = todayInBrazil();
  let clients = 0;
  let pushSent = 0;
  for (const s of salons.docs) {
    const r = await notifyClientDeliveriesForDay({ salonId: s.id, ymd });
    clients += r.clients;
    pushSent += r.pushSent;
  }
  return { salons: salons.size, clients, pushSent };
}
