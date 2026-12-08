import React, { useEffect, useState } from 'react';
import { Loader2, Sparkles, ArrowDownLeft, ArrowUpRight, RefreshCw } from 'lucide-react';
import {
  describeLedgerEntry,
  getLumiWallet,
  type LumiCreditPack,
  type LumiLedgerEntry,
  type LumiWallet,
} from '@/services/lumiCreditsService';

const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateTime = (ts: number) =>
  ts ? new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

/** Carteira de créditos da Lumi IA do salão (saldo, pacotes e extrato). */
export function LumiCreditsPanel() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wallet, setWallet] = useState<LumiWallet | null>(null);
  const [ledger, setLedger] = useState<LumiLedgerEntry[]>([]);
  const [packs, setPacks] = useState<LumiCreditPack[]>([]);
  const [enabled, setEnabled] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getLumiWallet();
      setWallet(data.wallet);
      setLedger(data.ledger);
      setPacks(data.packs);
      setEnabled(data.enabled);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar a carteira.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-950 p-10">
        <Loader2 className="h-6 w-6 animate-spin text-[#D4AF37]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-3xl border border-zinc-800 bg-zinc-950 p-6 text-sm text-zinc-400">
        {error}{' '}
        <button onClick={() => void load()} className="underline text-[#D4AF37]">
          Tentar de novo
        </button>
      </div>
    );
  }

  const balance = wallet?.balance ?? 0;

  return (
    <section className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div className="rounded-3xl border border-zinc-800 bg-zinc-950 p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-mono uppercase tracking-wider text-[#D4AF37]">Carteira da Lumi IA</p>
              <p className="mt-2 text-4xl font-semibold tabular-nums">{balance.toLocaleString('pt-BR')}</p>
              <p className="text-sm text-zinc-500">créditos disponíveis</p>
            </div>
            <button
              onClick={() => void load()}
              className="rounded-xl border border-zinc-800 p-2 text-zinc-400 hover:bg-zinc-900"
              aria-label="Atualizar saldo"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
          {!enabled && (
            <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              A Lumi IA está temporariamente indisponível. Seus créditos ficam guardados.
            </p>
          )}
          {balance === 0 && enabled && (
            <p className="mt-4 rounded-xl border border-zinc-800 bg-black/30 p-3 text-xs text-zinc-400">
              Sem créditos, a Lumi mostra as análises básicas gratuitas. Com créditos, ela gera análises,
              textos e sugestões com IA.
            </p>
          )}
          <div className="mt-5 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-zinc-800 p-3">
              <p className="text-zinc-500">Total usado</p>
              <p className="mt-1 text-base font-semibold tabular-nums">{wallet?.totalConsumed ?? 0}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 p-3">
              <p className="text-zinc-500">Total recebido</p>
              <p className="mt-1 text-base font-semibold tabular-nums">
                {(wallet?.totalPurchased ?? 0) + (wallet?.totalGranted ?? 0)}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-3xl border border-zinc-800 bg-zinc-950 p-6">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#D4AF37]" />
            <h3 className="font-semibold">Pacotes de créditos</h3>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Cada uso da IA desconta créditos conforme o tamanho da tarefa. As análises básicas continuam
            gratuitas.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {packs.map((p) => (
              <div key={p.id} className="rounded-2xl border border-zinc-800 bg-black/30 p-4">
                <p className="text-2xl font-semibold tabular-nums">{p.credits.toLocaleString('pt-BR')}</p>
                <p className="text-xs text-zinc-500">créditos</p>
                <p className="mt-3 text-sm font-semibold text-[#D4AF37]">{money(p.priceBrl)}</p>
                <button
                  disabled
                  className="mt-3 w-full cursor-not-allowed rounded-xl border border-zinc-800 px-3 py-2 text-xs text-zinc-500"
                  title="A compra online será liberada em breve"
                >
                  Em breve
                </button>
              </div>
            ))}
            {packs.length === 0 && <p className="text-sm text-zinc-500">Nenhum pacote disponível no momento.</p>}
          </div>
          <p className="mt-3 text-[11px] text-zinc-600">
            Compra por Pix ou cartão em breve. Enquanto isso, fale com o suporte para recarregar.
          </p>
        </div>
      </div>

      <div className="rounded-3xl border border-zinc-800 bg-zinc-950 p-6">
        <h3 className="font-semibold">Extrato</h3>
        <div className="mt-4 divide-y divide-zinc-900">
          {ledger.length === 0 && <p className="py-6 text-center text-sm text-zinc-500">Nenhuma movimentação ainda.</p>}
          {ledger.map((e) => {
            const incoming = e.credits > 0;
            return (
              <div key={e.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      incoming ? 'bg-emerald-500/10 text-emerald-400' : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {incoming ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm">{describeLedgerEntry(e)}</p>
                    <p className="text-xs text-zinc-600">{dateTime(e.createdAt)}</p>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-sm font-semibold tabular-nums ${incoming ? 'text-emerald-400' : 'text-zinc-300'}`}>
                    {incoming ? '+' : ''}
                    {e.credits}
                  </p>
                  <p className="text-[11px] text-zinc-600 tabular-nums">saldo {e.balanceAfter}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
