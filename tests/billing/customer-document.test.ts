import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  asaas: {
    getCustomer: vi.fn(),
    updateCustomer: vi.fn(),
    createCustomer: vi.fn(),
  },
  update: vi.fn(),
}));

vi.mock('../../server/billing/AsaasProvider.js', () => ({ asaasProvider: mocks.asaas }));
vi.mock('../../server/billing/asaasConfig.js', () => ({
  getAsaasSettings: async () => ({ settingsDoc: {}, mode: 'sandbox', apiKey: 'test-key', webhookToken: 'tok' }),
}));
vi.mock('../../server/shared/firebaseAdmin.js', () => ({
  getAdminDb: () => ({
    collection: () => ({ doc: () => ({ update: mocks.update }) }),
  }),
}));

import { BillingDocumentMissingError, billingService } from '../../server/billing/BillingService';
import { parseTaxDocument } from '../../server/billing/BillingCustomerService';

const VALID_CPF = '52998224725';
const VALID_CNPJ = '11222333000181';

describe('parseTaxDocument', () => {
  it('accepts valid CPF and CNPJ with or without mask', () => {
    expect(parseTaxDocument('529.982.247-25')).toEqual({ document: VALID_CPF, documentType: 'CPF' });
    expect(parseTaxDocument('11.222.333/0001-81')).toEqual({ document: VALID_CNPJ, documentType: 'CNPJ' });
  });

  it('rejects invalid or empty documents', () => {
    expect(parseTaxDocument('529.982.247-24')).toBeNull();
    expect(parseTaxDocument('11111111111')).toBeNull();
    expect(parseTaxDocument('')).toBeNull();
    expect(parseTaxDocument(undefined)).toBeNull();
  });
});

describe('BillingService.ensureCustomer and CPF/CNPJ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fills the CPF on an existing Asaas customer that has none, using the salon billing data', async () => {
    mocks.asaas.getCustomer.mockResolvedValue({ id: 'cus_1', cpfCnpj: undefined });
    mocks.asaas.updateCustomer.mockResolvedValue({ id: 'cus_1', cpfCnpj: VALID_CPF });

    const id = await billingService.ensureCustomer('salon-1', { billing: { customerId: 'cus_1', document: VALID_CPF } });

    expect(id).toBe('cus_1');
    expect(mocks.asaas.updateCustomer).toHaveBeenCalledWith('sandbox', 'test-key', 'cus_1', { cpfCnpj: VALID_CPF });
  });

  it('asks for the document when the Asaas customer and the salon have none', async () => {
    mocks.asaas.getCustomer.mockResolvedValue({ id: 'cus_1', cpfCnpj: null });

    await expect(
      billingService.ensureCustomer('salon-1', { billing: { customerId: 'cus_1' }, name: 'Salão', ownerEmail: 'a@b.com' })
    ).rejects.toBeInstanceOf(BillingDocumentMissingError);
    expect(mocks.asaas.updateCustomer).not.toHaveBeenCalled();
  });

  it('ignores an invalid document saved on the salon', async () => {
    mocks.asaas.getCustomer.mockResolvedValue({ id: 'cus_1', cpfCnpj: '' });

    await expect(
      billingService.ensureCustomer('salon-1', { billing: { customerId: 'cus_1', document: '123' } })
    ).rejects.toBeInstanceOf(BillingDocumentMissingError);
  });

  it('leaves a customer that already has a document untouched', async () => {
    mocks.asaas.getCustomer.mockResolvedValue({ id: 'cus_1', cpfCnpj: VALID_CNPJ });

    await billingService.ensureCustomer('salon-1', { billing: { customerId: 'cus_1' } });

    expect(mocks.asaas.updateCustomer).not.toHaveBeenCalled();
  });

  it('asks for the document instead of creating a customer without it', async () => {
    await expect(
      billingService.ensureCustomer('salon-1', { name: 'Salão', ownerEmail: 'a@b.com' })
    ).rejects.toBeInstanceOf(BillingDocumentMissingError);
    expect(mocks.asaas.createCustomer).not.toHaveBeenCalled();
  });
});
