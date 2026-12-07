import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  ArrowRight,
  BarChart3,
  Bot,
  Building2,
  CalendarCheck2,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Menu,
  MessageSquare,
  Package,
  PhoneCall,
  Play,
  Scissors,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  UserCheck,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import PWAInstallButton from '../components/PWAInstallButton';
import { LumiMascotAvatar } from '../components/lumi/LumiMascotAvatar';
import { useAuth } from '../contexts/AuthContext';
import { DEMO_SALON_ID, isDemoEmailAddress } from '../lib/seedTutorialSalon';

type BillingCycle = 'MONTHLY' | 'SEMIANNUALLY' | 'YEARLY';
type ShowcaseTabId = 'agenda' | 'financeiro' | 'comissoes' | 'crm';

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

interface Plan {
  id: string;
  name: string;
  description: string;
  monthlyPrice: number;
  highlight?: boolean;
  label?: string;
  idealFor: string;
  capacityLabel: string;
  features: string[];
}

interface ShowcaseTab {
  id: ShowcaseTabId;
  label: string;
  eyebrow: string;
  headline: string;
  description: string;
}

interface SegmentConfig {
  id: string;
  title: string;
  subtitle: string;
  icon: LucideIcon;
  recommendedPlan: string;
  highlight: string;
  deliverables: string[];
}

interface LumiInsightItem {
  id: string;
  icon: LucideIcon;
  category: string;
  title: string;
  description: string;
  actionText: string;
  lumiQuote: string;
  mood: 'strategic' | 'happy' | 'alert' | 'celebrating';
}

const plans: Plan[] = [
  {
    id: 'essential',
    name: 'Essencial',
    description: 'Para organizar a agenda diária, histórico de clientes e entradas do caixa.',
    monthlyPrice: 197,
    idealFor: 'Profissionais autônomos e studios iniciantes',
    capacityLabel: 'Até 5 profissionais',
    features: [
      'Agenda por profissional e controle de horários',
      'Cadastro de clientes com histórico de visitas',
      'Catálogo de serviços e produtos de revenda',
      'Controle financeiro de entradas, saídas e caixa',
      'Comandas rápidas de atendimento',
      'Painel operacional em tempo real',
    ],
  },
  {
    id: 'professional',
    name: 'Gestão',
    description: 'Para estruturar processos, calcular comissões sem erro e acompanhar metas.',
    monthlyPrice: 397,
    label: 'Mais escolhido',
    highlight: true,
    idealFor: 'Salões, barbearias e clínicas com equipe ativa',
    capacityLabel: 'Até 15 profissionais',
    features: [
      'Tudo do Plano Essencial',
      'Cálculo automático de comissões e repasses',
      'Controle de pacotes de sessões e cabines/recursos',
      'Estoque integrado com alerta de reposição',
      'Metas individuais, ranking e checklists diários',
      'DRE gerencial, contas a pagar/receber e CRM',
    ],
  },
  {
    id: 'performance_plus',
    name: 'Performance',
    description: 'Operação completa com Lumi IA ativa para retenção de clientes e margem.',
    monthlyPrice: 597,
    label: 'Com Lumi IA',
    idealFor: 'Negócios focados em retorno de carteira e escala',
    capacityLabel: 'Até 30 profissionais',
    features: [
      'Tudo do Plano Gestão',
      'Lumi IA — Conselheira Executiva integrada',
      'Detecção automática de clientes inativos (+30/45 dias)',
      'Campanhas de retorno e WhatsApp no CRM 360°',
      'Análise preditiva de faturamento e rentabilidade',
      'Direcionamento diário de metas para a equipe',
    ],
  },
  {
    id: 'multiunit',
    name: 'Multiunidade',
    description: 'Para redes e grupos com múltiplas unidades e centros de custo unificados.',
    monthlyPrice: 897,
    idealFor: 'Redes, franquias e operações com várias filiais',
    capacityLabel: 'Até 60 profissionais',
    features: [
      'Tudo do Plano Performance',
      'Gestão centralizada de múltiplas unidades',
      'Dashboard consolidado do grupo empresarial',
      'Comparativo de faturamento e equipe entre filiais',
      'Hierarquia avançada de acessos e permissões',
      'Implantação guiada e suporte prioritário',
    ],
  },
];

const discounts: Record<BillingCycle, number> = {
  MONTHLY: 0,
  SEMIANNUALLY: 0.1,
  YEARLY: 0.15,
};

const cycleLabels: Record<BillingCycle, string> = {
  MONTHLY: 'Mensal',
  SEMIANNUALLY: 'Semestral',
  YEARLY: 'Anual',
};

const formatBRL = (value: number) =>
  new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(value);

const showcaseTabs: ShowcaseTab[] = [
  {
    id: 'agenda',
    label: 'Agenda & Comandas',
    eyebrow: 'Recepção e fluxo do dia',
    headline: 'Horários por profissional e fechamento de comanda em segundos.',
    description:
      'Visualize salas, profissionais, duração dos procedimentos e comandas abertas na mesma tela — sem papel na recepção.',
  },
  {
    id: 'financeiro',
    label: 'Financeiro & DRE',
    eyebrow: 'Visão clara de caixa e margem',
    headline: 'Saiba quanto entrou, quanto foi de comissão e qual foi o lucro real.',
    description:
      'Conciliação automática de serviços, pacotes e produtos com DRE gerencial atualizado a cada atendimento concluído.',
  },
  {
    id: 'comissoes',
    label: 'Comissões & Equipe',
    eyebrow: 'Transparência e metas',
    headline: 'Chega de fechar comissão na planilha todo domingo à noite.',
    description:
      'Regras flexíveis por profissional ou serviço calculam repasses na hora, enquanto metas e rankings mantêm o time engajado.',
  },
  {
    id: 'crm',
    label: 'CRM & Lumi IA',
    eyebrow: 'Retenção e recompra automática',
    headline: 'Recupere clientes que sumiram e preencha horários ociosos.',
    description:
      'A Lumi analisa a frequência de cada serviço e prepara listas prontas para reengajamento no WhatsApp pelo CRM.',
  },
];

const segmentsData: SegmentConfig[] = [
  {
    id: 'salons',
    title: 'Salões de Beleza',
    subtitle: 'Controle simultâneo de cadeiras, assistentes, comandas e retorno de coloração',
    icon: Scissors,
    recommendedPlan: 'professional',
    highlight: 'Organize atendimentos combinados na mesma comanda e calcule repasses de especialistas e assistentes sem erro.',
    deliverables: [
      'Agenda integrada por profissional e especialidade',
      'Comandas com múltiplos serviços e produtos na mesma conta',
      'Cálculo automático de comissões e descontos de taxas',
      'Lembretes de retorno para mechas, corte e progressiva',
      'Controle de estoque de tinturas e insumos de lavatório',
      'Metas individuais e painel exclusivo para cada profissional',
    ],
  },
  {
    id: 'aesthetics',
    title: 'Clínicas de Estética & Spa',
    subtitle: 'Gestão de protocolos, pacotes de sessões e reserva de cabines/equipamentos',
    icon: Sparkles,
    recommendedPlan: 'performance_plus',
    highlight: 'Nunca dê conflito de sala ou aparelho de laser e acompanhe exatamente quantas sessões faltam em cada pacote.',
    deliverables: [
      'Controle automático de saldo de sessões por pacote',
      'Alocação de salas, macas e equipamentos na agenda',
      'Histórico detalhado de procedimentos e evolução do cliente',
      'Checklists de biossegurança e preparação de cabine',
      'Alertas da Lumi IA para renovação de pacotes próximos do fim',
      'DRE por categoria de procedimento estético',
    ],
  },
  {
    id: 'barbershops',
    title: 'Barbearias & Studios',
    subtitle: 'Fluxo ágil de atendimento, venda de produtos e acompanhamento de produtividade',
    icon: UserCheck,
    recommendedPlan: 'professional',
    highlight: 'Aumente o ticket médio combinando corte, barba e venda de pomadas com metas visíveis no painel do barbeiro.',
    deliverables: [
      'Agendamento rápido e controle de encaixes na recepção',
      'Comissionamento separado para serviços e venda de produtos',
      'Ranking de produtividade e meta diária por cadeira',
      'Checklists de abertura, higiene e fechamento de caixa',
      'Campanhas de reativação para clientes há +25 dias sem visita',
      'Relatório instantâneo de repasses semanais ou quinzenais',
    ],
  },
  {
    id: 'solo',
    title: 'Studios & Autônomos',
    subtitle: 'Para especialistas independentes que querem profissionalizar agenda e finanças',
    icon: Target,
    recommendedPlan: 'essential',
    highlight: 'Substitua cadernos e planilhas soltas por uma rotina organizada direto do celular ou tablet.',
    deliverables: [
      'Agenda organizada com confirmação rápida via WhatsApp',
      'Ficha completa de preferências e fórmulas por cliente',
      'Separação clara entre faturamento do studio e despesas',
      'Meta mensal de faturamento acompanhada dia a dia',
      'Acesso completo como aplicativo (PWA) no smartphone',
      'Base pronta para escalar quando contratar equipe',
    ],
  },
];

const lumiInsightsDemo: LumiInsightItem[] = [
  {
    id: 'retencao',
    icon: Users,
    category: 'Retenção de Clientes',
    title: '14 clientes recorrentes sem visita há 45 dias',
    description:
      'Clientes de coloração e estética facial estão fora da janela média de retorno. Lista priorizada pronta para envio no CRM.',
    actionText: 'Abrir campanha de retorno',
    mood: 'alert',
    lumiQuote:
      'Identifiquei 14 clientes habituais sem agendamento há mais de 45 dias. O potencial de recuperação imediata com o serviço habitual delas é de R$ 4.320.',
  },
  {
    id: 'lucratividade',
    icon: TrendingUp,
    category: 'Margem por Serviço',
    title: 'Pacotes combinados com 78% de margem operacional',
    description:
      'Atendimentos com manutenção programada consomem 35% menos tempo ocioso de agenda por real faturado neste mês.',
    actionText: 'Ver rentabilidade por serviço',
    mood: 'strategic',
    lumiQuote:
      'Protocolos e combos de tratamento consomem 35% menos tempo operacional de cadeira por margem gerada. Vale destacá-los nos horários de terça a quinta.',
  },
  {
    id: 'equipe',
    icon: Target,
    category: 'Desempenho da Equipe',
    title: 'Equipe alcançou 87% da meta mensal antes da última semana',
    description:
      'Três profissionais já superaram a meta parcial e puxaram o ticket médio em vendas de home care.',
    actionText: 'Acompanhar metas individuais',
    mood: 'celebrating',
    lumiQuote:
      'A conversão de produtos pós-atendimento subiu 18% nesta quinzena. Recomendo reconhecer os líderes do ranking no briefing de sexta-feira.',
  },
  {
    id: 'estoque',
    icon: Package,
    category: 'Estoque & Previsão',
    title: '2 insumos críticos abaixo do nível mínimo',
    description:
      'Pó descolorante e sérum calmante podem faltar antes do pico de sexta e sábado se não houver reposição.',
    actionText: 'Revisar pedido de reposição',
    mood: 'happy',
    lumiQuote:
      'Considerando a agenda já confirmada até sábado, seu consumo previsto supera o saldo atual desses 2 itens. Deixei a lista de compra separada para aprovação.',
  },
];

const faqs = [
  {
    q: 'O LumièreOS serve para salão de beleza, clínica de estética e barbearia?',
    a: 'Sim. A plataforma foi desenhada para negócios do setor da beleza e bem-estar, cobrindo agenda por profissional e sala/equipamento, comandas, pacotes de sessões, estoque de insumos, cálculo automático de comissões, CRM e Lumi IA.',
  },
  {
    q: 'Consigo migrar minha lista de clientes e serviços atuais?',
    a: 'Sim. Nossa equipe auxilia na organização e entrada inicial dos dados de clientes, serviços, profissionais e regras de comissão para você começar sem retrabalho.',
  },
  {
    q: 'Como funciona o cálculo de comissões dos profissionais?',
    a: 'Ao concluir uma comanda, o sistema aplica automaticamente o percentual definido por profissional ou por serviço/produto e alimenta o extrato de repasses e o DRE gerencial em tempo real.',
  },
  {
    q: 'Cada profissional pode acessar apenas sua própria agenda e ganhos?',
    a: 'Sim. O sistema conta com permissões separadas por cargo (Proprietário, Gerente, Recepcionista, Atendente e Profissional). Na Conta Demonstração você pode testar essa troca de visão ao vivo.',
  },
  {
    q: 'Como funciona a contratação, garantia e cancelamento?',
    a: 'A assinatura é processada via Asaas (Pix ou Cartão). No plano mensal não há contrato de fidelidade nem multa de cancelamento — você tem autonomia total sobre sua assinatura.',
  },
  {
    q: 'Funciona no celular, tablet da recepção e computador?',
    a: 'Sim. O LumièreOS funciona no navegador e pode ser instalado como aplicativo (PWA) no Android, iPhone/iPad, Windows e Mac com sincronização em tempo real.',
  },
];

export default function LandingPage() {
  const navigate = useNavigate();
  const { currentUser, userData, isPlatformAdmin, signInAsDemo, loading: authLoading } = useAuth();
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeShowcaseTab, setActiveShowcaseTab] = useState<ShowcaseTabId>('agenda');
  const [activeSegmentTab, setActiveSegmentTab] = useState(0);
  const [selectedLumiInsight, setSelectedLumiInsight] = useState(0);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    const params = new URLSearchParams(window.location.search);
    const isPwaSource = params.get('source') === 'pwa';
    const nav = window.navigator as NavigatorWithStandalone;
    const isStandalone = Boolean(
      window.matchMedia?.('(display-mode: standalone)')?.matches || nav.standalone === true
    );

    if (isPwaSource || isStandalone) {
      if (currentUser && userData) {
        if (userData.role === 'platform_admin' || (isPlatformAdmin && !userData.salonId)) {
          navigate('/master', { replace: true });
        } else if (userData.role === 'professional') {
          navigate('/dashboard/meu-painel', { replace: true });
        } else {
          navigate('/dashboard', { replace: true });
        }
      } else if (!currentUser) {
        navigate('/login', { replace: true });
      }
    }
  }, [authLoading, currentUser, userData, isPlatformAdmin, navigate]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContactModalOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const go = (id: string) => {
    setMobileOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const choosePlan = (id: string) => {
    navigate(
      `/cadastro?plan=${encodeURIComponent(id)}&planId=${encodeURIComponent(id)}&cycle=${encodeURIComponent(cycle)}&billingCycle=${encodeURIComponent(cycle)}`
    );
  };

  const getMonthlyPrice = (plan: Plan) => Math.round(plan.monthlyPrice * (1 - discounts[cycle]));

  const getAnnualSavings = (plan: Plan) => {
    if (cycle === 'MONTHLY') return 0;
    return Math.round(plan.monthlyPrice * discounts[cycle] * 12);
  };

  const openWhatsAppContact = () => {
    const text = encodeURIComponent(
      'Olá! Gostaria de conversar com a equipe do LumièreOS sobre a gestão do meu salão ou clínica.'
    );
    window.open(`https://wa.me/5517996140963?text=${text}`, '_blank');
  };

  const handleExploreDemo = async () => {
    if (demoLoading) return;
    const isRealActiveUser = Boolean(
      currentUser &&
        userData &&
        !isDemoEmailAddress(currentUser.email) &&
        userData.salonId !== DEMO_SALON_ID
    );
    if (isRealActiveUser) {
      navigate('/login?demo=1');
      return;
    }
    setDemoLoading(true);
    setDemoError(null);
    try {
      await signInAsDemo('landing');
      navigate('/dashboard');
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Não foi possível abrir a conta demonstração agora.';
      setDemoError(message);
    } finally {
      setDemoLoading(false);
    }
  };

  const activeInsight = lumiInsightsDemo[selectedLumiInsight] || lumiInsightsDemo[0];
  const currentSegment = segmentsData[activeSegmentTab] || segmentsData[0];
  const currentShowcase = showcaseTabs.find((t) => t.id === activeShowcaseTab) || showcaseTabs[0];

  return (
    <div className="min-h-screen bg-[#F6F5F2] text-[#171717] font-sans selection:bg-[#B89B5E]/20 selection:text-[#8A6D36]">
      {/* Top Bar Contract: Brand wordmark — 5 nav links — Primary Action */}
      <header className="sticky top-0 z-50 border-b border-[#E5E2DC] bg-[#F6F5F2]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-5 md:px-8">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer"
            aria-label="LumièreOS início"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#171717]">
              <Sparkles className="h-4 w-4 text-[#D8C79F]" />
            </span>
            <span className="font-heading text-lg font-semibold tracking-tight text-[#171717]">
              Lumière<span className="text-[#9F844A]">OS</span>
            </span>
          </button>

          <nav className="hidden items-center gap-6 lg:flex" aria-label="Navegação principal">
            <button
              type="button"
              onClick={() => go('plataforma')}
              className="text-sm font-medium text-[#55534F] hover:text-[#171717] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Plataforma
            </button>
            <button
              type="button"
              onClick={() => go('lumi')}
              className="text-sm font-medium text-[#8A6D36] hover:text-[#171717] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Lumi IA
            </button>
            <button
              type="button"
              onClick={() => go('pilares')}
              className="text-sm font-medium text-[#55534F] hover:text-[#171717] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Segmentos
            </button>
            <button
              type="button"
              onClick={() => go('planos')}
              className="text-sm font-medium text-[#55534F] hover:text-[#171717] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Planos
            </button>
            <button
              type="button"
              onClick={() => go('faq')}
              className="text-sm font-medium text-[#55534F] hover:text-[#171717] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Dúvidas
            </button>
          </nav>

          <div className="hidden items-center gap-4 lg:flex shrink-0">
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="text-sm font-medium text-[#55534F] hover:text-[#171717] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Entrar
            </button>
            <Button
              onClick={() => go('planos')}
              className="rounded-xl bg-[#171717] px-5 py-2 text-xs font-semibold text-white hover:bg-[#2B2B2B] whitespace-nowrap shrink-0"
            >
              Começar agora
              <ArrowRight className="ml-2 h-3.5 w-3.5" />
            </Button>
          </div>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="rounded-xl p-2 lg:hidden text-[#171717] hover:bg-black/5 min-h-[44px] min-w-[44px] flex items-center justify-center"
            aria-label={mobileOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="border-t border-[#E5E2DC] bg-white px-5 py-4 lg:hidden"
            >
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => go('plataforma')}
                  className="text-left text-sm py-2.5 text-[#333330] font-medium"
                >
                  Plataforma
                </button>
                <button
                  type="button"
                  onClick={() => go('lumi')}
                  className="text-left text-sm py-2.5 text-[#8A6D36] font-semibold"
                >
                  Lumi IA
                </button>
                <button
                  type="button"
                  onClick={() => go('pilares')}
                  className="text-left text-sm py-2.5 text-[#333330] font-medium"
                >
                  Segmentos
                </button>
                <button
                  type="button"
                  onClick={() => go('planos')}
                  className="text-left text-sm py-2.5 text-[#333330] font-medium"
                >
                  Planos e Preços
                </button>
                <button
                  type="button"
                  onClick={() => go('faq')}
                  className="text-left text-sm py-2.5 text-[#333330] font-medium"
                >
                  Dúvidas Frequentes
                </button>
                <div className="pt-3 mt-2 border-t border-[#E5E2DC] flex flex-col gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setMobileOpen(false);
                      navigate('/login');
                    }}
                    className="w-full h-11 rounded-xl border-[#D8D4CC] text-xs font-semibold text-[#171717]"
                  >
                    Entrar no Painel
                  </Button>
                  <Button
                    onClick={() => go('planos')}
                    className="w-full h-11 rounded-xl bg-[#171717] text-white text-xs font-semibold"
                  >
                    Começar agora
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main>
        {/* Hero Section + Live Product Showcase */}
        <section className="relative px-5 pt-12 pb-16 md:pt-20 md:pb-20">
          <div className="mx-auto max-w-6xl">
            <div className="mx-auto max-w-4xl text-center">
              <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs font-medium text-[#8A6D36]">
                <span>Salões de beleza</span>
                <span aria-hidden="true">·</span>
                <span>Clínicas de estética</span>
                <span aria-hidden="true">·</span>
                <span>Barbearias & Studios</span>
              </div>

              <h1 className="mt-4 text-balance font-heading text-4xl font-semibold leading-[1.06] tracking-tight text-[#171717] sm:text-5xl lg:text-[60px]">
                A gestão completa para salões, clínicas e barbearias.
              </h1>

              <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-[#55534F] md:text-lg">
                Organize a agenda por profissional e cabine, feche comandas em segundos, automatize repasses de comissão e use a Lumi IA para recuperar clientes inativos.
              </p>

              {/* Focused CTA Hierarchy: 1 Primary + 1 Demo Action */}
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button
                  id="btn-landing-demo-account"
                  onClick={handleExploreDemo}
                  disabled={demoLoading}
                  className="h-12 w-full sm:w-auto rounded-xl bg-[#171717] px-7 text-sm font-semibold text-white hover:bg-[#2B2B2B] whitespace-nowrap shrink-0"
                >
                  <Play className="mr-2 h-4 w-4 fill-current" />
                  {demoLoading ? 'Preparando Conta Demo...' : 'Explorar Conta Demo'}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => go('planos')}
                  className="h-12 w-full sm:w-auto rounded-xl border-[#D8D4CC] bg-white px-7 text-sm font-semibold text-[#171717] hover:bg-[#FAF9F7] whitespace-nowrap shrink-0"
                >
                  Ver planos e preços
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </div>

              {demoError && (
                <p className="mt-3 text-xs font-medium text-red-700" role="alert">
                  {demoError}
                </p>
              )}

              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => navigate('/diagnostico')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8A6D36] hover:text-[#171717] hover:underline underline-offset-4 transition-colors cursor-pointer"
                >
                  <span>Não sabe qual plano escolher? Faça o diagnóstico gratuito em 1 minuto</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-[#6B6B6B]">
                <span>Sem fidelidade no plano mensal</span>
                <span aria-hidden="true">·</span>
                <span>Migração assistida de clientes e serviços</span>
                <span aria-hidden="true">·</span>
                <span>Web e app instalável (PWA)</span>
              </div>
            </div>

            {/* Interactive Product Preview (Above/Near Fold Proof) */}
            <div className="mt-12 rounded-2xl border border-[#DCCFB3] bg-white shadow-sm overflow-hidden">
              <div className="flex flex-col gap-4 border-b border-[#E5E2DC] bg-[#FAF9F7] px-5 py-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#8A6D36]">{currentShowcase.eyebrow}</p>
                  <h2 className="text-base font-semibold text-[#171717] md:text-lg">
                    {currentShowcase.headline}
                  </h2>
                </div>

                {/* Segmented interactive filter control */}
                <div
                  role="tablist"
                  aria-label="Prévia dos módulos do LumièreOS"
                  className="flex flex-wrap gap-1 rounded-xl border border-[#E5E2DC] bg-[#F2EFE9] p-1 shrink-0"
                >
                  {showcaseTabs.map((tab) => {
                    const isActive = activeShowcaseTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        role="tab"
                        aria-selected={isActive}
                        type="button"
                        onClick={() => setActiveShowcaseTab(tab.id)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isActive
                            ? 'bg-white text-[#171717] shadow-xs'
                            : 'text-[#6B6B6B] hover:text-[#171717]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-5 md:p-7">
                <p className="mb-5 text-sm text-[#55534F]">{currentShowcase.description}</p>

                {activeShowcaseTab === 'agenda' && (
                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-8 divide-y divide-[#E5E2DC] border-y border-[#E5E2DC]">
                      {[
                        {
                          time: '09:30',
                          client: 'Mariana Costa',
                          service: 'Mechas Blond + Tratamento Reconstrutor',
                          pro: 'Camila Alves',
                          room: 'Cadeira 02',
                          status: 'Em atendimento',
                          value: 'R$ 540',
                        },
                        {
                          time: '11:00',
                          client: 'Beatriz Lima',
                          service: 'Limpeza de Pele Profunda (Sessão 3/5)',
                          pro: 'Juliana Rocha',
                          room: 'Cabine Laser 01',
                          status: 'Confirmado',
                          value: 'Pacote ativo',
                        },
                        {
                          time: '14:00',
                          client: 'Lucas Ferreira',
                          service: 'Corte Visagismo + Barba Terapia',
                          pro: 'Rafael Moura',
                          room: 'Estação Barber 01',
                          status: 'Aguardando',
                          value: 'R$ 135',
                        },
                      ].map((slot) => (
                        <div
                          key={`${slot.time}-${slot.client}`}
                          className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex items-start gap-4 min-w-0">
                            <span className="font-mono text-sm font-semibold text-[#171717] tabular-nums shrink-0 pt-0.5">
                              {slot.time}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#171717] truncate">
                                {slot.client} — {slot.service}
                              </p>
                              <p className="text-xs text-[#6B6B6B]">
                                {slot.pro} · {slot.room}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-4 shrink-0 pl-14 sm:pl-0">
                            <span className="text-xs font-medium text-[#8A6D36]">{slot.status}</span>
                            <span className="font-mono text-xs font-semibold text-[#171717] tabular-nums">
                              {slot.value}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="lg:col-span-4 flex flex-col justify-between bg-[#FAF9F7] rounded-xl p-5">
                      <div>
                        <p className="text-xs font-medium text-[#8A6D36]">Comanda #418 aberta</p>
                        <p className="mt-1 text-base font-semibold text-[#171717]">Mariana Costa</p>
                        <div className="mt-4 space-y-2 border-t border-[#E5E2DC] pt-3 text-xs text-[#55534F]">
                          <div className="flex justify-between">
                            <span>Mechas Blond</span>
                            <span className="font-mono tabular-nums text-[#171717]">R$ 420</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Ampola Pós-Química</span>
                            <span className="font-mono tabular-nums text-[#171717]">R$ 120</span>
                          </div>
                          <div className="flex justify-between border-t border-[#E5E2DC] pt-2 font-semibold text-[#171717]">
                            <span>Total da comanda</span>
                            <span className="font-mono tabular-nums">R$ 540</span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleExploreDemo}
                        disabled={demoLoading}
                        className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#8A6D36] hover:text-[#171717] transition-colors cursor-pointer"
                      >
                        <span>Testar fluxo completo na Conta Demo</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {activeShowcaseTab === 'financeiro' && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-2 gap-4 border-y border-[#E5E2DC] py-4 md:grid-cols-4">
                      {[
                        { label: 'Faturamento Bruto', value: 'R$ 68.420', note: '+14% vs. mês anterior' },
                        { label: 'Comissões Apuradas', value: 'R$ 26.890', note: '10 profissionais' },
                        { label: 'Custos & Insumos', value: 'R$ 22.190', note: 'Fixos + reposição' },
                        { label: 'Lucro Líquido (DRE)', value: 'R$ 19.340', note: 'Margem de 28,3%' },
                      ].map((kpi) => (
                        <div key={kpi.label} className="space-y-1">
                          <p className="text-xs text-[#6B6B6B]">{kpi.label}</p>
                          <p className="font-heading text-2xl font-semibold text-[#171717] tabular-nums">
                            {kpi.value}
                          </p>
                          <p className="text-[11px] font-medium text-[#8A6D36]">{kpi.note}</p>
                        </div>
                      ))}
                    </div>

                    <div className="grid gap-4 md:grid-cols-3 text-xs">
                      {[
                        { category: 'Serviços Avulsos', amount: 'R$ 44.180', share: '65%' },
                        { category: 'Pacotes & Protocolos', amount: 'R$ 15.890', share: '23%' },
                        { category: 'Produtos Home Care', amount: 'R$ 8.350', share: '12%' },
                      ].map((row) => (
                        <div key={row.category} className="space-y-1.5">
                          <div className="flex items-center justify-between font-medium text-[#171717]">
                            <span>{row.category}</span>
                            <span className="font-mono tabular-nums">
                              {row.amount} ({row.share})
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-[#F0EFEC]">
                            <div
                              className="h-full rounded-full bg-[#B89B5E]"
                              style={{ width: row.share }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {activeShowcaseTab === 'comissoes' && (
                  <div className="overflow-x-auto border-y border-[#E5E2DC]">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E2DC] text-[#6B6B6B]">
                          <th className="py-3 pr-4 font-medium">Profissional</th>
                          <th className="py-3 px-4 font-medium">Produção no Mês</th>
                          <th className="py-3 px-4 font-medium">Regra</th>
                          <th className="py-3 px-4 font-medium">Repasse Calculado</th>
                          <th className="py-3 pl-4 font-medium">Meta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E2DC]">
                        {[
                          {
                            name: 'Camila Alves',
                            role: 'Hair Stylist',
                            prod: 'R$ 18.900',
                            rate: '45%',
                            comm: 'R$ 8.505',
                            goal: '104% concluída',
                          },
                          {
                            name: 'Juliana Rocha',
                            role: 'Esteticista Facial',
                            prod: 'R$ 14.200',
                            rate: '40%',
                            comm: 'R$ 5.680',
                            goal: '95% concluída',
                          },
                          {
                            name: 'Rafael Moura',
                            role: 'Barbeiro Sênior',
                            prod: 'R$ 11.650',
                            rate: '50%',
                            comm: 'R$ 5.825',
                            goal: '91% concluída',
                          },
                        ].map((pro) => (
                          <tr key={pro.name} className="text-[#171717]">
                            <td className="py-3.5 pr-4">
                              <span className="font-semibold">{pro.name}</span>
                              <span className="block text-[11px] text-[#6B6B6B]">{pro.role}</span>
                            </td>
                            <td className="py-3.5 px-4 font-mono tabular-nums">{pro.prod}</td>
                            <td className="py-3.5 px-4 font-mono tabular-nums text-[#6B6B6B]">
                              {pro.rate}
                            </td>
                            <td className="py-3.5 px-4 font-mono font-semibold tabular-nums text-[#8A6D36]">
                              {pro.comm}
                            </td>
                            <td className="py-3.5 pl-4 font-medium">{pro.goal}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {activeShowcaseTab === 'crm' && (
                  <div className="grid gap-6 md:grid-cols-2">
                    <div className="space-y-3 border-t border-[#E5E2DC] pt-4 md:border-t-0 md:pt-0">
                      <p className="text-xs font-medium text-[#8A6D36]">
                        Oportunidades identificadas hoje pela Lumi
                      </p>
                      <div className="divide-y divide-[#E5E2DC] border-y border-[#E5E2DC] text-xs">
                        {[
                          '14 clientes sem retorno há +45 dias · Potencial R$ 4.320',
                          '6 pacotes com última sessão esta semana · Renovação sugerida',
                          '5 aniversariantes nos próximos 7 dias · Cupom pronto',
                        ].map((item) => (
                          <div key={item} className="py-3 text-[#171717] font-medium">
                            {item}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#FAF9F7] p-5 flex flex-col justify-between">
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-[#8A6D36]">
                          Sugestão de mensagem pronta no CRM
                        </p>
                        <p className="text-xs leading-relaxed text-[#44423E]">
                          &ldquo;Oi Mariana, tudo bem? Já faz 45 dias desde suas últimas mechas com a Camila. Separamos horários especiais quinta e sexta caso queira fazer o retoque de raiz e tratamento.&rdquo;
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleExploreDemo}
                        disabled={demoLoading}
                        className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#8A6D36] hover:text-[#171717] transition-colors cursor-pointer"
                      >
                        <span>Ver CRM completo na Conta Demo</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Core Capabilities Bento Grid */}
        <section
          id="plataforma"
          className="scroll-mt-20 border-y border-[#E5E2DC] bg-white px-5 py-16 md:py-20"
        >
          <div className="mx-auto max-w-6xl">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#9F844A]">
                Plataforma Unificada
              </p>
              <h2 className="mt-2.5 text-balance font-heading text-3xl font-semibold tracking-tight text-[#171717] md:text-4xl">
                Cada setor do negócio conectado sem planilhas paralelas.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#55534F] md:text-base">
                Da recepção ao fechamento financeiro do mês, os dados caminham juntos em tempo real.
              </p>
            </div>

            {/* Asymmetric Bento Grid */}
            <div className="mt-10 grid gap-5 lg:grid-cols-12">
              <div className="lg:col-span-7 rounded-2xl border border-[#DCCFB3] bg-[#FFFDF8] p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#8A6D36]">01. Recepção & Atendimento</span>
                    <CalendarCheck2 className="h-5 w-5 text-[#9F844A]" />
                  </div>
                  <h3 className="mt-4 text-xl font-semibold text-[#171717]">
                    Agenda, Comandas, Pacotes e Recursos
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#55534F]">
                    Agende serviços individuais ou protocolos em pacote, reserve salas e equipamentos sem choque de horário e encerre comandas com baixa automática de estoque.
                  </p>
                </div>
                <div className="mt-6 grid gap-2.5 border-t border-[#E5E2DC] pt-4 sm:grid-cols-2 text-xs text-[#333330]">
                  <span className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    Grade visual por profissional e sala
                  </span>
                  <span className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    Baixa automática de sessões em pacotes
                  </span>
                  <span className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    Múltiplas formas de pagamento na comanda
                  </span>
                  <span className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    Alertas automáticos de estoque mínimo
                  </span>
                </div>
              </div>

              <div className="lg:col-span-5 rounded-2xl border border-[#E5E2DC] bg-[#FAF9F7] p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#8A6D36]">02. Financeiro & Repasses</span>
                    <CircleDollarSign className="h-5 w-5 text-[#9F844A]" />
                  </div>
                  <h3 className="mt-4 text-xl font-semibold text-[#171717]">
                    Fluxo de Caixa, DRE e Comissões
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#55534F]">
                    Veja o faturamento bruto, as despesas fixas e o repasse exato de cada profissional sem precisar fechar contas manualmente.
                  </p>
                </div>
                <div className="mt-6 space-y-2 border-t border-[#E5E2DC] pt-4 text-xs text-[#333330]">
                  <div className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span>Percentuais por serviço, produto ou profissional</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span>DRE gerencial com margem líquida real</span>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 rounded-2xl border border-[#E5E2DC] bg-[#FAF9F7] p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#8A6D36]">03. Pessoas & Padrão</span>
                    <Users className="h-5 w-5 text-[#9F844A]" />
                  </div>
                  <h3 className="mt-4 text-xl font-semibold text-[#171717]">
                    Metas, Ranking e Checklists Operacionais
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#55534F]">
                    Cada profissional acompanha sua própria agenda, metas e comissões no painel individual, enquanto a gestão valida rotinas de abertura e limpeza.
                  </p>
                </div>
                <div className="mt-6 space-y-2 border-t border-[#E5E2DC] pt-4 text-xs text-[#333330]">
                  <div className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span>5 níveis de acesso por função</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span>Gamificação e ranking de produtividade</span>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7 rounded-2xl border border-[#E5E2DC] bg-white p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#8A6D36]">04. Relacionamento & IA</span>
                    <BarChart3 className="h-5 w-5 text-[#9F844A]" />
                  </div>
                  <h3 className="mt-4 text-xl font-semibold text-[#171717]">
                    CRM 360° e Relatórios Executivos
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#55534F]">
                    Centralize o histórico de cada cliente, acompanhe conversas e dispare campanhas de retorno para quem não agenda há 30 ou 45 dias.
                  </p>
                </div>
                <div className="mt-6 grid gap-2.5 border-t border-[#E5E2DC] pt-4 sm:grid-cols-2 text-xs text-[#333330]">
                  <span className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    Funil de oportunidades e retorno
                  </span>
                  <span className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    Relatórios por período, equipe e serviço
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* LUMI IA SECTION — Harmonized with Atelier Light Palette */}
        <section id="lumi" className="scroll-mt-20 bg-[#F5F1E9]/70 px-5 py-16 md:py-20 border-b border-[#E5E2DC]">
          <div className="mx-auto max-w-6xl">
            <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
              {/* Left Column: Lumi Executive Advisor */}
              <div className="lg:col-span-5 space-y-5">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#9F844A]">
                  Inteligência Artificial Aplicada
                </p>

                <h2 className="text-balance font-heading text-3xl font-semibold tracking-tight text-[#171717] md:text-4xl">
                  Conheça a Lumi: análise diária do seu salão sem precisar garimpar relatórios.
                </h2>

                <p className="text-sm leading-relaxed text-[#55534F] md:text-base">
                  A Lumi cruza agenda, faturamento, estoque e frequência dos clientes para apontar exatamente onde está a próxima oportunidade de receita ou economia.
                </p>

                <div className="rounded-2xl border border-[#DCCFB3] bg-white p-5 space-y-4">
                  <div className="flex items-center gap-4">
                    <LumiMascotAvatar size="lg" mood={activeInsight.mood} animated={false} showOrbitalRings={false} />
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-[#171717]">
                        Lumi · Conselheira Executiva
                      </h3>
                      <p className="text-xs text-[#6B6B6B]">
                        {activeInsight.category} · Exemplo de diagnóstico
                      </p>
                    </div>
                  </div>

                  <div className="border-t border-[#E5E2DC] pt-3.5">
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={activeInsight.id}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.18 }}
                      >
                        <p className="text-sm leading-relaxed text-[#333330] italic">
                          &ldquo;{activeInsight.lumiQuote}&rdquo;
                        </p>
                      </motion.div>
                    </AnimatePresence>
                  </div>
                </div>

                <Button
                  onClick={() => choosePlan('performance_plus')}
                  className="h-11 rounded-xl bg-[#171717] px-6 text-xs font-semibold text-white hover:bg-[#2B2B2B]"
                >
                  Ativar Lumi no plano Performance
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </div>

              {/* Right Column: Interactive Insight Cards */}
              <div className="lg:col-span-7 grid gap-4 sm:grid-cols-2">
                {lumiInsightsDemo.map((item, idx) => {
                  const Icon = item.icon;
                  const isSelected = selectedLumiInsight === idx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedLumiInsight(idx)}
                      className={`text-left rounded-2xl border p-6 transition-colors space-y-3 cursor-pointer ${
                        isSelected
                          ? 'border-[#B89B5E] bg-white shadow-sm'
                          : 'border-[#E5E2DC] bg-[#FAF9F7] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#8A6D36]">
                          {item.category}
                        </span>
                        <Icon className="h-4 w-4 text-[#9F844A] shrink-0" />
                      </div>
                      <h3 className="text-base font-semibold text-[#171717] leading-snug">
                        {item.title}
                      </h3>
                      <p className="text-xs text-[#55534F] leading-relaxed">
                        {item.description}
                      </p>
                      <div className="pt-1 text-xs font-semibold text-[#8A6D36] flex items-center gap-1">
                        <span>{item.actionText}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Segmentos Adaptáveis */}
        <section id="pilares" className="scroll-mt-20 border-b border-[#E5E2DC] bg-white px-5 py-16 md:py-20">
          <div className="mx-auto max-w-6xl">
            <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#9F844A]">
                  Aderência por Segmento
                </p>
                <h2 className="mt-2.5 text-balance font-heading text-3xl font-semibold tracking-tight text-[#171717] md:text-4xl">
                  Feito para a rotina real de cada modelo de beleza e estética.
                </h2>
              </div>

              <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#E5E2DC] bg-[#FAF9F7] p-1">
                {segmentsData.map((seg, idx) => {
                  const Icon = seg.icon;
                  const isActive = activeSegmentTab === idx;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => setActiveSegmentTab(idx)}
                      className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-[#171717] text-white'
                          : 'text-[#55534F] hover:text-[#171717]'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#D8C79F]' : 'text-[#9F844A]'}`} />
                      <span>{seg.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-8">
              <AnimatePresence mode="wait">
                {(() => {
                  const Icon = currentSegment.icon;
                  return (
                    <motion.div
                      key={currentSegment.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.16 }}
                      className="rounded-2xl border border-[#DCCFB3] bg-[#FAF9F7] p-6 md:p-8"
                    >
                      <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
                        <div className="lg:col-span-5 space-y-4">
                          <div className="flex items-center gap-3">
                            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F5F1E9] text-[#9F844A] shrink-0">
                              <Icon className="w-5 h-5" />
                            </div>
                            <div>
                              <h3 className="text-lg font-semibold text-[#171717]">
                                {currentSegment.title}
                              </h3>
                              <p className="text-xs text-[#6B6B6B]">{currentSegment.subtitle}</p>
                            </div>
                          </div>

                          <p className="text-sm text-[#44423E] leading-relaxed border-t border-[#E5E2DC] pt-4">
                            {currentSegment.highlight}
                          </p>

                          <Button
                            onClick={() => choosePlan(currentSegment.recommendedPlan)}
                            className="rounded-xl bg-[#171717] text-white text-xs font-semibold h-11 px-6 hover:bg-[#2B2B2B]"
                          >
                            Ver plano recomendado
                            <ArrowRight className="ml-2 h-3.5 w-3.5" />
                          </Button>
                        </div>

                        <div className="lg:col-span-7 grid gap-3 sm:grid-cols-2">
                          {currentSegment.deliverables.map((item) => (
                            <div
                              key={item}
                              className="flex items-start gap-2.5 rounded-xl border border-[#E5E2DC] bg-white p-3.5"
                            >
                              <Check className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                              <span className="text-xs text-[#333330] font-medium leading-snug">
                                {item}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </motion.div>
                  );
                })()}
              </AnimatePresence>
            </div>
          </div>
        </section>

        {/* Implantação Assistida, Segurança & App PWA */}
        <section className="bg-[#FAF9F7] px-5 py-14 md:py-16 border-b border-[#E5E2DC]">
          <div className="mx-auto max-w-6xl space-y-8">
            <div className="grid gap-6 md:grid-cols-3">
              {[
                {
                  number: '01',
                  title: 'Migração sem começar do zero',
                  body: 'Apoio para organizar seu catálogo de serviços, clientes e percentuais de comissão antes de virar a chave.',
                },
                {
                  number: '02',
                  title: 'Dados isolados e permissões claras',
                  body: 'Cada unidade opera em ambiente próprio com controle de acesso para recepção, gerência e profissionais.',
                },
                {
                  number: '03',
                  title: 'Leve no computador e no celular',
                  body: 'Recepção trabalha no computador ou tablet e os profissionais conferem agenda e ganhos direto no smartphone.',
                },
              ].map((step) => (
                <div key={step.number} className="space-y-2 border-t border-[#DCCFB3] pt-4">
                  <span className="font-mono text-xs font-semibold text-[#8A6D36] tabular-nums">
                    {step.number}
                  </span>
                  <h3 className="text-base font-semibold text-[#171717]">{step.title}</h3>
                  <p className="text-xs leading-relaxed text-[#55534F]">{step.body}</p>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-[#DCCFB3] bg-white p-6 md:p-8 flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1 max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#9F844A]">
                  Aplicativo Web (PWA)
                </p>
                <h3 className="text-xl font-semibold text-[#171717]">
                  Instale o LumièreOS na tela inicial do celular ou PC da recepção.
                </h3>
                <p className="text-xs leading-relaxed text-[#55534F]">
                  Abertura instantânea em tela cheia no Android, iOS, Windows e Mac sem depender de loja de aplicativos.
                </p>
              </div>
              <div className="shrink-0">
                <PWAInstallButton variant="button" />
              </div>
            </div>
          </div>
        </section>

        {/* Planos Section */}
        <section id="planos" className="scroll-mt-20 bg-[#F6F5F2] px-5 py-16 md:py-20">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#9F844A]">
                Planos e Investimento
              </p>
              <h2 className="mt-2.5 text-balance font-heading text-3xl font-semibold tracking-tight text-[#171717] md:text-4xl">
                Preços claros para o momento atual da sua equipe.
              </h2>
              <p className="mt-3 text-sm text-[#55534F] md:text-base">
                Sem taxa de implantação oculta e sem fidelidade no plano mensal.
              </p>
            </div>

            {/* Billing Cycle Switcher */}
            <div className="mx-auto mt-8 flex w-fit rounded-xl border border-[#DDD9D1] bg-white p-1">
              {(Object.keys(cycleLabels) as BillingCycle[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setCycle(item)}
                  className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    cycle === item
                      ? 'bg-[#171717] text-white'
                      : 'text-[#55534F] hover:text-[#171717]'
                  }`}
                >
                  {cycleLabels[item]}
                  {item !== 'MONTHLY' && (
                    <span className="ml-1.5 font-mono text-[11px] tabular-nums text-[#D8C79F]">
                      -{Math.round(discounts[item] * 100)}%
                    </span>
                  )}
                </button>
              ))}
            </div>

            <p className="mt-3 text-center text-xs text-[#6B6B6B]">
              {cycle === 'MONTHLY'
                ? 'Cobrança mensal flexível via Pix ou Cartão pela Asaas.'
                : `Desconto de ${Math.round(discounts[cycle] * 100)}% aplicado no ciclo ${cycleLabels[cycle].toLowerCase()}.`}
            </p>

            {/* Plans Grid */}
            <div className="mt-10 grid gap-5 lg:grid-cols-4">
              {plans.map((plan) => {
                const monthly = getMonthlyPrice(plan);
                const savings = getAnnualSavings(plan);
                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col rounded-2xl border p-6 transition-colors ${
                      plan.highlight
                        ? 'border-[#B89B5E] bg-[#FFFDF8] shadow-sm'
                        : 'border-[#E5E2DC] bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 min-h-[20px]">
                      <span className="text-[11px] font-semibold text-[#8A6D36]">
                        {plan.capacityLabel}
                      </span>
                      {plan.label && (
                        <span className="text-[11px] font-semibold text-[#171717]">
                          {plan.label}
                        </span>
                      )}
                    </div>

                    <h3 className="mt-2 text-xl font-semibold text-[#171717]">{plan.name}</h3>
                    <p className="mt-1 text-xs text-[#6B6B6B]">{plan.idealFor}</p>
                    <p className="mt-3 min-h-[44px] text-xs leading-relaxed text-[#55534F]">
                      {plan.description}
                    </p>

                    <div className="mt-5 flex items-baseline gap-1">
                      <span className="font-heading text-3xl font-semibold tracking-tight text-[#171717] tabular-nums">
                        {formatBRL(monthly)}
                      </span>
                      <span className="text-xs text-[#6B6B6B]">/mês</span>
                    </div>

                    <p className="mt-1 min-h-[18px] text-[11px] font-medium text-[#8A6D36] tabular-nums">
                      {savings > 0 ? `Economia equivalente a ${formatBRL(savings)}/ano` : 'Renovação mensal sem multa'}
                    </p>

                    <div className="my-5 h-px bg-[#E5E2DC]" />

                    <ul className="flex-1 space-y-2.5">
                      {plan.features.map((f) => (
                        <li key={f} className="flex items-start gap-2 text-xs leading-snug text-[#44423E]">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8A6D36]" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>

                    <Button
                      onClick={() => choosePlan(plan.id)}
                      className={`mt-6 h-11 w-full rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                        plan.highlight
                          ? 'bg-[#171717] text-white hover:bg-[#2B2B2B]'
                          : 'border border-[#D8D4CC] bg-[#FAF9F7] text-[#171717] hover:bg-[#F2EFE9]'
                      }`}
                    >
                      Escolher {plan.name}
                      <ArrowRight className="ml-2 h-3.5 w-3.5" />
                    </Button>
                  </div>
                );
              })}
            </div>

            {/* Diagnostic & Enterprise Action Pair */}
            <div className="mt-8 grid gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#DCCFB3] bg-[#FFFDF8] p-6 md:p-7 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#8A6D36]">Dúvida sobre o plano?</p>
                  <h3 className="mt-1.5 text-xl font-semibold text-[#171717]">
                    Descubra o plano ideal em menos de 1 minuto.
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#55534F]">
                    Responda perguntas rápidas sobre número de cadeiras, comissões e metas para receber uma recomendação sob medida.
                  </p>
                </div>
                <div className="mt-5">
                  <Button
                    onClick={() => navigate('/diagnostico')}
                    className="rounded-xl bg-[#171717] text-white text-xs font-semibold h-10 px-5 hover:bg-[#2B2B2B]"
                  >
                    Fazer diagnóstico gratuito
                    <ArrowRight className="ml-2 h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div className="rounded-2xl border border-[#E5E2DC] bg-white p-6 md:p-7 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#6B6B6B]">Redes e Grandes Equipes</p>
                  <h3 className="mt-1.5 text-xl font-semibold text-[#171717]">
                    Precisa de implantação assistida ou múltiplas unidades?
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#55534F]">
                    Converse diretamente com um especialista para estruturar filiais, migração de cadastro e treinamento da equipe.
                  </p>
                </div>
                <div className="mt-5">
                  <Button
                    variant="outline"
                    onClick={() => setContactModalOpen(true)}
                    className="rounded-xl border-[#D8D4CC] text-xs font-semibold h-10 px-5 text-[#171717] hover:bg-[#FAF9F7]"
                  >
                    Falar com especialista
                    <ArrowRight className="ml-2 h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ SECTION */}
        <section id="faq" className="scroll-mt-20 border-t border-[#E5E2DC] bg-white px-5 py-16 md:py-20">
          <div className="mx-auto max-w-4xl">
            <div className="text-center space-y-2 mb-10">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#9F844A]">
                Dúvidas Frequentes
              </p>
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-[#171717] md:text-4xl">
                Perguntas comuns antes de começar
              </h2>
            </div>

            <div className="divide-y divide-[#E5E2DC] border-y border-[#E5E2DC]">
              {faqs.map((faq, index) => {
                const isOpen = openFaqIndex === index;
                return (
                  <div key={faq.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIndex(isOpen ? null : index)}
                      className="w-full flex items-center justify-between py-4 text-left text-sm font-semibold text-[#171717] hover:text-[#8A6D36] transition-colors cursor-pointer"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#8A6D36] transition-transform duration-150 shrink-0 ml-4 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    <AnimatePresence>
                      {isOpen && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.16 }}
                          className="overflow-hidden"
                        >
                          <p className="pb-4 text-xs text-[#55534F] leading-relaxed">{faq.a}</p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Final Conversion CTA */}
        <section id="contato" className="scroll-mt-20 border-t border-[#E5E2DC] bg-[#F6F5F2] px-5 py-16 md:py-20">
          <div className="mx-auto max-w-3xl text-center">
            <h2 className="text-balance font-heading text-3xl font-semibold tracking-tight text-[#171717] md:text-4xl">
              Veja o sistema operando antes de decidir.
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm text-[#55534F] leading-relaxed md:text-base">
              Entre na Conta Demonstração pronta com agenda, comandas, comissões, estoque e Lumi IA, ou fale com nosso time comercial.
            </p>
            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Button
                onClick={handleExploreDemo}
                disabled={demoLoading}
                className="h-12 rounded-xl bg-[#171717] px-7 text-sm text-white font-semibold hover:bg-[#2B2B2B]"
              >
                <Play className="mr-2 h-4 w-4 fill-current" />
                {demoLoading ? 'Preparando Conta Demo...' : 'Explorar Conta Demo'}
              </Button>
              <Button
                variant="outline"
                onClick={() => setContactModalOpen(true)}
                className="h-12 rounded-xl border-[#D8D4CC] bg-white px-7 text-sm font-semibold text-[#171717] hover:bg-[#FAF9F7]"
              >
                <MessageSquare className="mr-2 w-4 h-4 text-[#8A6D36]" />
                Falar com consultor
              </Button>
            </div>
          </div>
        </section>
      </main>

      {/* Contact & Specialist Modal */}
      <AnimatePresence>
        {contactModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setContactModalOpen(false);
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16 }}
              className="w-full max-w-md bg-white border border-[#E5E2DC] rounded-2xl p-6 md:p-7 shadow-xl relative"
            >
              <button
                type="button"
                onClick={() => setContactModalOpen(false)}
                className="absolute top-4 right-4 p-2 text-[#6B6B6B] hover:text-[#171717] rounded-lg hover:bg-[#FAF9F7] cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="text-center space-y-2 mb-6">
                <div className="w-11 h-11 bg-[#F5F1E9] text-[#8A6D36] rounded-xl flex items-center justify-center mx-auto mb-2">
                  <PhoneCall className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-semibold text-[#171717]">Fale com um Especialista</h3>
                <p className="text-xs text-[#55534F] leading-relaxed">
                  Tire dúvidas sobre implantação, migração de cadastro ou planos para o seu salão ou clínica.
                </p>
              </div>

              <div className="space-y-3">
                <Button
                  onClick={openWhatsAppContact}
                  className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-2"
                >
                  <MessageSquare className="w-4 h-4" />
                  WhatsApp Oficial: (17) 99614-0963
                </Button>

                <Button
                  variant="outline"
                  onClick={() => {
                    setContactModalOpen(false);
                    navigate('/diagnostico');
                  }}
                  className="w-full h-11 border-[#D8D4CC] text-xs font-semibold rounded-xl text-[#171717] hover:bg-[#FAF9F7]"
                >
                  <Sparkles className="w-4 h-4 text-[#8A6D36] mr-2" />
                  Fazer Diagnóstico Estratégico
                </Button>
              </div>

              <p className="text-[11px] text-center text-[#6B6B6B] mt-4 tabular-nums">
                Segunda a sábado, das 08h às 19h · (17) 99614-0963
              </p>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Compact Floating WhatsApp Action */}
      <button
        type="button"
        onClick={openWhatsAppContact}
        aria-label="Falar pelo WhatsApp (17) 99614-0963"
        className="fixed bottom-4 right-4 z-40 flex h-11 items-center gap-2 rounded-full bg-emerald-600 px-3.5 sm:px-4 text-xs font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] hover:bg-emerald-700 cursor-pointer"
      >
        <MessageSquare className="h-4 w-4 shrink-0" />
        <span className="hidden sm:inline whitespace-nowrap">WhatsApp</span>
      </button>

      {/* Quiet Footer with mobile bottom clearance for floating button */}
      <footer className="border-t border-[#E5E2DC] bg-white px-5 pt-10 pb-20 sm:pb-12">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#171717]">
                <Sparkles className="h-3.5 w-3.5 text-[#D8C79F]" />
              </span>
              <span className="font-heading font-semibold text-base text-[#171717]">
                Lumière<span className="text-[#9F844A]">OS</span>
              </span>
            </div>
            <p className="mt-2 text-xs text-[#6B6B6B]">
              Gestão completa para salões de beleza, clínicas de estética e barbearias.
            </p>
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#55534F]">
            <button type="button" onClick={() => navigate('/login')} className="hover:text-[#171717] cursor-pointer">
              Entrar
            </button>
            <button type="button" onClick={() => go('plataforma')} className="hover:text-[#171717] cursor-pointer">
              Plataforma
            </button>
            <button type="button" onClick={() => go('lumi')} className="hover:text-[#171717] cursor-pointer">
              Lumi IA
            </button>
            <button type="button" onClick={() => go('pilares')} className="hover:text-[#171717] cursor-pointer">
              Segmentos
            </button>
            <button type="button" onClick={() => go('planos')} className="hover:text-[#171717] cursor-pointer">
              Planos
            </button>
            <button type="button" onClick={() => go('faq')} className="hover:text-[#171717] cursor-pointer">
              Dúvidas
            </button>
            <button type="button" onClick={() => navigate('/privacidade')} className="hover:text-[#171717] cursor-pointer">
              Privacidade
            </button>
            <button type="button" onClick={() => navigate('/termos')} className="hover:text-[#171717] cursor-pointer">
              Termos de Uso
            </button>
            <button
              type="button"
              onClick={openWhatsAppContact}
              className="text-emerald-700 font-semibold hover:underline cursor-pointer tabular-nums"
            >
              WhatsApp (17) 99614-0963
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#6B6B6B]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#8A6D36] shrink-0" />
            <span>© {new Date().getFullYear()} LumièreOS. Todos os direitos reservados.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
