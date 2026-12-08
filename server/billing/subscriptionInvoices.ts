import { z } from "zod";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { asaasProvider } from "./AsaasProvider.js";
import { getAsaasSettings } from "./asaasConfig.js";
import { billingService } from "./BillingService.js";

/**
 * Notas fiscais (NFS-e) das mensalidades do LumièreOS, emitidas pela GF via Asaas.
 *
 * Configuração em settings/nfse (Painel Master). Pré-requisito no Asaas:
 * módulo de Notas Fiscais ativo e conta ligada ao Portal Nacional da NFS-e (MEI).
 *
 * - issueInvoiceForPayment: agenda a nota de uma mensalidade paga (Asaas ou Pix manual).
 * - handleInvoiceEvent: webhook INVOICE_* atualiza a nota na cobrança do salão
 *   (salons/{id}/payments/{paymentId}.nfse) e o link aparece em Minha Assinatura → Documentos.
 * Idempotente: uma cobrança com nota agendada/emitida não gera outra.
 */

export const nfseSettingsSchema = z.object({
  enabled: z.boolean(),
  /** Emitir sozinho quando uma mensalidade for confirmada. */
  autoIssueOnPayment: z.boolean(),
  serviceDescription: z.string().trim().min(5).max(500),
  /** Código do serviço no Portal Nacional (código de tributação nacional), informado pelo contador. */
  municipalServiceCode: z.string().trim().min(1).max(40),
  municipalServiceName: z.string().trim().min(3).max(200),
  /** Alíquota de ISS em %. MEI recolhe ISS no DAS: normalmente 0 na nota. */
  issRate: z.number().min(0).max(5),
  observations: z.string().trim().max(500).default(""),
});
export type NfseSettings = z.infer<typeof nfseSettingsSchema>;

const SETTINGS_DOC = "settings/nfse";
const ACTIVE_STATUSES = new Set(["SCHEDULED", "SYNCHRONIZED", "AUTHORIZATION_PENDING", "AUTHORIZED", "PROCESSING_CANCELLATION"]);

export async function getNfseSettings(): Promise<NfseSettings | null> {
  const snap = await getAdminDb().doc(SETTINGS_DOC).get();
  if (!snap.exists) return null;
  const parsed = nfseSettingsSchema.safeParse(snap.data());
  return parsed.success ? parsed.data : null;
}

export async function saveNfseSettings(input: unknown, uid: string): Promise<NfseSettings> {
  const parsed = nfseSettingsSchema.parse(input);
  await getAdminDb().doc(SETTINGS_DOC).set({ ...parsed, updatedAt: Date.now(), updatedBy: uid });
  return parsed;
}

function todayYmd(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function isPaid(status: unknown) {
  return ["PAID", "CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH", "PAGO"].includes(String(status || "").toUpperCase());
}

export class NfseError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function issueInvoiceForPayment(
  salonId: string,
  paymentId: string,
  opts: { requireAuto?: boolean } = {}
): Promise<{ invoiceId: string; status: string; skipped?: string }> {
  const settings = await getNfseSettings();
  if (!settings || !settings.enabled) {
    if (opts.requireAuto) return { invoiceId: "", status: "", skipped: "disabled" };
    throw new NfseError(400, "Configure as notas fiscais no Painel Master antes de emitir.");
  }
  if (opts.requireAuto && !settings.autoIssueOnPayment) return { invoiceId: "", status: "", skipped: "auto-off" };

  const db = getAdminDb();
  const salonRef = db.doc(`salons/${salonId}`);
  const payRef = db.doc(`salons/${salonId}/payments/${paymentId}`);
  const [salonSnap, paySnap] = await Promise.all([salonRef.get(), payRef.get()]);
  if (!salonSnap.exists || !paySnap.exists) throw new NfseError(404, "Cobrança não encontrada.");
  const pay = paySnap.data() || {};
  const value = Number(pay.value ?? pay.amount ?? 0);

  if (!isPaid(pay.status)) throw new NfseError(400, "Só é possível emitir nota de mensalidade paga.");
  if (!(value > 0)) return { invoiceId: "", status: "", skipped: "zero-value" };
  const existing = (pay.nfse || {}) as { invoiceId?: string; status?: string };
  if (existing.invoiceId && ACTIVE_STATUSES.has(String(existing.status || ""))) {
    return { invoiceId: existing.invoiceId, status: String(existing.status), skipped: "already-issued" };
  }

  const asaas = await getAsaasSettings(db);
  if (!asaas.apiKey) throw new NfseError(503, "Chave do Asaas não configurada.");
  const salonData = salonSnap.data() || {};
  const customerId = await billingService.ensureCustomer(salonId, salonData);

  const period = String(pay.dueDate || "").slice(0, 7);
  const isAsaasPayment = /^pay_/.test(paymentId);
  const body: Record<string, unknown> = {
    ...(isAsaasPayment ? { payment: paymentId } : { customer: customerId }),
    serviceDescription: `${settings.serviceDescription}${period ? ` — competência ${period.split("-").reverse().join("/")}` : ""}`,
    observations: settings.observations || "",
    value,
    deductions: 0,
    effectiveDate: todayYmd(),
    municipalServiceId: null,
    municipalServiceCode: settings.municipalServiceCode,
    municipalServiceName: settings.municipalServiceName,
    taxes: { retainIss: false, iss: settings.issRate, cofins: 0, csll: 0, inss: 0, ir: 0, pis: 0 },
  };

  let invoice: { id?: string; status?: string };
  try {
    invoice = await asaasProvider.createInvoice(asaas.mode, asaas.apiKey, body);
  } catch (err) {
    const desc = (err as { responseBody?: { errors?: Array<{ description?: string }> } })?.responseBody?.errors?.[0]?.description;
    await payRef.set({ nfse: { status: "ERROR", statusDescription: desc || "Falha ao agendar a nota.", updatedAt: Date.now() } }, { merge: true });
    throw new NfseError(502, desc ? `Asaas: ${desc}` : "O Asaas recusou a emissão da nota.");
  }
  if (!invoice?.id) throw new NfseError(502, "O Asaas não retornou a nota.");

  const now = Date.now();
  await Promise.all([
    payRef.set({ nfse: { invoiceId: invoice.id, status: invoice.status || "SCHEDULED", scheduledAt: now, updatedAt: now } }, { merge: true }),
    db.doc(`nfseInvoices/${invoice.id}`).set({ salonId, paymentId, createdAt: now }),
  ]);
  return { invoiceId: invoice.id, status: String(invoice.status || "SCHEDULED") };
}

/** Emissão automática após confirmação de pagamento. Nunca lança erro (não pode travar o webhook). */
export async function autoIssueInvoice(salonId: string, paymentId: string): Promise<void> {
  try {
    const r = await issueInvoiceForPayment(salonId, paymentId, { requireAuto: true });
    if (!r.skipped) console.log(`[NFS-e] Nota agendada ${r.invoiceId} para ${salonId}/${paymentId}`);
  } catch (err) {
    console.error("[NFS-e] Falha na emissão automática", salonId, paymentId, err instanceof Error ? err.message : err);
  }
}

interface AsaasInvoicePayload {
  id?: string;
  status?: string;
  statusDescription?: string;
  payment?: string | null;
  customer?: string;
  number?: string | null;
  pdfUrl?: string | null;
  xmlUrl?: string | null;
  value?: number;
  effectiveDate?: string;
}

async function locateInvoice(inv: AsaasInvoicePayload): Promise<{ salonId: string; paymentId: string } | null> {
  const db = getAdminDb();
  if (inv.id) {
    const map = await db.doc(`nfseInvoices/${inv.id}`).get();
    if (map.exists) return map.data() as { salonId: string; paymentId: string };
  }
  // Nota emitida fora do LumièreOS (ex.: automação da assinatura no painel do Asaas).
  if (inv.payment && inv.customer) {
    for (const field of ["billing.customerId", "asaasCustomerId"]) {
      const q = await db.collection("salons").where(field, "==", inv.customer).limit(1).get();
      if (!q.empty) return { salonId: q.docs[0].id, paymentId: inv.payment };
    }
  }
  return null;
}

export async function handleInvoiceEvent(event: string, inv: AsaasInvoicePayload): Promise<string> {
  if (!inv?.id) return "ignored:no-invoice";
  const loc = await locateInvoice(inv);
  if (!loc) {
    console.warn("[NFS-e] Nota sem salão correspondente", inv.id, inv.customer);
    return "ignored:not-found";
  }
  const db = getAdminDb();
  const payRef = db.doc(`salons/${loc.salonId}/payments/${loc.paymentId}`);
  const paySnap = await payRef.get();
  if (!paySnap.exists) return "ignored:payment-not-found";
  const status = String(inv.status || event.replace("INVOICE_", ""));
  const now = Date.now();
  const nfse: Record<string, unknown> = {
    invoiceId: inv.id,
    status,
    updatedAt: now,
    ...(inv.statusDescription ? { statusDescription: inv.statusDescription } : {}),
    ...(inv.number ? { number: inv.number } : {}),
    ...(inv.pdfUrl ? { pdfUrl: inv.pdfUrl } : {}),
    ...(inv.xmlUrl ? { xmlUrl: inv.xmlUrl } : {}),
    ...(inv.effectiveDate ? { effectiveDate: inv.effectiveDate } : {}),
  };
  const patch: Record<string, unknown> = { nfse };
  // Minha Assinatura → Documentos lê nfseUrl.
  if (event === "INVOICE_AUTHORIZED" && inv.pdfUrl) patch.nfseUrl = inv.pdfUrl;
  if (event === "INVOICE_CANCELED") patch.nfseUrl = null;
  await payRef.set(patch, { merge: true });
  await db.doc(`nfseInvoices/${inv.id}`).set({ ...loc, status, updatedAt: now }, { merge: true });
  return `updated:${status}`;
}

/** Mensalidades pagas de um salão com a situação da nota (para o Painel Master). */
export async function listPaymentsWithInvoices(salonId: string) {
  const snap = await getAdminDb().collection(`salons/${salonId}/payments`).limit(60).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Record<string, unknown> & { id: string })
    .filter((p) => isPaid(p.status) && Number(p.value ?? p.amount ?? 0) > 0)
    .sort((a, b) => String(b.dueDate || "").localeCompare(String(a.dueDate || "")))
    .map((p) => ({
      id: p.id,
      dueDate: String(p.dueDate || ""),
      value: Number(p.value ?? p.amount ?? 0),
      description: String(p.description || "Mensalidade"),
      nfse: (p.nfse || null) as Record<string, unknown> | null,
    }));
}
