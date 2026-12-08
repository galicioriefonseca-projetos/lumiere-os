import { getAdminDb } from "../shared/firebaseAdmin.js";
import { asaasProvider } from "../billing/AsaasProvider.js";
import { getAsaasSettings } from "../billing/asaasConfig.js";
import { billingService } from "../billing/BillingService.js";
import { getLumiCreditConfig } from "./creditConfig.js";
import { isClaudeConfigured } from "./claudeClient.js";
import { addCredits, getWallet } from "./creditWallet.js";

/**
 * Compra de pacotes de créditos da Lumi via Asaas (Pix, boleto ou cartão).
 *
 * 1) createCreditPurchase: cria a cobrança avulsa e salva salons/{id}/lumiPurchases/{purchaseId}.
 * 2) Webhook do Asaas (PAYMENT_CONFIRMED / PAYMENT_RECEIVED) com
 *    externalReference "lumicredits:{salonId}:{purchaseId}" credita a carteira
 *    (idempotente pelo id do pagamento) e lança a DESPESA no Financeiro do salão.
 * 3) Estorno/chargeback: retira os créditos ainda não usados e lança o estorno no Financeiro.
 */

export const LUMI_FINANCE_CATEGORY = "Tecnologia — Lumi IA";
const REF_PREFIX = "lumicredits:";
const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export class PurchaseError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Data de hoje (YYYY-MM-DD) no fuso de São Paulo. */
function todayYmd(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function buildPurchaseReference(salonId: string, purchaseId: string) {
  return `${REF_PREFIX}${salonId}:${purchaseId}`;
}

export function parsePurchaseReference(ref: string): { salonId: string; purchaseId: string } | null {
  if (!ref.startsWith(REF_PREFIX)) return null;
  const [salonId, purchaseId] = ref.slice(REF_PREFIX.length).split(":");
  if (!salonId || !purchaseId || !SAFE_ID.test(salonId) || !SAFE_ID.test(purchaseId)) return null;
  return { salonId, purchaseId };
}

export function isCreditPurchaseReference(ref: string) {
  return ref.startsWith(REF_PREFIX);
}

export async function createCreditPurchase(
  salonId: string,
  salonData: Record<string, unknown>,
  uid: string,
  packId: string
): Promise<{ purchaseId: string; invoiceUrl: string; reused: boolean }> {
  const config = await getLumiCreditConfig();
  // Não vende créditos enquanto a IA não puder ser entregue.
  if (!config.enabled || !isClaudeConfigured()) {
    throw new PurchaseError(503, "A venda de créditos abre assim que a Lumi IA estiver ativa. Por enquanto, use as análises básicas gratuitas.");
  }
  const pack = config.packs.find((p) => p.id === packId && p.active);
  if (!pack) throw new PurchaseError(400, "Pacote indisponível.");

  const db = getAdminDb();
  const purchases = db.collection(`salons/${salonId}/lumiPurchases`);

  // Evita cobranças duplicadas: reaproveita a fatura pendente do mesmo pacote criada na última hora.
  // Consulta só por igualdade (sem índice composto); poucas compras pendentes por salão.
  const recent = await purchases.where("status", "==", "pending").limit(20).get();
  const reusable = recent.docs.find((d) => {
    const p = d.data();
    return p.packId === pack.id && p.invoiceUrl && Date.now() - Number(p.createdAt || 0) < 60 * 60 * 1000;
  });
  if (reusable) {
    return { purchaseId: reusable.id, invoiceUrl: String(reusable.data().invoiceUrl), reused: true };
  }

  const settings = await getAsaasSettings(db);
  if (!settings.apiKey) {
    throw new PurchaseError(503, "O pagamento online ainda não está configurado. Fale com o suporte para recarregar.");
  }

  let customerId: string;
  try {
    customerId = await billingService.ensureCustomer(salonId, salonData);
  } catch (err) {
    throw new PurchaseError(
      400,
      err instanceof Error && /CPF|CNPJ|e-mail/i.test(err.message)
        ? "Complete os dados de faturamento (nome, e-mail e CPF/CNPJ) em Minha assinatura → Pagamento antes de comprar créditos."
        : "Não foi possível identificar o salão no sistema de pagamento. Tente novamente."
    );
  }

  const ref = purchases.doc();
  const payment = await asaasProvider.createPayment(settings.mode, settings.apiKey, {
    customer: customerId,
    value: pack.priceBrl,
    dueDate: todayYmd(1),
    description: `LumièreOS — ${pack.credits} créditos da Lumi IA`,
    externalReference: buildPurchaseReference(salonId, ref.id),
  });
  if (!payment?.id || !payment.invoiceUrl) {
    throw new PurchaseError(502, "O sistema de pagamento não retornou a fatura. Tente novamente.");
  }

  await ref.set({
    packId: pack.id,
    credits: pack.credits,
    priceBrl: pack.priceBrl,
    status: "pending",
    asaasPaymentId: payment.id,
    invoiceUrl: payment.invoiceUrl,
    createdBy: uid,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  return { purchaseId: ref.id, invoiceUrl: payment.invoiceUrl, reused: false };
}

export async function listPendingPurchases(salonId: string) {
  const snap = await getAdminDb()
    .collection(`salons/${salonId}/lumiPurchases`)
    .where("status", "==", "pending")
    .limit(20)
    .get();
  return snap.docs
    .map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id }) as Record<string, unknown> & { id: string })
    .filter((p) => Date.now() - Number(p.createdAt || 0) < 3 * 86_400_000)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
    .slice(0, 5)
    .map((p) => ({
      id: p.id,
      credits: Number(p.credits || 0),
      priceBrl: Number(p.priceBrl || 0),
      invoiceUrl: String(p.invoiceUrl || ""),
      createdAt: Number(p.createdAt || 0),
    }));
}

const BILLING_TYPE_TO_METHOD: Record<string, string> = {
  PIX: "pix",
  CREDIT_CARD: "credit_card",
  DEBIT_CARD: "debit_card",
  BOLETO: "transfer",
};

const PAID_EVENTS = new Set(["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"]);
const REVERSAL_EVENTS = new Set(["PAYMENT_REFUNDED", "PAYMENT_CHARGEBACK_REQUESTED", "PAYMENT_CHARGEBACK_DISPUTE"]);
const CANCEL_EVENTS = new Set(["PAYMENT_DELETED", "PAYMENT_OVERDUE"]);

interface AsaasPaymentPayload {
  id?: string;
  value?: number;
  billingType?: string;
  externalReference?: string;
}

/** Trata eventos do Asaas de compras de créditos. Sempre seguro para repetir (idempotente). */
export async function handleCreditPurchaseEvent(event: string, payment: AsaasPaymentPayload): Promise<string> {
  const parsed = parsePurchaseReference(String(payment?.externalReference || ""));
  const paymentId = String(payment?.id || "");
  if (!parsed || !paymentId) return "ignored:invalid-reference";

  const db = getAdminDb();
  const purchaseRef = db.doc(`salons/${parsed.salonId}/lumiPurchases/${parsed.purchaseId}`);
  const purchaseSnap = await purchaseRef.get();
  if (!purchaseSnap.exists) {
    console.warn("[Lumi compra] Compra não encontrada para o pagamento", paymentId, parsed);
    return "ignored:purchase-not-found";
  }
  const purchase = purchaseSnap.data() || {};
  if (purchase.asaasPaymentId && purchase.asaasPaymentId !== paymentId) {
    console.warn("[Lumi compra] Pagamento não confere com a compra", paymentId, purchase.asaasPaymentId);
    return "ignored:payment-mismatch";
  }
  const credits = Number(purchase.credits || 0);
  const priceBrl = Number(purchase.priceBrl || 0);
  const financeCol = db.collection(`salons/${parsed.salonId}/financialTransactions`);
  const now = Date.now();

  if (PAID_EVENTS.has(event)) {
    if (Number(payment.value || 0) + 0.01 < priceBrl) {
      console.error("[Lumi compra] Valor pago menor que o pacote", paymentId, payment.value, priceBrl);
      return "ignored:value-mismatch";
    }
    const result = await addCredits(parsed.salonId, credits, "purchase", {
      note: `Compra de ${credits} créditos`,
      reference: paymentId,
      idempotencyKey: `asaas_${paymentId}`,
    });

    // Despesa no Financeiro (id fixo = nunca duplica).
    const financeId = `lumi_${paymentId}`;
    await financeCol.doc(financeId).set(
      {
        id: financeId,
        description: `Créditos Lumi IA — ${credits} créditos`,
        amount: priceBrl,
        type: "expense",
        category: LUMI_FINANCE_CATEGORY,
        date: todayYmd(),
        status: "paid",
        paymentMethod: BILLING_TYPE_TO_METHOD[String(payment.billingType || "")] || "other",
        source: "lumi_credits",
        asaasPaymentId: paymentId,
        createdByName: "LumièreOS",
        createdAt: Number(purchase.paidAt || now),
        updatedAt: now,
      },
      { merge: true }
    );

    if (purchase.status !== "paid") {
      await purchaseRef.set({ status: "paid", paidAt: now, updatedAt: now }, { merge: true });
    }
    return result.duplicated ? "duplicate" : "credited";
  }

  if (REVERSAL_EVENTS.has(event)) {
    if (purchase.status !== "paid") {
      await purchaseRef.set({ status: "cancelled", updatedAt: now }, { merge: true });
      return "cancelled-before-payment";
    }
    // Retira só o que ainda está no saldo (o que já foi usado não volta).
    const wallet = await getWallet(parsed.salonId);
    const toRemove = Math.min(credits, wallet.balance);
    if (toRemove > 0) {
      await addCredits(parsed.salonId, -toRemove, "adjustment", {
        note: `Estorno da compra de ${credits} créditos`,
        reference: paymentId,
        idempotencyKey: `asaas_refund_${paymentId}`,
      });
    }
    const refundId = `lumi_refund_${paymentId}`;
    await financeCol.doc(refundId).set(
      {
        id: refundId,
        description: `Estorno — créditos Lumi IA (${credits} créditos)`,
        amount: priceBrl,
        type: "revenue",
        category: LUMI_FINANCE_CATEGORY,
        date: todayYmd(),
        status: "paid",
        paymentMethod: BILLING_TYPE_TO_METHOD[String(payment.billingType || "")] || "other",
        source: "lumi_credits",
        asaasPaymentId: paymentId,
        createdByName: "LumièreOS",
        createdAt: now,
        updatedAt: now,
      },
      { merge: true }
    );
    await purchaseRef.set(
      { status: "refunded", refundedAt: now, creditsRemoved: toRemove, updatedAt: now },
      { merge: true }
    );
    return "refunded";
  }

  if (CANCEL_EVENTS.has(event) && purchase.status === "pending") {
    await purchaseRef.set({ status: event === "PAYMENT_OVERDUE" ? "expired" : "cancelled", updatedAt: now }, { merge: true });
    return "cancelled";
  }

  return "ignored:event";
}
