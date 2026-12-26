import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Bell, BellRing, CheckCircle2, Clock, Copy, ExternalLink, Globe, Instagram, MapPin, MessageCircle, Printer, Sparkles, Star } from 'lucide-react';
import { registerPushNotificationsDetailed } from '@/lib/pushNotifications';
import { toast } from 'sonner';
import type { ClientDeliverable } from '../../types';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const CATEGORY: Record<string, { label: string; icon: React.ReactNode }> = {
  google_meu_negocio: { label: 'Perfil no Google', icon: <MapPin className="w-3.5 h-3.5" /> },
  site_landing_page: { label: 'Site', icon: <Globe className="w-3.5 h-3.5" /> },
  instagram: { label: 'Redes sociais', icon: <Instagram className="w-3.5 h-3.5" /> },
  geral: { label: 'Outras entregas', icon: <Sparkles className="w-3.5 h-3.5" /> },
};

const localYmd = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const monthLabel = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[(m || 1) - 1]} de ${y}`;
};

const formatDay = (ymd: string) => {
  const [, m, d] = ymd.split('-');
  return `${d}/${m}`;
};

/** "O que a agência fez por você": entregas concluídas do mês, próximas e meses anteriores. */
export function AgencyWorkLogCard({ deliverables, agencyName, googleProfileUrl }: { deliverables: ClientDeliverable[]; agencyName: string; googleProfileUrl?: string }) {
  const [openMonth, setOpenMonth] = useState<string | null>(null);
  const today = localYmd();
  const currentMonth = today.slice(0, 7);

  const { thisMonth, upcoming, pastMonths } = useMemo(() => {
    // Feito = concluído com data até hoje; concluído com data futura = programado
    const done = deliverables
      .filter((d) => d.status === 'completed' && /^\d{4}-\d{2}-\d{2}$/.test(d.dueDate || '') && d.dueDate <= today)
      .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    const byMonth = new Map<string, ClientDeliverable[]>();
    done.forEach((d) => {
      const key = d.dueDate.slice(0, 7);
      if (key > currentMonth) return;
      byMonth.set(key, [...(byMonth.get(key) || []), d]);
    });
    return {
      thisMonth: byMonth.get(currentMonth) || [],
      upcoming: deliverables
        // Programados ficam escondidos até o dia; aqui só o que ainda vai ser feito
        .filter((d) => d.status !== 'completed' && (d.dueDate || '') >= today)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 8),
      pastMonths: [...byMonth.entries()].filter(([k]) => k !== currentMonth).slice(0, 6),
    };
  }, [deliverables, currentMonth, today]);

  if (thisMonth.length === 0 && upcoming.length === 0 && pastMonths.length === 0) return null;

  const grouped = Object.entries(
    thisMonth.reduce<Record<string, ClientDeliverable[]>>((acc, d) => {
      (acc[d.category] = acc[d.category] || []).push(d);
      return acc;
    }, {})
  );

  /** Mesma entrega em vários dias vira uma linha só, com as datas. */
  const renderGrouped = (list: ClientDeliverable[]) => {
    const map = new Map<string, ClientDeliverable[]>();
    list.forEach((d) => map.set(d.title, [...(map.get(d.title) || []), d]));
    return [...map.entries()].map(([title, ds]) => {
      if (ds.length === 1) return renderItem(ds[0]);
      const dates = ds.map((d) => formatDay(d.dueDate)).sort((a, b) => a.split('/').reverse().join().localeCompare(b.split('/').reverse().join()));
      return (
        <li key={title} className="flex items-start gap-2 text-xs">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0" />
          <span className="flex-1 min-w-0">
            <span className="text-white">{title}</span> <span className="text-[#DFC498] font-semibold">× {ds.length}</span>
            <span className="block text-[10px] text-[#8FAEA2] font-mono">{dates.join(' · ')}</span>
          </span>
        </li>
      );
    });
  };

  const renderItem = (d: ClientDeliverable) => (
    <li key={d.id} className="flex items-start gap-2 text-xs">
      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0" />
      <span className="flex-1 min-w-0">
        <span className="text-white">{d.title}</span>
        {d.notes && <span className="block text-[#8FAEA2]">{d.notes}</span>}
      </span>
      <span className="text-[10px] text-[#8FAEA2] font-mono shrink-0">{formatDay(d.dueDate)}</span>
      {d.deliverableUrl && (
        <a href={d.deliverableUrl} target="_blank" rel="noopener noreferrer" className="text-[#DFC498] shrink-0" aria-label="Ver entrega">
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      )}
    </li>
  );

  return (
    <section className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white">O que a {agencyName} fez por você em {MONTHS[Number(currentMonth.slice(5)) - 1]}</h3>
          <p className="text-xs text-[#8FAEA2]">Muita coisa acontece nos bastidores. Aqui você vê cada entrega.</p>
        </div>
        <span className="shrink-0 text-center bg-[#DFC498]/10 border border-[#DFC498]/30 rounded-xl px-3 py-1.5">
          <span className="block text-lg font-bold text-[#DFC498] leading-none">{thisMonth.length}</span>
          <span className="block text-[10px] text-[#DFC498]/80">entrega{thisMonth.length === 1 ? '' : 's'}</span>
        </span>
      </div>

      {thisMonth.length === 0 ? (
        <p className="text-xs text-[#8FAEA2]">As entregas deste mês vão aparecendo aqui conforme forem concluídas.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {grouped.map(([cat, items]) => (
            <div key={cat} className="rounded-xl border border-white/10 bg-black/20 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#DFC498]">
                {(CATEGORY[cat] || CATEGORY.geral).icon} {(CATEGORY[cat] || CATEGORY.geral).label}
                <span className="text-[#8FAEA2] font-normal normal-case">({items.length})</span>
              </div>
              <ul className="space-y-1.5">{renderGrouped(items)}</ul>
            </div>
          ))}
        </div>
      )}

      {googleProfileUrl && (
        <a
          href={googleProfileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFC498]/40 text-[#DFC498] hover:bg-[#DFC498]/10 text-xs font-semibold px-3 h-9"
        >
          <MapPin className="w-3.5 h-3.5" /> Conferir no meu perfil do Google
        </a>
      )}

      {upcoming.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#8FAEA2]">Próximas entregas</div>
          <ul className="space-y-1">
            {upcoming.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-xs text-white">
                <Clock className="w-3.5 h-3.5 text-[#DFC498] shrink-0" />
                <span className="flex-1 min-w-0 truncate">{d.title}</span>
                <span className="text-[10px] text-[#8FAEA2] font-mono">{formatDay(d.dueDate)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {pastMonths.length > 0 && (
        <div className="space-y-1.5 border-t border-white/5 pt-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#8FAEA2]">Meses anteriores</div>
          <div className="flex flex-wrap gap-2">
            {pastMonths.map(([key, items]) => (
              <button
                key={key}
                type="button"
                onClick={() => setOpenMonth(openMonth === key ? null : key)}
                className={`text-[11px] px-2.5 py-1 rounded-full border cursor-pointer ${
                  openMonth === key ? 'border-[#DFC498] text-[#DFC498]' : 'border-white/10 text-[#8FAEA2] hover:text-white'
                }`}
              >
                {monthLabel(key)}: {items.length}
              </button>
            ))}
          </div>
          {openMonth && <ul className="space-y-1.5 pt-1">{renderGrouped(pastMonths.find(([k]) => k === openMonth)?.[1] || [])}</ul>}
        </div>
      )}
    </section>
  );
}

/** Ferramenta para o cliente pedir avaliações no Google aos clientes dele. */
export function ReviewRequestCard({ googleReviewUrl, businessName }: { googleReviewUrl?: string; businessName: string }) {
  const [qr, setQr] = useState('');
  const defaultMessage = `Olá! Obrigado pela preferência aqui na ${businessName}. Sua opinião ajuda muito quem ainda não nos conhece. Pode deixar sua avaliação no Google? Leva menos de 1 minuto: ${googleReviewUrl}`;
  const [message, setMessage] = useState(defaultMessage);

  useEffect(() => {
    if (!googleReviewUrl) return;
    setMessage(defaultMessage);
    QRCode.toDataURL(googleReviewUrl, { width: 480, margin: 1 }).then(setQr).catch(() => setQr(''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleReviewUrl, businessName]);

  if (!googleReviewUrl) return null;

  const copy = async (text: string, ok: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(ok);
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie.');
    }
  };

  const printQr = () => {
    const w = window.open('', '_blank');
    if (!w || !qr) return;
    const safeName = businessName.replace(/[<>&"]/g, '');
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Avalie a ${safeName} no Google</title>
<style>body{font-family:Arial,sans-serif;text-align:center;padding:40px;color:#101B35}h1{font-size:28px;margin:0 0 8px}p{font-size:16px;margin:0 0 24px}img{width:320px;height:320px}.s{font-size:40px;color:#F5B400;letter-spacing:6px}</style></head>
<body><div class="s">★★★★★</div><h1>Gostou do atendimento?</h1><p>Aponte a câmera do celular e avalie a ${safeName} no Google</p><img src="${qr}" alt="QR code para avaliar no Google"><p style="margin-top:24px">Obrigado!</p>
<script>window.onload=function(){window.print()}</script></body></html>`);
    w.document.close();
  };

  return (
    <section className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-5 space-y-4">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 shrink-0 rounded-xl bg-[#F5B400]/10 border border-[#F5B400]/30 flex items-center justify-center">
          <Star className="w-5 h-5 text-[#F5B400]" />
        </span>
        <div>
          <h3 className="text-sm font-bold text-white">Peça avaliações no Google aos seus clientes</h3>
          <p className="text-xs text-[#8FAEA2]">
            Avaliações novas e frequentes ajudam quem procura no Google a confiar em você. O melhor momento para pedir é logo depois do atendimento.
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <div className="space-y-2">
          <label className="text-[11px] font-semibold uppercase tracking-wide text-[#8FAEA2]" htmlFor="review-message">
            Mensagem pronta (pode editar)
          </label>
          <textarea
            id="review-message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            className="w-full rounded-xl bg-black/30 border border-white/10 p-3 text-xs text-white focus:outline-none focus:border-[#DFC498]/60"
          />
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] hover:bg-[#1EBE5A] text-white text-xs font-semibold px-3 h-9"
            >
              <MessageCircle className="w-3.5 h-3.5" /> Enviar pelo WhatsApp
            </a>
            <button
              type="button"
              onClick={() => copy(message, 'Mensagem copiada.')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 hover:bg-white/5 text-white text-xs px-3 h-9 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> Copiar mensagem
            </button>
            <button
              type="button"
              onClick={() => copy(googleReviewUrl, 'Link copiado.')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 hover:bg-white/5 text-white text-xs px-3 h-9 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> Só o link
            </button>
          </div>
        </div>

        {qr && (
          <div className="flex flex-col items-center gap-2">
            <img src={qr} alt="QR code para avaliar no Google" className="w-32 h-32 rounded-xl bg-white p-1.5" />
            <button
              type="button"
              onClick={printQr}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFC498]/40 text-[#DFC498] hover:bg-[#DFC498]/10 text-xs px-3 h-8 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Imprimir para o balcão
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Convite para ativar o aviso no celular quando uma entrega é publicada. */
export function DeliveryPushOptInCard({ userId, agencyName, isPreview }: { userId: string; agencyName: string; isPreview?: boolean }) {
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'hidden'>('idle');
  const [hint, setHint] = useState('');

  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      if (localStorage.getItem('lumiere_portal_push_dismissed') === '1') setState('hidden');
      else if ('Notification' in window && Notification.permission === 'granted' && localStorage.getItem('lumiere_portal_push_on') === '1') setState('hidden');
    } catch {
      // armazenamento indisponível: mostra o cartão
    }
  }, []);

  if (state === 'hidden' || !userId) return null;

  const enable = async () => {
    if (isPreview) {
      toast.info('Na pré-visualização não dá para ativar. O cliente ativa no celular dele.');
      return;
    }
    setState('loading');
    setHint('');
    const result = await registerPushNotificationsDetailed('', userId);
    if (result.success) {
      try {
        localStorage.setItem('lumiere_portal_push_on', '1');
      } catch {
        // ignore
      }
      setState('done');
      toast.success('Pronto! Você vai receber um aviso no celular a cada publicação.');
      return;
    }
    setState('idle');
    setHint(
      result.permission === 'denied'
        ? 'As notificações estão bloqueadas neste aparelho. Libere nas configurações do navegador para este site e tente de novo.'
        : result.errorReason || 'Não foi possível ativar agora. Tente de novo mais tarde.'
    );
  };

  const dismiss = () => {
    try {
      localStorage.setItem('lumiere_portal_push_dismissed', '1');
    } catch {
      // ignore
    }
    setState('hidden');
  };

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIphone = /iPhone|iPad|iPod/i.test(ua);

  return (
    <section className="rounded-2xl border border-[#DFC498]/30 bg-[#DFC498]/5 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
      <span className="w-10 h-10 shrink-0 rounded-xl bg-[#DFC498]/10 border border-[#DFC498]/30 flex items-center justify-center">
        {state === 'done' ? <BellRing className="w-5 h-5 text-[#DFC498]" /> : <Bell className="w-5 h-5 text-[#DFC498]" />}
      </span>
      <div className="flex-1 min-w-0">
        <h3 className="text-sm font-bold text-white">
          {state === 'done' ? 'Avisos ativados neste aparelho' : 'Quer saber na hora quando sua postagem for publicada?'}
        </h3>
        <p className="text-xs text-[#8FAEA2]">
          {state === 'done'
            ? `A cada publicação da ${agencyName} no seu perfil, você recebe um aviso aqui.`
            : `Ative os avisos e receba uma notificação no celular sempre que a ${agencyName} publicar algo no seu perfil do Google.`}
        </p>
        {isIphone && state !== 'done' && (
          <p className="text-[11px] text-[#DFC498]/90 mt-1">
            No iPhone: toque em Compartilhar e em "Adicionar à Tela de Início", abra pelo ícone e ative aqui.
          </p>
        )}
        {hint && <p className="text-[11px] text-amber-300 mt-1">{hint}</p>}
      </div>
      {state !== 'done' && (
        <div className="flex gap-2 shrink-0">
          <button
            type="button"
            onClick={enable}
            disabled={state === 'loading'}
            className="rounded-xl bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs px-4 h-9 cursor-pointer disabled:opacity-60"
          >
            {state === 'loading' ? 'Ativando...' : 'Ativar avisos'}
          </button>
          <button type="button" onClick={dismiss} className="rounded-xl border border-white/10 text-[#8FAEA2] hover:text-white text-xs px-3 h-9 cursor-pointer">
            Agora não
          </button>
        </div>
      )}
    </section>
  );
}
