import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CalendarClock, ListChecks, Loader2, RefreshCw, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { parseClientSpreadsheet } from '@/lib/clientSpreadsheetParser';
import { normalizeName, parseLegacyServices, splitPastedTable, type LegacyServiceRow } from '@/lib/legacyAgendaImport';
import { getMigrationCatalogApi, importLegacyServicesApi, undoLegacyServicesApi, type MigrationCatalog } from '@/services/appointmentsService';
import { LegacyAgendaImportDialog } from '@/components/appointments/LegacyAgendaImportDialog';

interface Props {
  salons: Array<{ id: string; name?: string }>;
}

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Painel Master: a GF faz a migração do sistema anterior pelo salão do cliente,
 * sem precisar da senha dele no LumièreOS.
 */
export default function MasterLegacyMigrationTab({ salons }: Props) {
  const [salonId, setSalonId] = useState('');
  const [catalog, setCatalog] = useState<MigrationCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [svcText, setSvcText] = useState('');
  const [svcRows, setSvcRows] = useState<LegacyServiceRow[]>([]);
  const [svcDuplicates, setSvcDuplicates] = useState<string[]>([]);
  const [savingSvc, setSavingSvc] = useState(false);
  const [agendaOpen, setAgendaOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);

  const undoServices = async () => {
    if (!salonId) return;
    setUndoing(true);
    try {
      const res = await undoLegacyServicesApi(salonId);
      toast.success(`${res.removed} serviços importados removidos${res.keptInUse ? ` (${res.keptInUse} mantidos porque já têm agendamento)` : ''}.`);
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Falha ao desfazer.');
    } finally {
      setUndoing(false);
    }
  };

  const load = async (id = salonId) => {
    if (!id) return;
    setLoading(true);
    try {
      setCatalog(await getMigrationCatalogApi(id));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Erro ao carregar o salão.');
      setCatalog(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setCatalog(null);
    setSvcRows([]);
    if (salonId) void load(salonId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salonId]);

  const existingNames = useMemo(() => new Set((catalog?.services || []).map((s) => normalizeName(s.name))), [catalog]);
  const newServices = svcRows.filter((s) => !existingNames.has(normalizeName(s.name)));

  const readServices = (headers: string[], rows: string[][]) => {
    const parsed = parseLegacyServices(headers, rows);
    if (parsed.error) {
      toast.error(parsed.error);
      return;
    }
    setSvcRows(parsed.services);
    setSvcDuplicates(parsed.duplicates);
    toast.success(`${parsed.services.length} serviços lidos.`);
  };

  const handleSvcFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = await parseClientSpreadsheet(file);
      readServices(parsed.headers, parsed.rows);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Não consegui ler o arquivo.');
    }
  };

  const createServices = async () => {
    if (!salonId || !newServices.length) return;
    setSavingSvc(true);
    try {
      const res = await importLegacyServicesApi({ salonId, services: newServices });
      toast.success(`${res.created} serviços cadastrados.`);
      setSvcRows([]);
      setSvcText('');
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Falha ao cadastrar.');
    } finally {
      setSavingSvc(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-card border border-border rounded-xl p-5 space-y-3">
        <div>
          <h3 className="text-base font-semibold text-foreground">Migração de sistema</h3>
          <p className="text-xs text-muted-foreground">
            Cadastre os serviços com os mesmos nomes do sistema anterior e importe a agenda futura no salão do cliente. Nada é apagado no sistema anterior.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={salonId}
            onChange={(e) => setSalonId(e.target.value)}
            className="h-9 min-w-[260px] rounded-lg border border-border bg-background px-2.5 text-sm"
          >
            <option value="">Escolha o salão…</option>
            {salons.map((s) => (
              <option key={s.id} value={s.id}>{s.name || s.id}</option>
            ))}
          </select>
          {salonId && (
            <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="gap-1.5">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Atualizar
            </Button>
          )}
        </div>
        {catalog && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              ['Clientes', catalog.clients.length],
              ['Profissionais ativos', catalog.professionals.filter((p) => p.isActive).length],
              ['Serviços', catalog.services.filter((s) => s.type !== 'product').length],
              ['Agendamentos já importados', catalog.importedAppointments],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border border-border bg-background p-2.5">
                <p className="text-lg font-bold text-foreground">{value}</p>
                <p className="text-[11px] text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {catalog && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-card border border-border rounded-xl p-5 space-y-3">
            <p className="text-sm font-semibold text-foreground flex items-center gap-2">
              <ListChecks className="w-4 h-4" /> 1. Serviços
            </p>
            <p className="text-xs text-muted-foreground">
              No sistema anterior: Agenda → Serviços → 500 por página. Copie a tabela (com o cabeçalho) e cole abaixo, ou envie a planilha.
              Só entram os nomes que ainda não existem; nenhum serviço existente é alterado.
              <strong> Antes, confira se o salão já tem o mesmo serviço com outro nome</strong> (ex.: "Manicure + pedicure" ×
              "MANICURE E PEDICURE"). Nesse caso, não cadastre: ligue o nome na importação da agenda.
            </p>
            <Button type="button" size="sm" variant="outline" disabled={undoing} onClick={undoServices} className="text-xs">
              {undoing ? 'Desfazendo…' : 'Desfazer serviços importados (sem agendamento)'}
            </Button>
            <Textarea value={svcText} onChange={(e) => setSvcText(e.target.value)} rows={4} className="text-xs" placeholder="Serviço	Categoria	Descrição	Duração (min)	Valor (R$)" />
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" disabled={!svcText.trim()} onClick={() => { const t = splitPastedTable(svcText); readServices(t.headers, t.rows); }}>
                Ler texto colado
              </Button>
              <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-border text-xs cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> Planilha
                <input type="file" accept=".xlsx,.xls,.csv,.txt,.tsv" className="hidden" onChange={(e) => { void handleSvcFile(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            </div>
            {svcRows.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs text-foreground">
                  {svcRows.length} serviços na lista · <strong>{newServices.length} novos</strong> · {svcRows.length - newServices.length} já existem
                  {svcDuplicates.length ? ` · ${svcDuplicates.length} nome(s) repetido(s) no sistema anterior, entram uma vez: ${svcDuplicates.join(', ')}` : ''}
                </p>
                <div className="max-h-48 overflow-y-auto rounded-lg border border-border divide-y divide-border">
                  {newServices.map((s) => (
                    <div key={s.name} className="flex justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                      <span className="text-foreground">{s.name} <span className="text-muted-foreground">· {s.category} · {s.durationMinutes} min</span></span>
                      <span className="text-muted-foreground whitespace-nowrap">
                        {s.priceType === 'variable' ? 'sob consulta' : `${s.priceType === 'from' ? 'a partir de ' : ''}${brl(s.price)}`}
                      </span>
                    </div>
                  ))}
                </div>
                <Button type="button" size="sm" disabled={savingSvc || !newServices.length} onClick={createServices}>
                  {savingSvc ? 'Cadastrando…' : `Cadastrar ${newServices.length} serviços`}
                </Button>
              </div>
            )}
          </div>

          <div className="bg-card border border-border rounded-xl p-5 space-y-3">
            <p className="text-sm font-semibold text-foreground flex items-center gap-2">
              <CalendarClock className="w-4 h-4" /> 2. Agenda futura
            </p>
            <p className="text-xs text-muted-foreground">
              Envie os Excel diários do sistema anterior (ou o arquivo montado pela GF). Importar de novo não duplica. Na importação final, marque
              "Sincronizar" para tirar o que foi cancelado ou remarcado no sistema anterior depois do teste.
            </p>
            <Button type="button" size="sm" onClick={() => setAgendaOpen(true)}>Abrir importação da agenda</Button>
          </div>
        </div>
      )}

      {catalog && (
        <LegacyAgendaImportDialog
          open={agendaOpen}
          onOpenChange={setAgendaOpen}
          salonId={salonId}
          clients={catalog.clients}
          professionals={catalog.professionals}
          services={catalog.services}
          onImported={() => void load()}
        />
      )}
    </div>
  );
}
