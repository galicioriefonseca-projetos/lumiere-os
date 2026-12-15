import { getAdminDb } from '../shared/firebaseAdmin.js';
import { getAsaasSettings } from './asaasConfig.js';
import { asaasProvider } from './AsaasProvider.js';
import { env } from '../config/env.js';

export interface BillingCustomerData {
  document: string;
  documentType: 'CPF' | 'CNPJ';
  legalName: string;
  email: string;
  mobilePhone: string;
  postalCode?: string;
  address?: string;
  addressNumber?: string;
  complement?: string;
  province?: string;
  city?: string;
  state?: string;
}

function onlyDigits(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^([0-9])\1+$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(cpf[i]) * (10 - i);
  let digit = (sum * 10) % 11;
  if (digit === 10) digit = 0;
  if (digit !== Number(cpf[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(cpf[i]) * (11 - i);
  digit = (sum * 10) % 11;
  if (digit === 10) digit = 0;
  return digit === Number(cpf[10]);
}

export function isValidCnpj(value: string): boolean {
  const cnpj = onlyDigits(value);
  if (cnpj.length !== 14 || /^([0-9])\1+$/.test(cnpj)) return false;
  const calc = (length: number) => {
    const weights = length === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2];
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += Number(cnpj[i]) * weights[i];
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };
  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13]);
}

/**
 * Valida um CPF ou CNPJ (com ou sem máscara). Devolve só os dígitos e o tipo,
 * ou null quando o documento é inválido.
 */
export function parseTaxDocument(value: unknown): { document: string; documentType: 'CPF' | 'CNPJ' } | null {
  const document = onlyDigits(String(value ?? ''));
  if (document.length === 11 && isValidCpf(document)) return { document, documentType: 'CPF' };
  if (document.length === 14 && isValidCnpj(document)) return { document, documentType: 'CNPJ' };
  return null;
}

export function normalizeBillingCustomerData(input: any): BillingCustomerData {
  const document = onlyDigits(input?.document || input?.cpfCnpj);
  const documentType = document.length === 11 ? 'CPF' : document.length === 14 ? 'CNPJ' : null;
  if (!documentType) throw new Error('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.');
  if (documentType === 'CPF' && !isValidCpf(document)) throw new Error('O CPF informado é inválido.');
  if (documentType === 'CNPJ' && !isValidCnpj(document)) throw new Error('O CNPJ informado é inválido.');

  const legalName = String(input?.legalName || input?.name || '').trim();
  const email = String(input?.email || '').trim().toLowerCase();
  const mobilePhone = onlyDigits(input?.mobilePhone || input?.phone || input?.whatsapp);
  if (legalName.length < 2) throw new Error('Informe o nome completo ou razão social.');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Informe um e-mail de cobrança válido.');
  if (mobilePhone.length < 10) throw new Error('Informe um telefone de cobrança válido.');

  const postalCode = onlyDigits(input?.postalCode || input?.cep);
  const address = String(input?.address || input?.street || '').trim();
  const addressNumber = String(input?.addressNumber || input?.number || '').trim();
  const complement = String(input?.complement || '').trim();
  const province = String(input?.province || input?.neighborhood || input?.bairro || '').trim();
  const city = String(input?.city || input?.cidade || '').trim();
  const state = String(input?.state || input?.uf || '').trim().toUpperCase().slice(0, 2);

  return {
    document,
    documentType,
    legalName,
    email,
    mobilePhone,
    ...(postalCode ? { postalCode } : {}),
    ...(address ? { address } : {}),
    ...(addressNumber ? { addressNumber } : {}),
    ...(complement ? { complement } : {}),
    ...(province ? { province } : {}),
    ...(city ? { city } : {}),
    ...(state ? { state } : {})
  };
}

export async function saveBillingCustomerData(salonId: string, input: any) {
  const data = normalizeBillingCustomerData(input);
  const db = getAdminDb();
  const salonRef = db.collection('salons').doc(salonId);
  const salonSnap = await salonRef.get();
  if (!salonSnap.exists) throw new Error('Salão não encontrado.');

  const salon = salonSnap.data() || {};
  const { mode, apiKey } = await getAsaasSettings(db);
  if (!apiKey) throw new Error('Integração Asaas não configurada.');

  const customerId = salon.billing?.customerId || salon.asaasCustomerId;
  let asaasCustomerId = customerId;

  const customerPayload: any = {
    name: data.legalName,
    email: data.email,
    cpfCnpj: data.document,
    mobilePhone: data.mobilePhone,
    externalReference: salonId
  };
  if (data.postalCode) customerPayload.postalCode = data.postalCode;
  if (data.address) customerPayload.address = data.address;
  if (data.addressNumber) customerPayload.addressNumber = data.addressNumber;
  if (data.complement) customerPayload.complement = data.complement;
  if (data.province) customerPayload.province = data.province;

  if (customerId) {
    try {
      await asaasProvider.updateCustomer(mode, apiKey, customerId, customerPayload);
    } catch (updateErr: any) {
      const errMsg = String(updateErr?.message || updateErr);
      if (errMsg.includes('404')) {
        console.warn(`[Asaas] Cliente ${customerId} não encontrado no Asaas (404). Recriando...`);
        const customer = await asaasProvider.createCustomer(mode, apiKey, customerPayload);
        asaasCustomerId = customer.id;
      } else {
        throw updateErr;
      }
    }
  } else {
    const customer = await asaasProvider.createCustomer(mode, apiKey, customerPayload);
    asaasCustomerId = customer.id;
  }

  await salonRef.update({
    billing: {
      ...(salon.billing || {}),
      provider: 'asaas',
      customerId: asaasCustomerId,
      document: data.document,
      documentType: data.documentType,
      legalName: data.legalName,
      email: data.email,
      mobilePhone: data.mobilePhone,
      postalCode: data.postalCode || salon.billing?.postalCode || '',
      address: data.address || salon.billing?.address || '',
      addressNumber: data.addressNumber || salon.billing?.addressNumber || '',
      complement: data.complement || salon.billing?.complement || '',
      province: data.province || salon.billing?.province || '',
      city: data.city || salon.billing?.city || salon.city || '',
      state: data.state || salon.billing?.state || salon.state || '',
      updatedAt: new Date().toISOString()
    },
    asaasCustomerId: asaasCustomerId,
    billingEmail: data.email,
    updatedAt: Date.now()
  });

  return { ...data, customerId: asaasCustomerId };
}

export async function getBillingCustomerData(salonId: string) {
  const db = getAdminDb();
  const snap = await db.collection('salons').doc(salonId).get();
  if (!snap.exists) throw new Error('Salão não encontrado.');
  const data = snap.data() || {};
  const billing = data.billing || {};
  return {
    document: billing.document || data.document || data.cnpj || '',
    documentType: billing.documentType || '',
    legalName: billing.legalName || data.name || '',
    email: billing.email || data.billingEmail || data.ownerEmail || '',
    mobilePhone: billing.mobilePhone || data.phone || data.whatsapp || '',
    postalCode: billing.postalCode || data.postalCode || data.cep || '',
    address: billing.address || data.address || data.street || '',
    addressNumber: billing.addressNumber || data.addressNumber || data.number || '',
    complement: billing.complement || data.complement || '',
    province: billing.province || data.province || data.neighborhood || data.bairro || '',
    city: billing.city || data.city || data.cidade || '',
    state: billing.state || data.state || data.uf || '',
    customerId: billing.customerId || data.asaasCustomerId || null,
    complete: Boolean(billing.document || data.document || data.cnpj)
  };
}
