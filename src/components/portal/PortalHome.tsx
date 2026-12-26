import React from 'react';
import { Briefcase, CheckCircle2, ChevronRight, FileText, MessageCircle, Sparkles, Star, Target, TrendingUp } from 'lucide-react';

export type PortalHomeTarget = 'work' | 'growth' | 'reports' | 'missions' | 'services' | 'contracts' | 'reviews';

interface Tile {
  id: PortalHomeTarget | 'whatsapp';
  title: string;
  text: string;
  icon: React.ReactNode;
  badge?: string;
  highlight?: boolean;
}

interface Props {
  firstName: string;
  agencyShortName: string;
  monthName: string;
  deliveriesThisMonth: number;
  reportsCount: number;
  latestReportPeriod?: string;
  pendingMissions: number;
  hasContracts: boolean;
  hasReviewTool: boolean;
  onOpen: (target: PortalHomeTarget) => void;
  onWhatsApp: () => void;
}

/**
 * Tela inicial da Área do Cliente: poucas palavras, cartões grandes e fáceis de tocar.
 * Pensada também para quem tem pouca familiaridade com aplicativos.
 */
export default function PortalHome(p: Props) {
  const tiles: Tile[] = [
    {
      id: 'work',
      title: `O que a ${p.agencyShortName} fez por você`,
      text: p.deliveriesThisMonth > 0 ? `${p.deliveriesThisMonth} entrega(s) em ${p.monthName}. Toque para ver cada uma.` : 'Veja cada postagem, foto e ajuste feito no seu perfil.',
      icon: <CheckCircle2 className="w-7 h-7" />,
      badge: p.deliveriesThisMonth > 0 ? String(p.deliveriesThisMonth) : undefined,
      highlight: true,
    },
    {
      id: 'growth',
      title: 'Seus resultados no Google',
      text: 'Quantas pessoas viram seu perfil, ligaram e pediram rota.',
      icon: <TrendingUp className="w-7 h-7" />,
    },
    {
      id: 'reports',
      title: 'Relatórios do mês',
      text: p.reportsCount > 0 ? `${p.reportsCount} relatório(s)${p.latestReportPeriod ? `. O último é de ${p.latestReportPeriod}` : ''}.` : 'O resumo de cada mês aparece aqui.',
      icon: <FileText className="w-7 h-7" />,
    },
    ...(p.hasReviewTool
      ? [{ id: 'reviews' as const, title: 'Pedir avaliações aos seus clientes', text: 'Mensagem pronta para o WhatsApp e cartaz com QR code.', icon: <Star className="w-7 h-7" /> }]
      : []),
    {
      id: 'missions',
      title: 'Seu plano de ação',
      text: p.pendingMissions > 0 ? `${p.pendingMissions} tarefa(s) esperando por você.` : 'As próximas etapas do trabalho, em ordem.',
      icon: <Target className="w-7 h-7" />,
      badge: p.pendingMissions > 0 ? String(p.pendingMissions) : undefined,
    },
    {
      id: 'services',
      title: 'Pedir um novo serviço',
      text: 'Site, artes, campanhas e mais. É só escolher.',
      icon: <Sparkles className="w-7 h-7" />,
    },
    ...(p.hasContracts ? [{ id: 'contracts' as const, title: 'Seu contrato', text: 'Veja o que está combinado e baixe a cópia.', icon: <Briefcase className="w-7 h-7" /> }] : []),
  ];

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">Olá, {p.firstName}!</h2>
        <p className="text-base text-[#8FAEA2]">Aqui você acompanha tudo o que a {p.agencyShortName} faz pelo seu negócio. Toque em um cartão para abrir.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {tiles.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => p.onOpen(t.id as PortalHomeTarget)}
            className={`group w-full text-left rounded-2xl border p-5 min-h-[104px] flex items-center gap-4 transition-all cursor-pointer hover:shadow-md focus:outline-none focus-visible:ring-4 focus-visible:ring-[#DFC498]/50 ${
              t.highlight ? 'border-[#DFC498]/60 bg-[#DFC498]/10' : 'border-[#17473A] bg-[#0A261E] hover:border-[#DFC498]/50'
            }`}
          >
            <span className="relative w-14 h-14 shrink-0 rounded-2xl bg-[#DFC498]/15 border border-[#DFC498]/30 text-[#DFC498] flex items-center justify-center">
              {t.icon}
              {t.badge && (
                <span className="absolute -top-1.5 -right-1.5 min-w-6 h-6 px-1.5 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">
                  {t.badge}
                </span>
              )}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-base sm:text-lg font-bold text-white leading-snug">{t.title}</span>
              <span className="block text-sm text-[#8FAEA2] mt-0.5 leading-snug">{t.text}</span>
            </span>
            <ChevronRight className="w-6 h-6 text-[#8FAEA2] group-hover:text-[#DFC498] shrink-0" />
          </button>
        ))}

        <button
          type="button"
          onClick={p.onWhatsApp}
          className="w-full text-left rounded-2xl border border-emerald-600/40 bg-emerald-600/10 p-5 min-h-[104px] flex items-center gap-4 cursor-pointer hover:shadow-md focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/40"
        >
          <span className="w-14 h-14 shrink-0 rounded-2xl bg-emerald-600 text-white flex items-center justify-center">
            <MessageCircle className="w-7 h-7" />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-base sm:text-lg font-bold text-white leading-snug">Falar com a {p.agencyShortName}</span>
            <span className="block text-sm text-[#8FAEA2] mt-0.5 leading-snug">Ficou com dúvida? Chame no WhatsApp que a gente explica.</span>
          </span>
          <ChevronRight className="w-6 h-6 text-emerald-600 shrink-0" />
        </button>
      </div>
    </div>
  );
}
