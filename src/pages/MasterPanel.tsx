import React, { useState, useEffect } from 'react';
import { hasFixedDueDay02 } from '@/lib/fixedDueDay';
import { db } from '@/lib/firebase';
import { collection, query, getDocs, doc, updateDoc, onSnapshot, where, deleteField } from 'firebase/firestore';
import { Salon, PlanType, ActivationStatus, User } from '../types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { Loader2, Search, ShieldAlert, CheckCircle, Ban, RefreshCcw, LogOut, Home, Sparkles, Trash2, Zap, AlertTriangle, Monitor, Smartphone, Tablet, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Link } from 'react-router-dom';
import { APP_INFO } from '../config/appInfo';
import DemoControlCard from '../components/admin/DemoControlCard';
import MasterLumiCreditsTab from '../components/admin/MasterLumiCreditsTab';
import MasterLegacyMigrationTab from '../components/admin/MasterLegacyMigrationTab';
import MasterNfseCard from '../components/admin/MasterNfseCard';
import { formatDateBR } from '@/lib/utils';
import { DeviceCategory, resolvePresenceState } from '@/lib/devicePresence';
import { DeviceCategoryIcon, PresenceSummaryInline } from '@/components/DevicePresenceIndicator';

export default function MasterPanel() {
  const { logout, isPlatformAdmin, userData, diagnostics, currentUser } = useAuth();
  const [salons, setSalons] = useState<Salon[]>([]);
  const [bugReports, setBugReports] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filteredSalons, setFilteredSalons] = useState<Salon[]>([]);
  const [selectedSalon, setSelectedSalon] = useState<Salon | null>(null);
  const [dialogAction, setDialogAction] = useState<string>('');
  const [selectedPlan, setSelectedPlan] = useState<any>('start');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [founderMigrationOption, setFounderMigrationOption] = useState<'A' | 'B'>('A');

  // Estado para confirmação de pagamento manual pelo Master Admin
  const [manualPaymentForm, setManualPaymentForm] = useState({
    amount: 397,
    paymentMethod: 'PIX',
    dueDate: '2026-10-02',
    description: ''
  });
  const [submittingManualPayment, setSubmittingManualPayment] = useState(false);

  // Estado para definição de ciclo e forma de pagamento pelo Master Admin
  const [paymentSetupForm, setPaymentSetupForm] = useState({
    billingCycle: 'SEMIANNUALLY' as 'MONTHLY' | 'SEMIANNUALLY' | 'YEARLY',
    paymentMethod: 'CREDIT_CARD' as 'CREDIT_CARD' | 'PIX' | 'BOLETO'
  });
  const [submittingPaymentSetup, setSubmittingPaymentSetup] = useState(false);

  const [activeTab, setActiveTab] = useState<'salons' | 'presence' | 'bugs' | 'asaas' | 'demo' | 'lumi' | 'migration'>('salons');
  const [platformUsers, setPlatformUsers] = useState<User[]>([]);
  const [presenceTick, setPresenceTick] = useState(() => Date.now());
  const [presenceFilter, setPresenceFilter] = useState<'all' | 'online' | DeviceCategory>('all');
  const [presenceSearch, setPresenceSearch] = useState('');
  const [billingSettings, setAsaasSettings] = useState<any>({
    mode: 'sandbox' as 'sandbox' | 'production',
    apiKey: '',
    webhookToken: ''
  });
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncingProducts, setSyncingProducts] = useState(false);

  // States para homologação da Asaas
  const [testResult, setTestResult] = useState<any | null>(null);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [testEvent, setTestEvent] = useState('purchase_approved');
  const [testPlan, setTestPlan] = useState('start');
  const [testSalonId, setTestSalonId] = useState('');

  const executeWebhookTest = async () => {
    if (!currentUser) return;
    if (!testSalonId) {
      toast.error("Por favor, selecione ou informe o ID do salão para o teste.");
      return;
    }

    setTestingWebhook(true);
    setTestResult(null);

    let offerId = '';
    if (testPlan === 'start') offerId = billingSettings.startOfferId || 'off_simulated_start';
    else if (testPlan === 'founder') offerId = billingSettings.founderOfferId || 'off_simulated_founder';
    else if (testPlan === 'performance') offerId = billingSettings.performanceOfferId || 'off_simulated_performance';
    else if (testPlan === 'network') offerId = billingSettings.networkOfferId || 'off_simulated_network';
    else if (testPlan === 'enterprise') offerId = billingSettings.enterpriseOfferId || 'off_simulated_enterprise';

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/billing/webhook-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          salonId: testSalonId,
          offerId,
          subscriptionId: `sub_homolog_${Math.random().toString(36).substring(2, 11).toUpperCase()}`,
          orderId: `ord_homolog_${Math.random().toString(36).substring(2, 11).toUpperCase()}`,
          event: testEvent
        })
      });

      if (!res.ok) {
        throw new Error(await res.text() || 'Falha ao executar teste do webhook');
      }

      const data = await res.json();
      setTestResult(data);
      toast.success('Simulação de webhook executada com sucesso!');
    } catch (err: any) {
      console.error(err);
      toast.error(`Erro ao executar teste do webhook: ${err.message}`);
    } finally {
      setTestingWebhook(false);
    }
  };

  const fetchAsaasSettings = async () => {
    if (!currentUser) return;
    setLoadingSettings(true);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/billing/settings', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (!res.ok) {
        throw new Error(await res.text() || 'Falha ao buscar configurações');
      }
      const data = await res.json();
      setAsaasSettings({
        mode: data.mode || 'sandbox',
        apiKeySource: data.apiKeySource || 'none',
        hasWebhookToken: !!data.hasWebhookToken,
        productId: data.productId || '',
        startOfferId: data.startOfferId || '',
        founderOfferId: data.founderOfferId || '',
        performanceOfferId: data.performanceOfferId || '',
        networkOfferId: data.networkOfferId || '',
        enterpriseOfferId: data.enterpriseOfferId || ''
      });
    } catch (err: any) {
      console.error(err);
      toast.error(`Erro ao carregar configurações Asaas: ${err.message}`);
    } finally {
      setLoadingSettings(false);
    }
  };

  const saveAsaasSettings = async () => {
    if (!currentUser) return;
    setSavingSettings(true);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/billing/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(billingSettings)
      });
      if (!res.ok) {
        throw new Error(await res.text() || 'Falha ao salvar configurações');
      }
      toast.success('Configurações do Asaas salvas com sucesso!');
    } catch (err: any) {
      console.error(err);
      toast.error(`Erro ao salvar configurações Asaas: ${err.message}`);
    } finally {
      setSavingSettings(false);
    }
  };

  const testAsaasConnection = async () => {
    if (!currentUser) return;
    setSyncingProducts(true);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/billing/test-connection', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(billingSettings)
      });
      if (!res.ok) {
        throw new Error(await res.text() || 'Falha na conexão com a Asaas');
      }
      toast.success('Conexão com a Asaas bem-sucedida!');
    } catch (err: any) {
      console.error(err);
      toast.error(`Erro ao testar conexão Asaas: ${err.message}`);
    } finally {
      setSyncingProducts(false);
    }
  };

  const [runningMigrationScan, setRunningMigrationScan] = useState(false);

  const salonsWithHomologationIds = salons.filter(salon => {
    const sub = salon.providerSubscriptionId || "";
    const ord = salon.homologationOrderId || "";
    const off = salon.homologationOfferId || "";
    const lowerSub = sub.toLowerCase();
    const lowerOrd = ord.toLowerCase();
    const lowerOff = off.toLowerCase();
    return (
      lowerSub.includes("homolog") || lowerSub.includes("simulated") ||
      lowerOrd.includes("homolog") || lowerOrd.includes("simulated") ||
      lowerOff.includes("homolog") || lowerOff.includes("simulated")
    );
  });

  const runMigrationScan = async () => {
    setRunningMigrationScan(true);
    let count = 0;
    try {
      for (const salon of salonsWithHomologationIds) {
        if (!salon.billingRequiresMigration) {
          const salonRef = doc(db, 'salons', salon.id);
          await updateDoc(salonRef, {
            billingRequiresMigration: true,
            updatedAt: Date.now()
          });
          count++;
        }
      }
      if (count > 0) {
        toast.success(`${count} empresas identificadas com IDs simulados e marcadas para migração!`);
      } else {
        toast.info("Todas as empresas com IDs simulados já foram marcadas para migração.");
      }
    } catch (err: any) {
      console.error("Migration Scan Error:", err);
      toast.error(`Erro na varredura: ${err.message}`);
    } finally {
      setRunningMigrationScan(false);
    }
  };

  useEffect(() => {
    if (!isPlatformAdmin) {
       setLoading(false);
       return;
    }
    
    const q = query(collection(db, 'salons'));
    const unsubSalons = onSnapshot(q, (snapshot) => {
      const arr: Salon[] = [];
      snapshot.forEach((doc) => arr.push({ id: doc.id, ...doc.data() } as Salon));
      setSalons(arr.sort((a, b) => b.createdAt - a.createdAt));
      setLoading(false);
    }, (err) => {
      console.error("Salons load error:", err);
      setLoading(false);
    });

    const qB = query(collection(db, 'bugReports'));
    const unsubBugs = onSnapshot(qB, (snap) => {
        const arr: any[] = [];
        snap.forEach(d => arr.push({id: d.id, ...d.data()}));
        setBugReports(arr.sort((a,b) => b.createdAt - a.createdAt));
    }, (err) => {
        console.error("Error reading bug reports:", err);
    });

    const qUsers = query(collection(db, 'users'));
    const unsubUsers = onSnapshot(qUsers, (snap) => {
        const arr: User[] = [];
        snap.forEach(d => arr.push({ id: d.id, ...d.data() } as User));
        setPlatformUsers(arr);
    }, (err) => {
        console.error("Error reading users presence:", err);
    });
    
    return () => { unsubSalons(); unsubBugs(); unsubUsers(); };
  }, [isPlatformAdmin]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setPresenceTick(Date.now());
    }, 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const s = search.toLowerCase();
    if (s) {
      setFilteredSalons(salons.filter(salon => 
        salon.name.toLowerCase().includes(s) || 
        salon.ownerName.toLowerCase().includes(s) || 
        salon.ownerEmail.toLowerCase().includes(s) ||
        salon.phone.includes(s)
      ));
    } else {
      setFilteredSalons(salons);
    }
  }, [search, salons]);

  useEffect(() => {
    if (userData?.salonId) {
      setTestSalonId(userData.salonId);
    } else if (salons.length > 0 && !testSalonId) {
      setTestSalonId(salons[0].id);
    }
  }, [userData, salons]);

  const isSimulatedFounder = (salon: Salon) => {
    return salon.plan === 'founder' && (
      !salon.providerSubscriptionId ||
      salon.providerSubscriptionId.includes('simulated') ||
      salon.providerSubscriptionId.includes('homolog') ||
      salon.providerSubscriptionId === 'sub_simulated_dev'
    );
  };

  const openPaymentPaidDialog = (salon: Salon) => {
    setSelectedSalon(salon);
    setDialogAction('payment_paid');
    const planId = (salon as any).billing?.planId || salon.plan || 'professional';
    let defaultVal = 397;
    if (planId === 'essential') defaultVal = 197;
    else if (planId === 'performance') defaultVal = 597;
    
    const currentVal = Number((salon as any).billing?.value || defaultVal);
    const isEssenza = hasFixedDueDay02(salon.id);
    const nextDue = (salon as any).billing?.nextDueDate || (isEssenza ? '2026-10-02' : new Date().toISOString().split('T')[0]);

    setManualPaymentForm({
      amount: currentVal,
      paymentMethod: 'PIX',
      dueDate: nextDue,
      description: `Mensalidade LumièreOS — ${salon.name} (PIX Manual)`
    });
    setIsDialogOpen(true);
  };

  const handleSendPaymentIncentiveWhatsApp = (salon: Salon) => {
    const phone = salon.phone || (salon as any).billing?.mobilePhone || '';
    const cleanPhone = phone.replace(/\D/g, '');
    if (!cleanPhone) {
      toast.error('Telefone do estabelecimento não cadastrado.');
      return;
    }
    const isEssenza = hasFixedDueDay02(salon.id);
    const contactName = salon.ownerName || salon.name || 'Cliente';
    const message = encodeURIComponent(
      `Olá, ${contactName}! Tudo bem? Aqui é da equipe executiva do LumièreOS.\n\n` +
      `Entramos em contato para orientar sobre a definição da forma de pagamento da sua assinatura para o ${salon.name} (com vencimento todo dia 02).\n\n` +
      `Para sua comodidade, você pode escolher pagar via Cartão de Crédito Automático, Pix ou Boleto.\n\n` +
      `💎 Vantagens Especiais de Contratação:\n` +
      `• Plano Semestral: 10% de desconto real em todas as mensalidades + Atendimento VIP Prioritário no WhatsApp + Auditoria de Indicadores do Salão.\n` +
      `• Plano Anual: 15% de desconto máximo + Tarifa Congelada por 12 meses + Consultoria Estratégica Individual de Metas da Equipe.\n\n` +
      `Podemos te ajudar a cadastrar a melhor opção para o seu salão hoje?`
    );
    window.open(`https://wa.me/55${cleanPhone}?text=${message}`, '_blank');
  };

  const openDefinePaymentMethodDialog = (salon: Salon) => {
    setSelectedSalon(salon);
    setDialogAction('define_payment_method');
    const existingCycle = ((salon as any).billing?.billingCycle || 'SEMIANNUALLY') as any;
    const existingMethod = ((salon as any).billing?.paymentMethod || 'CREDIT_CARD') as any;
    setPaymentSetupForm({
      billingCycle: existingCycle,
      paymentMethod: existingMethod
    });
    setIsDialogOpen(true);
  };

  const confirmAction = async () => {
    if (!selectedSalon) return;
    
    try {
      const ref = doc(db, 'salons', selectedSalon.id);
      let updates: Partial<Salon> = { updatedAt: Date.now() };

      switch (dialogAction) {
        case 'approve':
          updates.activationStatus = 'active';
          updates.isActive = true;
          break;
        case 'block':
          updates.activationStatus = 'blocked';
          updates.isActive = false;
          break;
        case 'cancel':
          updates.activationStatus = 'canceled';
          updates.isActive = false;
          updates.deletedAt = Date.now();
          break;
        case 'reactivate':
          updates.activationStatus = 'active';
          updates.isActive = true;
          updates.deletedAt = 0;
          break;
        case 'founder':
          updates.plan = 'founder';
          break;
        case 'change_plan':
          updates.plan = selectedPlan;
          break;
        case 'payment_paid': {
          if (!currentUser) {
            toast.error('Usuário não autenticado.');
            return;
          }
          setSubmittingManualPayment(true);
          try {
            const token = await currentUser.getIdToken(true);
            const response = await fetch('/api/billing/manual-confirm', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
              },
              body: JSON.stringify({
                salonId: selectedSalon.id,
                amount: Number(manualPaymentForm.amount),
                dueDate: manualPaymentForm.dueDate,
                paymentMethod: manualPaymentForm.paymentMethod,
                description: manualPaymentForm.description
              })
            });
            const resData = await response.json().catch(() => ({}));
            if (!response.ok) {
              throw new Error(resData.error || 'Falha ao registrar pagamento manual.');
            }
            toast.success(resData.message || 'Pagamento manual confirmado com sucesso!');
            setIsDialogOpen(false);
            setSelectedSalon(null);
            return;
          } catch (err: any) {
            toast.error(err.message || 'Erro ao registrar pagamento manual.');
            return;
          } finally {
            setSubmittingManualPayment(false);
          }
        }
        case 'payment_overdue':
          updates.subscriptionStatus = 'overdue';
          updates.paymentStatus = 'overdue';
          break;
        case 'payment_cancel':
          updates.subscriptionStatus = 'canceled';
          updates.paymentStatus = 'canceled';
          updates.isActive = false;
          updates.activationStatus = 'canceled';
          break;
        case 'payment_reactivate':
          updates.subscriptionStatus = 'active';
          updates.paymentStatus = 'paid';
          updates.isActive = true;
          updates.activationStatus = 'active';
          case 'define_payment_method': {
          setSubmittingPaymentSetup(true);
          try {
            const cycle = paymentSetupForm.billingCycle || 'SEMIANNUALLY';
            const method = paymentSetupForm.paymentMethod || 'CREDIT_CARD';
            const discountPct = cycle === 'YEARLY' ? 15 : cycle === 'SEMIANNUALLY' ? 10 : 0;
            
            await updateDoc(ref, {
              'billing.paymentMethod': method,
              'billing.billingCycle': cycle,
              'billing.paymentMethodDefined': true,
              'billing.discountApplied': discountPct,
              'billing.paymentMethodConfiguredAt': new Date().toISOString(),
              'billing.updatedAt': new Date().toISOString(),
              updatedAt: Date.now()
            });

            toast.success(`Forma de pagamento definida com sucesso para ${selectedSalon.name}: Ciclo ${cycle} via ${method}.`);
            setIsDialogOpen(false);
            setSelectedSalon(null);
            return;
          } catch (err: any) {
            console.error('Erro ao definir pagamento pelo Master:', err);
            toast.error(err.message || 'Falha ao salvar preferências de pagamento.');
            return;
          } finally {
            setSubmittingPaymentSetup(false);
          }
        }
        case 'migrate_founder':
          if (founderMigrationOption === 'A') {
            if (!currentUser) {
              toast.error("Usuário não autenticado.");
              return;
            }
            const checkoutWindow = window.open('about:blank', '_blank');
            if (checkoutWindow) checkoutWindow.opener = null;
            try {
              const token = await currentUser.getIdToken(true);
              const response = await fetch('/api/billing/create-checkout', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                  salonId: selectedSalon.id,
                  planId: 'founder',
                  checkoutPurpose: 'activate_recurring',
                  email: selectedSalon.billingEmail || selectedSalon.ownerEmail || currentUser.email || ''
                })
              });
              if (!response.ok) {
                const text = await response.text();
                let errJson;
                try { errJson = JSON.parse(text); } catch (e) {}
                const errorMsg = errJson?.error || text || "Falha ao gerar o checkout de migração.";
                throw new Error(errorMsg);
              }
              const data = await response.json();
              if (data.checkoutUrl) {
                if (checkoutWindow) checkoutWindow.location.href = data.checkoutUrl;
                else window.location.assign(data.checkoutUrl);
                toast.success("Checkout gerado. O acesso atual permanecerá ativo até a confirmação do pagamento.");
                setIsDialogOpen(false);
                setSelectedSalon(null);
                return;
              } else {
                throw new Error("checkoutUrl não retornada pelo servidor.");
              }
            } catch (err: any) {
              checkoutWindow?.close();
              console.error("Option A migration error:", err);
              toast.error(`Erro: ${err.message || "Falha ao gerar faturamento Asaas."}`);
              return;
            }
          } else {
            // Opção B: manter a licença já paga em faturamento manual.
            // Não inventar vencimento, pagamento ou período; esses dados são preservados.
            updates.billingProvider = 'manual';
            updates.billingMode = 'manual_pix';
            updates.subscriptionStatus = 'active';
            updates.paymentStatus = 'paid';
            updates.isActive = true;
            updates.activationStatus = 'active';
            updates.billingRequiresMigration = false;

            const fieldsToDelete = [
              'pendingPlan',
              'pendingOfferId',
              'pendingCheckoutUrl',
              'pendingCheckoutEmail',
              'pendingRequestedAt',
              'pendingCheckoutPurpose',
              'pendingBillingActivation',
              'homologationCustomerId',
              'homologationOrderId',
              'homologationSubscriptionId',
              'homologationCheckoutUrl',
              'homologationOfferId',
              'homologationLastEventId',
              'homologationLastEvent',
              'homologationSubscriptionStatus',
              'homologationActivationStatus',
              'homologationPaymentStatus',
              'homologationNextBillingDate',
              'homologationLastPaymentAt',
              'homologationLastPaymentAmount',
              'homologationUpdatedAt'
            ];

            fieldsToDelete.forEach((field) => {
              (updates as any)[field] = deleteField();
            });

            const isNonProductionId = (value?: string | null) =>
              typeof value === 'string' && /(simulated|homolog|test)/i.test(value);

            if (isNonProductionId(selectedSalon.providerSubscriptionId)) (updates as any).providerSubscriptionId = deleteField();
            if (isNonProductionId(selectedSalon.homologationOrderId)) (updates as any).homologationOrderId = deleteField();
            if (isNonProductionId(selectedSalon.providerCustomerId)) (updates as any).providerCustomerId = deleteField();
            if (isNonProductionId(selectedSalon.homologationOfferId)) (updates as any).homologationOfferId = deleteField();
            if (selectedSalon.providerCheckoutUrl?.includes('simulated_checkout')) (updates as any).providerCheckoutUrl = deleteField();
          }
          break;
        default:
          return;
       }

      await updateDoc(ref, updates as any);
      toast.success('Ação realizada com sucesso!');
      setIsDialogOpen(false);
      setSelectedSalon(null);
    } catch (error: any) {
      console.error("Firestore Update Error:", error);
      toast.error(`Erro: ${error.message || 'Verifique suas permissões.'}`);
    }
  };

  const getStatusColor = (status: ActivationStatus) => {
    switch (status) {
      case 'active': return 'text-green-400 bg-green-500/20';
      case 'pending': return 'text-yellow-400 bg-yellow-500/20';
      case 'blocked': return 'text-orange-400 bg-orange-500/20';
      case 'canceled': return 'text-destructive bg-destructive/20';
      default: return 'text-muted-foreground bg-muted';
    }
  };

  const getStatusLabel = (status: ActivationStatus) => {
    switch (status) {
      case 'active': return 'Ativo';
      case 'pending': return 'Pendente';
      case 'blocked': return 'Bloqueado';
      case 'canceled': return 'Cancelado';
      default: return status;
    }
  };

  const handleUpdateBugStatus = async (bugId: string, newStatus: string) => {
    try {
      const ref = doc(db, 'bugReports', bugId);
      await updateDoc(ref, {
        status: newStatus,
        updatedAt: Date.now()
      });
      toast.success('Status do problema atualizado com sucesso!');
    } catch (error: any) {
      console.error("Bug update status error:", error);
      toast.error('Erro ao atualizar status do problema.');
    }
  };

  const getBugTypeLabel = (type: string) => {
    switch (type) {
      case 'bug': return 'Bug';
      case 'feature': return 'Melhoria';
      case 'question': return 'Dúvida';
      default: return type;
    }
  };

  const getBugPriorityClass = (priority: string) => {
    switch (priority) {
      case 'critical': return 'text-red-400 bg-red-500/10 border-red-500/20';
      case 'high': return 'text-orange-400 bg-orange-500/10 border-orange-500/20';
      case 'medium': return 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20';
      default: return 'text-sky-400 bg-sky-500/10 border-sky-500/20';
    }
  };

  const getBugPriorityLabel = (priority: string) => {
    switch (priority) {
      case 'critical': return 'Crítico';
      case 'high': return 'Alto';
      case 'medium': return 'Médio';
      default: return 'Baixo';
    }
  };

  const formatBugDate = (ts: any) => {
    if (!ts) return '-';
    if (ts.toDate) return ts.toDate().toLocaleString('pt-BR');
    if (ts.seconds) return new Date(ts.seconds * 1000).toLocaleString('pt-BR');
    return new Date(ts).toLocaleString('pt-BR');
  };

  if (loading) {
    return (
      <div className="min-h-dvh bg-background flex flex-col">
         <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
      </div>
    );
  }

  if (!isPlatformAdmin) {
    return (
      <div className="min-h-dvh bg-background/95 flex flex-col items-center justify-center p-4">
         <ShieldAlert className="w-16 h-16 text-destructive mb-4" />
         <h1 className="text-2xl font-bold mb-2 text-foreground">Acesso Negado</h1>
         <p className="text-muted-foreground mb-6">Você não tem permissão de Platform Admin.</p>
         <Button variant="outline" render={<Link to="/dashboard" />} nativeButton={false}>
            <Home className="w-4 h-4 mr-2" />Voltar ao Dashboard
         </Button>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex justify-between items-center bg-card p-6 rounded-2xl border border-border">
          <div>
            <h1 className="text-3xl font-heading flex items-center gap-3 text-destructive">
               <ShieldAlert className="w-8 h-8" />
               Painel Master
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">Controle absoluto de todas as instâncias da plataforma.</p>
            <p className="text-xs text-[#D4AF37] mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono select-none">
              <span>LumiereOS v{APP_INFO.version}</span>
              <span className="opacity-30">|</span>
              <span>Desenvolvedor: {APP_INFO.company}</span>
            </p>
          </div>
          <div className="flex gap-2">
            {userData?.salonId && (
              <Button variant="outline" className="border-border hover:bg-white/5" render={<Link to="/dashboard" />} nativeButton={false}>
                  <Home className="w-4 h-4 mr-2" /> Dashboard
              </Button>
            )}
            <Button variant="ghost" className="text-muted-foreground hover:text-white" onClick={logout}>
              <LogOut className="w-4 h-4 mr-2" /> Sair
            </Button>
          </div>
        </div>

        {diagnostics && (
          <Card className="border-border bg-black/40">
             <CardHeader>
               <CardTitle className="text-lg flex items-center gap-2 text-[#D4AF37]">
                 <RefreshCcw className="w-5 h-5 text-[#D4AF37] animate-pulse" />
                 Diagnóstico Avançado do Firebase & Firestore (Apenas Platform Admin)
               </CardTitle>
             </CardHeader>
             <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs font-mono">
                   <div className="space-y-2">
                      <div className="flex justify-between border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground">VITE_FIREBASE_PROJECT_ID:</span>
                         <span className="text-white text-right select-all font-medium">{diagnostics.firebaseProjectId}</span>
                      </div>
                      <div className="flex justify-between border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground">VITE_FIREBASE_AUTH_DOMAIN:</span>
                         <span className="text-white text-right select-all font-medium">{diagnostics.firebaseAuthDomain}</span>
                      </div>
                      <div className="flex justify-between border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground">UID Autenticado:</span>
                         <span className="text-white text-right select-all font-medium">{diagnostics.authUid || 'Nenhum'}</span>
                      </div>
                      <div className="flex justify-between border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground">E-mail Autenticado:</span>
                         <span className="text-white text-right select-all font-medium">{diagnostics.authEmail || 'Nenhum'}</span>
                      </div>
                   </div>
                   <div className="space-y-2">
                      <div className="flex justify-between border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground">users/&#123;uid&#125; encontrado:</span>
                         <span className={diagnostics.userDocExists === 'sim' ? 'text-green-400 font-bold' : 'text-red-400 font-bold'}>
                            {diagnostics.userDocExists}
                         </span>
                      </div>
                      <div className="flex justify-between border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground">salonId encontrado:</span>
                         <span className="text-white text-right select-all font-medium">{diagnostics.salonIdFound}</span>
                      </div>
                      <div className="flex justify-between border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground">Documentos em salons:</span>
                         <span className="text-white text-right font-medium">{diagnostics.salonsCount}</span>
                      </div>
                      <div className="flex flex-col border-b border-border/40 pb-1.5">
                         <span className="text-muted-foreground mb-1">Erro Firestore detectado:</span>
                         <span className={diagnostics.firestoreError === 'Sem erro' ? 'text-green-400 font-medium' : 'text-red-400 font-bold break-all'}>
                            {diagnostics.firestoreError}
                         </span>
                      </div>
                   </div>
                </div>
             </CardContent>
          </Card>
        )}

        {/* Navegação por Abas */}
        <div className="flex flex-wrap border-b border-border gap-2 pb-px mb-2 text-left">
          <button
            onClick={() => setActiveTab('salons')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-all relative whitespace-nowrap ${
              activeTab === 'salons'
                ? 'border-destructive text-destructive font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Empresas ({salons.length})
          </button>
          <button
            onClick={() => setActiveTab('presence')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-all relative whitespace-nowrap ${
              activeTab === 'presence'
                ? 'border-emerald-400 text-emerald-400 font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Online & Dispositivos ({platformUsers.filter((u) => resolvePresenceState(u.presence, presenceTick).isOnlineNow).length})
          </button>
          <button
            onClick={() => setActiveTab('demo')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-all relative whitespace-nowrap ${
              activeTab === 'demo'
                ? 'border-[#D4AF37] text-[#D4AF37] font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Demonstração
          </button>
          <button
            onClick={() => setActiveTab('bugs')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-all relative whitespace-nowrap ${
              activeTab === 'bugs'
                ? 'border-destructive text-destructive font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Problemas & Feedbacks ({bugReports.length})
          </button>
          <button
            onClick={() => {
              setActiveTab('asaas');
              fetchAsaasSettings();
            }}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-all relative whitespace-nowrap ${
              activeTab === 'asaas'
                ? 'border-destructive text-destructive font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Integração Asaas
          </button>
          <button
            onClick={() => setActiveTab('lumi')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-all relative whitespace-nowrap ${
              activeTab === 'lumi'
                ? 'border-destructive text-destructive font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Créditos Lumi IA
          </button>
          <button
            onClick={() => setActiveTab('migration')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-all relative whitespace-nowrap ${
              activeTab === 'migration'
                ? 'border-destructive text-destructive font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Migração de sistema
          </button>
        </div>

        {activeTab === 'migration' && <MasterLegacyMigrationTab salons={salons} />}

        {activeTab === 'lumi' && <MasterLumiCreditsTab salons={salons} />}

        {activeTab === 'demo' && (
          <DemoControlCard salonId={salons.find((salon) => /lumiere\s*beauty/i.test(salon.name || ''))?.id} />
        )}

        {activeTab === 'presence' && (() => {
          const usersWithPresence = platformUsers
            .map((u) => {
              const resolved = resolvePresenceState(u.presence, presenceTick);
              const salon = salons.find((s) => s.id === u.salonId);
              return { user: u, resolved, salonName: salon?.name || (u.role === 'platform_admin' ? 'Plataforma Master' : u.salonId || 'Sem salão') };
            })
            .sort((a, b) => {
              if (a.resolved.isOnlineNow !== b.resolved.isOnlineNow) {
                return a.resolved.isOnlineNow ? -1 : 1;
              }
              return (b.user.presence?.lastSeenAt || 0) - (a.user.presence?.lastSeenAt || 0);
            });

          const onlineList = usersWithPresence.filter((item) => item.resolved.isOnlineNow);
          const countByDevice = {
            ios: onlineList.filter((i) => i.resolved.deviceCategory === 'ios').length,
            android: onlineList.filter((i) => i.resolved.deviceCategory === 'android').length,
            ipad: onlineList.filter((i) => i.resolved.deviceCategory === 'ipad').length,
            tablet: onlineList.filter((i) => i.resolved.deviceCategory === 'tablet').length,
            desktop: onlineList.filter((i) => i.resolved.deviceCategory === 'desktop').length,
          };

          const filteredPresenceUsers = usersWithPresence.filter(({ user, resolved, salonName }) => {
            if (presenceFilter === 'online' && !resolved.isOnlineNow) return false;
            if (
              presenceFilter !== 'all' &&
              presenceFilter !== 'online' &&
              resolved.deviceCategory !== presenceFilter
            ) {
              return false;
            }
            if (!presenceSearch.trim()) return true;
            const q = presenceSearch.toLowerCase();
            return (
              (user.fullName || '').toLowerCase().includes(q) ||
              (user.email || '').toLowerCase().includes(q) ||
              salonName.toLowerCase().includes(q) ||
              resolved.deviceFullLabel.toLowerCase().includes(q)
            );
          });

          return (
            <Card className="border-border bg-black/40">
              <CardHeader className="space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-xl flex items-center gap-2 text-white">
                      <Users className="w-5 h-5 text-emerald-400" />
                      Presença Online & Dispositivos ({onlineList.length} online agora)
                    </CardTitle>
                    <p className="text-xs text-muted-foreground mt-1">
                      Monitoramento em tempo real de usuários ativos, sistema operacional, modo App PWA e versão em cache.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-300 tabular-nums">
                    <span className="inline-flex items-center gap-1.5"><Smartphone className="w-3.5 h-3.5 text-[#D4AF37]" /> iOS: <strong>{countByDevice.ios}</strong></span>
                    <span className="inline-flex items-center gap-1.5"><Smartphone className="w-3.5 h-3.5 text-emerald-400" /> Android: <strong>{countByDevice.android}</strong></span>
                    <span className="inline-flex items-center gap-1.5"><Tablet className="w-3.5 h-3.5 text-sky-400" /> iPad: <strong>{countByDevice.ipad}</strong></span>
                    <span className="inline-flex items-center gap-1.5"><Tablet className="w-3.5 h-3.5 text-amber-300" /> Tablet: <strong>{countByDevice.tablet}</strong></span>
                    <span className="inline-flex items-center gap-1.5"><Monitor className="w-3.5 h-3.5 text-zinc-300" /> Computador: <strong>{countByDevice.desktop}</strong></span>
                  </div>
                </div>

                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="relative max-w-md flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      placeholder="Buscar usuário, e-mail, salão ou dispositivo..."
                      className="pl-9 bg-card border-border"
                      value={presenceSearch}
                      onChange={(e) => setPresenceSearch(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: 'all', label: `Todos (${usersWithPresence.length})` },
                      { id: 'online', label: `Online (${onlineList.length})` },
                      { id: 'ios', label: 'iOS' },
                      { id: 'android', label: 'Android' },
                      { id: 'ipad', label: 'iPad' },
                      { id: 'tablet', label: 'Tablet' },
                      { id: 'desktop', label: 'Computador' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setPresenceFilter(tab.id as 'all' | 'online' | DeviceCategory)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                          presenceFilter === tab.id
                            ? 'bg-white text-black'
                            : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-border'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs uppercase bg-black/50 text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Usuário</th>
                        <th className="px-4 py-3">Empresa / Cargo</th>
                        <th className="px-4 py-3">Status & Dispositivo</th>
                        <th className="px-4 py-3">Acesso / Navegador</th>
                        <th className="px-4 py-3">Versão</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-xs">
                      {filteredPresenceUsers.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                            Nenhum usuário encontrado com os filtros atuais.
                          </td>
                        </tr>
                      ) : (
                        filteredPresenceUsers.map(({ user, resolved, salonName }) => (
                          <tr key={user.id} className="hover:bg-white/5 transition-colors">
                            <td className="px-4 py-3">
                              <div className="flex flex-col">
                                <span className="font-semibold text-white">{user.fullName || 'Usuário'}</span>
                                <span className="text-zinc-400 font-mono">{user.email}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-col">
                                <span className="text-white font-medium">{salonName}</span>
                                <span className="text-zinc-400 capitalize">{user.role}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <PresenceSummaryInline resolved={resolved} theme="dark" />
                            </td>
                            <td className="px-4 py-3 text-zinc-300 whitespace-nowrap">
                              {resolved.deviceCategory ? (
                                <span>
                                  {resolved.isPwa ? 'App PWA Instalado' : resolved.browser || 'Navegador'}
                                  {resolved.os ? ` · ${resolved.os}` : ''}
                                </span>
                              ) : (
                                <span className="text-zinc-500">Aguardando próximo acesso</span>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono text-zinc-400 whitespace-nowrap tabular-nums">
                              {resolved.appVersion ? `v${resolved.appVersion}` : '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          );
        })()}

        {activeTab === 'salons' && (
        <Card className="border-border bg-black/40">
           <CardHeader>
             <CardTitle className="text-xl">Empresas Cadastradas ({salons.length})</CardTitle>
           </CardHeader>
           <CardContent className="space-y-4">
              <div className="relative max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input 
                  placeholder="Buscar por salão, dono, email ou telefone..." 
                  className="pl-9 bg-card border-border"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs uppercase bg-black/50 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Salão / Dono</th>
                      <th className="px-4 py-3">Contato</th>
                      <th className="px-4 py-3">Plano</th>
                      <th className="px-4 py-3">Faturamento / Provedor</th>
                      <th className="px-4 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredSalons.map((salon) => {
                      const salonOnlineUsers = platformUsers
                        .filter((u) => u.salonId === salon.id)
                        .map((u) => ({ user: u, resolved: resolvePresenceState(u.presence, presenceTick) }))
                        .filter((entry) => entry.resolved.isOnlineNow);

                      return (
                      <tr key={salon.id} className="hover:bg-white/5 transition-colors">
                        <td className="px-4 py-3">
                           <div className="flex flex-col">
                             <span className="font-semibold text-white flex items-center gap-1.5 flex-wrap">
                               {salon.name}
                               {salon.isTutorial && (
                                 <span className="text-[9px] bg-indigo-500/20 text-indigo-400 px-1 rounded">Seeded Tutorial</span>
                               )}
                               {salon.billingRequiresMigration && (
                                 <span className="text-[9px] bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded border border-amber-500/30 flex items-center gap-0.5" title="Requer Migração de Faturamento">
                                   <ShieldAlert className="w-2.5 h-2.5" /> Requer Migração
                                 </span>
                               )}
                             </span>
                             <span className="text-xs text-muted-foreground">{salon.ownerName || '-'}</span>
                             {salonOnlineUsers.length > 0 && (
                               <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-emerald-400">
                                 <span className="inline-flex items-center gap-1 font-medium">
                                   <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                   {salonOnlineUsers.length} online:
                                 </span>
                                 {salonOnlineUsers.slice(0, 3).map(({ user, resolved }) => (
                                   <span key={user.id} className="inline-flex items-center gap-1 text-zinc-300">
                                     <DeviceCategoryIcon category={resolved.deviceCategory} className="w-3 h-3 text-[#D4AF37]" />
                                     <span>{user.fullName?.split(' ')[0]}</span>
                                     <span className="text-zinc-500">({resolved.deviceShortLabel}{resolved.isPwa ? ' App' : ''})</span>
                                   </span>
                                 ))}
                                 {salonOnlineUsers.length > 3 && (
                                   <span className="text-zinc-400">+{salonOnlineUsers.length - 3}</span>
                                 )}
                               </div>
                             )}
                           </div>
                        </td>
                        <td className="px-4 py-3">
                           <div className="flex flex-col text-xs font-mono">
                             <span className="text-white">{salon.ownerEmail}</span>
                             <span className="text-muted-foreground">{salon.phone}</span>
                           </div>
                        </td>
                        <td className="px-4 py-3">
                           <div className="flex flex-col gap-1">
                             <span className="uppercase text-xs font-bold text-white tracking-wide">{salon.plan || 'start'}</span>
                             <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium w-fit ${getStatusColor(salon.activationStatus)}`}>
                               {getStatusLabel(salon.activationStatus)}
                             </span>
                           </div>
                        </td>
                        <td className="px-4 py-3">
                           <div className="flex flex-col gap-1 text-xs">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-white uppercase text-[11px]">
                                  Provedor: {salon.billingProvider || (salon as any).billing?.provider || 'Nenhum'}
                                </span>
                                {(salon.billingProvider === 'manual_pix' || (salon as any).billing?.paymentMethod === 'PIX') && (
                                  <span className="text-[10px] bg-[#D4AF37]/20 text-[#D4AF37] border border-[#D4AF37]/35 px-1.5 py-0.5 rounded font-mono font-bold">
                                    PIX Manual
                                  </span>
                                )}
                                {((salon as any).billing?.provider === 'asaas' || (salon as any).billing?.paymentMethod === 'CREDIT_CARD') && (
                                  <span className="text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/35 px-1.5 py-0.5 rounded font-mono font-bold">
                                    Cartão (Asaas)
                                  </span>
                                )}
                                {(!(salon as any).billing?.paymentMethod || (salon as any).billing?.paymentMethod === 'UNDEFINED' || (salon as any).billing?.paymentMethodDefined === false) && (
                                  <span className="text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded font-mono font-bold flex items-center gap-0.5">
                                    ⚠️ Pagamento Pendente
                                  </span>
                                )}
                              </div>
                              {(salon as any).billing?.nextDueDate && (
                                <span className="text-[10px] text-zinc-400 font-mono">
                                  Vencimento: {formatDateBR((salon as any).billing.nextDueDate)}
                                </span>
                              )}
                              {salon.providerCustomerId && (
                                <div className="text-[9px] text-zinc-500 font-mono mt-0.5 flex flex-col gap-0.5" title={salon.providerCustomerId}>
                                   <span className="truncate max-w-[120px]">Asaas Cus: {salon.providerCustomerId}</span>
                                   <span className="uppercase text-emerald-400">Status: {salon.subscriptionStatus}</span>
                                   {salon.providerCheckoutUrl ? (
                                     <div className="flex gap-1.5 items-center mt-1">
                                       <a href={salon.providerCheckoutUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-400 underline hover:text-indigo-300">
                                         Abrir Link
                                       </a>
                                     </div>
                                   ) : (
                                     <span className="text-yellow-500 text-[8px] uppercase font-bold mt-0.5">Sem link de checkout</span>
                                   )}
                                </div>
                              )}
                           </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                           <div className="flex justify-end gap-2 flex-wrap max-w-[280px]">
                              {salon.activationStatus !== 'active' && (
                                <Button size="sm" variant="outline" className="h-8 border-green-500/20 text-green-400 hover:bg-green-500/10 mb-1" onClick={() => { setSelectedSalon(salon); setDialogAction(salon.activationStatus === 'canceled' ? 'reactivate' : 'approve'); setIsDialogOpen(true); }}>
                                  <CheckCircle className="w-3 h-3 mr-1" /> {salon.activationStatus === 'canceled' ? 'Reativar' : 'Aprovar'}
                                </Button>
                              )}
                              {salon.activationStatus === 'active' && (
                                <Button size="sm" variant="outline" className="h-8 border-orange-500/20 text-orange-400 hover:bg-orange-500/10 mb-1" onClick={() => { setSelectedSalon(salon); setDialogAction('block'); setIsDialogOpen(true); }}>
                                  <Ban className="w-3 h-3 mr-1" /> Bloquear
                                </Button>
                              )}
                              {salon.activationStatus !== 'canceled' && (
                                <Button size="sm" variant="outline" className="h-8 border-destructive/20 text-destructive hover:bg-destructive/10 mb-1" onClick={() => { setSelectedSalon(salon); setDialogAction('cancel'); setIsDialogOpen(true); }}>
                                  <Trash2 className="w-3 h-3 mr-1" /> Cancelar
                                </Button>
                              )}
                              <Button size="sm" variant="outline" className="h-8 border-border hover:bg-white/5 mb-1 text-xs" onClick={() => { setSelectedSalon(salon); setDialogAction('change_plan'); setSelectedPlan(salon.plan || 'start'); setIsDialogOpen(true); }}>
                                Mudar Plano
                              </Button>

                              <Select onValueChange={(val: string) => { 
                                if (val === 'payment_paid') {
                                  openPaymentPaidDialog(salon);
                                } else if (val === 'whatsapp_payment_incentive') {
                                  handleSendPaymentIncentiveWhatsApp(salon);
                                } else if (val === 'define_payment_method') {
                                  openDefinePaymentMethodDialog(salon);
                                } else {
                                  setSelectedSalon(salon); 
                                  setDialogAction(val); 
                                  setIsDialogOpen(true); 
                                }
                              }}>
                                <SelectTrigger className="w-24 h-8 text-xs bg-black/30 border-border">
                                  <SelectValue placeholder="Faturamento" />
                                </SelectTrigger>
                                <SelectContent className="bg-card border-border text-white">
                                  {isSimulatedFounder(salon) && (
                                    <SelectItem value="migrate_founder">Converter Founder (Produção)</SelectItem>
                                  )}
                                  <SelectItem value="whatsapp_payment_incentive" className="text-emerald-400 font-medium">
                                    Enviar WhatsApp (Vantagens)
                                  </SelectItem>
                                  <SelectItem value="define_payment_method" className="text-[#DFC498] font-medium">
                                    Definir Pagamento & Ciclo
                                  </SelectItem>
                                  <SelectItem value="payment_paid">Marcar como Pago</SelectItem>
                                  <SelectItem value="payment_overdue">Marcar Vencido</SelectItem>
                                  <SelectItem value="payment_cancel">Cancelar Assinatura</SelectItem>
                                  <SelectItem value="payment_reactivate">Reativar Assinatura</SelectItem>
                                </SelectContent>
                              </Select>
                           </div>
                        </td>
                      </tr>
                    ); })}
                  </tbody>
                </table>
              </div>
           </CardContent>
        </Card>
        )}

        {activeTab === 'bugs' && (
        <Card className="border-border bg-black/40">
           <CardHeader>
             <CardTitle className="text-xl">Relatórios de Problemas e Feedback ({bugReports.length})</CardTitle>
           </CardHeader>
           <CardContent className="space-y-4">
              {bugReports.length === 0 ? (
                 <div className="text-center py-8 text-muted-foreground font-light text-sm">
                    Nenhum problema reportado até o momento.
                 </div>
              ) : (
                 <div className="overflow-x-auto rounded-lg border border-border">
                   <table className="w-full text-sm text-left">
                     <thead className="text-xs uppercase bg-black/50 text-muted-foreground">
                       <tr>
                         <th className="px-4 py-3">Tipo / Prioridade</th>
                         <th className="px-4 py-3">Assunto / Descrição</th>
                         <th className="px-4 py-3">Enviado por</th>
                         <th className="px-4 py-3">Data</th>
                         <th className="px-4 py-3">Status</th>
                       </tr>
                     </thead>
                     <tbody className="divide-y divide-border">
                       {bugReports.map((bug) => (
                         <tr key={bug.id} className="hover:bg-white/5 transition-colors">
                           <td className="px-4 py-3">
                              <div className="flex flex-col gap-1">
                                <span className="font-semibold text-white uppercase text-xs">{getBugTypeLabel(bug.type)}</span>
                                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border w-fit font-bold uppercase ${getBugPriorityClass(bug.priority)}`}>
                                   {getBugPriorityLabel(bug.priority)}
                                </span>
                              </div>
                           </td>
                           <td className="px-4 py-3">
                              <div className="flex flex-col gap-0.5 max-w-sm md:max-w-md">
                                 <span className="font-semibold text-white truncate">{bug.title}</span>
                                 <p className="text-xs text-muted-foreground whitespace-pre-wrap line-clamp-2">{bug.description}</p>
                                 {bug.userAgent && <span className="text-[9px] text-zinc-500 font-mono mt-1 truncate block">{bug.userAgent}</span>}
                              </div>
                           </td>
                           <td className="px-4 py-3">
                              <div className="flex flex-col text-xs">
                                 <span className="text-white">{bug.userName || 'Anônimo'}</span>
                                 <span className="text-muted-foreground font-mono">{bug.userEmail || '-'}</span>
                                 {bug.salonName && <span className="text-[10px] text-[#D4AF37] font-semibold mt-0.5">Salão: {bug.salonName}</span>}
                              </div>
                           </td>
                           <td className="px-4 py-3 text-xs text-muted-foreground font-mono">
                              {formatBugDate(bug.createdAt)}
                           </td>
                           <td className="px-4 py-3 text-right">
                              <div className="flex justify-end items-center gap-2">
                                 <Select value={bug.status || 'open'} onValueChange={(val) => handleUpdateBugStatus(bug.id, val)}>
                                   <SelectTrigger className="w-28 h-8 text-xs bg-black/30 border-border text-white">
                                      <SelectValue />
                                   </SelectTrigger>
                                   <SelectContent className="bg-card border-border">
                                     <SelectItem value="open">Aberto</SelectItem>
                                     <SelectItem value="reviewing">Em Análise</SelectItem>
                                     <SelectItem value="resolved">Resolvido</SelectItem>
                                     <SelectItem value="dismissed">Desconsiderado</SelectItem>
                                   </SelectContent>
                                 </Select>
                              </div>
                           </td>
                         </tr>
                       ))}
                     </tbody>
                   </table>
                 </div>
              )}
           </CardContent>
        </Card>
        )}

        {activeTab === 'asaas' && <MasterNfseCard salons={salons} />}

        {activeTab === 'asaas' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-border bg-black/40">
               <CardHeader>
                 <CardTitle className="text-xl flex items-center gap-2">
                   <Sparkles className="w-5 h-5 text-destructive" />
                   Integração Asaas
                 </CardTitle>
                 <p className="text-sm text-muted-foreground text-left">Cadastre e edite dinamicamente os IDs do produto e das ofertas da Asaas para faturamento dinâmico.</p>
               </CardHeader>
               <CardContent className="space-y-4">
                 {loadingSettings ? (
                   <div className="flex justify-center p-8">
                     <Loader2 className="w-6 h-6 animate-spin text-primary" />
                   </div>
                 ) : (
                   <div className="space-y-4 text-left">
                     <div className="rounded-md border border-border bg-card/50 p-3 space-y-1.5 text-sm">
                       <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Credenciais (Vercel)</p>
                       <p className="text-white">
                         Ambiente: <strong>{(billingSettings as any).mode === 'production' ? 'Produção' : 'Sandbox (testes)'}</strong>
                         <span className="text-muted-foreground"> — definido pelo prefixo da chave</span>
                       </p>
                       <p className="text-white">
                         Chave da API:{' '}
                         <strong>
                           {(billingSettings as any).apiKeySource === 'env'
                             ? 'configurada na Vercel (ASAAS_API_KEY)'
                             : (billingSettings as any).apiKeySource === 'firestore'
                               ? 'legada no banco — cadastre ASAAS_API_KEY na Vercel'
                               : 'não configurada'}
                         </strong>
                       </p>
                       <p className="text-white">
                         Token do webhook: <strong>{(billingSettings as any).hasWebhookToken ? 'configurado' : 'não configurado (ASAAS_WEBHOOK_TOKEN)'}</strong>
                       </p>
                       <p className="text-xs text-muted-foreground">
                         Para trocar a chave ou o token, altere as variáveis na Vercel e faça um novo deploy. Eles não ficam mais salvos no banco.
                       </p>
                     </div>
                     <div className="pt-2 flex flex-wrap gap-3">
                       <Button
                         onClick={saveAsaasSettings}
                         disabled={savingSettings || syncingProducts}
                         className="bg-destructive hover:bg-destructive/80 text-white font-medium"
                       >
                         
                        <Button
                          onClick={async () => {
                             try {
                               const seedToken = await currentUser?.getIdToken();
                               const seedRes = await fetch('/api/billing/settings', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seedToken}` }, body: JSON.stringify({ action: 'seed' }) });
                               if (!seedRes.ok) throw new Error('seed failed');
                               toast.success('Planos sincronizados com sucesso.');
                             } catch(err) {
                               toast.error('Erro ao sincronizar planos.');
                             }
                          }}
                          variant="outline"
                          className="border-blue-500/30 hover:bg-blue-500/10 text-white font-medium"
                        >
                          Sincronizar Planos (Seed)
                        </Button>

                          {savingSettings ? (
                           <>
                             <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                             Salvando...
                           </>
                         ) : (
                           'Salvar Configurações'
                         )}
                       </Button>

                       <Button
                         onClick={testAsaasConnection}
                         disabled={savingSettings || syncingProducts}
                         variant="outline"
                         className="border-destructive/30 hover:bg-destructive/10 text-white font-medium"
                       >
                         {syncingProducts ? (
                           <>
                             <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                             Testando...
                           </>
                         ) : (
                           'Testar Conexão'
                         )}
                       </Button>
                     </div>
                   </div>
                 )}
               </CardContent>
            </Card>
          </div>

        )}

        {/* Info dialog instructions */}
        <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 text-sm text-primary">
          <p className="font-bold flex items-center gap-2 mb-2"><ShieldAlert className="w-4 h-4"/> Instruções de Administração Manual</p>
          <p>Para conceder direitos de Master a outro usuário, vá no Console do Firestore:</p>
          <ol className="list-decimal ml-5 mt-1 space-y-1 opacity-90 text-xs text-muted-foreground">
            <li>Encontre o UID do usuário na aba <b>Authentication</b>.</li>
            <li>No <b>Firestore</b>, crie um documento na coleção <code className="text-primary">platformAdmins</code> com o ID igual ao UID do usuário (não precisa ter campos internos).</li>
            <li>Opicionalmente, você pode alterar o campo <code className="text-primary">role</code> do documento do usuário em <code className="text-primary">users</code> para <code className="text-primary">"platform_admin"</code>, mas a coleção do passo anterior agora garante prioridade nas regras.</li>
          </ol>
        </div>

      </div>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-[480px] bg-card border-border">
          <DialogHeader>
            <DialogTitle className="font-heading">
              {dialogAction === 'payment_paid' ? 'Confirmar Pagamento Manual' : 'Confirmar Ação'}
            </DialogTitle>
          </DialogHeader>
          <div className="py-3">
             {dialogAction === 'approve' && <p>Tem certeza que deseja <b>Aprovar/Ativar</b> a conta do salão {selectedSalon?.name}?</p>}
             {dialogAction === 'block' && <p>Tem certeza que deseja <b>Bloquear</b> a conta do salão {selectedSalon?.name}?</p>}
             {dialogAction === 'cancel' && <p className="text-destructive font-medium">Tem certeza que deseja <b>Cancelar (Soft Delete)</b> a conta do salão {selectedSalon?.name}? Isso inativará a conta completamente.</p>}
             {dialogAction === 'reactivate' && <p>Tem certeza que deseja <b>Reativar</b> a conta do salão {selectedSalon?.name}?</p>}
             {dialogAction === 'payment_paid' && (
               <div className="space-y-4 text-left">
                 <div>
                   <p className="text-xs text-muted-foreground">
                     Estabelecimento: <strong className="text-white text-sm">{selectedSalon?.name}</strong>
                   </p>
                   <p className="text-[11px] text-zinc-400">
                     Ao registrar o pagamento manual, a mensalidade será dada como <strong>PAGA</strong> e o método de pagamento exibido será <strong>{manualPaymentForm.paymentMethod}</strong>.
                   </p>
                 </div>

                 <div className="space-y-3 pt-1">
                   <div>
                     <label className="block text-xs font-medium text-zinc-300 mb-1">Valor do Pagamento (R$)</label>
                     <Input
                       type="number"
                       value={manualPaymentForm.amount}
                       onChange={e => setManualPaymentForm({ ...manualPaymentForm, amount: Number(e.target.value) })}
                       placeholder="397"
                       className="bg-black/50 border-border text-white text-sm"
                     />
                   </div>

                   <div>
                     <label className="block text-xs font-medium text-zinc-300 mb-1">Forma de Pagamento</label>
                     <Select 
                       value={manualPaymentForm.paymentMethod} 
                       onValueChange={(val: string) => setManualPaymentForm({ ...manualPaymentForm, paymentMethod: val })}
                     >
                       <SelectTrigger className="w-full h-10 bg-black/50 border-border text-white text-sm">
                         <SelectValue placeholder="Selecione o método" />
                       </SelectTrigger>
                       <SelectContent className="bg-card border-border text-white">
                         <SelectItem value="PIX">PIX (Manual)</SelectItem>
                         <SelectItem value="CREDIT_CARD">Cartão de Crédito</SelectItem>
                         <SelectItem value="BOLETO">Boleto Bancário</SelectItem>
                         <SelectItem value="DINHEIRO">Dinheiro / Transferência</SelectItem>
                       </SelectContent>
                     </Select>
                     <p className="text-[11px] text-zinc-500 mt-1">
                       Enquanto for manual, o sistema exibirá {manualPaymentForm.paymentMethod}. Quando o cliente pagar pelo Asaas, o webhook atualizará automaticamente.
                     </p>
                   </div>

                   <div>
                     <label className="block text-xs font-medium text-zinc-300 mb-1">Vencimento / Data da Mensalidade Quitada</label>
                     <Input
                       type="date"
                       value={manualPaymentForm.dueDate}
                       onChange={e => setManualPaymentForm({ ...manualPaymentForm, dueDate: e.target.value })}
                       className="bg-black/50 border-border text-white text-sm"
                     />
                     <p className="text-[11px] text-zinc-500 mt-1">
                       O próximo vencimento será calculado no ciclo subsequente (todo dia 02 no Essenza).
                     </p>
                   </div>

                   <div>
                     <label className="block text-xs font-medium text-zinc-300 mb-1">Observações / Descrição (Opcional)</label>
                     <Input
                       value={manualPaymentForm.description}
                       onChange={e => setManualPaymentForm({ ...manualPaymentForm, description: e.target.value })}
                       placeholder="Ex: Mensalidade paga via PIX direto ao Master"
                       className="bg-black/50 border-border text-white text-sm"
                     />
                   </div>
                 </div>
               </div>
             )}
             {dialogAction === 'payment_overdue' && <p>Marcar o pagamento do salão <b>{selectedSalon?.name}</b> como <b>VENCIDO</b>?</p>}
             {dialogAction === 'payment_cancel' && <p className="text-destructive font-medium">Cancelar completamente a assinatura do salão <b>{selectedSalon?.name}</b>? O acesso será bloqueado.</p>}
             {dialogAction === 'payment_reactivate' && <p>Reativar a assinatura do salão <b>{selectedSalon?.name}</b> marcando como pago?</p>}
             {dialogAction === 'define_payment_method' && (
                <div className="space-y-4 text-left">
                  <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl space-y-1">
                    <p className="text-xs font-bold text-amber-300">Definição de Faturamento e Vantagens (Master)</p>
                    <p className="text-xs text-zinc-300">
                      Configure a periodicidade e forma de pagamento acordada com o salão <b>{selectedSalon?.name}</b>.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">Periodicidade (Ciclo)</label>
                    <Select
                      value={paymentSetupForm.billingCycle}
                      onValueChange={(val: any) => setPaymentSetupForm(prev => ({ ...prev, billingCycle: val }))}
                    >
                      <SelectTrigger className="w-full h-10 bg-black/50 border-border text-white text-sm">
                        <SelectValue placeholder="Selecione o ciclo" />
                      </SelectTrigger>
                      <SelectContent className="bg-card border-border text-white">
                        <SelectItem value="MONTHLY">Mensal (Padrão - R$ 397/mês)</SelectItem>
                        <SelectItem value="SEMIANNUALLY">Semestral (10% OFF + Suporte VIP WhatsApp)</SelectItem>
                        <SelectItem value="YEARLY">Anual (15% OFF + Tarifa Congelada 12 Meses)</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-zinc-400 mt-1">
                      {paymentSetupForm.billingCycle === 'SEMIANNUALLY' && 'Aplica 10% de desconto real (R$ 357,30/mês) e ativa atendimento VIP WhatsApp.'}
                      {paymentSetupForm.billingCycle === 'YEARLY' && 'Aplica 15% de desconto máximo (R$ 337,45/mês) e congela a tarifa por 12 meses.'}
                      {paymentSetupForm.billingCycle === 'MONTHLY' && 'Valor padrão sem desconto contratual.'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">Forma de Pagamento</label>
                    <Select
                      value={paymentSetupForm.paymentMethod}
                      onValueChange={(val: any) => setPaymentSetupForm(prev => ({ ...prev, paymentMethod: val }))}
                    >
                      <SelectTrigger className="w-full h-10 bg-black/50 border-border text-white text-sm">
                        <SelectValue placeholder="Selecione o método" />
                      </SelectTrigger>
                      <SelectContent className="bg-card border-border text-white">
                        <SelectItem value="CREDIT_CARD">Cartão de Crédito Automático</SelectItem>
                        <SelectItem value="PIX">PIX Automático / Chave</SelectItem>
                        <SelectItem value="BOLETO">Boleto Bancário</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-zinc-500 mt-1">
                      Salva a preferência oficial no cadastro do salão e remove o status de pendência.
                    </p>
                  </div>
                </div>
              )}
             {dialogAction === 'change_plan' && (
                <div className="space-y-4">
                   <p>Alterar plano para o salão <b>{selectedSalon?.name}</b>:</p>
                   <Select value={selectedPlan} onValueChange={(v: any) => setSelectedPlan(v)}>
                     <SelectTrigger className="bg-background border-border">
                        <SelectValue placeholder="Selecione o plano" />
                     </SelectTrigger>
                     <SelectContent>
                        <SelectItem value="start">Start</SelectItem>
                         <SelectItem value="founder">Founder (Pioneiro)</SelectItem>
                        <SelectItem value="performance">Performance</SelectItem>
                        <SelectItem value="network">Network</SelectItem>
                        <SelectItem value="enterprise">Enterprise</SelectItem>
                     </SelectContent>
                   </Select>
                </div>
             )}
             {dialogAction === 'migrate_founder' && (
                <div className="space-y-4 text-left">
                  <p className="font-semibold text-white">Converter faturamento do Founder <b>{selectedSalon?.name}</b> para Produção:</p>
                  <p className="text-xs text-muted-foreground">Esta conta de pioneiro (Founder) possui IDs de homologação. Escolha como deseja migrá-la:</p>
                  
                  <div className="space-y-3 pt-2 text-left">
                    <label className="flex items-start gap-2.5 cursor-pointer text-sm">
                      <input 
                        type="radio" 
                        name="founder_option" 
                        className="mt-1"
                        checked={founderMigrationOption === 'A'} 
                        onChange={() => setFounderMigrationOption('A')} 
                      />
                      <div>
                        <span className="font-semibold text-white block">Opção A: Gerar checkout real Founder</span>
                        <span className="text-xs text-muted-foreground block mt-0.5">Gera o checkout de produção da Asaas sem alterar o acesso atual. A conta permanece ativa e manual até a confirmação do webhook real.</span>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer text-sm">
                      <input 
                        type="radio" 
                        name="founder_option" 
                        className="mt-1"
                        checked={founderMigrationOption === 'B'} 
                        onChange={() => setFounderMigrationOption('B')} 
                      />
                      <div>
                        <span className="font-semibold text-white block">Opção B: Manter faturamento manual</span>
                        <span className="text-xs text-muted-foreground block mt-0.5">Define o faturamento como manual, sem cobrança recorrente via gateway e sem IDs fictícios de homologação.</span>
                      </div>
                    </label>
                  </div>
                </div>
             )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
             <Button variant="ghost" onClick={() => setIsDialogOpen(false)} disabled={submittingManualPayment}>Voltar</Button>
             <Button 
               disabled={submittingManualPayment}
               className={dialogAction === 'cancel' || dialogAction === 'block' ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : "bg-primary text-black hover:bg-primary/90 font-bold"} 
               onClick={confirmAction}
             >
               {submittingManualPayment && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
               {dialogAction === 'payment_paid' ? 'Confirmar e Atualizar' : 'Confirmar'}
             </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
