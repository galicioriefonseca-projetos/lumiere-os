import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { AlertTriangle, MessageCircle, Settings2, ShieldAlert, Unlock } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  getWhatsAppUsage,
  releaseWhatsAppMessageLimit,
  setWhatsAppMessageLimit,
  type WhatsAppUsageResponse,
} from '@/services/lumiCreditsService';

/**
 * Contador de mensagens do WhatsApp (API oficial) no CRM.
 *
 * - Contagem em tempo real: escuta salons/{salonId}/usageMonthly/{mês} (precisa da regra do
 *   Firestore publicada). Sem a regra, cai para atualização pela API a cada 30 segundos.
 * - Franquia: a Meta dá 1.000 respostas grátis por número por mês desde 01/10/2026 (valor vem do
 *   servidor). Modelos (ex.: confirmação de horário) são cobrados desde o primeiro.
 * - Limite: a proprietária define quantas mensagens o sistema pode enviar no mês. Ao atingir, os
 *   envios param até ela liberar, sabendo que as próximas podem ser cobradas.
 */

const nf = new Intl.NumberFormat('pt-BR');
const money = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function currentMonthKey(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(y, m - 1, 15).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
}

interface LiveCounts {
  service: number;
  template: number;
  billableService: number;
}

function readLive(data: Record<string, unknown> | undefined): LiveCounts {
  const wa = (data?.whatsapp || {}) as Record<string, unknown>;
  const billable = (wa.billable || {}) as Record<string, unknown>;
  return {
    service: Math.max(0, Number(wa.service || 0)),
    template: Math.max(0, Number(wa.template || 0)),
    billableService: Math.max(0, Number(billable.service || 0)),
  };
}

export function WhatsAppUsageCounter({ salonId }: { salonId: string }) {
  const [data, setData] = useState<WhatsAppUsageResponse | null>(null);
  const [live, setLive] = useState<LiveCounts | null>(null);
  const [liveDenied, setLiveDenied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isLimitOpen, setIsLimitOpen] = useState(false);
  const [limitInput, setLimitInput] = useState('');
  const [savingLimit, setSavingLimit] = useState(false);

  const [isReleaseOpen, setIsReleaseOpen] = useState(false);
  const [extraInput, setExtraInput] = useState('100');
  const [releasing, setReleasing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const d = await getWhatsAppUsage(salonId);
      setData(d);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Não foi possível carregar o contador do WhatsApp.');
    }
  }, [salonId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), liveDenied ? 30_000 : 60_000);
    return () => window.clearInterval(id);
  }, [refresh, liveDenied]);

  // Contagem em tempo real pelo Firestore. O mês corrente vira no dia 1º (o documento muda).
  const month = data?.month || currentMonthKey();
  useEffect(() => {
    if (!salonId || !month) return;
    const unsub = onSnapshot(
      doc(db, `salons/${salonId}/usageMonthly/${month}`),
      (snap) => {
        setLiveDenied(false);
        setLive(readLive(snap.exists() ? (snap.data() as Record<string, unknown>) : undefined));
      },
      () => {
        // Regra do Firestore ainda não publicada: segue pela API.
        setLiveDenied(true);
        setLive(null);
      }
    );
    return () => unsub();
  }, [salonId, month]);

  const view = useMemo(() => {
    if (!data) return null;
    const service = live?.service ?? data.counts.service;
    const template = live?.template ?? data.counts.template;
    const billableService = Math.max(live?.billableService ?? 0, data.serviceBillableConfirmed);
    const sentTotal = service + template;
    const franchise = data.freeServicePerMonth;
    const freeLeft = Math.max(0, franchise - service);
    const franchisePct = franchise > 0 ? Math.min(100, Math.round((service / franchise) * 100)) : 0;
    const limit = data.effectiveLimit;
    const limitPct = limit && limit > 0 ? Math.min(100, Math.round((sentTotal / limit) * 100)) : 0;
    return {
      service,
      template,
      billableService,
      sentTotal,
      franchise,
      freeLeft,
      franchisePct,
      franchiseReached: franchise > 0 && service >= franchise,
      limit,
      limitPct,
      blocked: limit !== null && sentTotal >= limit,
      nearLimit: limit !== null && sentTotal >= limit * 0.8,
      perServiceBrl: data.estimate.perServiceBrl,
      perTemplateBrl: data.estimate.perTemplateBrl,
    };
  }, [data, live]);

  const openLimitDialog = () => {
    setLimitInput(data?.limitMessages ? String(data.limitMessages) : '');
    setIsLimitOpen(true);
  };

  const saveLimit = async () => {
    const value = Math.trunc(Number(limitInput.replace(/\D/g, '') || 0));
    setSavingLimit(true);
    try {
      await setWhatsAppMessageLimit(salonId, value);
      toast.success(
        value > 0
          ? `Limite definido em ${nf.format(value)} mensagens por mês.`
          : 'Limite removido. O sistema envia sem parar no limite.'
      );
      setIsLimitOpen(false);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar o limite.');
    } finally {
      setSavingLimit(false);
    }
  };

  const release = async (params: { extraMessages?: number; untilMonthEnd?: boolean }) => {
    setReleasing(true);
    try {
      await releaseWhatsAppMessageLimit(salonId, params);
      toast.success(
        params.untilMonthEnd
          ? 'Envios liberados até o fim do mês.'
          : `Mais ${nf.format(params.extraMessages || 0)} mensagens liberadas neste mês.`
      );
      setIsReleaseOpen(false);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível liberar o limite.');
    } finally {
      setReleasing(false);
    }
  };

  if (loadError && !data) {
    return (
      <div className="rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
        {loadError}
      </div>
    );
  }
  if (!data || !view) {
    return (
      <div className="rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
        Carregando o contador do WhatsApp...
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageCircle className="w-4 h-4 text-[#9F844A] shrink-0" />
          <div>
            <p className="text-sm font-semibold text-foreground">WhatsApp em {monthLabel(data.month)}</p>
            <p className="text-[11px] text-muted-foreground">
              {liveDenied ? 'Atualiza a cada 30 segundos.' : 'Atualiza em tempo real.'} O contador zera todo dia 1º.
            </p>
          </div>
        </div>
        {data.canManageLimit && (
          <div className="flex items-center gap-2">
            {view.blocked && (
              <Button size="sm" onClick={() => setIsReleaseOpen(true)} className="bg-[#9F844A] text-white hover:bg-[#8a7240]">
                <Unlock className="w-3.5 h-3.5" />
                Liberar limite
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={openLimitDialog}>
              <Settings2 className="w-3.5 h-3.5" />
              {data.limitMessages > 0 ? 'Alterar limite' : 'Definir limite'}
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-lg border border-border p-3">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Respostas grátis do mês</span>
            <span className="tabular-nums text-foreground font-medium">
              {nf.format(Math.min(view.service, view.franchise))} de {nf.format(view.franchise)}
            </span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
            <div
              className={`h-full ${view.franchiseReached ? 'bg-amber-500' : view.franchisePct >= 80 ? 'bg-amber-400' : 'bg-emerald-500'}`}
              style={{ width: `${view.franchisePct}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {view.franchiseReached
              ? `Franquia usada. ${nf.format(Math.max(0, view.service - view.franchise))} respostas acima dela, cerca de ${money(view.perServiceBrl)} cada.`
              : `Faltam ${nf.format(view.freeLeft)} respostas grátis neste número.`}
          </p>
        </div>

        <div className="rounded-lg border border-border p-3">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Modelos enviados</span>
            <span className="tabular-nums text-foreground font-medium">{nf.format(view.template)}</span>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Mensagens prontas aprovadas pela Meta, como a confirmação de horário. São cobradas desde a primeira, cerca de{' '}
            {money(view.perTemplateBrl)} cada.
          </p>
        </div>

        <div className="rounded-lg border border-border p-3">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Limite do salão</span>
            <span className="tabular-nums text-foreground font-medium">
              {view.limit === null
                ? data.release?.untilMonthEnd
                  ? 'liberado até o fim do mês'
                  : 'sem limite'
                : `${nf.format(view.sentTotal)} de ${nf.format(view.limit)}`}
            </span>
          </div>
          {view.limit !== null && (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
              <div
                className={`h-full ${view.blocked ? 'bg-red-500' : view.nearLimit ? 'bg-amber-400' : 'bg-emerald-500'}`}
                style={{ width: `${view.limitPct}%` }}
              />
            </div>
          )}
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            Total enviado pelo sistema: {nf.format(view.sentTotal)} (respostas + modelos).
            {data.release && data.release.extraMessages > 0 && !data.release.untilMonthEnd
              ? ` Inclui ${nf.format(data.release.extraMessages)} liberadas neste mês.`
              : ''}
          </p>
        </div>
      </div>

      {view.blocked && (
        <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            O salão chegou ao limite de {nf.format(view.limit || 0)} mensagens deste mês. Os envios pelo sistema estão
            pausados (respostas, Lumi Atendente, campanhas e confirmações), porque as próximas mensagens podem ser cobradas
            pela Meta.{' '}
            {data.canManageLimit ? 'Você pode liberar mais mensagens no botão acima.' : 'Peça à proprietária para liberar no CRM.'}
          </span>
        </div>
      )}
      {!view.blocked && view.franchiseReached && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            As {nf.format(view.franchise)} respostas grátis do mês acabaram. A partir daqui a Meta cobra cada resposta
            entregue, cerca de {money(view.perServiceBrl)} cada (estimativa; o valor exato vem na fatura da Meta).
            {view.billableService > 0 ? ` A Meta já confirmou ${nf.format(view.billableService)} respostas cobradas.` : ''}
          </span>
        </div>
      )}
      {!view.blocked && !view.franchiseReached && view.nearLimit && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>O salão já usou {view.limitPct}% do limite de mensagens deste mês.</span>
        </div>
      )}

      <Dialog open={isLimitOpen} onOpenChange={setIsLimitOpen}>
        <DialogContent className="sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-foreground">Limite de mensagens do WhatsApp</DialogTitle>
            <DialogDescription>
              Quantas mensagens o sistema pode enviar por mês, somando respostas e modelos. Ao chegar no limite, os envios
              param e você decide se libera mais. Deixe vazio ou 0 para não ter limite.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs">Mensagens por mês</Label>
            <Input
              inputMode="numeric"
              value={limitInput}
              placeholder={`Ex.: ${nf.format(data.freeServicePerMonth || 1000)}`}
              onChange={(e) => setLimitInput(e.target.value.replace(/\D/g, ''))}
            />
            <p className="text-[11px] text-muted-foreground">
              A Meta dá {nf.format(data.freeServicePerMonth)} respostas grátis por mês neste número. Modelos são cobrados
              desde o primeiro.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsLimitOpen(false)} disabled={savingLimit}>
              Cancelar
            </Button>
            <Button onClick={() => void saveLimit()} disabled={savingLimit}>
              {savingLimit ? 'Salvando...' : 'Salvar limite'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isReleaseOpen} onOpenChange={setIsReleaseOpen}>
        <DialogContent className="sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-foreground">Liberar mais mensagens neste mês?</DialogTitle>
            <DialogDescription>
              As mensagens enviadas a partir de agora podem ser cobradas pela Meta na conta do salão: respostas acima das{' '}
              {nf.format(data.freeServicePerMonth)} grátis (cerca de {money(view.perServiceBrl)} cada) e todos os modelos
              (cerca de {money(view.perTemplateBrl)} cada). Valores estimados; o exato vem na fatura da Meta. No dia 1º o
              limite volta ao normal.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs">Quantas mensagens liberar</Label>
            <Input
              inputMode="numeric"
              value={extraInput}
              onChange={(e) => setExtraInput(e.target.value.replace(/\D/g, ''))}
            />
          </div>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setIsReleaseOpen(false)} disabled={releasing}>
              Manter pausado
            </Button>
            <Button variant="outline" onClick={() => void release({ untilMonthEnd: true })} disabled={releasing}>
              Liberar até o fim do mês
            </Button>
            <Button
              onClick={() => {
                const extra = Math.trunc(Number(extraInput || 0));
                if (extra < 1) {
                  toast.error('Informe quantas mensagens liberar.');
                  return;
                }
                void release({ extraMessages: extra });
              }}
              disabled={releasing}
            >
              {releasing ? 'Liberando...' : `Liberar ${nf.format(Math.trunc(Number(extraInput || 0)))}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
