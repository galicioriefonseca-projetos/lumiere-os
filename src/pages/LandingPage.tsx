import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  CalendarCheck2,
  Check,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  Menu,
  MessageCircle,
  Package,
  Play,
  Receipt,
  Smartphone,
  Sparkles,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import BrandLogo from '../components/brand/BrandLogo';
import { useAuth } from '../contexts/AuthContext';
import { DEMO_SALON_ID, isDemoEmailAddress } from '../lib/seedTutorialSalon';
import { planCatalog } from '../config/planPricing';

/*
 * Atenção ao index.css: ele força fundos escuros (bg-black, bg-[#0…], bg-[#1…]) para branco
 * e text-white para escuro. Nas faixas escuras desta página as cores vêm de `style`
 * ou de hex que não caem nessas regras (ex.: text-[#F5F2EC]).
 */

type BillingCycle = 'MONTHLY' | 'SEMIANNUALLY' | 'YEARLY';

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

const WHATSAPP_NUMBER = '5517996140963';
const DARK_BG = {
  backgroundColor: '#0D0C0A',
  backgroundImage:
    'radial-gradient(60rem 40rem at 10% -10%, rgba(201,164,92,0.22), transparent 60%), radial-gradient(50rem 30rem at 100% 110%, rgba(201,164,92,0.12), transparent 60%)',
};

/** Capítulos do vídeo (segundos), gerados junto com o vídeo a partir da conta demonstração. */
const VIDEO_CHAPTERS = [
  { label: 'Visão geral', start: 3.6 },
  { label: 'Agenda', start: 8.8 },
  { label: 'WhatsApp', start: 14.0 },
  { label: 'Comandas', start: 23.8 },
  { label: 'CRM', start: 28.6 },
  { label: 'Financeiro', start: 38.2 },
  { label: 'Comissões', start: 43.2 },
  { label: 'Estoque', start: 48.2 },
  { label: 'Lumi IA', start: 53.0 },
  { label: 'Equipe', start: 58.0 },
];

const PAINS: { pain: string; answer: string; icon: LucideIcon }[] = [
  {
    pain: 'A agenda vive entre o caderno e o WhatsApp',
    answer: 'Uma agenda por profissional, com status de cada horário e confirmação pelo WhatsApp.',
    icon: CalendarCheck2,
  },
  {
    pain: 'Fechar comissão toma o seu fim de semana',
    answer: 'A comissão é calculada a cada comanda fechada, com bônus e descontos por profissional.',
    icon: Receipt,
  },
  {
    pain: 'Só no fim do mês você descobre se deu lucro',
    answer: 'Receitas, despesas e saldo do período atualizados enquanto o salão funciona.',
    icon: CircleDollarSign,
  },
  {
    pain: 'Cliente some e ninguém percebe',
    answer: 'Ficha completa, funil de oportunidades e lista de clientes que pararam de voltar.',
    icon: Users,
  },
];

interface Feature {
  id: string;
  label: string;
  icon: LucideIcon;
  title: string;
  image: string;
  bullets: string[];
}

const FEATURES: Feature[] = [
  {
    id: 'agenda',
    label: 'Agenda',
    icon: CalendarCheck2,
    title: 'Agenda por profissional, com a meta da semana à vista',
    image: '/landing/agenda.webp',
    bullets: [
      'Visão por dia, semana e mês, com filtro por profissional',
      'Cores por status: agendado, confirmado, na recepção, em atendimento, concluído',
      'Pedido de confirmação pelo WhatsApp em um toque',
      'Previsão da meta: quanto já entrou, quanto está garantido e quanto falta',
      'Agendamento online pelo link do salão',
    ],
  },
  {
    id: 'comandas',
    label: 'Comandas',
    icon: ClipboardList,
    title: 'Da recepção ao caixa, sem papel',
    image: '/landing/comandas.webp',
    bullets: [
      'Fluxo em três etapas: fila, em atendimento e caixa',
      'Vários serviços e profissionais na mesma comanda',
      'Fechamento que alimenta o financeiro e as comissões',
      'Lançamento direto no caixa para vendas avulsas',
    ],
  },
  {
    id: 'crm',
    label: 'CRM e WhatsApp',
    icon: MessageCircle,
    title: 'Conversas, ficha do cliente e funil no mesmo painel',
    image: '/landing/crm.webp',
    bullets: [
      'Caixa de entrada do WhatsApp com a ficha do cliente ao lado',
      'Histórico de visitas, aniversário, preferências, anamnese e prontuário',
      'Funil de oportunidades do orçamento até o agendamento',
      'Campanhas e importação de clientes por planilha',
    ],
  },
  {
    id: 'financeiro',
    label: 'Financeiro',
    icon: CircleDollarSign,
    title: 'Saiba quanto entrou, quanto saiu e quanto sobrou',
    image: '/landing/financeiro.webp',
    bullets: [
      'Receitas, despesas, saldo acumulado e comandas em aberto',
      'Gráfico do fluxo de caixa no período escolhido',
      'Contas a pagar e a receber',
      'Exportação para Excel e impressão',
    ],
  },
  {
    id: 'comissoes',
    label: 'Comissões',
    icon: Receipt,
    title: 'Comissões prontas, sem planilha',
    image: '/landing/comissoes.webp',
    bullets: [
      'Taxa por profissional aplicada a cada atendimento',
      'Bônus e descontos individuais',
      'Pagamento em lote com histórico de repasses',
      'Comparativo entre produção, repasse e parte do salão',
    ],
  },
  {
    id: 'estoque',
    label: 'Estoque',
    icon: Package,
    title: 'Produtos e insumos sob controle',
    image: '/landing/estoque.webp',
    bullets: [
      'Alerta de estoque mínimo e de validade',
      'Custo em estoque e potencial de revenda',
      'Fornecedores, pedidos e importação de NF-e (XML)',
      'Entradas, saídas e inventário por código de barras',
    ],
  },
  {
    id: 'equipe',
    label: 'Equipe',
    icon: Users,
    title: 'Cada profissional com o próprio painel',
    image: '/landing/profissional.webp',
    bullets: [
      'O profissional vê a própria agenda, a meta e a comissão',
      'Acessos separados: proprietário, gerente, recepção, atendente e profissional',
      'Metas, checklists de qualidade e ranking da equipe',
      'Funciona no celular, como aplicativo instalado',
    ],
  },
];

const STEPS = [
  {
    title: 'Explore a demonstração',
    text: 'Entre na conta demonstração, sem cadastro, e veja agenda, comandas, financeiro e equipe com dados de exemplo.',
  },
  {
    title: 'Escolha o plano',
    text: 'Crie a conta e pague por Pix ou cartão. No plano mensal não há fidelidade nem multa para cancelar.',
  },
  {
    title: 'Comece a atender',
    text: 'Cadastre serviços, equipe e clientes (dá para importar por planilha). Se precisar, a gente ajuda pelo WhatsApp.',
  },
];

const FAQS = [
  {
    q: 'Para quais negócios o LumièreOS serve?',
    a: 'Salões de beleza, barbearias, clínicas de estética, spas e profissionais autônomos da beleza. A agenda funciona por profissional e as comandas aceitam vários serviços e profissionais no mesmo atendimento.',
  },
  {
    q: 'Posso testar antes de assinar?',
    a: 'Sim. A conta demonstração está aberta, sem cadastro: você navega por todas as áreas com dados de exemplo e pode trocar a visão entre proprietário, gerente, recepção e profissional.',
  },
  {
    q: 'Consigo trazer meus clientes e serviços?',
    a: 'Sim. Clientes podem ser importados por planilha, e o cadastro de serviços, profissionais e regras de comissão é feito no próprio sistema. Se tiver dúvida na implantação, nossa equipe ajuda pelo WhatsApp.',
  },
  {
    q: 'Como funciona o cálculo de comissões?',
    a: 'Cada profissional tem a sua taxa. Quando a comanda é fechada, o sistema calcula o repasse, e você pode lançar bônus ou descontos e pagar em lote, com histórico.',
  },
  {
    q: 'Cada profissional vê só o que é dele?',
    a: 'Sim. Os acessos são separados por cargo (proprietário, gerente, recepcionista, atendente e profissional). O profissional vê a própria agenda, metas e comissões.',
  },
  {
    q: 'Como funciona o WhatsApp?',
    a: 'Você pede a confirmação do horário pelo WhatsApp do próprio salão, direto da agenda. Na integração oficial (API do WhatsApp), as mensagens usam o número do salão e são cobradas pela Meta diretamente ao salão.',
  },
  {
    q: 'A Lumi IA tem custo extra?',
    a: 'Os recursos de inteligência artificial da Lumi usam créditos pré-pagos, com preço fixo por ação. Você acompanha o consumo por função, define um limite mensal e a compra de créditos entra no financeiro do salão.',
  },
  {
    q: 'Funciona no celular e no computador?',
    a: 'Sim. Funciona no navegador do computador, tablet e celular, e pode ser instalado como aplicativo no Android, iPhone, Windows e Mac.',
  },
  {
    q: 'Como pago e como cancelo?',
    a: 'A assinatura é cobrada por Pix ou cartão, com processamento pelo Asaas. No plano mensal não há fidelidade: você cancela quando quiser. Os planos semestral e anual têm desconto.',
  },
  {
    q: 'Meus dados ficam seguros?',
    a: 'Cada salão acessa apenas os próprios dados, com login individual por pessoa e permissões por cargo. A infraestrutura roda no Google Cloud (Firebase).',
  },
];

const CYCLES: { id: BillingCycle; label: string; discount: number }[] = [
  { id: 'MONTHLY', label: 'Mensal', discount: 0 },
  { id: 'SEMIANNUALLY', label: 'Semestral', discount: planCatalog.discounts.semiannual },
  { id: 'YEARLY', label: 'Anual', discount: planCatalog.discounts.annual },
];

const formatBRL = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(value);

const whatsappLink = (text: string) => `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;

function SectionHeading({ eyebrow, title, text, center = false }: { eyebrow: string; title: string; text?: string; center?: boolean }) {
  return (
    <div className={center ? 'text-center max-w-2xl mx-auto' : 'max-w-2xl'}>
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#9F844A]">{eyebrow}</p>
      <h2 className="mt-3 font-heading text-3xl md:text-4xl font-semibold tracking-tight text-[#171717] text-balance">{title}</h2>
      {text && <p className="mt-3 text-sm md:text-base text-[#5E5B55] leading-relaxed">{text}</p>}
    </div>
  );
}

export default function LandingPage() {
  const navigate = useNavigate();
  const { currentUser, userData, isPlatformAdmin, signInAsDemo, loading: authLoading } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [featureId, setFeatureId] = useState(FEATURES[0].id);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [activeChapter, setActiveChapter] = useState(-1);
  const videoRef = useRef<HTMLVideoElement>(null);

  // App instalado (PWA) abre direto no painel ou no login.
  useEffect(() => {
    if (authLoading) return;
    const params = new URLSearchParams(window.location.search);
    const nav = window.navigator as NavigatorWithStandalone;
    const isStandalone = Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || nav.standalone === true);
    if (params.get('source') !== 'pwa' && !isStandalone) return;
    if (currentUser && userData) {
      if (userData.role === 'platform_admin' || (isPlatformAdmin && !userData.salonId)) navigate('/master', { replace: true });
      else if (userData.role === 'professional') navigate('/dashboard/meu-painel', { replace: true });
      else navigate('/dashboard', { replace: true });
    } else if (!currentUser) {
      navigate('/login', { replace: true });
    }
  }, [authLoading, currentUser, userData, isPlatformAdmin, navigate]);

  // Perguntas frequentes como dados estruturados (resultado rico no Google).
  useEffect(() => {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'ld-faq-landing';
    script.text = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: FAQS.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    });
    document.head.appendChild(script);
    return () => script.remove();
  }, []);

  const go = (id: string) => {
    setMobileOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleExploreDemo = async () => {
    if (demoLoading) return;
    const isRealActiveUser = Boolean(
      currentUser && userData && !isDemoEmailAddress(currentUser.email) && userData.salonId !== DEMO_SALON_ID
    );
    if (isRealActiveUser) {
      navigate('/login?demo=1');
      return;
    }
    setDemoLoading(true);
    setDemoError(null);
    try {
      await signInAsDemo('landing');
      // Carregamento completo: a navegação interna às vezes ficava presa na landing
      // enquanto o painel (lazy) e a sessão terminavam de carregar.
      window.location.assign('/dashboard');
    } catch (err: unknown) {
      setDemoError(err instanceof Error ? err.message : 'Não foi possível abrir a conta demonstração agora.');
      setDemoLoading(false);
    }
  };

  const choosePlan = (id: string) => {
    navigate(`/cadastro?plan=${encodeURIComponent(id)}&planId=${encodeURIComponent(id)}&cycle=${cycle}&billingCycle=${cycle}`);
  };

  const playFrom = (seconds: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = seconds;
    void v.play().catch(() => undefined);
  };

  const onVideoTime = () => {
    const t = videoRef.current?.currentTime ?? 0;
    let idx = -1;
    VIDEO_CHAPTERS.forEach((c, i) => {
      if (t >= c.start - 0.05) idx = i;
    });
    setActiveChapter(idx);
  };

  const feature = FEATURES.find((f) => f.id === featureId) ?? FEATURES[0];
  const cycleInfo = CYCLES.find((c) => c.id === cycle) ?? CYCLES[0];
  const plans = planCatalog.plans.filter((p) => p.monthlyPrice != null);
  const enterprise = planCatalog.plans.find((p) => p.id === 'enterprise_custom');

  const demoButton = (variant: 'gold' | 'dark', id?: string) => (
    <button
      id={id}
      type="button"
      onClick={handleExploreDemo}
      disabled={demoLoading}
      className={`inline-flex items-center justify-center gap-2 rounded-full px-6 h-12 text-sm font-semibold transition-all disabled:opacity-70 cursor-pointer ${
        variant === 'gold' ? 'hover:brightness-110 shadow-[0_10px_30px_rgba(201,164,92,0.25)]' : 'bg-[#171717] hover:bg-[#2B2B2B]'
      }`}
      style={variant === 'gold' ? { backgroundColor: '#C9A45C', color: '#16120A' } : undefined}
    >
      <Play className="w-4 h-4 fill-current" />
      {demoLoading ? 'Abrindo a demonstração...' : 'Explorar a conta demonstração'}
    </button>
  );

  return (
    <div className="min-h-screen bg-[#F6F5F2] text-[#171717] font-sans selection:bg-[#B89B5E]/20">
      {/* Topo */}
      <header className="sticky top-0 z-40 border-b border-[#E5E2DC]/80 bg-[#F6F5F2]/85 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-5 h-16 flex items-center justify-between gap-4">
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="LumièreOS — início">
            <BrandLogo size="sm" showTagline={false} />
          </button>
          <nav className="hidden md:flex items-center gap-7 text-sm text-[#55534F]">
            {[
              ['demonstracao', 'Demonstração'],
              ['funcoes', 'Funções'],
              ['planos', 'Planos'],
              ['duvidas', 'Dúvidas'],
            ].map(([id, label]) => (
              <button key={id} type="button" onClick={() => go(id)} className="hover:text-[#171717] transition-colors cursor-pointer">
                {label}
              </button>
            ))}
          </nav>
          <div className="hidden md:flex items-center gap-3">
            <Link to="/login" className="text-sm font-medium text-[#55534F] hover:text-[#171717] px-2">
              Entrar
            </Link>
            <button
              type="button"
              onClick={() => go('planos')}
              className="h-10 px-5 rounded-full bg-[#171717] hover:bg-[#2B2B2B] text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              Ver planos <ArrowRight className="w-4 h-4" />
            </button>
          </div>
          <button type="button" className="md:hidden p-2 -mr-2" onClick={() => setMobileOpen((o) => !o)} aria-label="Abrir menu">
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
        {mobileOpen && (
          <div className="md:hidden border-t border-[#E5E2DC] bg-[#F6F5F2] px-5 py-4 space-y-1">
            {[
              ['demonstracao', 'Demonstração'],
              ['funcoes', 'Funções'],
              ['planos', 'Planos'],
              ['duvidas', 'Dúvidas'],
            ].map(([id, label]) => (
              <button key={id} type="button" onClick={() => go(id)} className="block w-full text-left py-2.5 text-sm font-medium">
                {label}
              </button>
            ))}
            <Link to="/login" className="block py-2.5 text-sm font-medium text-[#8A6D36]">
              Entrar
            </Link>
          </div>
        )}
      </header>

      <main>
        {/* Hero + vídeo */}
        <section id="demonstracao" className="scroll-mt-16 px-5 pt-14 pb-16 md:pt-20 md:pb-24" style={DARK_BG}>
          <div className="mx-auto max-w-6xl">
            <div className="text-center max-w-3xl mx-auto">
              <p className="inline-flex items-center gap-2 rounded-full border border-[#C9A45C]/30 px-3.5 py-1 text-xs text-[#D8C79F]">
                <Sparkles className="w-3.5 h-3.5" /> Para salões, barbearias, clínicas de estética e spas
              </p>
              <h1 className="mt-6 font-heading text-4xl sm:text-5xl md:text-6xl font-semibold tracking-tight leading-[1.05] text-[#F5F2EC] text-balance">
                A gestão do seu salão <span className="text-[#C9A45C]">em um só lugar.</span>
              </h1>
              <p className="mt-5 text-base md:text-lg text-[#B9B2A5] leading-relaxed max-w-2xl mx-auto">
                Agenda, comandas, comissões, financeiro, estoque e WhatsApp conectados. Menos planilha e caderno, mais
                tempo para atender.
              </p>
              <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
                {demoButton('gold', 'btn-landing-demo-account')}
                <button
                  type="button"
                  onClick={() => playFrom(0)}
                  className="inline-flex items-center justify-center gap-2 rounded-full px-6 h-12 text-sm font-semibold border border-[#C9A45C]/40 text-[#F5F2EC] hover:border-[#C9A45C] transition-colors cursor-pointer"
                >
                  Assistir ao vídeo (1 min)
                </button>
              </div>
              {demoError && <p className="mt-3 text-sm text-[#F2A08F]">{demoError}</p>}
              <p className="mt-5 text-xs text-[#8F887B]">
                Sem cadastro para testar · Sem fidelidade no plano mensal · Pix ou cartão
              </p>
            </div>

            <div className="mt-12 md:mt-14">
              <div className="rounded-2xl md:rounded-3xl p-1.5 md:p-2 border border-[#C9A45C]/25 shadow-[0_40px_120px_rgba(0,0,0,0.55)]" style={{ backgroundColor: '#1C1914' }}>
                <video
                  ref={videoRef}
                  className="w-full rounded-xl md:rounded-2xl aspect-video"
                  style={{ backgroundColor: '#0D0C0A' }}
                  src="/videos/lumiereos-demo.mp4"
                  poster="/videos/lumiereos-demo-poster.webp"
                  controls
                  playsInline
                  preload="none"
                  onTimeUpdate={onVideoTime}
                  aria-label="Vídeo de demonstração do LumièreOS"
                />
              </div>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {VIDEO_CHAPTERS.map((c, i) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => playFrom(c.start)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                      activeChapter === i ? 'border-[#C9A45C] text-[#16120A]' : 'border-[#C9A45C]/25 text-[#CFC7B8] hover:border-[#C9A45C]/70'
                    }`}
                    style={activeChapter === i ? { backgroundColor: '#C9A45C' } : undefined}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-center text-[11px] text-[#7D776B]">
                Telas reais do sistema, gravadas na conta demonstração com dados de exemplo.
              </p>
            </div>
          </div>
        </section>

        {/* Dores */}
        <section className="px-5 py-16 md:py-24 bg-white border-b border-[#E5E2DC]">
          <div className="mx-auto max-w-6xl">
            <SectionHeading
              eyebrow="Por que trocar"
              title="Se alguma dessas acontece no seu salão, o LumièreOS resolve."
            />
            <div className="mt-10 grid gap-4 sm:grid-cols-2">
              {PAINS.map(({ pain, answer, icon: Icon }) => (
                <div key={pain} className="rounded-2xl border border-[#E5E2DC] bg-[#FAF9F7] p-6 flex gap-4">
                  <span className="w-11 h-11 rounded-xl bg-[#B89B5E]/10 border border-[#B89B5E]/25 flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5 text-[#8A6D36]" />
                  </span>
                  <div>
                    <p className="font-semibold text-[#171717]">{pain}</p>
                    <p className="mt-1.5 text-sm text-[#5E5B55] leading-relaxed">{answer}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Funções com telas reais */}
        <section id="funcoes" className="scroll-mt-16 px-5 py-16 md:py-24">
          <div className="mx-auto max-w-6xl">
            <SectionHeading
              eyebrow="Funções"
              title="Tudo o que o dia a dia do salão pede"
              text="Estas são telas reais do sistema. Escolha uma área para ver como funciona."
            />
            <div className="mt-8 -mx-5 px-5 overflow-x-auto">
              <div className="flex gap-2 w-max">
                {FEATURES.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFeatureId(id)}
                    className={`inline-flex items-center gap-2 rounded-full px-4 h-10 text-sm font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      featureId === id
                        ? 'bg-[#171717] border-[#171717]'
                        : 'bg-white border-[#E5E2DC] text-[#44423E] hover:border-[#B89B5E]/60'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] items-center">
              <div>
                <h3 className="font-heading text-2xl font-semibold tracking-tight text-[#171717]">{feature.title}</h3>
                <ul className="mt-5 space-y-3">
                  {feature.bullets.map((b) => (
                    <li key={b} className="flex gap-3 text-sm text-[#44423E] leading-relaxed">
                      <Check className="w-4 h-4 mt-0.5 text-[#8A6D36] shrink-0" />
                      {b}
                    </li>
                  ))}
                </ul>
                <div className="mt-7">{demoButton('dark')}</div>
              </div>
              <div className="rounded-2xl border border-[#E5E2DC] bg-white p-1.5 shadow-[0_24px_60px_rgba(23,23,23,0.10)]">
                <div className="flex items-center gap-1.5 px-3 py-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#E86B5F]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F0BF50]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#62C468]" />
                </div>
                <img
                  key={feature.id}
                  src={feature.image}
                  alt={`Tela de ${feature.label} do LumièreOS`}
                  width={1440}
                  height={773}
                  loading="lazy"
                  className="w-full h-auto rounded-xl border border-[#EFECE6]"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Para quem */}
        <section className="px-5 py-14 bg-white border-y border-[#E5E2DC]">
          <div className="mx-auto max-w-6xl grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Salões de beleza', 'Vários profissionais, assistentes e serviços na mesma comanda.'],
              ['Barbearias', 'Agenda rápida, encaixes, venda de produtos e comissão separada.'],
              ['Clínicas de estética e spas', 'Anamnese, prontuário e histórico de procedimentos por cliente.'],
              ['Autônomos e studios', 'Agenda, clientes e caixa organizados no celular.'],
            ].map(([t, d]) => (
              <div key={t} className="rounded-2xl border border-[#E5E2DC] p-5">
                <p className="font-semibold text-[#171717]">{t}</p>
                <p className="mt-1.5 text-sm text-[#5E5B55] leading-relaxed">{d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Como começar */}
        <section className="px-5 py-16 md:py-24">
          <div className="mx-auto max-w-6xl">
            <SectionHeading eyebrow="Como começar" title="Do teste ao primeiro atendimento em três passos" />
            <ol className="mt-10 grid gap-4 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="rounded-2xl border border-[#E5E2DC] bg-white p-6">
                  <span className="font-heading text-3xl font-semibold text-[#C9A45C]">{String(i + 1).padStart(2, '0')}</span>
                  <p className="mt-3 font-semibold text-[#171717]">{s.title}</p>
                  <p className="mt-1.5 text-sm text-[#5E5B55] leading-relaxed">{s.text}</p>
                </li>
              ))}
            </ol>
            <div className="mt-8 flex flex-wrap items-center gap-3 text-xs text-[#6B6B6B]">
              <span className="inline-flex items-center gap-1.5"><Smartphone className="w-4 h-4 text-[#8A6D36]" /> Instala no celular como aplicativo</span>
              <span className="inline-flex items-center gap-1.5"><BarChart3 className="w-4 h-4 text-[#8A6D36]" /> Relatórios por período, equipe e serviço</span>
            </div>
          </div>
        </section>

        {/* Planos */}
        <section id="planos" className="scroll-mt-16 px-5 py-16 md:py-24 bg-white border-y border-[#E5E2DC]">
          <div className="mx-auto max-w-6xl">
            <SectionHeading
              center
              eyebrow="Planos"
              title="Preço claro, sem taxa escondida"
              text="Escolha pelo tamanho da sua equipe. Dá para mudar de plano depois."
            />
            <div className="mt-8 flex justify-center">
              <div className="inline-flex rounded-full border border-[#E5E2DC] bg-[#FAF9F7] p-1">
                {CYCLES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCycle(c.id)}
                    className={`rounded-full px-4 h-9 text-xs font-semibold transition-colors cursor-pointer ${
                      cycle === c.id ? 'bg-[#171717]' : 'text-[#55534F] hover:text-[#171717]'
                    }`}
                  >
                    {c.label}
                    {c.discount > 0 && <span className={cycle === c.id ? '' : 'text-[#8A6D36]'}> −{Math.round(c.discount * 100)}%</span>}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
              {plans.map((plan) => {
                const highlight = Boolean(plan.badge);
                const monthly = Math.round((plan.monthlyPrice as number) * (1 - cycleInfo.discount));
                return (
                  <div
                    key={plan.id}
                    className={`relative flex flex-col rounded-2xl border p-6 ${
                      highlight ? 'border-[#B89B5E] bg-[#FFFDF8] shadow-[0_20px_50px_rgba(184,155,94,0.15)]' : 'border-[#E5E2DC] bg-white'
                    }`}
                  >
                    {plan.badge && (
                      <span className="absolute -top-3 left-6 rounded-full px-3 py-1 text-[11px] font-semibold" style={{ backgroundColor: '#C9A45C', color: '#16120A' }}>
                        {plan.badge}
                      </span>
                    )}
                    <p className="text-[11px] font-semibold text-[#8A6D36]">Até {plan.maxProfessionals} profissionais</p>
                    <h3 className="mt-1 text-xl font-semibold text-[#171717]">{plan.name}</h3>
                    <p className="mt-2 text-xs text-[#5E5B55] leading-relaxed min-h-[48px]">{plan.description}</p>
                    <div className="mt-5 flex items-baseline gap-1">
                      <span className="font-heading text-3xl font-semibold tracking-tight tabular-nums">{formatBRL(monthly)}</span>
                      <span className="text-xs text-[#6B6B6B]">/mês</span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#8A6D36] min-h-[16px] tabular-nums">
                      {cycle === 'MONTHLY'
                        ? 'Sem fidelidade'
                        : `Economia de ${formatBRL(Math.round((plan.monthlyPrice as number) * cycleInfo.discount * 12))} por ano`}
                    </p>
                    <ul className="mt-5 flex-1 space-y-2 border-t border-[#E5E2DC] pt-5">
                      {plan.features.map((f) => (
                        <li key={f} className="flex gap-2 text-xs text-[#44423E] leading-snug">
                          <Check className="w-3.5 h-3.5 mt-0.5 text-[#8A6D36] shrink-0" />
                          {f}
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      onClick={() => choosePlan(plan.id)}
                      className={`mt-6 h-11 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        highlight ? 'bg-[#171717] hover:bg-[#2B2B2B]' : 'border border-[#171717]/80 text-[#171717] hover:bg-[#F5F1E9]'
                      }`}
                    >
                      Escolher {plan.name} <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <div className="rounded-2xl border border-[#E5E2DC] bg-[#FAF9F7] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="font-semibold text-[#171717]">Não sabe qual plano escolher?</p>
                  <p className="mt-1 text-sm text-[#5E5B55]">Responda algumas perguntas e receba uma indicação.</p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/diagnostico')}
                  className="h-10 px-5 rounded-full border border-[#171717]/80 text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 hover:bg-[#F5F1E9] cursor-pointer"
                >
                  Fazer o diagnóstico <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              {enterprise && (
                <div className="rounded-2xl border border-[#E5E2DC] bg-[#FAF9F7] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold text-[#171717]">{enterprise.name}: redes e grandes operações</p>
                    <p className="mt-1 text-sm text-[#5E5B55]">Implantação, integrações e suporte sob medida.</p>
                  </div>
                  <a
                    href={whatsappLink('Olá! Quero conversar sobre o plano Enterprise do LumièreOS.')}
                    target="_blank"
                    rel="noreferrer"
                    className="h-10 px-5 rounded-full border border-[#171717]/80 text-sm font-semibold text-[#171717] inline-flex items-center gap-1.5 shrink-0 hover:bg-[#F5F1E9]"
                  >
                    Falar com a equipe <ArrowRight className="w-4 h-4" />
                  </a>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Dúvidas */}
        <section id="duvidas" className="scroll-mt-16 px-5 py-16 md:py-24">
          <div className="mx-auto max-w-3xl">
            <SectionHeading center eyebrow="Dúvidas" title="Perguntas frequentes" />
            <div className="mt-10 divide-y divide-[#E5E2DC] border-y border-[#E5E2DC]">
              {FAQS.map((f, i) => {
                const open = openFaq === i;
                return (
                  <div key={f.q}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenFaq(open ? null : i)}
                      className="w-full flex items-center justify-between gap-4 py-5 text-left font-semibold text-[#171717] hover:text-[#8A6D36] transition-colors cursor-pointer"
                    >
                      {f.q}
                      <ChevronDown className={`w-4 h-4 text-[#8A6D36] shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && <p className="pb-5 -mt-1 text-sm text-[#5E5B55] leading-relaxed">{f.a}</p>}
                  </div>
                );
              })}
            </div>
            <p className="mt-6 text-center text-sm text-[#5E5B55]">
              Ficou alguma dúvida?{' '}
              <a
                href={whatsappLink('Olá! Tenho uma dúvida sobre o LumièreOS.')}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[#8A6D36] hover:underline"
              >
                Pergunte pelo WhatsApp
              </a>
            </p>
          </div>
        </section>

        {/* Chamada final */}
        <section className="px-5 py-16 md:py-20" style={DARK_BG}>
          <div className="mx-auto max-w-3xl text-center">
            <h2 className="font-heading text-3xl md:text-4xl font-semibold tracking-tight text-[#F5F2EC] text-balance">
              Veja o sistema funcionando antes de decidir
            </h2>
            <p className="mt-4 text-[#B9B2A5]">
              A conta demonstração já tem agenda, comandas, financeiro e equipe preenchidos. Leva um clique.
            </p>
            <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
              {demoButton('gold')}
              <a
                href={whatsappLink('Olá! Gostaria de conversar sobre o LumièreOS para o meu negócio.')}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-full px-6 h-12 text-sm font-semibold border border-[#C9A45C]/40 text-[#F5F2EC] hover:border-[#C9A45C] transition-colors"
              >
                <MessageCircle className="w-4 h-4" /> Falar pelo WhatsApp
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="px-5 py-10 border-t border-[#E5E2DC] pb-24 md:pb-10">
        <div className="mx-auto max-w-6xl flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <BrandLogo size="sm" />
            <p className="mt-3 text-xs text-[#6B6B6B]">© {new Date().getFullYear()} LumièreOS. Todos os direitos reservados.</p>
          </div>
          <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-[#55534F]">
            <Link to="/login" className="hover:text-[#171717]">Entrar</Link>
            <button type="button" onClick={() => go('planos')} className="hover:text-[#171717] cursor-pointer">Planos</button>
            <button type="button" onClick={() => go('duvidas')} className="hover:text-[#171717] cursor-pointer">Dúvidas</button>
            <Link to="/privacidade" className="hover:text-[#171717]">Privacidade</Link>
            <Link to="/termos" className="hover:text-[#171717]">Termos de uso</Link>
          </nav>
        </div>
      </footer>

      <a
        href={whatsappLink('Olá! Gostaria de conversar sobre o LumièreOS.')}
        target="_blank"
        rel="noreferrer"
        aria-label="Falar pelo WhatsApp"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-[#25D366] px-4 h-12 text-sm font-semibold text-[#FFFFFF] shadow-[0_10px_30px_rgba(37,211,102,0.35)] hover:brightness-105"
      >
        <MessageCircle className="w-5 h-5" />
        <span className="hidden sm:inline">WhatsApp</span>
      </a>
    </div>
  );
}
