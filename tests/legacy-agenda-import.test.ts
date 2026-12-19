import { describe, expect, it } from 'vitest';
import { legacyRowKey, buildImportPlan, parseLegacyDateTime, parseLegacyTable, parseBrMoney, resolvePlanRow, splitPastedTable, summarizePlan } from '../src/lib/legacyAgendaImport';

// Formato real da lista do sistema anterior (Essenza, 15/12/2026)
const headers = ['Data/Hora', 'Profissional', 'Cliente', 'Serviço', 'Valor', 'Status', 'Ação'];
const rows = [
  ['15/12/2026 08:00', 'JONAS', 'LUCIANA CUNHA', 'PROGRESSIVA DE COROA SEM FORMOL', '250,00', 'Pago', ''],
  ['15/12/2026 08:45', 'MADU', 'BÁRBARA HERREIRO', 'MATIZAÇÃO 1 TUBO', '224,00', 'Cancelado', ''],
  ['16/12/202609:00', 'DUH MAFRA', 'SIMONE CARARETO', 'ASSINATURA ESCOVA COM MEGA HAIR', '440,00', 'Agendado', ''],
  ['16/12/2026 10:00', 'MADU', 'Rosa Folconi', 'ESCOVA M', '80,00', 'Confirmado', ''],
  ['16/12/2026 10:30', 'NATIELE', 'CLIENTE NOVA', 'BROW LAMINATION', '180,00', 'Agendado', ''],
  ['16/12/2026 10:00', 'MADU', 'ROSA FOLCONI', 'ESCOVA M', '80,00', 'Confirmado', ''], // repetida em outro arquivo
];
const refs = {
  clients: [
    { id: 'c1', name: 'Simone Carareto' },
    { id: 'c2', name: 'Rosa Folconi' },
    { id: 'c3', name: 'Luciana Cunha' },
  ],
  professionals: [
    { id: 'p1', name: 'Duh' },
    { id: 'p2', name: 'Madu Silva' },
    { id: 'p3', name: 'Natiele Valadão' },
    { id: 'p4', name: 'Jonas' },
  ],
  services: [
    { id: 's1', name: 'Assinatura Escova com Mega Hair' },
    { id: 's2', name: 'Escova M' },
  ],
};

describe('migração da agenda do sistema anterior', () => {
  it('lê data e hora nos formatos do sistema anterior (inclusive colados no Excel) e valores em reais', () => {
    expect(parseLegacyDateTime('15/12/202608:00')).toEqual({ date: '2026-12-15', time: '08:00' });
    expect(parseLegacyDateTime('5/1/2027', '9:30')).toEqual({ date: '2027-01-05', time: '09:30' });
    expect(parseLegacyDateTime('2027-03-26T14:00:00')).toEqual({ date: '2027-03-26', time: '14:00' });
    expect(parseBrMoney('1.250,50')).toBe(1250.5);
    expect(parseBrMoney('R$ 80,00')).toBe(80);
  });

  it('junta arquivos, tira repetidas, deixa de fora cancelados e dias passados, e liga aos cadastros', () => {
    const t = parseLegacyTable(headers, rows, '15-12.xlsx');
    expect(t.rows).toHaveLength(6);
    const plan = buildImportPlan({ rows: t.rows, ...refs, fromDate: '2026-12-16' });
    expect(plan).toHaveLength(5); // a linha repetida sumiu (nome em caixa diferente)
    const byClient = Object.fromEntries(plan.map((r) => [r.client.toUpperCase(), r]));
    expect(byClient['LUCIANA CUNHA'].state).toBe('skipped');
    expect(byClient['BÁRBARA HERREIRO'].reasons[0]).toContain('Cancelado');
    expect(byClient['SIMONE CARARETO']).toMatchObject({ state: 'ready', professionalId: 'p1', serviceId: 's1', clientId: 'c1', targetStatus: 'scheduled' });
    expect(byClient['ROSA FOLCONI']).toMatchObject({ state: 'ready', professionalId: 'p2', clientId: 'c2', targetStatus: 'confirmed' });
    expect(byClient['CLIENTE NOVA']).toMatchObject({ state: 'review', professionalId: 'p3', newClient: true });
    const s = summarizePlan(plan);
    expect(s).toMatchObject({ ready: 2, review: 1, skipped: 2, newClients: 0, days: 1 });
  });

  it('a recepção resolve o serviço que faltava e a linha fica pronta; a chave é estável', () => {
    const t = parseLegacyTable(headers, rows, 'x');
    const plan = buildImportPlan({ rows: t.rows, ...refs, fromDate: '2026-12-16' });
    const pending = plan.find((r) => r.state === 'review')!;
    const fixed = resolvePlanRow(pending, { serviceId: 's2' });
    expect(fixed.state).toBe('ready');
    expect(fixed.newClient).toBe(true);
    expect(legacyRowKey({ date: '2026-12-16', time: '10:00', professional: 'MADU', client: 'ROSA FOLCONI', service: 'ESCOVA M' })).toBe(
      legacyRowKey({ date: '2026-12-16', time: '10:00', professional: 'madu', client: 'Rosa  Folconi', service: 'Escova M' })
    );
  });

  it('aceita a tabela copiada do navegador (tabulação)', () => {
    const text = 'Data/Hora\tProfissional\tCliente\tServiço\tValor\tStatus\tAção\n16/12/2026 10:00\tMADU\tROSA FOLCONI\tESCOVA M\t80,00\tAgendado\t';
    const { headers: h, rows: r } = splitPastedTable(text);
    const t = parseLegacyTable(h, r, 'colado');
    expect(t.rows[0]).toMatchObject({ date: '2026-12-16', time: '10:00', client: 'ROSA FOLCONI', price: 80 });
  });

  it('avisa quando o arquivo não é a agenda do sistema anterior', () => {
    expect(parseLegacyTable(['Nome', 'Telefone'], [['a', 'b']], 'clientes.xlsx').error).toContain('clientes.xlsx');
  });
});

import { parseLegacyServices, parseLegacyServicePrice } from '../src/lib/legacyAgendaImport';
describe('catálogo de serviços do sistema anterior', () => {
  it('entende preço fixo, "a partir de" e "sob consulta", tira o selo de agendamento online e repetidos', () => {
    expect(parseLegacyServicePrice('A partir de 250,00')).toEqual({ price: 250, priceType: 'from' });
    expect(parseLegacyServicePrice('Sob consulta')).toEqual({ price: 0, priceType: 'variable' });
    expect(parseLegacyServicePrice('1.320,00')).toEqual({ price: 1320, priceType: 'fixed' });
    const r = parseLegacyServices(
      ['Serviço', 'Categoria', 'Descrição', 'Duração (min)', 'Valor (R$)'],
      [
        ['ESCOVA M Agendamento Online', 'Cabelo', '', '60', 'A partir de 80,00'],
        ['COLORAÇÃO ATÉ MEIO TUBO', 'Cabelo', '', '90', '180,00'],
        ['COLORAÇÃO ATÉ MEIO TUBO', 'Cabelo', '', '90', '180,00'],
        ['Taxa de Deslocamento', '', '', '30', '0,00'],
      ]
    );
    expect(r.services.map((s) => s.name)).toEqual(['ESCOVA M', 'COLORAÇÃO ATÉ MEIO TUBO', 'Taxa de Deslocamento']);
    expect(r.services[0]).toMatchObject({ durationMinutes: 60, price: 80, priceType: 'from' });
    expect(r.services[2].category).toBe('Outros');
    expect(r.duplicates).toEqual(['COLORAÇÃO ATÉ MEIO TUBO']);
  });
});
