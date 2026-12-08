import React from 'react';
import { Briefcase, Eye, MapPin, MessageSquare, Phone, Search, Star, Wand2, Globe, CalendarCheck } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ClientReport } from '@/types';
import { interactionsOf, suggestSummary, variation, type ReportFormState } from './reportForm';

interface Props {
  form: ReportFormState;
  setForm: React.Dispatch<React.SetStateAction<ReportFormState>>;
  previous?: ClientReport;
}

const inputCls = 'bg-black/40 border-white/10 text-white rounded-xl h-9 text-xs';
const box = 'p-3.5 rounded-xl bg-black/30 border border-white/10 space-y-3';
const title = 'text-xs font-bold text-[#DFC498] flex items-center gap-1.5 uppercase tracking-wider';

type NumKey = {
  [K in keyof ReportFormState]: ReportFormState[K] extends number | '' ? K : never;
}[keyof ReportFormState];

/** Campos do relatório de DESEMPENHO do Perfil da Empresa no Google (mesma estrutura do painel do Google). */
export function GmbPerformanceFields({ form, setForm, previous }: Props) {
  const pg = previous?.gmbMetrics as Record<string, unknown> | undefined;
  const prevVal = (key: string): number | undefined => {
    if (!pg) return undefined;
    if (key === 'totalInteractions') {
      const t = Number(pg.totalInteractions || 0);
      if (t) return t;
      return ['calls', 'chatClicks', 'bookings', 'directionRequests', 'websiteClicks'].reduce((a, k) => a + Number(pg[k] || 0), 0);
    }
    const bd = pg.platformBreakdown as Record<string, { count?: number }> | undefined;
    if (bd && key in bd) return Number(bd[key]?.count || 0);
    const v = pg[key];
    return v === undefined || v === null ? undefined : Number(v);
  };

  const field = (key: NumKey, label: string, icon?: React.ReactNode, prevKey?: string) => {
    const cur = form[key] === '' ? 0 : Number(form[key]);
    const prev = prevVal(prevKey || key);
    const v = form[key] === '' ? null : variation(cur, prev);
    return (
      <div className="space-y-1">
        <Label className="text-[11px] text-[#8FAEA2] flex items-center gap-1">
          {icon} {label}
        </Label>
        <Input
          type="number"
          min={0}
          inputMode="numeric"
          value={form[key]}
          onChange={(e) => setForm((p) => ({ ...p, [key]: e.target.value === '' ? '' : Number(e.target.value) }))}
          className={inputCls}
        />
        {prev !== undefined && (
          <p className="text-[10px] text-[#8FAEA2]/80">
            mês anterior: {prev}
            {v !== null && <span className={v >= 0 ? 'text-emerald-400' : 'text-red-400'}> ({v >= 0 ? '+' : ''}{v}%)</span>}
          </p>
        )}
      </div>
    );
  };

  const total = interactionsOf(form);
  const prevTotal = prevVal('totalInteractions');
  const totalVar = variation(total, prevTotal);

  return (
    <div className="space-y-3">
      {previous ? (
        <p className="text-[11px] text-[#8FAEA2]">
          Comparando com <strong className="text-white">{previous.period}</strong>. A variação aparece para o cliente automaticamente.
        </p>
      ) : (
        <p className="text-[11px] text-[#8FAEA2]">Primeiro relatório de desempenho deste cliente: a partir do próximo, a comparação mês a mês aparece sozinha.</p>
      )}

      <div className={box}>
        <span className={title}>
          <MapPin className="w-3.5 h-3.5" /> Interações com o perfil
        </span>
        <p className="text-[10px] text-[#8FAEA2]">Copie de Perfil da Empresa → Desempenho, no mês do relatório.</p>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {field('calls', 'Ligações', <Phone className="w-3 h-3 text-emerald-400" />)}
          {field('chatClicks', 'Conversas', <MessageSquare className="w-3 h-3 text-purple-400" />)}
          {field('bookings', 'Agendamentos', <CalendarCheck className="w-3 h-3 text-amber-400" />)}
          {field('directionRequests', 'Rotas', <MapPin className="w-3 h-3 text-[#DFC498]" />)}
          {field('websiteClicks', 'Cliques no site', <Globe className="w-3 h-3 text-blue-400" />)}
        </div>
        <p className="text-xs text-white">
          Total de interações: <strong>{total}</strong>
          {totalVar !== null && (
            <span className={totalVar >= 0 ? 'text-emerald-400' : 'text-red-400'}>
              {' '}
              ({totalVar >= 0 ? '+' : ''}
              {totalVar}% vs mês anterior)
            </span>
          )}
        </p>
      </div>

      <div className={box}>
        <span className={title}>
          <Eye className="w-3.5 h-3.5" /> Quem viu o perfil
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {field('peopleViewedProfile', 'Pessoas que viram')}
          {field('searchMobile', 'Pesquisa · celular')}
          {field('mapsMobile', 'Maps · celular')}
          {field('searchDesktop', 'Pesquisa · computador')}
          {field('mapsDesktop', 'Maps · computador')}
        </div>
      </div>

      <div className={box}>
        <span className={title}>
          <Search className="w-3.5 h-3.5" /> Pesquisas que encontraram o perfil
        </span>
        <textarea
          rows={3}
          value={form.topKeywordsStr}
          onChange={(e) => setForm((p) => ({ ...p, topKeywordsStr: e.target.value }))}
          placeholder={'Uma por linha, com a quantidade se houver:\nsalão de beleza: 120\nmanicure perto de mim: 45'}
          className="w-full bg-black/40 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
        />
      </div>

      <div className={box}>
        <span className={title}>
          <Star className="w-3.5 h-3.5" /> Avaliações (opcional)
        </span>
        <div className="grid grid-cols-3 gap-2">
          {field('rating', 'Nota média')}
          {field('reviewsCount', 'Total de avaliações')}
          {field('newReviews', 'Novas no mês')}
        </div>
      </div>

      <div className={box}>
        <span className={title}>
          <Briefcase className="w-3.5 h-3.5" /> O que a agência fez no mês
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {field('workPosts', 'Postagens')}
          {field('workPhotos', 'Fotos adicionadas')}
          {field('workReviewsAnswered', 'Avaliações respondidas')}
          {field('workProfileUpdates', 'Atualizações no perfil')}
        </div>
        <textarea
          rows={2}
          value={form.workNotes}
          onChange={(e) => setForm((p) => ({ ...p, workNotes: e.target.value }))}
          placeholder="Outras ações (ex.: novos serviços cadastrados, horário de feriado atualizado)"
          className="w-full bg-black/40 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs text-[#8FAEA2]">Resumo do mês</Label>
          <button
            type="button"
            onClick={() => setForm((p) => ({ ...p, summary: suggestSummary(p, previous) }))}
            className="flex items-center gap-1 text-[11px] text-[#DFC498] hover:underline"
          >
            <Wand2 className="w-3 h-3" /> Sugerir com base nos números
          </button>
        </div>
        <textarea
          rows={3}
          value={form.summary}
          onChange={(e) => setForm((p) => ({ ...p, summary: e.target.value }))}
          placeholder="O que esses números significam para o cliente, em linguagem simples."
          className="w-full bg-black/30 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
        />
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-[#8FAEA2]">Próximos passos</Label>
        <textarea
          rows={2}
          value={form.nextSteps}
          onChange={(e) => setForm((p) => ({ ...p, nextSteps: e.target.value }))}
          placeholder="O que faremos no próximo mês e o que precisamos do cliente (ex.: fotos novas do espaço)."
          className="w-full bg-black/30 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
        />
      </div>
    </div>
  );
}
