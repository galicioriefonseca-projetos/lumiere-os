import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Gift, Loader2 } from 'lucide-react';
import { getLumiTeam, grantLumiBonus, type LumiTeamMember } from '@/services/lumiCreditsService';

const card = 'rounded-3xl border border-zinc-800 bg-zinc-950 p-6';

/** Bonificação de créditos da Lumi para a equipe (sai da carteira do salão). */
export function LumiTeamBonusCard({ onChanged }: { onChanged?: () => void }) {
  const [loading, setLoading] = useState(true);
  const [team, setTeam] = useState<LumiTeamMember[]>([]);
  const [salonBalance, setSalonBalance] = useState(0);
  const [target, setTarget] = useState<LumiTeamMember | null>(null);
  const [amount, setAmount] = useState('10');
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const d = await getLumiTeam();
      setTeam(d.professionals);
      setSalonBalance(d.salonBalance);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível carregar a equipe.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const send = async () => {
    if (!target) return;
    const credits = Math.trunc(Number(amount || 0));
    if (credits <= 0) return toast.error('Informe quantos créditos.');
    if (reason.trim().length < 3) return toast.error('Diga o motivo (ex.: 1º lugar no ranking de novembro).');
    setSending(true);
    try {
      await grantLumiBonus(target.professionalId, credits, reason.trim());
      toast.success(`${credits} créditos enviados para ${target.name}.`);
      setTarget(null);
      setReason('');
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível bonificar.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={card}>
      <div className="flex items-center gap-2">
        <Gift className="h-5 w-5 text-[#D4AF37]" />
        <h3 className="font-semibold">Bonificar a equipe com créditos</h3>
      </div>
      <p className="mt-1 text-xs text-zinc-500">
        Premie quem se destacou no ranking. Os créditos saem da carteira do salão e o profissional usa nas ferramentas
        da Lumi dele (legendas para Instagram, mensagens de retorno). Se ele for desligado, o que não foi usado volta
        para o salão.
      </p>

      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-[#D4AF37]" />
        </div>
      ) : team.length === 0 ? (
        <p className="py-6 text-center text-sm text-zinc-500">Nenhum profissional ativo.</p>
      ) : (
        <div className="mt-4 divide-y divide-zinc-900">
          {team.map((m) => (
            <div key={m.professionalId} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm">{m.name}</p>
                <p className="text-xs text-zinc-600">
                  {m.hasAccount ? `${m.bonusBalance} crédito(s) bonificado(s) disponíveis` : 'Sem acesso ao sistema'}
                </p>
              </div>
              <button
                disabled={!m.hasAccount}
                onClick={() => setTarget(m)}
                className="shrink-0 rounded-xl border border-zinc-700 px-3 py-1.5 text-xs hover:bg-zinc-900 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Bonificar
              </button>
            </div>
          ))}
        </div>
      )}

      {target && (
        <div className="mt-4 space-y-3 rounded-2xl border border-[#D4AF37]/40 bg-black/30 p-4">
          <p className="text-sm">
            Bonificar <strong>{target.name}</strong> · saldo do salão: {salonBalance} créditos
          </p>
          <div className="grid gap-2 sm:grid-cols-[6rem_1fr]">
            <input
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
              className="rounded-xl border border-zinc-800 bg-black/30 px-3 py-2 text-sm outline-none focus:border-[#D4AF37]"
              aria-label="Créditos"
            />
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Motivo (ex.: 1º lugar em metas de novembro)"
              className="rounded-xl border border-zinc-800 bg-black/30 px-3 py-2 text-sm outline-none focus:border-[#D4AF37]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setTarget(null)} className="rounded-xl px-3 py-2 text-xs text-zinc-400 hover:bg-zinc-900">
              Cancelar
            </button>
            <button
              onClick={() => void send()}
              disabled={sending}
              className="rounded-xl bg-[#D4AF37] px-4 py-2 text-xs font-bold text-black disabled:opacity-50"
            >
              {sending ? 'Enviando...' : 'Enviar créditos'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
