import React, { useEffect, useState } from 'react';
import { CalendarCheck, Send, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { CrmConversation } from '@/types';
import { lumiDraftActionApi } from '@/services/crmService';
import { formatDayLabel } from '@/lib/lumiAttendant';

interface LumiDraftCardProps {
  salonId: string;
  conversation: CrmConversation;
}

/** Resposta que a Lumi escreveu: a recepção confere, ajusta e envia com o próprio nome. */
export default function LumiDraftCard({ salonId, conversation }: LumiDraftCardProps) {
  const draft = conversation.lumiDraft;
  const [text, setText] = useState(draft?.text || '');
  const [book, setBook] = useState(true);
  const [busy, setBusy] = useState<'send' | 'discard' | null>(null);

  useEffect(() => {
    setText(draft?.text || '');
    setBook(true);
  }, [draft?.createdAt, draft?.text]);

  if (!draft) return null;

  const act = async (action: 'send' | 'discard') => {
    setBusy(action);
    try {
      const res = await lumiDraftActionApi({
        salonId,
        conversationId: conversation.id,
        action,
        text: action === 'send' ? text : undefined,
        book: action === 'send' ? Boolean(draft.booking) && book : undefined,
      });
      if (action === 'send') toast.success(res.appointmentId ? 'Enviado e agendado.' : 'Mensagem enviada.');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível concluir.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-3 mb-2 rounded-xl border border-[#9F844A]/50 bg-[#FBF8F1] p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#171717]">
          <Sparkles className="h-3.5 w-3.5 text-[#9F844A]" />
          A Lumi escreveu esta resposta. Confira e envie.
        </p>
        <button type="button" onClick={() => act('discard')} disabled={!!busy} className="text-[11px] text-[#525252] hover:underline inline-flex items-center gap-1">
          <X className="h-3 w-3" /> Descartar
        </button>
      </div>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} className="text-xs bg-white" />
      {draft.booking && (
        <label className="flex items-start gap-2 rounded-lg bg-white border border-border p-2 text-[11px] text-[#171717] cursor-pointer">
          <input type="checkbox" checked={book} onChange={(e) => setBook(e.target.checked)} className="mt-0.5 accent-[#9F844A]" />
          <span>
            <span className="inline-flex items-center gap-1 font-semibold">
              <CalendarCheck className="h-3.5 w-3.5 text-[#20A070]" /> Agendar junto
            </span>
            <span className="block text-[#525252]">
              {draft.booking.serviceName} · {formatDayLabel(draft.booking.date)} às {draft.booking.time} com {draft.booking.professionalName}
              {draft.booking.clientName ? ` · ${draft.booking.clientName}` : ''}. A agenda é conferida de novo na hora de enviar.
            </span>
          </span>
        </label>
      )}
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          disabled={!!busy || !text.trim()}
          onClick={() => act('send')}
          style={{ backgroundColor: '#171717', color: '#FFFFFF' }}
          className="gap-1.5"
        >
          <Send className="h-3.5 w-3.5" />
          {busy === 'send' ? 'Enviando…' : draft.booking && book ? 'Enviar e agendar' : 'Enviar'}
        </Button>
      </div>
    </div>
  );
}
