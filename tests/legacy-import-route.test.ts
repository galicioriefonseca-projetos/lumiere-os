import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';

const db = vi.hoisted(() => ({ data: {} as Record<string, Record<string, any>> }));

function docRef(col: string, id: string): any {
  return {
    id,
    path: `${col}/${id}`,
    get: async () => ({ id, exists: Boolean(db.data[col]?.[id]), data: () => db.data[col]?.[id] }),
  };
}
function colRef(path: string, filters: Array<[string, any]> = []): any {
  return {
    doc: (id: string) => docRef(path, id),
    where: (f: string, _op: string, v: any) => colRef(path, [...filters, [f, v]]),
    select: () => colRef(path, filters),
    get: async () => {
      const docs = Object.entries(db.data[path] || {})
        .filter(([, d]) => filters.every(([f, v]) => d[f] === v))
        .map(([id, d]) => ({ id, exists: true, data: () => d, get: (k: string) => d[k], ref: docRef(path, id) }));
      return { docs, size: docs.length, empty: !docs.length };
    },
  };
}
vi.mock('../server/shared/firebaseAdmin.js', () => ({
  getAdminDb: () => ({
    doc: (p: string) => {
      const parts = p.split('/');
      return docRef(parts.slice(0, -1).join('/'), parts[parts.length - 1]);
    },
    collection: (p: string) => colRef(p),
    getAll: async (...refs: any[]) => Promise.all(refs.map((r) => r.get())),
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        create: (ref: any, data: any) => ops.push(() => {
          const [col, id] = [ref.path.split('/').slice(0, -1).join('/'), ref.id];
          db.data[col] = db.data[col] || {};
          if (db.data[col][id]) throw new Error('exists');
          db.data[col][id] = data;
        }),
        set: (ref: any, data: any) => ops.push(() => {
          const col = ref.path.split('/').slice(0, -1).join('/');
          db.data[col] = db.data[col] || {};
          db.data[col][ref.id] = data;
        }),
        delete: (ref: any) => ops.push(() => {
          const col = ref.path.split('/').slice(0, -1).join('/');
          delete db.data[col][ref.id];
        }),
        commit: async () => ops.forEach((o) => o()),
      };
    },
  }),
  getAdminAuth: () => ({}),
  isFirebaseAdminCredentialError: () => false,
}));
vi.mock('../server/shared/auth.js', () => ({
  verifyIdToken: async () => ({ uid: 'gf_admin', email: 'gf@x.com' }),
  resolvePlatformAdmin: async () => true,
}));
vi.mock('../server/services/fcmNotifications.js', () => ({ dispatchAppointmentPush: async () => null, notifySalonManagers: async () => null }));
vi.mock('../server/lumi/autoAttendant.js', () => ({ handleInboundForAutoReply: async () => null }));

import { appointmentsRoutes } from '../server/routes/appointments.js';

let base = '';
let server: any;
const B = 'salons/essenza';
beforeAll(() => {
  const app = express();
  app.use(express.json());
  app.use('/a', appointmentsRoutes);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/a`;
});
afterAll(() => server?.close());
beforeEach(() => {
  db.data = {
    [`${B}/professionals`]: { p1: { name: 'Madu' } },
    [`${B}/services`]: { s1: { name: 'ESCOVA M', durationMinutes: 60 } },
    [`${B}/clients`]: { c1: { name: 'Rosa Folconi', phone: '17999990000' } },
    [`${B}/appointments`]: {},
  };
});
const post = (path: string, body: unknown) =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer x' }, body: JSON.stringify(body) });
const row = (key: string, time = '10:00') => ({ key, date: '2027-01-08', time, professionalId: 'p1', serviceId: 's1', clientId: 'c1', clientName: 'ROSA FOLCONI', price: 80, status: 'scheduled' });

describe('rotas da importação de outro sistema', () => {
  it('importa com telefone do cadastro e não duplica na segunda vez', async () => {
    const r1 = await (await post('/import-legacy', { salonId: 'essenza', rows: [row('abc123')] })).json();
    expect(r1).toMatchObject({ created: 1, alreadyImported: 0, withoutPhone: 0 });
    expect(db.data[`${B}/appointments`].legacy_abc123).toMatchObject({ clientPhone: '17999990000', serviceDuration: 60, source: 'legacy_import' });
    const r2 = await (await post('/import-legacy', { salonId: 'essenza', rows: [row('abc123')] })).json();
    expect(r2).toMatchObject({ created: 0, alreadyImported: 1 });
  });

  it('sincronizar apaga só o que veio do sistema anterior, sumiu da lista e ainda não foi atendido', async () => {
    db.data[`${B}/appointments`] = {
      legacy_velho1: { source: 'legacy_import', date: '2027-01-08', status: 'scheduled' },
      legacy_atendido: { source: 'legacy_import', date: '2027-01-08', status: 'completed' },
      legacy_antes: { source: 'legacy_import', date: '2026-12-20', status: 'scheduled' },
      manual1: { source: 'manual', date: '2027-01-08', status: 'scheduled' },
    };
    const r = await (await post('/import-legacy', { salonId: 'essenza', rows: [row('novo1', '11:00')], syncFrom: '2027-01-04' })).json();
    expect(r).toMatchObject({ created: 1, removed: 1 });
    expect(Object.keys(db.data[`${B}/appointments`]).sort()).toEqual(['legacy_antes', 'legacy_atendido', 'legacy_novo1', 'manual1']);
  });

  it('serviços: cadastra só os nomes novos e não mexe nos existentes', async () => {
    const r = await (await post('/import-legacy-services', {
      salonId: 'essenza',
      services: [
        { name: 'Escova M', category: 'Cabelo', durationMinutes: 60, price: 80, priceType: 'from' },
        { name: 'BROW LAMINATION', category: 'Sobrancelha', durationMinutes: 120, price: 180, priceType: 'fixed' },
      ],
    })).json();
    expect(r).toEqual({ created: 1, alreadyExisted: 1 });
    const created = Object.values(db.data[`${B}/services`]).find((s: any) => s.name === 'BROW LAMINATION');
    expect(created).toMatchObject({ price: 180, durationMinutes: 120, isActive: true, source: 'legacy_import' });
    expect(db.data[`${B}/services`].s1).toEqual({ name: 'ESCOVA M', durationMinutes: 60 });
  });

  it('o catálogo traz os cadastros para ligar a migração', async () => {
    const r = await (await fetch(`${base}/migration-catalog?salonId=essenza`, { headers: { Authorization: 'Bearer x' } })).json();
    expect(r.clients[0]).toEqual({ id: 'c1', name: 'Rosa Folconi', phone: '17999990000' });
    expect(r.services).toHaveLength(1);
  });
});

describe('desfazer serviços do Legacy', () => {
  it('apaga só os vindos do Legacy que nenhum agendamento usa', async () => {
    db.data[`${B}/services`] = {
      s1: { name: 'Manicure + pedicure' },
      legacy_svc_a: { name: 'MANICURE E PEDICURE', source: 'legacy_import' },
      legacy_svc_b: { name: 'BROW LAMINATION', source: 'legacy_import' },
    };
    db.data[`${B}/appointments`] = { x: { serviceId: 'legacy_svc_b' } };
    const r = await (await post('/undo-legacy-services', { salonId: 'essenza' })).json();
    expect(r).toEqual({ removed: 1, keptInUse: 1 });
    expect(Object.keys(db.data[`${B}/services`]).sort()).toEqual(['legacy_svc_b', 's1']);
  });
});
