import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Save, Plus, Trash2, Coins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  describeLedgerEntry,
  getLumiAdminConfig,
  getLumiAdminWallet,
  grantLumiCredits,
  saveLumiAdminConfig,
  type LumiAdminView,
  type LumiCreditConfig,
  type LumiFeature,
  type LumiLedgerEntry,
} from '@/services/lumiCreditsService';

interface Props {
  salons: Array<{ id: string; name?: string }>;
}

const num = (v: string) => {
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

/** Painel Master: regras comerciais dos créditos da Lumi e recarga manual por salão. */
export default function MasterLumiCreditsTab({ salons }: Props) {
  const [config, setConfig] = useState<LumiCreditConfig | null>(null);
  const [view, setView] = useState<LumiAdminView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [salonId, setSalonId] = useState('');
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [ledger, setLedger] = useState<LumiLedgerEntry[]>([]);
  const [grantAmount, setGrantAmount] = useState('');
  const [grantNote, setGrantNote] = useState('');
  const [granting, setGranting] = useState(false);

  const sortedSalons = useMemo(
    () => [...salons].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'pt-BR')),
    [salons]
  );

  useEffect(() => {
    getLumiAdminConfig()
      .then((d) => {
        setConfig(d.config);
        setView(d);
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Erro ao carregar configuração.'))
      .finally(() => setLoading(false));
  }, []);

  const loadWallet = async (id: string) => {
    setSalonId(id);
    setWalletBalance(null);
    setLedger([]);
    if (!id) return;
    try {
      const d = await getLumiAdminWallet(id);
      setWalletBalance(d.wallet.balance);
      setLedger(d.ledger);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao carregar carteira.');
    }
  };

  const handleSave = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const d = await saveLumiAdminConfig(config);
      setConfig(d.config);
      setView(d);
      toast.success('Configuração da Lumi salva.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  const handleGrant = async () => {
    const credits = Math.trunc(num(grantAmount));
    if (!salonId || credits === 0 || grantNote.trim().length < 3) {
      toast.error('Escolha o salão, a quantidade (pode ser negativa) e um motivo.');
      return;
    }
    setGranting(true);
    try {
      await grantLumiCredits(salonId, credits, grantNote.trim());
      toast.success(`${credits > 0 ? '+' : ''}${credits} créditos aplicados.`);
      setGrantAmount('');
      setGrantNote('');
      await loadWallet(salonId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao aplicar créditos.');
    } finally {
      setGranting(false);
    }
  };

  if (loading || !config || !view) {
    return (
      <div className="flex justify-center p-10">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const brl = (v: number, digits = 4) =>
    v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: digits });

  return (
    <div className="space-y-6">
      <div className="rounded-xl border p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Regras dos créditos</h3>
            <p className="text-xs text-muted-foreground">
              Motor: Claude ·{' '}
              {view.model} ·{' '}
              {view.claudeConfigured ? (
                <span className="text-emerald-600 font-medium">ANTHROPIC_API_KEY configurada</span>
              ) : (
                <span className="text-destructive font-medium">ANTHROPIC_API_KEY ausente na Vercel</span>
              )}
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
            />
            Lumi IA ativa
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5">
            <Label>Câmbio USD→BRL (use folga)</Label>
            <Input
              inputMode="decimal"
              value={String(config.usdToBrl)}
              onChange={(e) => setConfig({ ...config, usdToBrl: num(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Margem mínima (x)</Label>
            <Input
              inputMode="decimal"
              value={String(config.minMargin)}
              onChange={(e) => setConfig({ ...config, minMargin: num(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label>WhatsApp modelo (US$/msg)</Label>
            <Input
              inputMode="decimal"
              value={String(config.whatsappRates.utilityTemplateUsd)}
              onChange={(e) =>
                setConfig({ ...config, whatsappRates: { ...config.whatsappRates, utilityTemplateUsd: num(e.target.value) } })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label>WhatsApp resposta (US$/msg)</Label>
            <Input
              inputMode="decimal"
              value={String(config.whatsappRates.serviceUsd)}
              onChange={(e) =>
                setConfig({ ...config, whatsappRates: { ...config.whatsappRates, serviceUsd: num(e.target.value) } })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label>Respostas grátis/mês (Meta)</Label>
            <Input
              inputMode="numeric"
              value={String(config.whatsappRates.serviceFreePerMonth)}
              onChange={(e) =>
                setConfig({
                  ...config,
                  whatsappRates: { ...config.whatsappRates, serviceFreePerMonth: Math.trunc(num(e.target.value)) },
                })
              }
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label>Preço fixo por ação (créditos)</Label>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Ação</th>
                  <th className="px-3 py-2 text-left font-medium">Créditos</th>
                  <th className="px-3 py-2 text-right font-medium">Custo máx. real</th>
                  <th className="px-3 py-2 text-right font-medium">Receita mín.</th>
                  <th className="px-3 py-2 text-right font-medium">Margem</th>
                </tr>
              </thead>
              <tbody>
                {view.actions.map((a) => (
                  <tr key={a.feature} className="border-t">
                    <td className="px-3 py-2">{a.label}</td>
                    <td className="px-3 py-2">
                      <Input
                        className="h-8 w-20"
                        inputMode="numeric"
                        value={String(config.actionPrices[a.feature as LumiFeature])}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            actionPrices: { ...config.actionPrices, [a.feature]: Math.trunc(num(e.target.value)) },
                          })
                        }
                      />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{brl(a.worstCaseCostBrl)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{brl(a.minRevenueBrl)}</td>
                    <td
                      className={`px-3 py-2 text-right tabular-nums font-medium ${
                        a.margin !== null && a.margin < config.minMargin ? 'text-destructive' : 'text-emerald-600'
                      }`}
                    >
                      {a.margin !== null ? `${a.margin}x` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Custo máx. = pior caso da ação no modelo atual. Receita mín. = créditos × preço do crédito no pacote mais
            barato ({brl(view.cheapestCreditBrl)}). A tabela é recalculada ao salvar; o servidor recusa preços abaixo da
            margem mínima.
          </p>
          {view.problems.length > 0 && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
              {view.problems.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>Pacotes à venda</Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={config.packs.length >= 10}
              onClick={() =>
                setConfig({
                  ...config,
                  packs: [...config.packs, { id: `p${Date.now().toString(36)}`, credits: 100, priceBrl: 19.9, active: true }],
                })
              }
            >
              <Plus className="h-3.5 w-3.5" /> Pacote
            </Button>
          </div>
          {config.packs.map((p, i) => {
            const perCredit = p.credits > 0 ? p.priceBrl / p.credits : 0;
            const update = (patch: Partial<typeof p>) =>
              setConfig({ ...config, packs: config.packs.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <div key={p.id} className="grid grid-cols-[1fr_1fr_auto_auto] items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
                <div className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Créditos</span>
                  <Input inputMode="numeric" value={String(p.credits)} onChange={(e) => update({ credits: Math.trunc(num(e.target.value)) })} />
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Preço (R$)</span>
                  <Input inputMode="decimal" value={String(p.priceBrl)} onChange={(e) => update({ priceBrl: num(e.target.value) })} />
                </div>
                <p className="hidden text-xs text-muted-foreground sm:block pb-2.5">
                  R$ {perCredit.toFixed(3)}/crédito ·{' '}
                  {p.active ? 'ativo' : 'inativo'}
                </p>
                <label className="flex items-center gap-1 pb-2.5 text-xs">
                  <input type="checkbox" checked={p.active} onChange={(e) => update({ active: e.target.checked })} /> ativo
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfig({ ...config, packs: config.packs.filter((_, j) => j !== i) })}
                  aria-label="Remover pacote"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end">
          <Button onClick={() => void handleSave()} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar regras
          </Button>
        </div>
      </div>

      <div className="rounded-xl border p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Coins className="h-5 w-5" />
          <h3 className="font-semibold">Recarga manual por salão</h3>
        </div>
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label>Salão</Label>
            <Select value={salonId} onValueChange={(v) => void loadWallet(String(v || ''))}>
              <SelectTrigger className="w-full">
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
          </div>
          <div className="space-y-1.5">
            <Label>Créditos (+ ou −)</Label>
            <Input inputMode="numeric" value={grantAmount} onChange={(e) => setGrantAmount(e.target.value)} placeholder="100" />
          </div>
          <div className="space-y-1.5">
            <Label>Motivo</Label>
            <Input value={grantNote} onChange={(e) => setGrantNote(e.target.value)} placeholder="Pix recebido, cortesia, teste…" />
          </div>
          <Button onClick={() => void handleGrant()} disabled={granting || !salonId}>
            {granting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Aplicar'}
          </Button>
        </div>

        {salonId && (
          <div className="space-y-2">
            <p className="text-sm">
              Saldo atual: <strong className="tabular-nums">{walletBalance ?? '…'}</strong> créditos
            </p>
            <div className="max-h-72 overflow-y-auto divide-y rounded-lg border">
              {ledger.length === 0 && <p className="p-4 text-sm text-muted-foreground">Sem movimentações.</p>}
              {ledger.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="truncate">{describeLedgerEntry(e)}</span>
                  <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString('pt-BR')} ·{' '}
                    <strong className={e.credits > 0 ? 'text-emerald-600' : ''}>
                      {e.credits > 0 ? '+' : ''}
                      {e.credits}
                    </strong>{' '}
                    (saldo {e.balanceAfter})
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
