import { getAdminDb } from "../shared/firebaseAdmin.js";
import { asaasProvider } from "../billing/AsaasProvider.js";
import { getAsaasSettings } from "../billing/asaasConfig.js";
import { BillingDocumentMissingError, billingService } from "../billing/BillingService.js";
import { parseTaxDocument } from "../billing/BillingCustomerService.js";
import { getLumiCreditConfig } from "./creditConfig.js";
import { isClaudeConfigured } from "./claudeClient.js";
import { addCredits, getWallet } from "./creditWallet.js";
import { addPurchasedUserCredits, removePurchasedUserCredits } from "./userWallet.js";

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
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A tela de compra mostra o campo de CPF/CNPJ quando recebe este código. */
export const DOCUMENT_REQUIRED_CODE = "BILLING_DOCUMENT_REQUIRED";

function documentRequiredError(message = "Informe o CPF ou CNPJ de quem vai pagar para emitirmos a cobrança.") {
  return new PurchaseError(422, message, DOCUMENT_REQUIRED_CODE);
}

/** Primeira descrição de erro que o Asaas devolveu, se houver. */
function asaasErrorDescription(err: unknown): string {
  const body = (err as { responseBody?: { errors?: Array<{ description?: string }> } })?.responseBody;
  return String(body?.errors?.[0]?.description || "");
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
  packId: string,
  documentInput?: string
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

  // CPF/CNPJ digitado na tela de compra (só quando o cadastro não tem um válido).
  let typedDocument: { document: string; documentType: "CPF" | "CNPJ" } | null = null;
  if (documentInput && documentInput.trim()) {
    typedDocument = parseTaxDocument(documentInput);
    if (!typedDocument) throw documentRequiredError("CPF ou CNPJ inválido. Confira os números e tente de novo.");
  }
  const salonForBilling: Record<string, unknown> = typedDocument
    ? {
        ...salonData,
        billing: {
          ...((salonData.billing as Record<string, unknown>) || {}),
          document: typedDocument.document,
          documentType: typedDocument.documentType,
        },
      }
    : salonData;

  let customerId: string;
  try {
    customerId = await billingService.ensureCustomer(salonId, salonForBilling);
  } catch (err) {
    if (err instanceof BillingDocumentMissingError) throw documentRequiredError();
    console.error("[Lumi compra] Falha ao preparar o cliente no Asaas", salonId, err);
    const asaasDesc = asaasErrorDescription(err);
    if (/CPF|CNPJ/i.test(asaasDesc)) throw documentRequiredError();
    throw new PurchaseError(
      400,
      err instanceof Error && /CPF|CNPJ|e-mail/i.test(err.message)
        ? "Complete os dados de faturamento (nome, e-mail e CPF/CNPJ) em Minha assinatura → Pagamento antes de comprar créditos."
        : "Não foi possível identificar o salão no sistema de pagamento. Tente novamente."
    );
  }

  // Guarda o documento no cadastro do salão para as próximas cobranças (o Asaas já foi atualizado acima).
  if (typedDocument) {
    await db.doc(`salons/${salonId}`).set(
      {
        billing: { document: typedDocument.document, documentType: typedDocument.documentType, updatedAt: new Date().toISOString() },
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  }

  const ref = purchases.doc();
  let payment: Awaited<ReturnType<typeof asaasProvider.createPayment>>;
  try {
    payment = await asaasProvider.createPayment(settings.mode, settings.apiKey, {
      customer: customerId,
      value: pack.priceBrl,
      dueDate: todayYmd(1),
      description: `LumièreOS — ${pack.credits} créditos da Lumi IA`,
      externalReference: buildPurchaseReference(salonId, ref.id),
    });
  } catch (err) {
    console.error("[Lumi compra] Asaas recusou a cobrança", salonId, err);
    const asaasDesc = asaasErrorDescription(err);
    if (/CPF|CNPJ/i.test(asaasDesc)) throw documentRequiredError();
    throw new PurchaseError(
      502,
      asaasDesc
        ? `O sistema de pagamento recusou a cobrança: ${asaasDesc}`
        : "O sistema de pagamento não conseguiu gerar a fatura agora. Tente novamente em alguns minutos."
    );
  }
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

// ===========================================================================
// Compra pessoal (profissional paga com o próprio CPF; créditos ficam com a pessoa)
// ===========================================================================

const PRO_REF_PREFIX = "lumipro:";

export function buildPersonalReference(uid: string, purchaseId: string) {
  return `${PRO_REF_PREFIX}${uid}:${purchaseId}`;
}

export function parsePersonalReference(ref: string): { uid: string; purchaseId: string } | null {
  if (!ref.startsWith(PRO_REF_PREFIX)) return null;
  const [uid, purchaseId] = ref.slice(PRO_REF_PREFIX.length).split(":");
  if (!uid || !purchaseId || !SAFE_ID.test(uid) || !SAFE_ID.test(purchaseId)) return null;
  return { uid, purchaseId };
}

export function isPersonalPurchaseReference(ref: string) {
  return ref.startsWith(PRO_REF_PREFIX);
}

/** Valida CPF (dígitos verificadores). */
export function isValidCpf(raw: string): boolean {
  const cpf = raw.replace(/\D/g, "");
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10]);
}

export async function createPersonalPurchase(
  uid: string,
  packId: string,
  cpfInput?: string
): Promise<{ purchaseId: string; invoiceUrl: string; reused: boolean }> {
  const config = await getLumiCreditConfig();
  if (!config.enabled || !isClaudeConfigured()) {
    throw new PurchaseError(503, "A venda de créditos abre assim que a Lumi IA estiver ativa.");
  }
  const pack = config.packs.find((p) => p.id === packId && p.active);
  if (!pack) throw new PurchaseError(400, "Pacote indisponível.");

  const db = getAdminDb();
  const userRef = db.doc(`users/${uid}`);
  const user = (await userRef.get()).data() || {};
  const purchases = db.collection(`users/${uid}/lumiPurchases`);

  const recent = await purchases.where("status", "==", "pending").limit(20).get();
  const reusable = recent.docs.find((d) => {
    const p = d.data();
    return p.packId === pack.id && p.invoiceUrl && Date.now() - Number(p.createdAt || 0) < 60 * 60 * 1000;
  });
  if (reusable) return { purchaseId: reusable.id, invoiceUrl: String(reusable.data().invoiceUrl), reused: true };

  const settings = await getAsaasSettings(db);
  if (!settings.apiKey) throw new PurchaseError(503, "O pagamento online ainda não está configurado.");

  const billing = (user.lumiBilling || {}) as { cpf?: string; asaasCustomerId?: string };
  let customerId = billing.asaasCustomerId || "";
  if (!customerId) {
    const cpf = String(cpfInput || billing.cpf || "").replace(/\D/g, "");
    if (!isValidCpf(cpf)) throw new PurchaseError(400, "Informe um CPF válido para emitir a cobrança no seu nome.");
    const name = String(user.fullName || user.name || "").trim();
    const email = String(user.email || "").trim();
    if (!name || !email) throw new PurchaseError(400, "Complete seu nome e e-mail no perfil antes de comprar.");
    const customer = await asaasProvider.createCustomer(settings.mode, settings.apiKey, {
      name,
      email,
      cpfCnpj: cpf,
      externalReference: `user:${uid}`,
    });
    customerId = customer.id;
    await userRef.set({ lumiBilling: { asaasCustomerId: customerId, cpfLast4: cpf.slice(-4) } }, { merge: true });
  }

  const ref = purchases.doc();
  const payment = await asaasProvider.createPayment(settings.mode, settings.apiKey, {
    customer: customerId,
    value: pack.priceBrl,
    dueDate: todayYmd(1),
    description: `LumièreOS — ${pack.credits} créditos da Lumi IA (pessoal)`,
    externalReference: buildPersonalReference(uid, ref.id),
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
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  return { purchaseId: ref.id, invoiceUrl: payment.invoiceUrl, reused: false };
}

export async function handlePersonalPurchaseEvent(event: string, payment: AsaasPaymentPayload): Promise<string> {
  const parsed = parsePersonalReference(String(payment?.externalReference || ""));
  const paymentId = String(payment?.id || "");
  if (!parsed || !paymentId) return "ignored:invalid-reference";
  const db = getAdminDb();
  const purchaseRef = db.doc(`users/${parsed.uid}/lumiPurchases/${parsed.purchaseId}`);
  const snap = await purchaseRef.get();
  if (!snap.exists) return "ignored:purchase-not-found";
  const purchase = snap.data() || {};
  if (purchase.asaasPaymentId && purchase.asaasPaymentId !== paymentId) return "ignored:payment-mismatch";
  const credits = Number(purchase.credits || 0);
  const now = Date.now();

  if (PAID_EVENTS.has(event)) {
    if (Number(payment.value || 0) + 0.01 < Number(purchase.priceBrl || 0)) return "ignored:value-mismatch";
    const r = await addPurchasedUserCredits(parsed.uid, credits, {
      paymentId,
      note: `Compra de ${credits} créditos`,
    });
    if (purchase.status !== "paid") await purchaseRef.set({ status: "paid", paidAt: now, updatedAt: now }, { merge: true });
    return r.duplicated ? "duplicate" : "credited";
  }
  if (REVERSAL_EVENTS.has(event)) {
    if (purchase.status !== "paid") {
      await purchaseRef.set({ status: "cancelled", updatedAt: now }, { merge: true });
      return "cancelled-before-payment";
    }
    const removed = await removePurchasedUserCredits(parsed.uid, credits, paymentId);
    await purchaseRef.set({ status: "refunded", refundedAt: now, creditsRemoved: removed, updatedAt: now }, { merge: true });
    return "refunded";
  }
  if (CANCEL_EVENTS.has(event) && purchase.status === "pending") {
    await purchaseRef.set({ status: event === "PAYMENT_OVERDUE" ? "expired" : "cancelled", updatedAt: now }, { merge: true });
    return "cancelled";
  }
  return "ignored:event";
}
