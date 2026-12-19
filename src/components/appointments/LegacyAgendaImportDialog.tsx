import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { parseClientSpreadsheet } from '@/lib/clientSpreadsheetParser';
import {
  buildImportPlan,
  normalizeName,
  parseLegacyTable,
  resolvePlanRow,
  splitPastedTable,
  summarizePlan,
  type LegacyRawRow,
  type ImportPlanRow,
} from '@/lib/legacyAgendaImport';
import { importLegacyAgendaApi, type LegacyImportResult } from '@/services/appointmentsService';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  salonId: string;
  clients: Array<{ id: string; name: string; phone?: string }>;
  professionals: Array<{ id: string; name: string; isActive?: boolean }>;
  services: Array<{ id: string; name: string; isActive?: boolean; type?: string }>;
  onImported?: () => void;
}

const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const br = (ymd: string) => (ymd ? ymd.split('-').reverse().join('/') : '');

export function LegacyAgendaImportDialog({ open, onOpenChange, salonId, clients, professionals, services, onImported }: Props) {
  const [rawRows, setRawRows] = useState<LegacyRawRow[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [pasted, setPasted] = useState('');
  const [fromDate, setFromDate] = useState(todayYmd());
  const [overrides, setOverrides] = useState<Record<string, Partial<Pick<ImportPlanRow, 'professionalId' | 'serviceId' | 'clientId'>>>>({});
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<LegacyImportResult | null>(null);
  const [sync, setSync] = useState(false);
  // "MADU" no sistema anterior = "Maria Eduarda" no LumièreOS: liga uma vez e vale para todas as linhas (fica salvo neste navegador)
  const mapKey = `legacyNameMap:${salonId}`;
  const [nameMap, setNameMap] = useState<{ pro: Record<string, string>; svc: Record<string, string> }>({ pro: {}, svc: {} });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(mapKey);
      setNameMap(raw ? JSON.parse(raw) : { pro: {}, svc: {} });
    } catch {
      setNameMap({ pro: {}, svc: {} });
    }
  }, [mapKey]);
  const setNameLink = (kind: 'pro' | 'svc', name: string, id: string) => {
    setNameMap((prev) => {
      const next = { ...prev, [kind]: { ...prev[kind], [normalizeName(name)]: id } };
      try {
        localStorage.setItem(mapKey, JSON.stringify(next));
      } catch {
        /* sem armazenamento: vale só nesta tela */
      }
      return next;
    });
  };

  const refs = useMemo(
    () => ({
      clients: clients.map((c) => ({ id: c.id, name: c.name })),
      professionals: professionals.filter((p) => p.isActive !== false).map((p) => ({ id: p.id, name: p.name })),
      services: services.filter((s) => s.isActive !== false && s.type !== 'product').map((s) => ({ id: s.id, name: s.name })),
    }),
    [clients, professionals, services]
  );

  const plan = useMemo(() => {
    const base = buildImportPlan({ rows: rawRows, ...refs, fromDate });
    const validPro = new Set(refs.professionals.map((p) => p.id));
    const validSvc = new Set(refs.services.map((x) => x.id));
    return base.map((r) => {
      if (r.state === 'skipped') return r;
      const patch: Partial<Pick<ImportPlanRow, 'professionalId' | 'serviceId' | 'clientId'>> = { ...overrides[r.key] };
      const pro = nameMap.pro[normalizeName(r.professional)];
      const svc = nameMap.svc[normalizeName(r.service)];
      if (!r.professionalId && !patch.professionalId && pro && validPro.has(pro)) patch.professionalId = pro;
      if (!r.serviceId && !patch.serviceId && svc && validSvc.has(svc)) patch.serviceId = svc;
      return Object.keys(patch).length ? resolvePlanRow(r, patch) : r;
    });
  }, [rawRows, refs, fromDate, overrides, nameMap]);
  const summary = summarizePlan(plan);
  const reviewRows = plan.filter((r) => r.state === 'review');
  const countBy = (values: string[]) => {
    const m = new Map<string, number>();
    values.forEach((v) => m.set(v, (m.get(v) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const unmatchedPros = countBy(reviewRows.filter((r) => !r.professionalId).map((r) => r.professional));
  const unmatchedSvcs = countBy(reviewRows.filter((r) => !r.serviceId).map((r) => r.service));
  const rowOnlyReview = reviewRows.filter((r) => r.professionalId && r.serviceId);

  const addRows = (rows: LegacyRawRow[], source: string) => {
    setRawRows((prev) => [...prev, ...rows]);
    setSources((prev) => [...prev, source]);
    setResult(null);
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setReading(true);
    let added = 0;
    for (const file of Array.from(files)) {
      try {
        const parsed = await parseClientSpreadsheet(file);
        const table = parseLegacyTable(parsed.headers, parsed.rows, file.name);
        if (table.error) toast.error(table.error);
        else {
          addRows(table.rows, file.name);
          added += table.rows.length;
        }
      } catch (err: unknown) {
        toast.error(`${file.name}: ${err instanceof Error ? err.message : 'não consegui ler o arquivo.'}`);
      }
    }
    setReading(false);
    if (added) toast.success(`${added} linhas lidas de ${files.length} arquivo(s).`);
  };

  const handlePaste = () => {
    const { headers, rows } = splitPastedTable(pasted);
    const table = parseLegacyTable(headers, rows, 'texto colado');
    if (table.error || !table.rows.length) {
      toast.error(table.error || 'Não encontrei agendamentos no texto. Copie a tabela com o cabeçalho.');
      return;
    }
    addRows(table.rows, 'texto colado');
    setPasted('');
    toast.success(`${table.rows.length} linhas lidas.`);
  };

  const setOverride = (key: string, patch: Partial<Pick<ImportPlanRow, 'professionalId' | 'serviceId' | 'clientId'>>) =>
    setOverrides((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));

  const handleImport = async () => {
    const ready = plan.filter((r) => r.state === 'ready');
    if (!ready.length && !sync) return;
    setSaving(true);
    try {
      const res = await importLegacyAgendaApi({
        salonId,
        rows: ready.map((r) => ({
          key: r.key,
          date: r.date,
          time: r.time,
          professionalId: r.professionalId,
          serviceId: r.serviceId,
          clientId: r.clientId || undefined,
          clientName: r.client,
          price: r.price,
          status: r.targetStatus,
          legacyStatus: r.status.slice(0, 40),
        })),
        syncFrom: sync ? fromDate : undefined,
      });
      setResult(res);
      toast.success(`${res.created} agendamentos importados${res.removed ? `, ${res.removed} removidos` : ''}.`);
      onImported?.();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Falha na importação.');
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setRawRows([]);
    setSources([]);
    setOverrides({});
    setResult(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto bg-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[#171717]">
            <FileSpreadsheet className="w-5 h-5 text-[#8A6D36]" /> Importar agenda de outro sistema
          </DialogTitle>
          <DialogDescription>
            No sistema anterior, abra a agenda em lista, escolha 500 por página e baixe o Excel de cada dia com horários. Envie todos os
            arquivos juntos: o sistema junta, tira duplicados e liga às clientes, profissionais e serviços já cadastrados.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#E5E2DC] bg-[#FAF9F7] p-5 cursor-pointer text-center">
            <Upload className="w-5 h-5 text-[#8A6D36]" />
            <span className="text-xs font-semibold text-[#171717]">{reading ? 'Lendo…' : 'Escolher arquivos Excel ou CSV'}</span>
            <span className="text-[11px] text-[#6B6B6B]">Pode selecionar vários de uma vez</span>
            <input type="file" multiple accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { void handleFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <div className="space-y-1.5">
            <Textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              rows={4}
              placeholder="Ou cole aqui a tabela copiada do sistema anterior (com o cabeçalho Data/Hora, Profissional, Cliente, Serviço…)"
              className="text-xs"
            />
            <Button type="button" size="sm" variant="outline" disabled={!pasted.trim()} onClick={handlePaste} className="w-full text-xs">
              Ler texto colado
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <Label className="text-xs">Importar a partir de</Label>
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 text-xs mt-1 w-40" />
          </div>
          <p className="text-[11px] text-[#6B6B6B] flex-1 min-w-[200px]">
            Use o dia da virada. Agendamentos antes dessa data, cancelados, faltas e bloqueios ficam de fora.
          </p>
          <label className="flex items-start gap-2 text-[11px] text-[#171717] cursor-pointer max-w-xs">
            <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} className="mt-0.5 accent-[#9F844A]" />
            <span>
              <strong>Sincronizar</strong>: apagar do LumièreOS o que veio do sistema anterior numa importação anterior (a partir desta data) e
              não está mais nesta lista. Use na importação final, com a agenda completa.
            </span>
          </label>
          {sources.length > 0 && (
            <button type="button" className="text-[11px] underline text-[#6B6B6B]" onClick={reset}>
              Limpar {sources.length} arquivo(s)
            </button>
          )}
        </div>

        {plan.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { label: 'Prontos', value: summary.ready, tone: '#20A070' },
              { label: 'Para revisar', value: summary.review, tone: '#B7791F' },
              { label: 'Ficam de fora', value: summary.skipped, tone: '#6B6B6B' },
              { label: 'Clientes novas', value: summary.newClients, tone: '#8A6D36' },
            ].map((k) => (
              <div key={k.label} className="rounded-lg border border-[#E5E2DC] bg-[#FAF9F7] p-2.5">
                <p className="text-lg font-bold" style={{ color: k.tone }}>{k.value}</p>
                <p className="text-[11px] text-[#6B6B6B]">{k.label}</p>
              </div>
            ))}
          </div>
        )}

        {summary.newClients > 0 && (
          <p className="text-[11px] text-[#6B6B6B]">
            “Clientes novas” não foram encontradas pelo nome no cadastro: entram só com o nome, sem telefone, e por isso não
            recebem confirmação pelo WhatsApp até alguém completar o cadastro.
          </p>
        )}

        {(unmatchedPros.length > 0 || unmatchedSvcs.length > 0) && (
          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
            <p className="text-xs font-semibold text-[#171717] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" /> Ligue os nomes do sistema anterior aos cadastros (vale para todas as linhas)
            </p>
            {[
              ...unmatchedPros.map(([name, n]) => ({ kind: 'pro' as const, name, n, label: 'Profissional', options: refs.professionals })),
              ...unmatchedSvcs.map(([name, n]) => ({ kind: 'svc' as const, name, n, label: 'Serviço', options: refs.services })),
            ].map((item) => (
              <div key={item.kind + item.name} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                <p className="text-xs text-[#171717]">
                  {item.label} no sistema anterior: <strong>{item.name}</strong> <span className="text-[#6B6B6B]">({item.n} agendamento{item.n > 1 ? 's' : ''})</span>
                </p>
                <select
                  className="h-8 rounded-md border border-[#E5E2DC] bg-white px-2 text-xs"
                  value=""
                  onChange={(e) => e.target.value && setNameLink(item.kind, item.name, e.target.value)}
                >
                  <option value="">É quem no LumièreOS?</option>
                  {item.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}

        {rowOnlyReview.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#171717] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" /> Resolva antes de importar
            </p>
            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {rowOnlyReview.map((r) => (
                <div key={r.key} className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 space-y-1.5">
                  <p className="text-xs text-[#171717]">
                    <strong>{br(r.date)} {r.time}</strong> · {r.client} · {r.service} · {r.professional}
                  </p>
                  <p className="text-[11px] text-amber-800">{r.reasons.join(' · ')}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {!r.professionalId && (
                      <select
                        className="h-8 rounded-md border border-[#E5E2DC] bg-white px-2 text-xs"
                        value=""
                        onChange={(e) => setOverride(r.key, { professionalId: e.target.value })}
                      >
                        <option value="">Profissional no LumièreOS…</option>
                        {refs.professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    )}
                    {r.reasons.some((x) => x.includes('mais de uma cliente')) && (
                      <select
                        className="h-8 rounded-md border border-[#E5E2DC] bg-white px-2 text-xs"
                        value=""
                        onChange={(e) => setOverride(r.key, { clientId: e.target.value })}
                      >
                        <option value="">Qual {r.client}?</option>
                        {clients
                          .filter((c) => normalizeName(c.name) === normalizeName(r.client))
                          .map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
                      </select>
                    )}
                    {!r.serviceId && (
                      <select
                        className="h-8 rounded-md border border-[#E5E2DC] bg-white px-2 text-xs"
                        value=""
                        onChange={(e) => setOverride(r.key, { serviceId: e.target.value })}
                      >
                        <option value="">Serviço no LumièreOS…</option>
                        {refs.services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-[#6B6B6B]">
              Dica: se o mesmo serviço aparece em várias linhas, vale cadastrá-lo em Serviços com o mesmo nome do sistema anterior e reabrir esta tela.
            </p>
          </div>
        )}

        {result && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
            <p className="font-semibold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Importação concluída</p>
            <p>{result.created} agendamentos novos · {result.alreadyImported} já estavam importados (não duplicaram){result.removed ? ` · ${result.removed} removidos (cancelados ou remarcados no sistema anterior)` : ''}</p>
            {result.withoutPhone > 0 && <p>{result.withoutPhone} sem telefone da cliente: complete o cadastro para receberem confirmação.</p>}
            {result.rejected.length > 0 && <p>{result.rejected.length} recusados pelo servidor (profissional ou serviço apagado).</p>}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-[11px] text-[#6B6B6B]">
            {summary.ready > 0 ? `${summary.ready} agendamentos em ${summary.days} dia(s), até ${br(summary.lastDate)}.` : 'Nada para importar ainda.'}
          </p>
          <Button
            type="button"
            disabled={saving || (summary.ready === 0 && !sync) || (sync && plan.length === 0)}
            onClick={handleImport}
            style={{ backgroundColor: '#171717', color: '#FFFFFF' }}
            className="gap-1.5 text-xs"
          >
            {saving ? 'Importando…' : `Importar ${summary.ready} agendamentos`} <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
