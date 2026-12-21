import { beforeEach, describe, expect, it, vi } from 'vitest';

// Firestore em memória: caminho da coleção -> { id: dados }
const db = vi.hoisted(() => ({ data: {} as Record<string, Record<string, any>>, seq: 0 }));

function splitPath(path: string) {
  const parts = path.split('/');
  return { col: parts.slice(0, -1).join('/'), id: parts[parts.length - 1] };
}
function docRef(col: string, id: string): any {
  return {
    id,
    path: `${col}/${id}`,
    get: async () => ({ exists: Boolean(db.data[col]?.[id]), id, data: () => db.data[col]?.[id] }),
    set: async (value: any, opts?: { merge?: boolean }) => {
      db.data[col] = db.data[col] || {};
      db.data[col][id] = opts?.merge ? { ...(db.data[col][id] || {}), ...value } : { ...value };
    },
    create: async (value: any) => {
      db.data[col] = db.data[col] || {};
      if (db.data[col][id]) throw new Error('ALREADY_EXISTS');
      db.data[col][id] = { ...value };
    },
    update: async (value: any) => {
      db.data[col][id] = { ...(db.data[col][id] || {}), ...value };
    },
    collection: (sub: string) => colRef(`${col}/${id}/${sub}`),
  };
}
function colRef(path: string, filters: Array<[string, string, any]> = [], order?: [string, string], max = Infinity): any {
  return {
    doc: (id?: string) => docRef(path, id || `auto${++db.seq}`),
    where: (f: string, op: string, v: any) => colRef(path, [...filters, [f, op, v]], order, max),
    orderBy: (f: string, dir = 'asc') => colRef(path, filters, [f, dir], max),
    limit: (n: number) => colRef(path, filters, order, n),
    get: async () => {
      let rows = Object.entries(db.data[path] || {}).filter(([, d]) =>
        filters.every(([f, op, v]) => (op === '==' ? d[f] === v : op === '>=' ? d[f] >= v : op === '<=' ? d[f] <= v : true))
      );
      if (order) rows = rows.sort(([, a], [, b]) => (a[order[0]] - b[order[0]]) * (order[1] === 'desc' ? -1 : 1));
      const docs = rows.slice(0, max).map(([id, d]) => ({ id, data: () => d, exists: true, ref: docRef(path, id) }));
      return { empty: docs.length === 0, docs };
    },
  };
}

vi.mock('../server/shared/firebaseAdmin.js', () => ({
  getAdminDb: () => ({
    doc: (p: string) => {
      const { col, id } = splitPath(p);
      return docRef(col, id);
    },
    collection: (p: string) => colRef(p),
  }),
  isFirebaseAdminCredentialError: () => false,
}));
const runLumi = vi.hoisted(() => vi.fn());
vi.mock('../server/lumi/runLumi.js', () => ({ runLumi }));
const sendCloudText = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true, waMessageId: `wamid.out${Math.random()}` })));
vi.mock('../server/whatsapp/cloudApi.js', () => ({ sendCloudText, decryptSecret: () => 'token' }));
const notifySalonManagers = vi.hoisted(() => vi.fn(async () => ({ inAppCreated: true, pushSentCount: 1 })));
vi.mock('../server/services/fcmNotifications.js', () => ({ notifySalonManagers }));
vi.mock('../server/lumi/creditWallet.js', () => ({ recordWhatsAppSend: async () => undefined }));
vi.mock('../server/whatsapp/usageCounter.js', () => ({
  tryReserveOutgoing: async () => ({ reservation: { month: '2026-12', kind: 'service' }, limitError: null }),
  cancelOutgoingReservation: async () => undefined,
  isWhatsAppMessageLimitReached: async () => false,
}));

import { discardLumiDraft, handleInboundForAutoReply, sendLumiDraft } from '../server/lumi/autoAttendant.js';

const S = 'salons/s1';
const wh = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, { open: d !== 'sun', start: '09:00', end: '18:00' }]));

function seed(aiConfig: Record<string, any> = {}, conv: Record<string, any> = {}) {
  db.data = {
    salons: { s1: { name: 'Essenza Studio', workingHours: wh, address: 'Rua A, 10' } },
    [`${S}/crmSettings`]: { config: { aiConfig: { autoReplyEnabled: true, autoReplyMode: 'send', agentName: 'Lumi', ...aiConfig } } },
    [`${S}/integrations`]: { whatsapp: { enabled: true, phoneNumberId: 'pn1', accessToken: 'enc' } },
    [`${S}/services`]: { esc: { name: 'Escova', price: 60, durationMinutes: 60 } },
    [`${S}/professionals`]: { ana: { name: 'Ana Souza', isActive: true } },
    [`${S}/appointments`]: {},
    [`${S}/crmConversations`]: {
      wa_1: { clientName: 'Contato 1234', clientPhone: '5517999991234', handlingMode: 'ai', lastInboundAt: 1000, opportunityId: 'op1', ...conv },
    },
    [`${S}/crmConversations/wa_1/messages`]: {
      m1: { direction: 'inbound', body: 'Oi, quero fazer escova amanhã às 15h, sou a Maria', createdAt: 900 },
    },
    [`${S}/crmOpportunities`]: { op1: { stage: 'awaiting_reply' } },
  };
}
const run = (waMessageId = 'wamid.in1', receivedAt = 1000) =>
  handleInboundForAutoReply({ salonId: 's1', conversationId: 'wa_1', waMessageId, receivedAt, debounceMs: 0 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T13:00:00Z')); // terça, 10:00 em São Paulo
  runLumi.mockReset();
  sendCloudText.mockClear();
  notifySalonManagers.mockClear();
});

describe('Lumi Atendente no WhatsApp', () => {
  it('agenda depois de conferir a agenda, confirma pelo WhatsApp e move o funil', async () => {
    seed();
    runLumi.mockResolvedValue({
      text: '{"reply":"","action":"book","booking":{"serviceId":"esc","date":"2026-12-16","time":"15:00","professionalId":"","clientName":"Maria"}}',
      creditsCharged: 1,
    });
    const out = await run();
    expect(out.outcome).toBe('booked');
    const appts = Object.values(db.data[`${S}/appointments`]);
    expect(appts).toHaveLength(1);
    expect(appts[0]).toMatchObject({ serviceName: 'Escova', date: '2026-12-16', time: '15:00', professionalId: 'ana', clientName: 'Maria', source: 'whatsapp_lumi', status: 'scheduled' });
    expect(sendCloudText).toHaveBeenCalledWith('pn1', 'token', '5517999991234', expect.stringContaining('Prontinho, Maria!'));
    expect(db.data[`${S}/crmOpportunities`].op1).toMatchObject({ stage: 'scheduled', estimatedValue: 60 });
    expect(db.data[`${S}/crmConversations`].wa_1.clientName).toBe('Maria');
    expect(notifySalonManagers).toHaveBeenCalledWith(expect.objectContaining({ type: 'lumi_attendant_booking' }));
    const outMsgs = Object.values(db.data[`${S}/crmConversations/wa_1/messages`]).filter((m: any) => m.direction === 'outbound');
    expect(outMsgs[0]).toMatchObject({ senderType: 'ai', senderName: 'Lumi' });
  });

  it('não responde duas vezes ao mesmo evento da Meta', async () => {
    seed();
    runLumi.mockResolvedValue({ text: '{"reply":"Olá! A escova custa R$ 60,00.","action":"reply"}', creditsCharged: 1 });
    expect((await run('wamid.dup')).outcome).toBe('replied');
    expect((await run('wamid.dup')).outcome).toBe('skipped');
    expect(sendCloudText).toHaveBeenCalledTimes(1);
  });

  it('fica quieta quando a equipe assumiu, quando está desligada ou quando chegou mensagem mais nova', async () => {
    seed({}, { handlingMode: 'human' });
    expect((await run('w1')).detail).toContain('equipe');
    seed({ autoReplyEnabled: false });
    expect((await run('w2')).detail).toBe('desligada');
    seed({}, { lastInboundAt: 5000 });
    expect((await run('w3', 1000)).detail).toContain('agrupada');
    expect(runLumi).not.toHaveBeenCalled();
    expect(sendCloudText).not.toHaveBeenCalled();
  });

  it('horário ocupado: não grava e oferece alternativas', async () => {
    seed();
    db.data[`${S}/appointments`].x = { professionalId: 'ana', date: '2026-12-16', time: '15:00', serviceDuration: 60, status: 'scheduled' };
    runLumi.mockResolvedValue({
      text: '{"reply":"","action":"book","booking":{"serviceId":"esc","date":"2026-12-16","time":"15:00","clientName":"Maria"}}',
      creditsCharged: 1,
    });
    const out = await run();
    expect(out.outcome).toBe('slot_taken');
    expect(Object.keys(db.data[`${S}/appointments`])).toEqual(['x']);
    expect(sendCloudText.mock.calls[0][3]).toContain('acabou de ser preenchido');
  });

  it('passa para a equipe e avisa com urgência', async () => {
    seed();
    runLumi.mockResolvedValue({ text: '{"reply":"Vou chamar a equipe!","action":"handoff","handoffReason":"Cliente pediu desconto"}', creditsCharged: 1 });
    const out = await run();
    expect(out.outcome).toBe('handoff');
    expect(db.data[`${S}/crmConversations`].wa_1.handlingMode).toBe('handoff');
    expect(notifySalonManagers).toHaveBeenCalledWith(expect.objectContaining({ type: 'lumi_attendant_handoff', urgent: true, body: 'Cliente pediu desconto' }));
  });

  it('sem créditos: não envia nada e avisa o salão uma vez por dia', async () => {
    seed();
    runLumi.mockRejectedValue(Object.assign(new Error('sem créditos'), { code: 'LUMI_NO_CREDITS' }));
    expect((await run('a')).outcome).toBe('no_credits');
    expect((await run('b')).outcome).toBe('no_credits');
    expect(sendCloudText).not.toHaveBeenCalled();
    expect(notifySalonManagers).toHaveBeenCalledTimes(1);
  });

  it('áudio ou imagem: avisa o cliente e passa para a equipe sem gastar crédito', async () => {
    seed();
    db.data[`${S}/crmConversations/wa_1/messages`] = { m1: { direction: 'inbound', body: '[áudio]', createdAt: 900 } };
    const out = await run();
    expect(out.outcome).toBe('handoff');
    expect(runLumi).not.toHaveBeenCalled();
  });

  describe('modo aprovar (atendimento humanizado)', () => {
    const bookingAi = '{"reply":"","action":"book","booking":{"serviceId":"esc","date":"2026-12-16","time":"15:00","clientName":"Maria"}}';

    it('não envia nem agenda: deixa o rascunho no Inbox e avisa a equipe', async () => {
      seed({ autoReplyMode: 'approve' });
      runLumi.mockResolvedValue({ text: bookingAi, creditsCharged: 1 });
      const out = await run();
      expect(out.outcome).toBe('drafted');
      expect(sendCloudText).not.toHaveBeenCalled();
      expect(Object.keys(db.data[`${S}/appointments`])).toHaveLength(0);
      const draft = db.data[`${S}/crmConversations`].wa_1.lumiDraft;
      expect(draft).toMatchObject({ kind: 'booking', booking: { serviceId: 'esc', professionalId: 'ana', time: '15:00', clientName: 'Maria' } });
      expect(notifySalonManagers).toHaveBeenCalledWith(expect.objectContaining({ type: 'lumi_attendant_draft' }));
      expect(runLumi.mock.calls[0][0].system).toContain('sem se apresentar');
    });

    it('a equipe edita, aprova, a agenda é conferida de novo e a mensagem sai com o nome dela', async () => {
      seed({ autoReplyMode: 'approve' });
      runLumi.mockResolvedValue({ text: bookingAi, creditsCharged: 1 });
      await run();
      const res = await sendLumiDraft({ salonId: 's1', conversationId: 'wa_1', text: 'Marcadinho, Maria! Amanhã 15h com a Ana 💛', book: true, actor: { uid: 'u1', name: 'Laís' } });
      expect(res.ok).toBe(true);
      const appts = Object.values(db.data[`${S}/appointments`]);
      expect(appts).toHaveLength(1);
      expect(appts[0]).toMatchObject({ createdBy: 'u1', notes: 'Sugerido pela Lumi e aprovado por Laís' });
      expect(sendCloudText).toHaveBeenCalledWith('pn1', 'token', '5517999991234', 'Marcadinho, Maria! Amanhã 15h com a Ana 💛');
      const out = Object.values(db.data[`${S}/crmConversations/wa_1/messages`]).find((m: any) => m.direction === 'outbound');
      expect(out).toMatchObject({ senderType: 'attendant', senderName: 'Laís' });
      expect(db.data[`${S}/crmConversations`].wa_1.lumiDraft).toBeNull();
      const second = await sendLumiDraft({ salonId: 's1', conversationId: 'wa_1', text: 'de novo', book: true, actor: { uid: 'u1', name: 'Laís' } });
      expect(second.ok).toBe(false);
    });

    it('se o horário foi ocupado antes da aprovação, não grava e não envia', async () => {
      seed({ autoReplyMode: 'approve' });
      runLumi.mockResolvedValue({ text: bookingAi, creditsCharged: 1 });
      await run();
      db.data[`${S}/appointments`].x = { professionalId: 'ana', date: '2026-12-16', time: '15:00', serviceDuration: 60, status: 'scheduled' };
      const res = await sendLumiDraft({ salonId: 's1', conversationId: 'wa_1', text: 'ok', book: true, actor: { uid: 'u1', name: 'Laís' } });
      expect(res).toMatchObject({ ok: false, status: 409 });
      expect(sendCloudText).not.toHaveBeenCalled();
      expect(db.data[`${S}/crmConversations`].wa_1.lumiDraft).toBeTruthy();
    });

    it('descartar limpa o rascunho', async () => {
      seed({ autoReplyMode: 'approve' });
      runLumi.mockResolvedValue({ text: '{"reply":"A escova tá R$ 60, Maria.","action":"reply"}', creditsCharged: 1 });
      await run();
      await discardLumiDraft('s1', 'wa_1');
      expect(db.data[`${S}/crmConversations`].wa_1.lumiDraft).toBeNull();
    });
  });
});
