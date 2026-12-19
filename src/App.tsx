import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import PlanProtectedRoute from './components/PlanProtectedRoute';
import { Toaster } from '@/components/ui/sonner';
import PWAInstallPrompt from './components/PWAInstallPrompt';
import OfflineIndicator from './components/OfflineIndicator';

import PublicHomePage from './pages/PublicHomePage';
const PricingPage = React.lazy(() => import('./pages/PricingPage'));
const DiagnosisPage = React.lazy(() => import('./pages/DiagnosisPage'));
const PrivacyPolicyPage = React.lazy(() => import('./pages/legal/LegalPages').then((m) => ({ default: m.PrivacyPolicyPage })));
const TermsOfUsePage = React.lazy(() => import('./pages/legal/LegalPages').then((m) => ({ default: m.TermsOfUsePage })));
const DataDeletionPage = React.lazy(() => import('./pages/legal/LegalPages').then((m) => ({ default: m.DataDeletionPage })));
import LoginPage from './pages/auth/LoginPage';
const RegisterPage = React.lazy(() => import('./pages/auth/RegisterPage'));
const InviteRegisterPage = React.lazy(() => import('./pages/auth/InviteRegisterPage'));
const ActivationPage = React.lazy(() => import('./pages/auth/ActivationPage'));
const WaitingPaymentPage = React.lazy(() => import('./pages/auth/WaitingPaymentPage'));
const CompanySetupPage = React.lazy(() => import('./pages/dashboard/CompanySetupPage'));
const PreparingEnvironmentPage = React.lazy(() => import('./pages/auth/PreparingEnvironmentPage'));
const DashboardLayout = React.lazy(() => import('./components/layouts/DashboardLayout'));
const OnboardingLayout = React.lazy(() => import('./components/layouts/OnboardingLayout'));

const DashboardHome = React.lazy(() => import('./pages/dashboard/DashboardHome'));
const ProfessionalsPage = React.lazy(() => import('./pages/dashboard/ProfessionalsPage'));
const ServicesPage = React.lazy(() => import('./pages/dashboard/ServicesPage'));
const CategoriesPage = React.lazy(() => import('./pages/dashboard/CategoriesPage'));
const ClientsPage = React.lazy(() => import('./pages/dashboard/ClientsPage'));
const CrmHubPage = React.lazy(() => import('./pages/dashboard/CrmHubPage'));
const LumiAiPage = React.lazy(() => import('./pages/dashboard/LumiAiPage'));
const AppointmentsPage = React.lazy(() => import('./pages/dashboard/AppointmentsPage'));
const GoalsPage = React.lazy(() => import('./pages/dashboard/GoalsPage'));
const ChecklistPage = React.lazy(() => import('./pages/dashboard/ChecklistPage'));
const CommissionsPage = React.lazy(() => import('./pages/dashboard/CommissionsPage'));
const AccountPage = React.lazy(() => import('./pages/dashboard/AccountPage'));
const ReportsPage = React.lazy(() => import('./pages/dashboard/ReportsPage'));
const SubscriptionPage = React.lazy(() => import('./pages/dashboard/SubscriptionCenterPage'));
const BillingCustomerPage = React.lazy(() => import('./pages/dashboard/BillingCustomerPage'));
const FinancialPage = React.lazy(() => import('./pages/dashboard/FinancialPage'));
const InventoryPage = React.lazy(() => import('./pages/dashboard/InventoryPage'));
const PricingCalculatorPage = React.lazy(() => import('./pages/dashboard/PricingCalculatorPage'));
const GamificationPage = React.lazy(() => import('./pages/dashboard/GamificationPage'));
const MasterPanel = React.lazy(() => import('./pages/MasterPanel'));
const OnboardingTeam = React.lazy(() => import('./pages/onboarding/OnboardingTeam'));
const OnboardingServices = React.lazy(() => import('./pages/onboarding/OnboardingServices'));
const OnboardingGoals = React.lazy(() => import('./pages/onboarding/OnboardingGoals'));
const OnboardingChecklist = React.lazy(() => import('./pages/onboarding/OnboardingChecklist'));
const OnboardingSetupHub = React.lazy(() => import('./pages/onboarding/OnboardingSetupHub'));
const BookingPage = React.lazy(() => import('./pages/booking/BookingPage'));
const AppointmentConfirmPage = React.lazy(() => import('./pages/booking/AppointmentConfirmPage'));
const ClientPortalInvitePage = React.lazy(() => import('./pages/portal/ClientPortalInvitePage'));
const ClientPortalPage = React.lazy(() => import('./pages/portal/ClientPortalPage'));
const GfClientLoginPage = React.lazy(() => import('./pages/portal/GfClientLoginPage'));
const ClientGrowthReportPage = React.lazy(() => import('./pages/portal/ClientGrowthReportPage'));
const ClientPortalManagementPage = React.lazy(() => import('./pages/dashboard/ClientPortalManagementPage'));

const PageLoader = () => (
  <div className="min-h-dvh flex items-center justify-center bg-background">
    <div className="flex flex-col items-center">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4" />
      <p className="text-muted-foreground text-sm font-sans tracking-wide">Carregando...</p>
    </div>
  </div>
);

function FeatureRoute({ feature, children }: { feature: 'operation' | 'team' | 'goals' | 'commissions' | 'checklists' | 'performance' | 'crm' | 'financial' | 'advanced_reports' | 'ai' | 'automation' | 'multiunit'; children: React.ReactNode }) {
  return <PlanProtectedRoute feature={feature}>{children}</PlanProtectedRoute>;
}

function App() {
  const [isGmpQuotaExceeded, setIsGmpQuotaExceeded] = React.useState(false);

  React.useEffect(() => {
    const handleQuota = () => setIsGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  return (
    <AuthProvider>
      {isGmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm flex items-center justify-between">
          <span className="flex-1 text-center">
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
          <button
            onClick={() => setIsGmpQuotaExceeded(false)}
            className="text-amber-800 hover:text-amber-950 font-bold ml-2 text-sm px-1.5"
            aria-label="Fechar aviso"
          >
            ×
          </button>
        </div>
      )}
      <BrowserRouter>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<PublicHomePage />} />
            <Route path="/planos" element={<PricingPage />} />
            <Route path="/diagnostico" element={<DiagnosisPage />} />
            <Route path="/privacidade" element={<PrivacyPolicyPage />} />
            <Route path="/termos" element={<TermsOfUsePage />} />
            <Route path="/exclusao-de-dados" element={<DataDeletionPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/cadastro" element={<RegisterPage />} />
            <Route path="/cadastro-profissional" element={<InviteRegisterPage />} />
            <Route path="/portal/convite" element={<ClientPortalInvitePage />} />
            <Route path="/portal/cadastro" element={<ClientPortalInvitePage />} />
            <Route path="/cliente" element={<GfClientLoginPage />} />
            <Route path="/portal/entrar" element={<GfClientLoginPage />} />
            <Route path="/portal" element={<ProtectedRoute><ClientPortalPage /></ProtectedRoute>} />
            <Route path="/portal/pesquisa" element={<Navigate to="/portal?tab=survey" replace />} />
            <Route path="/portal/evolucao" element={<ProtectedRoute><ClientGrowthReportPage /></ProtectedRoute>} />
            <Route path="/area-do-cliente" element={<ProtectedRoute><ClientPortalPage /></ProtectedRoute>} />
            <Route path="/ativar-conta" element={<ActivationPage />} />
            <Route path="/aguardando-pagamento" element={<ProtectedRoute><WaitingPaymentPage /></ProtectedRoute>} />
            <Route path="/dashboard/configurar-empresa" element={<ProtectedRoute><CompanySetupPage /></ProtectedRoute>} />
            <Route path="/preparando-ambiente" element={<PreparingEnvironmentPage />} />
            <Route path="/agendar/:salonSlug" element={<BookingPage />} />
            <Route path="/confirmar-agendamento" element={<AppointmentConfirmPage />} />
            <Route path="/onboarding/configuracao" element={<ProtectedRoute><OnboardingSetupHub /></ProtectedRoute>} />
            <Route path="/onboarding" element={<ProtectedRoute><OnboardingLayout /></ProtectedRoute>}>
              <Route path="equipe" element={<FeatureRoute feature="team"><OnboardingTeam /></FeatureRoute>} />
              <Route path="servicos" element={<FeatureRoute feature="operation"><OnboardingServices /></FeatureRoute>} />
              <Route path="metas" element={<FeatureRoute feature="goals"><OnboardingGoals /></FeatureRoute>} />
              <Route path="checklist" element={<FeatureRoute feature="checklists"><OnboardingChecklist /></FeatureRoute>} />
              <Route index element={<Navigate to="equipe" replace />} />
            </Route>
            <Route path="/dashboard" element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
              <Route index element={<DashboardHome />} />
              <Route path="profissional" element={<DashboardHome />} />
              <Route path="meu-painel" element={<DashboardHome />} />
              <Route path="equipe" element={<FeatureRoute feature="team"><ProfessionalsPage /></FeatureRoute>} />
              <Route path="servicos" element={<FeatureRoute feature="operation"><ServicesPage /></FeatureRoute>} />
              <Route path="categorias" element={<FeatureRoute feature="operation"><CategoriesPage /></FeatureRoute>} />
              <Route path="clientes" element={<FeatureRoute feature="operation"><ClientsPage /></FeatureRoute>} />
              <Route path="crm" element={<FeatureRoute feature="crm"><CrmHubPage /></FeatureRoute>} />
              <Route path="lumi-ia" element={<FeatureRoute feature="ai"><LumiAiPage /></FeatureRoute>} />
              <Route path="area-do-cliente" element={<ClientPortalManagementPage />} />
              <Route path="portal-clientes" element={<ClientPortalManagementPage />} />
              <Route path="agendamentos" element={<FeatureRoute feature="operation"><AppointmentsPage /></FeatureRoute>} />
              <Route path="metas" element={<FeatureRoute feature="goals"><GoalsPage /></FeatureRoute>} />
              <Route path="comissoes" element={<FeatureRoute feature="commissions"><CommissionsPage /></FeatureRoute>} />
              <Route path="gamificacao" element={<FeatureRoute feature="performance"><GamificationPage /></FeatureRoute>} />
              <Route path="relatorios" element={<FeatureRoute feature="advanced_reports"><ReportsPage /></FeatureRoute>} />
              <Route path="minha-conta" element={<AccountPage />} />
              <Route path="checklist" element={<FeatureRoute feature="checklists"><ChecklistPage /></FeatureRoute>} />
              <Route path="assinatura" element={<SubscriptionPage />} />
              <Route path="dados-faturamento" element={<BillingCustomerPage />} />
              <Route path="financeiro" element={<FeatureRoute feature="financial"><FinancialPage /></FeatureRoute>} />
              <Route path="estoque" element={<FeatureRoute feature="financial"><InventoryPage /></FeatureRoute>} />
              <Route path="precificacao" element={<FeatureRoute feature="financial"><PricingCalculatorPage /></FeatureRoute>} />
            </Route>
            <Route path="/master" element={<ProtectedRoute requireAdmin><MasterPanel /></ProtectedRoute>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        <Toaster theme="dark" />
        <PWAInstallPrompt />
        <OfflineIndicator />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
