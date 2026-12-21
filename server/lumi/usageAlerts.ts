import { getAdminDb } from "../shared/firebaseAdmin.js";
import { getLumiCreditConfig, type LumiCreditConfig } from "./creditConfig.js";
import { getMonthlyUsage, getWallet, monthKey, type MonthlyUsage } from "./creditWallet.js";
import { notifySalonManagers } from "../services/fcmNotifications.js";
import { getWhatsAppUsageStatus } from "../whatsapp/usageCounter.js";

/**
 * Limites de gasto do mês e avisos para a proprietária e a gerência.
 *
 * - Lumi: limite em créditos (lumiWallet/main.monthlyLimitCredits); ao chegar a 100% a IA para.
 * - WhatsApp: limite em R$ (lumiWallet/main.whatsappMonthlyLimitBrl) sobre o custo estimado das
 *   mensagens da Meta. Ao chegar a 100%, só os envios AUTOMÁTICOS param (confirmação da véspera,
 *   resposta automática da Lumi, campanhas). A recepção continua respondendo as clientes.
 * - WhatsApp (mensagens): limite de mensagens enviadas no mês (lumiWallet/main.whatsappMonthlyLimitMessages).
 *   Ao atingir, os envios pelo sistema param até a proprietária liberar no CRM. Aviso também quando
 *   as respostas do mês passam da franquia grátis da Meta (1.000 por número, configurável no Master).
 * - Avisos a 80% e a 100%, uma vez por mês cada (marcados em usageMonthly/{mês}.alerts).
 */

/** US$ por modelo entregue, pela categoria que a Meta informou. */
function templateRateUsd(config: LumiCreditConfig, category: string): number {
  const r = config.whatsappRates;
  if (category === "marketing") return r.marketingTemplateUsd ?? r.utilityTemplateUsd;
  if (category === "authentication" || category === "authentication_international") {
    return r.authenticationTemplateUsd ?? r.utilityTemplateUsd;
  }
  return r.utilityTemplateUsd;
}

/**
 * Estimativa do custo do WhatsApp no mês (regra da Meta desde 01/10/2026):
 *  - respostas: grátis até a franquia do mês (1.000 por número); depois, preço por resposta.
 *    Usa o maior entre a contagem do LumièreOS e o que a Meta já confirmou como cobrado;
 *  - modelos: cobrados desde o 1º. Os confirmados pela Meta usam o preço da categoria; os ainda
 *    sem confirmação são estimados como utilidade. Os que a Meta informar como grátis ficam fora.
 */
export function whatsappEstimate(config: LumiCreditConfig, usage: MonthlyUsage) {
  const r = config.whatsappRates;
  const wa = usage.whatsapp;
  const billable = wa.billable || {};
  const free = wa.free || {};
  const paidService = Math.max(billable.service || 0, wa.service - r.serviceFreePerMonth, 0);
  const billableTemplates = Object.entries(billable).filter(([cat]) => cat !== "service");
  const billableTemplatesTotal = billableTemplates.reduce((a, [, n]) => a + n, 0);
  const freeTemplates = Object.entries(free)
    .filter(([cat]) => cat !== "service")
    .reduce((a, [, n]) => a + n, 0);
  const pendingTemplates = Math.max(0, wa.template - billableTemplatesTotal - freeTemplates);
  const templatesUsd =
    billableTemplates.reduce((acc, [cat, n]) => acc + n * templateRateUsd(config, cat), 0) +
    pendingTemplates * r.utilityTemplateUsd;
  const usd = templatesUsd + paidService * r.serviceUsd;
  return {
    templates: wa.template,
    serviceMessages: wa.service,
    freeServiceMessages: r.serviceFreePerMonth,
    paidServiceMessages: paidService,
    billableConfirmed: Object.values(billable).reduce((a, b) => a + b, 0),
    pendingTemplates,
    estimatedBrl: Number((usd * config.usdToBrl).toFixed(2)),
    perTemplateBrl: Number((r.utilityTemplateUsd * config.usdToBrl).toFixed(4)),
    perServiceBrl: Number((r.serviceUsd * config.usdToBrl).toFixed(4)),
  };
}

export async function getUsageStatus(salonId: string) {
  const month = monthKey();
  const [wallet, usage, config] = await Promise.all([getWallet(salonId), getMonthlyUsage(salonId, month), getLumiCreditConfig()]);
  const wa = whatsappEstimate(config, usage);
  const waLimit = Number(wallet.whatsappMonthlyLimitBrl || 0);
  const lumiLimit = Number(wallet.monthlyLimitCredits || 0);
  return {
    month,
    lumi: { used: usage.totalCredits, limit: lumiLimit, pct: lumiLimit > 0 ? usage.totalCredits / lumiLimit : 0 },
    whatsapp: { estimatedBrl: wa.estimatedBrl, limitBrl: waLimit, pct: waLimit > 0 ? wa.estimatedBrl / waLimit : 0 },
  };
}

/** Envios automáticos do WhatsApp param quando o custo estimado do mês atinge o limite definido. */
export async function whatsappAutoSendBlocked(salonId: string): Promise<boolean> {
  try {
    const s = await getUsageStatus(salonId);
    return s.whatsapp.limitBrl > 0 && s.whatsapp.pct >= 1;
  } catch {
    return false;
  }
}

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Confere os limites e avisa a gestão ao passar de 80% e de 100% (uma vez por mês cada). */
export async function checkUsageAlerts(salonId: string): Promise<void> {
  try {
    const db = getAdminDb();
    const s = await getUsageStatus(salonId);
    const ref = db.doc(`salons/${salonId}/usageMonthly/${s.month}`);
    const sent = ((await ref.get()).data()?.alerts || {}) as Record<string, boolean>;
    const pending: Array<{ key: string; title: string; body: string; urgent: boolean }> = [];

    if (s.lumi.limit > 0) {
      if (s.lumi.pct >= 1 && !sent.lumi100) {
        pending.push({ key: "lumi100", urgent: true, title: "Limite da Lumi atingido", body: `O salão usou ${s.lumi.used} de ${s.lumi.limit} créditos da Lumi neste mês. A IA parou até você aumentar o limite ou o mês virar.` });
      } else if (s.lumi.pct >= 0.8 && !sent.lumi80 && !sent.lumi100) {
        pending.push({ key: "lumi80", urgent: false, title: "Lumi: 80% do limite do mês", body: `Já foram ${s.lumi.used} de ${s.lumi.limit} créditos da Lumi neste mês.` });
      }
    }
    if (s.whatsapp.limitBrl > 0) {
      if (s.whatsapp.pct >= 1 && !sent.wa100) {
        pending.push({ key: "wa100", urgent: true, title: "Limite do WhatsApp atingido", body: `O custo estimado do WhatsApp chegou a ${brl(s.whatsapp.estimatedBrl)} (limite ${brl(s.whatsapp.limitBrl)}). Os envios automáticos pararam; a recepção continua respondendo.` });
      } else if (s.whatsapp.pct >= 0.8 && !sent.wa80 && !sent.wa100) {
        pending.push({ key: "wa80", urgent: false, title: "WhatsApp: 80% do limite do mês", body: `Custo estimado de ${brl(s.whatsapp.estimatedBrl)} de um limite de ${brl(s.whatsapp.limitBrl)}.` });
      }
    }
    const config = await getLumiCreditConfig();
    const wm = await getWhatsAppUsageStatus(salonId, config.whatsappRates.serviceFreePerMonth).catch(() => null);
    if (wm) {
      const perService = brl(config.whatsappRates.serviceUsd * config.usdToBrl);
      if (wm.franchiseReached && !sent.waFranchise) {
        pending.push({
          key: "waFranchise",
          urgent: true,
          title: "WhatsApp: as respostas grátis do mês acabaram",
          body: `O salão enviou ${wm.counts.service} respostas pelo WhatsApp neste mês. A Meta dá ${wm.freeServicePerMonth} grátis por número; a partir daqui cada resposta é cobrada (cerca de ${perService} cada, estimativa). Acompanhe no CRM.`,
        });
      }
      if (wm.effectiveLimit !== null) {
        const pct = wm.sentTotal / wm.effectiveLimit;
        if (pct >= 1 && !sent[`waMsgLimit_${wm.effectiveLimit}`]) {
          pending.push({
            key: `waMsgLimit_${wm.effectiveLimit}`,
            urgent: true,
            title: "Limite de mensagens do WhatsApp atingido",
            body: `O salão chegou a ${wm.sentTotal} de ${wm.effectiveLimit} mensagens neste mês. Os envios pelo sistema estão pausados, porque as próximas mensagens podem ser cobradas pela Meta. Abra o CRM para liberar, se quiser.`,
          });
        } else if (pct >= 0.8 && pct < 1 && !sent[`waMsgLimit80_${wm.effectiveLimit}`]) {
          pending.push({
            key: `waMsgLimit80_${wm.effectiveLimit}`,
            urgent: false,
            title: "WhatsApp: 80% do limite de mensagens",
            body: `Já foram ${wm.sentTotal} de ${wm.effectiveLimit} mensagens neste mês.`,
          });
        }
      }
    }
    if (pending.length === 0) return;

    await ref.set({ alerts: Object.fromEntries(pending.map((p) => [p.key, true])) }, { merge: true });
    for (const p of pending) {
      await notifySalonManagers({
        salonId,
        title: p.title,
        body: p.body,
        type: "usage_limit",
        actionUrl: p.key.startsWith("waMsg") || p.key === "waFranchise" ? "/dashboard/crm" : "/dashboard/assinatura",
        tag: `usage-${p.key}-${s.month}`,
        urgent: p.urgent,
      }).catch(() => null);
    }
  } catch (err) {
    console.warn("[usageAlerts] falha ao conferir limites", err);
  }
}
