import { ClientMissionsPanel } from '@/components/portal/ClientMissionsPanel';
import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { 
  Building2, 
  FileText, 
  TrendingUp, 
  Briefcase, 
  ShieldCheck, 
  ExternalLink, 
  Download, 
  Calendar, 
  DollarSign, 
  Users, 
  Target, 
  Phone, 
  Mail, 
  MessageSquare, 
  MessageSquareQuote,
  LogOut, 
  Loader2, 
  Sparkles, 
  CheckCircle2, 
  Clock, 
  AlertCircle,
  Eye,
  ArrowRight,
  Filter,
  MapPin,
  Navigation,
  Search,
  Star,
  Zap,
  CalendarCheck,
  Globe,
  Home
} from 'lucide-react';
import { toast } from 'sonner';
import { ClientReport, ClientContract, ClientApproval, ClientTicket, ClientDeliverable, ClientMission } from '../../types';
import ApprovalsWorkflowTab from '@/components/portal/ApprovalsWorkflowTab';
import DeliverablesCalendarTab from '@/components/portal/DeliverablesCalendarTab';
import AdditionalServicesTab from '@/components/portal/AdditionalServicesTab';
import ReportsAnalyticsTab from '@/components/portal/ReportsAnalyticsTab';
import LocalScoreReportView from '@/components/portal/LocalScoreReportView';
import LocalScoreEvolutionCard from '@/components/portal/LocalScoreEvolutionCard';
import GrowthJourneyView from '@/components/portal/GrowthJourneyView';
import ClientSurveyPanel from '@/components/portal/ClientSurveyPanel';
import type { ClientSurvey } from '@/lib/clientSurvey';
import { buildGrowthReport, parseYmd } from '@/lib/growthReport';
import { openContractPdf } from '@/lib/contractFile';
import GoogleBusinessMap from '@/components/maps/GoogleBusinessMap';
import { AgencyWorkLogCard, DeliveryPushOptInCard, ReviewRequestCard } from '@/components/portal/ClientLoyaltyPanels';
import PortalHome, { type PortalHomeTarget } from '@/components/portal/PortalHome';

interface ClientPortalData {
  agency: {
    id: string;
    name: string;
    ownerName: string;
    phone: string;
    email: string;
    city: string;
    state: string;
    isGf?: boolean;
  };
  client: {
    id: string;
    name: string;
    contactName: string;
    email: string;
    phone: string;
    googleReviewUrl?: string;
    googleProfileUrl?: string;
  };
  reports: ClientReport[];
  contracts: ClientContract[];
  approvals: any[];
  tickets: any[];
  deliverables: any[];
  missions?: ClientMission[];
  surveys?: ClientSurvey[];
  agencyReviewUrl?: string;
  isPreview: boolean;
}

export default function ClientPortalPage() {
  const { currentUser, userData, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const validTabs = ['home', 'work', 'growth', 'survey', 'reports', 'missions', 'approvals', 'calendar', 'contracts', 'services'];
  // O Início é a porta de entrada: cartões grandes, fáceis de entender e de tocar
  const queryTab = searchParams.get('tab') || 'home';
  const initialTab = validTabs.includes(queryTab) ? (queryTab as any) : 'home';

  const [activeTab, setActiveTab] = useState<
    'home' | 'work' | 'growth' | 'survey' | 'reports' | 'missions' | 'approvals' | 'calendar' | 'contracts' | 'services'
  >(initialTab);

  // Tamanho da letra escolhido pelo cliente (fica salvo neste aparelho)
  const [fontScale, setFontScale] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('lumiere_portal_font_scale'));
      return [1, 1.15, 1.3].includes(saved) ? saved : 1;
    } catch {
      return 1;
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.fontSize;
    root.style.fontSize = fontScale === 1 ? '' : `${16 * fontScale}px`;
    try {
      localStorage.setItem('lumiere_portal_font_scale', String(fontScale));
    } catch {
      // armazenamento indisponível
    }
    return () => {
      root.style.fontSize = previous;
    };
  }, [fontScale]);
  const cycleFontScale = () => setFontScale((v) => (v === 1 ? 1.15 : v === 1.15 ? 1.3 : 1));

  /** Troca de aba sem perder a pré-visualização da agência. */
  const goToTab = (tab: typeof activeTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', tab);
        return next;
      },
      { replace: true }
    );
  };
  const previewClientParam = searchParams.get('previewClient') || '';
  const previewSalonParam = searchParams.get('previewSalon') || '';
  const [loading, setLoading] = useState(true);
  const [portalData, setPortalData] = useState<ClientPortalData | null>(null);
  const [selectedReport, setSelectedReport] = useState<ClientReport | null>(null);
  const [selectedContract, setSelectedContract] = useState<ClientContract | null>(null);

  const loadPortal = async () => {
    try {
      // O portal só abre com login; o ?token= antigo não dá mais acesso aos dados
      if (!currentUser) return;

      const idToken = await currentUser.getIdToken();
      const previewClientId = searchParams.get('previewClient') || '';
      const previewSalonId = searchParams.get('previewSalon') || '';
      const queryParams = new URLSearchParams();
      if (previewClientId) queryParams.set('clientId', previewClientId);
      if (previewSalonId) queryParams.set('salonId', previewSalonId);

      const headers: Record<string, string> = {};
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      }

      const res = await fetch(`/api/client-portal/client-view?${queryParams.toString()}`, {
        headers
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível carregar os dados do portal.');
      }

      setPortalData(data);
    } catch (err: any) {
      console.error('Erro ao carregar portal do cliente:', err);
      toast.error(err.message || 'Falha ao sincronizar área do cliente.');
    } finally {
      setLoading(false);
    }
  };

  // Logado, o ?token= do link antigo não serve mais: tira da barra de endereço
  useEffect(() => {
    if (!currentUser) return;
    if (searchParams.get('token') || searchParams.get('invite')) {
      const next = new URLSearchParams(searchParams);
      next.delete('token');
      next.delete('invite');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  // Recarrega só quando muda quem está vendo (não ao trocar de aba).
  useEffect(() => {
    loadPortal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, previewClientParam, previewSalonParam]);

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
  };

  const handleWhatsAppSupport = () => {
    if (!portalData?.agency?.phone) {
      toast.info('Telefone da agência não cadastrado.');
      return;
    }
    const cleanPhone = portalData.agency.phone.replace(/\D/g, '');
    const message = encodeURIComponent(`Olá! Sou ${portalData.client.name} e gostaria de falar sobre nossos relatórios e projetos de marketing.`);
    window.open(`https://wa.me/55${cleanPhone}?text=${message}`, '_blank');
  };

  const isProfessionalOrStaff = userData?.role === 'professional' || userData?.role === 'receptionist' || userData?.role === 'attendant';

  if (!loading && isProfessionalOrStaff) {
    return (
      <div className="min-h-dvh bg-[#061A14] text-white flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0A261E] border border-amber-500/30 p-8 rounded-2xl text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 mx-auto">
            <Building2 className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold">Acesso Restrito ao Proprietário</h2>
          <p className="text-sm text-[#8FAEA2] leading-relaxed">
            O Portal do Cliente (GMN, relatórios e métricas da empresa) é de acesso exclusivo para o(a) proprietário(a) do salão. Como profissional, acesse seu painel de atendimentos, agenda e metas semanais.
          </p>
          <div className="pt-2">
            <Button onClick={() => navigate('/dashboard')} className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-10 rounded-xl cursor-pointer">
              Ir para Meu Painel
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-dvh bg-[#061A14] flex flex-col items-center justify-center p-4">
        <Loader2 className="w-8 h-8 animate-spin text-[#DFC498] mb-3" />
        <p className="text-[#8FAEA2] text-sm">Carregando seu portal do cliente...</p>
      </div>
    );
  }

  if (!portalData) {
    return (
      <div className="min-h-dvh bg-[#061A14] text-white flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0A261E] border border-white/10 p-8 rounded-2xl text-center">
          <AlertCircle className="w-10 h-10 text-yellow-500 mx-auto mb-4" />
          <h2 className="text-xl font-bold mb-2">Área do Cliente</h2>
          <p className="text-sm text-[#8FAEA2] mb-6">
            Não encontramos dados vinculados a este usuário. Se você é um cliente, solicite o link de convite à agência.
          </p>
          <Button onClick={() => navigate('/login')} className="bg-[#DFC498] text-[#04140F]">
            Voltar ao Login
          </Button>
        </div>
      </div>
    );
  }

  const { agency, client, reports, contracts, approvals = [], tickets = [], deliverables = [], missions = [], surveys = [], isPreview } = portalData;
  // Pesquisa em destaque: a pendente; se não houver, a última respondida
  const pendingSurvey = surveys.find((sv) => sv.status === 'pending') || null;
  const shownSurvey = pendingSurvey || surveys.find((sv) => sv.status === 'answered') || null;
  const pendingMissions = missions.filter((m) => m.owner !== 'agency' && m.status !== 'done').length;
  /** PDF guardado no sistema tem prioridade; o link externo fica como alternativa. */
  const openSignedContract = (contract: ClientContract) => {
    if (contract.signedFile && currentUser) {
      openContractPdf(contract.id, currentUser.getIdToken(), contract.signedFile.name).catch((err) => toast.error(err.message));
      return;
    }
    if (contract.signedDocumentUrl) window.open(contract.signedDocumentUrl, '_blank');
  };

  // Cálculo leve e puro (sem hook: fica depois dos retornos de carregamento)
  const growthReport = buildGrowthReport({ reports, contracts, deliverables, approvals, missions });

  const agencyShortName = agency.isGf ? 'GF' : agency.name;
  const firstName = String(client.contactName || client.name || '').trim().split(/\s+/)[0] || 'tudo bem';
  const todayYmdLocal = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const monthName = new Date().toLocaleDateString('pt-BR', { month: 'long' });
  const deliveriesThisMonth = deliverables.filter(
    (d) => d.status === 'completed' && String(d.dueDate || '').startsWith(todayYmdLocal.slice(0, 7)) && String(d.dueDate || '') <= todayYmdLocal
  ).length;
  const latestReportPeriod = [...reports].sort((a: any, b: any) => String(b.periodKey || '').localeCompare(String(a.periodKey || '')))[0]?.period;
  const openFromHome = (target: PortalHomeTarget) => {
    if (target === 'reviews') {
      goToTab('work');
      setTimeout(() => document.getElementById('pedir-avaliacoes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350);
      return;
    }
    goToTab(target);
  };
  const SECTION_TITLES: Partial<Record<typeof activeTab, { title: string; text: string }>> = {
    work: { title: `O que a ${agencyShortName} fez por você`, text: 'Cada postagem, foto e ajuste feito no seu perfil, com a data.' },
    growth: { title: 'Seus resultados no Google', text: 'Como as pessoas encontram e procuram seu negócio, mês a mês.' },
    reports: { title: 'Relatórios do mês', text: 'Toque em um relatório para ver os detalhes.' },
    missions: { title: 'Seu plano de ação', text: 'As próximas etapas, em ordem. Algumas dependem de você.' },
    services: { title: 'Pedir um novo serviço', text: 'Escolha o que precisa e a gente entra em contato.' },
    contracts: { title: 'Seu contrato', text: 'O que está combinado entre você e a ' + agencyShortName + '.' },
    survey: { title: 'Pesquisa de satisfação', text: 'Sua opinião ajuda a gente a melhorar.' },
  };
  const sectionHeader = SECTION_TITLES[activeTab];

  const pendingApprovalsCount = approvals.filter((a: any) => a.status === 'pending').length;
  const openTicketsCount = tickets.filter((t: any) => t.status === 'open' || t.status === 'in_progress').length;

  return (
    <div className="min-h-dvh bg-[#061A14] text-[#F5F9F7] flex flex-col">
      {/* Top Banner if in Preview Mode */}
      {isPreview && (
        <div className="bg-[#DFC498] text-[#04140F] px-4 py-2 text-xs font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4" />
            <span>Modo Visualização da Agência: Você está vendo a Área do Cliente como seus clientes veem.</span>
          </div>
          <Link
            to="/dashboard/area-do-cliente"
            className="underline hover:opacity-80 font-bold flex items-center gap-1"
          >
            Voltar para Gestão da Agência <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* Cabeçalho */}
      <header className="border-b border-[#17473A]/80 bg-[#061A14]/95 backdrop-blur-md sticky top-0 z-40 px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <button type="button" onClick={() => goToTab('home')} className="flex items-center gap-3 min-w-0 text-left cursor-pointer" aria-label="Voltar para o início">
            {agency.isGf ? (
              <img src="/gf-logo.webp" alt="GF Soluções Digitais" className="w-11 h-11 rounded-full object-cover shrink-0 border border-[#17473A]" />
            ) : (
              <span className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#DFC498] to-[#997C4D] flex items-center justify-center text-[#04140F] shrink-0">
                <Building2 className="w-5 h-5" />
              </span>
            )}
            <span className="min-w-0">
              <span className="block text-xs text-[#8FAEA2]">Área do Cliente {agency.isGf ? 'GF' : `· ${agency.name}`}</span>
              <span className="block text-base font-bold text-white truncate">{client.name}</span>
            </span>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={cycleFontScale}
              className="h-10 px-3 rounded-xl border border-white/10 hover:bg-white/5 text-white font-bold cursor-pointer flex items-center gap-1"
              aria-label="Aumentar ou diminuir o tamanho da letra"
              title="Tamanho da letra"
            >
              <span className="text-sm">A</span>
              <span className="text-lg leading-none">A</span>
              <span className="hidden sm:inline text-xs font-medium text-[#8FAEA2] ml-1">
                {fontScale === 1 ? 'Letra normal' : fontScale === 1.15 ? 'Letra grande' : 'Letra maior'}
              </span>
            </button>
            {userData?.role && userData.role !== 'client' && (
              <Button
                onClick={() => navigate('/dashboard')}
                variant="outline"
                size="sm"
                className="hidden md:flex border-[#DFC498]/30 bg-[#DFC498]/10 hover:bg-[#DFC498]/20 text-[#DFC498] text-xs font-semibold rounded-xl h-10 gap-1.5"
              >
                <Home className="w-4 h-4" /> Painel
              </Button>
            )}
            <Button
              onClick={handleWhatsAppSupport}
              className="hidden sm:flex bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl h-10 gap-2"
            >
              <Phone className="w-4 h-4" /> Falar com a {agencyShortName}
            </Button>
            <Button
              onClick={logout}
              variant="outline"
              size="sm"
              className="border-white/10 hover:bg-white/5 text-[#8FAEA2] hover:text-white rounded-xl h-10 text-sm gap-1.5"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sair</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Menu de cima (computador e tablet). No celular fica o menu de baixo. */}
      <nav className="hidden sm:block border-b border-[#17473A]/60 bg-[#061A14] px-6 sticky top-[69px] z-30">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center gap-x-6">
          {(
            [
              { id: 'home', label: 'Início', icon: <Home className="w-4 h-4" /> },
              { id: 'work', label: 'O que fizemos', icon: <CheckCircle2 className="w-4 h-4" />, badge: deliveriesThisMonth },
              { id: 'growth', label: growthReport.mode === 'project' ? 'Antes e depois' : 'Resultados', icon: <TrendingUp className="w-4 h-4" /> },
              { id: 'reports', label: 'Relatórios', icon: <FileText className="w-4 h-4" /> },
              { id: 'missions', label: 'Plano de ação', icon: <Target className="w-4 h-4" />, badge: pendingMissions },
              shownSurvey && { id: 'survey', label: 'Pesquisa', icon: <MessageSquareQuote className="w-4 h-4" />, badge: pendingSurvey ? 1 : 0 },
              contracts.length > 0 && { id: 'contracts', label: 'Contrato', icon: <Briefcase className="w-4 h-4" /> },
              { id: 'services', label: 'Pedir serviço', icon: <Sparkles className="w-4 h-4" /> },
            ].filter(Boolean) as Array<{ id: typeof activeTab; label: string; icon: React.ReactNode; badge?: number }>
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => goToTab(t.id)}
              className={`py-3.5 text-sm font-semibold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === t.id ? 'border-[#DFC498] text-[#DFC498]' : 'border-transparent text-[#8FAEA2] hover:text-white'
              }`}
            >
              {t.icon}
              {t.label}
              {!!t.badge && <span className="bg-emerald-600 text-white text-[11px] font-bold px-1.5 rounded-full">{t.badge}</span>}
            </button>
          ))}
        </div>
      </nav>

      {/* Main Body */}
      <main className="max-w-5xl w-full mx-auto p-4 sm:p-6 pb-28 sm:pb-10 flex-1 space-y-6">
        {sectionHeader && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => goToTab('home')}
              className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-white/10 hover:bg-white/5 text-sm font-semibold text-white cursor-pointer"
            >
              <ArrowRight className="w-4 h-4 rotate-180" /> Voltar para o início
            </button>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-white">{sectionHeader.title}</h2>
              <p className="text-sm sm:text-base text-[#8FAEA2]">{sectionHeader.text}</p>
            </div>
          </div>
        )}

        {pendingSurvey && activeTab === 'home' && (
          <button
            type="button"
            onClick={() => goToTab('survey')}
            className="w-full text-left rounded-2xl border border-[#E9DCC0] p-4 sm:p-5 flex items-center gap-4 transition-shadow hover:shadow-md"
            style={{ background: 'linear-gradient(120deg,#FFFFFF,#F6F1E6)' }}
          >
            <span className="w-11 h-11 shrink-0 rounded-2xl bg-white border border-[#E9DCC0] flex items-center justify-center">
              <MessageSquareQuote className="w-5 h-5 text-[#8A6D36]" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-[#171717]">Sua opinião importa: {pendingSurvey.title.toLowerCase()}</span>
              <span className="block text-xs text-[#6B6B6B]">Leva uns 2 minutos e ajuda a {agency.name} a fazer um trabalho ainda melhor para você.</span>
            </span>
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold" style={{ backgroundColor: '#171717', color: '#FFFFFF' }}>
              Responder
            </span>
          </button>
        )}

        {activeTab === 'survey' && shownSurvey && (
          <ClientSurveyPanel
            key={shownSurvey.id}
            survey={shownSurvey}
            agencyName={agency.name}
            agencyReviewUrl={portalData.agencyReviewUrl}
            isPreview={isPreview}
            getIdToken={() => (currentUser ? currentUser.getIdToken() : Promise.reject(new Error('Entre novamente.')))}
            onAnswered={(updated) =>
              setPortalData((prev) => (prev ? { ...prev, surveys: (prev.surveys || []).map((sv) => (sv.id === updated.id ? updated : sv)) } : prev))
            }
          />
        )}

        {/* Link da pesquisa já respondida/cancelada cai na Evolução */}
        {activeTab === 'home' && <DeliveryPushOptInCard userId={currentUser?.uid || ''} agencyName={agencyShortName} isPreview={isPreview} />}
        {activeTab === 'home' && (
          <PortalHome
            firstName={firstName}
            agencyShortName={agencyShortName}
            monthName={monthName}
            deliveriesThisMonth={deliveriesThisMonth}
            reportsCount={reports.length}
            latestReportPeriod={latestReportPeriod}
            pendingMissions={pendingMissions}
            hasContracts={contracts.length > 0}
            hasReviewTool={Boolean(client.googleReviewUrl)}
            onOpen={openFromHome}
            onWhatsApp={handleWhatsAppSupport}
          />
        )}

        {activeTab === 'work' && (
          <>
            <AgencyWorkLogCard deliverables={deliverables} agencyName={agencyShortName} googleProfileUrl={client.googleProfileUrl} />
            {deliverables.length === 0 && (
              <div className="rounded-2xl border border-[#17473A] bg-[#0A261E] p-6 text-center text-base text-[#8FAEA2]">
                As entregas aparecem aqui conforme forem feitas.
              </div>
            )}
            <div id="pedir-avaliacoes" className="scroll-mt-24">
              <ReviewRequestCard googleReviewUrl={client.googleReviewUrl} businessName={client.name} />
            </div>
          </>
        )}

        {(activeTab === 'growth' || (activeTab === 'survey' && !shownSurvey)) && (
          <GrowthJourneyView
            report={growthReport}
            agencyName={agency.name}
            clientName={client.name}
            showRenewal={isPreview}
            onOpenFullReport={() => {
              const qs = new URLSearchParams();
              if (previewClientParam) qs.set('previewClient', previewClientParam);
              if (previewSalonParam) qs.set('previewSalon', previewSalonParam);
              navigate(`/portal/evolucao${qs.toString() ? `?${qs.toString()}` : ''}`);
            }}
          />
        )}

        {activeTab === 'missions' && (
          <ClientMissionsPanel
            missions={missions}
            agencyName={agency.name}
            getIdToken={async () => (currentUser ? currentUser.getIdToken() : null)}
            readOnly={isPreview}
            onChanged={(m) =>
              setPortalData((prev) => (prev ? { ...prev, missions: (prev.missions || []).map((x) => (x.id === m.id ? m : x)) } : prev))
            }
          />
        )}

        {/* TAB 1: RELATÓRIOS & ANÁLISE DO GOOGLE MEU NEGÓCIO */}
        {activeTab === 'reports' && (
          <LocalScoreEvolutionCard reports={reports} onOpenReport={(report) => setSelectedReport(report)} />
        )}
        {activeTab === 'reports' && (
          reports.some((r) => r.reportType !== 'local_score') || !reports.some((r) => r.reportType === 'local_score')
        ) && (
          <ReportsAnalyticsTab
            reports={reports.filter((r) => r.reportType !== 'local_score')}
            agencyName={agency.name}
            clientName={client.name}
            onOpenReportDetails={(report) => setSelectedReport(report)}
          />
        )}

        {/* TAB 2: CENTRAL DE APROVAÇÕES */}
        {activeTab === 'approvals' && (
          <ApprovalsWorkflowTab
            approvals={approvals}
            onApprovalUpdated={loadPortal}
            currentUser={currentUser}
            agencyName={agency.name}
          />
        )}

        {/* TAB 3: CRONOGRAMA DE ENTREGAS */}
        {activeTab === 'calendar' && (
          <DeliverablesCalendarTab
            deliverables={deliverables}
            agencyName={agency.name}
          />
        )}

        {/* TAB 4: CONTRACTS */}
        {activeTab === 'contracts' && (
          <div className="space-y-6">
            {contracts.length === 0 ? (
              <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
                <CardContent className="space-y-3">
                  <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                    <Briefcase className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-semibold text-white">Nenhum contrato arquivado no momento</h3>
                  <p className="text-xs text-[#8FAEA2] max-w-md mx-auto">
                    Os contratos de prestação de serviços firmados com a <strong className="text-white">{agency.name}</strong> serão listados nesta aba assim que homologados.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {contracts.map(contract => (
                  <Card 
                    key={contract.id}
                    className="bg-[#0A261E]/95 border-[#17473A] hover:border-[#DFC498]/40 transition-all shadow-lg flex flex-col justify-between"
                  >
                    <CardHeader className="space-y-2 pb-3">
                      <div className="flex items-center justify-between gap-2">
                        <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-[11px] font-medium flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          {contract.status === 'active' ? 'Contrato em Vigor' : contract.status}
                        </Badge>
                        <span className="text-[11px] text-[#8FAEA2]">
                          Início: {contract.startDate}
                        </span>
                      </div>
                      <CardTitle className="text-base font-bold text-white leading-snug">
                        {contract.title}
                      </CardTitle>
                      <CardDescription className="text-xs text-[#8FAEA2] line-clamp-3 leading-relaxed">
                        {contract.scope || 'Prestação continuada de serviços estratégicos de marketing digital.'}
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="space-y-4 pt-0">
                      <div className="p-3 bg-black/30 rounded-xl border border-white/5 space-y-1.5 text-xs">
                        <div className="flex justify-between">
                          <span className="text-[#8FAEA2]">Valor Mensal:</span>
                          <span className="font-bold text-white">
                            {contract.monthlyValue ? formatCurrency(contract.monthlyValue) : 'A Combinar'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#8FAEA2]">Condição de Pagamento:</span>
                          <span className="text-[#DFC498] font-medium">
                            {contract.paymentTerms || 'Mensal'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#8FAEA2]">Vigência:</span>
                          <span className="text-white">{contract.endDate || 'Indeterminado'}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          onClick={() => setSelectedContract(contract)}
                          variant="outline"
                          size="sm"
                          className="flex-1 border-white/10 text-white hover:bg-white/5 rounded-xl text-xs h-9"
                        >
                          Ver Escopo Detalhado
                        </Button>

                        {(contract.signedFile || contract.signedDocumentUrl) && (
                          <Button
                            onClick={() => openSignedContract(contract)}
                            size="sm"
                            className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold rounded-xl text-xs h-9 gap-1.5 shadow"
                          >
                            <Download className="w-3.5 h-3.5" /> Baixar Contrato
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 8: SERVIÇOS ADICIONAIS (UP-SELL) */}
        {activeTab === 'services' && (
          <AdditionalServicesTab
            currentUser={currentUser}
            agencyName={agency.name}
            clientName={client.name}
            clientEmail={client.email}
            clientPhone={client.phone}
          />
        )}

      </main>

      {/* Menu de baixo no celular: botões grandes, com nome escrito */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-[#061A14] border-t border-[#17473A] grid grid-cols-4 pb-[env(safe-area-inset-bottom)]" aria-label="Menu principal">
        {(
          [
            { id: 'home', label: 'Início', icon: <Home className="w-6 h-6" /> },
            { id: 'work', label: 'Entregas', icon: <CheckCircle2 className="w-6 h-6" /> },
            { id: 'growth', label: 'Resultados', icon: <TrendingUp className="w-6 h-6" /> },
          ] as Array<{ id: typeof activeTab; label: string; icon: React.ReactNode }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => goToTab(t.id)}
            className={`flex flex-col items-center justify-center gap-1 h-16 text-xs font-semibold cursor-pointer ${activeTab === t.id ? 'text-[#DFC498]' : 'text-[#8FAEA2]'}`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
        <button type="button" onClick={handleWhatsAppSupport} className="flex flex-col items-center justify-center gap-1 h-16 text-xs font-semibold text-emerald-600 cursor-pointer">
          <Phone className="w-6 h-6" />
          WhatsApp
        </button>
      </nav>

      {/* REPORT DETAILS MODAL */}
      <Dialog open={!!selectedReport} onOpenChange={open => !open && setSelectedReport(null)}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2 text-xs text-[#DFC498] font-mono">
              <Calendar className="w-3.5 h-3.5" />
              {selectedReport?.period}
            </div>
            <DialogTitle className="text-lg font-bold text-white">
              {selectedReport?.title}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              Publicado em {selectedReport?.publishedAt ? new Date(selectedReport.publishedAt).toLocaleDateString('pt-BR') : 'Data recente'}
            </DialogDescription>
          </DialogHeader>

          {selectedReport && selectedReport.reportType === 'local_score' && selectedReport.localScoreMetrics && (
            <div className="space-y-4 pt-2">
              {selectedReport.summary && (
                <p className="text-xs text-[#8FAEA2] leading-relaxed bg-black/20 p-3 rounded-xl border border-white/5">
                  {selectedReport.summary}
                </p>
              )}
              <LocalScoreReportView metrics={selectedReport.localScoreMetrics} />
            </div>
          )}

          {selectedReport && !(selectedReport.reportType === 'local_score' && selectedReport.localScoreMetrics) && (
            <div className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">Resumo Executivo</h5>
                <p className="text-xs text-[#8FAEA2] leading-relaxed bg-black/20 p-3 rounded-xl border border-white/5">
                  {selectedReport.summary || 'Nenhum detalhe adicional informado.'}
                </p>
              </div>

              {(selectedReport.workDone || selectedReport.nextSteps || selectedReport.gmbMetrics?.newReviews != null) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {selectedReport.workDone && (
                    <div className="space-y-1.5 bg-black/20 p-3 rounded-xl border border-white/5">
                      <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">O que fizemos no mês</h5>
                      <ul className="text-xs text-[#8FAEA2] space-y-0.5">
                        {!!selectedReport.workDone.posts && <li>{selectedReport.workDone.posts} postagens publicadas</li>}
                        {!!selectedReport.workDone.photos && <li>{selectedReport.workDone.photos} fotos adicionadas</li>}
                        {!!selectedReport.workDone.reviewsAnswered && <li>{selectedReport.workDone.reviewsAnswered} avaliações respondidas</li>}
                        {!!selectedReport.workDone.profileUpdates && <li>{selectedReport.workDone.profileUpdates} atualizações no perfil</li>}
                        {selectedReport.workDone.notes && <li>{selectedReport.workDone.notes}</li>}
                      </ul>
                    </div>
                  )}
                  {selectedReport.nextSteps && (
                    <div className="space-y-1.5 bg-black/20 p-3 rounded-xl border border-white/5">
                      <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">Próximos passos</h5>
                      <p className="text-xs text-[#8FAEA2] leading-relaxed whitespace-pre-line">{selectedReport.nextSteps}</p>
                    </div>
                  )}
                  {selectedReport.gmbMetrics?.newReviews != null && (
                    <div className="space-y-1.5 bg-black/20 p-3 rounded-xl border border-white/5">
                      <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">Avaliações</h5>
                      <p className="text-xs text-[#8FAEA2]">
                        {selectedReport.gmbMetrics.newReviews} novas no mês
                        {selectedReport.gmbMetrics.reviewsCount ? ` · ${selectedReport.gmbMetrics.reviewsCount} no total` : ''}
                        {selectedReport.gmbMetrics.rating ? ` · nota ${selectedReport.gmbMetrics.rating.toFixed(1)}` : ''}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* DEDICATED GOOGLE MEU NEGÓCIO & LOCAL SEO SECTION */}
              {selectedReport.gmbMetrics && (
                <div className="space-y-3 bg-[#04140F]/90 p-3.5 rounded-xl border border-emerald-500/20">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-400">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div>
                        <h5 className="text-xs font-bold text-white">Google Meu Negócio & Busca Local</h5>
                        <p className="text-[11px] text-[#8FAEA2]">Números do painel de Desempenho do Perfil da Empresa no Google</p>
                      </div>
                    </div>

                  </div>


                  {/* Interações no Perfil da Empresa */}
                  <div className="bg-[#0A261E] p-3 rounded-xl border border-[#17473A] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-[#DFC498]" /> Interações no Perfil da Empresa
                      </span>
                      <span className="text-base font-bold text-[#DFC498] font-mono">
                        {selectedReport.gmbMetrics.totalInteractions || (
                          Number(selectedReport.gmbMetrics.calls || 0) +
                          Number(selectedReport.gmbMetrics.directionRequests || 0) +
                          Number(selectedReport.gmbMetrics.websiteClicks || 0) +
                          Number(selectedReport.gmbMetrics.chatClicks || 0) +
                          Number(selectedReport.gmbMetrics.bookings || 0)
                        )}
                      </span>
                    </div>

                    {/* Actions Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                      <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                        <span className="text-[10px] text-[#8FAEA2] block flex items-center justify-center gap-1">
                          <Phone className="w-3 h-3 text-[#DFC498]" /> Chamadas
                        </span>
                        <span className="text-sm font-bold text-white">
                          {selectedReport.gmbMetrics.calls?.toLocaleString('pt-BR') || 0}
                        </span>
                      </div>
                      <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                        <span className="text-[10px] text-[#8FAEA2] block flex items-center justify-center gap-1">
                          <MessageSquare className="w-3 h-3 text-purple-400" /> Chat
                        </span>
                        <span className="text-sm font-bold text-white">
                          {selectedReport.gmbMetrics.chatClicks?.toLocaleString('pt-BR') || 0}
                        </span>
                      </div>
                      <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                        <span className="text-[10px] text-[#8FAEA2] block flex items-center justify-center gap-1">
                          <CalendarCheck className="w-3 h-3 text-pink-400" /> Agendar
                        </span>
                        <span className="text-sm font-bold text-white">
                          {selectedReport.gmbMetrics.bookings?.toLocaleString('pt-BR') || 0}
                        </span>
                      </div>
                      <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                        <span className="text-[10px] text-[#8FAEA2] block flex items-center justify-center gap-1">
                          <Navigation className="w-3 h-3 text-emerald-400" /> Rotas
                        </span>
                        <span className="text-sm font-bold text-emerald-400">
                          {selectedReport.gmbMetrics.directionRequests?.toLocaleString('pt-BR') || 0}
                        </span>
                      </div>
                      <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                        <span className="text-[10px] text-[#8FAEA2] block flex items-center justify-center gap-1">
                          <Globe className="w-3 h-3 text-blue-400" /> Website
                        </span>
                        <span className="text-sm font-bold text-blue-400">
                          {selectedReport.gmbMetrics.websiteClicks?.toLocaleString('pt-BR') || 0}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Pessoas que Visualizaram e Plataformas */}
                  <div className="bg-black/30 p-3 rounded-xl border border-white/5 space-y-2 text-xs">
                    <div className="flex justify-between items-center px-1">
                      <span className="text-[#8FAEA2] flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5 text-blue-400" /> Pessoas que Visualizaram o Perfil:
                      </span>
                      <span className="font-bold text-white font-mono text-sm">
                        {(selectedReport.gmbMetrics.peopleViewedProfile || (
                          (selectedReport.gmbMetrics.mapsImpressions || 0) + (selectedReport.gmbMetrics.searchImpressions || 0)
                        )).toLocaleString('pt-BR')}
                      </span>
                    </div>

                    {selectedReport.gmbMetrics.platformBreakdown && (
                      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/5 text-[11px]">
                        <div className="flex justify-between text-[#8FAEA2]">
                          <span>📱 Busca Mobile:</span>
                          <span className="font-bold text-white">{selectedReport.gmbMetrics.platformBreakdown.searchMobile?.count || 0} ({selectedReport.gmbMetrics.platformBreakdown.searchMobile?.percentage || 0}%)</span>
                        </div>
                        <div className="flex justify-between text-[#8FAEA2]">
                          <span>🗺️ Maps Mobile:</span>
                          <span className="font-bold text-white">{selectedReport.gmbMetrics.platformBreakdown.mapsMobile?.count || 0} ({selectedReport.gmbMetrics.platformBreakdown.mapsMobile?.percentage || 0}%)</span>
                        </div>
                        <div className="flex justify-between text-[#8FAEA2]">
                          <span>💻 Busca PC:</span>
                          <span className="font-bold text-white">{selectedReport.gmbMetrics.platformBreakdown.searchDesktop?.count || 0} ({selectedReport.gmbMetrics.platformBreakdown.searchDesktop?.percentage || 0}%)</span>
                        </div>
                        <div className="flex justify-between text-[#8FAEA2]">
                          <span>🖥️ Maps PC:</span>
                          <span className="font-bold text-white">{selectedReport.gmbMetrics.platformBreakdown.mapsDesktop?.count || 0} ({selectedReport.gmbMetrics.platformBreakdown.mapsDesktop?.percentage || 0}%)</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Search Queries Pills */}
                  {selectedReport.gmbMetrics.topKeywords && selectedReport.gmbMetrics.topKeywords.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <span className="text-[11px] font-semibold text-[#8FAEA2] flex items-center gap-1">
                        <Search className="w-3 h-3 text-[#DFC498]" /> Termos Mais Pesquisados no Google:
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedReport.gmbMetrics.topKeywords.map((item, i) => {
                          const query = typeof item === 'string' ? item : item.keyword;
                          const count = typeof item === 'object' ? item.count : undefined;
                          return (
                            <Badge key={i} className="bg-white/5 hover:bg-white/10 text-[#8FAEA2] text-[11px] font-normal border-white/10 flex items-center gap-1">
                              <span>{query}</span>
                              {count ? <span className="text-[10px] text-emerald-400 font-mono">({count}x)</span> : null}
                            </Badge>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Google Maps Interactive Component */}
                  <div className="pt-2">
                    <GoogleBusinessMap
                      businessName={portalData?.client?.name || 'Sua Empresa'}
                      address=""
                      city=""
                      state=""
                      keyword={selectedReport.gmbMetrics.targetKeyword || (selectedReport.gmbMetrics.topKeywords?.[0] ? (typeof selectedReport.gmbMetrics.topKeywords[0] === 'string' ? selectedReport.gmbMetrics.topKeywords[0] : selectedReport.gmbMetrics.topKeywords[0].keyword) : undefined)}
                      directionRequests={selectedReport.gmbMetrics.directionRequests ?? undefined}
                      rating={selectedReport.gmbMetrics.rating || undefined}
                      totalReviews={selectedReport.gmbMetrics.reviewsCount || 0}
                      heightClass="h-[250px]"
                    />
                  </div>
                </div>
              )}

              {/* GENERAL / META ADS KPI GRID */}
              <div className="space-y-1.5">
                <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">Métricas Gerais & Financeiras</h5>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="bg-black/30 p-2.5 rounded-xl border border-white/5 text-center">
                    <span className="text-[10px] text-[#8FAEA2] block">Leads</span>
                    <span className="text-sm font-bold text-white">{selectedReport.metrics?.leads || 0}</span>
                  </div>
                  <div className="bg-black/30 p-2.5 rounded-xl border border-white/5 text-center">
                    <span className="text-[10px] text-[#8FAEA2] block">Alcance</span>
                    <span className="text-sm font-bold text-white">{selectedReport.metrics?.reach?.toLocaleString('pt-BR') || 0}</span>
                  </div>
                  <div className="bg-black/30 p-2.5 rounded-xl border border-white/5 text-center">
                    <span className="text-[10px] text-[#8FAEA2] block">Conversões</span>
                    <span className="text-sm font-bold text-white">{selectedReport.metrics?.conversions || 0}</span>
                  </div>
                  <div className="bg-black/30 p-2.5 rounded-xl border border-white/5 text-center">
                    <span className="text-[10px] text-[#8FAEA2] block">Investimento</span>
                    <span className="text-sm font-bold text-white">{formatCurrency(selectedReport.metrics?.investment || 0)}</span>
                  </div>
                  <div className="bg-black/30 p-2.5 rounded-xl border border-white/5 text-center">
                    <span className="text-[10px] text-[#8FAEA2] block">Faturamento</span>
                    <span className="text-sm font-bold text-white">{formatCurrency(selectedReport.metrics?.revenue || 0)}</span>
                  </div>
                  <div className="bg-black/30 p-2.5 rounded-xl border border-white/5 text-center">
                    <span className="text-[10px] text-[#8FAEA2] block">ROAS</span>
                    <span className="text-sm font-bold text-emerald-400">{selectedReport.metrics?.roas || 0}x</span>
                  </div>
                </div>
              </div>

              {selectedReport.externalUrl && (
                <Button
                  onClick={() => window.open(selectedReport.externalUrl, '_blank')}
                  className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold rounded-xl h-10 gap-2 shadow"
                >
                  <ExternalLink className="w-4 h-4" /> Acessar Painel Looker Studio / Apresentação
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CONTRACT DETAILS MODAL */}
      <Dialog open={!!selectedContract} onOpenChange={open => !open && setSelectedContract(null)}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-lg">
          <DialogHeader>
            <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Status: {selectedContract?.status === 'active' ? 'Ativo & Homologado' : selectedContract?.status}
            </div>
            <DialogTitle className="text-lg font-bold text-white">
              {selectedContract?.title}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              Vigência a partir de {selectedContract?.startDate}
            </DialogDescription>
          </DialogHeader>

          {selectedContract && (
            <div className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <h5 className="text-xs font-semibold text-[#DFC498] uppercase tracking-wider">Escopo dos Serviços</h5>
                <p className="text-xs text-[#8FAEA2] leading-relaxed bg-black/20 p-3.5 rounded-xl border border-white/5 whitespace-pre-line">
                  {selectedContract.scope || 'Serviços continuados de gestão estratégica de marketing.'}
                </p>
              </div>

              <div className="bg-black/30 p-3 rounded-xl border border-white/5 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#8FAEA2]">Honorários / Fee Mensal:</span>
                  <span className="font-bold text-white">{formatCurrency(selectedContract.monthlyValue)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8FAEA2]">Forma de Cobrança:</span>
                  <span className="text-[#DFC498] font-medium">{selectedContract.paymentTerms || 'Mensal'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8FAEA2]">Término / Renovação:</span>
                  <span className="text-white">{parseYmd(selectedContract.endDate) ? parseYmd(selectedContract.endDate)!.toLocaleDateString('pt-BR') : selectedContract.endDate || 'Indeterminado'}</span>
                </div>
              </div>

              {(selectedContract.signedFile || selectedContract.signedDocumentUrl) && (
                <Button
                  onClick={() => openSignedContract(selectedContract)}
                  className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold rounded-xl h-10 gap-2 shadow"
                >
                  <Download className="w-4 h-4" /> Baixar Cópia Oficial Assinada
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
