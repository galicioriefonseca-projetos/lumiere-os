import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Loader2,
  Sparkles,
  ArrowDownLeft,
  ArrowUpRight,
  RefreshCw,
  Calculator,
  BarChart3,
  MessageCircle,
  ShieldCheck,
} from 'lucide-react';
import {
  LUMI_DOCUMENT_REQUIRED,
  LumiApiError,
  describeLedgerEntry,
  getLumiWallet,
  purchaseLumiCredits,
  setLumiMonthlyLimit,
  setWhatsappMonthlyLimit,
  type LumiWalletResponse,
} from '@/services/lumiCreditsService';
import { formatDocument } from '@/lib/formatters';

const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateTime = (ts: number) =>
  ts ? new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
};

const card = 'rounded-3xl border border-zinc-800 bg-zinc-950 p-6';

/** Carteira da Lumi IA do salão: saldo, preços por ação, simulador, consumo do mês, limite e custo do WhatsApp. */
export function LumiCreditsPanel() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<LumiWalletResponse | null>(null);
  const [sim, setSim] = useState<Record<string, string>>({});
  const [simWhatsApp, setSimWhatsApp] = useState('');
  const [limitInput, setLimitInput] = useState('');
  const [savingLimit, setSavingLimit] = useState(false);
  const [waLimitInput, setWaLimitInput] = useState('');
  const [savingWaLimit, setSavingWaLimit] = useState(false);
  const [buyingPack, setBuyingPack] = useState<string | null>(null);
  // Pacote aguardando o CPF/CNPJ (o cadastro de cobrança do salão não tem um válido).
  const [documentPackId, setDocumentPackId] = useState<string | null>(null);
  const [documentInput, setDocumentInput] = useState('');
  const [documentError, setDocumentError] = useState<string | null>(null);

  const buyPack = async (packId: string, cpfCnpj?: string) => {
    // Abre a aba antes do await para o navegador não bloquear como pop-up.
    const tab = window.open('', '_blank');
    setBuyingPack(packId);
    try {
      const { invoiceUrl, reused } = await purchaseLumiCredits(packId, cpfCnpj);
      if (tab) tab.location.href = invoiceUrl;
      else window.location.href = invoiceUrl;
      setDocumentPackId(null);
      setDocumentInput('');
      setDocumentError(null);
      toast.success(
        reused
          ? 'Abrimos a fatura que você já tinha gerado para este pacote.'
          : 'Fatura gerada. Pague por Pix, boleto ou cartão; os créditos entram assim que o pagamento for confirmado.'
      );
      await load();
    } catch (err) {
      tab?.close();
      if (err instanceof LumiApiError && err.code === LUMI_DOCUMENT_REQUIRED) {
        // Mostra o campo de CPF/CNPJ no próprio pacote, sem mandar para outra tela.
        setDocumentPackId(packId);
        setDocumentError(cpfCnpj ? err.message : null);
        return;
      }
      toast.error(err instanceof Error ? err.message : 'Não foi possível gerar a fatura.');
    } finally {
      setBuyingPack(null);
    }
  };

  const submitDocument = (packId: string) => {
    const digits = documentInput.replace(/\D/g, '');
    if (digits.length !== 11 && digits.length !== 14) {
      setDocumentError('Digite um CPF (11 números) ou CNPJ (14 números).');
      return;
    }
    setDocumentError(null);
    void buyPack(packId, digits);
  };

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const d = await getLumiWallet();
      setData(d);
      if (!silent) {
        setLimitInput(d.wallet.monthlyLimitCredits ? String(d.wallet.monthlyLimitCredits) : '');
        setWaLimitInput(d.wallet.whatsappMonthlyLimitBrl ? String(d.wallet.whatsappMonthlyLimitBrl).replace('.', ',') : '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar a carteira.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Uso em tempo real: atualiza sozinho a cada 30 s enquanto a tela está aberta.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const saveWaLimit = async () => {
    const value = Math.max(0, Number(waLimitInput.replace(',', '.') || 0));
    setSavingWaLimit(true);
    try {
      await setWhatsappMonthlyLimit(value);
      toast.success(value ? `Limite do WhatsApp definido em ${money(value)} por mês.` : 'Limite do WhatsApp removido.');
      await load(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar o limite.');
    } finally {
      setSavingWaLimit(false);
    }
  };

  const simulation = useMemo(() => {
    if (!data) return { credits: 0, brl: 0, whatsappBrl: 0 };
    const credits = data.actions.reduce((sum, a) => sum + a.credits * Math.max(0, Math.trunc(Number(sim[a.feature] || 0))), 0);
    const wa = Math.max(0, Math.trunc(Number(simWhatsApp || 0)));
    return {
      credits,
      brl: credits * data.creditValueBrl,
      whatsappBrl: wa * data.whatsapp.current.perTemplateBrl,
    };
  }, [data, sim, simWhatsApp]);

  const saveLimit = async () => {
    const value = Math.max(0, Math.trunc(Number(limitInput || 0)));
    setSavingLimit(true);
    try {
      await setLumiMonthlyLimit(value);
      toast.success(value ? `Limite mensal definido em ${value} créditos.` : 'Limite mensal removido.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar o limite.');
    } finally {
      setSavingLimit(false);
    }
  };

  if (loading && !data) {
    return (
      <div className={`flex items-center justify-center ${card} p-10`}>
        <Loader2 className="h-6 w-6 animate-spin text-[#D4AF37]" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className={`${card} text-sm text-zinc-400`}>
        {error}{' '}
        <button onClick={() => void load()} className="underline text-[#D4AF37]">
          Tentar de novo
        </button>
      </div>
    );
  }

  const { wallet, usage, whatsapp } = data;
  const limit = wallet.monthlyLimitCredits;
  const used = usage.current.totalCredits;
  const limitPct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const projectedBrl = usage.projectedCredits * data.creditValueBrl;
  const featureRows = data.actions.map((a) => ({
    ...a,
    count: usage.current.lumi[a.feature]?.count || 0,
    spent: usage.current.lumi[a.feature]?.credits || 0,
    prevSpent: usage.previous.lumi[a.feature]?.credits || 0,
  }));
  const maxSpent = Math.max(1, ...featureRows.map((r) => r.spent));

  return (
    <section className="space-y-6">
      {/* Saldo + limite */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className={card}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-mono uppercase tracking-wider text-[#D4AF37]">Carteira da Lumi IA</p>
              <p className="mt-2 text-4xl font-semibold tabular-nums">{wallet.balance.toLocaleString('pt-BR')}</p>
              <p className="text-sm text-zinc-500">créditos disponíveis</p>
            </div>
            <button
              onClick={() => void load()}
              className="rounded-xl border border-zinc-800 p-2 text-zinc-400 hover:bg-zinc-900"
              aria-label="Atualizar"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <p className="mt-3 text-xs text-zinc-500">
            1 crédito ≈ {money(data.creditValueBrl)} no pacote mais vantajoso.
          </p>
          {!data.enabled && (
            <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              A Lumi IA está temporariamente indisponível. Seus créditos ficam guardados.
            </p>
          )}
        </div>

        <div className={card}>
          <p className="text-xs font-mono uppercase tracking-wider text-[#D4AF37]">{monthLabel(usage.current.month)}</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{used}</p>
          <p className="text-sm text-zinc-500">créditos usados até o dia {usage.day}</p>
          <p className="mt-3 text-xs text-zinc-400">
            Projeção para o mês: <strong className="text-white">{usage.projectedCredits} créditos</strong> (≈{' '}
            {money(projectedBrl)}). Mês anterior: {usage.previous.totalCredits}.
          </p>
        </div>

        <div className={card}>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#D4AF37]" />
            <h3 className="font-semibold">Limite mensal</h3>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            Ao atingir o limite, a Lumi volta para as análises básicas gratuitas até o mês virar. Você recebe um aviso a
            80% e a 100%. Deixe vazio para não limitar.
          </p>
          {limit > 0 && (
            <div className="mt-3">
              <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
                <div
                  className={`h-full ${limitPct >= 100 ? 'bg-red-500' : limitPct >= 80 ? 'bg-amber-400' : 'bg-emerald-500'}`}
                  style={{ width: `${limitPct}%` }}
                />
              </div>
              <p className={`mt-1 text-xs ${limitPct >= 80 ? 'text-amber-300' : 'text-zinc-500'}`}>
                {used} de {limit} créditos ({limitPct}%){limitPct >= 80 && limitPct < 100 ? ' · perto do limite' : ''}
                {limitPct >= 100 ? ' · limite atingido' : ''}
              </p>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <input
              inputMode="numeric"
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value.replace(/\D/g, ''))}
              placeholder="Sem limite"
              className="w-full rounded-xl border border-zinc-800 bg-black/30 px-3 py-2 text-sm outline-none focus:border-[#D4AF37]"
            />
            <button
              onClick={() => void saveLimit()}
              disabled={savingLimit}
              className="shrink-0 rounded-xl bg-[#D4AF37] px-4 py-2 text-xs font-bold text-black disabled:opacity-50"
            >
              {savingLimit ? '...' : 'Salvar'}
            </button>
          </div>
        </div>
      </div>

      {/* Consumo por função */}
      <div className={card}>
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-[#D4AF37]" />
          <h3 className="font-semibold">Onde os créditos foram usados este mês</h3>
        </div>
        <div className="mt-4 space-y-3">
          {featureRows.map((r) => (
            <div key={r.feature}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate">{r.label}</span>
                <span className="shrink-0 tabular-nums text-zinc-400">
                  {r.count} uso(s) · <strong className="text-white">{r.spent} créditos</strong> ≈{' '}
                  {money(r.spent * data.creditValueBrl)}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-900">
                <div className="h-full bg-[#D4AF37]" style={{ width: `${(r.spent / maxSpent) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Tabela de preços + simulador */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className={card}>
          <div className="flex items-center gap-2">
            <Calculator className="h-5 w-5 text-[#D4AF37]" />
            <h3 className="font-semibold">Quanto vai custar? Simule</h3>
          </div>
          <p className="mt-1 text-xs text-zinc-500">Preço fixo por ação: você sabe antes quanto cada uso custa.</p>
          <div className="mt-4 space-y-2">
            {data.actions.map((a) => (
              <div key={a.feature} className="grid grid-cols-[1fr_auto_5rem] items-center gap-3 text-sm">
                <span className="truncate">{a.label}</span>
                <span className="text-xs text-zinc-500 tabular-nums">{a.credits} créd.</span>
                <input
                  inputMode="numeric"
                  value={sim[a.feature] || ''}
                  onChange={(e) => setSim({ ...sim, [a.feature]: e.target.value.replace(/\D/g, '') })}
                  placeholder="qtd."
                  className="rounded-lg border border-zinc-800 bg-black/30 px-2 py-1.5 text-right text-sm outline-none focus:border-[#D4AF37]"
                />
              </div>
            ))}
            <div className="grid grid-cols-[1fr_auto_5rem] items-center gap-3 border-t border-zinc-900 pt-2 text-sm">
              <span className="truncate">Confirmações por WhatsApp (modelo)</span>
              <span className="text-xs text-zinc-500 tabular-nums">Meta</span>
              <input
                inputMode="numeric"
                value={simWhatsApp}
                onChange={(e) => setSimWhatsApp(e.target.value.replace(/\D/g, ''))}
                placeholder="qtd."
                className="rounded-lg border border-zinc-800 bg-black/30 px-2 py-1.5 text-right text-sm outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>
          <div className="mt-4 rounded-2xl border border-zinc-800 bg-black/30 p-4 text-sm">
            <p>
              Lumi IA: <strong className="tabular-nums">{simulation.credits} créditos</strong> ≈{' '}
              <strong>{money(simulation.brl)}</strong>
            </p>
            <p className="mt-1">
              WhatsApp (cobrado pela Meta): ≈ <strong>{money(simulation.whatsappBrl)}</strong>
            </p>
            {simulation.credits > wallet.balance && (
              <p className="mt-2 text-xs text-amber-300">
                Faltam {simulation.credits - wallet.balance} créditos no seu saldo para essa simulação.
              </p>
            )}
          </div>
        </div>

        <div className={card}>
          <div className="flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-[#D4AF37]" />
            <h3 className="font-semibold">WhatsApp oficial (estimativa)</h3>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            Não usa créditos da Lumi. A Meta cobra direto da conta do salão, por mensagem entregue. Valores estimados
            com a tabela pública da Meta; o valor exato aparece na fatura da Meta.
          </p>
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-zinc-400">Modelos enviados (ex.: confirmações)</span>
              <span className="tabular-nums">
                {whatsapp.current.templates} × {money(whatsapp.current.perTemplateBrl)}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-zinc-400">Respostas na conversa</span>
              <span className="tabular-nums">
                {whatsapp.current.serviceMessages} ({whatsapp.current.freeServiceMessages} grátis/mês)
              </span>
            </div>
            <div className="flex justify-between gap-3 border-t border-zinc-900 pt-2 font-semibold">
              <span>Estimativa do mês</span>
              <span className="tabular-nums">{money(whatsapp.current.estimatedBrl)}</span>
            </div>
            <p className="text-xs text-zinc-600">Mês anterior: {money(whatsapp.previous.estimatedBrl)}</p>
          </div>

          {(() => {
            const freeUsed = Math.min(whatsapp.current.serviceMessages, whatsapp.current.freeServiceMessages);
            const freePct = whatsapp.current.freeServiceMessages > 0 ? Math.round((freeUsed / whatsapp.current.freeServiceMessages) * 100) : 0;
            const waLimit = Number(data.wallet.whatsappMonthlyLimitBrl || 0);
            const waPct = waLimit > 0 ? Math.min(100, Math.round((whatsapp.current.estimatedBrl / waLimit) * 100)) : 0;
            return (
              <div className="mt-4 space-y-4">
                <div>
                  <div className="flex justify-between text-xs text-zinc-400">
                    <span>Respostas grátis do mês</span>
                    <span className="tabular-nums">{freeUsed} de {whatsapp.current.freeServiceMessages}</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-800">
                    <div className={`h-full ${freePct >= 100 ? 'bg-amber-400' : 'bg-emerald-500'}`} style={{ width: `${freePct}%` }} />
                  </div>
                </div>
                <div>
                  <p className="text-xs font-semibold text-zinc-300">Limite mensal do WhatsApp</p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Você recebe um aviso a 80% e a 100%. Ao atingir o limite, só os envios automáticos param (confirmação da véspera, respostas automáticas da Lumi, campanhas). A recepção continua respondendo as clientes.
                  </p>
                  {waLimit > 0 && (
                    <div className="mt-2">
                      <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
                        <div className={`h-full ${waPct >= 100 ? 'bg-red-500' : waPct >= 80 ? 'bg-amber-400' : 'bg-emerald-500'}`} style={{ width: `${waPct}%` }} />
                      </div>
                      <p className={`mt-1 text-xs ${waPct >= 80 ? 'text-amber-300' : 'text-zinc-500'}`}>
                        {money(whatsapp.current.estimatedBrl)} de {money(waLimit)} ({waPct}%){waPct >= 100 ? ' · envios automáticos pausados' : ''}
                      </p>
                    </div>
                  )}
                  <div className="mt-2 flex gap-2">
                    <input
                      inputMode="decimal"
                      value={waLimitInput}
                      onChange={(e) => setWaLimitInput(e.target.value.replace(/[^\d,]/g, ''))}
                      placeholder="Sem limite (R$)"
                      className="w-full rounded-xl border border-zinc-800 bg-black/30 px-3 py-2 text-sm outline-none focus:border-[#D4AF37]"
                    />
                    <button
                      onClick={() => void saveWaLimit()}
                      disabled={savingWaLimit}
                      className="shrink-0 rounded-xl bg-[#D4AF37] px-4 py-2 text-xs font-bold text-black disabled:opacity-50"
                    >
                      {savingWaLimit ? '...' : 'Salvar'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Pacotes */}
      <div className={card}>
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-[#D4AF37]" />
          <h3 className="font-semibold">Pacotes de créditos</h3>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {data.packs.map((p) => (
            <div key={p.id} className="rounded-2xl border border-zinc-800 bg-black/30 p-4">
              <p className="text-2xl font-semibold tabular-nums">{p.credits.toLocaleString('pt-BR')}</p>
              <p className="text-xs text-zinc-500">créditos · {money(p.priceBrl / p.credits)} cada</p>
              <p className="mt-3 text-sm font-semibold text-[#D4AF37]">{money(p.priceBrl)}</p>
              <button
                onClick={() => void buyPack(p.id)}
                disabled={buyingPack !== null || !data.enabled}
                className="mt-3 w-full rounded-xl bg-[#D4AF37] px-3 py-2 text-xs font-bold text-black transition hover:bg-[#c49f2c] disabled:opacity-50"
              >
                {!data.enabled ? 'Em breve' : buyingPack === p.id ? 'Gerando fatura...' : 'Comprar'}
              </button>
              {documentPackId === p.id && (
                <form
                  className="mt-3 space-y-2 border-t border-zinc-800 pt-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitDocument(p.id);
                  }}
                >
                  <label htmlFor={`lumi-doc-${p.id}`} className="block text-[11px] text-zinc-400">
                    Para emitir a fatura, informe o CPF ou CNPJ de quem vai pagar. Ele fica salvo nos dados de
                    faturamento do salão.
                  </label>
                  <input
                    id={`lumi-doc-${p.id}`}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="CPF ou CNPJ"
                    value={documentInput}
                    onChange={(e) => setDocumentInput(formatDocument(e.target.value))}
                    className="w-full rounded-xl border border-zinc-700 bg-black/40 px-3 py-2 text-sm outline-none focus:border-[#D4AF37]"
                  />
                  {documentError && <p className="text-[11px] text-red-400">{documentError}</p>}
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={buyingPack !== null}
                      className="flex-1 rounded-xl bg-[#D4AF37] px-3 py-2 text-xs font-bold text-black transition hover:bg-[#c49f2c] disabled:opacity-50"
                    >
                      {buyingPack === p.id ? 'Gerando fatura...' : 'Gerar fatura'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDocumentPackId(null);
                        setDocumentError(null);
                      }}
                      className="rounded-xl border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-900"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              )}
            </div>
          ))}
        </div>
        {data.pendingPurchases.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-xs font-semibold text-zinc-400">Aguardando pagamento</p>
            {data.pendingPurchases.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs"
              >
                <span>
                  {p.credits} créditos · {money(p.priceBrl)} · {dateTime(p.createdAt)}
                </span>
                <a href={p.invoiceUrl} target="_blank" rel="noreferrer" className="shrink-0 text-[#D4AF37] underline">
                  Abrir fatura
                </a>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-[11px] text-zinc-600">
          Pagamento por Pix, boleto ou cartão. Os créditos entram assim que o pagamento é confirmado (Pix e cartão em
          instantes; boleto em até 3 dias úteis), e a compra é lançada como despesa no Financeiro na categoria
          "Tecnologia — Lumi IA".
        </p>
      </div>

      {/* Extrato */}
      <div className={card}>
        <h3 className="font-semibold">Extrato</h3>
        <div className="mt-4 divide-y divide-zinc-900">
          {data.ledger.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">Nenhuma movimentação ainda.</p>
          )}
          {data.ledger.map((e) => {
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
