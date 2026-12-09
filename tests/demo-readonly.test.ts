import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { buildTutorialSeed, DEMO_SALON_ID, shiftDateString } from '../src/lib/demo/tutorialSeed';
import { demoReadOnlyGuard } from '../server/middleware/demoReadOnly';
import { todayInSaoPaulo } from '../server/services/demoSeedService';

function fakeJwt(payload: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${enc({ alg: 'RS256' })}.${enc(payload)}.signature`;
}

function run(method: string, path: string, opts: { token?: Record<string, unknown>; body?: unknown } = {}) {
  const req = {
    method,
    path,
    originalUrl: path,
    headers: opts.token ? { authorization: `Bearer ${fakeJwt(opts.token)}` } : {},
    body: opts.body,
  } as unknown as Request;
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  demoReadOnlyGuard(req, res, next);
  return { next: next as unknown as ReturnType<typeof vi.fn>, status, json };
}

describe('conta demonstração: bloqueio no servidor', () => {
  const demoToken = { email: 'demo@lumiereos.com.br', is_demo: true };

  it('deixa a demonstração ler (GET)', () => {
    expect(run('GET', '/api/appointments', { token: demoToken }).next).toHaveBeenCalled();
  });

  it('recusa qualquer gravação da sessão demo', () => {
    for (const path of ['/api/appointments', '/api/crm/send', '/api/lumi/purchase', '/api/billing/create-checkout']) {
      const r = run('POST', path, { token: demoToken });
      expect(r.next).not.toHaveBeenCalled();
      expect(r.status).toHaveBeenCalledWith(403);
    }
    expect(run('DELETE', '/api/clients/abc', { token: demoToken }).status).toHaveBeenCalledWith(403);
  });

  it('libera só as rotas de login da demonstração', () => {
    expect(run('POST', '/api/auth/demo-login').next).toHaveBeenCalled();
    expect(run('POST', '/api/auth/login', { token: demoToken }).next).toHaveBeenCalled();
  });

  it('recusa gravação de qualquer usuário que mire o salão demo', () => {
    const r = run('POST', '/api/appointments', {
      token: { email: 'alguem@gmail.com' },
      body: { salonId: DEMO_SALON_ID },
    });
    expect(r.status).toHaveBeenCalledWith(403);
  });

  it('não atrapalha usuários normais', () => {
    expect(run('POST', '/api/appointments', { token: { email: 'dona@salao.com' }, body: { salonId: 'abc' } }).next).toHaveBeenCalled();
    expect(run('POST', '/api/billing/webhook', { body: { event: 'PAYMENT_CONFIRMED' } }).next).toHaveBeenCalled();
  });
});

describe('conta demonstração: dados de exemplo', () => {
  const writes = buildTutorialSeed({
    uid: 'demo_uid',
    email: 'demo@lumiereos.com.br',
    name: 'Apresentação LumièreOS',
    now: Date.UTC(2026, 11, 9, 12),
    todayStr: '2026-12-09',
  });

  it('só grava dentro do salão demonstração', () => {
    expect(writes.length).toBeGreaterThan(100);
    for (const w of writes) {
      expect(w.path === `salons/${DEMO_SALON_ID}` || w.path.startsWith(`salons/${DEMO_SALON_ID}/`)).toBe(true);
    }
  });

  it('não repete caminhos e usa datas relativas a hoje', () => {
    const paths = writes.map((w) => w.path);
    const appts = writes.filter((w) => w.path.includes('/appointments/'));
    expect(appts.some((a) => a.data.date === '2026-12-10')).toBe(true);
    expect(appts.some((a) => a.data.date === '2026-12-08')).toBe(true);
    expect(new Set(paths).size).toBeGreaterThan(paths.length * 0.9);
  });

  it('calcula datas sem depender do fuso do servidor', () => {
    expect(shiftDateString('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDateString('2026-03-01', -1)).toBe('2026-02-28');
    // 02:30 UTC ainda é dia anterior em São Paulo
    expect(todayInSaoPaulo(new Date(Date.UTC(2026, 11, 10, 2, 30)))).toBe('2026-12-09');
  });
});
