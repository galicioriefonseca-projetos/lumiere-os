import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Eye,
  Gauge,
  Lightbulb,
  Link2,
  Loader2,
  MessageCircle,
  MessageSquareQuote,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { copyTextToClipboard } from '@/lib/utils';
import {
  ClientSurvey,
  DEFAULT_SURVEY_QUESTIONS,
  SurveyCompany,
  SurveyTestimonialAnswer,
  buildSurveyOverview,
  buildSurveyWhatsAppMessage,
  waNumber,
} from '@/lib/clientSurvey';

interface Company extends SurveyCompany {
  source?: string;
}

interface Props {
  companies: Company[];
  selectedCompanyId: string;
  agencyName: string;
}

const card = 'rounded-2xl border border-[#E5E2DC] bg-white p-5';
const muted = 'text-[#6B6B6B]';
const darkBtn = { backgroundColor: '#171717', color: '#FFFFFF' } as const;
const RESURVEY_DAYS = 90;

const fmtDate = (t?: number | null) => (t ? new Date(t).toLocaleDateString('pt-BR') : '—');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const daysSince = (t?: number | null) => (t ? Math.floor((Date.now() - t) / 86_400_000) : null);

function NpsBadge({ nps }: { nps: number | null | undefined }) {
  if (nps === null || nps === undefined) return null;
  const tone = nps >= 9 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : nps >= 7 ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-red-50 text-red-800 border-red-200';
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}>Nota {nps}/10</span>;
}

/** Painel da agência: enviar pesquisas, ver o termômetro (NPS), alertas, oportunidades e depoimentos. */
export default function ClientSurveysManager({ companies, selectedCompanyId, agencyName }: Props) {
  const { currentUser } = useAuth();
  const [surveys, setSurveys] = useState<ClientSurvey[]>([]);
  const [reviewUrl, setReviewUrl] = useState('');
  const [reviewDraft, setReviewDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<ClientSurvey | null>(null);
  const [sendTo, setSendTo] = useState('');

  const eligible = useMemo(() => companies.filter((c) => c.source !== 'systemUser' && c.name !== 'Empresa sem nome'), [companies]);

  const authHeaders = useCallback(async () => ({ Authorization: `Bearer ${await currentUser!.getIdToken()}` }), [currentUser]);

  const load = useCallback(async () => {
    if (!currentUser) return;
    try {
      const res = await fetch('/api/client-portal/surveys', { headers: await authHeaders() });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Erro ao carregar pesquisas.');
      setSurveys(body.surveys || []);
      setReviewUrl(body.agencyReviewUrl || '');
      setReviewDraft(body.agencyReviewUrl || '');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao carregar pesquisas.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, authHeaders]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (selectedCompanyId && selectedCompanyId !== 'all') setSendTo(selectedCompanyId);
  }, [selectedCompanyId]);

  const overview = useMemo(() => buildSurveyOverview(surveys), [surveys]);
  const visible = selectedCompanyId && selectedCompanyId !== 'all' ? surveys.filter((s) => s.clientId === selectedCompanyId) : surveys;

  // Clientes que nunca responderam ou responderam há mais de 90 dias
  const dueForSurvey = useMemo(
    () =>
      eligible.filter((c) => {
        const mine = surveys.filter((s) => s.clientId === c.id && s.status !== 'canceled');
        if (mine.some((s) => s.status === 'pending')) return false;
        const last = mine.filter((s) => s.status === 'answered').sort((a, b) => (b.answeredAt || 0) - (a.answeredAt || 0))[0];
        return !last || (daysSince(last.answeredAt) || 0) >= RESURVEY_DAYS;
      }),
    [eligible, surveys]
  );

  const openWhatsApp = (clientId: string, reminder = false) => {
    const company = companies.find((c) => c.id === clientId);
    if (!company) return;
    const text = encodeURIComponent(buildSurveyWhatsAppMessage({ company, agencyName, origin: window.location.origin, reminder }));
    const number = waNumber(company.phone);
    window.open(number ? `https://wa.me/${number}?text=${text}` : `https://wa.me/?text=${text}`, '_blank', 'noopener');
    if (!number) toast.info('Esta empresa não tem telefone cadastrado: escolha o contato no WhatsApp.');
    if (company.portalAccess === 'none' && !company.inviteToken) {
      toast.info('Esta empresa ainda não tem acesso ao portal. Gere um convite na aba Convites para ela conseguir responder.');
    }
  };

  const send = async (clientId: string) => {
    if (!clientId) return toast.error('Escolha a empresa.');
    setBusy(`send-${clientId}`);
    try {
      const res = await fetch('/api/client-portal/surveys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ clientId }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Erro ao enviar.');
      setSurveys((prev) => [body.survey, ...prev]);
      // O WhatsApp abre pelo botão do aviso (clique do usuário), senão o navegador bloqueia a janela
      toast.success(`Pesquisa criada para ${body.survey.clientName}. Agora avise pelo WhatsApp.`, {
        duration: 12000,
        action: { label: 'Enviar no WhatsApp', onClick: () => openWhatsApp(clientId) },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao enviar.');
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (s: ClientSurvey) => {
    setBusy(`cancel-${s.id}`);
    try {
      const res = await fetch(`/api/client-portal/surveys/${s.id}`, { method: 'DELETE', headers: await authHeaders() });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Erro ao cancelar.');
      setSurveys((prev) => prev.map((x) => (x.id === s.id ? { ...x, status: 'canceled' } : x)));
      toast.success('Pesquisa cancelada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao cancelar.');
    } finally {
      setBusy(null);
    }
  };

  const saveReviewUrl = async () => {
    setBusy('review');
    try {
      const res = await fetch('/api/client-portal/surveys-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ agencyReviewUrl: reviewDraft.trim() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Erro ao salvar.');
      setReviewUrl(body.agencyReviewUrl);
      toast.success('Link de avaliação salvo.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar.');
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className={`${card} text-center py-12`}>
        <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#8A6D36]" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Envio */}
      <section className={card}>
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h3 className="inline-flex items-center gap-2 text-base font-semibold text-[#171717]">
              <MessageSquareQuote className="w-5 h-5 text-[#8A6D36]" /> Pesquisa de satisfação + briefing
            </h3>
            <p className={`text-xs ${muted} mt-1 max-w-xl`}>
              {DEFAULT_SURVEY_QUESTIONS.length} perguntas, uma por tela (~2 min). Depois de criar, avise o cliente pelo WhatsApp com a mensagem pronta; quando ele responder, você recebe no sino, no celular e por e-mail.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
            <select
              value={sendTo}
              onChange={(e) => setSendTo(e.target.value)}
              className="h-10 rounded-xl border border-[#D8D4CC] bg-white px-3 text-sm text-[#171717] sm:min-w-[260px]"
            >
              <option value="">Escolha a empresa…</option>
              {eligible.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => send(sendTo)}
              disabled={!sendTo || busy === `send-${sendTo}`}
              className="h-10 inline-flex items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
              style={darkBtn}
            >
              {busy === `send-${sendTo}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Enviar pesquisa
            </button>
          </div>
        </div>

        {dueForSurvey.length > 0 && (
          <div className="mt-4 rounded-xl border border-[#EFECE6] bg-[#FCFBF9] p-3">
            <p className="text-xs font-semibold text-[#44423E]">
              Hora de ouvir: {dueForSurvey.length === 1 ? '1 cliente' : `${dueForSurvey.length} clientes`} sem pesquisa nos últimos {RESURVEY_DAYS} dias
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {dueForSurvey.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => send(c.id)}
                  disabled={busy === `send-${c.id}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E2DC] bg-white px-3 py-1 text-[11px] text-[#44423E] hover:border-[#B89B5E]"
                >
                  {busy === `send-${c.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />} {c.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Termômetro */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className={`${card} flex flex-col justify-between`} style={{ background: 'linear-gradient(160deg,#FFFDF8,#F6F1E6)' }}>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
            <Gauge className="w-3.5 h-3.5" /> Termômetro (NPS)
          </p>
          {overview.nps === null ? (
            <p className={`mt-3 text-sm ${muted}`}>Aparece assim que o primeiro cliente responder.</p>
          ) : (
            <>
              <p className="mt-2 text-5xl font-semibold text-[#171717]">{overview.nps}</p>
              <p className={`text-xs ${muted}`}>
                {overview.nps >= 75 ? 'Excelente' : overview.nps >= 50 ? 'Muito bom' : overview.nps >= 0 ? 'Razoável: dá para melhorar' : 'Crítico: priorize os alertas'} · escala de −100 a 100
              </p>
              <div className="mt-3 flex h-2 rounded-full overflow-hidden bg-[#F1EEE8]">
                {[
                  [overview.promoters, '#10B981'],
                  [overview.passives, '#F59E0B'],
                  [overview.detractors, '#F87171'],
                ].map(([n, color], i) => (n as number) > 0 && <div key={i} style={{ flex: n as number, background: color as string }} />)}
              </div>
              <p className={`mt-2 text-[11px] ${muted}`}>
                {plural(overview.promoters, 'promotor', 'promotores')} · {plural(overview.passives, 'neutro', 'neutros')} · {plural(overview.detractors, 'detrator', 'detratores')} (última resposta de cada cliente)
              </p>
            </>
          )}
        </div>

        <div className={`${card} lg:col-span-2`}>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
            <Star className="w-3.5 h-3.5" /> Nota média por área
          </p>
          {overview.ratingAverages.length === 0 ? (
            <p className={`mt-3 text-sm ${muted}`}>Sem respostas ainda. {overview.pendingCount > 0 && `${overview.pendingCount} pesquisa(s) aguardando resposta.`}</p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {overview.ratingAverages.map((r) => (
                <div key={r.id}>
                  <div className="flex justify-between text-xs">
                    <span className="text-[#44423E]">{r.label}</span>
                    <span className="font-semibold text-[#171717]">{r.avg.toLocaleString('pt-BR')} / 5</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-[#F1EEE8] overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${(r.avg / 5) * 100}%`, background: r.avg < 3.5 ? '#F87171' : 'linear-gradient(90deg,#C9A45C,#8A6D36)' }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Alertas e oportunidades */}
      {(overview.alerts.length > 0 || overview.interestCounts.length > 0) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {overview.alerts.length > 0 && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-red-800">
                <AlertTriangle className="w-3.5 h-3.5" /> Atenção: risco de cancelamento
              </p>
              <ul className="mt-3 space-y-2.5">
                {overview.alerts.map((a) => (
                  <li key={a.surveyId} className="text-sm text-red-900">
                    <strong>{a.clientName}</strong> deu nota {a.nps} em {fmtDate(a.answeredAt)}
                    {a.improve && <span className="block text-xs text-red-800 mt-0.5">"{a.improve}"</span>}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[11px] text-red-800">Ligue ainda esta semana, ouça e combine uma ação concreta. Some quando o cliente responder uma nova pesquisa com nota maior.</p>
            </div>
          )}
          {overview.interestCounts.length > 0 && (
            <div className={card}>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
                <Lightbulb className="w-3.5 h-3.5" /> Oportunidades (serviços que pediram)
              </p>
              <ul className="mt-3 space-y-2">
                {overview.interestCounts.map((i) => (
                  <li key={i.label} className="text-sm">
                    <span className="font-semibold text-[#171717]">{i.label}</span>
                    <span className={`text-xs ${muted}`}> · {i.clients.join(', ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Depoimentos autorizados */}
      {overview.testimonials.length > 0 && (
        <section className={card}>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
            <MessageSquareQuote className="w-3.5 h-3.5" /> Depoimentos autorizados para divulgação
          </p>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            {overview.testimonials.map((t, i) => (
              <figure key={i} className="rounded-xl border border-[#EFECE6] bg-[#FCFBF9] p-4">
                <blockquote className="text-sm text-[#171717] leading-relaxed">"{t.text}"</blockquote>
                <figcaption className="mt-2 flex items-center justify-between gap-2">
                  <span className={`text-xs ${muted}`}>
                    {t.clientName} · {fmtDate(t.answeredAt)}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await copyTextToClipboard(`"${t.text}"\n— ${t.clientName}`);
                      toast.success('Depoimento copiado.');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8A6D36] hover:underline"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copiar
                  </button>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      {/* Lista */}
      <section className={card}>
        <h4 className="text-sm font-semibold text-[#171717]">
          {selectedCompanyId && selectedCompanyId !== 'all' ? 'Pesquisas desta empresa' : 'Todas as pesquisas'}
        </h4>
        {visible.filter((s) => s.status !== 'canceled').length === 0 ? (
          <p className={`mt-3 text-sm ${muted}`}>Nenhuma pesquisa enviada ainda.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[#F1EEE8]">
            {visible
              .filter((s) => s.status !== 'canceled')
              .map((s) => (
                <li key={s.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#171717] truncate">{s.clientName}</p>
                    <p className={`text-xs ${muted}`}>
                      {s.status === 'answered' ? `Respondida em ${fmtDate(s.answeredAt)}` : `Criada em ${fmtDate(s.sentAt)} · aguardando resposta (${plural(daysSince(s.sentAt) || 0, 'dia', 'dias')})`}
                      {s.status === 'pending' && companies.find((c) => c.id === s.clientId)?.portalAccess !== 'active' && ' · ainda sem acesso ao portal: a mensagem leva o convite'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <NpsBadge nps={s.summary?.nps} />
                    {s.status === 'answered' ? (
                      <button type="button" onClick={() => setOpen(s)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] px-3 py-1.5 text-xs font-medium text-[#171717] hover:border-[#B89B5E]">
                        <Eye className="w-3.5 h-3.5" /> Ver respostas
                      </button>
                    ) : (
                      <>
                      <button
                        type="button"
                        onClick={() => openWhatsApp(s.clientId, (daysSince(s.sentAt) || 0) >= 1)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                        style={{ backgroundColor: '#25D366', color: '#FFFFFF' }}
                      >
                        <MessageCircle className="w-3.5 h-3.5" /> {(daysSince(s.sentAt) || 0) >= 1 ? 'Lembrar no WhatsApp' : 'Enviar no WhatsApp'}
                      </button>
                      <button
                        type="button"
                        onClick={() => cancel(s)}
                        disabled={busy === `cancel-${s.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] px-3 py-1.5 text-xs text-[#6B6B6B] hover:text-red-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Cancelar
                      </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
          </ul>
        )}
      </section>

      {/* Link de avaliação no Google */}
      <section className={card}>
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8A6D36]">
          <Link2 className="w-3.5 h-3.5" /> Transforme promotores em avaliações
        </p>
        <p className={`mt-1 text-xs ${muted}`}>
          Quem der nota 9 ou 10 vê, no agradecimento, um botão para avaliar a {agencyName} no Google. Cole aqui o link de avaliação do seu Perfil da Empresa
          (no Google, em "Pedir avaliações").
        </p>
        <div className="mt-3 flex flex-col sm:flex-row gap-2">
          <input
            value={reviewDraft}
            onChange={(e) => setReviewDraft(e.target.value)}
            placeholder="https://g.page/r/..."
            className="h-10 flex-1 rounded-xl border border-[#D8D4CC] bg-white px-3 text-sm text-[#171717]"
          />
          <button
            type="button"
            onClick={saveReviewUrl}
            disabled={busy === 'review' || reviewDraft.trim() === reviewUrl}
            className="h-10 inline-flex items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
            style={darkBtn}
          >
            {busy === 'review' && <Loader2 className="w-4 h-4 animate-spin" />} Salvar link
          </button>
        </div>
      </section>

      {/* Respostas completas */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: 'rgba(23,23,23,0.45)' }} onClick={() => setOpen(null)}>
          <div className="w-full sm:max-w-2xl max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-5 sm:p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-[#171717]">{open.clientName}</h3>
                <p className={`text-xs ${muted}`}>
                  {open.title} · respondida em {fmtDate(open.answeredAt)}
                  {open.answeredByEmail ? ` por ${open.answeredByEmail}` : ''}
                </p>
              </div>
              <button type="button" onClick={() => setOpen(null)} aria-label="Fechar" className="p-1 text-[#6B6B6B] hover:text-[#171717]">
                <X className="w-5 h-5" />
              </button>
            </div>
            <dl className="mt-4 space-y-4">
              {(open.questions || []).map((q) => {
                const v = open.answers?.[q.id];
                let content: React.ReactNode = <span className={muted}>Sem resposta</span>;
                if (q.type === 'nps' && typeof v === 'number') content = <NpsBadge nps={v} />;
                else if (q.type === 'rating' && v && typeof v === 'object') {
                  const r = v as Record<string, number>;
                  content = (
                    <ul className="space-y-1">
                      {(q.items || []).map((it) => (
                        <li key={it.id} className="flex justify-between text-sm">
                          <span className="text-[#44423E]">{it.label}</span>
                          <span className="font-semibold text-[#171717]">{'★'.repeat(r[it.id] || 0)}<span className="text-[#D8D4CC]">{'★'.repeat(5 - (r[it.id] || 0))}</span></span>
                        </li>
                      ))}
                    </ul>
                  );
                } else if (Array.isArray(v) && v.length) content = <span className="text-sm text-[#171717]">{v.join(' · ')}</span>;
                else if (typeof v === 'string' && v) content = <span className="text-sm text-[#171717] whitespace-pre-line">{v}</span>;
                else if (q.type === 'testimonial' && v && typeof v === 'object') {
                  const t = v as SurveyTestimonialAnswer;
                  content = (
                    <span className="text-sm text-[#171717]">
                      "{t.text}"
                      <span className={`block text-[11px] mt-1 ${t.allowPublic ? 'text-emerald-700' : muted}`}>
                        {t.allowPublic ? 'Autorizou usar na divulgação' : 'Não autorizou divulgação'}
                      </span>
                    </span>
                  );
                }
                return (
                  <div key={q.id} className="rounded-xl border border-[#EFECE6] p-3">
                    <dt className="text-xs font-medium text-[#6B6B6B]">{q.title}</dt>
                    <dd className="mt-1.5">{content}</dd>
                  </div>
                );
              })}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}

