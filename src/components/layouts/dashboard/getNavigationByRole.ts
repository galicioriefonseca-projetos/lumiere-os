import {
  LayoutDashboard,
  Users,
  Scissors,
  CalendarDays,
  Target,
  CheckSquare,
  Settings,
  CreditCard,
  FileText,
  TrendingUp,
  Star,
  Trophy,
  DollarSign,
  Package,
  Calculator,
  Briefcase,
  Layers,
  Video,
  Globe,
  MessageSquare,
  BarChart3,
  Sparkles
} from 'lucide-react';
import { detectBusinessSegment, SEGMENTS } from '../../../config/segments';
import { hasMemberPermission, routeGrantedExtra, ROUTE_PERMISSION } from '../../../lib/memberPermissions';

export interface NavigationItem {
  name: string;
  href: string;
  icon: any;
  exact?: boolean;
  moduleId?: string;
}

export interface NavigationCategory {
  category: string;
  items: NavigationItem[];
}

const buildNavigationByRole = (role: string | undefined, salonData?: any, userEmail?: string, userData?: any): NavigationCategory[] => {
  const segment = detectBusinessSegment(salonData);
  const cfg = SEGMENTS[segment] || SEGMENTS.beauty;
  const lex = cfg.lexicon;

  // Conta de agência: segmento/tipo do salão, módulo de portal habilitado ou admin da plataforma
  const isAgencyAccount = 
    role === 'platform_admin' ||
    salonData?.enabledModules?.clientPortal === true ||
    segment === 'agency' || 
    salonData?.segment === 'agency' || 
    salonData?.businessType === 'agency';

  const hasPortalActiveAsClient = Boolean(
    salonData?.clientPortalActive || 
    userData?.portalAccessEnabled || 
    userData?.agencySalonId ||
    userData?.clientId
  );

  const isModuleEnabled = (modKey: string): boolean => {
    if (modKey === 'clientPortal') {
      return isAgencyAccount;
    }
    if (!salonData) return true;
    if (salonData.enabledModules && typeof salonData.enabledModules[modKey] === 'boolean') {
      return salonData.enabledModules[modKey];
    }
    const def = (cfg.defaultModules as any)?.[modKey];
    return def !== false;
  };

  const serviceIcon = segment === 'beauty' ? Scissors : Briefcase;
  const appointmentsIcon = CalendarDays;

  if (role === 'client') {
    return [
      {
        category: 'Área do Cliente',
        items: [
          { name: 'Meu Portal', href: '/portal', icon: LayoutDashboard, exact: true },
          { name: 'Relatórios', href: '/portal?tab=reports', icon: FileText },
          { name: 'Contratos', href: '/portal?tab=contracts', icon: Briefcase },
        ]
      }
    ];
  }

  if (role === 'professional') {
    return [
      {
        category: 'Principal',
        items: [
          { name: 'Meu Painel', href: '/dashboard', icon: LayoutDashboard, exact: true },
        ]
      },
      {
        category: 'Meu Espaço',
        items: [
          { name: lex.appointments || 'Minha Agenda', href: '/dashboard?tab=agenda', icon: CalendarDays },
          { name: 'Meu Desempenho', href: '/dashboard?tab=desempenho', icon: TrendingUp },
          { name: 'Arena & Conquistas', href: '/dashboard/gamificacao', icon: Trophy },
          { name: 'Minhas Avaliações', href: '/dashboard?tab=avaliacoes', icon: Star },
          { name: 'Minhas Metas', href: '/dashboard?tab=metas', icon: Target },
          { name: 'Minha Conta', href: '/dashboard/minha-conta', icon: Settings },
        ]
      }
    ];
  }

  // Receptionist / Atendimento
  if (role === 'receptionist' || role === 'attendant') {
    return [
      {
        category: 'Principal',
        items: [
          { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, exact: true },
        ]
      },
      {
        category: 'Atendimento & Operação',
        items: [
          { name: lex.appointments, href: '/dashboard/agendamentos', icon: appointmentsIcon },
          { name: lex.clients, href: '/dashboard/clientes', icon: Users },
          { name: 'CRM 360°', href: '/dashboard/crm', icon: MessageSquare },
        ]
      },
      {
        category: 'Rotina',
        items: [
          { name: lex.checklists, href: '/dashboard/checklist', icon: CheckSquare },
          { name: 'Arena de Equipe', href: '/dashboard/gamificacao', icon: Trophy },
          { name: 'Minha Conta', href: '/dashboard/minha-conta', icon: Settings },
        ]
      }
    ];
  }

  if (role === 'platform_admin') {
    return [
      {
        category: 'Administração Global',
        items: [
          { name: 'Painel Master', href: '/master', icon: Settings, exact: true },
        ]
      },
      {
        category: 'Geral & Controles',
        items: [
          { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, exact: true },
          { name: lex.appointments, href: '/dashboard/agendamentos', icon: appointmentsIcon },
          { name: lex.clients, href: '/dashboard/clientes', icon: Users },
          { name: 'CRM 360°', href: '/dashboard/crm', icon: MessageSquare },
          { name: 'Lumi IA', href: '/dashboard/lumi-ia', icon: Sparkles },
          { name: 'Relatórios', href: '/dashboard/relatorios', icon: BarChart3 },
          { name: lex.professionals, href: '/dashboard/equipe', icon: Users },
          { name: lex.services, href: '/dashboard/servicos', icon: serviceIcon },
          { name: lex.checklists, href: '/dashboard/checklist', icon: CheckSquare },
          { name: lex.goals, href: '/dashboard/metas', icon: Target },
        ]
      },
      {
        category: 'Gestão Financeira & Operação',
        items: [
          { name: 'Financeiro', href: '/dashboard/financeiro', icon: DollarSign },
          { name: lex.inventory, href: '/dashboard/estoque', icon: Package },
          { name: lex.pricing, href: '/dashboard/precificacao', icon: Calculator },
        ]
      }
    ];
  }

  // Owner & Manager Categories with dynamic lexicon & module filtering
  const operationalItems: NavigationItem[] = [
    { name: lex.appointments, href: '/dashboard/agendamentos', icon: appointmentsIcon, moduleId: 'appointments' },
    { name: lex.clients, href: '/dashboard/clientes', icon: Users, moduleId: 'clients' },
    { name: 'CRM 360°', href: '/dashboard/crm', icon: MessageSquare, moduleId: 'crm' },
    ...(isAgencyAccount ? [
      { name: 'Área do Cliente (Portal)', href: '/dashboard/area-do-cliente', icon: Globe, moduleId: 'clientPortal' }
    ] : hasPortalActiveAsClient ? [
      { name: 'Portal da Agência (GMN)', href: '/portal', icon: Globe }
    ] : []),
  ].filter(i => !i.moduleId || isModuleEnabled(i.moduleId!));

  const financialItems: NavigationItem[] = [
    { name: 'Financeiro', href: '/dashboard/financeiro', icon: DollarSign, moduleId: 'financial' },
    ...(isModuleEnabled('inventory') ? [{ name: lex.inventory, href: '/dashboard/estoque', icon: Package, moduleId: 'inventory' }] : []),
    { name: 'Minha Assinatura', href: '/dashboard/assinatura', icon: CreditCard },
  ].filter(i => !i.moduleId || isModuleEnabled(i.moduleId));

  const teamItems: NavigationItem[] = [
    { name: lex.professionals, href: '/dashboard/equipe', icon: Users, moduleId: 'team' },
    { name: lex.checklists, href: '/dashboard/checklist', icon: CheckSquare, moduleId: 'checklists' },
    { name: lex.goals, href: '/dashboard/metas', icon: Target, moduleId: 'goals' },
    ...(isModuleEnabled('gamification') ? [{ name: 'Arena de Equipe', href: '/dashboard/gamificacao', icon: Trophy, moduleId: 'gamification' }] : []),
  ].filter(i => !i.moduleId || isModuleEnabled(i.moduleId));

  const servicesItems: NavigationItem[] = [
    { name: lex.services, href: '/dashboard/servicos', icon: serviceIcon, moduleId: 'services' },
    ...(isModuleEnabled('commissions') ? [{ name: lex.commissions, href: '/dashboard/comissoes', icon: CreditCard, moduleId: 'commissions' }] : []),
    ...(isModuleEnabled('pricing') ? [{ name: lex.pricing, href: '/dashboard/precificacao', icon: Calculator, moduleId: 'pricing' }] : []),
  ].filter(i => !i.moduleId || isModuleEnabled(i.moduleId));

  const intelligenceItems: NavigationItem[] = [
    { name: 'Lumi IA', href: '/dashboard/lumi-ia', icon: Sparkles },
    { name: 'Relatórios', href: '/dashboard/relatorios', icon: BarChart3 },
  ];

  return [
    {
      category: 'Principal',
      items: [
        { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, exact: true },
        ...(role === 'manager' ? [{ name: 'Meu Painel', href: '/dashboard/meu-painel', icon: TrendingUp }] : [])
      ]
    },
    ...(operationalItems.length > 0 ? [{
      category: segment === 'agency' ? 'Projetos & Contas' : 'Atendimentos & Clientes',
      items: operationalItems
    }] : []),
    {
      category: 'Inteligência & Análises',
      items: intelligenceItems
    },
    ...(financialItems.length > 0 ? [{
      category: 'Gestão Financeira & Faturamento',
      items: financialItems
    }] : []),
    ...(teamItems.length > 0 ? [{
      category: segment === 'agency' ? 'Equipe & Entregas' : 'Gestão de Equipe',
      items: teamItems
    }] : []),
    ...(servicesItems.length > 0 ? [{
      category: segment === 'agency' ? 'Serviços & Contratos' : 'Serviços & Parcerias',
      items: servicesItems
    }] : [])
  ];
};

/** Menu do papel, sem as áreas que a proprietária tirou desta pessoa. */
export const getNavigationByRole = (role: string | undefined, salonData?: any, userEmail?: string, userData?: any): NavigationCategory[] => {
  const nav = buildNavigationByRole(role, salonData, userEmail, userData);
  const isOwner = !!salonData?.ownerId && !!userData?.id && salonData.ownerId === userData.id;
  const subject = { role, permissions: userData?.permissions, isOwner };
  const clean = (href: string) => href.split('?')[0].replace(/\/$/, '');
  const filtered = nav
    .map((cat) => ({
      ...cat,
      items: cat.items.filter((item) => {
        const key = ROUTE_PERMISSION[clean(item.href)];
        return !key || hasMemberPermission(subject, key);
      }),
    }))
    .filter((cat) => cat.items.length > 0);

  // Telas que a proprietária liberou a mais e que o menu do papel não tem
  if (isOwner || !userData?.permissions || ['owner', 'admin', 'platform_admin', 'manager', 'client'].includes(String(role))) return filtered;
  const present = new Set(filtered.flatMap((c) => c.items.map((i) => clean(i.href))));
  const extra = buildNavigationByRole('manager', salonData, userEmail, userData)
    .flatMap((c) => c.items)
    .filter((item) => {
      const href = clean(item.href);
      if (present.has(href) || !routeGrantedExtra(subject, href)) return false;
      present.add(href);
      return true;
    });
  return extra.length ? [...filtered, { category: 'Liberado pela proprietária', items: extra }] : filtered;
};
