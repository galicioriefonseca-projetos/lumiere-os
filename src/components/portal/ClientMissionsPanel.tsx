import React, { useState } from 'react';
import { toast } from 'sonner';
import { Building2, CheckCircle2, ChevronDown, ChevronUp, Circle, ShieldCheck, Target, Trophy, Users } from 'lucide-react';
import type { ClientMission } from '@/types';

interface Props {
  missions: ClientMission[];
  agencyName: string;
  /** Token do link de acesso (quando o cliente entrou sem senha). */
  guestToken?: string;
  /** Token de login (quando o cliente está logado). */
  getIdToken?: () => Promise<string | null>;
  readOnly?: boolean;
  onChanged: (m: ClientMission) => void;
}

const SEVERITY_LABEL: Record<string, string> = {
  critical: 'Prioridade máxima',
  high: 'Importante',
  medium: 'Recomendado',
  low: 'Oportunidade',
};

/** Cliente: plano de ação com as missões dele e o que a agência está fazendo. */
export function ClientMissionsPanel({ missions, agencyName, guestToken, getIdToken, readOnly, onChanged }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const mine = missions.filter((m) => m.owner !== 'agency');
  const agency = missions.filter((m) => m.owner === 'agency');
  const doneMine = mine.filter((m) => m.status === 'done').length;
  const doneAgency = agency.filter((m) => m.status === 'done').length;
  const pctMine = mine.length ? Math.round((doneMine / mine.length) * 100) : 0;

  const toggle = async (m: ClientMission) => {
    const next = m.status === 'done' ? 'pending' : 'done';
    setBusy(m.id);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const idToken = getIdToken ? await getIdToken() : null;
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
      const res = await fetch(`/api/client-portal/client-missions/${m.id}/status`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ status: next, ...(guestToken ? { token: guestToken } : {}), ...(next === 'done' && note.trim() ? { clientNote: note.trim() } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Não foi possível atualizar.');
      onChanged({ ...m, ...data.data });
      setNote('');
      if (next === 'done') {
        const remaining = mine.filter((x) => x.status !== 'done' && x.id !== m.id).length;
        toast.success(remaining === 0 ? 'Todas as suas missões estão concluídas. Excelente parceria!' : `Missão concluída! Faltam ${remaining}.`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao atualizar missão.');
    } finally {
      setBusy(null);
    }
  };

  if (missions.length === 0) {
    return (
      <div className="rounded-2xl border border-[#17473A] bg-[#0A261E] p-8 text-center text-sm text-[#8FAEA2]">
        Ainda não há missões no seu plano de ação. Elas aparecem aqui assim que a {agencyName} montar o plano com você.
      </div>
    );
  }

  const card = (m: ClientMission, canToggle: boolean) => {
    const done = m.status === 'done';
    const expanded = open === m.id;
    return (
      <div key={m.id} className={`rounded-2xl border p-4 ${done ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-[#17473A] bg-[#0A261E]'}`}>
        <div className="flex items-start gap-3">
          {canToggle ? (
            <button
              type="button"
              disabled={busy === m.id || readOnly}
              onClick={() => void toggle(m)}
              className="mt-0.5 shrink-0 disabled:opacity-50"
              aria-label={done ? 'Desmarcar missão' : 'Marcar missão como feita'}
            >
              {done ? <CheckCircle2 className="w-6 h-6 text-emerald-400" /> : <Circle className="w-6 h-6 text-[#DFC498]" />}
            </button>
          ) : done ? (
            <CheckCircle2 className="w-6 h-6 text-emerald-400 mt-0.5 shrink-0" />
          ) : (
            <Circle className="w-6 h-6 text-[#8FAEA2] mt-0.5 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <button type="button" onClick={() => setOpen(expanded ? null : m.id)} className="w-full text-left flex items-start justify-between gap-2">
              <span className={`text-sm font-semibold ${done ? 'text-emerald-200' : 'text-white'}`}>{m.title}</span>
              {(m.why || m.steps?.length) && (expanded ? <ChevronUp className="w-4 h-4 text-[#8FAEA2] shrink-0" /> : <ChevronDown className="w-4 h-4 text-[#8FAEA2] shrink-0" />)}
            </button>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-[#8FAEA2]">
              {m.severity && <span>{SEVERITY_LABEL[m.severity]}</span>}
              {m.owner === 'both' && (
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <Users className="w-3 h-3" /> com a {agencyName}
                </span>
              )}
              {m.dueDate && !done && <span>até {m.dueDate.split('-').reverse().join('/')}</span>}
              {m.agencyVerified && (
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <ShieldCheck className="w-3 h-3" /> confirmada pela agência
                </span>
              )}
            </div>
            {expanded && (
              <div className="mt-3 space-y-2">
                {m.why && <p className="text-xs text-[#8FAEA2] leading-relaxed">{m.why}</p>}
                {!!m.steps?.length && (
                  <ol className="list-decimal pl-4 space-y-1 text-xs text-white/90">
                    {m.steps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                )}
                {canToggle && !done && !readOnly && (
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Quer contar como foi? (opcional)"
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none focus:border-[#DFC498]"
                  />
                )}
                {m.agencyNote && <p className="text-[11px] text-[#DFC498]">Nota da agência: {m.agencyNote}</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#DFC498]/30 bg-gradient-to-r from-[#DFC498]/10 to-transparent p-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#DFC498]/15 flex items-center justify-center text-[#DFC498]">
            {pctMine === 100 ? <Trophy className="w-6 h-6" /> : <Target className="w-6 h-6" />}
          </div>
          <div className="flex-1">
            <h3 className="text-base font-bold text-white">Seu plano de ação</h3>
            <p className="text-xs text-[#8FAEA2]">
              Crescer no Google é trabalho de equipe: a {agencyName} cuida da parte dela e algumas ações só você pode fazer.
            </p>
          </div>
        </div>
        <div className="mt-4">
          <div className="flex justify-between text-xs mb-1">
            <span className="text-white font-medium">Suas missões</span>
            <span className="text-[#DFC498] font-bold">
              {doneMine} de {mine.length} ({pctMine}%)
            </span>
          </div>
          <div className="h-2 rounded-full bg-black/40 overflow-hidden">
            <div className="h-full bg-[#DFC498] transition-all" style={{ width: `${pctMine}%` }} />
          </div>
        </div>
      </div>

      {mine.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#DFC498]">Suas missões</h4>
          {mine
            .slice()
            .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done'))
            .map((m) => card(m, true))}
        </section>
      )}

      {agency.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5" /> O que a {agencyName} está fazendo ({doneAgency} de {agency.length})
          </h4>
          {agency.map((m) => card(m, false))}
        </section>
      )}
    </div>
  );
}
