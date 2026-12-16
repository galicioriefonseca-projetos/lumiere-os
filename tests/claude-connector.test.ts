import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';

type Data = Record<string, unknown>;
const db = vi.hoisted(() => ({ data: {} as Record<string, Record<string, Data>>, seq: 0, uid: 'owner_uid' }));

function splitPath(p: string): [string, string] {
  const parts = p.split('/');
  return [parts.slice(0, -1).join('/'), parts[parts.length - 1]];
}

function snapOf(col: string, id: string) {
  const d = db.data[col]?.[id];
  return { id, exists: Boolean(d), data: () => (d ? { ...d } : undefined) };
}

function docRef(col: string, id: string) {
  return {
    id,
    path: `${col}/${id}`,
    get: async () => snapOf(col, id),
    set: async (data: Data) => {
      db.data[col] = db.data[col] || {};
      db.data[col][id] = { ...data };
    },
    update: async (patch: Data) => {
      if (!db.data[col]?.[id]) throw new Error('not found');
      db.data[col][id] = { ...db.data[col][id], ...patch };
    },
  };
}

type Filter = { field: string; op: string; value: unknown };
function colRef(path: string, filters: Filter[] = [], order?: { field: string; dir: string }, max?: number) {
  return {
    doc: (id?: string) => docRef(path, id || `auto_${++db.seq}`),
    where: (field: string, op: string, value: unknown) => colRef(path, [...filters, { field, op, value }], order, max),
    orderBy: (field: string, dir = 'asc') => colRef(path, filters, { field, dir }, max),
    limit: (n: number) => colRef(path, filters, order, n),
    get: async () => {
      let entries = Object.entries(db.data[path] || {}).filter(([, d]) =>
        filters.every((f) => {
          const v = d[f.field];
          if (f.op === '==') return v === f.value;
          if (f.op === '<=') return v !== undefined && v !== null && String(v) <= String(f.value);
          return false;
        })
      );
      if (order) {
        entries = entries.sort(([, a], [, b]) => {
          const cmp = String(a[order.field] ?? '').localeCompare(String(b[order.field] ?? ''), 'en', { numeric: true });
          return order.dir === 'desc' ? -cmp : cmp;
        });
      }
      if (max) entries = entries.slice(0, max);
      const docs = entries.map(([id, d]) => ({ id, exists: true, data: () => ({ ...d }) }));
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
  };
}

vi.mock('../server/shared/firebaseAdmin.js', () => ({
  getAdminDb: () => ({
    doc: (p: string) => docRef(...splitPath(p)),
    collection: (p: string) => colRef(p),
    runTransaction: async <T,>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        get: (ref: { get: () => Promise<unknown> }) => ref.get(),
        update: (ref: { path: string }, patch: Data) => {
          const [col, id] = splitPath(ref.path);
          db.data[col][id] = { ...db.data[col][id], ...patch };
        },
      }),
  }),
  getAdminAuth: () => ({}),
  isFirebaseAdminCredentialError: () => false,
}));

vi.mock('../server/shared/auth.js', () => ({
  verifyIdToken: async (req: { headers: Record<string, string> }) => {
    if (!req.headers.authorization) throw new Error('Autenticação requerida (Token ausente).');
    return { uid: db.uid };
  },
  resolvePlatformAdmin: async () => false,
}));

import {
  generateConnectorKey,
  hashConnectorKey,
  parseConnectorKey,
  extractConnectorKey,
} from '../server/mcp/connectorKeys.js';
import { mcpRoutes } from '../server/routes/mcp.js';

let base = '';
let server: ReturnType<ReturnType<typeof express>['listen']>;
const SALON = 'gf_salon';
const OPPS = `salons/${SALON}/crmOpportunities`;

beforeAll(() => {
  const app = express();
  app.use(express.json());
  app.use('/api', mcpRoutes);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => server?.close());
beforeEach(() => {
  db.data = {
    salons: { [SALON]: { ownerId: 'owner_uid' }, other_salon: { ownerId: 'someone_else' } },
    users: { staff_uid: { salonId: SALON, role: 'receptionist' } },
  };
  db.uid = 'owner_uid';
});

async function createKey(salonId = SALON) {
  const res = await fetch(`${base}/integrations/claude-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer firebase-token' },
    body: JSON.stringify({ salonId, label: 'Claude' }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

let rpcId = 0;
async function rpc(url: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function callTool(url: string, name: string, args: Record<string, unknown>) {
  const { status, body } = await rpc(url, 'tools/call', { name, arguments: args });
  expect(status).toBe(200);
  const result = body.result as { isError?: boolean; content: Array<{ text: string }> };
  return { isError: Boolean(result.isError), data: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
}

describe('connector keys', () => {
  it('generates, parses and hashes keys', () => {
    const { rawKey, hash, suffix } = generateConnectorKey(SALON);
    expect(rawKey.startsWith(`lmk.${SALON}.`)).toBe(true);
    expect(hash).toBe(hashConnectorKey(rawKey));
    expect(rawKey.endsWith(suffix)).toBe(true);
    expect(parseConnectorKey(rawKey)).toEqual({ salonId: SALON, hash });
  });

  it('rejects malformed keys', () => {
    expect(parseConnectorKey('lmk.only-two')).toBeNull();
    expect(parseConnectorKey(`xyz.${SALON}.${'a'.repeat(43)}`)).toBeNull();
    expect(parseConnectorKey(`lmk.bad/salon.${'a'.repeat(43)}`)).toBeNull();
    expect(parseConnectorKey(`lmk.${SALON}.short`)).toBeNull();
    expect(parseConnectorKey(42)).toBeNull();
  });

  it('prefers the path key and falls back to the bearer header', () => {
    expect(extractConnectorKey('Bearer abc', 'path-key')).toBe('path-key');
    expect(extractConnectorKey('Bearer abc', undefined)).toBe('abc');
    expect(extractConnectorKey('Basic abc', undefined)).toBeNull();
  });
});

describe('key management routes', () => {
  it('lets the owner create a key and stores only its hash', async () => {
    const { status, body } = await createKey();
    expect(status).toBe(201);
    expect(body.secret).toMatch(/^lmk\.gf_salon\./);
    expect(body.connectorUrl).toContain(`/api/mcp/${body.secret}`);
    const stored = db.data[`salons/${SALON}/integrationKeys`];
    const ids = Object.keys(stored);
    expect(ids).toEqual([hashConnectorKey(body.secret)]);
    expect(JSON.stringify(stored)).not.toContain(body.secret);
  });

  it('refuses staff without owner/admin role and other salons', async () => {
    db.uid = 'staff_uid';
    expect((await createKey()).status).toBe(403);
    db.uid = 'owner_uid';
    expect((await createKey('other_salon')).status).toBe(403);
    expect((await createKey('tutorial_lumiere_studio')).status).toBe(403);
  });

  it('caps active keys at five', async () => {
    for (let i = 0; i < 5; i += 1) expect((await createKey()).status).toBe(201);
    expect((await createKey()).status).toBe(409);
  });
});

describe('MCP endpoint', () => {
  it('rejects unknown and revoked keys', async () => {
    const fake = generateConnectorKey(SALON).rawKey;
    expect((await rpc(`${base}/mcp/${fake}`, 'tools/list')).status).toBe(401);
    expect((await rpc(`${base}/mcp`, 'tools/list')).status).toBe(401);

    const { body } = await createKey();
    const url = `${base}/mcp/${body.secret}`;
    expect((await rpc(url, 'tools/list')).status).toBe(200);

    const revoke = await fetch(`${base}/integrations/claude-keys/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer firebase-token' },
      body: JSON.stringify({ salonId: SALON, keyId: body.key.id }),
    });
    expect(revoke.status).toBe(200);
    expect((await rpc(url, 'tools/list')).status).toBe(401);
  });

  it('accepts the key in the Authorization header too', async () => {
    const { body } = await createKey();
    const res = await rpc(`${base}/mcp`, 'tools/list', {}, { Authorization: `Bearer ${body.secret}` });
    expect(res.status).toBe(200);
  });

  it('lists only non-destructive CRM tools', async () => {
    const { body } = await createKey();
    const { body: list } = await rpc(`${base}/mcp/${body.secret}`, 'tools/list');
    const names = (list.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(names).toEqual([
      'crm_add_note',
      'crm_create_lead',
      'crm_get_lead',
      'crm_list_clients',
      'crm_list_follow_ups',
      'crm_list_leads',
      'crm_update_lead',
    ]);
  });

  it('creates, dedupes, updates and lists follow-ups inside one salon', async () => {
    const { body } = await createKey();
    const url = `${base}/mcp/${body.secret}`;

    const created = await callTool(url, 'crm_create_lead', {
      name: 'Viva Bem Odontologia',
      phone: '(17) 99999-0000',
      businessNiche: 'Odontologia',
      city: 'Estrela d’Oeste',
      nextFollowUpDate: '2026-12-16',
      note: 'Primeiro contato pelo WhatsApp.',
    });
    expect(created.isError).toBe(false);
    expect(created.data.created).toBe(true);
    expect(created.data.lead.phone).toBe('5517999990000');
    expect(created.data.lead.stage).toBe('new_lead');

    const dup = await callTool(url, 'crm_create_lead', { name: 'Outro nome', phone: '17999990000' });
    expect(dup.data.created).toBe(false);
    expect(Object.keys(db.data[OPPS])).toHaveLength(1);

    const leadId = created.data.lead.id as string;
    const updated = await callTool(url, 'crm_update_lead', { leadId, stage: 'proposal_sent', nextFollowUpDate: '2026-12-18' });
    expect(updated.data.stage).toBe('proposal_sent');
    const stored = db.data[OPPS][leadId] as { history: Array<{ actorName: string }>; notes: unknown[] };
    expect(stored.history.length).toBe(3);
    expect(stored.history.every((h) => h.actorName === 'Claude (conector)')).toBe(true);

    await callTool(url, 'crm_add_note', { leadId, text: 'Pediu para falar sexta.' });
    expect((db.data[OPPS][leadId] as { notes: unknown[] }).notes).toHaveLength(2);

    const due = await callTool(url, 'crm_list_follow_ups', { until: '2026-12-18' });
    expect(due.data.leads.map((l: { id: string }) => l.id)).toEqual([leadId]);
    const notYet = await callTool(url, 'crm_list_follow_ups', { until: '2026-12-17' });
    expect(notYet.data.leads).toHaveLength(0);

    await callTool(url, 'crm_update_lead', { leadId, stage: 'won' });
    const afterWon = await callTool(url, 'crm_list_follow_ups', { until: '2026-12-31' });
    expect(afterWon.data.leads).toHaveLength(0);

    const search = await callTool(url, 'crm_list_leads', { search: 'odonto' });
    expect(search.data).toHaveLength(1);
  });

  it('never reaches another salon and validates input', async () => {
    db.data['salons/other_salon/crmOpportunities'] = { secret_lead: { clientName: 'Lead de outro salão' } };
    const { body } = await createKey();
    const url = `${base}/mcp/${body.secret}`;
    const res = await callTool(url, 'crm_get_lead', { leadId: 'secret_lead' });
    expect(res.isError).toBe(true);
    const bad = await rpc(url, 'tools/call', { name: 'crm_get_lead', arguments: { leadId: '../other_salon/x' } });
    expect(JSON.stringify(bad.body)).toMatch(/inválido|Invalid|error/i);
    const badDate = await rpc(url, 'tools/call', { name: 'crm_create_lead', arguments: { name: 'X', nextFollowUpDate: '16/12/2026' } });
    expect(JSON.stringify(badDate.body)).toMatch(/AAAA-MM-DD|error/i);
    expect(db.data[OPPS]).toBeUndefined();
  });

  it('answers GET with 405 JSON', async () => {
    const res = await fetch(`${base}/mcp`);
    expect(res.status).toBe(405);
    expect(await res.json()).toMatchObject({ jsonrpc: '2.0' });
  });
});
