import { ClientMissionsManager } from '@/components/portal/ClientMissionsManager';
import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { GmbPerformanceFields } from '@/components/portal/GmbPerformanceFields';
import { buildGmbMetrics, buildWorkDone, emptyReportForm, findPreviousReport, reportToForm, type ReportFormState } from '@/components/portal/reportForm';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import LocalScoreReportForm from '@/components/portal/LocalScoreReportForm';
import type { LocalScoreMetrics } from '../../types';
import { 
  Gauge,
  Building2, 
  FileText, 
  Briefcase, 
  Link2, 
  Copy, 
  Check, 
  Phone, 
  Mail,
  Plus, 
  Trash2, 
  Edit3, 
  ExternalLink, 
  Users, 
  TrendingUp, 
  CalendarClock,
  MessageSquareQuote,
  DollarSign, 
  Calendar, 
  Sparkles, 
  Eye, 
  Loader2, 
  Send, 
  Share2,
  CheckCircle2,
  Clock,
  HelpCircle,
  FileSpreadsheet,
  RotateCcw,
  MapPin,
  Globe,
  Instagram,
  Zap,
  MessageCircle,
  MessageSquare,
  Upload,
  FileUp,
  ArrowUpRight,
  ArrowDownRight,
  Layers,
  BarChart3,
  FileSearch,
  AlertCircle,
  Search,
  Power,
  ShieldCheck
} from 'lucide-react';
import { ClientReport, ClientContract, ClientPortalInvite, ClientApproval, ClientTicket, ClientDeliverable, ClientServiceRequest, LumiereSystemUser } from '../../types';
import { copyTextToClipboard, openExternalUrl } from '@/lib/utils';
import { RENEWAL_WINDOW_DAYS, addMonthsYmd, parseYmd, toYmd } from '@/lib/growthReport';
import { formatFileSize, openContractPdf, uploadContractPdf, validateContractPdf } from '@/lib/contractFile';
import ClientSurveysManager from '@/components/portal/ClientSurveysManager';
import PortalServicesManager from '@/components/portal/PortalServicesManager';

/** Dias até o fim do contrato, só quando já está na janela de renovação (ou venceu há até 30 dias). */
function contractRenewalInfo(c: ClientContract): { days: number } | null {
  if (!c || c.status === 'canceled') return null;
  const end = parseYmd(c.endDate);
  if (!end) return null;
  const today = new Date();
  const days = Math.round((end.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  return days <= RENEWAL_WINDOW_DAYS && days >= -30 ? { days } : null;
}

const formatYmdBr = (ymd: string) => {
  const d = parseYmd(ymd);
  return d ? d.toLocaleDateString('pt-BR') : ymd;
};

/** Link de primeiro acesso: o cliente cria a conta (Google ou e-mail e senha) e depois entra quando quiser. */
const buildPortalInviteLink = (token: string) => `${window.location.origin}/portal/convite?token=${encodeURIComponent(token)}`;
const PORTAL_LOGIN_URL = () => `${window.location.origin}/cliente`;
/** Mensagem com o link da tela de login dos clientes GF (sem convite, sem link que expira). */
const buildPortalWhatsAppMessage = (name: string, _agencyName: string, link: string, isFirstAccess: boolean, email?: string) => {
  const firstName = String(name || '').trim().split(/\s+/)[0] || '';
  const hello = firstName ? `Olá, ${firstName}!` : 'Olá!';
  const how = isFirstAccess
    ? `Para entrar, use o e-mail${email ? ` ${email}` : ' que você passou para a gente'}:\n• Se for Gmail, toque em "Entrar com Google".\n• Se não for, toque em "Primeiro acesso" e crie sua senha pelo link que chega no e-mail.`
    : `É só entrar com o seu e-mail${email ? ` (${email})` : ''}.`;
  return `${hello} Sua Área do Cliente da GF Soluções Digitais está pronta. Lá você acompanha os relatórios do seu Google, o plano de ação e seus contratos.\n\n${link}\n\n${how}\n\nQualquer dúvida, é só me chamar aqui. Deus abençoe!`;
};


export default function ClientPortalManagementPage() {
  const { currentUser, salonData, isPlatformAdmin } = useAuth();
  type ManagementTab = 'clients' | 'systemUsers' | 'invites' | 'reports' | 'comparison' | 'contracts' | 'approvals' | 'deliverables' | 'tickets' | 'serviceRequests' | 'missions' | 'surveys';
  // Abre direto numa aba pelo link (ex.: notificação de pesquisa respondida → ?tab=surveys)
  const [activeTab, setActiveTab] = useState<ManagementTab>(() => {
    const fromUrl = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
    return fromUrl === 'surveys' || fromUrl === 'contracts' || fromUrl === 'missions' ? fromUrl : 'clients';
  });
  const location = useLocation();
  useEffect(() => {
    const fromUrl = new URLSearchParams(location.search).get('tab');
    if (fromUrl === 'surveys' || fromUrl === 'contracts' || fromUrl === 'missions') setActiveTab(fromUrl);
  }, [location.search]);

  // Loading states
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // Data states
  const [systemUsers, setSystemUsers] = useState<LumiereSystemUser[]>([]);
  const [systemUserSearch, setSystemUserSearch] = useState('');
  const [systemUserFilter, setSystemUserFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);
  const [userToActivate, setUserToActivate] = useState<LumiereSystemUser | null>(null);
  const [invites, setInvites] = useState<ClientPortalInvite[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [reports, setReports] = useState<ClientReport[]>([]);
  const [contracts, setContracts] = useState<ClientContract[]>([]);
  const [approvals, setApprovals] = useState<ClientApproval[]>([]);
  const [deliverables, setDeliverables] = useState<ClientDeliverable[]>([]);
  const [tickets, setTickets] = useState<ClientTicket[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ClientServiceRequest[]>([]);

  // Modal de sucesso de convite gerado com link pronto e WhatsApp
  const [createdInviteModal, setCreatedInviteModal] = useState<{
    clientName: string;
    companyName: string;
    clientPhone: string;
    clientEmail?: string;
    token: string;
    link: string;
  } | null>(null);

  // Seleção de cliente para a aba de Comparativo Mensal
  const [selectedComparisonClient, setSelectedComparisonClient] = useState<string>('all');

  // Seletor Global de Empresa para evitar portais misturados na Agência
  const [selectedAgencyCompanyId, setSelectedAgencyCompanyId] = useState<string>('all');

  // Lista única consolidada de empresas para a agência gerenciar
  const availableCompanies = React.useMemo(() => {
    const list: Array<{
      id: string;
      name: string;
      contactName?: string;
      email?: string;
      phone?: string;
      reportsCount: number;
      inviteToken?: string;
      /** active = já criou o acesso; invited = tem convite esperando; none = sem convite */
      portalAccess?: 'active' | 'invited' | 'none';
      source: 'client' | 'systemUser';
    }> = [];

    // Clientes cadastrados na agência
    clients.forEach(c => {
      // Cadastros vazios (sem nome nem e-mail) não aparecem
      if (!String(c.name || c.contactName || '').trim()) return;
      const invite = invites.find(i => i.clientId === c.id || (i.clientEmail && c.email && i.clientEmail.toLowerCase() === c.email.toLowerCase()));
      const repCount = reports.filter(r => 
        r.clientId === c.id || 
        (c.name && r.clientName && r.clientName.toLowerCase().includes(c.name.toLowerCase())) ||
        (c.email && r.clientEmail && r.clientEmail.toLowerCase() === c.email.toLowerCase())
      ).length;

      list.push({
        id: c.id,
        name: c.name || c.contactName || 'Empresa sem nome',
        contactName: c.contactName,
        email: c.email,
        phone: c.phone,
        reportsCount: repCount,
        inviteToken: invite?.token || c.lastInviteToken,
        portalAccess: c.portalUserId || invites.some(i => (i.clientId === c.id || (i.clientEmail && c.email && i.clientEmail.toLowerCase() === c.email.toLowerCase())) && i.status === 'accepted')
          ? 'active'
          : (invite?.token || c.lastInviteToken) ? 'invited' : 'none',
        source: 'client'
      });
    });

    // Usuários do sistema (proprietários de salão)
    systemUsers.forEach(u => {
      const alreadyInList = list.some(item => 
        item.id === u.userId || 
        item.id === u.linkedClientId || 
        (u.email && item.email && item.email.toLowerCase() === u.email.toLowerCase())
      );
      if (!alreadyInList) {
        const invite = invites.find(i => i.clientId === u.linkedClientId || i.clientId === u.userId || (i.clientEmail && u.email && i.clientEmail.toLowerCase() === u.email.toLowerCase()));
        const repCount = reports.filter(r => 
          r.clientId === u.userId || 
          r.clientId === u.linkedClientId ||
          (u.salonName && r.clientName && r.clientName.toLowerCase().includes(u.salonName.toLowerCase())) ||
          (u.email && r.clientEmail && r.clientEmail.toLowerCase() === u.email.toLowerCase())
        ).length;

        list.push({
          id: u.linkedClientId || u.userId,
          name: u.salonName || u.name,
          contactName: u.name,
          email: u.email,
          phone: u.phone,
          reportsCount: repCount,
          inviteToken: invite?.token,
          source: 'systemUser'
        });
      }
    });

    return list;
  }, [clients, systemUsers, invites, reports]);

  const selectedCompanyObj = availableCompanies.find(c => c.id === selectedAgencyCompanyId);

  // Filtered lists based on selectedAgencyCompanyId
  const filteredSystemUsers = systemUsers.filter(u => {
    if (selectedAgencyCompanyId === 'all') return true;
    return u.userId === selectedAgencyCompanyId || u.linkedClientId === selectedAgencyCompanyId;
  });

  const filteredInvites = invites.filter(i => {
    if (selectedAgencyCompanyId === 'all') return true;
    return i.clientId === selectedAgencyCompanyId;
  });

  // CRÍTICO: Quando nenhuma empresa está selecionada (selectedAgencyCompanyId === 'all'),
  // os relatórios NÃO devem ficar misturados nem aparecer soltos na tela.
  // O usuário deve selecionar a empresa primeiro para desbloquear a visualização!
  const filteredReports = reports.filter(r => {
    if (selectedAgencyCompanyId === 'all') return false;
    return (
      r.clientId === selectedAgencyCompanyId ||
      (selectedCompanyObj && (
        (r.clientName && selectedCompanyObj.name && (
          r.clientName.toLowerCase().includes(selectedCompanyObj.name.toLowerCase()) ||
          selectedCompanyObj.name.toLowerCase().includes(r.clientName.toLowerCase())
        )) ||
        (r.clientEmail && selectedCompanyObj.email && r.clientEmail.toLowerCase() === selectedCompanyObj.email.toLowerCase())
      ))
    );
  });

  const filteredContracts = contracts.filter(c => {
    if (selectedAgencyCompanyId === 'all') return true;
    return c.clientId === selectedAgencyCompanyId;
  });

  // Contratos para renovar (todas as empresas): vencem em até 60 dias ou já venceram há até 30
  const renewalsDue = contracts
    .map((c) => ({ contract: c, info: contractRenewalInfo(c) }))
    .filter((x): x is { contract: ClientContract; info: { days: number } } => Boolean(x.info))
    .map(({ contract, info }) => ({ contract, days: info.days }))
    .sort((a, b) => a.days - b.days);

  // Visão geral por cliente: o que precisa de atenção em cada um (tela inicial da Área do Cliente GF)
  const currentPeriodKey = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  })();
  const clientOverview = availableCompanies
    .filter((c) => c.source === 'client')
    .map((c) => {
      const nameLc = String(c.name || '').toLowerCase();
      const emailLc = String(c.email || '').toLowerCase();
      const clientReports = reports.filter(
        (r) =>
          r.clientId === c.id ||
          (emailLc && String(r.clientEmail || '').toLowerCase() === emailLc) ||
          (nameLc && String(r.clientName || '').toLowerCase() === nameLc)
      );
      const latestReport = [...clientReports].sort((a, b) => String(b.periodKey || '').localeCompare(String(a.periodKey || '')))[0];
      const hasCurrentReport = clientReports.some((r) => r.periodKey === currentPeriodKey);
      const clientContracts = contracts.filter((k) => k.clientId === c.id && k.status !== 'canceled');
      const renewal = clientContracts.map((k) => contractRenewalInfo(k)).find(Boolean) || null;
      const openTickets = tickets.filter((t) => t.clientId === c.id && (t.status === 'open' || t.status === 'in_progress')).length;
      const openRequests = serviceRequests.filter((r) => r.clientId === c.id && (r.status === 'requested' || r.status === 'in_review')).length;
      const attention = (hasCurrentReport ? 0 : 1) + (renewal ? 2 : 0) + openTickets * 2 + openRequests;
      return { company: c, latestReport, hasCurrentReport, renewal, hasContract: clientContracts.length > 0, openTickets, openRequests, attention };
    })
    .sort((a, b) => b.attention - a.attention || String(a.company.name).localeCompare(String(b.company.name)));


  const openNewContract = () => {
    const comp = selectedAgencyCompanyId !== 'all' ? selectedCompanyObj : null;
    const startDate = toYmd(new Date());
    setEditingContract(null);
    setContractPdf(null);
    setContractForm({
      title: comp ? `Gestão Google Meu Negócio - ${comp.name}` : '',
      clientId: comp?.id || '',
      durationMonths: 12,
      newProfile: false,
      clientName: comp?.name || '',
      clientEmail: comp?.email || '',
      contractType: 'retainer_monthly',
      monthlyValue: 2500,
      startDate,
      endDate: addMonthsYmd(startDate, 12) || '',
      status: 'active',
      scope: '',
      signedDocumentUrl: '',
      paymentTerms: 'Vencimento dia 10 via Pix'
    });
    setIsContractModalOpen(true);
  };

  const openGrowthReport = (clientId: string) => {
    window.open(`/portal/evolucao?previewClient=${encodeURIComponent(clientId)}&previewSalon=${encodeURIComponent(salonData?.id || '')}`, '_blank');
  };

  const filteredApprovals = approvals.filter(a => {
    if (selectedAgencyCompanyId === 'all') return true;
    return a.clientId === selectedAgencyCompanyId;
  });

  const filteredDeliverables = deliverables.filter(d => {
    if (selectedAgencyCompanyId === 'all') return true;
    return d.clientId === selectedAgencyCompanyId;
  });

  const filteredTickets = tickets.filter(t => {
    if (selectedAgencyCompanyId === 'all') return true;
    return t.clientId === selectedAgencyCompanyId;
  });

  const filteredServiceRequests = serviceRequests.filter(s => {
    if (selectedAgencyCompanyId === 'all') return true;
    return s.clientId === selectedAgencyCompanyId;
  });

  // Modals state
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isContractModalOpen, setIsContractModalOpen] = useState(false);
  const [isApprovalModalOpen, setIsApprovalModalOpen] = useState(false);
  const [isDeliverableModalOpen, setIsDeliverableModalOpen] = useState(false);
  const [activeTicket, setActiveTicket] = useState<ClientTicket | null>(null);
  const [ticketReply, setTicketReply] = useState('');
  const [sendingTicketReply, setSendingTicketReply] = useState(false);
  const [editingReport, setEditingReport] = useState<ClientReport | null>(null);
  const [editingContract, setEditingContract] = useState<ClientContract | null>(null);

  // Invite Form State
  const [inviteForm, setInviteForm] = useState({
    clientName: '',
    companyName: '',
    clientEmail: '',
    clientPhone: '',
    notes: ''
  });

  // Report Form State (com clientId obrigatório)
  const [reportForm, setReportForm] = useState<ReportFormState>(() => emptyReportForm());

  // Dados do relatório LocalScore (lidos do PDF e revisados pela agência)
  const [localScoreMetrics, setLocalScoreMetrics] = useState<LocalScoreMetrics | null>(null);

  // Contract Form State
  // PDF escolhido no formulário (enviado logo depois de salvar o contrato)
  const [contractPdf, setContractPdf] = useState<File | null>(null);
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
  const [contractForm, setContractForm] = useState({
    title: '',
    clientId: '' as string,
    durationMonths: 12 as number | null,
    newProfile: false,
    clientName: '',
    clientEmail: '',
    contractType: 'retainer_monthly',
    monthlyValue: 2500,
    startDate: new Date().toISOString().slice(0, 10),
    endDate: 'Indeterminado (Recorrente)',
    status: 'active',
    scope: '',
    signedDocumentUrl: '',
    paymentTerms: 'Vencimento dia 10 via Pix'
  });

  // Approval Form State
  const [approvalForm, setApprovalForm] = useState({
    title: '',
    clientName: '',
    type: 'instagram_post',
    copyText: '',
    mediaUrl: '',
    previewUrl: ''
  });

  // Deliverable Form State
  const [deliverableForm, setDeliverableForm] = useState({
    title: '',
    clientName: '',
    category: 'google_meu_negocio',
    dueDate: new Date().toISOString().slice(0, 10),
    notes: '',
    deliverableUrl: ''
  });

  // Fetch all agency portal data
  const fetchData = async () => {
    if (!currentUser) return;
    try {
      setLoading(true);
      const idToken = await currentUser.getIdToken();
      const headers = { Authorization: `Bearer ${idToken}` };

      const [invitesRes, clientsRes, reportsRes, contractsRes, approvalsRes, deliverablesRes, ticketsRes, serviceRequestsRes, systemUsersRes] = await Promise.all([
        fetch('/api/client-portal/invites', { headers }),
        fetch('/api/client-portal/clients', { headers }),
        fetch('/api/client-portal/reports', { headers }),
        fetch('/api/client-portal/contracts', { headers }),
        fetch('/api/client-portal/approvals', { headers }),
        fetch('/api/client-portal/deliverables', { headers }),
        fetch('/api/client-portal/tickets', { headers }),
        fetch('/api/client-portal/service-requests', { headers }),
        fetch('/api/client-portal/system-users', { headers })
      ]);

      const [invitesData, clientsData, reportsData, contractsData, approvalsData, deliverablesData, ticketsData, serviceRequestsData, systemUsersData] = await Promise.all([
        invitesRes.json(),
        clientsRes.json(),
        reportsRes.json(),
        contractsRes.json(),
        approvalsRes.json(),
        deliverablesRes.json(),
        ticketsRes.json(),
        serviceRequestsRes.json(),
        systemUsersRes.json()
      ]);

      setInvites(invitesData.invites || []);
      setClients(clientsData.clients || []);
      setReports(reportsData.reports || []);
      setContracts(contractsData.contracts || []);
      setApprovals(approvalsData.data || []);
      setDeliverables(deliverablesData.data || []);
      setTickets(ticketsData.data || []);
      setServiceRequests(serviceRequestsData.data || []);
      setSystemUsers(systemUsersData.users || []);
    } catch (err: any) {
      console.error('Erro ao buscar dados do portal:', err);
      toast.error('Erro ao sincronizar informações do portal.');
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePortal = async (userId: string, enable: boolean, salonName?: string) => {
    if (!currentUser) return;
    try {
      setTogglingUserId(userId);
      const idToken = await currentUser.getIdToken();
      const res = await fetch(`/api/client-portal/system-users/${userId}/toggle-portal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          enable,
          companyName: salonName
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao alterar ativação do portal.');

      if (enable) {
        toast.success(`Portal do Cliente ativado para ${salonName || 'o usuário'}! Agora eles podem acessar relatórios de desempenho, aprovar posts e acompanhar métricas diretamente na conta deles.`);
      } else {
        toast.success(`Portal do Cliente desativado para ${salonName || 'o usuário'}.`);
      }

      setUserToActivate(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao atualizar ativação do portal.');
    } finally {
      setTogglingUserId(null);
    }
  };

  useEffect(() => {
    fetchData();
  }, [currentUser]);

  // Seed demo agency data
  const handleSeedAgencyDemo = async () => {
    if (!currentUser) return;
    try {
      setSeeding(true);
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/client-portal/seed-agency-demo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao carregar demonstração.');

      toast.success('Demonstração da Agência carregada com sucesso com clientes, relatórios e contratos!');
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao inicializar demonstração.');
    } finally {
      setSeeding(false);
    }
  };

  // Create Client & Generate Invite Link Immediately
  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;

    try {
      setActionLoading(true);
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/client-portal/clients-with-invite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          name: inviteForm.companyName || inviteForm.clientName,
          contactName: inviteForm.clientName,
          email: inviteForm.clientEmail,
          phone: inviteForm.clientPhone,
          notes: inviteForm.notes
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao cadastrar cliente e gerar convite.');

      const directPortalLink = PORTAL_LOGIN_URL();
      setCreatedInviteModal({
        clientName: inviteForm.clientName || inviteForm.companyName,
        companyName: inviteForm.companyName || inviteForm.clientName,
        clientPhone: inviteForm.clientPhone,
        clientEmail: inviteForm.clientEmail,
        token: data.inviteToken,
        link: directPortalLink
      });

      // Auto-seleciona a nova empresa cadastrada para a agência já começar a lançar relatórios
      if (data.client?.id) {
        setSelectedAgencyCompanyId(data.client.id);
      }

      toast.success('Cliente cadastrado!');
      setIsInviteModalOpen(false);
      setInviteForm({
        clientName: '',
        companyName: '',
        clientEmail: '',
        clientPhone: '',
        notes: ''
      });
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao cadastrar cliente e gerar convite.');
    } finally {
      setActionLoading(false);
    }
  };

  // Copia o link de primeiro acesso ao portal (o cliente cria a conta e depois entra com login)
  const handleCopyPortalLink = async (companyId: string, companyName?: string) => {
    const comp = availableCompanies.find(c => c.id === companyId);
    const link = PORTAL_LOGIN_URL();
    const copied = await copyTextToClipboard(link);
    if (copied) {
      setCopiedToken(companyId);
      toast.success(`Link do portal de ${comp?.name || companyName || 'empresa'} copiado com sucesso!`);
      setTimeout(() => setCopiedToken(null), 3000);
    } else {
      toast.error('Não foi possível copiar o link.');
    }
  };

  // Send Direct Portal Link via WhatsApp
  const handleSendPortalWhatsApp = (company: { name: string; contactName?: string; phone?: string; email?: string; portalAccess?: string; id: string }) => {
    const link = PORTAL_LOGIN_URL();
    const agencyName = salonData?.name || 'nossa agência';
    const message = encodeURIComponent(
      buildPortalWhatsAppMessage(company.contactName || company.name, agencyName, link, company.portalAccess !== 'active', company.email)
    );
    const cleanPhone = (company.phone || '').replace(/\D/g, '');
    const url = cleanPhone ? `https://wa.me/55${cleanPhone}?text=${message}` : `https://wa.me/?text=${message}`;
    openExternalUrl(url, '_blank');
  };

  // Copy Link to Clipboard
  const handleCopyInviteLink = async (token: string) => {
    const fullLink = PORTAL_LOGIN_URL();
    const copied = await copyTextToClipboard(fullLink);
    if (copied) {
      setCopiedToken(token);
      toast.success('Link do portal copiado para a área de transferência!');
      setTimeout(() => setCopiedToken(null), 3000);
    } else {
      toast.error('Não foi possível copiar o link.');
    }
  };

  // Send via WhatsApp
  const handleSendWhatsApp = (invite: ClientPortalInvite) => {
    const fullLink = PORTAL_LOGIN_URL();
    const agencyName = salonData?.name || 'nossa agência';
    const message = encodeURIComponent(buildPortalWhatsAppMessage(invite.clientName || 'Cliente', agencyName, fullLink, true, invite.clientEmail));
    const cleanPhone = (invite.clientPhone || '').replace(/\D/g, '');
    const url = cleanPhone ? `https://wa.me/55${cleanPhone}?text=${message}` : `https://wa.me/?text=${message}`;
    openExternalUrl(url, '_blank');
  };

  // Delete / Cancel Invite
  const handleCancelInvite = async (token: string) => {
    if (!currentUser) return;
    if (!confirm('Deseja realmente cancelar este convite de cliente?')) return;

    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/invites/${token}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` }
      });
      toast.success('Convite cancelado.');
      setInvites(prev => prev.filter(i => i.token !== token));
    } catch (err) {
      toast.error('Erro ao cancelar convite.');
    }
  };

  // Save Report (Create or Update)
  const handleSaveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;

    try {
      if (!reportForm.clientId) {
        toast.error('Por favor, selecione primeiramente o cliente da agência para vincular este relatório.');
        return;
      }

      const isLocalScore = reportForm.reportType === 'local_score';
      if (isLocalScore && !localScoreMetrics) {
        toast.error('Envie o PDF do LocalScore antes de publicar.');
        return;
      }

      setActionLoading(true);
      const idToken = await currentUser.getIdToken();

      const isGmbReport = reportForm.reportType === 'google_meu_negocio';

      const payload = {
        title:
          reportForm.reportType === 'local_score' && /^Desempenho Google Meu Negócio/i.test(reportForm.title)
            ? `Relatório LocalScore - ${reportForm.clientName}`
            : reportForm.title,
        clientId: reportForm.clientId,
        clientName: reportForm.clientName,
        clientEmail: reportForm.clientEmail,
        period: reportForm.period,
        summary: reportForm.summary,
        reportType: reportForm.reportType,
        metrics: {
          leads: Number(reportForm.leads || 0),
          reach: Number(reportForm.reach || 0),
          conversions: Number(reportForm.conversions || 0),
          investment: Number(reportForm.investment || 0),
          revenue: Number(reportForm.revenue || 0),
          roas: Number(reportForm.roas || 0)
        },
        localScoreMetrics: isLocalScore ? localScoreMetrics : undefined,
        gmbMetrics: isGmbReport ? buildGmbMetrics(reportForm) : undefined,
        workDone: isGmbReport ? buildWorkDone(reportForm) : undefined,
        nextSteps: isGmbReport ? reportForm.nextSteps.trim() : undefined,
        projectStage: reportForm.projectStage || null,
        transitionMonth: reportForm.transitionMonth,
        transitionNote: reportForm.transitionMonth ? reportForm.transitionNote.trim() : '',
        externalUrl: reportForm.externalUrl,
        status: reportForm.status
      };

      const url = editingReport 
        ? `/api/client-portal/reports/${editingReport.id}` 
        : '/api/client-portal/reports';
      const method = editingReport ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao salvar relatório.');

      toast.success(editingReport ? 'Relatório atualizado!' : 'Relatório publicado com sucesso!');
      setIsReportModalOpen(false);
      setEditingReport(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao salvar relatório.');
    } finally {
      setActionLoading(false);
    }
  };

  // Delete Report
  const handleDeleteReport = async (id: string) => {
    if (!currentUser) return;
    if (!confirm('Excluir este relatório permanentemente?')) return;

    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/reports/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` }
      });
      toast.success('Relatório excluído.');
      setReports(prev => prev.filter(r => r.id !== id));
    } catch (err) {
      toast.error('Erro ao excluir relatório.');
    }
  };

  // Save Contract (Create or Update)
  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;

    try {
      setActionLoading(true);
      const idToken = await currentUser.getIdToken();

      const payload = {
        title: contractForm.title,
        clientId: contractForm.clientId || null,
        durationMonths: contractForm.durationMonths || null,
        newProfile: contractForm.newProfile,
        clientName: contractForm.clientName || 'Geral',
        clientEmail: contractForm.clientEmail,
        contractType: contractForm.contractType,
        monthlyValue: Number(contractForm.monthlyValue || 0),
        startDate: contractForm.startDate,
        endDate: contractForm.endDate,
        status: contractForm.status,
        scope: contractForm.scope,
        signedDocumentUrl: contractForm.signedDocumentUrl,
        paymentTerms: contractForm.paymentTerms
      };

      const url = editingContract 
        ? `/api/client-portal/contracts/${editingContract.id}` 
        : '/api/client-portal/contracts';
      const method = editingContract ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao salvar contrato.');

      const savedId = editingContract?.id || data.contract?.id;
      if (contractPdf && savedId) {
        try {
          await uploadContractPdf(savedId, contractPdf, await currentUser.getIdToken());
        } catch (uploadErr: any) {
          toast.error(`Contrato salvo, mas o PDF não foi enviado: ${uploadErr.message}`);
        }
      }

      toast.success(editingContract ? 'Contrato atualizado!' : 'Contrato registrado com sucesso!');
      setContractPdf(null);
      setIsContractModalOpen(false);
      setEditingContract(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao salvar contrato.');
    } finally {
      setActionLoading(false);
    }
  };

  // Delete Contract
  const handleDeleteContract = async (id: string) => {
    if (!currentUser) return;
    if (!confirm('Excluir este contrato permanentemente?')) return;

    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/contracts/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` }
      });
      toast.success('Contrato excluído.');
      setContracts(prev => prev.filter(c => c.id !== id));
    } catch (err) {
      toast.error('Erro ao excluir contrato.');
    }
  };

  // Save Approval
  const handleSaveApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      setActionLoading(true);
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/client-portal/approvals', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify(approvalForm)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao criar item de aprovação.');
      toast.success('Peça de aprovação cadastrada com sucesso!');
      setIsApprovalModalOpen(false);
      setApprovalForm({
        title: '',
        clientName: '',
        type: 'instagram_post',
        copyText: '',
        mediaUrl: '',
        previewUrl: ''
      });
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao criar aprovação.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteApproval = async (id: string) => {
    if (!currentUser || !confirm('Excluir este item de aprovação?')) return;
    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/approvals/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` }
      });
      toast.success('Aprovação excluída.');
      setApprovals(prev => prev.filter(a => a.id !== id));
    } catch (err) {
      toast.error('Erro ao excluir aprovação.');
    }
  };

  // Save Deliverable
  const handleSaveDeliverable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      setActionLoading(true);
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/client-portal/deliverables', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify(deliverableForm)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao cadastrar entregável.');
      toast.success('Entregável agendado com sucesso!');
      setIsDeliverableModalOpen(false);
      setDeliverableForm({
        title: '',
        clientName: '',
        category: 'google_meu_negocio',
        dueDate: new Date().toISOString().slice(0, 10),
        notes: '',
        deliverableUrl: ''
      });
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao cadastrar entregável.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleDeliverableStatus = async (id: string, currentStatus: string) => {
    if (!currentUser) return;
    const nextStatus = currentStatus === 'completed' ? 'pending' : currentStatus === 'pending' ? 'in_progress' : 'completed';
    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/deliverables/${id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ status: nextStatus })
      });
      toast.success(`Status do entregável atualizado para ${nextStatus}!`);
      setDeliverables(prev => prev.map(d => d.id === id ? { ...d, status: nextStatus as any } : d));
    } catch (err) {
      toast.error('Erro ao atualizar status.');
    }
  };

  const handleDeleteDeliverable = async (id: string) => {
    if (!currentUser || !confirm('Excluir este entregável?')) return;
    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/deliverables/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` }
      });
      toast.success('Entregável excluído.');
      setDeliverables(prev => prev.filter(d => d.id !== id));
    } catch (err) {
      toast.error('Erro ao excluir entregável.');
    }
  };

  // Reply to ticket
  const handleAgencyTicketReply = async () => {
    if (!activeTicket || !ticketReply.trim() || !currentUser) return;
    try {
      setSendingTicketReply(true);
      const idToken = await currentUser.getIdToken();
      const res = await fetch(`/api/client-portal/tickets/${activeTicket.id}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          text: ticketReply.trim(),
          senderName: salonData?.name || 'Equipe da Agência'
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao responder chamado.');
      toast.success('Resposta enviada ao cliente!');
      setActiveTicket(prev => prev ? {
        ...prev,
        messages: [...(prev.messages || []), data.message]
      } : null);
      setTicketReply('');
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao enviar resposta.');
    } finally {
      setSendingTicketReply(false);
    }
  };

  const handleUpdateTicketStatus = async (id: string, status: string) => {
    if (!currentUser) return;
    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/tickets/${id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ status })
      });
      toast.success(`Status do chamado atualizado para ${status}!`);
      if (activeTicket && activeTicket.id === id) {
        setActiveTicket(prev => prev ? { ...prev, status: status as any } : null);
      }
      setTickets(prev => prev.map(t => t.id === id ? { ...t, status: status as any } : t));
    } catch (err) {
      toast.error('Erro ao atualizar status do chamado.');
    }
  };

  const handleUpdateServiceRequestStatus = async (id: string, status: string) => {
    if (!currentUser) return;
    try {
      const idToken = await currentUser.getIdToken();
      await fetch(`/api/client-portal/service-requests/${id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ status })
      });
      toast.success(`Pedido de serviço atualizado para ${status}!`);
      setServiceRequests(prev => prev.map(s => s.id === id ? { ...s, status: status as any } : s));
    } catch (err) {
      toast.error('Erro ao atualizar pedido de serviço.');
    }
  };

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
  };

  const isAgencyAccount = 
    isPlatformAdmin ||
    salonData?.enabledModules?.clientPortal === true ||
    salonData?.segment === 'agency' || 
    salonData?.businessType === 'agency';

  if (!loading && !isAgencyAccount) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-[#0A261E] border border-[#17473A] rounded-2xl p-8 text-center space-y-4 shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-[#DFC498]/10 border border-[#DFC498]/20 flex items-center justify-center text-[#DFC498] mx-auto">
            <Building2 className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold text-white">Módulo Exclusivo para Agências</h2>
          <p className="text-sm text-[#8FAEA2] leading-relaxed">
            O Portal do Cliente (relatórios de marketing, aprovação de criativos e contratos) é uma funcionalidade exclusiva para contas de Agência.
          </p>
          <p className="text-xs text-[#8FAEA2]/80">
            Para salões de beleza e estética, utilize o módulo de Clientes & CRM para a gestão de fichas, histórico e atendimentos.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Button
              onClick={() => window.location.href = '/dashboard/clientes'}
              className="w-full sm:w-auto bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-10 px-5 rounded-xl cursor-pointer"
            >
              Ir para Clientes & CRM
            </Button>
            <Button
              onClick={() => window.location.href = '/dashboard'}
              variant="outline"
              className="w-full sm:w-auto border-white/10 hover:bg-white/5 text-white text-xs h-10 px-5 rounded-xl cursor-pointer"
            >
              Voltar ao Início
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Top Banner / Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#0A261E] border border-[#17473A] p-6 rounded-2xl shadow-xl">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs text-[#DFC498] font-bold uppercase tracking-wider bg-[#DFC498]/10 px-2.5 py-0.5 rounded-full border border-[#DFC498]/20">
            <Sparkles className="w-3.5 h-3.5" /> GF Soluções Digitais
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Building2 className="w-6 h-6 text-[#DFC498]" />
            Área do Cliente GF
          </h1>
          <p className="text-xs text-[#8FAEA2] max-w-2xl leading-relaxed">
            Relatórios, contratos, plano de ação e pedidos dos seus clientes, num só lugar. O cliente entra pelo link da Área do Cliente com o e-mail cadastrado.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            onClick={() => window.open('/portal', '_blank')}
            variant="outline"
            className="border-[#DFC498]/50 bg-[#DFC498]/10 hover:bg-[#DFC498]/20 text-[#DFC498] text-xs h-10 rounded-xl gap-2 font-semibold"
          >
            <Eye className="w-4 h-4" />
            Ver como o cliente vê
          </Button>

          {invites.length === 0 && reports.length === 0 && (
            <Button
              onClick={handleSeedAgencyDemo}
              disabled={seeding}
              variant="outline"
              className="border-[#DFC498]/30 bg-[#DFC498]/10 hover:bg-[#DFC498]/20 text-[#DFC498] text-xs h-10 rounded-xl gap-2 font-semibold"
            >
              {seeding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              Carregar Dados Demo da Agência
            </Button>
          )}

          <Button
            onClick={() => setIsInviteModalOpen(true)}
            className="bg-gradient-to-r from-[#DFC498] to-[#C5A880] hover:from-[#C5A880] hover:to-[#B0926A] text-[#04140F] font-bold text-xs h-10 rounded-xl shadow-lg gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Novo cliente
          </Button>
        </div>
      </div>

      {renewalsDue.length > 0 && activeTab !== 'contracts' && (
        <button
          type="button"
          onClick={() => setActiveTab('contracts')}
          className="w-full text-left rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-400 font-semibold flex items-center gap-2"
        >
          <CalendarClock className="w-4 h-4 shrink-0" />
          {renewalsDue.length === 1
            ? `1 contrato para renovar: ${renewalsDue[0].contract.clientName}. Ver e gerar o relatório de evolução.`
            : `${renewalsDue.length} contratos para renovar nos próximos ${RENEWAL_WINDOW_DAYS} dias. Ver e gerar os relatórios de evolução.`}
        </button>
      )}

      {/* Seletor de cliente: só nas abas de um cliente */}
      {activeTab !== 'clients' && activeTab !== 'systemUsers' && (
      <div className="bg-[#0A261E] border border-[#DFC498]/30 p-4 rounded-2xl shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#DFC498]/10 border border-[#DFC498]/20 flex items-center justify-center text-[#DFC498] shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] uppercase tracking-wider text-[#8FAEA2] font-bold block">Empresa Ativa no Gerenciamento</span>
            <span className="text-xs text-white font-semibold flex items-center gap-2">
              {selectedCompanyObj ? (
                <>
                  <span className="text-[#DFC498] font-bold">{selectedCompanyObj.name}</span>
                  <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px] py-0 px-1.5">
                    Empresa Selecionada
                  </Badge>
                </>
              ) : (
                <span className="text-[#8FAEA2]">Nenhuma empresa selecionada (Selecione para destravar relatórios)</span>
              )}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedAgencyCompanyId}
            onChange={e => setSelectedAgencyCompanyId(e.target.value)}
            className="bg-[#061A14] border border-[#17473A] text-white rounded-xl h-10 px-3 text-xs focus:border-[#DFC498] min-w-[260px]"
          >
            <option value="all">🔍 Selecionar Empresa na Lista...</option>
            {availableCompanies.map(comp => (
              <option key={comp.id} value={comp.id}>
                🏢 {comp.name} {comp.contactName ? `(${comp.contactName})` : ''} • {comp.reportsCount} relatório(s)
              </option>
            ))}
          </select>

          {selectedAgencyCompanyId !== 'all' && (
            <>
              <Button
                onClick={() => handleCopyPortalLink(selectedAgencyCompanyId, selectedCompanyObj?.name)}
                variant="outline"
                size="sm"
                className="border-[#DFC498]/40 bg-[#DFC498]/10 hover:bg-[#DFC498]/20 text-[#DFC498] text-xs h-10 rounded-xl gap-1.5 font-semibold"
              >
                <Copy className="w-3.5 h-3.5" />
                Copiar Link do Portal
              </Button>

              <Button
                onClick={() => setSelectedAgencyCompanyId('all')}
                variant="outline"
                size="sm"
                className="border-white/10 hover:bg-white/5 text-[#8FAEA2] hover:text-white text-xs h-10 rounded-xl"
              >
                Trocar Empresa
              </Button>
            </>
          )}

        </div>
      </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[#17473A] pb-1 overflow-x-auto">
        <button
          onClick={() => setActiveTab('clients')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'clients'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          Clientes ({clientOverview.length})
        </button>

        <button
          onClick={() => setActiveTab('invites')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'invites'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <Link2 className="w-4 h-4" />
          Acesso dos clientes
        </button>

        <button
          onClick={() => setActiveTab('reports')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'reports'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <FileText className="w-4 h-4" />
          Relatórios ({filteredReports.length})
        </button>

        <button
          onClick={() => setActiveTab('contracts')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'contracts'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <Briefcase className="w-4 h-4" />
          Contratos ({filteredContracts.length})
        </button>


        <button
          onClick={() => setActiveTab('surveys')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'surveys'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <MessageSquareQuote className="w-4 h-4" />
          Pesquisas
        </button>

        <button
          onClick={() => setActiveTab('missions')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'missions'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <CheckCircle2 className="w-4 h-4" />
          Missões
        </button>


        <button
          onClick={() => setActiveTab('tickets')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'tickets'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <MessageCircle className="w-4 h-4" />
          Chamados & Suporte ({filteredTickets.length})
        </button>

        <button
          onClick={() => setActiveTab('serviceRequests')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'serviceRequests'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <Zap className="w-4 h-4" />
          Pedidos de Serviços ({filteredServiceRequests.length})
        </button>
        <button
          onClick={() => setActiveTab('systemUsers')}
          className={`px-4 py-2.5 text-xs font-semibold rounded-t-xl transition-all flex items-center gap-2 border-b-2 shrink-0 ${
            activeTab === 'systemUsers'
              ? 'border-[#DFC498] text-[#DFC498] bg-[#0A261E]'
              : 'border-transparent text-[#8FAEA2] hover:text-white'
          }`}
        >
          <Sparkles className="w-4 h-4 text-[#DFC498]" />
          Salões no LumièreOS ({filteredSystemUsers.length})
        </button>
      </div>

      {/* CLIENTES: visão geral de cada cliente da GF, quem precisa de atenção primeiro */}
      {activeTab === 'clients' && (
        <div className="space-y-4">
          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando clientes...
            </div>
          ) : clientOverview.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#8FAEA2] bg-[#0A261E] border border-[#17473A] rounded-2xl">
              Nenhum cliente cadastrado ainda. Clique em <strong className="text-white">Novo cliente</strong> para começar.
            </div>
          ) : (
            <>
              <p className="text-xs text-[#8FAEA2]">
                Quem precisa de atenção aparece primeiro. Toque num cliente para abrir os relatórios, contratos e o plano de ação dele.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {clientOverview.map(({ company: c, latestReport, hasCurrentReport, renewal, hasContract, openTickets, openRequests }) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedAgencyCompanyId(c.id);
                      setActiveTab('reports');
                    }}
                    className="text-left bg-[#0A261E] border border-[#17473A] hover:border-[#DFC498]/50 rounded-2xl p-4 transition-colors space-y-3 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="block text-sm font-bold text-white truncate">{c.name}</span>
                        {c.contactName && c.contactName !== c.name && <span className="block text-xs text-[#8FAEA2] truncate">{c.contactName}</span>}
                      </div>
                      {c.portalAccess === 'active' ? (
                        <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] shrink-0">Já entrou</Badge>
                      ) : (
                        <Badge className="bg-white/5 text-[#8FAEA2] border-white/10 text-[10px] shrink-0">Ainda não entrou</Badge>
                      )}
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      <li className={`flex items-center gap-2 ${hasCurrentReport ? 'text-emerald-300' : 'text-amber-300'}`}>
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        {hasCurrentReport
                          ? `Relatório de ${new Date(`${currentPeriodKey}-01T12:00:00`).toLocaleDateString('pt-BR', { month: 'long' })} feito`
                          : latestReport
                            ? `Falta o relatório de ${new Date(`${currentPeriodKey}-01T12:00:00`).toLocaleDateString('pt-BR', { month: 'long' })} (último: ${latestReport.period || latestReport.periodKey})`
                            : 'Nenhum relatório ainda'}
                      </li>
                      <li className={`flex items-center gap-2 ${renewal ? 'text-amber-300' : 'text-[#8FAEA2]'}`}>
                        <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                        {renewal
                          ? renewal.days < 0
                            ? `Contrato venceu há ${Math.abs(renewal.days)} dia(s)`
                            : `Contrato vence em ${renewal.days} dia(s)`
                          : hasContract
                            ? 'Contrato em dia'
                            : 'Sem contrato cadastrado'}
                      </li>
                      {openTickets > 0 && (
                        <li className="flex items-center gap-2 text-red-300">
                          <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                          {openTickets} chamado(s) em aberto
                        </li>
                      )}
                      {openRequests > 0 && (
                        <li className="flex items-center gap-2 text-[#DFC498]">
                          <Zap className="w-3.5 h-3.5 shrink-0" />
                          {openRequests} pedido(s) de serviço novo(s)
                        </li>
                      )}
                    </ul>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* SALÕES DO LUMIÈREOS (proprietárias com Área do Cliente) */}
      {activeTab === 'systemUsers' && (
        <div className="space-y-6">
          {/* Top Info Banner */}
          <div className="bg-gradient-to-r from-[#0A261E] via-[#0E352A] to-[#0A261E] border border-[#DFC498]/30 p-5 rounded-2xl shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-3xl">
              <div className="inline-flex items-center gap-1.5 text-xs text-[#DFC498] font-bold uppercase tracking-wider bg-[#DFC498]/10 px-2.5 py-0.5 rounded-full border border-[#DFC498]/20">
                <Sparkles className="w-3.5 h-3.5" /> Salões que usam o LumièreOS
              </div>
              <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                Área do Cliente para salões do LumièreOS
              </h3>
              <p className="text-xs text-[#8FAEA2] leading-relaxed">
                Libera a Área do Cliente para a conta da dona de um salão que usa o LumièreOS e também é cliente da GF. Só a proprietária vê; a equipe do salão não tem acesso.
              </p>
            </div>


          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#0A261E] border border-[#17473A] p-4 rounded-2xl shadow-sm">
              <div className="flex items-center justify-between text-[#8FAEA2] mb-1">
                <span className="text-xs font-medium">Empresas / Proprietários</span>
                <Users className="w-4 h-4 text-[#DFC498]" />
              </div>
              <p className="text-2xl font-bold text-white tracking-tight">{systemUsers.length}</p>
              <span className="text-[10px] text-[#8FAEA2]">Contas de proprietários elegíveis</span>
            </div>

            <div className="bg-[#0A261E] border border-[#17473A] p-4 rounded-2xl shadow-sm">
              <div className="flex items-center justify-between text-[#8FAEA2] mb-1">
                <span className="text-xs font-medium">Área do Cliente liberada</span>
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-emerald-400 tracking-tight">
                {systemUsers.filter(u => u.portalAccessEnabled).length}
              </p>
              <span className="text-[10px] text-[#8FAEA2]">Acesso liberado a gráficos & aprovações</span>
            </div>

            <div className="bg-[#0A261E] border border-[#17473A] p-4 rounded-2xl shadow-sm">
              <div className="flex items-center justify-between text-[#8FAEA2] mb-1">
                <span className="text-xs font-medium">Disponíveis para Ativação</span>
                <Power className="w-4 h-4 text-[#8FAEA2]" />
              </div>
              <p className="text-2xl font-bold text-white tracking-tight">
                {systemUsers.filter(u => !u.portalAccessEnabled).length}
              </p>
              <span className="text-[10px] text-[#8FAEA2]">Clique em Ativar para liberar</span>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-[#0A261E]/80 border border-[#17473A] p-3 rounded-2xl">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#8FAEA2]" />
              <Input
                placeholder="Buscar por salão, empresa ou proprietário (ex: Essenza)..."
                value={systemUserSearch}
                onChange={e => setSystemUserSearch(e.target.value)}
                className="pl-9 h-10 bg-black/30 border-white/10 text-white text-xs rounded-xl focus:border-[#DFC498]"
              />
            </div>

            <div className="flex items-center gap-1.5 bg-black/40 p-1 rounded-xl border border-white/5 shrink-0">
              <button
                onClick={() => setSystemUserFilter('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  systemUserFilter === 'all'
                    ? 'bg-[#DFC498] text-[#04140F]'
                    : 'text-[#8FAEA2] hover:text-white'
                }`}
              >
                Todos ({systemUsers.length})
              </button>
              <button
                onClick={() => setSystemUserFilter('active')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  systemUserFilter === 'active'
                    ? 'bg-emerald-500 text-black'
                    : 'text-[#8FAEA2] hover:text-white'
                }`}
              >
                Ativos ({systemUsers.filter(u => u.portalAccessEnabled).length})
              </button>
              <button
                onClick={() => setSystemUserFilter('inactive')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  systemUserFilter === 'inactive'
                    ? 'bg-zinc-700 text-white'
                    : 'text-[#8FAEA2] hover:text-white'
                }`}
              >
                Inativos ({systemUsers.filter(u => !u.portalAccessEnabled).length})
              </button>
            </div>
          </div>

          {/* Users List */}
          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando usuários do sistema...
            </div>
          ) : systemUsers.length === 0 ? (
            <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
              <CardContent className="space-y-3">
                <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                  <Users className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-white">Nenhum usuário encontrado</h4>
                <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                  Os salões e clientes cadastrados no LumièreOS aparecerão aqui para ativação do portal.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredSystemUsers
                .filter(u => {
                  const query = systemUserSearch.toLowerCase().trim();
                  const matchesSearch = !query ||
                    u.name.toLowerCase().includes(query) ||
                    u.salonName.toLowerCase().includes(query) ||
                    u.email.toLowerCase().includes(query) ||
                    (u.city && u.city.toLowerCase().includes(query));

                  if (!matchesSearch) return false;
                  if (systemUserFilter === 'active') return u.portalAccessEnabled;
                  if (systemUserFilter === 'inactive') return !u.portalAccessEnabled;
                  return true;
                })
                .map(userItem => {
                  const isToggling = togglingUserId === userItem.userId;

                  return (
                    <Card
                      key={userItem.userId}
                      className={`bg-[#0A261E] border transition-all ${
                        userItem.portalAccessEnabled 
                          ? 'border-emerald-500/40 shadow-sm' 
                          : 'border-[#17473A] hover:border-white/20'
                      }`}
                    >
                      <CardHeader className="pb-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {userItem.portalAccessEnabled ? (
                              <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-[10px] font-semibold gap-1">
                                <CheckCircle2 className="w-3 h-3" /> Portal Ativo (Acesso Liberado)
                              </Badge>
                            ) : (
                              <Badge className="bg-zinc-800 text-zinc-400 border-zinc-700 text-[10px] font-semibold">
                                Portal Inativo
                              </Badge>
                            )}

                            <Badge className="bg-[#DFC498]/10 text-[#DFC498] border-[#DFC498]/20 text-[10px] font-medium">
                              Proprietário(a)
                            </Badge>
                          </div>

                          <span className="text-[10px] text-[#8FAEA2]">
                            {userItem.reportsCount > 0 ? `${userItem.reportsCount} relatório(s)` : 'Sem relatórios'}
                          </span>
                        </div>

                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <CardTitle className="text-base font-bold text-white flex items-center gap-2">
                              <Building2 className="w-4 h-4 text-[#DFC498]" />
                              {userItem.salonName}
                            </CardTitle>
                            <CardDescription className="text-xs text-[#8FAEA2] mt-0.5">
                              Responsável: <strong className="text-white">{userItem.name}</strong> • Conta da Empresa (Proprietário)
                            </CardDescription>
                          </div>
                        </div>
                      </CardHeader>

                      <CardContent className="space-y-4 pt-1">
                        <div className="grid grid-cols-2 gap-2 text-xs bg-black/25 p-3 rounded-xl border border-white/5">
                          <div>
                            <span className="text-[10px] text-[#8FAEA2] block uppercase tracking-wider">E-mail de Acesso</span>
                            <span className="text-white font-mono text-[11px] truncate block select-all">
                              {userItem.email}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[#8FAEA2] block uppercase tracking-wider">Telefone / WhatsApp</span>
                            <span className="text-white text-[11px] block">
                              {userItem.phone || 'Não informado'}
                            </span>
                          </div>
                          {userItem.city && (
                            <div className="col-span-2 pt-1 border-t border-white/5 flex items-center gap-1.5 text-[#8FAEA2] text-[11px]">
                              <MapPin className="w-3.5 h-3.5 text-[#DFC498]" />
                              <span>{userItem.city}{userItem.state ? ` - ${userItem.state}` : ''}</span>
                            </div>
                          )}
                        </div>

                        {/* Action Buttons */}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {userItem.portalAccessEnabled ? (
                            <>
                              <Button
                                onClick={() => {
                                  const url = `/portal?previewClient=${userItem.linkedClientId || ''}&previewSalon=${salonData?.id || ''}`;
                                  window.open(url, '_blank');
                                }}
                                size="sm"
                                variant="outline"
                                className="border-[#DFC498]/40 hover:bg-[#DFC498]/10 text-[#DFC498] text-xs h-9 rounded-xl font-semibold gap-1.5"
                              >
                                <Eye className="w-3.5 h-3.5" /> Ver Portal como Cliente
                              </Button>

                              <Button
                                onClick={() => {
                                  const targetId = userItem.linkedClientId || userItem.userId;
                                  handleCopyPortalLink(targetId, userItem.salonName);
                                }}
                                size="sm"
                                variant="outline"
                                className="border-[#DFC498]/40 bg-[#DFC498]/10 hover:bg-[#DFC498]/20 text-[#DFC498] text-xs h-9 rounded-xl font-semibold gap-1.5"
                              >
                                <Copy className="w-3.5 h-3.5" /> Copiar Link do Portal
                              </Button>

                              <Button
                                onClick={() => {
                                  // Pre-seleciona o cliente e abre o modal de relatório
                                  if (userItem.linkedClientId) {
                                    setReportForm(prev => ({
                                      ...prev,
                                      clientId: userItem.linkedClientId!,
                                      clientName: userItem.salonName,
                                      clientEmail: userItem.email,
                                      title: `Desempenho Google Meu Negócio - ${userItem.salonName}`
                                    }));
                                  }
                                  setLocalScoreMetrics(null);
                                  setIsReportModalOpen(true);
                                }}
                                size="sm"
                                variant="outline"
                                className="border-white/10 hover:bg-white/5 text-white text-xs h-9 rounded-xl gap-1.5"
                              >
                                <Plus className="w-3.5 h-3.5 text-[#DFC498]" /> Criar Manual
                              </Button>

                              <Button
                                onClick={() => handleTogglePortal(userItem.userId, false, userItem.salonName)}
                                disabled={isToggling}
                                size="sm"
                                variant="outline"
                                className="border-red-500/20 hover:bg-red-500/10 text-red-400 text-xs h-9 rounded-xl gap-1.5 ml-auto"
                              >
                                {isToggling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                                Desativar Portal
                              </Button>
                            </>
                          ) : (
                            <Button
                              onClick={() => handleTogglePortal(userItem.userId, true, userItem.salonName)}
                              disabled={isToggling}
                              size="sm"
                              className="w-full bg-gradient-to-r from-[#DFC498] to-[#C5A880] hover:from-[#C5A880] hover:to-[#B0926A] text-[#04140F] font-bold text-xs h-9 rounded-xl shadow-md gap-2"
                            >
                              {isToggling ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" />
                              )}
                              Ativar Portal do Cliente
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* TAB 1: ACESSO DOS CLIENTES (login /cliente, sem convites) */}
      {activeTab === 'invites' && (
        <div className="space-y-4">
          <div className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <h3 className="text-sm font-bold text-white">Link da Área do Cliente GF</h3>
              <p className="text-xs text-[#8FAEA2]">
                O mesmo link para todos os clientes. Ele entra com o e-mail cadastrado aqui: pelo Google, ou tocando em
                "Primeiro acesso" para criar a senha. Não há convite nem link que expira.
              </p>
              <span className="inline-block text-xs font-mono text-[#DFC498] bg-black/30 border border-white/5 rounded-lg px-2.5 py-1 select-all">
                {PORTAL_LOGIN_URL()}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={async () => {
                  const copied = await copyTextToClipboard(PORTAL_LOGIN_URL());
                  if (copied) toast.success('Link da Área do Cliente copiado!');
                  else toast.error('Não foi possível copiar o link.');
                }}
                size="sm"
                variant="outline"
                className="border-[#DFC498]/40 bg-[#DFC498]/10 hover:bg-[#DFC498]/20 text-[#DFC498] text-xs h-9 rounded-xl gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> Copiar link
              </Button>
              <Button
                onClick={() => openExternalUrl(PORTAL_LOGIN_URL(), '_blank')}
                size="sm"
                variant="outline"
                className="border-white/10 hover:bg-white/5 text-[#8FAEA2] hover:text-white text-xs h-9 rounded-xl gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" /> Ver a tela de login
              </Button>
              <Button
                onClick={() => setIsInviteModalOpen(true)}
                size="sm"
                className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs rounded-xl h-9 gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Cadastrar cliente
              </Button>
            </div>
          </div>

          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando clientes...
            </div>
          ) : (
            <div className="bg-[#0A261E] border border-[#17473A] rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[10px] uppercase tracking-wider text-[#8FAEA2] border-b border-[#17473A]">
                      <th className="px-4 py-3 font-semibold">Cliente</th>
                      <th className="px-4 py-3 font-semibold">E-mail de acesso</th>
                      <th className="px-4 py-3 font-semibold">Situação</th>
                      <th className="px-4 py-3 font-semibold text-right">Enviar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {availableCompanies.filter((c) => c.source === 'client').length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-[#8FAEA2]">Nenhum cliente cadastrado ainda.</td>
                      </tr>
                    )}
                    {availableCompanies
                      .filter((c) => c.source === 'client')
                      .map((c) => {
                        const raw = clients.find((x) => x.id === c.id) || {};
                        const lastLogin = Number(raw.lastPortalLoginAt || raw.portalRegisteredAt || 0);
                        const paused = raw.portalAccessEnabled === false;
                        return (
                          <tr key={c.id} className="border-b border-[#17473A]/60 last:border-0">
                            <td className="px-4 py-3">
                              <span className="block font-semibold text-white">{c.name}</span>
                              {c.contactName && c.contactName !== c.name && <span className="block text-[#8FAEA2]">{c.contactName}</span>}
                            </td>
                            <td className="px-4 py-3 font-mono text-[#DFC498]">
                              {c.email || <span className="font-sans text-amber-400">Sem e-mail: cadastre para o cliente conseguir entrar</span>}
                            </td>
                            <td className="px-4 py-3">
                              {paused ? (
                                <Badge className="bg-red-500/15 text-red-300 border-red-500/30 text-[10px]">Acesso pausado</Badge>
                              ) : c.portalAccess === 'active' ? (
                                <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">
                                  Já entrou{lastLogin ? ` · ${new Date(lastLogin).toLocaleDateString('pt-BR')}` : ''}
                                </Badge>
                              ) : (
                                <Badge className="bg-white/5 text-[#8FAEA2] border-white/10 text-[10px]">Ainda não entrou</Badge>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                onClick={() => handleSendPortalWhatsApp(c)}
                                disabled={!c.email}
                                size="sm"
                                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs h-8 rounded-lg gap-1.5"
                              >
                                <Phone className="w-3.5 h-3.5" /> WhatsApp
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: REPORTS */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          {/* CASO 1: NENHUMA EMPRESA SELECIONADA -> TELA DE SELEÇÃO EXCLUSIVA DE EMPRESA */}
          {selectedAgencyCompanyId === 'all' ? (
            <div className="space-y-6">
              {/* Card Orientador de Seleção Obrigatória de Empresa */}
              <div className="bg-gradient-to-r from-[#0A261E] via-[#0E352A] to-[#0A261E] border border-[#DFC498]/30 p-6 rounded-2xl shadow-xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-xs text-[#DFC498] font-bold uppercase tracking-wider bg-[#DFC498]/10 px-2.5 py-0.5 rounded-full border border-[#DFC498]/20">
                      <Building2 className="w-3.5 h-3.5" /> Isolamento Total Entre Portais de Clientes
                    </div>
                    <h3 className="text-lg font-bold text-white flex items-center gap-2">
                      Selecione uma Empresa para Acessar seus Relatórios e Portal
                    </h3>
                    <p className="text-xs text-[#8FAEA2] max-w-2xl leading-relaxed">
                      Para garantir que os relatórios e métricas de desempenho nunca fiquem misturados entre clientes, selecione a empresa abaixo para abrir o painel exclusivo, visualizar o histórico de métricas, cadastrar novos períodos e copiar o link de acesso direto do cliente.
                    </p>
                  </div>

                  <Button
                    onClick={() => setIsInviteModalOpen(true)}
                    className="bg-gradient-to-r from-[#DFC498] to-[#C5A880] hover:from-[#C5A880] hover:to-[#B0926A] text-[#04140F] font-bold text-xs h-10 px-4 rounded-xl shadow-lg gap-2 cursor-pointer shrink-0"
                  >
                    <Plus className="w-4 h-4" /> Cadastrar Empresa
                  </Button>
                </div>
              </div>

              {/* Grade de Empresas Disponíveis */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#8FAEA2] flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-[#DFC498]" />
                    Empresas Disponíveis para Gestão ({availableCompanies.length})
                  </h4>
                  <span className="text-xs text-[#8FAEA2]">
                    Clique em <strong>"Acessar Relatórios"</strong> para desbloquear a empresa
                  </span>
                </div>

                {loading ? (
                  <div className="p-12 text-center text-[#8FAEA2]">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
                    Carregando empresas...
                  </div>
                ) : availableCompanies.length === 0 ? (
                  <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
                    <CardContent className="space-y-3">
                      <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                        <Building2 className="w-6 h-6" />
                      </div>
                      <h4 className="text-sm font-bold text-white">Nenhuma empresa cadastrada ainda</h4>
                      <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                        Cadastre o primeiro cliente da agência com Nome da Empresa, Email e WhatsApp para começar a lançar os relatórios.
                      </p>
                      <Button
                        onClick={() => setIsInviteModalOpen(true)}
                        className="bg-[#DFC498] text-[#04140F] font-bold text-xs h-9 rounded-xl"
                      >
                        <Plus className="w-3.5 h-3.5 mr-1" /> Cadastrar Primeira Empresa
                      </Button>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {availableCompanies.map(comp => (
                      <Card
                        key={comp.id}
                        className="bg-[#0A261E] border-[#17473A] hover:border-[#DFC498]/40 transition-all flex flex-col justify-between"
                      >
                        <CardHeader className="pb-3 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="w-10 h-10 rounded-xl bg-[#DFC498]/10 border border-[#DFC498]/20 flex items-center justify-center text-[#DFC498] shrink-0">
                              <Building2 className="w-5 h-5" />
                            </div>
                            <Badge className="bg-[#DFC498]/10 text-[#DFC498] border-[#DFC498]/20 text-[10px] font-mono">
                              {comp.reportsCount} relatório(s)
                            </Badge>
                          </div>
                          <div>
                            <CardTitle className="text-sm font-bold text-white group-hover:text-[#DFC498] transition-colors">
                              {comp.name}
                            </CardTitle>
                            {comp.contactName && comp.contactName !== comp.name && (
                              <CardDescription className="text-xs text-[#8FAEA2]">
                                Contato: {comp.contactName}
                              </CardDescription>
                            )}
                          </div>
                        </CardHeader>

                        <CardContent className="space-y-3 pt-0">
                          <div className="space-y-1.5 text-xs bg-black/25 p-2.5 rounded-xl border border-white/5">
                            <div className="flex items-center gap-2 text-[#8FAEA2] truncate">
                              <Mail className="w-3.5 h-3.5 text-[#DFC498] shrink-0" />
                              <span className="truncate">{comp.email || 'E-mail não informado'}</span>
                            </div>
                            <div className="flex items-center gap-2 text-[#8FAEA2]">
                              <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span>{comp.phone || 'WhatsApp não informado'}</span>
                            </div>
                          </div>

                          <div className="flex flex-col gap-2 pt-1">
                            <Button
                              onClick={() => setSelectedAgencyCompanyId(comp.id)}
                              className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-9 rounded-xl gap-2 cursor-pointer shadow-md"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Acessar Relatórios & Portal
                            </Button>

                            <div className="flex items-center gap-2">
                              <Button
                                onClick={() => handleCopyPortalLink(comp.id, comp.name)}
                                variant="outline"
                                size="sm"
                                className="flex-1 border-white/10 hover:bg-white/5 text-[#8FAEA2] hover:text-white text-xs h-8 rounded-xl gap-1.5"
                              >
                                <Copy className="w-3 h-3 text-[#DFC498]" /> Copiar Link
                              </Button>

                              {comp.phone && (
                                <Button
                                  onClick={() => handleSendPortalWhatsApp(comp)}
                                  variant="outline"
                                  size="sm"
                                  className="border-emerald-500/20 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-xs h-8 rounded-xl gap-1.5"
                                >
                                  <Phone className="w-3 h-3" /> WhatsApp
                                </Button>
                              )}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* CASO 2: EMPRESA ESPECÍFICA SELECIONADA -> EXIBE RELATÓRIOS EXCLUSIVOS DA EMPRESA */
            <div className="space-y-4">
              {/* Banner da Empresa Ativa */}
              <div className="bg-[#0A261E] border border-[#DFC498]/40 p-4 rounded-2xl shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-xs py-0.5 px-2">
                      Empresa Selecionada (Acesso Isolado)
                    </Badge>
                    <span className="text-xs text-[#8FAEA2]">
                      {filteredReports.length} relatório(s) publicado(s)
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-white flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-[#DFC498]" />
                    {selectedCompanyObj?.name || 'Empresa'}
                  </h3>
                  <div className="flex items-center gap-3 text-xs text-[#8FAEA2] flex-wrap">
                    {selectedCompanyObj?.email && (
                      <span className="flex items-center gap-1">
                        <Mail className="w-3 h-3 text-[#DFC498]" /> {selectedCompanyObj.email}
                      </span>
                    )}
                    {selectedCompanyObj?.phone && (
                      <span className="flex items-center gap-1">
                        <Phone className="w-3 h-3 text-emerald-400" /> {selectedCompanyObj.phone}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    onClick={() => handleCopyPortalLink(selectedAgencyCompanyId, selectedCompanyObj?.name)}
                    className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-9 px-3.5 rounded-xl gap-1.5 shadow-md"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copiar Link do Portal
                  </Button>

                  {selectedCompanyObj?.phone && (
                    <Button
                      onClick={() => selectedCompanyObj && handleSendPortalWhatsApp(selectedCompanyObj)}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs h-9 px-3 rounded-xl gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5" /> Enviar WhatsApp
                    </Button>
                  )}

                  <Button
                    onClick={() => {
                      // Pré-visualização da agência: sempre pela sessão dela, nunca pelo link do cliente
                      const url = `/portal?previewClient=${selectedAgencyCompanyId}&previewSalon=${salonData?.id || ''}`;
                      window.open(url, '_blank');
                    }}
                    variant="outline"
                    className="border-white/10 hover:bg-white/5 text-white text-xs h-9 rounded-xl gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#DFC498]" /> Ver Portal
                  </Button>

                  <Button
                    onClick={() => {
                      setEditingReport(null);
                      setLocalScoreMetrics(null);
                      setReportForm(emptyReportForm({ title: `Desempenho Google Meu Negócio - ${selectedCompanyObj?.name || ''}`, clientId: selectedAgencyCompanyId, clientName: selectedCompanyObj?.name || '', clientEmail: selectedCompanyObj?.email || '' }));
                      setIsReportModalOpen(true);
                    }}
                    className="bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white font-bold text-xs h-9 px-3.5 rounded-xl gap-1.5 shadow-md"
                  >
                    <Plus className="w-3.5 h-3.5" /> Novo Relatório
                  </Button>

                  <Button
                    onClick={() => setSelectedAgencyCompanyId('all')}
                    variant="outline"
                    className="border-white/10 hover:bg-white/5 text-[#8FAEA2] hover:text-white text-xs h-9 rounded-xl"
                  >
                    Trocar Empresa
                  </Button>
                </div>
              </div>

              {/* Lista de relatórios da empresa */}
              {loading ? (
                <div className="p-12 text-center text-[#8FAEA2]">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
                  Carregando relatórios...
                </div>
              ) : filteredReports.length === 0 ? (
                <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
                  <CardContent className="space-y-3">
                    <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                      <FileText className="w-6 h-6" />
                    </div>
                    <h4 className="text-sm font-bold text-white">
                      Nenhum relatório cadastrado para {selectedCompanyObj?.name || 'esta empresa'}
                    </h4>
                    <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                      Clique no botão abaixo para lançar manualmente as métricas do primeiro período (rotas, ligações, cliques no site, cliques no chat WhatsApp).
                    </p>
                    <Button
                      onClick={() => {
                        setEditingReport(null);
                        setLocalScoreMetrics(null);
                        setReportForm(emptyReportForm({ title: `Desempenho Google Meu Negócio - ${selectedCompanyObj?.name || ''}`, clientId: selectedAgencyCompanyId, clientName: selectedCompanyObj?.name || '', clientEmail: selectedCompanyObj?.email || '' }));
                        setIsReportModalOpen(true);
                      }}
                      className="bg-[#DFC498] text-[#04140F] font-bold text-xs h-9 rounded-xl"
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" /> Cadastrar Primeiro Relatório
                    </Button>
                  </CardContent>
                </Card>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredReports.map(rep => (
                <Card key={rep.id} className="bg-[#0A261E] border-[#17473A] hover:border-[#DFC498]/30 transition-all">
                  <CardHeader className="pb-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge className="bg-[#DFC498]/10 text-[#DFC498] border-[#DFC498]/20 font-mono text-[10px]">
                          {rep.period}
                        </Badge>
                        {rep.gmbMetrics && (
                          <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-[10px] flex items-center gap-1 font-bold">
                            <MapPin className="w-3 h-3 text-emerald-400" />
                            {rep.gmbMetrics.totalInteractions ??
                              (Number(rep.gmbMetrics.calls || 0) + Number(rep.gmbMetrics.directionRequests || 0) + Number(rep.gmbMetrics.websiteClicks || 0) + Number(rep.gmbMetrics.chatClicks || 0) + Number(rep.gmbMetrics.bookings || 0))}{' '}
                            interações
                          </Badge>
                        )}
                      </div>
                      <span className="text-[10px] text-[#8FAEA2]">
                        Cliente: <strong className="text-white">{rep.clientName || 'Geral'}</strong>
                      </span>
                    </div>
                    <CardTitle className="text-sm font-bold text-white flex items-center gap-1.5">
                      {rep.title}
                    </CardTitle>
                    <CardDescription className="text-xs text-[#8FAEA2] line-clamp-2">
                      {rep.summary}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0">
                    {rep.gmbMetrics ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-3 gap-2 bg-black/30 p-2.5 rounded-xl border border-white/5 text-center text-xs">
                          <div>
                            <span className="text-[10px] text-[#8FAEA2] flex items-center justify-center gap-1">
                              <MapPin className="w-2.5 h-2.5 text-[#DFC498]" /> Rotas
                            </span>
                            <span className="font-bold text-white">{rep.gmbMetrics.directionRequests || 0}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[#8FAEA2] flex items-center justify-center gap-1">
                              <Phone className="w-2.5 h-2.5 text-emerald-400" /> Ligações
                            </span>
                            <span className="font-bold text-white">{rep.gmbMetrics.calls || 0}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[#8FAEA2] flex items-center justify-center gap-1">
                              <Globe className="w-2.5 h-2.5 text-blue-400" /> Cliques
                            </span>
                            <span className="font-bold text-white">{rep.gmbMetrics.websiteClicks || 0}</span>
                          </div>
                        </div>


                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2 bg-black/30 p-2.5 rounded-xl border border-white/5 text-center text-xs">
                        <div>
                          <span className="text-[10px] text-[#8FAEA2] block">Leads</span>
                          <span className="font-bold text-white">{rep.metrics?.leads || 0}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#8FAEA2] block">Investimento</span>
                          <span className="font-bold text-white">{formatCurrency(rep.metrics?.investment || 0)}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#8FAEA2] block">ROAS</span>
                          <span className="font-bold text-emerald-400">{rep.metrics?.roas || 0}x</span>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      {rep.externalUrl ? (
                        <a
                          href={rep.externalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-[#DFC498] hover:underline flex items-center gap-1"
                        >
                          Dashboard Looker <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-[11px] text-[#8FAEA2]">Sem link externo</span>
                      )}

                      <div className="flex items-center gap-1.5">
                        <Button
                          onClick={() => {

                            setEditingReport(rep);
                            setLocalScoreMetrics((rep as any).localScoreMetrics || null);
                            setReportForm(reportToForm(rep));
                            setIsReportModalOpen(true);
                          }}
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-[#8FAEA2] hover:text-white rounded-lg text-xs"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          onClick={() => handleDeleteReport(rep.id)}
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-red-400 hover:bg-red-500/10 rounded-lg text-xs"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CONTRACTS */}
      {activeTab === 'contracts' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">Contratos de Prestação de Serviços</h3>
              <p className="text-xs text-[#8FAEA2]">Mantenha os contratos vigentes e escopos acessíveis aos seus clientes.</p>
            </div>
            <Button
              onClick={() => {
                openNewContract();
              }}
              size="sm"
              className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs rounded-xl h-9 gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Novo Contrato
            </Button>
          </div>

          {renewalsDue.length > 0 && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
              <p className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                <CalendarClock className="w-4 h-4" /> Renovações nos próximos {RENEWAL_WINDOW_DAYS} dias
              </p>
              <ul className="space-y-1.5">
                {renewalsDue.map(({ contract: c, days }) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-white">
                      <strong>{c.clientName}</strong> · {c.title} · {days < 0 ? `venceu há ${Math.abs(days)} dia(s)` : days === 0 ? 'vence hoje' : `vence em ${days} dia(s)`}
                    </span>
                    {c.clientId && (
                      <button type="button" onClick={() => openGrowthReport(c.clientId as string)} className="font-semibold text-amber-400 underline underline-offset-2">
                        Gerar relatório de renovação
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando contratos...
            </div>
          ) : contracts.length === 0 ? (
            <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
              <CardContent className="space-y-3">
                <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                  <Briefcase className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-white">Nenhum contrato cadastrado</h4>
                <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                  Adicione contratos de retainer mensal ou projetos pontuais para consulta do cliente.
                </p>
                <Button
                  onClick={openNewContract}
                  className="bg-[#DFC498] text-[#04140F] font-bold text-xs h-9 rounded-xl"
                >
                  Registrar Primeiro Contrato
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredContracts.map(cont => (
                <Card key={cont.id} className="bg-[#0A261E] border-[#17473A] hover:border-[#DFC498]/30 transition-all">
                  <CardHeader className="pb-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-[10px]">
                        {cont.status === 'active' ? 'Ativo' : cont.status}
                      </Badge>
                      <span className="text-[10px] text-[#8FAEA2]">
                        Cliente: <strong className="text-white">{cont.clientName}</strong>
                      </span>
                    </div>
                    <CardTitle className="text-sm font-bold text-white">
                      {cont.title}
                    </CardTitle>
                    <CardDescription className="text-xs text-[#8FAEA2] line-clamp-2">
                      {cont.scope}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0">
                    <div className="p-2.5 bg-black/30 rounded-xl border border-white/5 space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[#8FAEA2]">Honorário / Fee:</span>
                        <span className="font-bold text-white">{formatCurrency(cont.monthlyValue)}/mês</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8FAEA2]">Início:</span>
                        <span className="text-white">{formatYmdBr(cont.startDate)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8FAEA2]">Término:</span>
                        <span className="text-white">{parseYmd(cont.endDate) ? formatYmdBr(cont.endDate as string) : 'Sem prazo'}</span>
                      </div>
                    </div>

                    {(() => {
                      const info = contractRenewalInfo(cont);
                      if (!info) return null;
                      return (
                        <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${info.days < 0 ? 'border-red-500/30 bg-red-500/10 text-red-400' : 'border-amber-500/30 bg-amber-500/10 text-amber-400'}`}>
                          <span className="font-semibold">
                            {info.days < 0 ? `Venceu há ${Math.abs(info.days)} dia(s)` : info.days === 0 ? 'Vence hoje' : `Renovação em ${info.days} dia(s)`}
                          </span>
                          {cont.clientId && (
                            <button type="button" onClick={() => openGrowthReport(cont.clientId as string)} className="font-semibold underline underline-offset-2">
                              Relatório de renovação
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    {cont.clientId && !contractRenewalInfo(cont) && (
                      <button
                        type="button"
                        onClick={() => openGrowthReport(cont.clientId as string)}
                        className="w-full text-left text-xs text-[#DFC498] hover:underline flex items-center gap-1"
                      >
                        <TrendingUp className="w-3.5 h-3.5" /> Ver relatório de evolução do cliente
                      </button>
                    )}

                    <div className="flex items-center justify-between pt-1 gap-2">
                      <div className="flex flex-col gap-1 min-w-0">
                        {cont.signedFile ? (
                          <button
                            type="button"
                            onClick={() => currentUser && openContractPdf(cont.id, currentUser.getIdToken(), cont.signedFile?.name).catch((err) => toast.error(err.message))}
                            className="text-xs text-[#DFC498] hover:underline flex items-center gap-1 text-left"
                          >
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">PDF assinado · {formatFileSize(cont.signedFile.size)}</span>
                          </button>
                        ) : (
                          <label className={`text-xs flex items-center gap-1 cursor-pointer ${pdfBusyId === cont.id ? 'text-[#8FAEA2]' : 'text-[#DFC498] hover:underline'}`}>
                            {pdfBusyId === cont.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                            {pdfBusyId === cont.id ? 'Enviando PDF...' : 'Anexar PDF assinado'}
                            <input
                              type="file"
                              accept="application/pdf,.pdf"
                              className="hidden"
                              disabled={pdfBusyId === cont.id}
                              onChange={async e => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file || !currentUser) return;
                                try {
                                  setPdfBusyId(cont.id);
                                  await uploadContractPdf(cont.id, file, await currentUser.getIdToken());
                                  toast.success('PDF do contrato anexado.');
                                  await fetchData();
                                } catch (err: any) {
                                  toast.error(err.message);
                                } finally {
                                  setPdfBusyId(null);
                                }
                              }}
                            />
                          </label>
                        )}
                        {cont.signedDocumentUrl && (
                          <a
                            href={cont.signedDocumentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] text-[#8FAEA2] hover:underline flex items-center gap-1"
                          >
                            Link do documento <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          onClick={() => {
                            setEditingContract(cont);
                            setContractPdf(null);
                            setContractForm({
                              title: cont.title,
                              clientId: cont.clientId || '',
                              durationMonths: cont.durationMonths ?? (parseYmd(cont.endDate) ? 0 : null),
                              newProfile: Boolean(cont.newProfile),
                              clientName: cont.clientName,
                              clientEmail: cont.clientEmail || '',
                              contractType: cont.contractType,
                              monthlyValue: cont.monthlyValue,
                              startDate: cont.startDate,
                              endDate: cont.endDate || 'Indeterminado',
                              status: cont.status,
                              scope: cont.scope,
                              signedDocumentUrl: cont.signedDocumentUrl || '',
                              paymentTerms: cont.paymentTerms || 'Mensal via Pix'
                            });
                            setIsContractModalOpen(true);
                          }}
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-[#8FAEA2] hover:text-white rounded-lg text-xs"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          onClick={() => handleDeleteContract(cont.id)}
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-red-400 hover:bg-red-500/10 rounded-lg text-xs"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: APROVAÇÕES (WORKFLOW) */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">Central de Aprovações & Peças</h3>
              <p className="text-xs text-[#8FAEA2]">Envie peças de Instagram, Google Meu Negócio ou Landing Pages para o cliente aprovar.</p>
            </div>
            <Button
              onClick={() => setIsApprovalModalOpen(true)}
              size="sm"
              className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs rounded-xl h-9 gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Nova Peça para Aprovação
            </Button>
          </div>

          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando aprovações...
            </div>
          ) : approvals.length === 0 ? (
            <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
              <CardContent className="space-y-3">
                <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-white">Nenhuma peça para aprovação cadastrada</h4>
                <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                  Envie a primeira arte ou post para que o cliente revise e aprove no portal dele.
                </p>
                <Button
                  onClick={() => setIsApprovalModalOpen(true)}
                  className="bg-[#DFC498] text-[#04140F] font-bold text-xs h-9 rounded-xl"
                >
                  Cadastrar Primeira Peça
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredApprovals.map(item => (
                <Card key={item.id} className="bg-[#0A261E] border-[#17473A] hover:border-[#DFC498]/30 transition-all">
                  <CardHeader className="pb-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <Badge className="bg-white/5 text-[#DFC498] border-white/10 text-[10px]">
                        {item.type}
                      </Badge>
                      <Badge className={`text-[10px] ${
                        item.status === 'approved' 
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : item.status === 'revisions_requested'
                          ? 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                          : 'bg-yellow-500/10 text-yellow-300 border-yellow-500/20'
                      }`}>
                        {item.status === 'approved' ? 'Aprovado' : item.status === 'revisions_requested' ? 'Alteração Solicitada' : 'Pendente'}
                      </Badge>
                    </div>
                    <CardTitle className="text-sm font-bold text-white">
                      {item.title}
                    </CardTitle>
                    <CardDescription className="text-xs text-[#8FAEA2]">
                      Cliente: <strong className="text-white">{item.clientName || 'Geral'}</strong>
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0">
                    {item.copyText && (
                      <p className="text-xs text-[#8FAEA2] bg-black/20 p-2.5 rounded-xl border border-white/5 line-clamp-2">
                        {item.copyText}
                      </p>
                    )}

                    {item.clientFeedback && (
                      <div className="text-xs p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300">
                        <strong className="block text-[10px] uppercase font-bold">Feedback do Cliente:</strong>
                        "{item.clientFeedback}"
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      {item.mediaUrl ? (
                        <a href={item.mediaUrl} target="_blank" rel="noreferrer" className="text-xs text-[#DFC498] hover:underline flex items-center gap-1">
                          Ver Imagem <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : <span />}

                      <Button
                        onClick={() => handleDeleteApproval(item.id)}
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2 text-red-400 hover:bg-red-500/10 rounded-lg text-xs"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'surveys' && (
        <ClientSurveysManager
          companies={availableCompanies}
          selectedCompanyId={selectedAgencyCompanyId}
          agencyName={salonData?.name || 'nossa agência'}
        />
      )}

      {/* TAB 5: CRONOGRAMA / ENTREGÁVEIS */}
      {activeTab === 'missions' && (
        selectedAgencyCompanyId === 'all' ? (
          <div className="bg-[#0A261E] border border-[#17473A] p-8 rounded-2xl text-center text-sm text-[#8FAEA2]">
            Selecione uma empresa no topo para montar e acompanhar as missões dela.
          </div>
        ) : (
          <ClientMissionsManager
            clientId={selectedAgencyCompanyId}
            clientName={selectedCompanyObj?.name || 'Cliente'}
            reports={reports}
          />
        )
      )}

      {activeTab === 'deliverables' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">Cronograma de Entregas</h3>
              <p className="text-xs text-[#8FAEA2]">Defina os prazos e entregáveis que seus clientes acompanham no calendário.</p>
            </div>
            <Button
              onClick={() => setIsDeliverableModalOpen(true)}
              size="sm"
              className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs rounded-xl h-9 gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Novo Entregável
            </Button>
          </div>

          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando cronograma...
            </div>
          ) : deliverables.length === 0 ? (
            <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
              <CardContent className="space-y-3">
                <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                  <Calendar className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-white">Nenhum entregável agendado</h4>
                <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                  Agende a próxima entrega de post, otimização de Google Meu Negócio ou Landing Page.
                </p>
                <Button
                  onClick={() => setIsDeliverableModalOpen(true)}
                  className="bg-[#DFC498] text-[#04140F] font-bold text-xs h-9 rounded-xl"
                >
                  Agendar Primeira Entrega
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredDeliverables.map(deliv => (
                <div
                  key={deliv.id}
                  className="bg-[#0A261E] border border-[#17473A] p-4 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-[#DFC498] bg-[#DFC498]/10 px-2 py-0.5 rounded-full border border-[#DFC498]/20">
                        {deliv.dueDate}
                      </span>
                      <span className="text-xs text-[#8FAEA2]">Cliente: <strong className="text-white">{deliv.clientName}</strong></span>
                      <Badge className="bg-white/5 text-[#8FAEA2] text-[10px]">
                        {deliv.category}
                      </Badge>
                    </div>
                    <h4 className="text-sm font-bold text-white">{deliv.title}</h4>
                    {deliv.notes && <p className="text-xs text-[#8FAEA2]">{deliv.notes}</p>}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      onClick={() => handleToggleDeliverableStatus(deliv.id, deliv.status)}
                      variant="outline"
                      size="sm"
                      className={`text-xs h-8 rounded-xl ${
                        deliv.status === 'completed'
                          ? 'border-emerald-500/30 text-emerald-400 bg-emerald-500/10'
                          : 'border-white/10 text-white hover:bg-white/5'
                      }`}
                    >
                      {deliv.status === 'completed' ? 'Concluído ✓' : 'Marcar Concluído'}
                    </Button>

                    <Button
                      onClick={() => handleDeleteDeliverable(deliv.id)}
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-red-400 hover:bg-red-500/10 rounded-lg text-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: TICKETS DE SUPORTE */}
      {activeTab === 'tickets' && (
        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-bold text-white">Chamados & Suporte do Cliente</h3>
            <p className="text-xs text-[#8FAEA2]">Dúvidas e solicitações abertas diretamente pelos clientes no portal.</p>
          </div>

          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando chamados...
            </div>
          ) : tickets.length === 0 ? (
            <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
              <CardContent className="space-y-3">
                <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                  <MessageCircle className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-white">Nenhum chamado aberto no momento</h4>
                <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                  Quando seus clientes enviarem dúvidas ou solicitações pelo portal, elas aparecerão aqui.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredTickets.map(ticket => (
                <Card
                  key={ticket.id}
                  className="bg-[#0A261E] border-[#17473A] hover:border-[#DFC498]/30 transition-all flex flex-col justify-between"
                >
                  <CardHeader className="pb-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <Badge className="bg-white/5 text-[#DFC498] text-[10px]">
                        {ticket.category}
                      </Badge>
                      <Badge className={`text-[10px] ${
                        ticket.status === 'resolved' 
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : ticket.status === 'in_progress'
                          ? 'bg-blue-500/10 text-blue-300 border-blue-500/20'
                          : 'bg-yellow-500/10 text-yellow-300 border-yellow-500/20'
                      }`}>
                        {ticket.status === 'resolved' ? 'Resolvido' : ticket.status === 'in_progress' ? 'Em Atendimento' : 'Aberto'}
                      </Badge>
                    </div>
                    <CardTitle className="text-sm font-bold text-white">
                      {ticket.subject}
                    </CardTitle>
                    <CardDescription className="text-xs text-[#8FAEA2]">
                      Cliente: <strong className="text-white">{ticket.clientName}</strong> {ticket.clientEmail ? `• ${ticket.clientEmail}` : ''}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0">
                    <div className="text-xs text-[#8FAEA2] bg-black/20 p-2.5 rounded-xl border border-white/5">
                      {ticket.messages && ticket.messages.length > 0 ? (
                        <p className="line-clamp-2">
                          <strong>{ticket.messages[ticket.messages.length - 1].senderName}:</strong> "{ticket.messages[ticket.messages.length - 1].text}"
                        </p>
                      ) : (
                        <p>Nenhuma mensagem ainda.</p>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-[#8FAEA2]">
                        {ticket.messages?.length || 0} mensagem(ns)
                      </span>

                      <Button
                        onClick={() => setActiveTicket(ticket)}
                        size="sm"
                        className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-8 rounded-xl gap-1.5"
                      >
                        <MessageSquare className="w-3.5 h-3.5" /> Abrir Conversa & Responder
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 7: PEDIDOS DE SERVIÇOS EXTRAS (UP-SELL) */}
      {activeTab === 'serviceRequests' && (
        <div className="space-y-4">
          <PortalServicesManager currentUser={currentUser} />
          <div>
            <h3 className="text-sm font-bold text-white">Pedidos dos clientes</h3>
            <p className="text-xs text-[#8FAEA2]">Serviços que os clientes pediram pela Área do Cliente.</p>
          </div>

          {loading ? (
            <div className="p-12 text-center text-[#8FAEA2]">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
              Carregando pedidos...
            </div>
          ) : serviceRequests.length === 0 ? (
            <Card className="bg-[#0A261E]/60 border-[#17473A] text-center py-12">
              <CardContent className="space-y-3">
                <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto text-[#8FAEA2]">
                  <Zap className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-white">Nenhum pedido de serviço extra registrado</h4>
                <p className="text-xs text-[#8FAEA2] max-w-sm mx-auto">
                  Quando um cliente solicitar um serviço adicional pelo portal, o pedido aparecerá aqui com todos os dados de contato.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredServiceRequests.map(req => (
                <div
                  key={req.id}
                  className="bg-[#0A261E] border border-[#17473A] p-4 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge className="bg-[#DFC498]/10 text-[#DFC498] border-[#DFC498]/20 text-[10px]">
                        {req.category}
                      </Badge>
                      <span className="text-xs text-[#8FAEA2]">Cliente: <strong className="text-white">{req.clientName}</strong></span>
                      <span className="text-[11px] text-[#8FAEA2]">• {new Date(req.createdAt).toLocaleDateString('pt-BR')}</span>
                    </div>

                    <h4 className="text-sm font-bold text-white">{req.serviceName}</h4>
                    {req.notes && (
                      <p className="text-xs text-[#8FAEA2] bg-black/20 p-2 rounded-lg border border-white/5 max-w-xl">
                        Nota: "{req.notes}"
                      </p>
                    )}
                    <div className="text-[11px] text-[#8FAEA2] flex items-center gap-3 pt-1">
                      {req.clientEmail && <span>E-mail: <strong className="text-white">{req.clientEmail}</strong></span>}
                      {req.clientPhone && <span>WhatsApp: <strong className="text-white">{req.clientPhone}</strong></span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={req.status}
                      onChange={e => handleUpdateServiceRequestStatus(req.id, e.target.value)}
                      className="bg-black/40 border border-white/10 rounded-xl text-white px-3 h-8 text-xs font-medium"
                    >
                      <option value="requested">Solicitado</option>
                      <option value="in_review">Em Análise</option>
                      <option value="quoted">Orçamento Enviado</option>
                      <option value="accepted">Aceito / Contratado</option>
                      <option value="declined">Recusado</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL: CADASTRO DE EMPRESA NO FIRESTORE */}
      <Dialog open={isInviteModalOpen} onOpenChange={setIsInviteModalOpen}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#DFC498]" />
              Novo cliente
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              Cadastre o cliente com o e-mail que ele vai usar para entrar na Área do Cliente (pelo Google ou criando a senha).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateInvite} className="space-y-3.5 pt-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-white font-bold">
                  Nome da Empresa / Salão <span className="text-[#DFC498]">*</span>
                </Label>
                <span className="text-[10px] text-[#DFC498] font-mono">Obrigatório</span>
              </div>
              <Input
                required
                value={inviteForm.companyName}
                onChange={e => setInviteForm(prev => ({ ...prev, companyName: e.target.value }))}
                placeholder="Ex: Essenza Studio di Bellezza"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-white font-bold">
                  Email de Contato <span className="text-[#DFC498]">*</span>
                </Label>
                <span className="text-[10px] text-[#DFC498] font-mono">Obrigatório</span>
              </div>
              <Input
                type="email"
                required
                value={inviteForm.clientEmail}
                onChange={e => setInviteForm(prev => ({ ...prev, clientEmail: e.target.value }))}
                placeholder="contato@essenzastudio.com"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-white font-bold">
                  Número de WhatsApp <span className="text-[#DFC498]">*</span>
                </Label>
                <span className="text-[10px] text-[#DFC498] font-mono">Obrigatório</span>
              </div>
              <Input
                required
                value={inviteForm.clientPhone}
                onChange={e => setInviteForm(prev => ({ ...prev, clientPhone: e.target.value }))}
                placeholder="(11) 98765-4321"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Nome do Responsável / Proprietário (Opcional)</Label>
              <Input
                value={inviteForm.clientName}
                onChange={e => setInviteForm(prev => ({ ...prev, clientName: e.target.value }))}
                placeholder="Ex: Mariana Silva"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Observações / Segmento do Cliente</Label>
              <Input
                value={inviteForm.notes}
                onChange={e => setInviteForm(prev => ({ ...prev, notes: e.target.value }))}
                placeholder="Ex: Gestão de Google Meu Negócio e Tráfego Local"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <Button
              type="submit"
              disabled={actionLoading}
              className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold h-11 rounded-xl mt-3 text-xs gap-2 shadow-lg cursor-pointer"
            >
              {actionLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Cadastrando...
                </>
              ) : (
                <>
                  <Building2 className="w-4 h-4" />
                  Cadastrar cliente
                </>
              )}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL: CRIAR / EDITAR RELATÓRIO */}
      <Dialog open={isReportModalOpen} onOpenChange={setIsReportModalOpen}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <FileText className="w-5 h-5 text-[#DFC498]" />
              {editingReport ? 'Editar Relatório de Marketing' : 'Publicar Novo Relatório de Marketing'}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              Insira as métricas consolidadas do Google Meu Negócio, tráfego e campanhas para exibição no portal do cliente.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveReport} className="space-y-4 pt-2">
            {/* Tipo de Relatório */}
            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Tipo de Relatório</Label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setReportForm(prev => ({ ...prev, reportType: 'google_meu_negocio' }))}
                  className={`p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    reportForm.reportType === 'google_meu_negocio'
                      ? 'border-[#DFC498] bg-[#DFC498]/15 text-[#DFC498]'
                      : 'border-white/10 bg-black/20 text-[#8FAEA2] hover:text-white'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" /> Google Meu Negócio
                </button>
                <button
                  type="button"
                  onClick={() => setReportForm(prev => ({ ...prev, reportType: 'meta_ads' }))}
                  className={`p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    reportForm.reportType === 'meta_ads'
                      ? 'border-[#DFC498] bg-[#DFC498]/15 text-[#DFC498]'
                      : 'border-white/10 bg-black/20 text-[#8FAEA2] hover:text-white'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" /> Tráfego & Meta Ads
                </button>
                <button
                  type="button"
                  onClick={() => setReportForm(prev => ({ ...prev, reportType: 'general' }))}
                  className={`p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    reportForm.reportType === 'general'
                      ? 'border-[#DFC498] bg-[#DFC498]/15 text-[#DFC498]'
                      : 'border-white/10 bg-black/20 text-[#8FAEA2] hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" /> Consolidado Geral
                </button>
                <button
                  type="button"
                  onClick={() => setReportForm(prev => ({ ...prev, reportType: 'local_score' }))}
                  className={`p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    reportForm.reportType === 'local_score'
                      ? 'border-[#DFC498] bg-[#DFC498]/15 text-[#DFC498]'
                      : 'border-white/10 bg-black/20 text-[#8FAEA2] hover:text-white'
                  }`}
                >
                  <Gauge className="w-3.5 h-3.5" /> LocalScore
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Momento do relatório</Label>
              <select
                value={reportForm.projectStage}
                onChange={e => setReportForm(prev => ({ ...prev, projectStage: e.target.value as typeof prev.projectStage }))}
                className="w-full bg-black/30 border border-white/10 text-white rounded-xl h-10 px-3 text-sm focus:border-[#DFC498]"
              >
                <option value="">Mensal (gestão recorrente)</option>
                <option value="before">Otimização única · ANTES (diagnóstico inicial)</option>
                <option value="after">Otimização única · DEPOIS (entrega)</option>
                <option value="followup">Otimização única · Acompanhamento (meses depois)</option>
              </select>
              {reportForm.projectStage && (
                <p className="text-[11px] text-[#8FAEA2]">
                  O portal do cliente mostra o "Antes e depois" comparando o relatório ANTES com o DEPOIS (ou com o acompanhamento mais recente). Pode ser de desempenho ou LocalScore.
                </p>
              )}
              <label className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-black/20 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reportForm.transitionMonth}
                  onChange={e => setReportForm(prev => ({ ...prev, transitionMonth: e.target.checked }))}
                  className="mt-0.5 w-4 h-4 accent-[#DFC498]"
                />
                <span>
                  <span className="block text-xs font-semibold text-white">Mês de reorganização do perfil (queda esperada)</span>
                  <span className="block text-[11px] text-[#8FAEA2]">
                    Marque quando houve mudança grande (categoria, nome, endereço, nova verificação). O mês aparece marcado no gráfico e fica fora das comparações.
                  </span>
                </span>
              </label>
              {reportForm.transitionMonth && (
                <Input
                  value={reportForm.transitionNote}
                  onChange={e => setReportForm(prev => ({ ...prev, transitionNote: e.target.value.slice(0, 200) }))}
                  placeholder="O que mudou? Ex: troca da categoria principal e novo endereço"
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Título do Relatório *</Label>
              <Input
                required
                value={reportForm.title}
                onChange={e => setReportForm(prev => ({ ...prev, title: e.target.value }))}
                placeholder="Ex: Performance Google Meu Negócio & Tráfego Local"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            {/* 1. SELEÇÃO MANDATÓRIA DO CLIENTE DESTINATÁRIO */}
            <div className="space-y-2 bg-black/40 p-3.5 rounded-xl border border-white/10">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-[#DFC498] font-bold flex items-center gap-1.5 uppercase tracking-wider">
                  <Building2 className="w-3.5 h-3.5 text-[#DFC498]" /> 1. Cliente da Agência Destinatário (Obrigatório) *
                </Label>
                <span className="text-[10px] text-emerald-400 font-semibold bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                  Acesso Isolado & Protegido
                </span>
              </div>
              <p className="text-[11px] text-[#8FAEA2]">
                Primeiramente selecione para qual cliente este relatório está sendo preenchido. Outros usuários não terão acesso a estes dados.
              </p>
              <select
                required
                value={reportForm.clientId}
                onChange={e => {
                  const selId = e.target.value;
                  const cFound = clients.find(c => c.id === selId);
                  setReportForm(prev => ({
                    ...prev,
                    clientId: selId,
                    clientName: cFound?.name || cFound?.contactName || '',
                    clientEmail: cFound?.email || ''
                  }));
                }}
                className="w-full bg-[#061A14] border border-[#17473A] text-white rounded-xl h-10 px-3 text-xs focus:border-[#DFC498]"
              >
                <option value="">-- Selecione o cliente obrigatório --</option>
                {clients.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.email ? `(${c.email})` : ''}
                  </option>
                ))}
              </select>

              {reportForm.clientId ? (
                <div className="text-[11px] text-emerald-300 flex items-center justify-between bg-emerald-500/10 p-2 rounded-lg border border-emerald-500/20">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    Destinatário: <strong>{reportForm.clientName}</strong> {reportForm.clientEmail && `(${reportForm.clientEmail})`}
                  </span>
                  <Badge className="bg-emerald-500/20 text-emerald-300 text-[10px]">Privado para este cliente</Badge>
                </div>
              ) : (
                <div className="text-[11px] text-amber-300 flex items-center gap-1.5 bg-amber-500/10 p-2 rounded-lg border border-amber-500/20">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Selecione o cliente destinatário para prosseguir com o preenchimento.</span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2] flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#DFC498]" /> Mês / Período do Relatório (Calendário) *
              </Label>
              <Input
                type="month"
                required
                value={reportForm.periodInput}
                onChange={e => {
                  const val = e.target.value;
                  const parts = val.split('-');
                  let formatted = val;
                  if (parts.length === 2) {
                    const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
                    const mName = months[Number(parts[1]) - 1] || 'Outubro';
                    formatted = `${mName} / ${parts[0]}`;
                  }
                  setReportForm(prev => ({ ...prev, periodInput: val, period: formatted }));
                }}
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
              <span className="text-[10px] text-[#DFC498] block">Período formatado: <strong>{reportForm.period}</strong></span>
            </div>

            {reportForm.reportType === 'local_score' && (
              <LocalScoreReportForm
                clientId={reportForm.clientId}
                metrics={localScoreMetrics}
                onChange={setLocalScoreMetrics}
                getIdToken={() => currentUser!.getIdToken()}
                onParsed={(m) => {
                  const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
                  const ym = m.reportDate ? m.reportDate.slice(0, 7) : '';
                  const [yy, mm] = ym.split('-');
                  const dateBr = m.reportDate ? m.reportDate.split('-').reverse().join('/') : '';
                  setReportForm(prev => ({
                    ...prev,
                    title: prev.title || `Nota LocalScore${m.profileName ? ` — ${m.profileName}` : ''}`,
                    periodInput: ym || prev.periodInput,
                    period: yy && mm ? `${months[Number(mm) - 1]} / ${yy}` : prev.period,
                    summary: prev.summary || `Nota LocalScore ${m.score}/100 (${m.scoreLabel})${dateBr ? ` em ${dateBr}` : ''}. Veja abaixo os pilares do perfil e os próximos passos.`,
                  }));
                }}
              />
            )}

            {reportForm.reportType !== 'local_score' && (
              <>
            {reportForm.reportType === 'google_meu_negocio' && (
              <GmbPerformanceFields
                form={reportForm}
                setForm={setReportForm}
                previous={findPreviousReport(reports, reportForm.clientId, reportForm.periodInput, editingReport?.id)}
              />
            )}
              </>
            )}

            {reportForm.reportType !== 'google_meu_negocio' && (
            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Resumo Executivo / Destaques do Mês</Label>
              <textarea
                rows={3}
                value={reportForm.summary}
                onChange={e => setReportForm(prev => ({ ...prev, summary: e.target.value }))}
                placeholder="Resumo do período em linguagem simples para o cliente."
                className="w-full bg-black/30 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
              />
            </div>
            )}



            <Button
              type="submit"
              disabled={actionLoading}
              className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold h-10 rounded-xl mt-2"
            >
              {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : editingReport ? 'Salvar Alterações' : 'Publicar Relatório'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL: CRIAR / EDITAR CONTRATO */}
      <Dialog open={isContractModalOpen} onOpenChange={setIsContractModalOpen}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Briefcase className="w-5 h-5 text-[#DFC498]" />
              {editingContract ? 'Editar Contrato' : 'Registrar Novo Contrato'}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              Cadastre o escopo, vigência e valores acordados com o cliente.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveContract} className="space-y-3.5 pt-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Tipo de trabalho</Label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: 'retainer_monthly', label: 'Gestão mensal', hint: 'recorrente: evolução mês a mês' },
                  { value: 'project', label: 'Otimização única', hint: 'projeto de 30 dias: antes e depois' },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setContractForm(prev => {
                        if (opt.value === prev.contractType) return prev;
                        const months = opt.value === 'project' ? 1 : 12;
                        return {
                          ...prev,
                          contractType: opt.value,
                          durationMonths: months,
                          endDate: addMonthsYmd(prev.startDate, months) || prev.endDate,
                          title:
                            !prev.title || /^(Gestão Google Meu Negócio|Otimização do Perfil no Google) - /.test(prev.title)
                              ? `${opt.value === 'project' ? 'Otimização do Perfil no Google' : 'Gestão Google Meu Negócio'} - ${prev.clientName || ''}`.trim()
                              : prev.title,
                        };
                      })
                    }
                    className={`rounded-xl border p-2.5 text-left transition-all ${
                      contractForm.contractType === opt.value ? 'border-[#DFC498] bg-[#DFC498]/15' : 'border-white/10 bg-black/20 hover:border-white/20'
                    }`}
                  >
                    <span className={`block text-xs font-semibold ${contractForm.contractType === opt.value ? 'text-[#DFC498]' : 'text-white'}`}>{opt.label}</span>
                    <span className="block text-[11px] text-[#8FAEA2]">{opt.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-black/20 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={contractForm.newProfile}
                onChange={e => setContractForm(prev => ({ ...prev, newProfile: e.target.checked }))}
                className="mt-0.5 w-4 h-4 accent-[#DFC498]"
              />
              <span>
                <span className="block text-xs font-semibold text-white">Perfil criado do zero pela agência</span>
                <span className="block text-[11px] text-[#8FAEA2]">O Perfil da Empresa no Google não existia. No portal, o "antes" vira zero e os resultados aparecem como conquistas desde a criação.</span>
              </span>
            </label>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Título do Contrato *</Label>
              <Input
                required
                value={contractForm.title}
                onChange={e => setContractForm(prev => ({ ...prev, title: e.target.value }))}
                placeholder="Ex: Contrato de Prestação de Serviços de Marketing & Tráfego"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Nome do Cliente / Empresa *</Label>
                <Input
                  required
                  value={contractForm.clientName}
                  onChange={e => setContractForm(prev => ({ ...prev, clientName: e.target.value }))}
                  placeholder="Ex: Acme Odontologia"
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">{contractForm.contractType === 'project' ? 'Valor do projeto (R$)' : 'Honorário Mensal / Fee (R$)'}</Label>
                <Input
                  type="number"
                  value={contractForm.monthlyValue}
                  onChange={e => setContractForm(prev => ({ ...prev, monthlyValue: Number(e.target.value) }))}
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Data de Início</Label>
                <Input
                  type="date"
                  value={contractForm.startDate}
                  onChange={e => setContractForm(prev => ({
                    ...prev,
                    startDate: e.target.value,
                    endDate: prev.durationMonths ? (addMonthsYmd(e.target.value, prev.durationMonths) || prev.endDate) : prev.endDate,
                  }))}
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Tempo de contrato</Label>
                <select
                  value={contractForm.durationMonths === null ? 'open' : String(contractForm.durationMonths)}
                  onChange={e => {
                    const v = e.target.value;
                    setContractForm(prev => {
                      if (v === 'open') return { ...prev, durationMonths: null, endDate: 'Indeterminado (Recorrente)' };
                      if (v === '0') return { ...prev, durationMonths: 0, endDate: parseYmd(prev.endDate) ? prev.endDate : '' };
                      const months = Number(v);
                      return { ...prev, durationMonths: months, endDate: addMonthsYmd(prev.startDate, months) || '' };
                    });
                  }}
                  className="w-full bg-black/30 border border-white/10 text-white rounded-xl h-10 px-3 text-sm focus:border-[#DFC498]"
                >
                  <option value="1">1 mês (30 dias)</option>
                  <option value="3">3 meses</option>
                  <option value="6">6 meses</option>
                  <option value="12">12 meses</option>
                  <option value="18">18 meses</option>
                  <option value="24">24 meses</option>
                  <option value="0">Escolher data de término</option>
                  <option value="open">Sem prazo (recorrente)</option>
                </select>
              </div>
            </div>

            {contractForm.durationMonths !== null && (
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Data de término</Label>
                <Input
                  type="date"
                  value={parseYmd(contractForm.endDate) ? contractForm.endDate : ''}
                  disabled={!!contractForm.durationMonths}
                  onChange={e => setContractForm(prev => ({ ...prev, endDate: e.target.value }))}
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
                <p className="text-[11px] text-[#8FAEA2]">
                  Com a data de término, o portal mostra ao cliente em que mês da parceria ele está e você recebe o aviso de renovação 60 dias antes.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Escopo dos Serviços / Entregáveis</Label>
              <textarea
                rows={3}
                value={contractForm.scope}
                onChange={e => setContractForm(prev => ({ ...prev, scope: e.target.value }))}
                placeholder="Ex: Gestão de campanhas Meta Ads e Google Ads, criação de 8 criativos mensais e reunião quinzenal de alinhamento."
                className="w-full bg-black/30 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">PDF do contrato assinado</Label>
              <label className="flex items-center gap-3 rounded-xl border border-dashed border-white/15 bg-black/20 px-3 py-3 cursor-pointer hover:border-[#DFC498]/60">
                <FileText className="w-4 h-4 text-[#DFC498] shrink-0" />
                <span className="text-xs text-white truncate flex-1">
                  {contractPdf
                    ? `${contractPdf.name} · ${formatFileSize(contractPdf.size)}`
                    : editingContract?.signedFile
                      ? `Anexado: ${editingContract.signedFile.name} (escolha outro para trocar)`
                      : 'Escolher PDF (até 3 MB)'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={e => {
                    const file = e.target.files?.[0] || null;
                    e.target.value = '';
                    if (!file) return;
                    const problem = validateContractPdf(file);
                    if (problem) { toast.error(problem); return; }
                    setContractPdf(file);
                  }}
                />
              </label>
              <p className="text-[11px] text-[#8FAEA2]">Fica guardado no sistema: você e o cliente baixam quando quiserem, sem depender de link.</p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Link do documento (opcional: Clicksign, Autentique, Drive)</Label>
              <Input
                value={contractForm.signedDocumentUrl}
                onChange={e => setContractForm(prev => ({ ...prev, signedDocumentUrl: e.target.value }))}
                placeholder="https://drive.google.com/file/..."
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <Button
              type="submit"
              disabled={actionLoading}
              className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold h-10 rounded-xl mt-2"
            >
              {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : editingContract ? 'Salvar Alterações' : 'Registrar Contrato'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL: CRIAR PEÇA PARA APROVAÇÃO */}
      <Dialog open={isApprovalModalOpen} onOpenChange={setIsApprovalModalOpen}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-[#DFC498]" />
              Cadastrar Peça para Aprovação do Cliente
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              O cliente receberá uma notificação na Área do Cliente para aprovar ou solicitar ajustes.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveApproval} className="space-y-3.5 pt-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Título da Peça / Post *</Label>
              <Input
                required
                value={approvalForm.title}
                onChange={e => setApprovalForm(prev => ({ ...prev, title: e.target.value }))}
                placeholder="Ex: Carrossel Instagram: 5 Mitos sobre Clareamento"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Nome do Cliente / Empresa</Label>
                <Input
                  value={approvalForm.clientName}
                  onChange={e => setApprovalForm(prev => ({ ...prev, clientName: e.target.value }))}
                  placeholder="Ex: Acme Odontologia"
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Canal / Tipo de Conteúdo</Label>
                <select
                  value={approvalForm.type}
                  onChange={e => setApprovalForm(prev => ({ ...prev, type: e.target.value }))}
                  className="w-full bg-black/40 border border-white/10 rounded-xl text-white px-3 h-10 text-xs"
                >
                  <option value="instagram_post">Instagram (Post / Reels / Carrossel)</option>
                  <option value="gmn_post">Google Meu Negócio (Novidade / Oferta)</option>
                  <option value="landing_page">Site & Landing Page</option>
                  <option value="other">Outro Conteúdo</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Texto / Legenda / Copy</Label>
              <textarea
                rows={4}
                value={approvalForm.copyText}
                onChange={e => setApprovalForm(prev => ({ ...prev, copyText: e.target.value }))}
                placeholder="Insira a legenda ou texto que acompanhará a publicação..."
                className="w-full bg-black/30 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">URL da Imagem / Vídeo</Label>
                <Input
                  value={approvalForm.mediaUrl}
                  onChange={e => setApprovalForm(prev => ({ ...prev, mediaUrl: e.target.value }))}
                  placeholder="https://... (link da imagem/arte)"
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">URL de Prévia Externa (Opcional)</Label>
                <Input
                  value={approvalForm.previewUrl}
                  onChange={e => setApprovalForm(prev => ({ ...prev, previewUrl: e.target.value }))}
                  placeholder="https://... (Figma, Canva ou link da página)"
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={actionLoading}
              className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold h-10 rounded-xl mt-2"
            >
              {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Cadastrar para Aprovação'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL: NOVO ENTREGÁVEL */}
      <Dialog open={isDeliverableModalOpen} onOpenChange={setIsDeliverableModalOpen}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Calendar className="w-5 h-5 text-[#DFC498]" />
              Agendar Novo Entregável
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              Adicione marcos e tarefas para visualização do cliente no cronograma.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveDeliverable} className="space-y-3.5 pt-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Título do Entregável *</Label>
              <Input
                required
                value={deliverableForm.title}
                onChange={e => setDeliverableForm(prev => ({ ...prev, title: e.target.value }))}
                placeholder="Ex: Otimização de fotos no Google Meu Negócio"
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Cliente / Empresa</Label>
                <Input
                  value={deliverableForm.clientName}
                  onChange={e => setDeliverableForm(prev => ({ ...prev, clientName: e.target.value }))}
                  placeholder="Ex: Acme Odontologia"
                  className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Canal / Especialidade</Label>
                <select
                  value={deliverableForm.category}
                  onChange={e => setDeliverableForm(prev => ({ ...prev, category: e.target.value }))}
                  className="w-full bg-black/40 border border-white/10 rounded-xl text-white px-3 h-10 text-xs"
                >
                  <option value="google_meu_negocio">Google Meu Negócio</option>
                  <option value="site_landing_page">Site & Landing Page</option>
                  <option value="instagram">Instagram</option>
                  <option value="geral">Geral / Operacional</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Data Prevista de Entrega *</Label>
              <Input
                type="date"
                required
                value={deliverableForm.dueDate}
                onChange={e => setDeliverableForm(prev => ({ ...prev, dueDate: e.target.value }))}
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Observações / Detalhes</Label>
              <textarea
                rows={3}
                value={deliverableForm.notes}
                onChange={e => setDeliverableForm(prev => ({ ...prev, notes: e.target.value }))}
                placeholder="Ex: Inclui upload de 15 fotos e postagem semanal de oferta."
                className="w-full bg-black/30 border border-white/10 text-white rounded-xl p-3 text-xs focus:border-[#DFC498] resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-[#8FAEA2]">Link de Acesso à Entrega (Opcional)</Label>
              <Input
                value={deliverableForm.deliverableUrl}
                onChange={e => setDeliverableForm(prev => ({ ...prev, deliverableUrl: e.target.value }))}
                placeholder="https://..."
                className="bg-black/30 border-white/10 text-white rounded-xl h-10 text-sm focus:border-[#DFC498]"
              />
            </div>

            <Button
              type="submit"
              disabled={actionLoading}
              className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold h-10 rounded-xl mt-2"
            >
              {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Salvar no Cronograma'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL: CONVERSA / RESPOSTA DE CHAMADO */}
      <Dialog open={!!activeTicket} onOpenChange={open => !open && setActiveTicket(null)}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-lg">
          <DialogHeader>
            <div className="flex items-center justify-between gap-2">
              <Badge className="bg-white/5 text-[#DFC498] text-[10px]">
                {activeTicket?.category}
              </Badge>
              {activeTicket && (
                <div className="flex items-center gap-2">
                  <select
                    value={activeTicket.status}
                    onChange={e => handleUpdateTicketStatus(activeTicket.id, e.target.value)}
                    className="bg-black/40 border border-white/10 rounded-lg text-white px-2 py-0.5 text-xs"
                  >
                    <option value="open">Aberto</option>
                    <option value="in_progress">Em Atendimento</option>
                    <option value="resolved">Resolvido</option>
                    <option value="closed">Fechado</option>
                  </select>
                </div>
              )}
            </div>
            <DialogTitle className="text-base font-bold text-white pt-1">
              {activeTicket?.subject}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">
              Cliente: {activeTicket?.clientName} ({activeTicket?.clientEmail || 'Sem e-mail'})
            </DialogDescription>
          </DialogHeader>

          {activeTicket && (
            <div className="space-y-4 pt-2">
              {/* Message List */}
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {(activeTicket.messages || []).map((msg, i) => {
                  const isAgency = msg.senderRole === 'agency';
                  return (
                    <div key={i} className={`flex flex-col ${isAgency ? 'items-end' : 'items-start'}`}>
                      <span className="text-[10px] text-[#8FAEA2] mb-0.5 px-1">
                        {msg.senderName} • {new Date(msg.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <div className={`p-3 rounded-2xl text-xs max-w-[85%] ${
                        isAgency 
                          ? 'bg-[#124234] text-white rounded-tr-none border border-emerald-500/20' 
                          : 'bg-black/40 text-[#E1EDE8] rounded-tl-none border border-white/10'
                      }`}>
                        {msg.text}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Reply Box */}
              <div className="border-t border-[#17473A] pt-3 space-y-2">
                <textarea
                  rows={3}
                  value={ticketReply}
                  onChange={e => setTicketReply(e.target.value)}
                  placeholder="Digite sua resposta da agência para o cliente..."
                  className="w-full bg-black/40 border border-white/10 text-white rounded-xl p-2.5 text-xs focus:border-[#DFC498] resize-none"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    onClick={handleAgencyTicketReply}
                    disabled={sendingTicketReply || !ticketReply.trim()}
                    className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-8 rounded-xl gap-1.5"
                  >
                    {sendingTicketReply ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    Enviar Resposta
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {/* MODAL: SUCESSO DE EMPRESA CADASTRADA NO FIRESTORE & LINK PRONTO */}
      <Dialog open={!!createdInviteModal} onOpenChange={open => !open && setCreatedInviteModal(null)}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-md">
          <DialogHeader>
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 mx-auto mb-2">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <DialogTitle className="text-center text-lg font-bold text-white">
              Cliente cadastrado!
            </DialogTitle>
            <DialogDescription className="text-center text-xs text-[#8FAEA2]">
              A empresa <strong className="text-white">{createdInviteModal?.companyName || createdInviteModal?.clientName}</strong> foi cadastrada. O cliente entra pela tela da Área do Cliente GF com o e-mail cadastrado: pelo Google, ou criando a senha em "Primeiro acesso".
            </DialogDescription>
          </DialogHeader>

          {createdInviteModal && (
            <div className="space-y-4 pt-3">
              <div className="bg-black/40 p-3 rounded-xl border border-white/5 space-y-1">
                <span className="text-[10px] text-[#8FAEA2] uppercase tracking-wider block font-medium">Link da Área do Cliente GF (o mesmo para todos os clientes)</span>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-[#DFC498] truncate select-all">{createdInviteModal.link}</span>
                  <Button
                    size="sm"
                    onClick={async () => {
                      const copied = await copyTextToClipboard(createdInviteModal.link);
                      if (copied) toast.success('Link do portal copiado com sucesso!');
                      else toast.error('Não foi possível copiar o link.');
                    }}
                    variant="ghost"
                    className="h-7 px-2 text-[#DFC498] hover:bg-white/5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <Button
                  onClick={() => {
                    const agencyName = salonData?.name || 'nossa agência';
                    const message = encodeURIComponent(
                      buildPortalWhatsAppMessage(createdInviteModal.clientName || createdInviteModal.companyName, agencyName, createdInviteModal.link, true, createdInviteModal.clientEmail)
                    );
                    const cleanPhone = (createdInviteModal.clientPhone || '').replace(/\D/g, '');
                    const url = cleanPhone ? `https://wa.me/55${cleanPhone}?text=${message}` : `https://wa.me/?text=${message}`;
                    window.open(url, '_blank');
                  }}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold h-10 rounded-xl gap-2 text-xs cursor-pointer shadow-md"
                >
                  <Phone className="w-4 h-4" /> Enviar Link via WhatsApp
                </Button>

                <Button
                  onClick={() => {
                    const cId = selectedAgencyCompanyId;
                    setCreatedInviteModal(null);
                    setEditingReport(null);
                    setLocalScoreMetrics(null);
                    setReportForm(emptyReportForm({ title: `Desempenho Google Meu Negócio - ${createdInviteModal.companyName}`, clientId: cId !== 'all' ? cId : '', clientName: createdInviteModal.companyName, clientEmail: '' }));
                    setActiveTab('reports');
                    setIsReportModalOpen(true);
                  }}
                  className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold h-10 rounded-xl gap-2 text-xs cursor-pointer shadow-md"
                >
                  <Plus className="w-4 h-4" /> Cadastrar Primeiro Relatório Desta Empresa
                </Button>
                
                <Button
                  onClick={() => setCreatedInviteModal(null)}
                  variant="outline"
                  className="w-full border-white/10 hover:bg-white/5 text-[#8FAEA2] hover:text-white h-10 rounded-xl text-xs"
                >
                  Concluir
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}
