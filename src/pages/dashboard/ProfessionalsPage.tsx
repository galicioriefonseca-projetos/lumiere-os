import React, { useState, useEffect, useMemo } from 'react';
import { useAreaRole } from '@/hooks/useMemberPermission';
import { useAuth } from '../../contexts/AuthContext';
import { useAlerts } from '../../hooks/useAlerts';
import { db, auth } from '@/lib/firebase';
import { reclaimLumiBonus } from '@/services/lumiCreditsService';
import {
  collection,
  query,
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
  where,
  Timestamp,
  deleteDoc,
} from 'firebase/firestore';
import { Professional, User } from '../../types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchBar } from '@/components/ui/search-bar';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  Loader2,
  Plus,
  Edit2,
  Power,
  PowerOff,
  UserMinus,
  Link2,
  Copy,
  Trash2,
  Check,
  Share2,
  MessageSquare,
  ChevronDown,
  ChevronUp,
  Mail,
  Phone,
  Calendar,
  Sparkles,
  Quote,
  Instagram,
  Linkedin,
  Globe,
  MessageCircle,
  ExternalLink,
  Award,
  Target,
  TrendingUp,
  Users,
  LayoutGrid,
  Table2,
  Eye,
  CheckCircle2,
  AlertCircle,
  Hash,
  Percent,
  Briefcase,
  Send,
  Lock,
  LockOpen,
} from 'lucide-react';
import { PROFESSIONAL_SPECIALTIES } from '../../data/professionalSpecialties';
import { useLumiLexicon } from '../../hooks/useLumiLexicon';
import { copyTextToClipboard, formatBRL } from '@/lib/utils';
import AvatarUpload from '@/components/ui/AvatarUpload';
import { TeamAccessPanel } from '@/components/team/TeamAccessPanel';
import { ResolvedPresence, resolvePresenceState } from '@/lib/devicePresence';
import { DeviceCategoryIcon, PresenceSummaryInline } from '@/components/DevicePresenceIndicator';

const roleTranslations: Record<string, string> = {
  owner: 'Proprietário',
  manager: 'Gerente',
  receptionist: 'Recepcionista',
  attendant: 'Atendente',
  professional: 'Profissional',
  platform_admin: 'Admin Geral',
};

interface Invite {
  id: string;
  salonId: string;
  salonName: string;
  invitedByUserId: string;
  invitedByName: string;
  invitedByEmail: string;
  inviteType: 'manager' | 'receptionist' | 'attendant' | 'professional' | 'function_link' | 'team_public_link';
  role: string;
  category: string | null;
  specialty?: string | null;
  professionalFunction?: string | null;
  maxUses?: number;
  usesCount?: number;
  email: string | null;
  status: 'pending' | 'accepted' | 'expired' | 'canceled';
  expiresAt: Timestamp | { toDate?: () => Date } | null;
  createdAt: number;
  updatedAt: number;
}

interface EnrichedProfessional extends Professional {
  linkedUser?: User;
  resolvedBio: string;
  resolvedHeadline: string;
  resolvedInstagram: string;
  resolvedLinkedin: string;
  resolvedWhatsapp: string;
  resolvedWebsite: string;
  resolvedPhoto: string;
  resolvedTags: string[];
  displayFunction: string;
  completenessPct: number;
  missingFields: string[];
  hasAbout: boolean;
  presence: ResolvedPresence;
}

function normalizeEmail(value?: string | null): string {
  return (value || '').trim().toLowerCase();
}

function getInitials(nameStr: string): string {
  const parts = nameStr.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return 'L';
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

function capitalizeRole(str: string): string {
  if (!str) return 'Profissional';
  return roleTranslations[str] || str.charAt(0).toUpperCase() + str.slice(1);
}

function sanitizePhoneDigits(phone?: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
}

function ensureUrlProtocol(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function formatInviteExpiry(expiresAt: Invite['expiresAt']): string {
  if (!expiresAt) return 'N/A';
  if (typeof (expiresAt as { toDate?: () => Date }).toDate === 'function') {
    return (expiresAt as { toDate: () => Date }).toDate().toLocaleDateString('pt-BR');
  }
  return 'N/A';
}

export default function ProfessionalsPage() {
  const { salonData, userData, isPlatformAdmin, currentUser } = useAuth();
  const lex = useLumiLexicon();
  const { performanceData, rankedPerformance } = useAlerts(salonData?.id, userData?.id, userData?.role);
  const isAdmin = isPlatformAdmin;
  const teamAreaRole = useAreaRole('area_team');
  const canManageTeam =
    isAdmin ||
    ['owner', 'manager'].includes(teamAreaRole || '') ||
    (!!currentUser?.uid && salonData?.ownerId === currentUser.uid);

  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [salonUsers, setSalonUsers] = useState<User[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isInviteDialogOpen, setIsInviteDialogOpen] = useState(false);
  const [editingProf, setEditingProf] = useState<EnrichedProfessional | null>(null);
  const [deletingProf, setDeletingProf] = useState<EnrichedProfessional | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  // Drawer / Modal de Perfil 360° (visualizar Sobre, redes sociais, performance e gestão)
  const [selectedProfId, setSelectedProfId] = useState<string | null>(null);
  const [profileModalTab, setProfileModalTab] = useState<'sobre' | 'performance' | 'completude'>('sobre');

  // States for Functional links
  const [isFunctionDialogOpen, setIsFunctionDialogOpen] = useState(false);
  const [functionGeneratedLink, setFunctionGeneratedLink] = useState('');
  const [functionFormData, setFunctionFormData] = useState({
    role: 'professional',
    specialty: '',
    customSpecialty: '',
    maxUses: 10,
    validityDays: 7,
  });

  // Team public link states
  const [teamInviteLink, setTeamInviteLink] = useState('');
  const [isTeamDialogOpen, setIsTeamDialogOpen] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    role: '',
    phone: '',
    email: '',
    photoURL: '',
    commissionRate: '',
    headline: '',
    bio: '',
  });

  const [primaryFunction, setPrimaryFunction] = useState('');
  const [customPrimary, setCustomPrimary] = useState('');
  const [additionalFunctions, setAdditionalFunctions] = useState<string[]>([]);
  const [customAdicional, setCustomAdicional] = useState('');

  const [inviteFormData, setInviteFormData] = useState({
    inviteType: 'professional' as Invite['inviteType'],
    category: '',
    email: '',
  });
  const [generatedLink, setGeneratedLink] = useState('');
  const [copiedLink, setCopiedLink] = useState('');

  // Filters & view state
  const [isInvitesCollapsed, setIsInvitesCollapsed] = useState(
    () => localStorage.getItem('lumiere_invites_section_collapsed') === 'true'
  );
  const [filterType, setFilterType] = useState<
    'all' | 'online' | 'active' | 'inactive' | 'manager' | 'professional' | 'has_bio' | 'missing_bio'
  >('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [presenceTick, setPresenceTick] = useState(() => Date.now());

  useEffect(() => {
    if (!salonData) return;

    const q = query(collection(db, `salons/${salonData.id}/professionals`));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const profs: Professional[] = [];
        snapshot.forEach((docSnap) => {
          profs.push({ id: docSnap.id, ...docSnap.data() } as Professional);
        });
        setProfessionals(profs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
        setLoading(false);
      },
      (error) => {
        console.error(error);
        toast.error('Erro ao carregar equipe.');
        setLoading(false);
      }
    );

    // Subscribing to salon users so "Sobre" & social fields edited in Minha Conta appear in real time
    const qUsers = query(collection(db, 'users'), where('salonId', '==', salonData.id));
    const unsubUsers = onSnapshot(
      qUsers,
      (snapshot) => {
        const usersList: User[] = [];
        snapshot.forEach((docSnap) => {
          usersList.push({ id: docSnap.id, ...docSnap.data() } as User);
        });
        setSalonUsers(usersList);
      },
      (err) => {
        console.warn('Não foi possível sincronizar lista estendida de usuários:', err);
      }
    );

    // Subscribing to Invites
    const qInvites = query(collection(db, 'invites'), where('salonId', '==', salonData.id));
    const unsubInvites = onSnapshot(
      qInvites,
      (snapshot) => {
        const invs: Invite[] = [];
        snapshot.forEach((docSnap) => {
          invs.push({ id: docSnap.id, ...docSnap.data() } as Invite);
        });
        setInvites(invs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
      },
      (err) => {
        console.error(err);
      }
    );

    return () => {
      unsubscribe();
      unsubUsers();
      unsubInvites();
    };
  }, [salonData]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPresenceTick(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Merge Professional records with matching User account fields (Sobre, headline, instagram, whatsapp, specialties)
  const enrichedProfessionals = useMemo<EnrichedProfessional[]>(() => {
    return professionals.map((prof) => {
      const profEmail = normalizeEmail(prof.email);
      const linkedUser = salonUsers.find(
        (u) =>
          (prof.userId && u.id === prof.userId) ||
          (prof.professionalId && u.id === prof.professionalId) ||
          u.id === prof.id ||
          u.professionalId === prof.id ||
          (profEmail && normalizeEmail(u.email) === profEmail)
      );

      const resolvedBio = (linkedUser?.bio || prof.bio || '').trim();
      const resolvedHeadline = (linkedUser?.headline || prof.headline || '').trim();
      const resolvedInstagram = (linkedUser?.instagram || prof.instagram || '').trim().replace(/^@/, '');
      const resolvedLinkedin = (linkedUser?.linkedin || prof.linkedin || '').trim();
      const resolvedWhatsapp = (linkedUser?.whatsapp || prof.whatsapp || prof.phone || linkedUser?.phone || '').trim();
      const resolvedWebsite = (linkedUser?.website || prof.website || '').trim();
      const resolvedPhoto =
        linkedUser?.photoURL || linkedUser?.avatarUrl || prof.photoURL || prof.avatarUrl || '';

      const userTags = Array.isArray(linkedUser?.specialties) ? linkedUser.specialties : [];
      const profTags = Array.isArray(prof.specialties) ? prof.specialties : [];
      const mergedTags = Array.from(new Set([...userTags, ...profTags].map((t) => t.trim()).filter(Boolean)));

      const displayFunction =
        prof.primaryFunction ||
        prof.professionalFunction ||
        prof.specialty ||
        prof.professionalCategory ||
        prof.category ||
        prof.title ||
        roleTranslations[prof.role] ||
        prof.role ||
        'Função não definida';

      const checks = [
        { label: 'Foto', ok: Boolean(resolvedPhoto) },
        { label: 'Título / Headline', ok: Boolean(resolvedHeadline) },
        { label: 'Sobre (Bio)', ok: Boolean(resolvedBio) },
        { label: 'WhatsApp', ok: Boolean(resolvedWhatsapp) },
        { label: 'Rede Social', ok: Boolean(resolvedInstagram || resolvedLinkedin || resolvedWebsite) },
      ];
      const doneCount = checks.filter((c) => c.ok).length;
      const completenessPct = Math.round((doneCount / checks.length) * 100);
      const missingFields = checks.filter((c) => !c.ok).map((c) => c.label);

      const presence = resolvePresenceState(linkedUser?.presence, presenceTick);

      return {
        ...prof,
        linkedUser,
        resolvedBio,
        resolvedHeadline,
        resolvedInstagram,
        resolvedLinkedin,
        resolvedWhatsapp,
        resolvedWebsite,
        resolvedPhoto,
        resolvedTags: mergedTags,
        displayFunction,
        completenessPct,
        missingFields,
        hasAbout: Boolean(resolvedBio),
        presence,
      };
    });
  }, [professionals, salonUsers, presenceTick]);

  const selectedProf = useMemo(
    () => enrichedProfessionals.find((p) => p.id === selectedProfId) || null,
    [enrichedProfessionals, selectedProfId]
  );

  // Executive KPIs across the team
  const teamMetrics = useMemo(() => {
    const activeCount = enrichedProfessionals.filter((p) => p.isActive).length;
    const onlineCount = enrichedProfessionals.filter((p) => p.presence.isOnlineNow).length;
    const withBioCount = enrichedProfessionals.filter((p) => p.hasAbout).length;
    const missingBioCount = enrichedProfessionals.length - withBioCount;
    const totalMonthlyProduction = performanceData.reduce((sum, item) => sum + (item.totalProduction || 0), 0);
    const evaluatedItems = performanceData.filter((item) => item.hasEvaluations);
    const avgQualityPct =
      evaluatedItems.length > 0
        ? Math.round(evaluatedItems.reduce((sum, item) => sum + item.avgScorePercent, 0) / evaluatedItems.length)
        : null;

    const linkedUserIds = new Set(enrichedProfessionals.map((p) => p.linkedUser?.id).filter(Boolean));
    const otherOnlineUsers = salonUsers
      .filter((u) => !linkedUserIds.has(u.id))
      .map((u) => ({ user: u, presence: resolvePresenceState(u.presence, presenceTick) }))
      .filter((entry) => entry.presence.isOnlineNow);

    return {
      activeCount,
      onlineCount,
      withBioCount,
      missingBioCount,
      totalMonthlyProduction,
      avgQualityPct,
      evaluatedCount: evaluatedItems.length,
      otherOnlineUsers,
    };
  }, [enrichedProfessionals, performanceData, salonUsers, presenceTick]);

  const allowedLimit =
    salonData?.plan === 'founder'
      ? Math.max(salonData.professionalsLimit || 0, 22)
      : salonData?.professionalsLimit || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData) return;

    if (!editingProf && !isAdmin && professionals.length >= allowedLimit) {
      toast.error(`Você atingiu o limite de ${allowedLimit} profissionais do seu plano.`);
      return;
    }

    const finalPrimary =
      (primaryFunction === 'Outro' ? customPrimary.trim() : primaryFunction) || 'Função não definida';

    const rawExtras: string[] = [];
    additionalFunctions.forEach((f) => {
      if (f === 'Outro') {
        customAdicional.split(',').forEach((part) => {
          const trimmed = part.trim();
          if (trimmed) rawExtras.push(trimmed);
        });
      } else {
        rawExtras.push(f);
      }
    });

    const cleanExtras = Array.from(new Set(rawExtras)).filter((f) => f && f !== finalPrimary);
    const allSpecialties = Array.from(
      new Set([
        finalPrimary,
        ...cleanExtras,
        ...(editingProf?.resolvedTags || []),
      ])
    ).filter(Boolean);

    const normalizedEmail = formData.email ? formData.email.trim().toLowerCase() : '';
    const parsedCommission =
      formData.commissionRate.trim() !== ''
        ? Math.min(100, Math.max(0, Number(formData.commissionRate)))
        : undefined;

    try {
      if (editingProf) {
        const profRef = doc(db, `salons/${salonData.id}/professionals`, editingProf.id);
        const updatePayload: Record<string, unknown> = {
          name: formData.name.trim(),
          phone: formData.phone.trim(),
          email: normalizedEmail || null,
          photoURL: formData.photoURL || null,
          avatarUrl: formData.photoURL || null,
          headline: formData.headline.trim(),
          bio: formData.bio.trim(),
          updatedAt: Date.now(),

          primaryFunction: finalPrimary,
          professionalFunction: finalPrimary,
          professionalCategory: finalPrimary,
          category: finalPrimary,
          specialty: finalPrimary,
          additionalFunctions: cleanExtras,
          specialties: allSpecialties,
        };

        if (parsedCommission !== undefined && !Number.isNaN(parsedCommission)) {
          updatePayload.commissionRate = parsedCommission;
        }

        await updateDoc(profRef, updatePayload);

        // Try syncing matching user doc if accessible
        const targetUserId = editingProf.userId || editingProf.linkedUser?.id || editingProf.id;
        try {
          const userRef = doc(db, 'users', targetUserId);
          await updateDoc(userRef, {
            fullName: formData.name.trim(),
            phone: formData.phone.trim(),
            email: normalizedEmail,
            photoURL: formData.photoURL || null,
            avatarUrl: formData.photoURL || null,
            headline: formData.headline.trim(),
            bio: formData.bio.trim(),
            primaryFunction: finalPrimary,
            professionalFunction: finalPrimary,
            professionalCategory: finalPrimary,
            category: finalPrimary,
            specialty: finalPrimary,
            additionalFunctions: cleanExtras,
            specialties: allSpecialties,
            updatedAt: Date.now(),
          });
        } catch {
          // Safe ignore when user account doesn't exist yet or permissions restrict editing root /users/{uid}
        }

        toast.success('Profissional atualizado!');
      } else {
        const profRef = doc(collection(db, `salons/${salonData.id}/professionals`));
        await setDoc(profRef, {
          id: profRef.id,
          name: formData.name.trim(),
          role: 'professional',
          phone: formData.phone.trim(),
          email: normalizedEmail || null,
          photoURL: formData.photoURL || null,
          avatarUrl: formData.photoURL || null,
          headline: formData.headline.trim(),
          bio: formData.bio.trim(),
          ...(parsedCommission !== undefined && !Number.isNaN(parsedCommission)
            ? { commissionRate: parsedCommission }
            : {}),
          isActive: true,
          status: 'active',

          primaryFunction: finalPrimary,
          professionalFunction: finalPrimary,
          professionalCategory: finalPrimary,
          category: finalPrimary,
          specialty: finalPrimary,
          additionalFunctions: cleanExtras,
          specialties: allSpecialties,

          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        toast.success('Profissional adicionado!');
      }
      setIsDialogOpen(false);
      setFormData({
        name: '',
        role: '',
        phone: '',
        email: '',
        photoURL: '',
        commissionRate: '',
        headline: '',
        bio: '',
      });
      setPrimaryFunction('');
      setCustomPrimary('');
      setAdditionalFunctions([]);
      setCustomAdicional('');
      setEditingProf(null);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao salvar profissional.');
    }
  };

  const handleGenerateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData || !userData) {
      toast.error('Erro de autenticação ou salão inválido. Tente fazer login novamente.');
      return;
    }

    try {
      const salonId = userData.salonId || salonData.id;
      if (!salonId) {
        throw new Error('Identificador do salão não encontrado (undefined salonId).');
      }

      const invitedByUserId = userData.id || currentUser?.uid || auth.currentUser?.uid;
      if (!invitedByUserId) {
        throw new Error('Identificador do usuário convidante não encontrado (undefined invitedByUserId).');
      }

      const invitedByName = userData.fullName || currentUser?.displayName || 'Administrador';
      const invitedByEmail = userData.email || currentUser?.email || '';

      const inviteId = doc(collection(db, 'invites')).id;
      const expiresAtDate = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);
      const expiresAt = Timestamp.fromDate(expiresAtDate);

      const selectedRole = inviteFormData.inviteType;
      if (!['manager', 'receptionist', 'attendant', 'professional'].includes(selectedRole)) {
        throw new Error('Função selecionada inválida.');
      }

      const categoryValue = inviteFormData.category?.trim() || null;
      const emailValue = inviteFormData.email?.trim() || null;

      const inviteDoc: Invite = {
        id: inviteId,
        salonId,
        salonName: salonData.name,
        invitedByUserId,
        invitedByName,
        invitedByEmail,
        inviteType: selectedRole,
        role: selectedRole,
        category: categoryValue,
        email: emailValue,
        status: 'pending',
        expiresAt,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await setDoc(doc(db, 'invites', inviteId), inviteDoc);

      const link = `${window.location.origin}/cadastro-profissional?invite=${inviteId}`;
      setGeneratedLink(link);
      toast.success('Link de convite gerado!');
    } catch (err: unknown) {
      console.error('Erro ao gerar convite:', err);
      const errObj = err as { code?: string; message?: string };
      const errMsg = errObj?.message || '';
      if (
        errObj?.code === 'permission-denied' ||
        errMsg.includes('permission-denied') ||
        errMsg.includes('Permission denied')
      ) {
        toast.error('Você não tem permissão para gerar convites. Apenas proprietário ou gerente podem convidar.');
      } else {
        toast.error('Erro ao gerar convite. Tente novamente.');
      }
    }
  };

  const handleFunctionRoleChange = (selectedRole: string) => {
    let spec = '';
    let max = 10;
    if (selectedRole === 'manager') {
      spec = 'Gerente';
      max = 1;
    } else if (selectedRole === 'receptionist') {
      spec = 'Recepcionista';
      max = 2;
    } else if (selectedRole === 'attendant') {
      spec = 'Atendente';
      max = 3;
    }
    setFunctionFormData((prev) => ({
      ...prev,
      role: selectedRole,
      specialty: spec,
      maxUses: max,
    }));
  };

  const handleGenerateFunctionInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData || !userData) {
      toast.error('Erro de autenticação ou salão inválido. Tente fazer login novamente.');
      return;
    }

    const role = functionFormData.role;
    if (!role) {
      toast.error('Por favor, selecione a Função de Acesso.');
      return;
    }

    const finalSpecialty =
      functionFormData.specialty === 'Outro'
        ? functionFormData.customSpecialty.trim()
        : functionFormData.specialty.trim();

    if (role === 'professional' && !finalSpecialty) {
      toast.error('Por favor, preencha ou selecione a Especialidade.');
      return;
    }
    if (functionFormData.specialty === 'Outro' && !functionFormData.customSpecialty.trim()) {
      toast.error('Por favor, digite a especialidade manual.');
      return;
    }
    if (!functionFormData.maxUses || functionFormData.maxUses < 1) {
      toast.error('O limite de cadastros deve ser de pelo menos 1.');
      return;
    }

    try {
      const salonId = userData.salonId || salonData.id;
      const invitedByUserId = userData.id || currentUser?.uid || auth.currentUser?.uid;
      if (!invitedByUserId) {
        throw new Error('Identificador do usuário convidante não encontrado.');
      }

      const invitedByName = userData.fullName || currentUser?.displayName || 'Administrador';
      const invitedByEmail = userData.email || currentUser?.email || '';

      const inviteId = doc(collection(db, 'invites')).id;
      const expiresAtDate = new Date(
        Date.now() + 1000 * 60 * 60 * 24 * (functionFormData.validityDays || 7)
      );
      const expiresAt = Timestamp.fromDate(expiresAtDate);

      const inviteDoc = {
        id: inviteId,
        salonId,
        salonName: salonData.name,
        role,
        category: finalSpecialty,
        specialty: finalSpecialty,
        professionalFunction: finalSpecialty,
        inviteType: 'function_link',
        status: 'pending',
        maxUses: Number(functionFormData.maxUses),
        usesCount: 0,
        invitedByUserId,
        invitedByName,
        invitedByEmail,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        expiresAt,
        email: null,
        invitedName: null,
        invitedPhone: null,
      };

      await setDoc(doc(db, 'invites', inviteId), inviteDoc);

      const link = `${window.location.origin}/cadastro-profissional?invite=${inviteId}`;
      setFunctionGeneratedLink(link);
      toast.success('Link por função gerado com sucesso!');
    } catch (err: unknown) {
      console.error('Erro ao gerar link por função:', err);
      const errMsg = err instanceof Error ? err.message : '';
      toast.error('Erro ao gerar convite por função: ' + errMsg);
    }
  };

  const copyGroupMessage = () => {
    const functionLinks = invites.filter((i) => i.inviteType === 'function_link' && i.status === 'pending');
    if (functionLinks.length === 0) {
      toast.error('Nenhum link por função ativo para copiar.');
      return;
    }
    let message = `Pessoal, seguem os links de acesso ao LumièreOS do ${salonData?.name}.\n\n`;
    functionLinks.forEach((link) => {
      const fullLink = `${window.location.origin}/cadastro-profissional?invite=${link.id}`;
      message += `${link.specialty || roleTranslations[link.role] || link.role}:\n${fullLink}\n\n`;
    });
    message +=
      'Cada pessoa deve acessar o link referente à sua função e concluir o cadastro com nome, e-mail e WhatsApp.';
    void copyTextToClipboard(message).then((copied) => {
      if (copied) toast.success('Mensagem de grupo copiada!');
      else toast.error('Não foi possível copiar a mensagem.');
    });
  };

  const cancelInvite = async (inviteId: string) => {
    try {
      await updateDoc(doc(db, 'invites', inviteId), {
        status: 'canceled',
        updatedAt: Date.now(),
      });
      toast.success('Convite cancelado.');
    } catch (err) {
      console.error(err);
      toast.error('Erro ao cancelar convite.');
    }
  };

  const handleGetOrCreateTeamLink = async () => {
    if (!salonData) return;
    try {
      const activeLink = invites.find(
        (i) => i.inviteType === 'team_public_link' && i.status === 'pending'
      );

      let finalInviteId = '';
      if (activeLink) {
        finalInviteId = activeLink.id;
      } else {
        const salonId = userData?.salonId || salonData?.id;
        const invitedByUserId = userData?.id || currentUser?.uid || auth.currentUser?.uid;
        if (!invitedByUserId) {
          throw new Error('Identificador do usuário convidante não encontrado.');
        }

        const invitedByName = userData?.fullName || currentUser?.displayName || 'Administrador';
        const invitedByEmail = userData?.email || currentUser?.email || '';

        const inviteId = doc(collection(db, 'invites')).id;
        const expiresAtDate = new Date(Date.now() + 1000 * 60 * 60 * 24 * 365);
        const expiresAt = Timestamp.fromDate(expiresAtDate);

        const inviteDoc = {
          id: inviteId,
          salonId,
          salonName: salonData.name,
          role: 'professional',
          inviteType: 'team_public_link',
          status: 'pending',
          maxUses: 9999,
          usesCount: 0,
          invitedByUserId,
          invitedByName,
          invitedByEmail,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          expiresAt,
          email: null,
          invitedName: null,
          invitedPhone: null,
        };

        await setDoc(doc(db, 'invites', inviteId), inviteDoc);
        finalInviteId = inviteId;
      }

      const link = `${window.location.origin}/cadastro-profissional?invite=${finalInviteId}`;
      setTeamInviteLink(link);
      setIsTeamDialogOpen(true);
    } catch (err: unknown) {
      console.error('Erro ao obter/criar link de equipe:', err);
      const errMsg = err instanceof Error ? err.message : '';
      toast.error('Erro ao processar link único de equipe: ' + errMsg);
    }
  };

  const copyToClipboard = async (text: string) => {
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setCopiedLink(text);
      toast.success('Link copiado!');
      setTimeout(() => setCopiedLink(''), 2000);
    } else {
      toast.error('Não foi possível copiar o link.');
    }
  };

  const [accessBusyId, setAccessBusyId] = useState<string | null>(null);
  const toggleAccess = async (prof: EnrichedProfessional) => {
    if (!salonData || !prof.linkedUser) return;
    const target = prof.linkedUser;
    const block = target.accessBlocked !== true;
    const ok = window.confirm(
      block
        ? `Bloquear o acesso de ${prof.name} ao sistema?\n\nEla(e) sai na hora de todos os aparelhos e não consegue entrar de novo. A agenda e o histórico continuam.`
        : `Liberar de novo o acesso de ${prof.name}?`
    );
    if (!ok) return;
    setAccessBusyId(prof.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/team/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ salonId: salonData.id, userId: target.id, blocked: block }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Não foi possível alterar o acesso.');
      setSalonUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, accessBlocked: block } : u)));
      toast.success(block ? `Acesso de ${prof.name} bloqueado.` : `Acesso de ${prof.name} liberado.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível alterar o acesso.');
    } finally {
      setAccessBusyId(null);
    }
  };

  const toggleStatus = async (prof: EnrichedProfessional) => {
    if (!salonData) return;
    try {
      if (prof.isActive) {
        // Desligamento: créditos Lumi bonificados e não usados voltam para o salão.
        const returned = await reclaimLumiBonus(prof.id);
        if (returned > 0) toast.info(`${returned} crédito(s) Lumi bonificado(s) voltaram para o salão.`);
      }
      const profRef = doc(db, `salons/${salonData.id}/professionals`, prof.id);
      await updateDoc(profRef, {
        isActive: !prof.isActive,
        updatedAt: Date.now(),
      });
      toast.success(`Profissional ${!prof.isActive ? 'ativado' : 'inativado'}.`);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao alterar status.');
    }
  };

  const openEdit = (prof: EnrichedProfessional) => {
    setEditingProf(prof);
    setFormData({
      name: prof.name,
      role: prof.role || 'professional',
      phone: prof.phone || '',
      email: prof.email || '',
      photoURL: prof.resolvedPhoto || '',
      commissionRate: prof.commissionRate !== undefined ? String(prof.commissionRate) : '',
      headline: prof.resolvedHeadline || '',
      bio: prof.resolvedBio || '',
    });

    const primary =
      prof.primaryFunction || prof.professionalFunction || prof.specialty || prof.category || '';

    if (primary) {
      if (PROFESSIONAL_SPECIALTIES.includes(primary)) {
        setPrimaryFunction(primary);
        setCustomPrimary('');
      } else {
        setPrimaryFunction('Outro');
        setCustomPrimary(primary);
      }
    } else {
      setPrimaryFunction('');
      setCustomPrimary('');
    }

    const extras = prof.additionalFunctions || [];
    const standardExtras = extras.filter((e) => PROFESSIONAL_SPECIALTIES.includes(e));
    const customExtras = extras.filter((e) => !PROFESSIONAL_SPECIALTIES.includes(e));

    const finalExtrasList = [...standardExtras];
    if (customExtras.length > 0) {
      finalExtrasList.push('Outro');
      setCustomAdicional(customExtras.join(', '));
    } else {
      setCustomAdicional('');
    }
    setAdditionalFunctions(finalExtrasList);

    setIsDialogOpen(true);
  };

  const openProfile360 = (
    prof: EnrichedProfessional,
    tab: 'sobre' | 'performance' | 'completude' = 'sobre'
  ) => {
    setSelectedProfId(prof.id);
    setProfileModalTab(tab);
  };

  const handleDeleteClick = (prof: EnrichedProfessional) => {
    setDeletingProf(prof);
    setIsConfirmOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!salonData || !deletingProf) return;
    try {
      const returned = await reclaimLumiBonus(deletingProf.id);
      if (returned > 0) toast.info(`${returned} crédito(s) Lumi bonificado(s) voltaram para o salão.`);
      const profRef = doc(db, `salons/${salonData.id}/professionals`, deletingProf.id);
      await deleteDoc(profRef);
      toast.success(`Profissional ${deletingProf.name} excluído definitivamente.`);
      setIsConfirmOpen(false);
      if (selectedProfId === deletingProf.id) {
        setSelectedProfId(null);
      }
      setDeletingProf(null);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao excluir profissional.');
    }
  };

  const getOriginLabel = (p: EnrichedProfessional): string => {
    if (p.source === 'tutorial_seed') return 'Equipe Demonstração';
    if (p.joinedByInvite) {
      const linkedInvite = invites.find((inv) => inv.id === p.inviteId);
      if (linkedInvite?.inviteType === 'function_link') return 'Link por Função';
      if (linkedInvite?.inviteType === 'team_public_link') return 'Link da Equipe';
      return 'Convite E-mail';
    }
    return 'Cadastro Direto';
  };

  const filteredProfs = useMemo(() => {
    return enrichedProfessionals.filter((prof) => {
      if (filterType === 'online' && !prof.presence.isOnlineNow) return false;
      if (filterType === 'active' && !prof.isActive) return false;
      if (filterType === 'inactive' && prof.isActive) return false;
      if (filterType === 'manager' && prof.role !== 'manager') return false;
      if (filterType === 'professional' && prof.role !== 'professional') return false;
      if (filterType === 'has_bio' && !prof.hasAbout) return false;
      if (filterType === 'missing_bio' && prof.hasAbout) return false;

      if (!searchQuery.trim()) return true;
      const queryLower = searchQuery.toLowerCase();

      const searchableTerms = [
        prof.name,
        prof.email,
        prof.phone,
        prof.resolvedWhatsapp,
        prof.resolvedInstagram,
        prof.resolvedHeadline,
        prof.resolvedBio,
        prof.primaryFunction,
        prof.professionalFunction,
        prof.specialty,
        prof.category,
        prof.role,
        ...(prof.additionalFunctions || []),
        ...prof.resolvedTags,
      ]
        .filter(Boolean)
        .map((val) => String(val).toLowerCase());

      return searchableTerms.some((term) => term.includes(queryLower));
    });
  }, [enrichedProfessionals, filterType, searchQuery]);

  if (loading) {
    return (
      <div className="flex justify-center items-center py-20">
        <Loader2 className="w-7 h-7 animate-spin text-[#B89B5E]" />
      </div>
    );
  }

  const pendingInvites = invites.filter((i) => i.status === 'pending');

  return (
    <div className="space-y-6 pb-8">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:justify-between lg:items-end gap-4">
        <div className="space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8A6D36]">
            Gestão de Talentos & Perfis
          </p>
          <h2 className="text-2xl sm:text-3xl font-heading font-semibold tracking-tight text-[#171717]">
            {lex.professionals}
          </h2>
          <p className="text-sm text-[#6B6B6B]">
            Visualize especialidades, o <span className="font-medium text-[#171717]">“Sobre”</span> cadastrado em
            Minha Conta, desempenho mensal e acessos da equipe.
          </p>
        </div>

        {canManageTeam && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={handleGetOrCreateTeamLink}
              className="bg-[#171717] hover:bg-[#2C2A26] text-white font-medium rounded-xl h-10 px-4 text-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D8C79F]" /> Link Único da Equipe
            </Button>

            {/* Gerar Link por Função Dialog Trigger */}
            <Dialog
              open={isFunctionDialogOpen}
              onOpenChange={(open) => {
                setIsFunctionDialogOpen(open);
                if (!open) {
                  setFunctionGeneratedLink('');
                  setFunctionFormData({
                    role: 'professional',
                    specialty: '',
                    customSpecialty: '',
                    maxUses: 10,
                    validityDays: 7,
                  });
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  variant="outline"
                  className="border-[#E5E2DC] hover:border-[#B89B5E] text-[#171717] hover:bg-[#FAF9F7] bg-white rounded-xl h-10 px-3.5 text-xs font-medium whitespace-nowrap"
                >
                  <Link2 className="w-4 h-4 mr-1.5 text-[#8A6D36]" /> Link por Função
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-[450px] bg-white border-[#E5E2DC] text-[#171717]">
                <DialogHeader>
                  <DialogTitle className="font-heading font-semibold text-[#171717]">
                    Gerar Link de Cadastro por Função
                  </DialogTitle>
                  <CardDescription className="text-xs text-[#6B6B6B]">
                    Crie um link de cadastro multiuso para uma especialidade ou função específica.
                  </CardDescription>
                </DialogHeader>

                {!functionGeneratedLink ? (
                  <form onSubmit={handleGenerateFunctionInvite} className="space-y-4 pt-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="funcRole" className="text-xs font-medium text-[#171717]">
                        Função de Acesso
                      </Label>
                      <select
                        id="funcRole"
                        value={functionFormData.role}
                        onChange={(e) => handleFunctionRoleChange(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-[#E5E2DC] bg-white text-sm text-[#171717] focus:outline-none focus:ring-2 focus:ring-[#B89B5E]/30"
                      >
                        <option value="professional">Profissional (Professional)</option>
                        <option value="manager">Gerente (Manager)</option>
                        <option value="receptionist">Recepcionista (Receptionist)</option>
                        <option value="attendant">Atendente (Attendant)</option>
                      </select>
                    </div>

                    {functionFormData.role === 'professional' ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="funcSpecialty" className="text-xs font-medium text-[#171717]">
                          Especialidade / Função
                        </Label>
                        <select
                          id="funcSpecialty"
                          value={functionFormData.specialty}
                          onChange={(e) =>
                            setFunctionFormData((prev) => ({ ...prev, specialty: e.target.value }))
                          }
                          className="w-full h-10 px-3 rounded-xl border border-[#E5E2DC] bg-white text-sm text-[#171717] focus:outline-none focus:ring-2 focus:ring-[#B89B5E]/30"
                        >
                          <option value="">Selecione...</option>
                          {PROFESSIONAL_SPECIALTIES.map((spec) => (
                            <option key={spec} value={spec}>
                              {spec}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <Label htmlFor="funcSpecialtyFixed" className="text-xs font-medium text-[#171717]">
                          Especialidade / Função
                        </Label>
                        <Input
                          id="funcSpecialtyFixed"
                          disabled
                          value={functionFormData.specialty}
                          className="bg-[#FAF9F7] border-[#E5E2DC] h-10 text-[#6B6B6B]"
                        />
                      </div>
                    )}

                    {functionFormData.specialty === 'Outro' && (
                      <div className="space-y-1.5">
                        <Label htmlFor="customSpecialty" className="text-xs font-medium text-[#171717]">
                          Especifique a Especialidade
                        </Label>
                        <Input
                          id="customSpecialty"
                          placeholder="Digite a especialidade manual..."
                          value={functionFormData.customSpecialty}
                          onChange={(e) =>
                            setFunctionFormData((prev) => ({ ...prev, customSpecialty: e.target.value }))
                          }
                          className="bg-white border-[#E5E2DC] h-10"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="funcMaxUses" className="text-xs font-medium text-[#171717]">
                          Limite de Cadastros
                        </Label>
                        <Input
                          id="funcMaxUses"
                          type="number"
                          min="1"
                          value={functionFormData.maxUses}
                          onChange={(e) =>
                            setFunctionFormData((prev) => ({
                              ...prev,
                              maxUses: parseInt(e.target.value, 10) || 0,
                            }))
                          }
                          className="bg-white border-[#E5E2DC] h-10"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="funcValidity" className="text-xs font-medium text-[#171717]">
                          Validade em dias
                        </Label>
                        <Input
                          id="funcValidity"
                          type="number"
                          min="1"
                          value={functionFormData.validityDays}
                          onChange={(e) =>
                            setFunctionFormData((prev) => ({
                              ...prev,
                              validityDays: parseInt(e.target.value, 10) || 0,
                            }))
                          }
                          className="bg-white border-[#E5E2DC] h-10"
                        />
                      </div>
                    </div>

                    <Button
                      type="submit"
                      className="w-full bg-[#B89B5E] hover:bg-[#9F844A] text-white font-semibold h-10 rounded-xl mt-2"
                    >
                      Gerar Link por Função
                    </Button>
                  </form>
                ) : (
                  <div className="space-y-4 pt-3 text-center">
                    <div className="p-3 bg-[#FAF9F7] border border-[#DCCFB3] rounded-xl space-y-1 text-left">
                      <p className="text-xs font-semibold text-[#8A6D36]">Link Gerado com Sucesso!</p>
                      <span className="text-[11px] font-mono select-all block text-[#171717] break-all">
                        {functionGeneratedLink}
                      </span>
                    </div>

                    <div className="flex flex-col gap-2">
                      <div className="flex gap-2">
                        <Button
                          onClick={() => copyToClipboard(functionGeneratedLink)}
                          className="flex-1 bg-[#B89B5E] hover:bg-[#9F844A] text-white font-semibold rounded-xl h-10 text-xs flex items-center justify-center gap-1.5"
                        >
                          {copiedLink === functionGeneratedLink ? (
                            <Check className="w-4 h-4" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                          {copiedLink === functionGeneratedLink ? 'Copiado!' : 'Copiar Link'}
                        </Button>

                        <Button
                          onClick={async () => {
                            const specStr =
                              functionFormData.specialty === 'Outro'
                                ? functionFormData.customSpecialty
                                : functionFormData.specialty;
                            const msg = `Você recebeu um convite para acessar o LumièreOS do ${salonData?.name} como ${specStr}. Acesse o link e conclua seu cadastro: ${functionGeneratedLink}`;
                            const copied = await copyTextToClipboard(msg);
                            if (copied) toast.success('Mensagem individual copiada!');
                            else toast.error('Não foi possível copiar a mensagem.');
                          }}
                          variant="outline"
                          className="flex-1 border-[#E5E2DC] text-[#171717] hover:bg-[#FAF9F7] rounded-xl h-10 text-xs flex items-center justify-center gap-1.5"
                        >
                          <MessageSquare className="w-4 h-4 text-[#8A6D36]" />
                          Copiar Mensagem
                        </Button>
                      </div>

                      <a
                        href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                          `Você recebeu um convite para acessar o LumièreOS do ${salonData?.name} como ${functionFormData.specialty === 'Outro' ? functionFormData.customSpecialty : functionFormData.specialty}. Acesse o link e conclua seu cadastro: ${functionGeneratedLink}`
                        )}`}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full bg-[#1F8B50] hover:bg-[#197241] text-white font-semibold rounded-xl h-10 text-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Share2 className="w-4 h-4" />
                        Enviar no WhatsApp
                      </a>

                      <Button
                        variant="ghost"
                        onClick={() => setFunctionGeneratedLink('')}
                        className="text-xs text-[#6B6B6B] hover:text-[#171717]"
                      >
                        Gerar Outro Link por Função
                      </Button>
                    </div>
                  </div>
                )}
              </DialogContent>
            </Dialog>

            {/* Create Invite Link Dialog Trigger */}
            <Dialog
              open={isInviteDialogOpen}
              onOpenChange={(open) => {
                setIsInviteDialogOpen(open);
                if (!open) {
                  setGeneratedLink('');
                  setInviteFormData({ inviteType: 'professional', category: '', email: '' });
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  variant="outline"
                  className="border-[#E5E2DC] hover:border-[#B89B5E] text-[#171717] hover:bg-[#FAF9F7] bg-white rounded-xl h-10 px-3.5 text-xs font-medium whitespace-nowrap"
                >
                  <Mail className="w-4 h-4 mr-1.5 text-[#8A6D36]" /> Convidar E-mail
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-[450px] bg-white border-[#E5E2DC] text-[#171717]">
                <DialogHeader>
                  <DialogTitle className="font-heading font-semibold text-[#171717]">
                    Convidar por E-mail (Individual)
                  </DialogTitle>
                  <CardDescription className="text-xs text-[#6B6B6B]">
                    Crie um convite individual por link. O convidado se cadastrará vinculado ao seu negócio.
                  </CardDescription>
                </DialogHeader>

                {!generatedLink ? (
                  <form onSubmit={handleGenerateInvite} className="space-y-4 pt-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="inviteType" className="text-xs font-medium text-[#171717]">
                        Função de Acesso
                      </Label>
                      <select
                        id="inviteType"
                        value={inviteFormData.inviteType}
                        onChange={(e) =>
                          setInviteFormData((prev) => ({
                            ...prev,
                            inviteType: e.target.value as Invite['inviteType'],
                          }))
                        }
                        className="w-full h-10 px-3 rounded-xl border border-[#E5E2DC] bg-white text-sm text-[#171717] focus:outline-none focus:ring-2 focus:ring-[#B89B5E]/30"
                      >
                        <option value="professional">Profissional (Professional)</option>
                        <option value="manager">Gerente (Manager)</option>
                        <option value="attendant">Atendente (Attendant)</option>
                        <option value="receptionist">Recepcionista (Receptionist)</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="category" className="text-xs font-medium text-[#171717]">
                        Especialidade / Área (Opcional)
                      </Label>
                      <Input
                        id="category"
                        placeholder="Ex: Cabeleireira, Esteticista, Manicure..."
                        value={inviteFormData.category}
                        onChange={(e) =>
                          setInviteFormData((prev) => ({ ...prev, category: e.target.value }))
                        }
                        className="bg-white border-[#E5E2DC] h-10"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="inviteEmail" className="text-xs font-medium text-[#171717]">
                        E-mail Específico (Opcional)
                      </Label>
                      <Input
                        id="inviteEmail"
                        type="email"
                        placeholder="Convidado só poderá usar este e-mail"
                        value={inviteFormData.email}
                        onChange={(e) =>
                          setInviteFormData((prev) => ({ ...prev, email: e.target.value }))
                        }
                        className="bg-white border-[#E5E2DC] h-10"
                      />
                    </div>

                    <Button
                      type="submit"
                      className="w-full bg-[#B89B5E] hover:bg-[#9F844A] text-white font-semibold h-10 rounded-xl mt-2"
                    >
                      Gerar Link de Convite
                    </Button>
                  </form>
                ) : (
                  <div className="space-y-4 pt-3 text-center">
                    <div className="min-h-12 bg-[#FAF9F7] border border-[#DCCFB3] rounded-xl flex items-center justify-center p-3">
                      <span className="text-[11px] font-mono text-[#8A6D36] select-all break-all">
                        {generatedLink}
                      </span>
                    </div>

                    <div className="flex gap-2 justify-center">
                      <Button
                        onClick={() => copyToClipboard(generatedLink)}
                        className="bg-[#B89B5E] hover:bg-[#9F844A] text-white font-semibold rounded-xl h-10 px-5 text-xs flex items-center gap-1.5"
                      >
                        {copiedLink === generatedLink ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                        {copiedLink === generatedLink ? 'Copiado!' : 'Copiar Link'}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => setGeneratedLink('')}
                        className="border-[#E5E2DC] text-[#171717] hover:bg-[#FAF9F7] rounded-xl h-10 text-xs"
                      >
                        Gerar Outro
                      </Button>
                    </div>
                  </div>
                )}
              </DialogContent>
            </Dialog>

            {/* Novo Profissional (Direto) / Editar Modal */}
            <Dialog
              open={isDialogOpen}
              onOpenChange={(open) => {
                setIsDialogOpen(open);
                if (!open) {
                  setEditingProf(null);
                  setFormData({
                    name: '',
                    role: '',
                    phone: '',
                    email: '',
                    photoURL: '',
                    commissionRate: '',
                    headline: '',
                    bio: '',
                  });
                  setPrimaryFunction('');
                  setCustomPrimary('');
                  setAdditionalFunctions([]);
                  setCustomAdicional('');
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  className="bg-[#B89B5E] hover:bg-[#9F844A] text-white font-semibold h-10 rounded-xl px-4 text-xs cursor-pointer whitespace-nowrap shadow-sm"
                  disabled={!salonData || (!isAdmin && professionals.length >= allowedLimit)}
                  title={
                    !isAdmin && professionals.length >= allowedLimit
                      ? 'Limite do plano atingido'
                      : 'Cadastrar profissional diretamente'
                  }
                >
                  <Plus className="w-4 h-4 mr-1.5" /> Novo Profissional
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-[540px] max-h-[90vh] overflow-y-auto bg-white border-[#E5E2DC] text-[#171717]">
                <DialogHeader>
                  <DialogTitle className="font-heading font-semibold text-[#171717]">
                    {editingProf ? `Editar — ${editingProf.name}` : 'Novo Profissional (Cadastro Direto)'}
                  </DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4 pt-3">
                  {/* Foto do Profissional */}
                  <div className="bg-[#FAF9F7] p-3.5 rounded-2xl border border-[#E5E2DC]">
                    <AvatarUpload
                      value={formData.photoURL}
                      onChange={(url) => setFormData((prev) => ({ ...prev, photoURL: url }))}
                      name={formData.name}
                      size="md"
                      label="Foto do Profissional"
                      description="Carregue uma imagem para exibição no perfil, equipe e agenda."
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="name" className="text-xs font-medium text-[#171717]">
                        Nome Completo <span className="text-[#8A6D36]">*</span>
                      </Label>
                      <Input
                        id="name"
                        required
                        value={formData.name}
                        onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                        className="bg-white border-[#E5E2DC] h-10"
                      />
                    </div>

                    {/* Primary Function Selection */}
                    <div className="space-y-1.5">
                      <Label htmlFor="primarySelectModal" className="text-xs font-medium text-[#171717]">
                        Função Principal <span className="text-[#8A6D36]">*</span>
                      </Label>
                      <div className="relative">
                        <select
                          id="primarySelectModal"
                          value={primaryFunction}
                          onChange={(e) => setPrimaryFunction(e.target.value)}
                          required
                          className="w-full bg-white border border-[#E5E2DC] text-[#171717] rounded-xl h-10 px-3 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-[#B89B5E]/30 appearance-none cursor-pointer"
                        >
                          <option value="">-- Selecione --</option>
                          {PROFESSIONAL_SPECIALTIES.map((spec) => (
                            <option key={spec} value={spec}>
                              {spec}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-[#6B6B6B] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    </div>

                    {/* Commission Rate */}
                    <div className="space-y-1.5">
                      <Label htmlFor="commissionRateInput" className="text-xs font-medium text-[#171717]">
                        Comissão Padrão (%)
                      </Label>
                      <Input
                        id="commissionRateInput"
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        placeholder="Ex: 40"
                        value={formData.commissionRate}
                        onChange={(e) =>
                          setFormData((prev) => ({ ...prev, commissionRate: e.target.value }))
                        }
                        className="bg-white border-[#E5E2DC] h-10 tabular-nums"
                      />
                    </div>
                  </div>

                  {primaryFunction === 'Outro' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="customPrimaryInputModal" className="text-xs font-medium text-[#171717]">
                        Escreva a função principal:
                      </Label>
                      <Input
                        id="customPrimaryInputModal"
                        value={customPrimary}
                        onChange={(e) => setCustomPrimary(e.target.value)}
                        placeholder="Ex: Designer de Cílios Sênior"
                        className="bg-white h-10 rounded-xl border-[#DCCFB3]"
                        required
                      />
                    </div>
                  )}

                  {/* Additional Functions Selection */}
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-[#171717]">
                      Funções Extras / Adicionais (Opcional)
                    </Label>
                    <p className="text-[11px] text-[#6B6B6B]">
                      Selecione outras habilidades que o profissional realiza no estabelecimento.
                    </p>

                    <div className="grid grid-cols-2 gap-2 max-h-36 overflow-y-auto p-3 bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl">
                      {PROFESSIONAL_SPECIALTIES.filter((s) => s !== primaryFunction).map((spec) => {
                        const isChecked = additionalFunctions.includes(spec);
                        return (
                          <button
                            key={spec}
                            type="button"
                            onClick={() => {
                              setAdditionalFunctions((prev) =>
                                prev.includes(spec) ? prev.filter((p) => p !== spec) : [...prev, spec]
                              );
                            }}
                            className={`flex items-center gap-2 p-1.5 rounded-lg text-left text-xs transition-all border ${
                              isChecked
                                ? 'bg-[#F5F1E9] border-[#B89B5E] text-[#8A6D36] font-medium'
                                : 'bg-white border-[#E5E2DC] text-[#55534F] hover:border-[#DCCFB3]'
                            }`}
                          >
                            <div
                              className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                isChecked
                                  ? 'bg-[#B89B5E] border-[#B89B5E] text-white'
                                  : 'border-[#C5C0B6] bg-white'
                              }`}
                            >
                              {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </div>
                            <span className="truncate">{spec}</span>
                          </button>
                        );
                      })}
                    </div>

                    {additionalFunctions.includes('Outro') && (
                      <div className="pt-1.5">
                        <Label htmlFor="customAdicionalInputModal" className="text-xs font-medium text-[#171717]">
                          Outras funções (separe por vírgula):
                        </Label>
                        <Input
                          id="customAdicionalInputModal"
                          value={customAdicional}
                          onChange={(e) => setCustomAdicional(e.target.value)}
                          placeholder="Ex: Terapeuta Capilar, Visagista"
                          className="bg-white border-[#E5E2DC] h-10 rounded-xl mt-1"
                          required
                        />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <Label htmlFor="phone" className="text-xs font-medium text-[#171717]">
                        Celular / WhatsApp <span className="text-[#8A6D36]">*</span>
                      </Label>
                      <Input
                        id="phone"
                        required
                        value={formData.phone}
                        onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                        className="bg-white border-[#E5E2DC] h-10"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="email" className="text-xs font-medium text-[#171717]">
                        E-mail (Opcional)
                      </Label>
                      <Input
                        id="email"
                        type="email"
                        value={formData.email}
                        onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
                        className="bg-white border-[#E5E2DC] h-10"
                      />
                    </div>
                  </div>

                  {/* Headline & Sobre (Bio) */}
                  <div className="space-y-3 pt-2 border-t border-[#E5E2DC]">
                    <div className="space-y-1.5">
                      <Label htmlFor="profHeadline" className="text-xs font-medium text-[#171717]">
                        Título de Apresentação / Headline (Opcional)
                      </Label>
                      <Input
                        id="profHeadline"
                        value={formData.headline}
                        onChange={(e) => setFormData((prev) => ({ ...prev, headline: e.target.value }))}
                        placeholder="Ex: Especialista em Loiros Iluminados há 8 anos"
                        className="bg-white border-[#E5E2DC] h-10"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="profBio" className="text-xs font-medium text-[#171717]">
                        Sobre o Profissional (Bio exibida à gestão)
                      </Label>
                      <textarea
                        id="profBio"
                        rows={3}
                        maxLength={500}
                        value={formData.bio}
                        onChange={(e) => setFormData((prev) => ({ ...prev, bio: e.target.value }))}
                        placeholder="Resumo da trajetória, especialidades e diferenciais de atendimento..."
                        className="w-full rounded-xl bg-white border border-[#E5E2DC] p-3 text-sm text-[#171717] outline-none focus:ring-2 focus:ring-[#B89B5E]/30 resize-none"
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="w-full bg-[#B89B5E] hover:bg-[#9F844A] text-white font-semibold h-10 rounded-xl"
                  >
                    {editingProf ? 'Salvar Alterações' : 'Cadastrar Profissional'}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        )}
      </div>

      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-[#E5E2DC] rounded-2xl p-4 flex flex-col justify-between gap-2 shadow-[0_1px_3px_rgba(23,23,23,0.03)]">
          <div className="flex items-center justify-between text-xs text-[#6B6B6B]">
            <span className="font-medium">Capacidade da Equipe</span>
            <Users className="w-4 h-4 text-[#8A6D36]" />
          </div>
          <div>
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="text-2xl font-heading font-semibold text-[#171717] tabular-nums">
                {teamMetrics.activeCount}
              </span>
              <span className="text-xs text-[#6B6B6B] tabular-nums">
                ativos · {professionals.length}/{allowedLimit || '∞'} vagas
              </span>
              <span className="text-xs font-medium text-emerald-700 tabular-nums">
                · {teamMetrics.onlineCount + teamMetrics.otherOnlineUsers.length} online
              </span>
            </div>
            {allowedLimit > 0 && (
              <div className="mt-2 h-1.5 w-full bg-[#F0EFEC] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#B89B5E] rounded-full transition-all"
                  style={{ width: `${Math.min(100, (professionals.length / allowedLimit) * 100)}%` }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="bg-white border border-[#E5E2DC] rounded-2xl p-4 flex flex-col justify-between gap-2 shadow-[0_1px_3px_rgba(23,23,23,0.03)]">
          <div className="flex items-center justify-between text-xs text-[#6B6B6B]">
            <span className="font-medium">Produção no Mês</span>
            <TrendingUp className="w-4 h-4 text-[#8A6D36]" />
          </div>
          <div>
            <p className="text-2xl font-heading font-semibold text-[#171717] tabular-nums">
              {formatBRL(teamMetrics.totalMonthlyProduction)}
            </p>
            <p className="text-xs text-[#6B6B6B] mt-0.5">Soma de atendimentos e metas</p>
          </div>
        </div>

        <div className="bg-white border border-[#E5E2DC] rounded-2xl p-4 flex flex-col justify-between gap-2 shadow-[0_1px_3px_rgba(23,23,23,0.03)]">
          <div className="flex items-center justify-between text-xs text-[#6B6B6B]">
            <span className="font-medium">Padrão & Checklists</span>
            <Award className="w-4 h-4 text-[#8A6D36]" />
          </div>
          <div>
            <p className="text-2xl font-heading font-semibold text-[#171717] tabular-nums">
              {teamMetrics.avgQualityPct !== null ? `${teamMetrics.avgQualityPct}%` : '—'}
            </p>
            <p className="text-xs text-[#6B6B6B] mt-0.5 tabular-nums">
              {teamMetrics.evaluatedCount > 0
                ? `${teamMetrics.evaluatedCount} avaliados este mês`
                : 'Aguardando avaliações diárias'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            setFilterType((prev) => (prev === 'missing_bio' ? 'all' : 'missing_bio'))
          }
          className={`text-left bg-white border rounded-2xl p-4 flex flex-col justify-between gap-2 shadow-[0_1px_3px_rgba(23,23,23,0.03)] transition-all cursor-pointer ${
            filterType === 'missing_bio'
              ? 'border-[#B89B5E] ring-1 ring-[#B89B5E]/30 bg-[#FAF9F7]'
              : 'border-[#E5E2DC] hover:border-[#DCCFB3]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#6B6B6B]">
            <span className="font-medium">Perfis com “Sobre”</span>
            <Quote className="w-4 h-4 text-[#8A6D36]" />
          </div>
          <div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-heading font-semibold text-[#171717] tabular-nums">
                {teamMetrics.withBioCount}/{professionals.length}
              </span>
              {teamMetrics.missingBioCount > 0 ? (
                <span className="text-xs font-medium text-[#8A6D36]">
                  · {teamMetrics.missingBioCount} pendentes
                </span>
              ) : (
                <span className="text-xs font-medium text-emerald-700">· 100% completo</span>
              )}
            </div>
            <p className="text-xs text-[#6B6B6B] mt-0.5">
              {filterType === 'missing_bio'
                ? 'Mostrando pendentes (clique para limpar)'
                : 'Clique para filtrar quem falta preencher'}
            </p>
          </div>
        </button>
      </div>

      {/* Collapsible Active Invites */}
      {canManageTeam && pendingInvites.length > 0 && (
        <Card className="border border-[#DCCFB3] bg-white rounded-2xl shadow-[0_1px_3px_rgba(23,23,23,0.03)] overflow-hidden">
          <CardHeader
            onClick={() => {
              const nextVal = !isInvitesCollapsed;
              setIsInvitesCollapsed(nextVal);
              localStorage.setItem('lumiere_invites_section_collapsed', String(nextVal));
            }}
            className="pb-3 flex flex-row items-center justify-between gap-4 select-none hover:bg-[#FAF9F7] transition-colors cursor-pointer"
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <CardTitle className="text-sm font-heading font-semibold flex items-center gap-2 text-[#171717]">
                  <Link2 className="w-4 h-4 text-[#8A6D36]" /> Links de Convite Ativos
                </CardTitle>
                <span className="text-[11px] font-medium text-[#8A6D36] tabular-nums">
                  · {pendingInvites.length} ativo{pendingInvites.length === 1 ? '' : 's'}
                </span>
              </div>
              <CardDescription className="text-xs mt-0.5 hidden sm:block text-[#6B6B6B]">
                Copie e envie para novos profissionais ou gerentes se registrarem em sua equipe.
              </CardDescription>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {invites.some((i) => i.inviteType === 'function_link' && i.status === 'pending') && (
                <Button
                  onClick={(e) => {
                    e.stopPropagation();
                    copyGroupMessage();
                  }}
                  variant="outline"
                  size="sm"
                  className="border-[#DCCFB3] hover:border-[#B89B5E] text-[#8A6D36] hover:bg-[#FAF9F7] bg-white rounded-xl h-8 px-3 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Copiar Links Grupo</span>
                  <span className="md:hidden">Grupo</span>
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  const nextVal = !isInvitesCollapsed;
                  setIsInvitesCollapsed(nextVal);
                  localStorage.setItem('lumiere_invites_section_collapsed', String(nextVal));
                }}
                className="text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F0EFEC] rounded-xl h-8 px-2.5 text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                {isInvitesCollapsed ? (
                  <>
                    <ChevronDown className="w-4 h-4 text-[#8A6D36]" /> Expandir
                  </>
                ) : (
                  <>
                    <ChevronUp className="w-4 h-4 text-[#8A6D36]" /> Ocultar
                  </>
                )}
              </Button>
            </div>
          </CardHeader>
          {!isInvitesCollapsed && (
            <CardContent className="space-y-2.5 p-4 border-t border-[#E5E2DC] bg-[#FAF9F7]">
              {pendingInvites.map((invite) => {
                const link = `${window.location.origin}/cadastro-profissional?invite=${invite.id}`;
                const isCopied = copiedLink === link;
                const isFunctionLink = invite.inviteType === 'function_link';

                const roleDisplay = roleTranslations[invite.role] || invite.role;
                const specialtyDisplay = invite.specialty || invite.category || roleDisplay;

                return (
                  <div
                    key={invite.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between p-3 bg-white border border-[#E5E2DC] rounded-xl gap-3 hover:border-[#DCCFB3] transition-colors"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold text-[#171717] flex items-center gap-2 flex-wrap">
                        <span>{specialtyDisplay}</span>
                        <span className="text-[10px] font-medium text-[#8A6D36] bg-[#F5F1E9] px-2 py-0.5 rounded-md">
                          {isFunctionLink
                            ? 'Link por Função'
                            : roleTranslations[invite.inviteType] || invite.inviteType}
                        </span>
                      </p>
                      <p className="text-[11px] text-[#6B6B6B] truncate tabular-nums">
                        {isFunctionLink
                          ? `Acessos: ${invite.usesCount || 0}/${invite.maxUses || 1} · Expira em ${formatInviteExpiry(invite.expiresAt)}`
                          : invite.email
                            ? `Exclusivo para: ${invite.email}`
                            : 'Acesso aberto para equipe'}
                      </p>
                    </div>

                    <div className="flex gap-1.5 shrink-0 flex-wrap justify-end">
                      <Button
                        onClick={() => copyToClipboard(link)}
                        className="bg-[#171717] hover:bg-[#2C2A26] text-white flex items-center gap-1 h-8 rounded-lg text-xs px-3 font-medium whitespace-nowrap"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {isCopied ? 'Copiado!' : 'Copiar Link'}
                      </Button>

                      {isFunctionLink && (
                        <>
                          <Button
                            onClick={async () => {
                              const specStr = invite.specialty || invite.role;
                              const msg = `Você recebeu um convite para acessar o LumièreOS do ${salonData?.name} como ${specStr}. Acesse o link e conclua seu cadastro: ${link}`;
                              const copied = await copyTextToClipboard(msg);
                              if (copied) toast.success('Mensagem individual copiada!');
                              else toast.error('Não foi possível copiar a mensagem.');
                            }}
                            variant="outline"
                            className="border-[#E5E2DC] text-[#171717] hover:bg-[#FAF9F7] flex items-center gap-1 h-8 rounded-lg text-xs px-2.5 whitespace-nowrap"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-[#8A6D36]" />
                            Mensagem
                          </Button>

                          <a
                            href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                              `Você recebeu um convite para acessar o LumièreOS do ${salonData?.name} como ${invite.specialty || invite.role}. Acesse o link e conclua seu cadastro: ${link}`
                            )}`}
                            target="_blank"
                            rel="noreferrer"
                            className="bg-[#1F8B50] hover:bg-[#197241] flex items-center gap-1 h-8 rounded-lg text-xs px-2.5 text-white font-medium transition-colors whitespace-nowrap"
                          >
                            <Share2 className="w-3 h-3" />
                            WhatsApp
                          </a>
                        </>
                      )}

                      <Button
                        variant="ghost"
                        onClick={() => cancelInvite(invite.id)}
                        className="text-[#6B6B6B] hover:text-red-600 hover:bg-red-50 h-8 w-8 p-0 rounded-lg flex items-center justify-center transition-colors"
                        title="Cancelar convite"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          )}
        </Card>
      )}

      {canManageTeam && salonData && (
        <TeamAccessPanel
          salonId={salonData.id}
          ownerId={salonData.ownerId}
          currentUserId={currentUser?.uid}
          users={salonUsers}
          canEditPermissions={isAdmin || (!!currentUser?.uid && salonData.ownerId === currentUser.uid) || userData?.role === 'owner'}
          canBlock={canManageTeam}
          professionalsCanContactClients={salonData.teamPolicy?.professionalsCanContactClients === true}
          onUserChanged={(userId, patch) =>
            setSalonUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, ...patch } : u)))
          }
          onUserRemoved={(userId) => setSalonUsers((prev) => prev.filter((u) => u.id !== userId))}
        />
      )}

      {/* Search, Segmented Filter Tabs & View Toggle */}
      <div className="bg-white border border-[#E5E2DC] rounded-2xl p-4 space-y-3 shadow-[0_1px_3px_rgba(23,23,23,0.03)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Buscar por nome, 'Sobre', especialidade, Instagram ou e-mail..."
            containerClassName="flex-1 max-w-xl"
            className="h-10 bg-[#FAF9F7] border-[#E5E2DC] focus:border-[#B89B5E] rounded-xl text-xs text-[#171717]"
            showClearText={true}
          />

          <div className="flex items-center gap-1.5 self-end md:self-auto bg-[#FAF9F7] p-1 rounded-xl border border-[#E5E2DC]">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-[#171717] shadow-sm border border-[#E5E2DC]'
                  : 'text-[#6B6B6B] hover:text-[#171717]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 text-[#8A6D36]" /> Cartões 360°
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white text-[#171717] shadow-sm border border-[#E5E2DC]'
                  : 'text-[#6B6B6B] hover:text-[#171717]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 text-[#8A6D36]" /> Tabela Comparativa
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {[
            { id: 'all', label: `Todos (${professionals.length})` },
            { id: 'online', label: `Online agora (${teamMetrics.onlineCount})` },
            { id: 'active', label: `Ativos (${teamMetrics.activeCount})` },
            { id: 'inactive', label: `Inativos (${professionals.length - teamMetrics.activeCount})` },
            {
              id: 'manager',
              label: `Gerentes (${professionals.filter((p) => p.role === 'manager').length})`,
            },
            {
              id: 'professional',
              label: `Profissionais (${professionals.filter((p) => p.role === 'professional').length})`,
            },
            { id: 'has_bio', label: `Com "Sobre" (${teamMetrics.withBioCount})` },
            { id: 'missing_bio', label: `Sem "Sobre" (${teamMetrics.missingBioCount})` },
          ].map((tab) => {
            const isSelected = filterType === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() =>
                  setFilterType(
                    tab.id as
                      | 'all'
                      | 'online'
                      | 'active'
                      | 'inactive'
                      | 'manager'
                      | 'professional'
                      | 'has_bio'
                      | 'missing_bio'
                  )
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap cursor-pointer border ${
                  isSelected
                    ? 'bg-[#171717] text-white border-[#171717]'
                    : 'bg-[#FAF9F7] border-[#E5E2DC] text-[#55534F] hover:border-[#DCCFB3] hover:text-[#171717]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {teamMetrics.otherOnlineUsers.length > 0 && (
          <div className="pt-2 border-t border-[#E5E2DC] flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#55534F]">
            <span className="font-medium text-[#171717]">Gestão online agora:</span>
            {teamMetrics.otherOnlineUsers.map(({ user, presence }) => (
              <span key={user.id} className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                <span className="font-medium text-[#171717]">{user.fullName}</span>
                <span className="text-[#6B6B6B]">({capitalizeRole(user.role)})</span>
                <span className="text-[#C5C0B6]" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-[#55534F]">
                  <DeviceCategoryIcon category={presence.deviceCategory} className="w-3.5 h-3.5 text-[#8A6D36]" />
                  {presence.deviceShortLabel}
                  {presence.isPwa ? ' (App)' : ''}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Empty State */}
      {filteredProfs.length === 0 ? (
        <Card className="border-[#E5E2DC] bg-white rounded-2xl">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-12 h-12 rounded-full bg-[#FAF9F7] flex items-center justify-center mb-4 border border-[#E5E2DC]">
              <UserMinus className="w-5 h-5 text-[#8A6D36]" />
            </div>
            <h3 className="text-sm font-semibold text-[#171717] mb-1">
              Nenhum profissional correspondente
            </h3>
            <p className="text-[#6B6B6B] text-xs max-w-sm">
              Ajuste os filtros ou a busca para visualizar os perfis cadastrados na sua equipe.
            </p>
          </CardContent>
        </Card>
      ) : viewMode === 'table' ? (
        /* Comparative Executive Table View */
        <div className="bg-white border border-[#E5E2DC] rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(23,23,23,0.03)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAF9F7] border-b border-[#E5E2DC] text-[11px] uppercase tracking-wider text-[#6B6B6B] font-semibold">
                  <th className="py-3.5 px-4">Profissional</th>
                  <th className="py-3.5 px-4">Online & Dispositivo</th>
                  <th className="py-3.5 px-4">Perfil & “Sobre”</th>
                  <th className="py-3.5 px-4 text-right">Produção Mês</th>
                  <th className="py-3.5 px-4 text-right">Meta</th>
                  <th className="py-3.5 px-4 text-right">Checklist</th>
                  <th className="py-3.5 px-4 text-right">Comissão</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E2DC] text-xs">
                {filteredProfs.map((prof) => {
                  const rankIndex = rankedPerformance.findIndex((r) => r.prof.id === prof.id);
                  const perf = rankIndex >= 0 ? rankedPerformance[rankIndex] : null;
                  return (
                    <tr
                      key={prof.id}
                      onClick={() => openProfile360(prof)}
                      className="hover:bg-[#FAF9F7] transition-colors cursor-pointer group"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3 min-w-[200px]">
                          {prof.resolvedPhoto ? (
                            <img
                              src={prof.resolvedPhoto}
                              alt={prof.name}
                              className="w-9 h-9 rounded-full object-cover border border-[#DCCFB3] shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-[#F5F1E9] border border-[#DCCFB3] flex items-center justify-center text-[#8A6D36] font-semibold text-xs shrink-0">
                              {getInitials(prof.name)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-[#171717] group-hover:text-[#8A6D36] transition-colors truncate flex items-center gap-1.5">
                              <span>{prof.name}</span>
                              {rankIndex >= 0 && rankIndex < 3 && (
                                <span className="text-[10px] font-semibold text-[#8A6D36] tabular-nums">
                                  #{rankIndex + 1}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6B6B6B] truncate">
                              {prof.displayFunction} · {capitalizeRole(prof.role)}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <PresenceSummaryInline resolved={prof.presence} theme="light" />
                      </td>

                      <td className="py-3.5 px-4 max-w-[280px]">
                        {prof.hasAbout ? (
                          <div className="space-y-0.5">
                            <p className="text-[#171717] font-medium truncate">
                              {prof.resolvedHeadline || 'Perfil preenchido'}
                            </p>
                            <p className="text-[11px] text-[#6B6B6B] line-clamp-1">
                              {prof.resolvedBio}
                            </p>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#8A6D36]">
                            <AlertCircle className="w-3.5 h-3.5" /> “Sobre” pendente ({prof.completenessPct}%)
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right font-medium text-[#171717] tabular-nums whitespace-nowrap">
                        {perf ? formatBRL(perf.totalProduction) : '—'}
                      </td>

                      <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                        {perf && perf.targetAmount > 0 ? (
                          <span
                            className={`font-semibold ${
                              perf.goalProgressPct >= 100
                                ? 'text-emerald-700'
                                : perf.goalProgressPct >= 75
                                  ? 'text-[#8A6D36]'
                                  : 'text-[#55534F]'
                            }`}
                          >
                            {Math.round(perf.goalProgressPct)}%
                          </span>
                        ) : (
                          <span className="text-[#9E998E]">Sem meta</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                        {perf?.hasEvaluations ? (
                          <span className="font-medium text-[#171717]">
                            {Math.round(perf.avgScorePercent)}%
                          </span>
                        ) : (
                          <span className="text-[#9E998E]">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap text-[#55534F]">
                        {prof.commissionRate !== undefined ? `${prof.commissionRate}%` : '—'}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#171717]">
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              prof.isActive ? 'bg-emerald-600' : 'bg-[#B5B0A6]'
                            }`}
                          />
                          {prof.isActive ? 'Ativo' : 'Inativo'}
                        </span>
                        {prof.linkedUser?.accessBlocked && (
                          <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                            <Lock className="w-3 h-3" /> Acesso bloqueado
                          </span>
                        )}
                      </td>

                      <td
                        className="py-3.5 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openProfile360(prof)}
                            className="h-8 px-2.5 text-xs text-[#8A6D36] hover:bg-[#F5F1E9] rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" /> Ver 360°
                          </Button>
                          {canManageTeam && (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => openEdit(prof)}
                              className="h-8 w-8 text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F0EFEC] rounded-lg"
                              title="Editar"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          {canManageTeam && prof.linkedUser && prof.linkedUser.id !== currentUser?.uid && prof.linkedUser.role !== 'owner' && (
                            <Button
                              variant="ghost"
                              size="icon"
                              disabled={accessBusyId === prof.id}
                              onClick={() => toggleAccess(prof)}
                              className={`h-8 w-8 rounded-lg ${prof.linkedUser.accessBlocked ? 'text-red-600 hover:bg-red-50' : 'text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F0EFEC]'}`}
                              title={prof.linkedUser.accessBlocked ? 'Acesso bloqueado: clique para liberar' : 'Bloquear acesso ao sistema'}
                            >
                              {accessBusyId === prof.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : prof.linkedUser.accessBlocked ? <Lock className="w-3.5 h-3.5" /> : <LockOpen className="w-3.5 h-3.5" />}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Clean Atelier Light 360° Cards Grid */
        <div className="grid gap-5 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
          {filteredProfs.map((prof) => {
            const rankIndex = rankedPerformance.findIndex((r) => r.prof.id === prof.id);
            const perf = rankIndex >= 0 ? rankedPerformance[rankIndex] : null;
            const waDigits = sanitizePhoneDigits(prof.resolvedWhatsapp);

            return (
              <Card
                key={prof.id}
                className={`bg-white border rounded-2xl p-5 transition-all duration-200 shadow-[0_1px_3px_rgba(23,23,23,0.04)] flex flex-col justify-between group ${
                  prof.isActive
                    ? 'border-[#E5E2DC] hover:border-[#B89B5E] hover:shadow-[0_10px_28px_rgba(184,155,94,0.09)]'
                    : 'border-[#E5E2DC] opacity-70 bg-[#FAF9F7]'
                }`}
              >
                <div className="space-y-4">
                  {/* Top Header: Avatar + Name + Action Cluster (zero overlap!) */}
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => openProfile360(prof)}
                      className="flex items-center gap-3.5 min-w-0 text-left cursor-pointer"
                    >
                      {prof.resolvedPhoto ? (
                        <img
                          src={prof.resolvedPhoto}
                          alt={prof.name}
                          className="w-13 h-13 rounded-full object-cover border-2 border-[#DCCFB3] group-hover:border-[#B89B5E] shrink-0 transition-colors"
                        />
                      ) : (
                        <div className="w-13 h-13 rounded-full bg-[#F5F1E9] border border-[#DCCFB3] group-hover:border-[#B89B5E] flex items-center justify-center text-[#8A6D36] font-semibold text-sm shrink-0 select-none transition-colors">
                          {getInitials(prof.name)}
                        </div>
                      )}

                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <h4
                            className="text-[15px] font-heading font-semibold text-[#171717] truncate group-hover:text-[#8A6D36] transition-colors"
                            title={prof.name}
                          >
                            {prof.name}
                          </h4>
                          {rankIndex >= 0 && rankIndex < 3 && (
                            <span
                              className="text-[11px] font-semibold text-[#8A6D36] shrink-0 tabular-nums"
                              title="Posição no Ranking de Performance do Mês"
                            >
                              #{rankIndex + 1}
                            </span>
                          )}
                        </div>

                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8A6D36] truncate">
                          {prof.displayFunction}
                          <span className="text-[#6B6B6B] font-normal normal-case tracking-normal">
                            {' '}
                            · {capitalizeRole(prof.role)}
                          </span>
                        </p>

                        {prof.additionalFunctions && prof.additionalFunctions.length > 0 && (
                          <p className="text-[11px] text-[#6B6B6B] truncate">
                            Também: {prof.additionalFunctions.slice(0, 2).join(', ')}
                            {prof.additionalFunctions.length > 2
                              ? ` +${prof.additionalFunctions.length - 2}`
                              : ''}
                          </p>
                        )}
                      </div>
                    </button>

                    {canManageTeam && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => openEdit(prof)}
                          className="h-8 w-8 text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F0EFEC] rounded-lg"
                          title="Editar cadastro"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => toggleStatus(prof)}
                          className={`h-8 w-8 rounded-lg ${
                            prof.isActive
                              ? 'text-[#6B6B6B] hover:text-amber-700 hover:bg-amber-50'
                              : 'text-[#8A6D36] hover:bg-[#F5F1E9]'
                          }`}
                          title={prof.isActive ? 'Inativar profissional' : 'Ativar profissional'}
                        >
                          {prof.isActive ? (
                            <PowerOff className="w-3.5 h-3.5" />
                          ) : (
                            <Power className="w-3.5 h-3.5" />
                          )}
                        </Button>
                        {prof.linkedUser && prof.linkedUser.id !== currentUser?.uid && prof.linkedUser.role !== 'owner' && (
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={accessBusyId === prof.id}
                            onClick={() => toggleAccess(prof)}
                            className={`h-8 w-8 rounded-lg ${prof.linkedUser.accessBlocked ? 'text-red-600 hover:bg-red-50' : 'text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F0EFEC]'}`}
                            title={prof.linkedUser.accessBlocked ? 'Acesso bloqueado: clique para liberar' : 'Bloquear acesso ao sistema'}
                          >
                            {accessBusyId === prof.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : prof.linkedUser.accessBlocked ? <Lock className="w-3.5 h-3.5" /> : <LockOpen className="w-3.5 h-3.5" />}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDeleteClick(prof)}
                          className="h-8 w-8 text-[#6B6B6B] hover:text-red-600 hover:bg-red-50 rounded-lg"
                          title="Excluir profissional"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>

                  {/* Deletion Requested Alert */}
                  {(prof.status === 'deletion_requested' || prof.accountDeletionRequested) && (
                    <div className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      Solicitou exclusão de conta
                    </div>
                  )}

                  {/* "Sobre" & Headline Excerpt — Highlighted for Owners & Managers */}
                  <button
                    type="button"
                    onClick={() => openProfile360(prof, 'sobre')}
                    className="w-full text-left bg-[#FAF9F7] hover:bg-[#F5F1E9]/70 border border-[#E5E2DC] rounded-xl p-3.5 space-y-1.5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase tracking-wider font-semibold text-[#8A6D36] flex items-center gap-1">
                        <Quote className="w-3 h-3" /> Sobre (Minha Conta)
                      </span>
                      <span className="text-[10px] font-medium text-[#6B6B6B] tabular-nums">
                        Perfil {prof.completenessPct}%
                      </span>
                    </div>

                    {prof.resolvedHeadline && (
                      <p className="text-xs font-semibold text-[#171717] line-clamp-1">
                        {prof.resolvedHeadline}
                      </p>
                    )}

                    {prof.hasAbout ? (
                      <p className="text-xs text-[#55534F] leading-relaxed line-clamp-2">
                        {prof.resolvedBio}
                      </p>
                    ) : (
                      <p className="text-xs text-[#8B8881] italic">
                        Ainda sem “Sobre” cadastrado em Minha Conta. Clique para solicitar ou preencher.
                      </p>
                    )}

                    {prof.resolvedTags.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {prof.resolvedTags.slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="text-[10px] font-medium text-[#55534F] bg-white border border-[#E5E2DC] px-2 py-0.5 rounded-md"
                          >
                            #{tag}
                          </span>
                        ))}
                        {prof.resolvedTags.length > 3 && (
                          <span className="text-[10px] font-semibold text-[#8A6D36] px-1 py-0.5 tabular-nums">
                            +{prof.resolvedTags.length - 3}
                          </span>
                        )}
                      </div>
                    )}
                  </button>

                  {/* Contact & Social Quick Row */}
                  <div className="space-y-1.5 text-xs text-[#55534F]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Phone className="w-3.5 h-3.5 text-[#8A6D36] shrink-0" />
                        <span className="truncate tabular-nums">
                          {prof.resolvedWhatsapp || prof.phone || 'Telefone não informado'}
                        </span>
                      </div>

                      {/* Direct Social Icons */}
                      <div className="flex items-center gap-1 shrink-0">
                        {prof.resolvedInstagram && (
                          <a
                            href={`https://instagram.com/${prof.resolvedInstagram}`}
                            target="_blank"
                            rel="noreferrer"
                            className="h-7 px-2 rounded-lg bg-[#FAF9F7] hover:bg-[#F5F1E9] border border-[#E5E2DC] text-[11px] font-medium text-[#171717] inline-flex items-center gap-1 transition-colors"
                            title={`@${prof.resolvedInstagram}`}
                          >
                            <Instagram className="w-3 h-3 text-[#8A6D36]" />
                            <span className="hidden sm:inline max-w-[90px] truncate">
                              @{prof.resolvedInstagram}
                            </span>
                          </a>
                        )}
                        {waDigits && (
                          <a
                            href={`https://wa.me/${waDigits}`}
                            target="_blank"
                            rel="noreferrer"
                            className="h-7 w-7 rounded-lg bg-[#FAF9F7] hover:bg-emerald-50 border border-[#E5E2DC] hover:border-emerald-200 text-emerald-700 inline-flex items-center justify-center transition-colors"
                            title="Abrir WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {prof.resolvedLinkedin && (
                          <a
                            href={ensureUrlProtocol(prof.resolvedLinkedin)}
                            target="_blank"
                            rel="noreferrer"
                            className="h-7 w-7 rounded-lg bg-[#FAF9F7] hover:bg-[#F5F1E9] border border-[#E5E2DC] text-[#171717] inline-flex items-center justify-center transition-colors"
                            title="LinkedIn"
                          >
                            <Linkedin className="w-3.5 h-3.5 text-[#8A6D36]" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="w-3.5 h-3.5 text-[#8A6D36] shrink-0" />
                      <span className="truncate" title={prof.email}>
                        {prof.email || 'E-mail não informado'}
                      </span>
                    </div>

                    <div className="pt-1">
                      <PresenceSummaryInline resolved={prof.presence} theme="light" />
                    </div>
                  </div>

                  {/* Performance Snapshot Bar (if available) */}
                  {perf && (perf.targetAmount > 0 || perf.hasEvaluations || perf.totalProduction > 0) && (
                    <button
                      type="button"
                      onClick={() => openProfile360(prof, 'performance')}
                      className="w-full text-left pt-2.5 border-t border-[#E5E2DC] space-y-1.5 cursor-pointer group/perf"
                    >
                      <div className="flex items-center justify-between text-[11px] tabular-nums">
                        <span className="font-medium text-[#55534F] flex items-center gap-1">
                          <Target className="w-3.5 h-3.5 text-[#8A6D36]" />
                          {perf.targetAmount > 0
                            ? `Meta: ${Math.round(perf.goalProgressPct)}% (${formatBRL(perf.totalProduction)})`
                            : `Produção: ${formatBRL(perf.totalProduction)}`}
                        </span>
                        {perf.hasEvaluations && (
                          <span className="font-semibold text-[#171717]">
                            Checklist {Math.round(perf.avgScorePercent)}%
                          </span>
                        )}
                      </div>
                      {perf.targetAmount > 0 && (
                        <div className="h-1.5 w-full bg-[#F0EFEC] rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              perf.goalProgressPct >= 100
                                ? 'bg-emerald-600'
                                : 'bg-[#B89B5E]'
                            }`}
                            style={{ width: `${Math.min(100, perf.goalProgressPct)}%` }}
                          />
                        </div>
                      )}
                    </button>
                  )}

                  {/* Sprint Final Goal Near Alert */}
                  {perf?.isNearGoal && (
                    <div
                      id={`goal-near-alert-${prof.id}`}
                      className="bg-[#F5F1E9] border border-[#DCCFB3] rounded-xl p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-[#8A6D36]">
                        <span className="text-[11px] uppercase tracking-wider">
                          Sprint Final da Meta
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {Math.round(perf.goalProgressPct)}%
                        </span>
                      </div>
                      <p className="text-[11px] text-[#55534F] leading-relaxed tabular-nums">
                        Faltam apenas{' '}
                        <strong className="text-[#171717]">
                          {formatBRL(Math.max(0, perf.targetAmount - perf.totalProduction))}
                        </strong>{' '}
                        para atingir {formatBRL(perf.targetAmount)}.
                      </p>
                    </div>
                  )}
                </div>

                {/* Clean Typographic Footer + Ficha 360° Trigger */}
                <div className="mt-4 pt-3 border-t border-[#E5E2DC] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] text-[#6B6B6B] min-w-0">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#171717] shrink-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          prof.isActive ? 'bg-emerald-600' : 'bg-[#B5B0A6]'
                        }`}
                      />
                      {prof.isActive ? 'Ativo' : 'Inativo'}
                    </span>
                    <span className="text-[#C5C0B6]">·</span>
                    <span className="truncate">{getOriginLabel(prof)}</span>
                    {prof.commissionRate !== undefined && (
                      <>
                        <span className="text-[#C5C0B6]">·</span>
                        <span className="tabular-nums shrink-0">{prof.commissionRate}% com.</span>
                      </>
                    )}
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openProfile360(prof)}
                    className="h-8 px-3 text-xs font-medium border-[#DCCFB3] text-[#8A6D36] hover:bg-[#F5F1E9] hover:border-[#B89B5E] rounded-lg shrink-0 whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5 mr-1.5" /> Ficha 360°
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* =====================================================================
          MODAL 360° DO PROFISSIONAL (Sobre, Redes Sociais, Performance, Gestão)
         ===================================================================== */}
      <Dialog
        open={Boolean(selectedProf)}
        onOpenChange={(open) => {
          if (!open) setSelectedProfId(null);
        }}
      >
        <DialogContent className="sm:max-w-[660px] max-h-[90vh] overflow-y-auto bg-white border-[#E5E2DC] text-[#171717] p-0">
          {selectedProf && (() => {
            const rankIdx = rankedPerformance.findIndex((r) => r.prof.id === selectedProf.id);
            const perf = rankIdx >= 0 ? rankedPerformance[rankIdx] : null;
            const waDigits = sanitizePhoneDigits(selectedProf.resolvedWhatsapp);
            const estimatedCommission =
              perf && selectedProf.commissionRate
                ? (perf.totalProduction * selectedProf.commissionRate) / 100
                : null;
            const whatsappProfileReminder = `Olá ${selectedProf.name.split(' ')[0]}! Tudo bem? Aqui é da gestão do ${salonData?.name || 'nosso espaço'}. Passando para pedir que você preencha seu texto "Sobre" e seu Instagram na aba "Minha Conta" do LumièreOS para deixar seu perfil completo para a equipe.`;

            return (
              <div>
                {/* Header Panel */}
                <div className="bg-[#FAF9F7] border-b border-[#E5E2DC] p-6">
                  <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                    {selectedProf.resolvedPhoto ? (
                      <img
                        src={selectedProf.resolvedPhoto}
                        alt={selectedProf.name}
                        className="w-18 h-18 rounded-full object-cover border-2 border-[#B89B5E] shrink-0"
                      />
                    ) : (
                      <div className="w-18 h-18 rounded-full bg-[#F5F1E9] border-2 border-[#DCCFB3] flex items-center justify-center text-[#8A6D36] font-semibold text-xl shrink-0">
                        {getInitials(selectedProf.name)}
                      </div>
                    )}

                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 pr-6">
                        <h3 className="text-xl font-heading font-semibold text-[#171717]">
                          {selectedProf.name}
                        </h3>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#171717]">
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              selectedProf.isActive ? 'bg-emerald-600' : 'bg-[#B5B0A6]'
                            }`}
                          />
                          {selectedProf.isActive ? 'Ativo' : 'Inativo'}
                        </span>
                      </div>

                      <p className="text-xs font-semibold uppercase tracking-wider text-[#8A6D36]">
                        {selectedProf.displayFunction}
                        <span className="text-[#6B6B6B] font-normal normal-case tracking-normal">
                          {' '}
                          · {capitalizeRole(selectedProf.role)}
                          {selectedProf.commissionRate !== undefined
                            ? ` · Comissão ${selectedProf.commissionRate}%`
                            : ''}
                        </span>
                      </p>

                      {selectedProf.resolvedHeadline && (
                        <p className="text-sm text-[#171717] font-medium pt-0.5">
                          {selectedProf.resolvedHeadline}
                        </p>
                      )}

                      {/* Quick Action Channels */}
                      <div className="flex flex-wrap items-center gap-2 pt-2">
                        {waDigits && (
                          <a
                            href={`https://wa.me/${waDigits}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-medium transition-colors"
                          >
                            <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                            <ExternalLink className="w-3 h-3 opacity-60" />
                          </a>
                        )}
                        {selectedProf.resolvedInstagram && (
                          <a
                            href={`https://instagram.com/${selectedProf.resolvedInstagram}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FAF9F7] hover:bg-[#F5F1E9] text-[#171717] border border-[#DCCFB3] text-xs font-medium transition-colors"
                          >
                            <Instagram className="w-3.5 h-3.5 text-[#8A6D36]" /> @
                            {selectedProf.resolvedInstagram}
                            <ExternalLink className="w-3 h-3 opacity-60" />
                          </a>
                        )}
                        {selectedProf.resolvedLinkedin && (
                          <a
                            href={ensureUrlProtocol(selectedProf.resolvedLinkedin)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FAF9F7] hover:bg-[#F5F1E9] text-[#171717] border border-[#E5E2DC] text-xs font-medium transition-colors"
                          >
                            <Linkedin className="w-3.5 h-3.5 text-[#8A6D36]" /> LinkedIn
                            <ExternalLink className="w-3 h-3 opacity-60" />
                          </a>
                        )}
                        {selectedProf.resolvedWebsite && (
                          <a
                            href={ensureUrlProtocol(selectedProf.resolvedWebsite)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FAF9F7] hover:bg-[#F5F1E9] text-[#171717] border border-[#E5E2DC] text-xs font-medium transition-colors"
                          >
                            <Globe className="w-3.5 h-3.5 text-[#8A6D36]" /> Portfólio / Site
                            <ExternalLink className="w-3 h-3 opacity-60" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Modal Tabs */}
                  <div className="flex items-center gap-1.5 mt-5 pt-4 border-t border-[#E5E2DC] overflow-x-auto">
                    {[
                      { id: 'sobre', label: 'Sobre & Especialidades' },
                      { id: 'performance', label: 'Desempenho do Mês' },
                      {
                        id: 'completude',
                        label: `Completude (${selectedProf.completenessPct}%)`,
                      },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() =>
                          setProfileModalTab(tab.id as 'sobre' | 'performance' | 'completude')
                        }
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                          profileModalTab === tab.id
                            ? 'bg-[#171717] text-white'
                            : 'bg-white border border-[#E5E2DC] text-[#55534F] hover:border-[#DCCFB3]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Modal Body */}
                <div className="p-6 space-y-5">
                  {profileModalTab === 'sobre' && (
                    <>
                      {/* Full "Sobre" Block */}
                      <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-2xl p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] uppercase tracking-wider font-semibold text-[#8A6D36] flex items-center gap-1.5">
                            <Quote className="w-3.5 h-3.5" /> Sobre o Profissional
                          </span>
                          <span className="text-[11px] text-[#6B6B6B]">
                            {selectedProf.linkedUser
                              ? 'Sincronizado com Minha Conta'
                              : getOriginLabel(selectedProf)}
                          </span>
                        </div>

                        {selectedProf.hasAbout ? (
                          <p className="text-sm text-[#171717] leading-relaxed whitespace-pre-line">
                            {selectedProf.resolvedBio}
                          </p>
                        ) : (
                          <div className="space-y-3 py-1">
                            <p className="text-sm text-[#6B6B6B] italic">
                              Este profissional ainda não cadastrou a apresentação “Sobre” em sua conta.
                            </p>
                            {canManageTeam && (
                              <div className="flex flex-wrap gap-2">
                                {waDigits && (
                                  <a
                                    href={`https://api.whatsapp.com/send?phone=${waDigits}&text=${encodeURIComponent(
                                      whatsappProfileReminder
                                    )}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1F8B50] hover:bg-[#197241] text-white text-xs font-medium transition-colors"
                                  >
                                    <Send className="w-3.5 h-3.5" /> Solicitar preenchimento via WhatsApp
                                  </a>
                                )}
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setSelectedProfId(null);
                                    openEdit(selectedProf);
                                  }}
                                  className="h-8 text-xs border-[#DCCFB3] text-[#8A6D36] hover:bg-[#F5F1E9]"
                                >
                                  <Edit2 className="w-3.5 h-3.5 mr-1.5" /> Preencher manualmente
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Especialidades & Funções */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="bg-white border border-[#E5E2DC] rounded-2xl p-4 space-y-2.5">
                          <span className="text-[11px] uppercase tracking-wider font-semibold text-[#6B6B6B] flex items-center gap-1.5">
                            <Briefcase className="w-3.5 h-3.5 text-[#8A6D36]" /> Funções no Estabelecimento
                          </span>
                          <div className="space-y-1.5 text-xs">
                            <p className="font-semibold text-[#171717]">
                              Principal: {selectedProf.displayFunction}
                            </p>
                            {selectedProf.additionalFunctions &&
                            selectedProf.additionalFunctions.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {selectedProf.additionalFunctions.map((fn) => (
                                  <span
                                    key={fn}
                                    className="px-2 py-0.5 rounded-md bg-[#FAF9F7] border border-[#E5E2DC] text-[#55534F] text-[11px]"
                                  >
                                    {fn}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[#6B6B6B]">Nenhuma função adicional registrada.</p>
                            )}
                          </div>
                        </div>

                        <div className="bg-white border border-[#E5E2DC] rounded-2xl p-4 space-y-2.5">
                          <span className="text-[11px] uppercase tracking-wider font-semibold text-[#6B6B6B] flex items-center gap-1.5">
                            <Hash className="w-3.5 h-3.5 text-[#8A6D36]" /> Tags & Especialidades (Minha Conta)
                          </span>
                          {selectedProf.resolvedTags.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {selectedProf.resolvedTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="px-2.5 py-1 rounded-lg bg-[#F5F1E9] border border-[#DCCFB3] text-[#8A6D36] text-xs font-medium"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-[#6B6B6B]">
                              Nenhuma tag de destaque informada ainda.
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Contact & Record Details */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                        <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3 space-y-0.5">
                          <span className="text-[10px] uppercase tracking-wider text-[#6B6B6B] flex items-center gap-1">
                            <Phone className="w-3 h-3 text-[#8A6D36]" /> Telefone
                          </span>
                          <p className="font-medium text-[#171717] tabular-nums">
                            {selectedProf.resolvedWhatsapp || selectedProf.phone || 'Não informado'}
                          </p>
                        </div>
                        <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3 space-y-0.5">
                          <span className="text-[10px] uppercase tracking-wider text-[#6B6B6B] flex items-center gap-1">
                            <Mail className="w-3 h-3 text-[#8A6D36]" /> E-mail
                          </span>
                          <p className="font-medium text-[#171717] truncate">
                            {selectedProf.email || 'Não informado'}
                          </p>
                        </div>
                        <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3 space-y-0.5">
                          <span className="text-[10px] uppercase tracking-wider text-[#6B6B6B] flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-[#8A6D36]" /> Ingresso
                          </span>
                          <p className="font-medium text-[#171717] tabular-nums">
                            {selectedProf.createdAt
                              ? new Date(selectedProf.createdAt).toLocaleDateString('pt-BR')
                              : '—'}
                          </p>
                        </div>
                        <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3 space-y-1">
                          <span className="text-[10px] uppercase tracking-wider text-[#6B6B6B] flex items-center gap-1">
                            <DeviceCategoryIcon category={selectedProf.presence.deviceCategory} className="w-3 h-3 text-[#8A6D36]" /> Acesso & Dispositivo
                          </span>
                          <PresenceSummaryInline resolved={selectedProf.presence} theme="light" />
                          {selectedProf.presence.deviceCategory && (
                            <p className="text-[11px] text-[#6B6B6B] truncate">
                              {selectedProf.presence.isPwa ? 'App PWA Instalado' : `Via ${selectedProf.presence.browser || 'Navegador'}`}
                              {selectedProf.presence.appVersion ? ` · v${selectedProf.presence.appVersion}` : ''}
                            </p>
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  {profileModalTab === 'performance' && (
                    <div className="space-y-4">
                      {perf ? (
                        <>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3.5">
                              <span className="text-[11px] text-[#6B6B6B]">Produção Mês</span>
                              <p className="text-lg font-heading font-semibold text-[#171717] tabular-nums mt-0.5">
                                {formatBRL(perf.totalProduction)}
                              </p>
                            </div>
                            <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3.5">
                              <span className="text-[11px] text-[#6B6B6B]">Progresso Meta</span>
                              <p className="text-lg font-heading font-semibold text-[#8A6D36] tabular-nums mt-0.5">
                                {perf.targetAmount > 0 ? `${Math.round(perf.goalProgressPct)}%` : '—'}
                              </p>
                            </div>
                            <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3.5">
                              <span className="text-[11px] text-[#6B6B6B]">Checklists</span>
                              <p className="text-lg font-heading font-semibold text-[#171717] tabular-nums mt-0.5">
                                {perf.hasEvaluations ? `${Math.round(perf.avgScorePercent)}%` : '—'}
                              </p>
                            </div>
                            <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3.5">
                              <span className="text-[11px] text-[#6B6B6B]">Ranking Equipe</span>
                              <p className="text-lg font-heading font-semibold text-[#171717] tabular-nums mt-0.5">
                                #{rankIdx + 1}{' '}
                                <span className="text-xs font-normal text-[#6B6B6B]">
                                  de {rankedPerformance.length}
                                </span>
                              </p>
                            </div>
                          </div>

                          <div className="bg-white border border-[#E5E2DC] rounded-2xl p-4 space-y-3">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-[#171717] flex items-center gap-1.5">
                                <Target className="w-4 h-4 text-[#8A6D36]" /> Objetivo Mensal
                              </span>
                              <span className="text-[#6B6B6B] tabular-nums">
                                {perf.targetAmount > 0
                                  ? `Meta: ${formatBRL(perf.targetAmount)}`
                                  : 'Sem meta individual definida neste mês'}
                              </span>
                            </div>

                            {perf.targetAmount > 0 && (
                              <>
                                <div className="h-2 w-full bg-[#F0EFEC] rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      perf.goalProgressPct >= 100 ? 'bg-emerald-600' : 'bg-[#B89B5E]'
                                    }`}
                                    style={{ width: `${Math.min(100, perf.goalProgressPct)}%` }}
                                  />
                                </div>
                                <p className="text-xs text-[#6B6B6B] tabular-nums">
                                  {perf.goalProgressPct >= 100
                                    ? `Meta superada em ${formatBRL(perf.totalProduction - perf.targetAmount)}.`
                                    : `Faltam ${formatBRL(Math.max(0, perf.targetAmount - perf.totalProduction))} para atingir 100% da meta.`}
                                </p>
                              </>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                            <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3.5 flex items-center justify-between">
                              <span className="text-[#6B6B6B] flex items-center gap-1.5">
                                <Percent className="w-3.5 h-3.5 text-[#8A6D36]" /> Comissão Configurada
                              </span>
                              <span className="font-semibold text-[#171717] tabular-nums">
                                {selectedProf.commissionRate !== undefined
                                  ? `${selectedProf.commissionRate}%${
                                      estimatedCommission !== null
                                        ? ` (est. ${formatBRL(estimatedCommission)})`
                                        : ''
                                    }`
                                  : 'Não definida'}
                              </span>
                            </div>
                            <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3.5 flex items-center justify-between">
                              <span className="text-[#6B6B6B]">Faltas no Mês</span>
                              <span className="font-semibold text-[#171717] tabular-nums">
                                {perf.absencesCount}
                              </span>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-2xl p-6 text-center text-xs text-[#6B6B6B]">
                          Ainda não há dados de produção ou avaliação vinculados a este profissional no mês corrente.
                        </div>
                      )}
                    </div>
                  )}

                  {profileModalTab === 'completude' && (
                    <div className="space-y-4">
                      <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-2xl p-4 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#171717]">
                            Índice de Completude do Perfil
                          </span>
                          <span className="font-semibold text-[#8A6D36] tabular-nums">
                            {selectedProf.completenessPct}%
                          </span>
                        </div>
                        <div className="h-2 w-full bg-[#E5E2DC] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#B89B5E] rounded-full transition-all"
                            style={{ width: `${selectedProf.completenessPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        {[
                          { label: 'Foto de Perfil', ok: Boolean(selectedProf.resolvedPhoto) },
                          {
                            label: 'Título de Apresentação (Headline)',
                            ok: Boolean(selectedProf.resolvedHeadline),
                          },
                          { label: 'Texto “Sobre” (Bio)', ok: selectedProf.hasAbout },
                          {
                            label: 'WhatsApp de Contato',
                            ok: Boolean(selectedProf.resolvedWhatsapp),
                          },
                          {
                            label: 'Instagram, LinkedIn ou Site',
                            ok: Boolean(
                              selectedProf.resolvedInstagram ||
                                selectedProf.resolvedLinkedin ||
                                selectedProf.resolvedWebsite
                            ),
                          },
                        ].map((item) => (
                          <div
                            key={item.label}
                            className={`flex items-center justify-between p-3 rounded-xl border ${
                              item.ok
                                ? 'bg-white border-[#E5E2DC] text-[#171717]'
                                : 'bg-[#FAF9F7] border-[#DCCFB3] text-[#8A6D36]'
                            }`}
                          >
                            <span className="font-medium">{item.label}</span>
                            {item.ok ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            ) : (
                              <AlertCircle className="w-4 h-4 text-[#8A6D36] shrink-0" />
                            )}
                          </div>
                        ))}
                      </div>

                      {canManageTeam && selectedProf.missingFields.length > 0 && waDigits && (
                        <div className="flex justify-end pt-1">
                          <a
                            href={`https://api.whatsapp.com/send?phone=${waDigits}&text=${encodeURIComponent(
                              whatsappProfileReminder
                            )}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F8B50] hover:bg-[#197241] text-white text-xs font-medium transition-colors"
                          >
                            <Send className="w-3.5 h-3.5" /> Convidar profissional a completar perfil
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Footer Actions for Owner / Manager */}
                  {canManageTeam && (
                    <div className="pt-4 border-t border-[#E5E2DC] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => toggleStatus(selectedProf)}
                          className="h-9 text-xs border-[#E5E2DC] text-[#55534F] hover:bg-[#FAF9F7]"
                        >
                          {selectedProf.isActive ? (
                            <>
                              <PowerOff className="w-3.5 h-3.5 mr-1.5" /> Inativar
                            </>
                          ) : (
                            <>
                              <Power className="w-3.5 h-3.5 mr-1.5" /> Reativar
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDeleteClick(selectedProf)}
                          className="h-9 text-xs text-red-600 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Excluir
                        </Button>
                      </div>

                      <Button
                        type="button"
                        onClick={() => {
                          const target = selectedProf;
                          setSelectedProfId(null);
                          openEdit(target);
                        }}
                        className="h-9 px-4 text-xs bg-[#171717] hover:bg-[#2C2A26] text-white font-medium rounded-xl"
                      >
                        <Edit2 className="w-3.5 h-3.5 mr-1.5" /> Editar Dados & Comissão
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Exclusão Confirm Dialog */}
      <Dialog open={isConfirmOpen} onOpenChange={setIsConfirmOpen}>
        <DialogContent className="sm:max-w-[400px] bg-white border-[#E5E2DC] text-[#171717]">
          <DialogHeader>
            <DialogTitle className="font-heading font-semibold flex items-center gap-2 text-red-700">
              <Trash2 className="w-5 h-5" /> Excluir Profissional
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <p className="text-sm text-[#55534F] leading-relaxed">
              Tem certeza que deseja excluir o(a) profissional{' '}
              <strong className="text-[#171717]">{deletingProf?.name}</strong>?
            </p>
            <div className="text-xs text-red-700 bg-red-50 p-3 rounded-xl border border-red-200 font-medium">
              Esta ação é permanente e removerá as configurações e alocações de equipe associadas a este
              profissional no LumièreOS.
            </div>
            <div className="flex gap-2 justify-end pt-1">
              <Button
                variant="outline"
                onClick={() => {
                  setIsConfirmOpen(false);
                  setDeletingProf(null);
                }}
                className="rounded-xl border-[#E5E2DC] text-[#171717] hover:bg-[#FAF9F7] h-9 px-4 text-xs font-medium"
              >
                Cancelar
              </Button>
              <Button
                onClick={handleDeleteConfirm}
                className="bg-red-600 hover:bg-red-700 text-white rounded-xl h-9 px-4 text-xs font-semibold"
              >
                Excluir Definitivamente
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Team Unique Link Dialog */}
      <Dialog open={isTeamDialogOpen} onOpenChange={setIsTeamDialogOpen}>
        <DialogContent className="sm:max-w-[480px] bg-white border border-[#DCCFB3] text-[#171717] rounded-3xl p-6 shadow-xl">
          <DialogHeader>
            <DialogTitle className="font-heading font-semibold text-[#171717] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#8A6D36]" /> Link Único de Equipe (Lumière)
            </DialogTitle>
            <CardDescription className="text-xs text-[#6B6B6B]">
              Envie este link único no WhatsApp do grupo. Cada profissional escolherá sua função principal e
              secundárias por conta própria.
            </CardDescription>
          </DialogHeader>

          <div className="space-y-4 pt-3">
            <div className="flex items-center gap-2 bg-[#FAF9F7] border border-[#E5E2DC] p-3 rounded-xl select-all min-w-0">
              <span className="text-xs font-mono text-[#8A6D36] truncate flex-1">{teamInviteLink}</span>
              <Button
                size="icon"
                onClick={() => copyToClipboard(teamInviteLink)}
                className="h-7 w-7 bg-[#171717] text-white hover:bg-[#2C2A26] rounded-lg shrink-0"
              >
                {copiedLink === teamInviteLink ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </Button>
            </div>

            <div className="p-3.5 bg-[#FAF9F7] border border-[#E5E2DC] rounded-2xl space-y-2">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[#8A6D36]">
                Mensagem Sugerida para Grupos:
              </p>
              <pre className="text-xs font-sans text-[#55534F] leading-relaxed whitespace-pre-wrap select-all max-h-36 overflow-y-auto">
                {`Pessoal, segue o link para cadastro no LumièreOS do ${salonData?.name || 'nosso espaço'}. Acesse com sua conta Google, escolha sua função principal e marque também as funções extras que você realiza.\n\n${teamInviteLink}`}
              </pre>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                type="button"
                onClick={async () => {
                  const msg = `Pessoal, segue o link para cadastro no LumièreOS do ${salonData?.name || 'nosso espaço'}. Acesse com sua conta Google, escolha sua função principal e marque também as funções extras que você realiza.\n\n${teamInviteLink}`;
                  const copied = await copyTextToClipboard(msg);
                  if (copied) toast.success('Mensagem formatada copiada!');
                  else toast.error('Não foi possível copiar a mensagem.');
                }}
                variant="outline"
                className="border-[#E5E2DC] hover:border-[#B89B5E] text-[#171717] rounded-xl h-10 px-4 text-xs font-medium flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5 text-[#8A6D36]" /> Copiar Mensagem
              </Button>

              <a
                href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                  `Pessoal, segue o link para cadastro no LumièreOS do ${salonData?.name || 'nosso espaço'}. Acesse com sua conta Google, escolha sua função principal e marque também as funções extras que você realiza.\n\n${teamInviteLink}`
                )}`}
                target="_blank"
                rel="noreferrer"
                className="bg-[#1F8B50] hover:bg-[#197241] rounded-xl h-10 px-4 text-xs font-semibold flex items-center justify-center gap-1.5 text-white transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" /> Enviar WhatsApp
              </a>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
