import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, ExternalLink, Loader2, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ClientDeliverable } from '../../types';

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
  getIdToken: () => Promise<string>;
  onCreated: (d: ClientDeliverable) => void;
  onUpdated: (id: string, patch: Partial<ClientDeliverable>) => void;
  onDeleted: (id: string) => void;
  onReviewUrlSaved: (url: string) => void;
}

export default function DeliveriesManager({ company, deliverables, reviewUrl, getIdToken, onCreated, onUpdated, onDeleted, onReviewUrlSaved }: Props) {
  const emptyForm = { title: '', category: 'google_meu_negocio' as Category, dueDate: localYmd(), notes: '', deliverableUrl: '', done: true };
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState(reviewUrl);
  const [savingReview, setSavingReview] = useState(false);

  useEffect(() => setReview(reviewUrl), [reviewUrl, company?.id]);

  const monthKey = localYmd().slice(0, 7);
  const items = useMemo(
    () => (company ? deliverables.filter((d) => d.clientId === company.id).sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate))) : []),
    [deliverables, company]
  );
  const doneThisMonth = items.filter((d) => d.status === 'completed' && String(d.dueDate).startsWith(monthKey)).length;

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
    if (!form.title.trim()) return toast.error('Escreva o que foi feito.');
    setSaving(true);
    try {
      const data = await authed('/api/client-portal/deliverables', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title,
          category: form.category,
          dueDate: form.dueDate,
          notes: form.notes,
          deliverableUrl: form.deliverableUrl,
          status: form.done ? 'completed' : 'pending',
          clientId: company.id,
          clientName: company.name,
        }),
      });
      onCreated(data.data);
      toast.success(form.done ? 'Entrega registrada. O cliente já vê na Área do Cliente.' : 'Entrega agendada.');
      setForm({ ...emptyForm, category: form.category, dueDate: form.dueDate });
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
      const data = await authed(`/api/client-portal/clients/${company.id}/review-link`, { method: 'PUT', body: JSON.stringify({ googleReviewUrl: review }) });
      onReviewUrlSaved(data.googleReviewUrl);
      toast.success(data.googleReviewUrl ? 'Link salvo. O cliente já pode pedir avaliações pela Área do Cliente.' : 'Link removido.');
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
            <span className="block text-[10px] text-[#DFC498]/80">neste mês</span>
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.title}
              type="button"
              onClick={() => setForm((f) => ({ ...f, title: p.title, category: p.category }))}
              className="text-[11px] px-2.5 py-1 rounded-full border border-white/10 text-[#8FAEA2] hover:text-white hover:border-[#DFC498]/50 cursor-pointer"
            >
              {p.title}
            </button>
          ))}
        </div>

        <form onSubmit={save} className="grid gap-2 md:grid-cols-[2fr_1fr_1fr]">
          <input className={input} placeholder="O que foi feito (ex.: 4 postagens no Google)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={160} />
          <select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Category })}>
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
              <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
            ))}
          </select>
          <input type="date" className={input} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          <input className={`${input} md:col-span-2`} placeholder="Detalhe para o cliente (opcional)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={500} />
          <input className={input} placeholder="Link para ver (opcional, https://)" value={form.deliverableUrl} onChange={(e) => setForm({ ...form, deliverableUrl: e.target.value })} />
          <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1 text-xs">
              <button type="button" onClick={() => setForm({ ...form, done: true })} className={`px-3 h-8 rounded-lg border cursor-pointer ${form.done ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-white/10 text-[#8FAEA2]'}`}>
                Já foi feito
              </button>
              <button type="button" onClick={() => setForm({ ...form, done: false })} className={`px-3 h-8 rounded-lg border cursor-pointer ${!form.done ? 'border-[#DFC498]/40 bg-[#DFC498]/10 text-[#DFC498]' : 'border-white/10 text-[#8FAEA2]'}`}>
                Vai ser feito (próxima entrega)
              </button>
            </div>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-xl bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs px-4 h-9 cursor-pointer disabled:opacity-60">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Registrar
            </button>
          </div>
        </form>
      </div>

      <div className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Star className="w-4 h-4 text-[#F5B400]" />
          <h4 className="text-sm font-bold text-white">Link de avaliação do Google deste cliente</h4>
        </div>
        <p className="text-xs text-[#8FAEA2]">
          Com o link salvo, o cliente ganha na Área do Cliente uma ferramenta para pedir avaliações: mensagem pronta para WhatsApp e QR code para imprimir no balcão. O link fica no perfil do Google dele, em "Pedir avaliações".
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <input className={input} placeholder="https://g.page/r/..." value={review} onChange={(e) => setReview(e.target.value)} />
          <button type="button" onClick={saveReview} disabled={savingReview || review.trim() === reviewUrl} className="shrink-0 rounded-xl border border-[#DFC498]/40 text-[#DFC498] hover:bg-[#DFC498]/10 text-xs font-semibold px-4 h-9 cursor-pointer disabled:opacity-50">
            {savingReview ? 'Salvando...' : 'Salvar link'}
          </button>
        </div>
      </div>

      {items.length > 0 && (
        <div className="space-y-2">
          {items.map((d) => (
            <div key={d.id} className="bg-[#0A261E] border border-[#17473A] rounded-xl px-4 py-3 flex items-center gap-3">
              <button type="button" onClick={() => toggle(d)} title={d.status === 'completed' ? 'Marcar como não feito' : 'Marcar como feito'} className="shrink-0 cursor-pointer">
                {d.status === 'completed' ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Clock className="w-4 h-4 text-[#DFC498]" />}
              </button>
              <div className="flex-1 min-w-0">
                <div className="text-xs text-white truncate">{d.title}</div>
                <div className="text-[11px] text-[#8FAEA2] truncate">
                  {String(d.dueDate).split('-').reverse().join('/')} · {CATEGORY_LABEL[d.category] || 'Outras'}
                  {d.notes ? ` · ${d.notes}` : ''}
                </div>
              </div>
              {d.deliverableUrl && (
                <a href={d.deliverableUrl} target="_blank" rel="noopener noreferrer" className="text-[#DFC498]" aria-label="Abrir link">
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button type="button" onClick={() => remove(d)} className="text-red-400 hover:bg-red-500/10 rounded-lg p-1.5 cursor-pointer" aria-label="Apagar">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
