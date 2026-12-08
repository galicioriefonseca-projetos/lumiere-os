import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { FileText, Loader2, Save } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface NfseSettings {
  enabled: boolean;
  autoIssueOnPayment: boolean;
  serviceDescription: string;
  municipalServiceCode: string;
  municipalServiceName: string;
  issRate: number;
  observations: string;
}

interface PaymentRow {
  id: string;
  dueDate: string;
  value: number;
  description: string;
  nfse: { invoiceId?: string; status?: string; statusDescription?: string; number?: string; pdfUrl?: string } | null;
}

const DEFAULTS: NfseSettings = {
  enabled: false,
  autoIssueOnPayment: true,
  serviceDescription: 'Licença de uso do software de gestão LumièreOS (assinatura mensal)',
  municipalServiceCode: '',
  municipalServiceName: '',
  issRate: 0,
  observations: '',
};

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error || 'Falha na comunicação com o servidor.');
  return data;
}

const STATUS_LABEL: Record<string, string> = {
  SCHEDULED: 'Agendada',
  SYNCHRONIZED: 'Enviada à prefeitura',
  AUTHORIZATION_PENDING: 'Aguardando autorização',
  AUTHORIZED: 'Emitida',
  CANCELED: 'Cancelada',
  PROCESSING_CANCELLATION: 'Cancelando',
  CANCELLATION_DENIED: 'Cancelamento negado',
  ERROR: 'Erro',
};

/** Painel Master: configuração e emissão das NFS-e das mensalidades (via Asaas). */
export default function MasterNfseCard({ salons }: { salons: Array<{ id: string; name?: string }> }) {
  const [settings, setSettings] = useState<NfseSettings>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [salonId, setSalonId] = useState('');
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [issuing, setIssuing] = useState<string | null>(null);

  const sortedSalons = useMemo(
    () => [...salons].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'pt-BR')),
    [salons]
  );

  useEffect(() => {
    api<{ settings: NfseSettings | null }>('/api/billing/nfse/settings')
      .then((d) => d.settings && setSettings({ ...DEFAULTS, ...d.settings }))
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Erro ao carregar NFS-e.'))
      .finally(() => setLoading(false));
  }, []);

  const loadRows = async (id: string) => {
    setSalonId(id);
    setRows([]);
    if (!id) return;
    setRowsLoading(true);
    try {
      const d = await api<{ payments: PaymentRow[] }>(`/api/billing/nfse/payments?salonId=${encodeURIComponent(id)}`);
      setRows(d.payments);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao carregar mensalidades.');
    } finally {
      setRowsLoading(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const d = await api<{ settings: NfseSettings }>('/api/billing/nfse/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings }),
      });
      setSettings(d.settings);
      toast.success('Configuração de notas fiscais salva.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  const issue = async (paymentId: string) => {
    setIssuing(paymentId);
    try {
      const r = await api<{ invoiceId: string; status: string; skipped?: string }>('/api/billing/nfse/issue', {
        method: 'POST',
        body: JSON.stringify({ salonId, paymentId }),
      });
      toast.success(r.skipped === 'already-issued' ? 'Esta mensalidade já tem nota.' : 'Nota agendada no Asaas. O PDF aparece quando a prefeitura autorizar.');
      await loadRows(salonId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao emitir.');
    } finally {
      setIssuing(null);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center p-6">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  return (
    <div className="rounded-xl border p-5 space-y-5">
      <div className="flex items-center gap-2">
        <FileText className="h-5 w-5" />
        <h3 className="font-semibold">Notas fiscais das mensalidades (NFS-e)</h3>
      </div>
      <p className="text-xs text-muted-foreground">
        Antes de ativar: no painel do Asaas, em Notas Fiscais, conecte a conta da GF ao Portal Nacional da NFS-e (MEI) e
        ative os eventos de nota fiscal no webhook. O código do serviço e a alíquota devem ser confirmados com o contador.
      </p>

      <div className="flex flex-wrap gap-6 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} />
          Emissão de notas ativa
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.autoIssueOnPayment}
            onChange={(e) => setSettings({ ...settings, autoIssueOnPayment: e.target.checked })}
          />
          Emitir automaticamente quando a mensalidade for paga
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <Label>Descrição do serviço na nota</Label>
          <Input value={settings.serviceDescription} onChange={(e) => setSettings({ ...settings, serviceDescription: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label>Código do serviço (Portal Nacional)</Label>
          <Input value={settings.municipalServiceCode} onChange={(e) => setSettings({ ...settings, municipalServiceCode: e.target.value })} placeholder="Informado pelo contador" />
        </div>
        <div className="space-y-1.5">
          <Label>Nome do serviço</Label>
          <Input value={settings.municipalServiceName} onChange={(e) => setSettings({ ...settings, municipalServiceName: e.target.value })} placeholder="Ex.: Licenciamento de programas de computação" />
        </div>
        <div className="space-y-1.5">
          <Label>Alíquota de ISS na nota (%)</Label>
          <Input
            inputMode="decimal"
            value={String(settings.issRate)}
            onChange={(e) => setSettings({ ...settings, issRate: Number(e.target.value.replace(',', '.')) || 0 })}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label>Observações (opcional)</Label>
          <Textarea value={settings.observations} onChange={(e) => setSettings({ ...settings, observations: e.target.value })} />
        </div>
      </div>
      <div className="flex justify-end">
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar
        </Button>
      </div>

      <div className="space-y-2 border-t pt-4">
        <Label>Emitir nota de mensalidade já paga</Label>
        <Select value={salonId} onValueChange={(v) => void loadRows(String(v || ''))}>
          <SelectTrigger className="w-full sm:w-96">
            <SelectValue placeholder="Escolha o salão" />
          </SelectTrigger>
          <SelectContent>
            {sortedSalons.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name || s.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {rowsLoading && <Loader2 className="h-4 w-4 animate-spin" />}
        {salonId && !rowsLoading && rows.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhuma mensalidade paga com valor.</p>
        )}
        <div className="divide-y rounded-lg border">
          {rows.map((r) => {
            const st = r.nfse?.status || '';
            const hasActive = Boolean(r.nfse?.invoiceId) && !['ERROR', 'CANCELED'].includes(st);
            return (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate">{r.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.dueDate} · {r.value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    {st ? ` · ${STATUS_LABEL[st] || st}${r.nfse?.number ? ` nº ${r.nfse.number}` : ''}` : ' · Sem nota'}
                  </p>
                  {st === 'ERROR' && r.nfse?.statusDescription && (
                    <p className="text-xs text-destructive">{r.nfse.statusDescription}</p>
                  )}
                </div>
                <div className="flex gap-2">
                  {r.nfse?.pdfUrl && (
                    <a href={r.nfse.pdfUrl} target="_blank" rel="noreferrer" className="text-xs underline">
                      PDF
                    </a>
                  )}
                  {!hasActive && (
                    <Button size="sm" variant="outline" disabled={issuing !== null || !settings.enabled} onClick={() => void issue(r.id)}>
                      {issuing === r.id ? 'Emitindo...' : st === 'ERROR' ? 'Tentar de novo' : 'Emitir nota'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
