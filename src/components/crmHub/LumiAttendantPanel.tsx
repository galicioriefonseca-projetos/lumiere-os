import React, { useEffect, useRef, useState } from 'react';
import { Bot, CalendarCheck, MessageCircle, Send, ShieldCheck, UserRound, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { CrmSettings } from '@/types';
import {
  fetchLumiAttendantStats,
  simulateLumiAttendantApi,
  type LumiAttendantStats,
} from '@/services/crmService';

type AiConfig = CrmSettings['aiConfig'];

interface LumiAttendantPanelProps {
  salonId: string;
  aiConfig: AiConfig;
  onChange: (next: AiConfig) => void;
}

interface SimMessage {
  from: 'client' | 'salon';
  text: string;
  note?: string;
}

const SCHEDULE_OPTIONS: Array<{ value: NonNullable<AiConfig['autoReplySchedule']>; label: string; hint: string }> = [
  { value: 'always', label: 'O tempo todo', hint: 'A Lumi responde a qualquer hora; a equipe assume quando quiser.' },
  { value: 'outside_hours', label: 'Só fora do expediente', hint: 'Durante o expediente quem responde é a equipe.' },
  { value: 'inside_hours', label: 'Só no expediente', hint: 'À noite e nos dias fechados ninguém responde automaticamente.' },
];

const currency = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description: string }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-border bg-background p-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 accent-[#9F844A]" />
      <span>
        <span className="block text-xs font-semibold text-foreground">{label}</span>
        <span className="block text-[11px] text-muted-foreground mt-0.5">{description}</span>
      </span>
    </label>
  );
}

export default function LumiAttendantPanel({ salonId, aiConfig, onChange }: LumiAttendantPanelProps) {
  const [stats, setStats] = useState<LumiAttendantStats | null>(null);
  const [statsError, setStatsError] = useState('');
  const [simMessages, setSimMessages] = useState<SimMessage[]>([]);
  const [simInput, setSimInput] = useState('');
  const [simLoading, setSimLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const enabled = aiConfig.autoReplyEnabled === true;
  const schedule = aiConfig.autoReplySchedule || 'always';
  const mode = aiConfig.autoReplyMode === 'send' ? 'send' : 'approve';
  const canBook = aiConfig.autoScheduleViaWhatsapp !== false;
  const set = (patch: Partial<AiConfig>) => onChange({ ...aiConfig, ...patch });

  useEffect(() => {
    let alive = true;
    fetchLumiAttendantStats(salonId)
      .then((s) => alive && setStats(s))
      .catch((err: unknown) => alive && setStatsError(err instanceof Error ? err.message : 'Erro ao carregar.'));
    return () => {
      alive = false;
    };
  }, [salonId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [simMessages]);

  const sendSim = async () => {
    const text = simInput.trim();
    if (!text || simLoading) return;
    const history: SimMessage[] = [...simMessages, { from: 'client', text }];
    setSimMessages(history);
    setSimInput('');
    setSimLoading(true);
    try {
      const result = await simulateLumiAttendantApi({
        salonId,
        messages: history.slice(-20).map(({ from, text: t }) => ({ from, text: t })),
      });
      let note = '';
      if (result.outcome === 'booked' && result.booking) {
        note = `No WhatsApp real, isto viraria um agendamento: ${result.booking.serviceName || 'serviço'} em ${result.booking.date} às ${result.booking.time}${result.booking.professionalName ? ` com ${result.booking.professionalName}` : ''}. No teste nada é gravado.`;
      } else if (result.outcome === 'handoff') {
        note = `Passaria para a equipe${result.handoffReason ? `: ${result.handoffReason}` : ''}. Vocês receberiam um aviso.`;
      } else if (result.outcome === 'slot_taken') {
        note = 'O horário pedido estava ocupado; a Lumi ofereceu outros.';
      }
      setSimMessages((prev) => [...prev, { from: 'salon', text: result.reply || '(sem resposta)', note }]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Falha no teste.');
      setSimMessages(simMessages);
      setSimInput(text);
    } finally {
      setSimLoading(false);
    }
  };

  const c = stats?.counts;
  const answered = c ? c.replied + c.booked + c.slot_taken + c.handoff : 0;

  return (
    <div className="rounded-xl border border-[#9F844A]/40 bg-[#FBF8F1] p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-lg flex items-center justify-center" style={{ backgroundColor: '#171717', color: '#FFFFFF' }}>
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-[#171717]">Lumi Atendente no WhatsApp</h4>
            <p className="text-xs text-[#525252] max-w-xl">
              Escreve como a recepção: mensagens curtas, naturais, com o nome da cliente, usando só os serviços, preços e horários
              reais do salão. Reclamações, dúvidas de saúde, remarcações e o que ela não souber vão para a equipe, com aviso no celular.
            </p>
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-[#171717] cursor-pointer rounded-full border border-[#171717]/20 bg-white px-3 py-1.5">
          <input type="checkbox" checked={enabled} onChange={(e) => set({ autoReplyEnabled: e.target.checked })} className="accent-[#9F844A]" />
          {enabled ? 'Ligada' : 'Desligada'}
        </label>
      </div>

      {stats && !stats.whatsappConnected && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          O WhatsApp oficial (API da Meta) ainda não está conectado neste salão. Sem ele a Lumi não recebe nem envia mensagens —
          o teste abaixo funciona mesmo assim.
        </div>
      )}

      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#525252]">Como a resposta chega na cliente</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {([
            {
              value: 'approve',
              title: 'A Lumi escreve, a equipe envia',
              badge: 'Recomendado para começar',
              text: 'A resposta (e o horário, se for agendamento) aparece pronta no Inbox. A recepção confere, ajusta se quiser e envia com um toque, com o próprio nome. Atendimento 100% humano, sem digitar do zero.',
            },
            {
              value: 'send',
              title: 'A Lumi responde sozinha',
              badge: 'Bom para noite e fim de semana',
              text: 'A resposta vai direto para a cliente e o horário já entra na agenda. Na primeira mensagem ela se apresenta como assistente virtual do salão.',
            },
          ] as const).map((opt) => (
            <label key={opt.value} className={`rounded-lg border p-3 cursor-pointer bg-white ${mode === opt.value ? 'border-[#9F844A] ring-1 ring-[#9F844A]' : 'border-border'}`}>
              <span className="flex items-center gap-2">
                <input type="radio" name="lumi-mode" checked={mode === opt.value} onChange={() => set({ autoReplyMode: opt.value })} className="accent-[#9F844A]" />
                <span className="text-xs font-semibold text-[#171717]">{opt.title}</span>
              </span>
              <span className="mt-1 inline-block rounded-full bg-[#F3EEE2] px-2 py-0.5 text-[10px] font-medium text-[#8A6D2B]">{opt.badge}</span>
              <span className="block text-[11px] text-[#525252] mt-1.5">{opt.text}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#525252]">Quando responder</p>
          <div className="grid gap-2">
            {SCHEDULE_OPTIONS.map((opt) => (
              <label key={opt.value} className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer bg-white ${schedule === opt.value ? 'border-[#9F844A]' : 'border-border'}`}>
                <input type="radio" name="lumi-schedule" checked={schedule === opt.value} onChange={() => set({ autoReplySchedule: opt.value })} className="mt-0.5 accent-[#9F844A]" />
                <span>
                  <span className="block text-xs font-medium text-[#171717]">{opt.label}</span>
                  <span className="block text-[11px] text-[#525252]">{opt.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#525252]">O que ela pode fazer</p>
          <Toggle
            checked={canBook}
            onChange={(v) => set({ autoScheduleViaWhatsapp: v })}
            label="Agendar sozinha"
            description="Só marca depois que a cliente confirma serviço, dia e horário, e o sistema confere a agenda antes de gravar. Desligado, ela só tira dúvidas e passa o pedido para a equipe."
          />
          <Toggle
            checked={aiConfig.handoffOnHumanRequest !== false}
            onChange={(v) => set({ handoffOnHumanRequest: v })}
            label="Chamar a equipe quando a cliente pedir uma pessoa"
            description="Recomendado deixar ligado."
          />
          <Toggle
            checked={aiConfig.handoffOnPriceObjection !== false}
            onChange={(v) => set({ handoffOnPriceObjection: v })}
            label="Chamar a equipe quando pedirem desconto"
            description="A Lumi nunca inventa desconto; com isto ligado, a negociação fica com vocês."
          />
          <div className="flex items-start gap-2 rounded-lg bg-white border border-border p-2.5 text-[11px] text-[#525252]">
            <ShieldCheck className="h-3.5 w-3.5 mt-0.5 text-[#20A070] shrink-0" />
            Nunca inventa preço nem horário, nunca pede CPF ou cartão, não mente se perguntarem se é robô e para assim que alguém
            da equipe responde à mão. Cada resposta escrita usa 1 crédito da Lumi.
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
        <div className="lg:col-span-3 rounded-lg border border-border bg-white flex flex-col">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border">
            <p className="text-xs font-semibold text-[#171717]">Testar a Lumi</p>
            {simMessages.length > 0 && (
              <button type="button" className="text-[11px] text-[#525252] underline" onClick={() => setSimMessages([])}>
                Recomeçar
              </button>
            )}
          </div>
          <div className="h-64 overflow-y-auto p-3 space-y-2 bg-[#F5F5F4]">
            {simMessages.length === 0 && (
              <p className="text-[11px] text-[#525252] text-center pt-16">
                Escreva como se fosse uma cliente, por exemplo: “Oi, quanto custa a escova? Tem horário amanhã à tarde?”.
                <br />
                Nada é enviado nem gravado na agenda. Cada teste usa 1 crédito.
              </p>
            )}
            {simMessages.map((m, i) => (
              <div key={i} className={`flex ${m.from === 'client' ? 'justify-end' : 'justify-start'}`}>
                <div className="max-w-[85%] space-y-1">
                  <div
                    className="rounded-2xl px-3 py-2 text-xs whitespace-pre-wrap"
                    style={m.from === 'client' ? { backgroundColor: '#DCF8C6', color: '#171717' } : { backgroundColor: '#FFFFFF', color: '#171717', border: '1px solid #E5E5E5' }}
                  >
                    {m.text}
                  </div>
                  {m.from === 'salon' && mode === 'approve' && !m.note && <p className="text-[10px] text-[#8A6D2B] px-1">No modo aprovar, isto apareceria no Inbox para a equipe enviar.</p>}
                  {m.note && <p className="text-[10px] text-[#8A6D2B] px-1">{m.note}</p>}
                </div>
              </div>
            ))}
            {simLoading && <p className="text-[11px] text-[#525252]">A Lumi está digitando…</p>}
            <div ref={endRef} />
          </div>
          <form
            className="flex gap-2 p-2 border-t border-border"
            onSubmit={(e) => {
              e.preventDefault();
              void sendSim();
            }}
          >
            <Input value={simInput} onChange={(e) => setSimInput(e.target.value)} placeholder="Mensagem da cliente…" className="h-9 text-xs" maxLength={1000} />
            <Button type="submit" size="sm" disabled={simLoading || !simInput.trim()} style={{ backgroundColor: '#171717', color: '#FFFFFF' }}>
              <Send className="h-3.5 w-3.5" />
            </Button>
          </form>
          <p className="px-3 pb-2 text-[10px] text-[#737373]">O teste usa as configurações salvas. Mudou algo? Salve antes de testar.</p>
        </div>

        <div className="lg:col-span-2 rounded-lg border border-border bg-white p-3 space-y-2">
          <p className="text-xs font-semibold text-[#171717]">Resultados (últimos 30 dias)</p>
          {statsError && <p className="text-[11px] text-red-700">{statsError}</p>}
          {!stats && !statsError && <p className="text-[11px] text-[#525252]">Carregando…</p>}
          {stats && (
            <div className="grid grid-cols-2 gap-2">
              {[
                { icon: MessageCircle, label: 'Conversas atendidas', value: String(stats.conversations) },
                { icon: Send, label: mode === 'approve' ? 'Respostas escritas' : 'Respostas enviadas', value: String(answered + (c?.drafted || 0)) },
                { icon: CalendarCheck, label: 'Agendamentos feitos', value: String(c?.booked || 0) },
                { icon: Wallet, label: 'Valor agendado', value: currency(stats.bookedValue) },
                { icon: UserRound, label: 'Passadas para a equipe', value: String(c?.handoff || 0) },
                { icon: Bot, label: 'Créditos usados', value: String(stats.credits) },
              ].map(({ icon: Icon, label, value }) => (
                <div key={label} className="rounded-lg bg-[#F5F5F4] p-2">
                  <Icon className="h-3.5 w-3.5 text-[#8A6D2B]" />
                  <p className="text-sm font-semibold text-[#171717] mt-1">{value}</p>
                  <p className="text-[10px] text-[#525252]">{label}</p>
                </div>
              ))}
            </div>
          )}
          {stats && (c?.no_credits || 0) > 0 && (
            <p className="text-[11px] text-amber-800">
              {c?.no_credits} mensagem(ns) ficaram sem resposta automática por falta de créditos.
            </p>
          )}
          <p className="text-[10px] text-[#737373]">“Valor agendado” soma o preço de tabela dos serviços marcados pela Lumi; não é faturamento confirmado.</p>
        </div>
      </div>
    </div>
  );
}
