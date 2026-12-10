import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Heart, Loader2, MessageSquareQuote, Send, Star } from 'lucide-react';
import { toast } from 'sonner';
import type { ClientSurvey, SurveyAnswers, SurveyQuestion, SurveyTestimonialAnswer } from '@/lib/clientSurvey';

interface Props {
  survey: ClientSurvey;
  agencyName: string;
  agencyReviewUrl?: string;
  isPreview?: boolean;
  getIdToken: () => Promise<string>;
  onAnswered: (survey: ClientSurvey) => void;
}

const card = 'rounded-2xl border border-[#E5E2DC] bg-white';
const muted = 'text-[#6B6B6B]';
const darkBtn = { backgroundColor: '#171717', color: '#FFFFFF' } as const;

function isAnswered(q: SurveyQuestion, v: SurveyAnswers[string] | undefined): boolean {
  if (v === undefined || v === null) return false;
  if (q.type === 'rating') return Object.keys(v as Record<string, number>).length >= (q.items || []).length;
  if (q.type === 'multi') return (v as string[]).length > 0;
  if (q.type === 'text') return String(v).trim().length > 0;
  if (q.type === 'testimonial') return Boolean((v as SurveyTestimonialAnswer).text?.trim());
  return true;
}

function npsColor(n: number, selected: boolean) {
  if (!selected) return 'border-[#E5E2DC] bg-white text-[#44423E] hover:border-[#B89B5E]';
  if (n >= 9) return 'border-emerald-500 bg-emerald-500';
  if (n >= 7) return 'border-amber-400 bg-amber-400';
  return 'border-red-400 bg-red-400';
}

function QuestionInput({ q, value, onChange }: { q: SurveyQuestion; value: SurveyAnswers[string] | undefined; onChange: (v: SurveyAnswers[string]) => void }) {
  if (q.type === 'nps') {
    return (
      <div>
        <div className="grid grid-cols-6 sm:grid-cols-11 gap-1.5">
          {Array.from({ length: 11 }, (_, n) => (
            <button
              key={n}
              type="button"
              onClick={() => onChange(n)}
              className={`h-11 rounded-xl border text-sm font-semibold transition-colors ${npsColor(n, value === n)}`}
              style={value === n ? { color: '#FFFFFF' } : undefined}
              aria-pressed={value === n}
            >
              {n}
            </button>
          ))}
        </div>
        <div className={`mt-2 flex justify-between text-[11px] ${muted}`}>
          <span>Não indicaria</span>
          <span>Indicaria com certeza</span>
        </div>
      </div>
    );
  }
  if (q.type === 'rating') {
    const current = (value as Record<string, number>) || {};
    return (
      <div className="space-y-3">
        {(q.items || []).map((item) => (
          <div key={item.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-xl border border-[#EFECE6] bg-[#FCFBF9] px-3 py-2.5">
            <span className="text-sm text-[#171717]">{item.label}</span>
            <div className="flex gap-1" role="radiogroup" aria-label={item.label}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => onChange({ ...current, [item.id]: n })} aria-label={`${n} de 5`} className="p-1">
                  <Star className={`w-6 h-6 ${n <= (current[item.id] || 0) ? 'fill-[#C9A45C] text-[#C9A45C]' : 'text-[#D8D4CC]'}`} />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (q.type === 'single' || q.type === 'multi') {
    const selected = q.type === 'multi' ? ((value as string[]) || []) : value ? [value as string] : [];
    const toggle = (opt: string) => {
      if (q.type === 'single') return onChange(opt);
      const none = opt.startsWith('Nenhum') || opt.startsWith('Ainda não');
      let next = selected.includes(opt) ? selected.filter((o) => o !== opt) : [...selected, opt];
      // "Nenhum" exclui as outras opções e vice-versa
      next = none ? (next.includes(opt) ? [opt] : []) : next.filter((o) => !(o.startsWith('Nenhum') || o.startsWith('Ainda não')));
      onChange(next);
    };
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {(q.options || []).map((opt) => {
          const on = selected.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => toggle(opt)}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-3 text-left text-sm transition-colors ${
                on ? 'border-[#B89B5E] bg-[#F6F1E6] text-[#171717]' : 'border-[#E5E2DC] bg-white text-[#44423E] hover:border-[#B89B5E]/60'
              }`}
            >
              <span className={`w-5 h-5 shrink-0 ${q.type === 'single' ? 'rounded-full' : 'rounded-md'} border flex items-center justify-center ${on ? 'border-[#8A6D36] bg-[#8A6D36]' : 'border-[#CFCAC0]'}`}>
                {on && <Check className="w-3.5 h-3.5" style={{ color: '#FFFFFF' }} />}
              </span>
              {opt}
            </button>
          );
        })}
      </div>
    );
  }
  if (q.type === 'testimonial') {
    const t = (value as SurveyTestimonialAnswer) || { text: '', allowPublic: false };
    return (
      <div className="space-y-3">
        <textarea
          rows={4}
          value={t.text}
          maxLength={1200}
          onChange={(e) => onChange({ ...t, text: e.target.value })}
          placeholder="Conte como está sendo a parceria…"
          className="w-full rounded-xl border border-[#D8D4CC] bg-[#FAF9F7] p-3 text-sm text-[#171717] focus:border-[#B89B5E] focus:bg-white focus:outline-none"
        />
        <label className="flex items-start gap-2.5 text-sm text-[#44423E] cursor-pointer">
          <input type="checkbox" checked={t.allowPublic} onChange={(e) => onChange({ ...t, allowPublic: e.target.checked })} className="mt-0.5 w-4 h-4 accent-[#8A6D36]" />
          Autorizo usar este depoimento, com o nome da minha empresa, na divulgação da agência.
        </label>
      </div>
    );
  }
  return (
    <textarea
      rows={4}
      value={(value as string) || ''}
      maxLength={2000}
      onChange={(e) => onChange(e.target.value)}
      placeholder="Escreva aqui…"
      className="w-full rounded-xl border border-[#D8D4CC] bg-[#FAF9F7] p-3 text-sm text-[#171717] focus:border-[#B89B5E] focus:bg-white focus:outline-none"
    />
  );
}

export default function ClientSurveyPanel({ survey, agencyName, agencyReviewUrl, isPreview, getIdToken, onAnswered }: Props) {
  const questions = survey.questions || [];
  const [step, setStep] = useState(-1); // -1 = abertura
  const [answers, setAnswers] = useState<SurveyAnswers>({});
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ nps: number | null } | null>(null);

  const q = step >= 0 ? questions[step] : null;
  const progress = step < 0 ? 0 : Math.round(((step + 1) / questions.length) * 100);
  const canNext = !q || !q.required || isAnswered(q, answers[q.id]);
  const isLast = step === questions.length - 1;

  const answeredDate = useMemo(
    () => (survey.answeredAt ? new Date(survey.answeredAt).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }) : ''),
    [survey.answeredAt]
  );

  const submit = async () => {
    if (isPreview) {
      toast.info('Pré-visualização: só o cliente pode responder a pesquisa.');
      return;
    }
    setSending(true);
    try {
      const res = await fetch(`/api/client-portal/surveys/${encodeURIComponent(survey.id)}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getIdToken()}` },
        body: JSON.stringify({ salonId: survey.salonId, answers }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Não foi possível enviar. Tente de novo.');
      setDone({ nps: body.summary?.nps ?? null });
      onAnswered({ ...survey, status: 'answered', answers, summary: body.summary, answeredAt: Date.now() });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao enviar.');
    } finally {
      setSending(false);
    }
  };

  // Agradecimento logo após responder (ou pesquisa já respondida)
  if (done || survey.status === 'answered') {
    const nps = done?.nps ?? survey.summary?.nps ?? null;
    const promoter = nps !== null && nps >= 9;
    return (
      <div className={`${card} p-6 sm:p-10 text-center`} style={{ background: 'linear-gradient(160deg,#FFFFFF,#FBF8F1)' }}>
        <div className="w-14 h-14 rounded-2xl bg-[#F6F1E6] border border-[#E9DCC0] flex items-center justify-center mx-auto">
          <Heart className="w-7 h-7 text-[#8A6D36]" />
        </div>
        <h3 className="mt-4 text-xl font-semibold text-[#171717]">Obrigado pela sua opinião!</h3>
        <p className={`mt-1 text-sm ${muted} max-w-md mx-auto`}>
          {done
            ? `Suas respostas já chegaram para a equipe da ${agencyName}. Vamos usar cada uma delas para melhorar o trabalho para você.`
            : `Você respondeu "${survey.title}" em ${answeredDate}.`}
        </p>
        {promoter && agencyReviewUrl && (
          <div className="mt-6 rounded-2xl border border-[#E9DCC0] bg-white p-5 max-w-md mx-auto">
            <p className="text-sm font-semibold text-[#171717]">Que bom que você indicaria a gente!</p>
            <p className={`mt-1 text-xs ${muted}`}>Se puder, deixe essa opinião no Google também. Ajuda muito outros empresários a nos encontrarem.</p>
            <a
              href={agencyReviewUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
              style={darkBtn}
            >
              <Star className="w-4 h-4" /> Avaliar a {agencyName} no Google
            </a>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="h-1.5 bg-[#F1EEE8]">
        <div className="h-full transition-all duration-300" style={{ width: `${progress}%`, background: 'linear-gradient(90deg,#C9A45C,#8A6D36)' }} />
      </div>

      <div className="p-5 sm:p-8">
        {isPreview && (
          <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Pré-visualização da agência: você vê a pesquisa como o cliente, mas não pode responder por ele.
          </p>
        )}

        {step < 0 ? (
          <div className="text-center py-4 sm:py-8">
            <div className="w-14 h-14 rounded-2xl bg-[#F6F1E6] border border-[#E9DCC0] flex items-center justify-center mx-auto">
              <MessageSquareQuote className="w-7 h-7 text-[#8A6D36]" />
            </div>
            <h3 className="mt-4 text-xl sm:text-2xl font-semibold text-[#171717]">{survey.title}</h3>
            <p className={`mt-2 text-sm ${muted} max-w-lg mx-auto leading-relaxed`}>{survey.intro}</p>
            <p className={`mt-1 text-xs ${muted}`}>{questions.length} perguntas · uma por tela</p>
            <button type="button" onClick={() => setStep(0)} className="mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold" style={darkBtn}>
              Começar <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          q && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8A6D36]">
                Pergunta {step + 1} de {questions.length}
                {q.section === 'briefing' ? ' · Próximos meses' : q.section === 'growth' ? ' · Para crescer juntos' : ''}
              </p>
              <h3 className="mt-1.5 text-lg sm:text-xl font-semibold text-[#171717] leading-snug">
                {q.title}
                {!q.required && <span className={`ml-2 text-xs font-normal ${muted}`}>(opcional)</span>}
              </h3>
              {q.help && <p className={`mt-1 text-xs ${muted}`}>{q.help}</p>}
              <div className="mt-5">
                <QuestionInput
                  q={q}
                  value={answers[q.id]}
                  onChange={(v) =>
                    setAnswers((prev) => ({
                      ...prev,
                      // Estrelas: junta com o que já foi marcado (cliques rápidos não se perdem)
                      [q.id]: q.type === 'rating' ? { ...((prev[q.id] as Record<string, number>) || {}), ...(v as Record<string, number>) } : v,
                    }))
                  }
                />
              </div>

              <div className="mt-8 flex items-center justify-between gap-3">
                <button type="button" onClick={() => setStep((s) => s - 1)} className={`inline-flex items-center gap-1.5 text-sm ${muted} hover:text-[#171717]`}>
                  <ArrowLeft className="w-4 h-4" /> Voltar
                </button>
                {isLast ? (
                  <button
                    type="button"
                    onClick={submit}
                    disabled={!canNext || sending}
                    className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-40"
                    style={darkBtn}
                  >
                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Enviar respostas
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStep((s) => s + 1)}
                    disabled={!canNext}
                    className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-40"
                    style={darkBtn}
                  >
                    {q.required || isAnswered(q, answers[q.id]) ? 'Próxima' : 'Pular'} <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
