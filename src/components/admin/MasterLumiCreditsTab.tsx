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
  type LumiCreditConfig,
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
  const [claudeConfigured, setClaudeConfigured] = useState(false);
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
        setClaudeConfigured(d.claudeConfigured);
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

  if (loading || !config) {
    return (
      <div className="flex justify-center p-10">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Custo real máximo de 1 crédito e preço de venda por crédito em cada pacote, para conferir a margem.
  const costCeilingPerCredit = config.creditValueBrl / config.markup;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Regras dos créditos</h3>
            <p className="text-xs text-muted-foreground">
              Motor: Claude ·{' '}
              {claudeConfigured ? (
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

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label>Câmbio USD→BRL (use folga)</Label>
            <Input
              inputMode="decimal"
              value={String(config.usdToBrl)}
              onChange={(e) => setConfig({ ...config, usdToBrl: num(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Markup sobre o custo (x)</Label>
            <Input
              inputMode="decimal"
              value={String(config.markup)}
              onChange={(e) => setConfig({ ...config, markup: num(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Valor de 1 crédito (R$)</Label>
            <Input
              inputMode="decimal"
              value={String(config.creditValueBrl)}
              onChange={(e) => setConfig({ ...config, creditValueBrl: num(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Mínimo por uso (créditos)</Label>
            <Input
              inputMode="numeric"
              value={String(config.minCreditsPerCall)}
              onChange={(e) => setConfig({ ...config, minCreditsPerCall: Math.trunc(num(e.target.value)) })}
            />
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          Custo real máximo por crédito consumido: ~
          {costCeilingPerCredit.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })}{' '}
          (o servidor sempre arredonda para cima). Confira os preços por modelo na página oficial da Anthropic.
        </p>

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
                  {perCredit > costCeilingPerCredit ? (
                    <span className="text-emerald-600">acima do custo</span>
                  ) : (
                    <span className="text-destructive">abaixo do custo!</span>
                  )}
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
