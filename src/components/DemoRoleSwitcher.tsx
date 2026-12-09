import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Crown, Shield, Contact, User, Scissors, RefreshCw, RotateCcw, CheckCircle2, Sparkles, ShieldCheck } from 'lucide-react';
import { Role } from '../types';
import { canAccessRoute } from '../lib/permissions';
import { DEMO_SALON_ID, isDemoEmailAddress } from '../lib/seedTutorialSalon';
import { AuthService } from '../services/AuthService';
import { toast } from 'sonner';

export function DemoRoleSwitcher() {
  const { currentUser, salonData, userData, demoRole, setDemoRole, isPlatformAdmin, loading, refreshUserData } = useAuth();
  const [isResettingDemo, setIsResettingDemo] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  // A conta do Essenza e salões com hideDemoRoleSwitcher não exibem o simulador de funções sob nenhuma hipótese
  const userSalonName =
    userData && 'salonName' in userData && typeof (userData as { salonName?: unknown }).salonName === 'string'
      ? (userData as { salonName: string }).salonName
      : '';
  const hideDemoSwitcher =
    salonData && 'hideDemoRoleSwitcher' in salonData
      ? Boolean((salonData as { hideDemoRoleSwitcher?: unknown }).hideDemoRoleSwitcher)
      : false;

  const isEssenza = Boolean(
    salonData?.id === 'c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4' ||
    userData?.salonId === 'c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4' ||
    (salonData?.name && /essenza/i.test(salonData.name)) ||
    (userSalonName && /essenza/i.test(userSalonName)) ||
    hideDemoSwitcher ||
    salonData?.ownerEmail?.toLowerCase() === 'lamalacarneoliveira@gmail.com' ||
    currentUser?.email?.toLowerCase() === 'lamalacarneoliveira@gmail.com' ||
    currentUser?.email?.toLowerCase() === 'laismalacarne@hotmail.com'
  );

  // Se for Essenza, durante carregamento ou se a simulação não estiver disponível, nunca renderiza
  if (loading || isEssenza || !setDemoRole) {
    return null;
  }

  // Visível apenas para ambientes demo/tutorial ou administradores da plataforma fora de contas de produção
  const isDemoActive = Boolean(
    salonData?.id === DEMO_SALON_ID ||
    userData?.salonId === DEMO_SALON_ID ||
    salonData?.isDemo === true ||
    salonData?.isTutorial === true ||
    (salonData?.name && /lumiere\s*beauty/i.test(salonData.name)) ||
    (currentUser?.email && import.meta.env.VITE_DEMO_USER_EMAIL && currentUser.email.toLowerCase() === import.meta.env.VITE_DEMO_USER_EMAIL.toLowerCase()) ||
    isDemoEmailAddress(currentUser?.email) ||
    import.meta.env.VITE_ENABLE_DEMO_MODE === 'true' ||
    // Só admin "puro" (sem salão próprio): em conta com salão real, "Reiniciar Dados Demo"
    // trocaria o salão da conta pelo salão de demonstração
    (isPlatformAdmin && !isEssenza && !userData?.salonId)
  );

  if (!isDemoActive) {
    return null;
  }

  const roles: Array<{
    id: Role;
    label: string;
    icon: typeof Crown;
    activeStyle: string;
    badge: string;
    description: string;
  }> = [
    {
      id: 'owner',
      label: 'Proprietário',
      icon: Crown,
      activeStyle: 'text-[#8A6D36] bg-[#F5F1E9] border-[#B89B5E] shadow-xs',
      badge: 'Acesso Pleno',
      description: 'Acesso irrestrito a faturamento, equipe, assinaturas, relatórios e Lumi IA.'
    },
    {
      id: 'manager',
      label: 'Gerente',
      icon: Shield,
      activeStyle: 'text-[#171717] bg-[#F2EFE9] border-[#8A6D36]/50 shadow-xs',
      badge: 'Operação & Gestão',
      description: 'Gestão da operação diária, agenda, estoque, equipe, metas e comissões.'
    },
    {
      id: 'receptionist',
      label: 'Recepcionista',
      icon: Contact,
      activeStyle: 'text-[#171717] bg-[#F2EFE9] border-[#8A6D36]/50 shadow-xs',
      badge: 'Atendimento & Agenda',
      description: 'Controle de fluxo de clientes, comandas, agenda e checklists operacionais.'
    },
    {
      id: 'attendant',
      label: 'Atendente',
      icon: User,
      activeStyle: 'text-[#171717] bg-[#F2EFE9] border-[#8A6D36]/50 shadow-xs',
      badge: 'Apoio Operacional',
      description: 'Recepção ágil, consulta de agenda, cadastro de clientes e conferência de checklists.'
    },
    {
      id: 'professional',
      label: 'Profissional',
      icon: Scissors,
      activeStyle: 'text-[#8A6D36] bg-[#F5F1E9] border-[#B89B5E] shadow-xs',
      badge: 'Meu Painel',
      description: 'Área individual: agenda pessoal, histórico de atendimentos, comissões e metas individuais.'
    }
  ];

  const currentRole = (demoRole || userData?.role || 'owner') as Role;
  const activeRoleObj = roles.find(r => r.id === currentRole) || roles[0];
  const isDefaultRole = !demoRole;

  const handleSelectRole = (r: (typeof roles)[number]) => {
    setDemoRole(r.id);
    toast.success(`Visualização alternada para: ${r.label}`);

    // Se a rota atual não for permitida para a nova função, redireciona para o dashboard inicial
    if (!canAccessRoute(r.id, location.pathname)) {
      navigate('/dashboard');
    }
  };

  const handleResetRole = () => {
    setDemoRole(null);
    toast.info('Visualização restaurada para o perfil padrão.');
  };

  const handleResetDemoDataset = async () => {
    if (!currentUser || isResettingDemo) return;
    setIsResettingDemo(true);
    try {
      await AuthService.resetDemoData(currentUser);
      setDemoRole(null);
      await refreshUserData();
      toast.success('Dados de exemplo recarregados. Atualize a página para ver.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao restaurar dados de demonstração.';
      toast.error(message);
    } finally {
      setIsResettingDemo(false);
    }
  };

  return (
    <div id="demo-role-switcher" className="bg-white border border-[#E5E2DC] rounded-2xl p-4 shadow-xs transition-all mb-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3 border-b border-[#E5E2DC] pb-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#F5F1E9] border border-[#DCCFB3] shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-[#8A6D36]" />
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold text-[#8A6D36] tracking-wider uppercase font-sans whitespace-nowrap">
              Ambiente Demonstração
            </span>
            <span className="text-[11px] text-[#6B6B6B] font-mono tabular-nums whitespace-nowrap">
              • {activeRoleObj.badge}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isDefaultRole && (
            <button
              id="btn-reset-demo-role"
              type="button"
              onClick={handleResetRole}
              title="Restaurar visualização padrão de proprietário"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#55534F] hover:text-[#171717] bg-[#FAF9F7] hover:bg-[#F2EFE9] border border-[#E5E2DC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3 shrink-0" />
              <span>Perfil Padrão</span>
            </button>
          )}

          {isPlatformAdmin && !isDemoEmailAddress(currentUser?.email) ? (
            <button
              id="btn-reset-demo-dataset"
              type="button"
              onClick={handleResetDemoDataset}
              disabled={isResettingDemo}
              title="Restaurar todos os registros originais da conta demonstração"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#8A6D36] hover:text-[#171717] bg-[#FAF9F7] hover:bg-[#F5F1E9] border border-[#DCCFB3] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className={`w-3 h-3 shrink-0 ${isResettingDemo ? 'animate-spin' : ''}`} />
              <span>{isResettingDemo ? 'Restaurando...' : 'Reiniciar Dados Demo'}</span>
            </button>
          ) : (
            <span
              id="demo-simulation-badge"
              title="Na conta demonstração nada é gravado: as ações são apenas simuladas."
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#8A6D36] bg-[#FAF9F7] border border-[#DCCFB3] whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-3 h-3 shrink-0" />
              Simulação: nada é salvo
            </span>
          )}
        </div>
      </div>

      <p className="text-xs text-[#6B6B6B] mb-3 leading-relaxed">
        Explore à vontade: esta conta é uma simulação, nada do que você fizer é gravado. Alterne a visão por cargo para ver o que cada pessoa da equipe enxerga:
      </p>

      {/* Buttons Grid */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
        {roles.map((r) => {
          const isSelected = currentRole === r.id;
          const Icon = r.icon;
          return (
            <button
              key={r.id}
              id={`btn-demo-role-${r.id}`}
              type="button"
              onClick={() => handleSelectRole(r)}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors border select-none whitespace-nowrap shrink-0 ${
                isSelected
                  ? r.activeStyle
                  : 'bg-[#FAF9F7] text-[#55534F] border-[#E5E2DC] hover:text-[#171717] hover:bg-[#F2EFE9]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{r.label}</span>
            </button>
          );
        })}
      </div>

      {/* Dynamic Role Capability Summary */}
      <div className="mt-3 pt-2.5 border-t border-[#E5E2DC] flex items-center gap-2 text-[11px] text-[#6B6B6B]">
        <CheckCircle2 className="w-3.5 h-3.5 text-[#8A6D36] shrink-0" />
        <span className="truncate">
          <strong className="text-[#171717] font-medium">{activeRoleObj.label}:</strong> {activeRoleObj.description}
        </span>
      </div>
    </div>
  );
}
