import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';

// Banco em memória: caminho da coleção -> { id: dados }
const db = vi.hoisted(() => ({ data: {} as Record<string, Record<string, any>> }));

function makeQuery(path: string, filters: Array<[string, any]> = [], max = Infinity): any {
  return {
    where: (field: string, _op: string, value: any) => makeQuery(path, [...filters, [field, value]], max),
    limit: (n: number) => makeQuery(path, filters, n),
    get: async () => {
      const docs = Object.entries(db.data[path] || {})
        .filter(([, d]) => filters.every(([f, v]) => d[f] === v))
        .slice(0, max)
        .map(([id, d]) => ({ id, data: () => d, exists: true }));
      return { empty: docs.length === 0, docs, forEach: (fn: any) => docs.forEach(fn) };
    },
    doc: (id: string) => ({
      get: async () => {
        const d = db.data[path]?.[id];
        return { exists: Boolean(d), id, data: () => d };
      },
    }),
  };
}

vi.mock('../server/firebaseAdmin.js', () => ({
  getAdminDb: () => ({ collection: (path: string) => makeQuery(path) }),
  getAdminAuth: () => ({}),
  isFirebaseAdminCredentialError: () => false,
}));

import { clientPortalRoutes } from '../server/routes/clientPortal.js';

let baseUrl = '';
let server: any;
const future = Date.now() + 86_400_000;
const past = Date.now() - 86_400_000;

beforeAll(async () => {
  db.data = {
    invites: {
      tok_essenza: { inviteType: 'client', status: 'accepted', salonId: 'agency', clientId: 'c_essenza', clientEmail: 'lais@x.com', expiresAt: past },
      tok_canceled: { inviteType: 'client', status: 'canceled', salonId: 'agency', clientId: 'c_essenza', expiresAt: future },
      tok_expired: { inviteType: 'client', status: 'pending', salonId: 'agency', clientId: 'c_essenza', expiresAt: past },
      tok_noclient: { inviteType: 'client', status: 'pending', salonId: 'agency', clientId: null, clientEmail: 'ninguem@x.com', expiresAt: future },
      tok_team: { inviteType: 'professional', role: 'professional', status: 'pending', salonId: 'agency', expiresAt: future },
    },
    salons: { agency: { name: 'GF' } },
    'salons/agency/clients': {
      c_essenza: { name: 'Essenza Studio', email: 'lais@x.com' },
      c_outro: { name: 'Essenza Bella', email: 'outro@x.com' },
    },
    'salons/agency/reports': {
      r1: { clientId: 'c_essenza', status: 'published', clientName: 'Essenza Studio' },
      r2: { clientId: 'c_outro', status: 'published', clientName: 'Essenza Bella' },
      r3: { status: 'published', clientName: 'Sem cliente' },
      r4: { clientId: 'c_essenza', status: 'draft' },
      r5: { clientEmail: 'lais@x.com', status: 'published' },
    },
    'salons/agency/contracts': {
      k1: { clientId: 'c_essenza' },
      k2: { clientId: 'c_outro' },
      k3: { title: 'sem cliente' },
    },
    'salons/agency/approvals': { a1: { clientId: 'c_outro' } },
    'salons/agency/tickets': {},
    'salons/agency/deliverables': {},
  };
  const app = express();
  app.use('/client-portal', clientPortalRoutes);
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client-portal`;
});

afterAll(() => server?.close());

const view = (token: string) => fetch(`${baseUrl}/client-view?token=${token}`);

describe('Portal do Cliente: acesso por link direto', () => {
  it('mostra só relatórios publicados e contratos do próprio cliente', async () => {
    const res = await view('tok_essenza');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reports.map((r: any) => r.id).sort()).toEqual(['r1', 'r5']);
    expect(body.contracts.map((c: any) => c.id)).toEqual(['k1']);
    expect(body.approvals).toEqual([]);
  });

  it('bloqueia link cancelado', async () => {
    expect((await view('tok_canceled')).status).toBe(410);
  });

  it('bloqueia link vencido que nunca foi aceito', async () => {
    expect((await view('tok_expired')).status).toBe(410);
  });

  it('não mostra nada se o link não está ligado a um cliente', async () => {
    expect((await view('tok_noclient')).status).toBe(409);
  });

  it('não aceita convite de equipe como acesso ao portal', async () => {
    expect((await view('tok_team')).status).toBe(403);
  });
});
