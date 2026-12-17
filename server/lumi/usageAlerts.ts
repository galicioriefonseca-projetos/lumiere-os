import { getAdminDb } from "../shared/firebaseAdmin.js";
import { getLumiCreditConfig, type LumiCreditConfig } from "./creditConfig.js";
import { getMonthlyUsage, getWallet, monthKey, type MonthlyUsage } from "./creditWallet.js";
import { notifySalonManagers } from "../services/fcmNotifications.js";

/**
 * Limites de gasto do mês e avisos para a proprietária e a gerência.
 *
 * - Lumi: limite em créditos (lumiWallet/main.monthlyLimitCredits); ao chegar a 100% a IA para.
 * - WhatsApp: limite em R$ (lumiWallet/main.whatsappMonthlyLimitBrl) sobre o custo estimado das
 *   mensagens da Meta. Ao chegar a 100%, só os envios AUTOMÁTICOS param (confirmação da véspera,
 *   resposta automática da Lumi, campanhas). A recepção continua respondendo as clientes.
 * - Avisos a 80% e a 100%, uma vez por mês cada (marcados em usageMonthly/{mês}.alerts).
 */

export function whatsappEstimate(config: LumiCreditConfig, usage: MonthlyUsage) {
  const r = config.whatsappRates;
  const billableService = Math.max(0, usage.whatsapp.service - r.serviceFreePerMonth);
  const usd = usage.whatsapp.template * r.utilityTemplateUsd + billableService * r.serviceUsd;
  return {
    templates: usage.whatsapp.template,
    serviceMessages: usage.whatsapp.service,
    freeServiceMessages: r.serviceFreePerMonth,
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
    if (pending.length === 0) return;

    await ref.set({ alerts: Object.fromEntries(pending.map((p) => [p.key, true])) }, { merge: true });
    for (const p of pending) {
      await notifySalonManagers({
        salonId,
        title: p.title,
        body: p.body,
        type: "usage_limit",
        actionUrl: "/dashboard/assinatura",
        tag: `usage-${p.key}-${s.month}`,
        urgent: p.urgent,
      }).catch(() => null);
    }
  } catch (err) {
    console.warn("[usageAlerts] falha ao conferir limites", err);
  }
}
