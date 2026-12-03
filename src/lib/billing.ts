import { auth } from '@/lib/firebase';
import { parseLocalDate } from '@/lib/utils';
import { Salon } from '../types';

export function formatCurrencyBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function getNextBillingDate(date: number | undefined | string): Date | null {
  return parseLocalDate(date);
}

export function isPaymentOverdue(salon: Partial<Salon> & { billing?: { status?: string; nextDueDate?: string | number } }): boolean {
  if (salon.billing?.status === 'OVERDUE') return true;
  if (!salon.billing?.nextDueDate) return false;
  
  const nextBilling = parseLocalDate(salon.billing.nextDueDate);
  if (!nextBilling) return false;
  const now = new Date();
  
  const graceDate = new Date(nextBilling);
  graceDate.setDate(graceDate.getDate() + 1);
  
  return now > graceDate && salon.billing?.status !== 'PENDING';
}

export function isPaymentDueInDays(salon: Partial<Salon> & { billing?: { nextDueDate?: string | number } }, days: number): boolean {
  if (!salon.billing?.nextDueDate) return false;
  const nextBilling = parseLocalDate(salon.billing.nextDueDate);
  if (!nextBilling) return false;
  const now = new Date();
  
  const diffTime = nextBilling.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  
  return diffDays > 0 && diffDays <= days;
}

export function getSubscriptionStatusLabel(status: string): string {
  switch (status) {
    case 'ACTIVE': return 'Ativo';
    case 'PENDING': return 'Pagamento Pendente';
    case 'OVERDUE': return 'Vencido';
    case 'CANCELLED': return 'Cancelado';
    case 'TRIAL': return 'Avaliação Gratuita';
    default: return 'Desconhecido';
  }
}

export function getPaymentStatusLabel(status: string | undefined): string {
  switch (status) {
    case 'PENDING': return 'Pendente';
    case 'RECEIVED': return 'Pago';
    case 'CONFIRMED': return 'Confirmado';
    case 'OVERDUE': return 'Atrasado';
    case 'REFUNDED': return 'Reembolsado';
    case 'RECEIVED_IN_CASH': return 'Pago em Dinheiro';
    case 'REFUND_REQUESTED': return 'Reembolso Solicitado';
    case 'CHARGEBACK_REQUESTED': return 'Chargeback Solicitado';
    case 'CHARGEBACK_DISPUTE': return 'Em Disputa de Chargeback';
    case 'AWAITING_CHARGEBACK_REVERSAL': return 'Aguardando Reversão de Chargeback';
    case 'DUNNING_REQUESTED': return 'Em Processo de Cobrança';
    case 'DUNNING_RECEIVED': return 'Recuperado';
    case 'AWAITING_RISK_ANALYSIS': return 'Em Análise de Risco';
    default: return 'Sem informações';
  }
}

export function isRealProviderSubscription(salonData: any): boolean {
  if (!salonData) return false;
  return salonData.billing?.provider === "asaas" && !!salonData.billing?.subscriptionId;
}

export function isManualActiveSubscription(salonData: any): boolean {
  // Legacy function support
  return false;
}

export async function schedulePlanChange(salonId: string, planId: string): Promise<any> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error("Usuário não autenticado");
  const res = await fetch('/api/billing/change-plan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ salonId, planId, action: 'change' })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Falha ao alterar o plano.');
  return data;
}

export async function cancelPlanChange(salonId: string): Promise<any> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error("Usuário não autenticado");
  const res = await fetch('/api/billing/change-plan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ salonId, action: 'cancel' })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Falha ao cancelar agendamento de plano.');
  return data;
}
