/** Mesmo critério do servidor (server/billing/fixedDueDay.ts): vencimento fixo no dia 02 só pelo id do salão. */
export const ESSENZA_SALON_ID = 'c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4';

export function hasFixedDueDay02(salonId?: string | null): boolean {
  return String(salonId || '') === ESSENZA_SALON_ID;
}
