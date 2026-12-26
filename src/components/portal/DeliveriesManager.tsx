import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, ExternalLink, Loader2, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ClientDeliverable } from '../../types';
import MultiDayPicker from './MultiDayPicker';

type Category = ClientDeliverable['category'];

const CATEGORY_LABEL: Record<Category, string> = {
  google_meu_negocio: 'Perfil no Google',
  site_landing_page: 'Site',
  instagram: 'Redes sociais',
  geral: 'Outras',
};

/** Atalhos das entregas mais comuns: um toque preenche o formulário. */
const PRESETS: Array<{ title: string; category: Category }> = [
  { title: 'Postagem no perfil do Google', category: 'google_meu_negocio' },
  { title: 'Respostas às avaliações do Google', category: 'google_meu_negocio' },
  { title: 'Fotos novas no perfil do Google', category: 'google_meu_negocio' },
  { title: 'Atualização de serviços e produtos no Google', category: 'google_meu_negocio' },
  { title: 'Revisão de horários e informações do perfil', category: 'google_meu_negocio' },
  { title: 'Cadastro em sites de citação', category: 'google_meu_negocio' },
  { title: 'Ajuste no site', category: 'site_landing_page' },
  { title: 'Arte para redes sociais', category: 'instagram' },
  { title: 'Relatório mensal enviado', category: 'geral' },
];

const localYmd = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

interface Props {
  company: { id: string; name: string } | null;
  deliverables: ClientDeliverable[];
  reviewUrl: string;
  profileUrl: string;
  getIdToken: () => Promise<string>;
  onCreated: (d: ClientDeliverable) => void;
  onUpdated: (id: string, patch: Partial<ClientDeliverable>) => void;
  onDeleted: (id: string) => void;
  onLinksSaved: (links: { googleReviewUrl: string; googleProfileUrl: string }) => void;
}

export default function DeliveriesManager({ company, deliverables, reviewUrl, profileUrl, getIdToken, onCreated, onUpdated, onDeleted, onLinksSaved }: Props) {
  const OTHER = '__other__';
  const emptyForm = { service: PRESETS[0].title, title: '', category: PRESETS[0].category as Category, dates: [localYmd()], notes: '', deliverableUrl: '', done: true };
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState(reviewUrl);
  const [profile, setProfile] = useState(profileUrl);
  const [savingReview, setSavingReview] = useState(false);

  useEffect(() => {
    setReview(reviewUrl);
    setProfile(profileUrl);
  }, [reviewUrl, profileUrl, company?.id]);

  const monthKey = localYmd().slice(0, 7);
  const items = useMemo(
    () => (company ? deliverables.filter((d) => d.clientId === company.id).sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate))) : []),
    [deliverables, company]
  );
  const todayYmd = localYmd();
  const doneThisMonth = items.filter((d) => d.status === 'completed' && String(d.dueDate).startsWith(monthKey) && String(d.dueDate) <= todayYmd).length;
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; title: string; category: Category; items: ClientDeliverable[] }>();
    items.forEach((d) => {
      const key = `${d.category}|${d.title}`;
      if (!map.has(key)) map.set(key, { key, title: d.title, category: d.category, items: [] });
      map.get(key)!.items.push(d);
    });
    return [...map.values()].map((g) => ({ ...g, items: g.items.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate))) }));
  }, [items]);

  if (!company) {
    return (
      <div className="p-8 text-center text-sm text-[#8FAEA2] bg-[#0A261E] border border-[#17473A] rounded-2xl">
        Escolha um cliente no seletor acima para registrar as entregas dele.
      </div>
    );
  }

  const authed = async (url: string, init: RequestInit) => {
    const token = await getIdToken();
    const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Não deu certo. Tente de novo.');
    return data;
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.service === OTHER ? form.title.trim() : form.service;
    if (!title) return toast.error('Escreva o que foi feito.');
    if (form.dates.length === 0) return toast.error('Marque no calendário o dia ou os dias.');
    setSaving(true);
    try {
      const data = await authed('/api/client-portal/deliverables', {
        method: 'POST',
        body: JSON.stringify({
          title,
          category: form.category,
          dueDates: form.dates,
          notes: form.notes,
          deliverableUrl: form.deliverableUrl,
          status: form.done ? 'completed' : 'pending',
          clientId: company.id,
          clientName: company.name,
        }),
      });
      (data.items || [data.data]).forEach((d: ClientDeliverable) => onCreated(d));
      const n = form.dates.length;
      const future = form.done ? form.dates.filter((d) => d > localYmd()).length : 0;
      toast.success(
        `${n} registro(s) salvo(s).` +
          (data.notified ? ' O cliente recebeu o aviso no celular.' : '') +
          (future ? ` ${future} programado(s): o cliente só vê e recebe o aviso no dia.` : '')
      );
      setForm({ ...form, title: '', notes: '', deliverableUrl: '', dates: [] });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (d: ClientDeliverable) => {
    const status = d.status === 'completed' ? 'pending' : 'completed';
    try {
      await authed(`/api/client-portal/deliverables/${d.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      onUpdated(d.id, { status, completedAt: status === 'completed' ? Date.now() : null });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const remove = async (d: ClientDeliverable) => {
    if (!confirm(`Apagar "${d.title}"?`)) return;
    try {
      await authed(`/api/client-portal/deliverables/${d.id}`, { method: 'DELETE' });
      onDeleted(d.id);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const saveReview = async () => {
    setSavingReview(true);
    try {
      const data = await authed(`/api/client-portal/clients/${company.id}/review-link`, {
        method: 'PUT',
        body: JSON.stringify({ googleReviewUrl: review.trim(), googleProfileUrl: profile.trim() }),
      });
      onLinksSaved({ googleReviewUrl: data.googleReviewUrl, googleProfileUrl: data.googleProfileUrl });
      toast.success('Links salvos.');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingReview(false);
    }
  };

  const input = 'w-full rounded-xl bg-black/30 border border-white/10 px-3 h-9 text-xs text-white focus:outline-none focus:border-[#DFC498]/60';

  return (
    <div className="space-y-4">
      <div className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">Entregas de {company.name}</h3>
            <p className="text-xs text-[#8FAEA2]">
              Registre o que foi feito. O cliente vê na Área do Cliente, em "O que a GF fez por você". Quanto mais ele enxerga o trabalho, mais valor ele percebe.
            </p>
          </div>
          <span className="shrink-0 text-center bg-[#DFC498]/10 border border-[#DFC498]/30 rounded-xl px-3 py-1.5">
            <span className="block text-lg font-bold text-[#DFC498] leading-none">{doneThisMonth}</span>
            <span className="block text-[10px] text-[#DFC498]/80">feitas no mês</span>
          </span>
        </div>

        <form onSubmit={save} className="grid gap-4 md:grid-cols-[1fr_auto]">
          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#8FAEA2]">Serviço</label>
            <select
              className={input}
              value={form.service}
              onChange={(e) => {
                const preset = PRESETS.find((p) => p.title === e.target.value);
                setForm({ ...form, service: e.target.value, category: preset ? preset.category : form.category });
              }}
            >
              {PRESETS.map((p) => (
                <option key={p.title} value={p.title}>{p.title}</option>
              ))}
              <option value={OTHER}>Outro (escrever)</option>
            </select>
            {form.service === OTHER && (
              <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
                <input className={input} placeholder="O que foi feito" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={160} />
                <select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Category })}>
                  {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
                    <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
                  ))}
                </select>
              </div>
            )}
            <input className={input} placeholder="Detalhe para o cliente (opcional, ex.: tema Janeiro Branco)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={500} />
            <input className={input} placeholder="Link para ver (opcional, https://)" value={form.deliverableUrl} onChange={(e) => setForm({ ...form, deliverableUrl: e.target.value })} />
            <div className="flex flex-wrap gap-1 text-xs pt-1">
              <button type="button" onClick={() => setForm({ ...form, done: true })} className={`px-3 h-8 rounded-lg border cursor-pointer ${form.done ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-white/10 text-[#8FAEA2]'}`}>
                Feito ou já programado
              </button>
              <button type="button" onClick={() => setForm({ ...form, done: false })} className={`px-3 h-8 rounded-lg border cursor-pointer ${!form.done ? 'border-[#DFC498]/40 bg-[#DFC498]/10 text-[#DFC498]' : 'border-white/10 text-[#8FAEA2]'}`}>
                Ainda vou fazer
              </button>
            </div>
            <p className="text-[11px] text-[#8FAEA2]">
              Marque no calendário todos os dias. Dias que já passaram contam como feitos (sem aviso). Dias futuros ficam escondidos do cliente: no dia, por volta das 11h, a entrega aparece como feita e ele recebe um aviso no celular. Marcar o dia de hoje avisa na hora.
            </p>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-xl bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs px-4 h-9 cursor-pointer disabled:opacity-60">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Registrar {form.dates.length > 1 ? `${form.dates.length} dias` : ''}
            </button>
          </div>
          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#8FAEA2]">Dias</label>
            <MultiDayPicker value={form.dates} onChange={(dates) => setForm({ ...form, dates })} today={localYmd()} />
          </div>
        </form>
      </div>

      <div className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Star className="w-4 h-4 text-[#F5B400]" />
          <h4 className="text-sm font-bold text-white">Links do Google deste cliente</h4>
        </div>
        <p className="text-xs text-[#8FAEA2]">
          <strong className="text-white">Perfil:</strong> vira o botão "Conferir no meu perfil do Google" na Área do Cliente (copie o link em Compartilhar, no perfil).{' '}
          <strong className="text-white">Avaliação:</strong> libera a ferramenta de pedir avaliações (WhatsApp e QR code). Fica no perfil, em "Pedir avaliações".
        </p>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input className={input} placeholder="Link do perfil (https://maps.app.goo.gl/...)" value={profile} onChange={(e) => setProfile(e.target.value)} />
          <input className={input} placeholder="Link de avaliação (https://g.page/r/...)" value={review} onChange={(e) => setReview(e.target.value)} />
          <button type="button" onClick={saveReview} disabled={savingReview || (review.trim() === reviewUrl && profile.trim() === profileUrl)} className="shrink-0 rounded-xl border border-[#DFC498]/40 text-[#DFC498] hover:bg-[#DFC498]/10 text-xs font-semibold px-4 h-9 cursor-pointer disabled:opacity-50">
            {savingReview ? 'Salvando...' : 'Salvar links'}
          </button>
        </div>
      </div>

      {groups.length > 0 && (
        <div className="space-y-2">
          {groups.map((g) => (
            <div key={g.key} className="bg-[#0A261E] border border-[#17473A] rounded-xl px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-white truncate">{g.title}</div>
                  <div className="text-[11px] text-[#8FAEA2]">{CATEGORY_LABEL[g.category] || 'Outras'} · {g.items.length} dia(s)</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {g.items.map((d) => {
                  const future = String(d.dueDate) > todayYmd;
                  const done = d.status === 'completed';
                  return (
                    <span
                      key={d.id}
                      className={`inline-flex items-center gap-1 text-[11px] rounded-full border pl-2 pr-1 py-0.5 ${
                        done ? (future ? 'border-sky-400/30 text-sky-300' : 'border-emerald-500/30 text-emerald-300') : 'border-[#DFC498]/30 text-[#DFC498]'
                      }`}
                      title={done ? (future ? 'Programado' : 'Feito') : 'Ainda vai ser feito'}
                    >
                      <button type="button" onClick={() => toggle(d)} className="inline-flex items-center gap-1 cursor-pointer" title="Alternar feito / a fazer">
                        {done ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                        {String(d.dueDate).slice(8, 10)}/{String(d.dueDate).slice(5, 7)}
                      </button>
                      {d.deliverableUrl && (
                        <a href={d.deliverableUrl} target="_blank" rel="noopener noreferrer" aria-label="Abrir link"><ExternalLink className="w-3 h-3" /></a>
                      )}
                      <button type="button" onClick={() => remove(d)} className="text-red-300/80 hover:text-red-300 rounded-full p-0.5 cursor-pointer" aria-label="Apagar">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
          <p className="text-[11px] text-[#8FAEA2]">Verde: feito · Azul: programado · Dourado: ainda vai ser feito.</p>
        </div>
      )}
    </div>
  );
}
