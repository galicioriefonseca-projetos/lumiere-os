import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, CalendarDays, RefreshCw, Users, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import PWAInstallButton from '../PWAInstallButton';
import BrandLogo from '../brand/BrandLogo';
import { APP_INFO } from '../../config/appInfo';
import { checkAppVersionAndRefresh } from '../../lib/cacheControl';

interface AuthLayoutProps {
  children: React.ReactNode;
  showBackButton?: boolean;
  backTo?: string;
  backText?: string;
  onBackClick?: () => void;
  /** Título do painel da marca (desktop). Padrão: mensagem para salões. */
  heading?: React.ReactNode;
  subheading?: string;
  highlights?: { icon: React.ComponentType<{ className?: string }>; title: string; text: string }[];
}

/** O que o sistema faz hoje (sem números nem promessas inventadas). */
const HIGHLIGHTS = [
  { icon: CalendarDays, title: 'Agenda e confirmações', text: 'Agendamentos da equipe com confirmação pelo WhatsApp.' },
  { icon: Users, title: 'Clientes e CRM', text: 'Histórico de cada cliente e conversas em um só lugar.' },
  { icon: Wallet, title: 'Comandas e financeiro', text: 'Caixa, comissões e metas acompanhados no dia a dia.' },
];

export default function AuthLayout({
  children,
  showBackButton = false,
  backTo = '/',
  backText = 'Voltar para a página inicial',
  onBackClick,
  heading,
  subheading,
  highlights = HIGHLIGHTS,
}: AuthLayoutProps) {
  const [isSyncing, setIsSyncing] = useState(false);

  const handleSyncUpdate = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    toast.info('Buscando a versão mais recente...', {
      description: 'O app será recarregado com a atualização.',
    });
    try {
      await checkAppVersionAndRefresh({ force: true });
    } catch (error) {
      console.error('[AuthLayout] Falha ao sincronizar atualização:', error);
      toast.error('Não foi possível atualizar agora. Tente novamente.');
      setIsSyncing(false);
    }
  };

  const backClass =
    'inline-flex items-center gap-1.5 text-xs font-medium text-[#6B6B6B] hover:text-[#171717] transition-colors';
  const back = showBackButton ? (
    onBackClick ? (
      <button type="button" onClick={onBackClick} className={backClass}>
        <ArrowLeft className="w-3.5 h-3.5 text-[#B89B5E]" />
        {backText}
      </button>
    ) : (
      <Link to={backTo} className={backClass}>
        <ArrowLeft className="w-3.5 h-3.5 text-[#B89B5E]" />
        {backText}
      </Link>
    )
  ) : null;

  return (
    <div className="min-h-dvh bg-[#F6F5F2] text-[#171717] font-sans lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Painel da marca (desktop) */}
      {/* Cores via style: o index.css força fundos escuros (bg-[#0…]) e text-white para o tema claro. */}
      <aside
        className="relative hidden lg:flex flex-col justify-between overflow-hidden p-12"
        style={{ backgroundColor: '#0B0B0B', color: '#FFFFFF' }}
      >
        <div className="absolute -top-40 -left-32 w-[36rem] h-[36rem] rounded-full bg-[radial-gradient(circle,_rgba(201,164,92,0.28)_0%,_transparent_65%)] pointer-events-none" />
        <div className="absolute -bottom-48 -right-40 w-[32rem] h-[32rem] rounded-full bg-[radial-gradient(circle,_rgba(201,164,92,0.14)_0%,_transparent_65%)] pointer-events-none" />

        <Link to="/" className="relative w-fit" aria-label="LumièreOS — página inicial">
          <BrandLogo tone="dark" size="md" />
        </Link>

        <div className="relative space-y-8 max-w-md">
          <div className="space-y-3">
            <h1 className="text-3xl xl:text-4xl font-semibold leading-tight">
              {heading ?? (
                <>
                  A gestão do seu salão, <span className="text-[#C9A45C]">em um só lugar.</span>
                </>
              )}
            </h1>
            <p className="text-sm text-[#BDB7AA] leading-relaxed">
              {subheading ?? 'Feito para salões de beleza, barbearias, clínicas de estética e spas.'}
            </p>
          </div>
          <ul className="space-y-4">
            {highlights.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-3">
                <span className="w-9 h-9 rounded-xl bg-[#C9A45C]/10 border border-[#C9A45C]/25 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-[#C9A45C]" />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs text-[#9E9889]">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-[11px] text-[#77746D]">LumièreOS © {new Date().getFullYear()}</p>
      </aside>

      {/* Formulário */}
      <div className="min-h-dvh flex flex-col px-5 sm:px-8 py-6 lg:py-10">
        <header className="flex items-center justify-between gap-4">
          <Link to="/" className="lg:hidden" aria-label="LumièreOS — página inicial">
            <BrandLogo size="sm" />
          </Link>
          <div className="ml-auto">{back}</div>
        </header>

        <main className="flex-1 flex items-center justify-center py-8">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md"
          >
            {children}
          </motion.div>
        </main>

        <footer className="w-full max-w-md mx-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[11px] text-[#77746D]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Versão {APP_INFO.version}
          </span>
          <button
            type="button"
            onClick={handleSyncUpdate}
            disabled={isSyncing}
            className="inline-flex items-center gap-1 hover:text-[#171717] transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Atualizando...' : 'Atualizar app'}
          </button>
          <PWAInstallButton variant="link" />
        </footer>
      </div>
    </div>
  );
}
