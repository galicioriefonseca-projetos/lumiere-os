/**
 * Salões com vencimento fixo no dia 02 (acordo comercial do Essenza Studio).
 *
 * Antes a regra era "o nome do salão contém essenza", o que aplicaria o vencimento fixo a
 * qualquer outro salão com esse nome. Agora vale só para o id do salão.
 */
export const ESSENZA_SALON_ID = "c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4";

export function hasFixedDueDay02(salonId?: string | null, salonData?: { id?: unknown } | null): boolean {
  const id = String(salonId || salonData?.id || "");
  return id === ESSENZA_SALON_ID;
}
