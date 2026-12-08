import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Circle, Download, Loader2, Plus, ShieldCheck, Trash2, Target, User, Building2, Users } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ClientMission, ClientReport } from '@/types';

type Owner = ClientMission['owner'];

const OWNER_META: Record<Owner, { label: string; icon: React.ReactNode; cls: string }> = {
  client: { label: 'Cliente', icon: <User className="w-3 h-3" />, cls: 'bg-amber-500/10 text-amber-300 border-amber-500/30' },
  agency: { label: 'Agência', icon: <Building2 className="w-3 h-3" />, cls: 'bg-sky-500/10 text-sky-300 border-sky-500/30' },
  both: { label: 'Juntos', icon: <Users className="w-3 h-3" />, cls: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' },
};

const SEVERITY_FROM_LOCALSCORE: Record<string, ClientMission['severity']> = {
  critical: 'critical',
  important: 'high',
  opportunity: 'low',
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

interface Props {
  clientId: string;
  clientName: string;
  /** Relatórios do cliente (para importar o plano de ação do LocalScore). */
  reports: ClientReport[];
}

/** Agência: monta e acompanha o plano de missões do cliente. */
export function ClientMissionsManager({ clientId, clientName, reports }: Props) {
  const [missions, setMissions] = useState<ClientMission[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [owner, setOwner] = useState<Owner>('client');
  const [dueDate, setDueDate] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importOwners, setImportOwners] = useState<Record<number, Owner | 'skip'>>({});

  const localScoreReports = useMemo(
    () =>
      reports
        .filter((r) => r.clientId === clientId && r.localScoreMetrics?.recommendations?.length)
        .sort((a, b) => Number((b as { createdAt?: number }).createdAt || 0) - Number((a as { createdAt?: number }).createdAt || 0)),
    [reports, clientId]
  );
  const latestLocalScore = localScoreReports[0];

  const load = async () => {
    setLoading(true);
    try {
      const d = await api<{ data: ClientMission[] }>(`/api/client-portal/missions?clientId=${encodeURIComponent(clientId)}`);
      setMissions(d.data);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao carregar missões.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const create = async (items: Array<Partial<ClientMission>>) => {
    setSaving(true);
    try {
      await api('/api/client-portal/missions', { method: 'POST', body: JSON.stringify({ clientId, items }) });
      await load();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar missão.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const addOne = async () => {
    if (title.trim().length < 3) return toast.error('Dê um título para a missão.');
    if (await create([{ title: title.trim(), why: why.trim(), owner, dueDate: dueDate || null }])) {
      setTitle('');
      setWhy('');
      setDueDate('');
      toast.success('Missão criada.');
    }
  };

  const importPlan = async () => {
    const recs = latestLocalScore?.localScoreMetrics?.recommendations || [];
    const items = recs
      .map((r, i) => ({ r, o: importOwners[i] ?? 'client' }))
      .filter(({ o }) => o !== 'skip')
      .map(({ r, o }) => ({
        title: r.title,
        why: r.why,
        steps: r.steps,
        owner: o as Owner,
        severity: SEVERITY_FROM_LOCALSCORE[r.severity] || 'medium',
        sourceReportId: latestLocalScore?.id,
      }));
    if (items.length === 0) return toast.error('Escolha ao menos uma recomendação.');
    if (await create(items)) {
      setImportOpen(false);
      toast.success(`${items.length} missões criadas a partir do plano de ação.`);
    }
  };

  const patch = async (id: string, body: Record<string, unknown>) => {
    try {
      await api(`/api/client-portal/missions/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao atualizar.');
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`/api/client-portal/missions/${id}`, { method: 'DELETE' });
      setMissions((prev) => prev.filter((m) => m.id !== id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao excluir.');
    }
  };

  const clientSide = missions.filter((m) => m.owner !== 'agency');
  const agencySide = missions.filter((m) => m.owner === 'agency');
  const pct = (list: ClientMission[]) => (list.length ? Math.round((list.filter((m) => m.status === 'done').length / list.length) * 100) : 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0A261E] border border-[#17473A] p-5 rounded-2xl">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Target className="w-5 h-5 text-[#DFC498]" /> Missões de {clientName}
          </h3>
          <p className="text-xs text-[#8FAEA2] mt-1">
            Plano de ação compartilhado: o cliente vê e marca as missões dele no portal; você acompanha e confirma.
          </p>
        </div>
        <div className="flex gap-4 text-xs">
          <div>
            <p className="text-[#8FAEA2]">Cliente</p>
            <p className="text-lg font-bold text-amber-300">{pct(clientSide)}%</p>
          </div>
          <div>
            <p className="text-[#8FAEA2]">Agência</p>
            <p className="text-lg font-bold text-sky-300">{pct(agencySide)}%</p>
          </div>
        </div>
      </div>

      {latestLocalScore && (
        <div className="bg-[#0A261E] border border-[#17473A] p-4 rounded-2xl space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[#8FAEA2]">
              Plano de ação do LocalScore de <strong className="text-white">{latestLocalScore.period}</strong>:{' '}
              {latestLocalScore.localScoreMetrics?.recommendations.length} recomendações.
            </p>
            <Button size="sm" variant="outline" className="border-[#DFC498]/40 text-[#DFC498] h-8 text-xs" onClick={() => setImportOpen((v) => !v)}>
              <Download className="w-3.5 h-3.5" /> Transformar em missões
            </Button>
          </div>
          {importOpen && (
            <div className="space-y-2">
              <p className="text-[11px] text-[#8FAEA2]">Defina quem cumpre cada uma (ou ignore):</p>
              {latestLocalScore.localScoreMetrics?.recommendations.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/30 border border-white/5 p-2.5">
                  <span className="text-xs text-white min-w-0 flex-1">{r.title}</span>
                  <div className="flex gap-1">
                    {(['client', 'agency', 'both', 'skip'] as const).map((o) => {
                      const active = (importOwners[i] ?? 'client') === o;
                      return (
                        <button
                          key={o}
                          type="button"
                          onClick={() => setImportOwners((prev) => ({ ...prev, [i]: o }))}
                          className={`px-2 py-1 rounded-lg text-[10px] border ${
                            active ? 'border-[#DFC498] text-[#DFC498] bg-[#DFC498]/10' : 'border-white/10 text-[#8FAEA2]'
                          }`}
                        >
                          {o === 'skip' ? 'Ignorar' : OWNER_META[o].label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <div className="flex justify-end">
                <Button size="sm" disabled={saving} onClick={() => void importPlan()} className="bg-[#DFC498] text-[#04140F] hover:bg-[#C5A880] h-8 text-xs font-bold">
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Criar missões'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="bg-[#0A261E] border border-[#17473A] p-4 rounded-2xl space-y-2">
        <p className="text-xs font-semibold text-[#DFC498]">Nova missão</p>
        <div className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Pedir avaliação no Google para 5 clientes por semana" className="bg-black/30 border-white/10 text-white h-9 text-xs" />
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="bg-black/30 border-white/10 text-white h-9 text-xs" />
          <div className="flex gap-1">
            {(['client', 'agency', 'both'] as const).map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => setOwner(o)}
                className={`px-2.5 rounded-lg text-[11px] border h-9 ${owner === o ? 'border-[#DFC498] text-[#DFC498] bg-[#DFC498]/10' : 'border-white/10 text-[#8FAEA2]'}`}
              >
                {OWNER_META[o].label}
              </button>
            ))}
          </div>
        </div>
        <Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Por que isso importa (aparece para o cliente)" className="bg-black/30 border-white/10 text-white h-9 text-xs" />
        <div className="flex justify-end">
          <Button size="sm" disabled={saving} onClick={() => void addOne()} className="bg-[#DFC498] text-[#04140F] hover:bg-[#C5A880] h-8 text-xs font-bold">
            <Plus className="w-3.5 h-3.5" /> Adicionar
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center p-6">
          <Loader2 className="w-5 h-5 animate-spin text-[#DFC498]" />
        </div>
      ) : missions.length === 0 ? (
        <p className="text-center text-xs text-[#8FAEA2] p-6">Nenhuma missão ainda.</p>
      ) : (
        <div className="space-y-2">
          {missions.map((m) => {
            const meta = OWNER_META[m.owner];
            const done = m.status === 'done';
            return (
              <div key={m.id} className={`rounded-2xl border p-3.5 ${done ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-[#17473A] bg-[#0A261E]'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {m.owner === 'agency' ? (
                      <button type="button" onClick={() => void patch(m.id, { status: done ? 'pending' : 'done' })} className="mt-0.5" aria-label="Concluir missão da agência">
                        {done ? <CheckCircle2 className="w-5 h-5 text-emerald-400" /> : <Circle className="w-5 h-5 text-[#8FAEA2]" />}
                      </button>
                    ) : done ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 mt-0.5 shrink-0" />
                    ) : (
                      <Circle className="w-5 h-5 text-[#8FAEA2] mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className={`text-sm font-semibold ${done ? 'text-emerald-200 line-through decoration-emerald-500/40' : 'text-white'}`}>{m.title}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border ${meta.cls}`}>
                          {meta.icon} {meta.label}
                        </span>
                        {m.dueDate && <span className="text-[10px] text-[#8FAEA2]">até {m.dueDate.split('-').reverse().join('/')}</span>}
                        {done && m.doneBy === 'client' && (
                          <span className="text-[10px] text-amber-200">
                            feita pelo cliente{m.doneAt ? ` em ${new Date(m.doneAt).toLocaleDateString('pt-BR')}` : ''}
                          </span>
                        )}
                        {m.agencyVerified && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
                            <ShieldCheck className="w-3 h-3" /> confirmada
                          </span>
                        )}
                      </div>
                      {m.clientNote && <p className="text-[11px] text-[#8FAEA2] mt-1">Cliente: “{m.clientNote}”</p>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {done && m.owner !== 'agency' && !m.agencyVerified && (
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-emerald-300" onClick={() => void patch(m.id, { agencyVerified: true })}>
                        Confirmar
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-[#8FAEA2] hover:text-red-400" onClick={() => void remove(m.id)} aria-label="Excluir missão">
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
