import { BillingProvider, Subscription, PaymentMethod, BillingCycle, Customer } from './types.js';

export class AsaasProvider implements BillingProvider {
  private cleanApiKey(apiKey: string): string {
    if (!apiKey) return '';
    let key = apiKey.trim();
    const secondIndex = key.indexOf('$aact_', 1);
    if (secondIndex > 0) {
      key = key.slice(0, secondIndex).trim();
    }
    return key;
  }

  private resolveEnvironment(mode: 'sandbox' | 'production', apiKey?: string): 'sandbox' | 'production' {
    if (!apiKey) return mode;
    const cleanKey = this.cleanApiKey(apiKey);
    if (cleanKey.startsWith('$aact_hmlg_')) return 'sandbox';
    if (cleanKey.startsWith('$aact_prod_')) return 'production';
    return mode;
  }

  private getBaseUrl(mode: 'sandbox' | 'production', apiKey?: string) {
    const resolvedMode = this.resolveEnvironment(mode, apiKey);
    return resolvedMode === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
  }

  private getHeaders(apiKey: string) {
    const cleanKey = this.cleanApiKey(apiKey);
    return { 'Content-Type': 'application/json', 'access_token': cleanKey, 'User-Agent': 'LumiereOS' };
  }

  private async request(mode: 'sandbox' | 'production', apiKey: string, endpoint: string, method: string = 'GET', body?: any, silentOnError: boolean = false) {
    const cleanKey = this.cleanApiKey(apiKey);
    const resolvedMode = this.resolveEnvironment(mode, cleanKey);
    const url = `${this.getBaseUrl(resolvedMode, cleanKey)}${endpoint}`;
    const options: RequestInit = { method, headers: this.getHeaders(cleanKey), body: body ? JSON.stringify(body) : undefined };
    const response = await fetch(url, options);
    const json = await response.json().catch(() => null);
    if (!response.ok) {
      const isExpected404 = response.status === 404 && (method === 'GET' || method === 'PUT');
      if (!isExpected404 && !silentOnError) {
        console.error(`Asaas API Error [${method} ${endpoint}]:`, json || response.statusText);
      } else if (isExpected404) {
        console.warn(`[AsaasProvider] Recurso não encontrado (${response.status}) em [${method} ${endpoint}].`);
      } else {
        console.warn(`[AsaasProvider] Requisição retornou status ${response.status} em [${method} ${endpoint}]:`, json?.errors?.[0]?.description || response.statusText);
      }
      const err: any = new Error(`Asaas API Error: ${response.status} - ${JSON.stringify(json || response.statusText)}`);
      err.status = response.status;
      err.statusCode = response.status;
      err.responseBody = json;
      throw err;
    }
    return json;
  }

  async testConnection(mode: 'sandbox' | 'production', apiKey: string) {
    try { await this.request(mode, apiKey, '/customers?limit=1'); return true; }
    catch (err: any) { console.error('[AsaasProvider] testConnection error:', err); return false; }
  }

  async createCustomer(mode: 'sandbox' | 'production', apiKey: string, data: any): Promise<Customer> {
    return this.mapCustomer(await this.request(mode, apiKey, '/customers', 'POST', data));
  }

  async updateCustomer(mode: 'sandbox' | 'production', apiKey: string, id: string, data: any): Promise<Customer> {
    return this.mapCustomer(await this.request(mode, apiKey, `/customers/${id}`, 'PUT', data));
  }

  async getCustomer(mode: 'sandbox' | 'production', apiKey: string, id: string): Promise<Customer> {
    return this.mapCustomer(await this.request(mode, apiKey, `/customers/${id}`));
  }

  async createSubscription(mode: 'sandbox' | 'production', apiKey: string, data: any): Promise<Subscription> {
    const payload = { ...data };
    if (data.callback?.successUrl) {
      payload.callback = { successUrl: data.callback.successUrl, cancelUrl: data.callback.cancelUrl, expiredUrl: data.callback.expiredUrl, autoRedirect: data.callback.autoRedirect ?? true };
    }
    try {
      return this.mapSubscription(await this.request(mode, apiKey, '/subscriptions', 'POST', payload));
    } catch (err: any) {
      // O Asaas recusa callback quando a conta não tem site/domínio cadastrado
      // (Minha Conta → Informações). Nesse caso, cria a assinatura sem redirecionamento.
      if (payload.callback && this.isDomainNotConfiguredError(err)) {
        console.warn('[AsaasProvider] Conta Asaas sem domínio cadastrado; criando assinatura sem callback.');
        const { callback: _callback, ...withoutCallback } = payload;
        return this.mapSubscription(await this.request(mode, apiKey, '/subscriptions', 'POST', withoutCallback));
      }
      throw err;
    }
  }

  private isDomainNotConfiguredError(err: any): boolean {
    if (err?.status !== 400) return false;
    const errors: any[] = err?.responseBody?.errors || [];
    return errors.some((e) => /dom[ií]nio configurado|cadastre um site/i.test(String(e?.description || '')));
  }

  async createRecurringCheckout(mode: 'sandbox' | 'production', apiKey: string, data: any, silentOnError: boolean = false): Promise<any> {
    const payload: any = {
      // Asaas exige obrigatoriamente CREDIT_CARD para operações RECURRENT
      billingTypes: ['CREDIT_CARD'],
      chargeTypes: ['RECURRENT'],
      minutesToExpire: data.minutesToExpire || 60,
      callback: data.callback,
      items: data.items,
      externalReference: data.externalReference,
      subscription: data.subscription
    };

    // Asaas exige customer OU customerData, nunca os dois.
    if (data.customer) payload.customer = data.customer;
    else if (data.customerData) payload.customerData = data.customerData;

    return this.request(mode, apiKey, '/checkouts', 'POST', payload, silentOnError);
  }

  /**
   * Cobrança avulsa. billingType UNDEFINED deixa o cliente escolher Pix, boleto ou cartão na fatura do Asaas.
   */
  async createPayment(
    mode: 'sandbox' | 'production',
    apiKey: string,
    data: { customer: string; value: number; dueDate: string; description: string; externalReference: string }
  ): Promise<{ id: string; invoiceUrl?: string; status?: string; value?: number }> {
    return this.request(mode, apiKey, '/payments', 'POST', { billingType: 'UNDEFINED', ...data });
  }

  /** Agenda uma NFS-e (vinculada a uma cobrança via `payment` ou avulsa via `customer`). */
  async createInvoice(mode: 'sandbox' | 'production', apiKey: string, body: Record<string, unknown>): Promise<any> {
    return this.request(mode, apiKey, '/invoices', 'POST', body);
  }

  async getInvoice(mode: 'sandbox' | 'production', apiKey: string, id: string): Promise<any> {
    return this.request(mode, apiKey, `/invoices/${encodeURIComponent(id)}`);
  }

  async getPayment(mode: 'sandbox' | 'production', apiKey: string, id: string): Promise<any> {
    return this.request(mode, apiKey, `/payments/${encodeURIComponent(id)}`);
  }

  async getCheckout(mode: 'sandbox' | 'production', apiKey: string, id: string): Promise<any> {
    return this.request(mode, apiKey, `/checkouts/${encodeURIComponent(id)}`);
  }

  async updateSubscriptionCreditCard(mode: 'sandbox' | 'production', apiKey: string, id: string, data: any): Promise<any> {
    return this.request(mode, apiKey, `/subscriptions/${id}/creditCard`, 'PUT', data);
  }

  async listSubscriptions(mode: 'sandbox' | 'production', apiKey: string, filters: { customer?: string; externalReference?: string; includeDeleted?: boolean } = {}): Promise<Subscription[]> {
    const params = new URLSearchParams({ limit: '100', offset: '0' });
    if (filters.customer) params.set('customer', filters.customer);
    if (filters.externalReference) params.set('externalReference', filters.externalReference);
    if (filters.includeDeleted) params.set('includeDeleted', 'true');
    const res = await this.request(mode, apiKey, `/subscriptions?${params.toString()}`);
    return Array.isArray(res?.data) ? res.data.map((item: any) => this.mapSubscription(item)) : [];
  }

  async cancelSubscription(mode: 'sandbox' | 'production', apiKey: string, id: string): Promise<boolean> {
    const res = await this.request(mode, apiKey, `/subscriptions/${id}`, 'DELETE');
    return res.deleted || false;
  }

  async updateSubscription(mode: 'sandbox' | 'production', apiKey: string, id: string, data: any): Promise<Subscription> {
    return this.mapSubscription(await this.request(mode, apiKey, `/subscriptions/${id}`, 'PUT', data));
  }

  async getSubscription(mode: 'sandbox' | 'production', apiKey: string, id: string): Promise<Subscription> {
    return this.mapSubscription(await this.request(mode, apiKey, `/subscriptions/${id}`));
  }

  async getPaymentsBySubscription(mode: 'sandbox' | 'production', apiKey: string, subscriptionId: string): Promise<any[]> {
    if (!subscriptionId) return [];
    try {
      const res = await this.request(mode, apiKey, `/payments?subscription=${subscriptionId}`);
      return res.data || [];
    } catch (err: any) {
      console.warn(`[AsaasProvider] getPaymentsBySubscription(${subscriptionId}) avisos:`, err?.message || err);
      return [];
    }
  }

  async getPixQrCode(mode: 'sandbox' | 'production', apiKey: string, paymentId: string): Promise<any> {
    return this.request(mode, apiKey, `/payments/${paymentId}/pixQrCode`);
  }

  async updatePaymentMethod(mode: 'sandbox' | 'production', apiKey: string, paymentId: string, billingType: PaymentMethod, creditCard?: any, creditCardHolderInfo?: any): Promise<any> {
    const payload: any = { billingType };
    if (billingType === 'CREDIT_CARD' && creditCard && creditCardHolderInfo) { payload.creditCard = creditCard; payload.creditCardHolderInfo = creditCardHolderInfo; }
    return this.request(mode, apiKey, `/payments/${paymentId}`, 'POST', payload);
  }

  private mapCustomer(data: any): Customer {
    return {
      id: data.id,
      name: data.name,
      email: data.email,
      cpfCnpj: data.cpfCnpj,
      phone: data.phone,
      mobilePhone: data.mobilePhone,
      postalCode: data.postalCode,
      address: data.address,
      addressNumber: data.addressNumber,
      complement: data.complement,
      province: data.province,
      cityName: data.cityName,
      state: data.state
    };
  }

  private mapSubscription(data: any): Subscription {
    const cycle = String(data.cycle || '').toUpperCase();
    return {
      id: data.id,
      customer: data.customer,
      billingType: data.billingType,
      value: data.value,
      nextDueDate: data.nextDueDate,
      status: data.status,
      description: data.description,
      cycle: (cycle === 'MONTHLY' || cycle === 'SEMIANNUALLY' || cycle === 'YEARLY') ? cycle as BillingCycle : undefined
    };
  }
}

export const asaasProvider = new AsaasProvider();
