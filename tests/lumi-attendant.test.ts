import { describe, expect, it } from 'vitest';
import {
  buildAttendantPrompt,
  buildAvailabilityText,
  checkBooking,
  parseAttendantDecision,
  saoPauloClock,
  shouldAutoReplyNow,
  startsToWindows,
} from '../src/lib/lumiAttendant';

const wh: any = {
  mon: { open: true, start: '09:00', end: '18:00', breakStart: '12:00', breakEnd: '13:00' },
  tue: { open: true, start: '09:00', end: '18:00' },
  wed: { open: true, start: '09:00', end: '18:00' },
  thu: { open: true, start: '09:00', end: '18:00' },
  fri: { open: true, start: '09:00', end: '18:00' },
  sat: { open: true, start: '08:00', end: '12:00' },
  sun: { open: false, start: '00:00', end: '00:00' },
};
const pros = [{ id: 'ana', name: 'Ana' }, { id: 'bia', name: 'Bia' }];
const services = [{ id: 'esc', name: 'Escova', price: 60, durationMinutes: 60 }, { id: 'mec', name: 'Mechas', price: 350, durationMinutes: 180 }];
// terça 15/12/2026, 10:00 em São Paulo
const clock = { today: '2026-12-15', nowMinutes: 10 * 60 };
const appt = (professionalId: string, date: string, time: string, dur: number, status = 'scheduled') => ({ professionalId, date, time, serviceDuration: dur, status } as any);

describe('Lumi Atendente: agenda', () => {
  it('relógio de São Paulo independe do fuso do servidor', () => {
    expect(saoPauloClock(new Date('2026-12-15T02:30:00Z'))).toEqual({ today: '2026-12-14', nowMinutes: 23 * 60 + 30 });
  });

  it('junta horários livres em janelas', () => {
    expect(startsToWindows(['09:00', '09:30', '10:00', '14:00'])).toEqual([{ start: '09:00', end: '10:30' }, { start: '14:00', end: '14:30' }]);
  });

  it('mostra só o que está livre: respeita ocupados, antecedência de hoje e dias fechados', () => {
    const text = buildAvailabilityText({ professionals: pros, workingHours: wh, appointments: [appt('ana', '2026-12-15', '13:00', 120)], clock, days: 6 });
    const lines = text.split('\n');
    // hoje (ter) agora 10:00 + 60 min de antecedência: começa 11:00; Ana ocupada 13:00-15:00
    expect(lines[0]).toBe('ter 15/12 (2026-12-15): Ana [ana]: 11:00-13:00, 15:00-18:00 | Bia [bia]: 11:00-18:00');
    expect(lines[5]).toBe('dom 20/12 (2026-12-20): fechado');
  });

  it('confere o horário pedido antes de agendar e sugere alternativas', () => {
    const appointments = [appt('ana', '2026-12-16', '14:00', 60), appt('bia', '2026-12-16', '14:00', 60)];
    const base = { services, professionals: pros, workingHours: wh, appointments, clock };
    expect(checkBooking({ ...base, serviceId: 'esc', date: '2026-12-16', time: '15:00' })).toMatchObject({ ok: true, professional: { id: 'ana' } });
    const taken = checkBooking({ ...base, serviceId: 'esc', date: '2026-12-16', time: '14:00' });
    expect(taken).toMatchObject({ ok: false, reason: 'slot_taken' });
    if (taken.ok === false) expect(taken.alternatives).toEqual(['12:30', '13:00', '15:00']);
    // mechas (3h) não cabe às 16:00 (fecha 18:00)
    expect(checkBooking({ ...base, serviceId: 'mec', date: '2026-12-16', time: '16:00' }).ok).toBe(false);
    // horário de hoje sem a antecedência mínima
    expect(checkBooking({ ...base, serviceId: 'esc', date: '2026-12-15', time: '10:30' }).ok).toBe(false);
    // serviço inventado e data fora da janela de 7 dias
    expect(checkBooking({ ...base, serviceId: 'xyz', date: '2026-12-16', time: '15:00' })).toMatchObject({ ok: false, reason: 'unknown_service' });
    expect(checkBooking({ ...base, serviceId: 'esc', date: '2026-12-30', time: '15:00' })).toMatchObject({ ok: false, reason: 'outside_range' });
    // profissional pedido ocupado → não troca sozinho de profissional
    expect(checkBooking({ ...base, serviceId: 'esc', date: '2026-12-16', time: '14:00', professionalId: 'ana' }).ok).toBe(false);
  });

  it('respeita quando responder', () => {
    expect(shouldAutoReplyNow('always', wh, clock)).toBe(true);
    expect(shouldAutoReplyNow('outside_hours', wh, clock)).toBe(false);
    expect(shouldAutoReplyNow('outside_hours', wh, { today: '2026-12-15', nowMinutes: 20 * 60 })).toBe(true);
    expect(shouldAutoReplyNow('inside_hours', wh, { today: '2026-12-20', nowMinutes: 10 * 60 })).toBe(false);
  });
});

describe('Lumi Atendente: decisão da IA', () => {
  it('lê o JSON mesmo com texto em volta e recusa formato errado', () => {
    const d = parseAttendantDecision('Claro! {"reply":"Oi!","action":"book","booking":{"serviceId":"esc","date":"2026-12-16","time":"15:00","clientName":"Maria"}}');
    expect(d).toMatchObject({ action: 'book', booking: { serviceId: 'esc', professionalId: '' } });
    expect(parseAttendantDecision('sem json')).toBeNull();
    expect(parseAttendantDecision('{"reply":"x","action":"apagar_tudo"}')).toBeNull();
  });

  it('o prompt leva só os dados reais e as regras de passar para a equipe', () => {
    const { system, user } = buildAttendantPrompt({
      agentName: 'Lumi', tone: 'acolhedor', salonName: 'Essenza', handoffOnPriceObjection: true, handoffOnHumanRequest: false,
      workingHoursText: 'seg: 09:00-18:00', services, professionals: pros, availabilityText: 'ter 15/12: livre',
      upcomingAppointments: [], transcript: [{ from: 'client', text: 'Quanto custa a escova?' }], isFirstReply: true, sendsDirectly: true, clock,
    });
    expect(system).toContain('desconto');
    expect(system).not.toContain('falar com uma pessoa');
    expect(system).toContain('assistente virtual do Essenza');
    expect(system).toContain('nunca minta');
    expect(system).toContain('Exemplo robótico (NÃO)');
    expect(user).toContain('Escova [id esc]: R$ 60,00, 60 min');
    expect(user).toContain('Cliente: Quanto custa a escova?');
  });

  it('no modo aprovar a mensagem sai com a cara da recepção', () => {
    const { system } = buildAttendantPrompt({
      agentName: 'Lumi', tone: 'acolhedor', salonName: 'Essenza', handoffOnPriceObjection: true, handoffOnHumanRequest: true,
      workingHoursText: '', services, professionals: pros, availabilityText: '', upcomingAppointments: [],
      transcript: [{ from: 'client', text: 'oi' }], isFirstReply: true, sendsDirectly: false, clock,
    });
    expect(system).toContain('sem se apresentar');
    expect(system).not.toContain('Aqui é a Lumi');
  });
});
