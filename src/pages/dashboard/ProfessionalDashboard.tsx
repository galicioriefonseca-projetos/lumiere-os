import React, { useState, useEffect, useMemo } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { useAlerts } from "../../hooks/useAlerts";
import { db } from "@/lib/firebase";
import { useSalonPerformanceRanking } from "../../hooks/useSalonPerformanceRanking";
import { collection, query, onSnapshot, where, doc, updateDoc } from "firebase/firestore";
import { Appointment, ChecklistRun, Professional, ProfessionalGoal, Service, GamificationProfile, Badge } from "../../types";
import { calculateLevel } from "../../lib/gamification";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Sparkles, Flame, Trophy, Award as AwardIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useSearchParams } from "react-router-dom";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { PROFESSIONAL_SPECIALTIES } from "../../data/professionalSpecialties";
import { 
  Calendar, 
  Clock, 
  Smile, 
  Star, 
  TrendingUp, 
  Award, 
  CheckCircle, 
  User,
  AlertCircle,
  FileText,
  MessageSquare,
  ChevronRight,
  ShieldAlert,
  CalendarCheck2,
  Loader2,
  DollarSign,
  Target,
  Filter,
  Info,
  Bell,
  MessageCircle,
  ExternalLink,
  Copy,
} from "lucide-react";
import { formatBRL, cn, copyTextToClipboard } from "@/lib/utils";
import {
  calculateGoalProgress,
  normalizeGoal,
  getCurrentWeekIndex,
  calculateRevenueForDateRange,
  calculateGoalPredictability,
  getCalendarWeekRange,
} from "../../lib/goals";
import { PushNotificationSettingsCard } from "../../components/notifications/PushNotificationSettingsCard";
import { LumiCollaboratorCoaching } from "../../components/lumi/LumiCollaboratorCoaching";
import { LumiProfessionalTools } from "../../components/lumi/LumiProfessionalTools";
import { WeeklyGoalForecastPanel } from "../../components/appointments/WeeklyGoalForecastPanel";
import { GoalPredictabilityPanel } from "../../components/goals/GoalPredictabilityPanel";
import {
  getAppointmentStatusMeta,
  sendWhatsAppConfirmation,
  SendWhatsAppConfirmationResponse,
  updateAppointmentStatusApi,
} from "@/services/appointmentsService";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

function formatBrDate(dateStr?: string): string {
  if (!dateStr || typeof dateStr !== 'string') return '-';
  const clean = dateStr.substring(0, 10);
  const parts = clean.split('-');
  return parts.length === 3 ? parts.reverse().join('/') : clean;
}

export default function ProfessionalDashboard() {
  const { userData, salonData } = useAuth();
  // As clientes são do salão: sem liberação da proprietária, a profissional não manda WhatsApp para elas.
  const canContactClients = salonData?.teamPolicy?.professionalsCanContactClients === true;
  const { activeAlerts, performanceData, dismissAlert } = useAlerts(salonData?.id, userData?.id, userData?.role);
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") || "painel";

  const [loading, setLoading] = useState(true);
  const [myProfile, setMyProfile] = useState<Professional | null>(null);
  const [gamificationProfile, setGamificationProfile] = useState<GamificationProfile | null>(null);
  const [myAppointments, setMyAppointments] = useState<Appointment[]>([]);
  const [myEvaluations, setMyEvaluations] = useState<ChecklistRun[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [myGoals, setMyGoals] = useState<ProfessionalGoal[]>([]);
  const [selectedEval, setSelectedEval] = useState<ChecklistRun | null>(null);
  const [agendaTab, setAgendaTab] = useState<"today" | "week" | "all">("week");
  const [useBusinessDays, setUseBusinessDays] = useState(false);
  const [selectedWeekIndex, setSelectedWeekIndex] = useState<number>(0);
  const [showMonthlyDetails, setShowMonthlyDetails] = useState<boolean>(false);
  const [sendingWaId, setSendingWaId] = useState<string | null>(null);
  const [waDispatchResult, setWaDispatchResult] = useState<{
    appointment: Appointment;
    response: SendWhatsAppConfirmationResponse;
  } | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editPrimary, setEditPrimary] = useState('');
  const [editCustomPrimary, setEditCustomPrimary] = useState('');


  useEffect(() => {
    if (!salonData?.id || !myProfile?.id) return;

    const profileRef = doc(db, `salons/${salonData.id}/gamification`, myProfile.id);
    const unsubProfile = onSnapshot(profileRef, (snap) => {
      if (snap.exists()) {
        setGamificationProfile({ id: snap.id, ...snap.data() } as GamificationProfile);
      } else {
        setGamificationProfile(null);
      }
    }, (err) => {
       console.error("Erro no snap de perfil gamification:", err);
    });

    return () => {
      unsubProfile();
    };
  }, [salonData?.id, myProfile?.id]);

  const [editExtras, setEditExtras] = useState<string[]>([]);
  const [editCustomExtras, setEditCustomExtras] = useState('');

  useEffect(() => {
    if (myProfile) {
      setEditName(myProfile.name || '');
      setEditPhone(myProfile.phone || '');
      
      const primary = myProfile.primaryFunction || myProfile.professionalFunction || myProfile.specialty || myProfile.category || '';
      if (primary) {
        if (PROFESSIONAL_SPECIALTIES.includes(primary)) {
          setEditPrimary(primary);
          setEditCustomPrimary('');
        } else {
          setEditPrimary('Outro');
          setEditCustomPrimary(primary);
        }
      } else {
        setEditPrimary('');
        setEditCustomPrimary('');
      }

      const extras = Array.isArray(myProfile.additionalFunctions) ? myProfile.additionalFunctions : [];
      const standardExtras = extras.filter(e => PROFESSIONAL_SPECIALTIES.includes(e));
      const customExtras = extras.filter(e => !PROFESSIONAL_SPECIALTIES.includes(e));

      const finalExtrasList = [...standardExtras];
      if (customExtras.length > 0) {
        finalExtrasList.push('Outro');
        setEditCustomExtras(customExtras.join(', '));
      } else {
        setEditCustomExtras('');
      }
      setEditExtras(finalExtrasList);
    }
  }, [myProfile?.id]);

  const todayStr = new Date().toISOString().substring(0, 10);
  const currentMonthStr = new Date().toISOString().substring(0, 7);
  const [rankingMonth, setRankingMonth] = useState<string>(currentMonthStr);
  const [hasManuallySelectedRankingMonth, setHasManuallySelectedRankingMonth] = useState(false);

  const { 
    professionalsPerformance, 
    rankingByEvaluation, 
    rankingByGoals, 
    availableMonths, 
    latestActiveMonth, 
    loading: rankingLoading 
  } = useSalonPerformanceRanking(salonData?.id, rankingMonth);

  useEffect(() => {
    if (!hasManuallySelectedRankingMonth && latestActiveMonth && latestActiveMonth !== rankingMonth) {
      if (rankingMonth === currentMonthStr && !rankingLoading) {
        const hasData = professionalsPerformance.some(p => p.performanceScore > 0 || p.totalChecklists > 0 || p.totalGoals > 0);
        if (!hasData) {
          setRankingMonth(latestActiveMonth);
        }
      }
    }
  }, [latestActiveMonth, hasManuallySelectedRankingMonth, rankingMonth, currentMonthStr, professionalsPerformance, rankingLoading]);

  useEffect(() => {
    if (!salonData || !userData) return;

    let unsubscribeAppts: (() => void) | null = null;
    let unsubscribeEvals: (() => void) | null = null;
    let unsubscribeServices: (() => void) | null = null;
    let unsubscribeGoals: (() => void) | null = null;

    const cleanupInner = () => {
      if (unsubscribeAppts) unsubscribeAppts();
      if (unsubscribeEvals) unsubscribeEvals();
      if (unsubscribeServices) unsubscribeServices();
      if (unsubscribeGoals) unsubscribeGoals();
    };

    let unsubscribeProfs: () => void;

    if (userData.role === 'professional') {
      const bindMatchedProfile = (matched: Professional) => {
        setMyProfile(matched);
        const targetProfIds = Array.from(
          new Set([matched.id, (matched as any).linkedLegacyProfId, userData.id].filter(Boolean))
        ) as string[];

        // 1. Load Appointments (query primary matched id or 'in' when legacy id exists)
        const qa =
          targetProfIds.length > 1
            ? query(
                collection(db, `salons/${salonData.id}/appointments`),
                where("professionalId", "in", targetProfIds.slice(0, 10))
              )
            : query(
                collection(db, `salons/${salonData.id}/appointments`),
                where("professionalId", "==", matched.id)
              );
        unsubscribeAppts = onSnapshot(qa, (snapAppt) => {
          const arr: Appointment[] = [];
          snapAppt.forEach(d => arr.push({ id: d.id, ...d.data() } as Appointment));
          setMyAppointments(
            arr.sort((a, b) => {
              const ta = new Date(`${a.date || ''}T${a.time || '00:00'}`).getTime() || 0;
              const tb = new Date(`${b.date || ''}T${b.time || '00:00'}`).getTime() || 0;
              return ta - tb;
            })
          );
        }, (err) => {
          console.error("Erro ao carregar meus agendamentos:", err);
        });

        // 2. Load Evaluations
        const qe = query(
          collection(db, `salons/${salonData.id}/checklistRuns`),
          where("checklistType", "==", "professional_daily_evaluation"),
          where("evaluatedProfessionalId", "==", matched.id)
        );
        unsubscribeEvals = onSnapshot(qe, (snapEval) => {
          const arr: ChecklistRun[] = [];
          snapEval.forEach(d => arr.push({ id: d.id, ...d.data() } as ChecklistRun));
          setMyEvaluations(arr.sort((a, b) => (b.date || '').localeCompare(a.date || '')));

          if (arr.length > 0 && !selectedEval) {
            setSelectedEval(arr[0]);
          }
        }, (err) => {
          console.error("Erro ao carregar minhas avaliações:", err);
        });

        // 3. Load Services to map pricing
        const qs = query(collection(db, `salons/${salonData.id}/services`));
        unsubscribeServices = onSnapshot(qs, (snapServ) => {
          const arr: Service[] = [];
          snapServ.forEach(d => arr.push({ id: d.id, ...d.data() } as Service));
          setServices(arr);
        }, (err) => {
          console.error("Erro ao carregar serviços no painel de profissional:", err);
        });

        // 4. Load Goals (Firestore rules require professionalId == auth.uid)
        const qg = query(
          collection(db, `salons/${salonData.id}/professionalGoals`),
          where("professionalId", "==", userData.id)
        );
        unsubscribeGoals = onSnapshot(qg, (snapGoal) => {
          const arr: ProfessionalGoal[] = [];
          snapGoal.forEach(d => arr.push({ id: d.id, ...d.data() } as ProfessionalGoal));
          setMyGoals(arr);
          setLoading(false);
        }, (err) => {
          console.error("Erro ao carregar minhas metas de profissional:", err);
          setLoading(false);
        });
      };

      const profsCollRef = collection(db, `salons/${salonData.id}/professionals`);
      unsubscribeProfs = onSnapshot(profsCollRef, (snap) => {
        cleanupInner();

        const pros: Professional[] = [];
        snap.forEach(d => pros.push({ id: d.id, ...d.data() } as Professional));

        const cleanUserEmail = userData.email?.toLowerCase().trim();
        const cleanUserName = userData.fullName?.toLowerCase().trim();

        const matched =
          pros.find(p => p.id === userData.id || (p as any).userId === userData.id || (p as any).professionalId === userData.id) ||
          (cleanUserEmail ? pros.find(p => p.email?.toLowerCase().trim() === cleanUserEmail) : undefined) ||
          (cleanUserName ? pros.find(p => p.name?.toLowerCase().trim() === cleanUserName) : undefined);

        if (matched) {
          bindMatchedProfile(matched);
        } else {
          setLoading(false);
        }
      }, (err) => {
        console.error("Erro no onSnapshot do perfil de profissional:", err);
        setLoading(false);
      });
    } else {
      // For owners, managers or platform_admin using Dashboard demo view
      const qp = query(collection(db, `salons/${salonData.id}/professionals`));
      unsubscribeProfs = onSnapshot(qp, (snap) => {
        cleanupInner();

        const pros: Professional[] = [];
        snap.forEach(d => {
          pros.push({ id: d.id, ...d.data() } as Professional);
        });

        // Match profile
        const matched = pros.find(
          p => p.email?.toLowerCase().trim() === userData.email?.toLowerCase().trim() ||
               p.name?.toLowerCase().trim() === userData.fullName?.toLowerCase().trim()
        );

        if (matched) {
          setMyProfile(matched);

          // 1. Load Appointments
          const qa = query(
            collection(db, `salons/${salonData.id}/appointments`),
            where("professionalId", "==", matched.id)
          );
          unsubscribeAppts = onSnapshot(qa, (snapAppt) => {
            const arr: Appointment[] = [];
            snapAppt.forEach(d => arr.push({ id: d.id, ...d.data() } as Appointment));
            setMyAppointments(
              arr.sort((a, b) => {
                const ta = new Date(`${a.date || ''}T${a.time || '00:00'}`).getTime() || 0;
                const tb = new Date(`${b.date || ''}T${b.time || '00:00'}`).getTime() || 0;
                return ta - tb;
              })
            );
          }, (err) => {
            console.error("Erro ao carregar agendamentos (view de teste):", err);
          });

          // 2. Load Evaluations
          const qe = query(
            collection(db, `salons/${salonData.id}/checklistRuns`),
            where("checklistType", "==", "professional_daily_evaluation"),
            where("evaluatedProfessionalId", "==", matched.id)
          );
          unsubscribeEvals = onSnapshot(qe, (snapEval) => {
            const arr: ChecklistRun[] = [];
            snapEval.forEach(d => arr.push({ id: d.id, ...d.data() } as ChecklistRun));
            setMyEvaluations(arr.sort((a, b) => (b.date || '').localeCompare(a.date || '')));
            
            if (arr.length > 0 && !selectedEval) {
              setSelectedEval(arr[0]);
            }
          }, (err) => {
            console.error("Erro ao carregar avaliações (view de teste):", err);
          });

          // 3. Load Services to map pricing
          const qs = query(collection(db, `salons/${salonData.id}/services`));
          unsubscribeServices = onSnapshot(qs, (snapServ) => {
            const arr: Service[] = [];
            snapServ.forEach(d => arr.push({ id: d.id, ...d.data() } as Service));
            setServices(arr);
          }, (err) => {
            console.error("Erro ao carregar serviços (view de teste):", err);
          });

          // 4. Load Goals
          const qg = query(
            collection(db, `salons/${salonData.id}/professionalGoals`),
            where("professionalId", "==", matched.id)
          );
          unsubscribeGoals = onSnapshot(qg, (snapGoal) => {
            const arr: ProfessionalGoal[] = [];
            snapGoal.forEach(d => arr.push({ id: d.id, ...d.data() } as ProfessionalGoal));
            setMyGoals(arr);
            setLoading(false);
          }, (err) => {
            console.error("Erro ao carregar metas (view de teste):", err);
            setLoading(false);
          });
        } else {
          setLoading(false);
        }
      }, (err) => {
        console.error("Erro no onSnapshot da lista de profissionais (view de teste):", err);
        setLoading(false);
      });
    }

    return () => {
      unsubscribeProfs();
      cleanupInner();
    };
  }, [salonData, userData]);

  const changeApptStatus = async (apptId: string, status: Appointment["status"]) => {
    if (!salonData) return;
    try {
      await updateAppointmentStatusApi(salonData.id, apptId, status);
      toast.success("Status do atendimento atualizado!");
    } catch (e: unknown) {
      try {
        const ref = doc(db, `salons/${salonData.id}/appointments`, apptId);
        await updateDoc(ref, { status, updatedAt: Date.now() });
        toast.success("Status do atendimento atualizado!");
      } catch (err) {
        console.error(e, err);
        toast.error("Não foi possível atualizar o status.");
      }
    }
  };

  const handleRequestWhatsApp = async (app: Appointment) => {
    if (!salonData?.id) return;
    try {
      setSendingWaId(app.id);
      const res = await sendWhatsAppConfirmation(salonData.id, app.id);
      if (res.sentViaCloudApi) {
        toast.success("Confirmação enviada via WhatsApp! Assim que o cliente responder, o horário ficará verde.");
      } else {
        setWaDispatchResult({ appointment: app, response: res });
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar confirmação via WhatsApp.");
    } finally {
      setSendingWaId(null);
    }
  };

  const myCompletedAppts = useMemo(
    () => myAppointments.filter(a => a.status === 'completed' && !a.isInternal),
    [myAppointments]
  );

  const currentMonthEarnings = useMemo(() => {
    return myCompletedAppts
      .filter(a => typeof a.date === 'string' && a.date.startsWith(currentMonthStr))
      .reduce((sum, appt) => {
        if (appt.price !== undefined && appt.price !== null) {
          return sum + (Number(appt.price) || 0);
        }
        const service = services.find(s => s.id === appt.serviceId);
        return sum + (Number(service?.price) || 0);
      }, 0);
  }, [myCompletedAppts, currentMonthStr, services]);

  const currentGoalRaw = useMemo(
    () => myGoals.find(g => g.month === currentMonthStr),
    [myGoals, currentMonthStr]
  );

  const currentGoal = useMemo(
    () => (currentGoalRaw ? normalizeGoal(currentGoalRaw, currentMonthEarnings) : undefined),
    [currentGoalRaw, currentMonthEarnings]
  );

  const weeklySplits = useMemo(
    () => currentGoal?.weeklyGoals || [],
    [currentGoal]
  );

  const currentWeekIdx = useMemo(
    () => getCurrentWeekIndex(weeklySplits),
    [weeklySplits]
  );

  useEffect(() => {
    if (weeklySplits.length > 0) {
      setSelectedWeekIndex(currentWeekIdx);
    }
  }, [weeklySplits.length, currentWeekIdx]);

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!myProfile) {
    return (
      <Card className="border-border bg-card/50 max-w-xl mx-auto mt-6">
        <CardContent className="flex flex-col items-center justify-center p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-yellow-500/10 flex items-center justify-center mb-6">
            <ShieldAlert className="w-8 h-8 text-yellow-500" />
          </div>
          <h2 className="text-xl font-heading mb-2">Perfil Pendente de Vinculação</h2>
          <p className="text-muted-foreground text-sm font-light leading-relaxed mb-6">
            Sua conta de acesso do sistema foi criada, mas seu perfil profissional ainda não foi localizado na equipe ativa do salão.
            <br /><br />
            Solicite ao seu administrador que cadastre seu e-mail ou nome idêntico na aba <b>Equipe</b>.
          </p>
          <div className="bg-muted p-4 rounded-xl w-full text-left space-y-2 border border-white/5 font-mono">
            <p className="text-xs text-muted-foreground">E-mail: <b className="text-foreground">{userData?.email}</b></p>
            <p className="text-xs text-muted-foreground">Nome: <b className="text-foreground">{userData?.fullName}</b></p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Earnings calculations
  const totalEarnings = myCompletedAppts.reduce((sum, appt) => {
    if (appt.price !== undefined && appt.price !== null) {
      return sum + (Number(appt.price) || 0);
    }
    const service = services.find(s => s.id === appt.serviceId);
    return sum + (Number(service?.price) || 0);
  }, 0);

  // Stats Calculations
  const totalAppointments = myAppointments.filter(a => a.status === 'completed' || a.status === 'scheduled').length;
  const completedAppointments = myCompletedAppts.length;
  const presenceCount = myEvaluations.filter(e => e.attendanceStatus === 'present').length;
  // Falta de meio período conta como meio dia.
  const absenceCount = myEvaluations
    .filter(e => e.attendanceStatus === 'absent')
    .reduce((sum, e) => sum + (e.absencePeriod === 'morning' || e.absencePeriod === 'afternoon' ? 0.5 : 1), 0);

  const presentEvaluations = myEvaluations.filter(e => e.attendanceStatus === 'present' && e.totalScore !== undefined);
  const overallAvg = presentEvaluations.length > 0 
    ? presentEvaluations.reduce((sum, current) => sum + ((current.totalScore || 0) / (current.maxScore || 40)) * 5, 0) / presentEvaluations.length
    : 0;

  const calendarWeek = getCalendarWeekRange(todayStr);
  const todayAppointments = myAppointments.filter(a => a.date === todayStr);
  const weekAppointments = myAppointments.filter(
    a => typeof a.date === "string" && a.date >= calendarWeek.startDate && a.date <= calendarWeek.endDate
  );
  const displayAppointments =
    agendaTab === "today"
      ? todayAppointments
      : agendaTab === "week"
        ? weekAppointments
        : myAppointments;

  const selectedWeek = weeklySplits[selectedWeekIndex] || weeklySplits[0];
  const selectedWeekPred = (selectedWeek && myProfile)
    ? calculateGoalPredictability(myAppointments, services, myProfile.id, selectedWeek.startDate, selectedWeek.endDate, selectedWeek.targetAmount || 0)
    : null;
  const selectedWeekRevenue = selectedWeekPred?.realizedRevenue || 0;
  const selectedWeekTarget = selectedWeek?.targetAmount || 0;
  const selectedWeekRemaining = Math.max(0, selectedWeekTarget - selectedWeekRevenue);
  const selectedWeekPct = selectedWeekTarget > 0 ? Math.min(Math.round((selectedWeekRevenue / selectedWeekTarget) * 100), 200) : 0;
  const isSelectedWeekHit = selectedWeekTarget > 0 && selectedWeekRevenue >= selectedWeekTarget;

  // Active current week metrics (for Lumi Coaching and header)
  const activeCurrentWeek = weeklySplits[currentWeekIdx] || selectedWeek;
  const activeCurrentWeekRevenue = (activeCurrentWeek && myProfile)
    ? calculateRevenueForDateRange(myAppointments, services, myProfile.id, activeCurrentWeek.startDate, activeCurrentWeek.endDate)
    : 0;
  const activeCurrentWeekTarget = activeCurrentWeek?.targetAmount || 0;

  const goalProgress = currentGoal ? calculateGoalProgress(currentGoal, { useBusinessDays }) : null;
  const isWeeklyGoal = currentGoalRaw?.periodType === 'semanal';
  const goalProgressPct = goalProgress ? goalProgress.progressPercent : 0;
  const goalLabel = isWeeklyGoal ? "Meta Semanal" : "Meta Mensal";
  const goalRemainingLabel = isWeeklyGoal ? "Falta para a semana" : "Falta para o mês";

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData || !myProfile) return;

    if (!editPrimary) {
      toast.error("Por favor, selecione sua função principal.");
      return;
    }

    const finalPrimary = (editPrimary === 'Outro' ? editCustomPrimary.trim() : editPrimary) || 'Função não definida';

    let rawExtras: string[] = [];
    editExtras.forEach((f) => {
      if (f === 'Outro') {
        editCustomExtras.split(',').forEach(part => {
          const trimmed = part.trim();
          if (trimmed) rawExtras.push(trimmed);
        });
      } else {
        rawExtras.push(f);
      }
    });

    const cleanExtras = Array.from(new Set(rawExtras))
      .filter(f => f && f !== finalPrimary);

    const allSpecialties = Array.from(new Set([finalPrimary, ...cleanExtras])).filter(Boolean);

    try {
      setIsSaving(true);
      
      const docRef = doc(db, `salons/${salonData.id}/professionals`, myProfile.id);
      
      const updatePayload = {
        name: editName.trim(),
        phone: editPhone.trim(),
        updatedAt: Date.now(),
        
        primaryFunction: finalPrimary,
        professionalFunction: finalPrimary,
        professionalCategory: finalPrimary,
        category: finalPrimary,
        specialty: finalPrimary,
        additionalFunctions: cleanExtras,
        specialties: allSpecialties
      };

      await updateDoc(docRef, updatePayload);

      // Also update users/{uid} root document if existing
      if (userData?.id) {
        try {
          const userRef = doc(db, 'users', userData.id);
          await updateDoc(userRef, {
            fullName: editName.trim(),
            phone: editPhone.trim(),
            primaryFunction: finalPrimary,
            professionalFunction: finalPrimary,
            professionalCategory: finalPrimary,
            category: finalPrimary,
            specialty: finalPrimary,
            additionalFunctions: cleanExtras,
            specialties: allSpecialties,
            updatedAt: Date.now()
          });
        } catch (err) {
          console.log("Root user doc modification skipped or permissions insufficient", err);
        }
      }

      toast.success("Perfil atualizado com sucesso!");
    } catch (err: any) {
      console.error("Erro ao salvar perfil próprio:", err);
      toast.error("Erro ao salvar suas alterações: " + (err.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  // Function to switch tab
  const setTab = (tab: string) => {
    setSearchParams({ tab });
  };

  return (
    <div className="space-y-6">
      
      {/* Header Profile card */}
      <div className="relative overflow-hidden bg-gradient-to-r from-[#0d0d11] to-[#050505] rounded-3xl border border-[#D4AF37]/15 p-6 shadow-xl">
        <div className="absolute right-0 top-0 translate-x-12 -translate-y-12 w-64 h-64 bg-[#D4AF37]/5 rounded-full blur-3xl pointer-events-none" />
        <div className="flex flex-col md:flex-row gap-6 items-start md:items-center justify-between">
          <div className="flex gap-4 items-center">
            <div className="w-14 h-14 rounded-2xl bg-[#D4AF37]/10 border border-[#D4AF37]/20 flex items-center justify-center text-[#D4AF37] text-xl font-bold font-heading">
              {(myProfile.name || (myProfile as any).fullName || userData?.fullName || 'P').charAt(0).toUpperCase()}
            </div>
            <div>
              <span className="text-[9px] uppercase tracking-widest font-bold text-[#D4AF37] bg-[#D4AF37]/10 border border-[#D4AF37]/20 px-2 py-0.5 rounded-full inline-block leading-none mb-1.5 font-mono shadow-[0_2px_8px_rgba(212,175,55,0.05)]">COLABORADOR PARCEIRO</span>
              <h1 className="text-xl md:text-2xl font-heading font-light text-foreground leading-tight">
                <b className="font-semibold text-white">{myProfile.name || (myProfile as any).fullName || userData?.fullName || 'Profissional'}</b>
              </h1>
              <p className="text-xs text-muted-foreground flex items-center gap-1 flex-wrap mt-0.5">
                <span className="text-[#D4AF37] font-semibold">{myProfile.primaryFunction || myProfile.professionalFunction || myProfile.specialty || myProfile.category || myProfile.role || "Profissional"}</span>
                {salonData?.name && <span>| {salonData.name}</span>}
              </p>
              {Array.isArray(myProfile.additionalFunctions) && myProfile.additionalFunctions.length > 0 && (
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  <span className="text-[9px] uppercase text-zinc-500 font-bold tracking-wider">Outras Especialidades:</span>
                  {myProfile.additionalFunctions.map(ext => (
                    <span key={ext} className="text-[9px] bg-zinc-950 border border-white/5 text-zinc-300 font-medium px-1.5 py-0.5 rounded">
                      {ext}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
          
          {/* Quick tab switcher within the page */}
          <div className="flex flex-wrap gap-1.5 bg-black/40 p-1.5 rounded-2xl border border-white/5">
            <Button size="xs" variant={activeTab === 'painel' ? 'default' : 'ghost'} onClick={() => setTab('painel')} className={cn("text-xs font-medium px-3 h-7 rounded-xl select-none", activeTab === 'painel' ? "bg-[#D4AF37] text-black hover:bg-[#D4AF37]/90 hover:text-black font-semibold" : "text-slate-300 hover:text-white hover:bg-white/5")}>Resumo</Button>
            <Button size="xs" variant={activeTab === 'agenda' ? 'default' : 'ghost'} onClick={() => setTab('agenda')} className={cn("text-xs font-medium px-3 h-7 rounded-xl select-none", activeTab === 'agenda' ? "bg-[#D4AF37] text-black hover:bg-[#D4AF37]/90 hover:text-black font-semibold" : "text-slate-300 hover:text-white hover:bg-white/5")}>Agenda</Button>
            <Button size="xs" variant={activeTab === 'desempenho' ? 'default' : 'ghost'} onClick={() => setTab('desempenho')} className={cn("text-xs font-medium px-3 h-7 rounded-xl select-none", activeTab === 'desempenho' ? "bg-[#D4AF37] text-black hover:bg-[#D4AF37]/90 hover:text-black font-semibold" : "text-slate-300 hover:text-white hover:bg-white/5")}>Desempenho</Button>
            <Button size="xs" variant={activeTab === 'avaliacoes' ? 'default' : 'ghost'} onClick={() => setTab('avaliacoes')} className={cn("text-xs font-medium px-3 h-7 rounded-xl select-none", activeTab === 'avaliacoes' ? "bg-[#D4AF37] text-black hover:bg-[#D4AF37]/90 hover:text-black font-semibold" : "text-slate-300 hover:text-white hover:bg-white/5")}>Avaliações</Button>
            <Button size="xs" variant={activeTab === 'metas' ? 'default' : 'ghost'} onClick={() => setTab('metas')} className={cn("text-xs font-medium px-3 h-7 rounded-xl select-none", activeTab === 'metas' ? "bg-[#D4AF37] text-black hover:bg-[#D4AF37]/90 hover:text-black font-semibold" : "text-slate-300 hover:text-white hover:bg-white/5")}>Metas {currentGoal && "🎯"}</Button>
            <Button size="xs" variant={activeTab === 'perfil' ? 'default' : 'ghost'} onClick={() => setTab('perfil')} className={cn("text-xs font-medium px-3 h-7 rounded-xl select-none", activeTab === 'perfil' ? "bg-[#D4AF37] text-black hover:bg-[#D4AF37]/90 hover:text-black font-semibold" : "text-slate-300 hover:text-white hover:bg-white/5")}>Meu Perfil 👤</Button>
            <Button size="xs" variant={activeTab === 'lumi' ? 'default' : 'ghost'} onClick={() => setTab('lumi')} className={cn("text-xs font-medium px-3 h-7 rounded-xl select-none", activeTab === 'lumi' ? "bg-[#D4AF37] text-black hover:bg-[#D4AF37]/90 hover:text-black font-semibold" : "text-slate-300 hover:text-white hover:bg-white/5")}>Lumi ✨</Button>
          </div>
        </div>
      </div>

      {/* ==================== LUMI MENTORIA DO COLABORADOR ==================== */}
      {activeTab === 'painel' && (
        <LumiCollaboratorCoaching
          professionalName={myProfile.name}
          salonName={salonData?.name}
          todayGoal={currentGoal?.targetValue ? Math.round(currentGoal.targetValue / 26) : 400}
          todayAchieved={todayAppointments.reduce((sum, appt) => {
            if (appt.status === 'completed' && !appt.isInternal) {
              const s = services.find(srv => srv.id === appt.serviceId);
              return sum + (appt.price !== undefined ? appt.price : (s?.price || 0));
            }
            return sum;
          }, 0)}
          weekGoal={activeCurrentWeekTarget}
          weekAchieved={activeCurrentWeekRevenue}
          weekLabel={activeCurrentWeek?.label || 'Desta Semana'}
          monthlyGoal={currentGoal?.targetValue || 6000}
          monthlyAchieved={currentGoal?.currentValue || currentMonthEarnings}
          commissionRate={myProfile.commissionRate || 50}
          scheduledTodayCount={todayAppointments.length}
          completedTodayCount={todayAppointments.filter(a => a.status === 'completed').length}
        />
      )}

      {/* ==================== GAMIFICATION DASHBOARD ROW ==================== */}
      {(() => {
        const lvlInfo = calculateLevel(gamificationProfile?.totalXP || 0);
        const currentStreak = gamificationProfile?.currentStreakDays || 0;
        const maxStreak = gamificationProfile?.maxStreakDays || 0;
        const recentScores = gamificationProfile?.recentScores || [];
        const latestScore = recentScores.length > 0 ? recentScores[recentScores.length - 1].score : 0;
        const latestProdScore = recentScores.length > 0 ? recentScores[recentScores.length - 1].productionScore : 0;
        const latestEvalScore = recentScores.length > 0 ? recentScores[recentScores.length - 1].evaluationScore : 0;
        const badges = gamificationProfile?.badges || [];

        const myId = myProfile?.id;
        const performanceList = professionalsPerformance || [];
        const evalList = rankingByEvaluation || [];
        const goalsList = rankingByGoals || [];
        
        const geralIndex = performanceList.findIndex(p => p.id === myId);
        const geralPos = geralIndex !== -1 ? geralIndex + 1 : null;
        const geralScore = geralIndex !== -1 ? performanceList[geralIndex].performanceScore : null;

        const evalIndex = evalList.findIndex(p => p.id === myId);
        const evalPos = evalIndex !== -1 ? evalIndex + 1 : null;
        const evalScore = evalIndex !== -1 ? evalList[evalIndex].avgScore : null;

        const goalsIndex = goalsList.findIndex(p => p.id === myId);
        const goalsPos = goalsIndex !== -1 ? goalsIndex + 1 : null;
        const goalsHitVal = goalsIndex !== -1 ? goalsList[goalsIndex].goalsHit : null;
        const totalGoalsVal = goalsIndex !== -1 ? goalsList[goalsIndex].totalGoals : null;

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              
              {/* Card 1: Seu Nível */}
              <Card className="border-[#D4AF37]/10 bg-[#0c0c0f]/80 relative overflow-hidden backdrop-blur-sm">
                <div className="absolute top-0 right-0 p-3 opacity-5">
                  <AwardIcon className="h-16 w-16 text-[#D4AF37]" />
                </div>
                <CardHeader className="p-4 pb-1">
                  <span className="text-[10px] text-zinc-500 uppercase tracking-widest font-bold font-mono">Nível & Experiência</span>
                </CardHeader>
                <CardContent className="p-4 pt-1 space-y-3">
                  <div className="flex justify-between items-baseline">
                    <span className="text-2xl font-semibold text-[#D4AF37] font-heading">Nível {lvlInfo.level}</span>
                    <span className="text-xs text-zinc-400 font-mono">{lvlInfo.currentXP} XP</span>
                  </div>
                  <div className="space-y-1">
                    <Progress value={lvlInfo.progress} className="h-1.5 bg-black/40" />
                    <div className="flex justify-between text-[9px] text-zinc-500 font-mono">
                      <span>Próximo nível</span>
                      <span>{lvlInfo.progress}%</span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Card 2: Streak diário */}
              <Card className="border-[#D4AF37]/10 bg-[#0c0c0f]/80 relative overflow-hidden backdrop-blur-sm">
                <div className="absolute top-0 right-0 p-3 opacity-5">
                  <Flame className="h-16 w-16 text-amber-500 animate-pulse" />
                </div>
                <CardHeader className="p-4 pb-1">
                  <span className="text-[10px] text-zinc-500 uppercase tracking-widest font-bold font-mono font-heading">Streak de Excelência</span>
                </CardHeader>
                <CardContent className="p-4 pt-1 space-y-2">
                  <div className="text-3xl font-light tracking-tight text-white flex items-baseline gap-1.5">
                    <span className="font-semibold text-white">🔥 {currentStreak}</span>
                    <span className="text-xs text-zinc-400 font-normal">dia(s)</span>
                  </div>
                  <div className="text-[10px] text-zinc-500 font-mono">
                    Recorde histórico: <span className="text-[#D4AF37]">⭐ {maxStreak} dias</span>
                  </div>
                </CardContent>
              </Card>

              {/* Card 3: Score Composto */}
              <Card className="border-[#D4AF37]/10 bg-[#0c0c0f]/80 relative overflow-hidden backdrop-blur-sm">
                <div className="absolute top-0 right-0 p-3 opacity-5">
                  <Sparkles className="h-16 w-16 text-emerald-500" />
                </div>
                <CardHeader className="p-4 pb-1">
                  <span className="text-[10px] text-zinc-500 uppercase tracking-widest font-bold font-mono">Score Composto</span>
                </CardHeader>
                <CardContent className="p-4 pt-1 space-y-2">
                  <div className="text-3xl font-light tracking-tight text-white flex items-baseline gap-1.5">
                    <span className="font-semibold text-emerald-400">{latestScore}%</span>
                    <span className="text-xs text-zinc-400 font-normal">hoje</span>
                  </div>
                  <div className="text-[9px] text-zinc-500 leading-tight">
                    Combina produção (60% da meta) e comportamento (40% de avaliações Lumière)
                  </div>
                </CardContent>
              </Card>

              {/* Card 4: Últimas Conquistas (Badges) */}
              <Card className="border-[#D4AF37]/10 bg-[#0c0c0f]/80 relative overflow-hidden backdrop-blur-sm">
                <CardHeader className="p-4 pb-1">
                  <span className="text-[10px] text-zinc-500 uppercase tracking-widest font-bold font-mono">Minhas Insígnias</span>
                </CardHeader>
                <CardContent className="p-4 pt-1 flex flex-col justify-center h-full">
                  {badges.length === 0 ? (
                    <p className="text-[9.5px] text-zinc-400 leading-normal">
                      Sua jornada rumo ao topo começou! Complete suas tarefas e ganhe insígnias! 🚀
                    </p>
                  ) : (
                    <div className="flex gap-2.5 overflow-x-auto pb-1">
                      {badges.slice(-3).reverse().map((b, idx) => (
                        <div key={idx} className="flex flex-col items-center justify-center bg-black/40 border border-white/5 p-1 px-2 rounded-xl text-center min-w-[55px] hover:border-[#D4AF37]/35 transition-all" title={b.description}>
                          <span className="text-lg mb-0.5">{b.icon}</span>
                          <span className="text-[8px] text-zinc-300 font-medium truncate max-w-[50px]">{b.name}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
              
            </div>

            {/* Seção Minha Posição no Ranking */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-0.5">
                <div className="flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-[#D4AF37]" />
                  <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-widest font-mono">Minha Posição no Ranking</span>
                </div>
                {availableMonths && availableMonths.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-zinc-500 uppercase tracking-wider font-mono">Filtrar Mês:</span>
                    <Select value={rankingMonth} onValueChange={(val) => { setHasManuallySelectedRankingMonth(true); setRankingMonth(val); }}>
                      <SelectTrigger className="bg-zinc-900 border-zinc-800 text-white rounded-xl h-8 text-xs min-w-[160px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-zinc-950 border-zinc-800 text-white">
                        {availableMonths.map(opt => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                
                {/* Ranking Geral */}
                <div className="bg-zinc-950 border border-[#D4AF37]/15 rounded-2xl p-4 flex items-center justify-between shadow-xl relative overflow-hidden group hover:border-[#D4AF37]/30 transition-all duration-300">
                  <div className="absolute top-0 right-0 p-2 opacity-[0.03] translate-x-2 -translate-y-2 group-hover:scale-110 transition-transform duration-300">
                    <Trophy className="h-16 w-16 text-[#D4AF37]" />
                  </div>
                  <div className="space-y-1">
                    <span className="text-[9px] text-zinc-500 uppercase tracking-widest font-bold font-mono">Ranking Geral</span>
                    <h3 className="text-base font-light text-white font-sans">
                      {geralPos ? (
                        <>
                          Colocação: <span className="text-[#D4AF37] font-semibold">#{geralPos}</span>
                        </>
                      ) : (
                        <span className="text-zinc-500">Nenhum</span>
                      )}
                    </h3>
                    <p className="text-[10px] text-zinc-400 font-sans">
                      {geralScore !== null ? `Score composto de ${geralScore}%` : 'Sem dados para o mês'}
                    </p>
                  </div>
                  <div className="bg-[#D4AF37]/10 text-[#D4AF37] p-2 rounded-xl border border-[#D4AF37]/20">
                    <Trophy className="w-4 h-4" />
                  </div>
                </div>

                {/* Ranking de Avaliações */}
                <div className="bg-zinc-950 border border-zinc-900 rounded-2xl p-4 flex items-center justify-between shadow-xl relative overflow-hidden group hover:border-[#D4AF37]/20 transition-all duration-300">
                  <div className="absolute top-0 right-0 p-2 opacity-[0.03] translate-x-2 -translate-y-2 group-hover:scale-110 transition-transform duration-300">
                    <FileText className="h-16 w-16 text-[#D4AF37]" />
                  </div>
                  <div className="space-y-1">
                    <span className="text-[9px] text-zinc-500 uppercase tracking-widest font-bold font-mono">Avaliações (Checklist)</span>
                    <h3 className="text-base font-light text-white font-sans">
                      {evalPos ? (
                        <>
                          Colocação: <span className="text-[#D4AF37] font-semibold">#{evalPos}</span>
                        </>
                      ) : (
                        <span className="text-zinc-500">Sem Posição</span>
                      )}
                    </h3>
                    <p className="text-[10px] text-zinc-400 font-sans">
                      {evalScore !== null ? `Nota média de ${evalScore.toFixed(1)}%` : 'Sem checklists no mês'}
                    </p>
                  </div>
                  <div className="bg-zinc-900 text-zinc-400 p-2 rounded-xl border border-zinc-800">
                    <FileText className="w-4 h-4" />
                  </div>
                </div>

                {/* Ranking de Metas */}
                <div className="bg-zinc-950 border border-zinc-900 rounded-2xl p-4 flex items-center justify-between shadow-xl relative overflow-hidden group hover:border-[#D4AF37]/20 transition-all duration-300">
                  <div className="absolute top-0 right-0 p-2 opacity-[0.03] translate-x-2 -translate-y-2 group-hover:scale-110 transition-transform duration-300">
                    <Target className="h-16 w-16 text-[#D4AF37]" />
                  </div>
                  <div className="space-y-1">
                    <span className="text-[9px] text-zinc-500 uppercase tracking-widest font-bold font-mono">Metas Individuais</span>
                    <h3 className="text-base font-light text-white font-sans">
                      {goalsPos ? (
                        <>
                          Colocação: <span className="text-[#D4AF37] font-semibold">#{goalsPos}</span>
                        </>
                      ) : (
                        <span className="text-zinc-500">Sem Posição</span>
                      )}
                    </h3>
                    <p className="text-[10px] text-zinc-400 font-sans">
                      {goalsHitVal !== null && totalGoalsVal ? `${goalsHitVal}/${totalGoalsVal} metas batidas` : 'Sem metas no mês'}
                    </p>
                  </div>
                  <div className="bg-zinc-900 text-zinc-400 p-2 rounded-xl border border-zinc-800">
                    <Target className="w-4 h-4" />
                  </div>
                </div>

              </div>
            </div>

            {/* Ranking do Salão */}
            <Card className="border-zinc-900 bg-black/60 rounded-2xl shadow-xl overflow-hidden">
              <CardHeader className="p-5 pb-3 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-semibold text-white font-heading flex items-center gap-1.5">
                     <Trophy className="w-4 h-4 text-[#D4AF37]" /> Ranking de Performance do Salão
                  </CardTitle>
                  <CardDescription className="text-[10px] text-zinc-500">
                     Acompanhe a classificação baseada no score composto e metas ({availableMonths.find(m => m.value === rankingMonth)?.label || rankingMonth})
                  </CardDescription>
                </div>
                <div className="bg-[#D4AF37]/10 text-[#D4AF37] border border-[#D4AF37]/20 rounded-full px-3 py-1 text-[9px] font-mono font-bold tracking-widest flex items-center gap-1">
                  CORE RANKING 🏆
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {performanceList.length === 0 ? (
                  <div className="p-8 text-center text-zinc-400 text-xs">
                    Nenhum colaborador ranqueado este mês ainda. Comece as avaliações no checklist para inaugurar o placar! 🏁
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs text-zinc-300">
                      <thead className="text-[10px] text-zinc-500 uppercase tracking-wider font-semibold font-mono border-b border-zinc-900">
                        <tr>
                          <th className="p-4 pl-6 text-center w-16">Posição</th>
                          <th className="p-4">Nome</th>
                          <th className="p-4">Nível</th>
                          <th className="p-4 text-center">XP do Mês</th>
                          <th className="p-4 text-center">Score Composto</th>
                          <th className="p-4 text-center">Avaliações (30%)</th>
                          <th className="p-4 text-center">Metas (70%)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-900/40">
                        {performanceList.map((p, idx) => {
                          const isFirst = idx === 0;
                          
                          return (
                            <tr key={p.id} className={cn("hover:bg-zinc-950/45 transition-colors", p.id === myProfile?.id && "bg-[#D4AF37]/5 font-medium")}>
                              <td className="p-4 pl-6 text-center font-heading font-semibold text-sm">
                                {isFirst ? (
                                  <span className="text-yellow-500 text-lg" title="Líder do Mês">👑</span>
                                ) : (
                                  <span>#{idx + 1}</span>
                                )}
                              </td>
                              <td className="p-4 flex items-center gap-2 border-l-4 border-zinc-800">
                                <span className="font-semibold text-white">{p.name || p.fullName}</span>
                                {isFirst && (
                                  <span className="text-[8px] uppercase bg-yellow-500/15 border border-yellow-500/40 text-yellow-500 font-bold px-1.5 py-0.5 rounded leading-none">
                                     Líder do mês
                                  </span>
                                )}
                                {p.id === myProfile?.id && (
                                  <span className="text-[8px] uppercase bg-[#D4AF37]/20 border border-[#D4AF37]/40 text-[#D4AF37] font-bold px-1.5 py-0.5 rounded leading-none font-mono">
                                     VOCÊ
                                  </span>
                                )}
                              </td>
                              <td className="p-4">
                                <span className="p-1 px-2.5 bg-zinc-900 text-zinc-300 border border-white/5 rounded-full text-[10px] font-semibold font-mono">
                                   Nível {p.level || 1}
                                </span>
                              </td>
                              <td className="p-4 font-semibold text-white text-center font-mono">
                                {p.totalXP || 0} XP
                              </td>
                              <td className="p-4 text-center font-semibold text-[#D4AF37] font-mono">
                                {p.performanceScore}%
                              </td>
                              <td className="p-4 text-center font-mono text-zinc-400">
                                {p.totalChecklists > 0 ? `${p.avgScore.toFixed(1)}%` : 'N/A'}
                              </td>
                              <td className="p-4 text-center">
                                <span className="font-bold font-mono text-xs text-white">
                                  {p.totalGoals > 0 ? `${p.goalsHit}/${p.totalGoals}` : 'N/A'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        );
      })()}

      {/* ==================== SCREEN: OVERVIEW (PAINEL) ==================== */}
      {activeTab === 'painel' && (
        <div className="space-y-6">
          
          {/* Central de Alertas e Notificações Pessoais */}
          {activeAlerts.length > 0 && (
            <div className="space-y-2.5 animate-in fade-in slide-in-from-top-3 duration-350">
              <div className="flex items-center gap-1.5 px-0.5">
                <Bell className="w-3.5 h-3.5 text-[#D4AF37] animate-bounce" />
                <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-widest font-mono">Central de Alertas</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {activeAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    id={`personal-alert-${alert.id}`}
                    className={cn(
                      "flex items-start gap-3 p-4 rounded-2xl border text-xs relative overflow-hidden transition-all duration-300 shadow-md",
                      alert.type === 'success' ? "bg-gradient-to-br from-green-500/10 to-emerald-500/[0.03] border-green-500/20 text-zinc-100" :
                      alert.type === 'warning' ? "bg-gradient-to-br from-amber-500/10 to-yellow-500/[0.03] border-amber-500/20 text-zinc-100" :
                      "bg-gradient-to-br from-red-500/10 to-rose-500/[0.03] border-red-500/20 text-zinc-100"
                    )}
                  >
                    <div className="mt-0.5 select-none text-lg p-1.5 bg-black/40 rounded-xl leading-none font-mono font-bold shrink-0">
                      {alert.category === 'goal_near' ? '🎯' :
                       alert.category === 'top_ranked' ? '👑' : '⚠️'}
                    </div>
                    <div className="space-y-1 pr-6 flex-1">
                      <p className="font-bold text-[12.5px] text-white flex items-center gap-1">
                        {alert.title}
                      </p>
                      <p className="leading-relaxed text-zinc-300 text-[11px] font-sans font-light">
                        {alert.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => dismissAlert(alert.id)}
                      className="absolute top-3.5 right-3.5 text-zinc-400 hover:text-white hover:bg-white/5 w-6 h-6 rounded-lg flex items-center justify-center transition-colors cursor-pointer text-xs"
                      title="Dispensar alerta"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            
            {/* Rating card */}
            <Card className="border-border bg-card/60">
              <CardContent className="p-4 flex flex-col justify-between h-full">
                <div className="flex justify-between items-center mb-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">Média Lumière</span>
                  <Star className="w-4 h-4 text-primary fill-primary" />
                </div>
                <div className="text-3xl font-light">{overallAvg > 0 ? overallAvg.toFixed(1) : "-"} <span className="text-[10px] text-muted-foreground font-sans">/ 5.0</span></div>
                <p className="text-[10px] text-muted-foreground/80 mt-2">Baseado em {presentEvaluations.length} feedback(s)</p>
              </CardContent>
            </Card>

            {/* Attendance card */}
            <Card className="border-border bg-card/60">
              <CardContent className="p-4 flex flex-col justify-between h-full">
                <div className="flex justify-between items-center mb-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">Assiduidade</span>
                  <CalendarCheck2 className="w-4 h-4 text-primary" />
                </div>
                <div className="text-3xl font-light text-green-400">{presenceCount} <span className="text-xs text-muted-foreground">presenças</span></div>
                <p className="text-[10px] mt-2 text-destructive">{absenceCount.toLocaleString('pt-BR')} falta(s) registrada(s)</p>
              </CardContent>
            </Card>

            {/* Appointments card */}
            <Card className="border-border bg-card/60">
              <CardContent className="p-4 flex flex-col justify-between h-full">
                <div className="flex justify-between items-center mb-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">Atendimentos</span>
                  <CheckCircle className="w-4 h-4 text-primary" />
                </div>
                <div className="text-3xl font-light">{completedAppointments} <span className="text-xs text-muted-foreground">/ {totalAppointments}</span></div>
                <p className="text-[10px] text-muted-foreground mt-2">Conclusão de agendamentos</p>
              </CardContent>
            </Card>

            {/* Billing card */}
            <Card className="border-border bg-card/60">
              <CardContent className="p-4 flex flex-col justify-between h-full">
                <div className="flex justify-between items-center mb-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">Produção (Mês)</span>
                  <DollarSign className="w-4 h-4 text-primary" />
                </div>
                <div className="text-3xl font-light text-[#d4af37]">{formatBRL(currentMonthEarnings)}</div>
                <p className="text-[10px] text-muted-foreground mt-2">Total faturado neste mês</p>
              </CardContent>
            </Card>
          </div>

          <WeeklyGoalForecastPanel
            appointments={myAppointments}
            services={services}
            professionals={myProfile ? [myProfile] : []}
            goals={myGoals}
            selectedDate={todayStr}
            selectedProfessionalIds={myProfile ? [myProfile.id] : []}
            currentUserRole="professional"
            compact
            onRequestWhatsAppConfirmation={canContactClients ? handleRequestWhatsApp : undefined}
            onSelectAppointment={() => setTab("agenda")}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            
            {/* Agenda Preview */}
            <Card className="border-border bg-card/50">
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-heading font-medium">Próximos Atendimentos</CardTitle>
                  <CardDescription className="text-xs">Agenda operacional de hoje</CardDescription>
                </div>
                <Button size="xs" onClick={() => setTab("agenda")} className="border-primary/20 text-primary border rounded-xl hover:bg-primary/5 bg-transparent">Ver Todos</Button>
              </CardHeader>
              <CardContent className="p-4 space-y-3">
                {todayAppointments.length === 0 ? (
                  <div className="text-center py-8 text-xs text-muted-foreground">Nenhum atendimento para hoje.</div>
                ) : (
                  todayAppointments.slice(0, 3).map(app => (
                    <div key={app.id} className="flex justify-between items-center p-3 bg-black/20 rounded-xl border border-white/5">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-primary">{app.time}</span>
                          <span className="text-[11px] text-foreground">{app.clientName}</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground">{app.serviceName}</p>
                      </div>
                      <span className={cn(
                        "text-[9px] uppercase font-bold px-2 py-0.5 rounded-full",
                        app.status === 'completed' ? "bg-green-500/10 text-green-400" : "bg-primary/10 text-primary"
                      )}>{app.status}</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            {/* Last Evaluation Preview */}
            <Card className="border-border bg-card/50">
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-heading font-medium">Última Avaliação Lumière</CardTitle>
                  <CardDescription className="text-xs">Acompanhamento diário</CardDescription>
                </div>
                <Button size="xs" onClick={() => setTab("avaliacoes")} className="border-primary/20 text-primary border rounded-xl hover:bg-primary/5 bg-transparent">Histórico</Button>
              </CardHeader>
              <CardContent className="p-4">
                {myEvaluations.length === 0 ? (
                  <div className="text-center py-8 text-xs text-muted-foreground">Nenhuma avaliação cadastrada ainda.</div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex justify-between items-center">
                      <span className="text-xs text-muted-foreground">{formatBrDate(myEvaluations[0].date)}</span>
                      <span className="text-xs font-bold font-mono px-2 py-0.5 rounded bg-primary/10 text-primary">
                        {myEvaluations[0].attendanceStatus === 'absent' ? (myEvaluations[0].absencePeriod === 'morning' ? 'Falta (manhã)' : myEvaluations[0].absencePeriod === 'afternoon' ? 'Falta (tarde)' : 'Falta') : myEvaluations[0].attendanceStatus === 'not_attended' ? 'Prejudicado' : `Nota ${myEvaluations[0].totalScore}/${myEvaluations[0].maxScore}`}
                      </span>
                    </div>
                    {myEvaluations[0].observations ? (
                      <p className="text-xs italic bg-white/5 p-3 rounded-lg text-muted-foreground mt-3">
                        "{myEvaluations[0].observations}"
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground mt-2">Dedicado e consistente na presença operacional.</p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

          </div>
        </div>
      )}

      {/* ==================== SCREEN: MINHA AGENDA ==================== */}
      {activeTab === 'agenda' && (
        <div className="space-y-4">
          <WeeklyGoalForecastPanel
            appointments={myAppointments}
            services={services}
            professionals={myProfile ? [myProfile] : []}
            goals={myGoals}
            selectedDate={todayStr}
            selectedProfessionalIds={myProfile ? [myProfile.id] : []}
            currentUserRole="professional"
            compact
            onRequestWhatsAppConfirmation={canContactClients ? handleRequestWhatsApp : undefined}
          />

          <Card className="border-border bg-card/50">
            <CardHeader className="border-b border-white/5 flex flex-col sm:flex-row justify-between sm:items-center gap-4">
              <div>
                <CardTitle className="text-lg font-heading font-normal">Sua Agenda de Atendimentos</CardTitle>
                <CardDescription className="text-xs">
                  Acompanhe confirmações em tempo real (verde = confirmado pelo cliente), veja seus horários da semana e finalize atendimentos.
                </CardDescription>
              </div>
              
              <div className="flex gap-1 bg-muted p-0.5 rounded-lg border border-white/5 self-end">
                <Button 
                  size="xs" 
                  variant={agendaTab === "today" ? "default" : "ghost"}
                  onClick={() => setAgendaTab("today")}
                  className="text-xs rounded-md"
                >
                  Hoje ({todayAppointments.length})
                </Button>
                <Button 
                  size="xs" 
                  variant={agendaTab === "week" ? "default" : "ghost"}
                  onClick={() => setAgendaTab("week")}
                  className="text-xs rounded-md"
                >
                  Esta Semana ({weekAppointments.length})
                </Button>
                <Button 
                  size="xs" 
                  variant={agendaTab === "all" ? "default" : "ghost"}
                  onClick={() => setAgendaTab("all")}
                  className="text-xs rounded-md"
                >
                  Todos ({myAppointments.length})
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-4 md:p-6">
              {displayAppointments.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground">
                  <Calendar className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p className="font-heading font-medium text-sm">Nenhum agendamento encontrado</p>
                  <p className="text-xs font-light mt-1 text-muted-foreground">Não há compromissos para a seleção atual.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {displayAppointments.map(app => {
                    const meta = getAppointmentStatusMeta(app);
                    const canAct = !app.isBlock && app.status !== 'completed' && app.status !== 'canceled';
                    return (
                      <Card key={app.id} className={cn("border transition-colors relative overflow-hidden", meta.cardBg, meta.cardBorder)}>
                        <div className="absolute left-0 top-0 bottom-0 w-1.5" style={{ backgroundColor: meta.accentHex }} />
                        
                        <CardContent className="p-4 pl-5 flex flex-col justify-between h-full">
                          <div>
                            <div className="flex justify-between items-center mb-2 gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-sm font-semibold text-[#171717]">{app.time}</span>
                                <span className="text-[10px] text-[#6B6B6B] bg-white/80 px-2 py-0.5 rounded border border-[#E5E2DC]">{formatBrDate(app.date)}</span>
                              </div>
                              
                              <span className={cn(
                                "text-[10px] font-semibold px-2 py-0.5 rounded-md border",
                                meta.badgeBg,
                                meta.badgeText,
                                meta.badgeBorder
                              )}>{meta.label}</span>
                            </div>

                            <h4 className="font-semibold text-sm text-[#171717]">
                              {app.isBlock ? "Bloqueio de Horário" : app.clientName}
                            </h4>
                            {!app.isBlock && (
                              <p className="text-xs text-[#6B6B6B] mt-0.5">
                                Serviço: <b className="text-[#171717]">{app.serviceName}</b>
                              </p>
                            )}
                            {app.confirmationStatus === 'awaiting_client' && app.status === 'scheduled' && (
                              <p className="text-[11px] text-amber-800 mt-1 font-medium">
                                {app.confirmationChannel === 'whatsapp_cloud'
                                  ? 'Mensagem enviada — aguardando cliente confirmar no WhatsApp'
                                  : 'Link enviado — aguardando cliente confirmar no WhatsApp'}
                              </p>
                            )}
                            {app.notes && (
                              <p className="text-xs text-[#6B6B6B] bg-white/70 border border-[#E5E2DC] p-2 rounded mt-3 italic">
                                "{app.notes}"
                              </p>
                            )}
                          </div>

                          {canAct && (
                            <div className="flex flex-wrap gap-2 justify-end mt-4 pt-3 border-t border-[#E5E2DC]">
                              {app.status === "scheduled" && canContactClients && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={sendingWaId === app.id}
                                  onClick={() => handleRequestWhatsApp(app)}
                                  className="border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 text-xs font-semibold rounded-lg px-2.5 gap-1"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  WhatsApp
                                </Button>
                              )}
                              {app.status !== "in_service" && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={() => changeApptStatus(app.id, 'in_service')}
                                  className="border-sky-300 bg-white text-sky-800 hover:bg-sky-50 text-xs font-semibold rounded-lg px-2.5"
                                >
                                  Iniciar
                                </Button>
                              )}
                              <Button 
                                size="xs" 
                                onClick={() => changeApptStatus(app.id, 'completed')}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg px-3"
                              >
                                Concluir
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ==================== SCREEN: MEU DESEMPENHO ==================== */}
      {activeTab === 'desempenho' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            
            {/* Financial Performance */}
            <Card className="border-border">
              <CardHeader>
                <CardTitle className="text-base font-medium">Evolução Faturamento do Profissional</CardTitle>
                <CardDescription className="text-xs">Mapeia faturamento acumulado e realização de atendimentos cadastrados.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-3 gap-4 text-center">
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Completo</span>
                    <p className="text-2xl font-light text-[#eeef] leading-tight mt-1">{completedAppointments}</p>
                    <p className="text-[10px] text-muted-foreground mt-1">trabalhos</p>
                  </div>
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Produção Mês</span>
                    <p className="text-2xl font-light text-primary leading-tight mt-1">{formatBRL(currentMonthEarnings)}</p>
                    <p className="text-[10px] text-muted-foreground mt-1">{currentMonthStr}</p>
                  </div>
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Histórico</span>
                    <p className="text-2xl font-light text-[#eeef] leading-tight mt-1">{formatBRL(totalEarnings)}</p>
                    <p className="text-[10px] text-muted-foreground mt-1">acumulado</p>
                  </div>
                </div>

                <div className="space-y-4">
                  <h4 className="font-heading font-medium text-sm text-primary">Classificação do Mix de Serviços</h4>
                  {services.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Carregando lista...</p>
                  ) : (
                    <div className="space-y-3">
                      {services.map(s => {
                        const count = myCompletedAppts.filter(a => a.serviceId === s.id).length;
                        if (count === 0) return null;
                        return (
                          <div key={s.id} className="flex justify-between items-center text-xs p-2 bg-black/10 rounded-xl">
                            <span>{s.name}</span>
                            <span className="font-mono text-muted-foreground">{count}x ({formatBRL((Number(s.price) || 0) * count)})</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

          </div>

          <div>
            <Card className="border-border">
              <CardHeader>
                <CardTitle className="text-base font-medium">Métricas Lumière</CardTitle>
                <CardDescription className="text-xs">Classificações e aderência semanal.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs md:text-sm">
                <div className="space-y-2 pb-4 border-b border-white/5">
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">Nota Média:</span>
                    <span className="font-bold text-primary">{overallAvg > 0 ? `${overallAvg.toFixed(2)} / 5.00` : "-"}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">Presenças:</span>
                    <span className="text-green-400 font-semibold">{presenceCount} dias</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">Faltas:</span>
                    <span className="text-destructive font-semibold">{absenceCount.toLocaleString('pt-BR')} dias</span>
                  </div>
                </div>

                <div className="space-y-3 pt-2">
                  <h4 className="font-heading font-medium text-xs text-primary uppercase tracking-wider">Checklist Resumo</h4>
                  <p className="text-xs text-muted-foreground leading-relaxed font-light">
                    As classificações de consistência ajudam você e a gerência a acompanhar a pontualidade, atendimento premium e organização da sua bancada de trabalho diariamente.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* ==================== SCREEN: HISTÓRICO DE AVALIAÇÕES ==================== */}
      {activeTab === 'avaliacoes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="border-border bg-card/50">
            <CardHeader>
              <CardTitle className="text-base font-medium">Histórico de Feedbacks</CardTitle>
              <CardDescription className="text-xs font-light">Suas avaliações diárias registradas pelo gerente ou administrador.</CardDescription>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              {myEvaluations.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground text-xs">Nenhuma avaliação listada.</div>
              ) : (
                myEvaluations.map(evalRun => {
                  const isSelected = selectedEval?.id === evalRun.id;
                  return (
                    <div 
                      key={evalRun.id}
                      onClick={() => setSelectedEval(evalRun)}
                      className={cn(
                        "p-4 rounded-2xl border transition-all duration-150 cursor-pointer flex justify-between items-center",
                        isSelected ? "border-primary bg-primary/5" : "border-white/5 bg-black/10 hover:border-white/10"
                      )}
                    >
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-[10px] text-muted-foreground">{formatBrDate(evalRun.date)}</p>
                          {(() => {
                            const evalFunc = evalRun.evaluationFunction || evalRun.evaluatedFunction || evalRun.professionalFunction || evalRun.primaryFunction;
                            if (evalFunc) {
                              return (
                                <span className="text-[9px] bg-primary/10 border border-primary/20 text-[#D4AF37] px-1.5 py-0.5 rounded leading-none uppercase font-semibold font-mono">
                                  {evalFunc}
                                </span>
                              );
                            }
                            return null;
                          })()}
                        </div>
                        <h4 className="text-sm font-medium mt-1">
                          {evalRun.attendanceStatus === 'absent' ? (
                            <span className="text-destructive font-semibold">{evalRun.absencePeriod === 'morning' ? 'Falta (manhã)' : evalRun.absencePeriod === 'afternoon' ? 'Falta (tarde)' : 'Falta Registrada'}</span>
                          ) : evalRun.attendanceStatus === 'not_attended' ? (
                            <span className="text-purple-400 font-semibold">Prejudicado / Não Atendeu</span>
                          ) : evalRun.attendanceStatus === 'not_performed' ? (
                            <span className="text-cyan-400 font-semibold font-mono">Função não Executada / Dispensa</span>
                          ) : (
                            `Avaliação Diária: Nota ${evalRun.totalScore}/${evalRun.maxScore || 40}`
                          )}
                        </h4>
                        {evalRun.classification && evalRun.attendanceStatus !== 'absent' && evalRun.attendanceStatus !== 'not_attended' && (
                          <p className="text-xs text-primary mt-1 font-light">{evalRun.classification}</p>
                        )}
                      </div>
                      <ChevronRight className={cn("w-5 h-5", isSelected ? "text-primary translate-x-1" : "text-muted-foreground")} />
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <Card className="border-border bg-card/50">
            {selectedEval ? (
              <CardContent className="p-6 space-y-4">
                <div className="border-b border-white/5 pb-4">
                  <div className="flex justify-between items-center">
                    <h3 className="text-base font-semibold text-primary">Avaliação de {formatBrDate(selectedEval.date)}</h3>
                    <span className={cn(
                      "text-xs px-2.5 py-0.5 rounded-full font-bold",
                      selectedEval.attendanceStatus === 'absent' ? "bg-destructive/15 text-destructive" : (selectedEval.attendanceStatus === 'not_attended' ? "bg-purple-500/15 text-purple-400" : "bg-primary/15 text-primary")
                    )}>
                      {selectedEval.attendanceStatus === 'absent' ? (selectedEval.absencePeriod === 'morning' ? 'Falta (manhã)' : selectedEval.absencePeriod === 'afternoon' ? 'Falta (tarde)' : 'Falta') : (selectedEval.attendanceStatus === 'not_attended' ? 'Prejudicado' : `${selectedEval.percentage ? Math.round(selectedEval.percentage) : 0}%`)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Avaliador: {selectedEval.evaluatorName || "Administrador"}</p>
                </div>

                {selectedEval.attendanceStatus === 'absent' ? (
                  <div className="text-center py-6">
                    <AlertCircle className="w-8 h-8 text-destructive mx-auto mb-2" />
                    <h4 className="font-semibold text-destructive">FALTA CONFIRMADA</h4>
                    <p className="text-xs text-muted-foreground p-3 border border-destructive/10 bg-destructive/5 rounded-xl italic mt-3">
                      Justificativa: "{selectedEval.absenceReason || "Nenhuma observação prestada"}"
                    </p>
                  </div>
                ) : selectedEval.attendanceStatus === 'not_attended' ? (
                  <div className="text-center py-6 font-sans">
                    <Info className="w-8 h-8 text-purple-400 mx-auto mb-2 animate-pulse" />
                    <h4 className="font-semibold text-purple-400 uppercase tracking-widest text-xs font-mono">Prejudicado / Não atendeu</h4>
                    <p className="text-xs text-zinc-400 mt-2 max-w-sm mx-auto font-light leading-relaxed">
                      O profissional não realizou atendimentos neste dia devido a fatores alheios ao seu controle. Este registro operacional foi marcado como Prejudicado, não gerando nota ou falta.
                    </p>
                    {selectedEval.observations && (
                      <p className="text-xs text-slate-300 p-3 border border-purple-500/10 bg-purple-500/5 rounded-xl italic mt-3">
                        Justificativa: "{selectedEval.observations}"
                      </p>
                    )}
                  </div>
                ) : selectedEval.attendanceStatus === 'not_performed' ? (
                  <div className="text-center py-6 font-sans">
                    <Info className="w-8 h-8 text-cyan-400 mx-auto mb-2 animate-pulse" />
                    <h4 className="font-semibold text-cyan-400 uppercase tracking-widest text-xs font-mono">Função não Executada / Dispensa</h4>
                    <p className="text-xs text-zinc-400 mt-2 max-w-sm mx-auto font-light leading-relaxed">
                      Esta função específica não precisou ser desempenhada ou avaliada nesta data de hoje (ex: devido a escalas diferenciadas ou falta de demandas nesta especialidade).
                    </p>
                    {selectedEval.observations && (
                      <p className="text-xs text-slate-300 p-3 border border-cyan-500/10 bg-cyan-500/5 rounded-xl italic mt-3">
                        Comentário de Dispensa: "{selectedEval.observations}"
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>Pontuação</span>
                        <span>{selectedEval.totalScore} de {selectedEval.maxScore || 40}</span>
                      </div>
                      <Progress value={selectedEval.percentage || 0} className="h-1.5" />
                    </div>

                    <div className="space-y-3 pt-2">
                      <h4 className="font-heading font-medium text-xs text-primary uppercase tracking-wider">Notas por Item</h4>
                      {selectedEval.categoryScores && Object.keys(selectedEval.categoryScores).length > 0 ? (
                        Object.entries(selectedEval.categoryScores).map(([cat, score]) => {
                          const valScore = Number(score) || 0;
                          return (
                            <div key={cat} className="space-y-1 text-xs">
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">{cat}</span>
                                <span className="font-bold text-white leading-none flex items-center gap-1">{valScore} <Star className="w-3 h-3 text-primary fill-primary" /></span>
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <p className="text-xs text-muted-foreground">Não há notas específicas mapeadas por item.</p>
                      )}
                    </div>

                    {selectedEval.observations && (
                      <div className="pt-4 border-t border-white/5 space-y-1.5">
                        <span className="text-xs font-semibold text-primary">Comentários e Feedbacks:</span>
                        <p className="text-xs italic bg-[#101014] border border-white/5 text-muted-foreground p-3 rounded-xl">
                          "{selectedEval.observations}"
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            ) : (
              <CardContent className="p-8 flex flex-col items-center justify-center text-center text-muted-foreground">
                <FileText className="w-10 h-10 mb-3 opacity-30" />
                <p className="font-medium text-sm">Selecione uma avaliação</p>
                <p className="text-xs">Selecione uma data no histórico ao lado para abrir os detalhes do feedback Lumière.</p>
              </CardContent>
            )}
          </Card>
        </div>
      )}

      {/* ==================== SCREEN: MINHAS METAS ==================== */}
      {activeTab === 'metas' && (
        <div className="space-y-6">
          <GoalPredictabilityPanel
            mode="professional"
            professionals={myProfile ? [myProfile] : []}
            appointments={myAppointments}
            services={services}
            goals={myGoals}
            selectedMonth={currentMonthStr}
            focusedProfessionalId={myProfile?.id}
            onRequestWhatsAppConfirmation={canContactClients ? handleRequestWhatsApp : undefined}
            onOpenAppointment={() => setTab("agenda")}
            title="Previsibilidade de Faturamento (Base Confirmados)"
          />

          <Card className="border-border bg-card/50">
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <CardTitle className="text-base font-medium">Detalhamento por Semana & Previsibilidade</CardTitle>
                <CardDescription className="text-xs">Compare realizado, agendamentos confirmados da semana e projeção de meta.</CardDescription>
              </div>

              {/* Business days configuration selector */}
              {currentGoal && (
                <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/10 self-start sm:self-center">
                  <button
                    type="button"
                    onClick={() => setUseBusinessDays(false)}
                    className={`px-3 py-1 rounded-lg text-[9px] uppercase font-bold tracking-wider transition-all ${
                      !useBusinessDays
                        ? "bg-primary text-black font-extrabold"
                        : "text-muted-foreground hover:text-white"
                    }`}
                  >
                    Dias Corridos
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseBusinessDays(true)}
                    className={`px-3 py-1 rounded-lg text-[9px] uppercase font-bold tracking-wider transition-all ${
                      useBusinessDays
                        ? "bg-primary text-black font-extrabold"
                        : "text-muted-foreground hover:text-white"
                    }`}
                  >
                    Dias Úteis
                  </button>
                </div>
              )}
            </CardHeader>
            <CardContent className="p-4 md:p-6 space-y-6">
              {!currentGoal || !goalProgress ? (
                <div className="text-center py-10 text-muted-foreground">
                  <Target className="w-10 h-10 mx-auto mb-3 opacity-30 text-primary animate-pulse" />
                  <p className="font-heading font-medium text-sm text-foreground">Nenhuma meta ativa para {currentMonthStr}</p>
                  <p className="text-xs mt-1">A gerência estabelecerá metas de faturamento e comissionamento para você aqui.</p>
                </div>
              ) : (
                <div className="max-w-3xl mx-auto space-y-6">
                  
                  {/* Seletor Visual de Semanas do Mês */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest font-mono flex items-center gap-1.5">
                        <Calendar className="w-3 h-3 text-primary" />
                        Escolha a Semana de Acompanhamento
                      </span>
                      <span className="text-[10px] text-zinc-500 font-mono">
                        Mês: {currentGoal.month}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {weeklySplits.map((week, idx) => {
                        const isSelected = selectedWeekIndex === idx;
                        const isCurrent = currentWeekIdx === idx;
                        const weekPred = calculateGoalPredictability(
                          myAppointments,
                          services,
                          myProfile.id,
                          week.startDate,
                          week.endDate,
                          week.targetAmount || 0
                        );
                        const weekRev = weekPred.realizedRevenue;
                        const isHit = week.targetAmount > 0 && weekRev >= week.targetAmount;
                        const isCovered = week.targetAmount > 0 && weekPred.projectedTotalRevenue >= week.targetAmount;
                        const weekPct = week.targetAmount > 0 ? Math.min(Math.round((weekRev / week.targetAmount) * 100), 100) : 0;

                        return (
                          <button
                            key={week.weekNumber}
                            type="button"
                            onClick={() => setSelectedWeekIndex(idx)}
                            className={cn(
                              "p-3 rounded-2xl border text-left transition-all relative overflow-hidden flex flex-col justify-between cursor-pointer",
                              isSelected
                                ? "bg-[#FAF9F7] border-[#B89B5E] ring-1 ring-[#B89B5E] shadow-xs"
                                : "bg-white border-[#E5E2DC] hover:bg-[#FAF9F7]"
                            )}
                          >
                            <div className="flex items-center justify-between w-full mb-1">
                              <span className={cn(
                                "text-xs font-bold font-heading",
                                isSelected ? "text-[#8A6D36]" : "text-[#171717]"
                              )}>
                                Semana {week.weekNumber}
                              </span>
                              {isCurrent && (
                                <span className="text-[8px] bg-[#171717] text-white font-bold px-1.5 py-0.5 rounded-md uppercase tracking-wider">
                                  Atual
                                </span>
                              )}
                            </div>

                            <p className="text-[10px] text-[#6B6B6B] font-mono mb-2 truncate">
                              {week.startDate.slice(8, 10)}/{week.startDate.slice(5, 7)} a {week.endDate.slice(8, 10)}/{week.endDate.slice(5, 7)}
                            </p>

                            <div className="space-y-1 w-full pt-1 border-t border-[#E5E2DC]">
                              <div className="flex justify-between items-center text-[10px] font-mono">
                                <span className={cn("font-bold", isHit ? "text-emerald-700" : "text-[#171717]")}>
                                  {formatBRL(weekRev)}
                                </span>
                                <span className="text-[#6B6B6B]">{weekPct}%</span>
                              </div>
                              <Progress value={weekPct} className="h-1 bg-[#EAE7E0]" />
                              <div className="flex justify-between text-[9px] text-[#6B6B6B]">
                                <span>Agenda: {formatBRL(weekPred.scheduledTotalRevenue)}</span>
                                {isCovered && !isHit && <span className="text-emerald-700 font-semibold">Coberta</span>}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Card Principal de Destaque: META SEMANAL + PREVISÃO */}
                  <div className="bg-[#FAF9F7] p-6 rounded-2xl border border-[#E5E2DC] space-y-5 text-center relative overflow-hidden">
                    <div className="flex justify-between items-center flex-wrap gap-2">
                      <span className="text-[11px] bg-white text-[#8A6D36] border border-[#E5E2DC] font-semibold px-3 py-1 rounded-lg flex items-center gap-1.5">
                        <Target className="w-3.5 h-3.5 text-[#8A6D36]" />
                        {selectedWeek?.label || `Semana ${selectedWeekIndex + 1}`}
                        {currentWeekIdx === selectedWeekIndex && " • Semana Atual"}
                      </span>

                      <span className={cn(
                        "text-[11px] font-semibold rounded-lg px-2.5 py-1 border",
                        isSelectedWeekHit
                          ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                          : selectedWeekPred && selectedWeekPred.missingWithAgenda <= 0 && selectedWeekTarget > 0
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-white text-[#6B6B6B] border-[#E5E2DC]"
                      )}>
                        {isSelectedWeekHit
                          ? "Meta da Semana Batida!"
                          : selectedWeekPred && selectedWeekPred.missingWithAgenda <= 0 && selectedWeekTarget > 0
                            ? "Coberta pelos Agendamentos"
                            : `${selectedWeekPct}% realizado • ${selectedWeekPred ? selectedWeekPred.projectedPercent.toFixed(0) : selectedWeekPct}% previsto`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
                      <div className="bg-white p-4 rounded-xl border border-[#E5E2DC]">
                        <span className="text-[11px] text-[#6B6B6B] block">Realizado na Semana</span>
                        <p className="text-2xl font-bold text-[#171717] tabular-nums mt-1">
                          {formatBRL(selectedWeekRevenue)}
                        </p>
                        <p className="text-[11px] text-[#6B6B6B] mt-1 tabular-nums">
                          Meta: {formatBRL(selectedWeekTarget)}
                        </p>
                      </div>

                      <div className="bg-emerald-50/70 p-4 rounded-xl border border-emerald-200">
                        <span className="text-[11px] text-emerald-900 block">Projetado na Semana (c/ Confirmados)</span>
                        <p className="text-2xl font-bold text-emerald-800 tabular-nums mt-1">
                          {formatBRL(selectedWeekPred?.confirmedTotalRevenue || selectedWeekRevenue)}
                        </p>
                        <p className="text-[11px] text-emerald-800/80 mt-1 tabular-nums">
                          {selectedWeekPred?.confirmedCount || 0} conf. • {selectedWeekPred?.pendingCount || 0} a confirmar
                        </p>
                      </div>

                      <div className="bg-white p-4 rounded-xl border border-[#B89B5E]/40">
                        <span className="text-[11px] text-[#8A6D36] font-semibold block">
                          {selectedWeekPred && selectedWeekPred.missingWithConfirmed <= 0
                            ? "Meta Semanal Garantida"
                            : "Falta p/ Meta Semanal"}
                        </span>
                        <p className="text-2xl font-bold text-[#171717] tabular-nums mt-1">
                          {selectedWeekPred && selectedWeekPred.missingWithConfirmed > 0
                            ? formatBRL(selectedWeekPred.missingWithConfirmed)
                            : `+${formatBRL(selectedWeekPred?.surplusWithConfirmed || 0)}`}
                        </p>
                        <p className="text-[11px] text-[#6B6B6B] mt-1 tabular-nums">
                          {selectedWeekRemaining > 0
                            ? `Falta faturar: ${formatBRL(selectedWeekRemaining)}`
                            : "Meta já superada!"}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Acumulado Mensal Retrátil */}
                  <div className="border border-[#E5E2DC] bg-white rounded-2xl p-4">
                    <button
                      type="button"
                      onClick={() => setShowMonthlyDetails(prev => !prev)}
                      className="w-full flex items-center justify-between text-xs font-semibold text-[#171717] cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Info className="w-4 h-4 text-[#8A6D36]" />
                        Resumo Consolidado do Mês ({currentGoal.month})
                      </span>
                      <span className="text-[11px] text-[#8A6D36] underline decoration-dotted">
                        {showMonthlyDetails ? "Ocultar ▲" : "Visualizar ▼"}
                      </span>
                    </button>

                    {showMonthlyDetails && (
                      <div className="pt-4 mt-3 border-t border-[#E5E2DC] space-y-3 text-xs">
                        <div className="grid grid-cols-2 gap-4">
                          <div className="bg-[#FAF9F7] p-3 rounded-xl border border-[#E5E2DC]">
                            <span className="text-[10px] text-[#6B6B6B] uppercase block">Meta Total do Mês</span>
                            <span className="text-base font-bold text-[#171717] tabular-nums">{formatBRL(currentGoal.targetValue)}</span>
                          </div>
                          <div className="bg-[#FAF9F7] p-3 rounded-xl border border-[#E5E2DC] text-right">
                            <span className="text-[10px] text-[#6B6B6B] uppercase block">Realizado no Mês</span>
                            <span className="text-base font-bold text-emerald-700 tabular-nums">{formatBRL(currentGoal.currentValue)}</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ==================== SCREEN: MEU PERFIL ==================== */}
      {activeTab === 'lumi' && <LumiProfessionalTools canContactClients={canContactClients} />}

      {activeTab === 'perfil' && (
        <div className="space-y-6 max-w-2xl mx-auto">
          <Card className="border-border bg-card/50">
            <CardHeader>
              <CardTitle className="text-base font-medium flex items-center gap-2">
                <User className="w-4 h-4 text-[#D4AF37]" /> Meu Perfil Profissional
              </CardTitle>
              <CardDescription className="text-xs">
                Mantenha seus dados de contato e especialidades de atendimento sempre atualizados.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 md:p-6">
              <form onSubmit={handleSaveProfile} className="space-y-6">
                
                {/* Name & Phone inputs group */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="perfName" className="text-xs font-semibold text-zinc-300">Meu Nome Completo <span className="text-[#D4AF37]">*</span></Label>
                    <Input 
                      id="perfName" 
                      value={editName} 
                      onChange={(e) => setEditName(e.target.value)} 
                      placeholder="Seu nome por extenso"
                      className="bg-black/40 border-white/10 text-white rounded-xl h-11 text-xs focus:border-[#D4AF37]/50"
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="perfPhone" className="text-xs font-semibold text-zinc-300">Celular (Opcional)</Label>
                    <Input 
                      id="perfPhone" 
                      value={editPhone} 
                      onChange={(e) => setEditPhone(e.target.value)} 
                      placeholder="Ex: (00) 00000-0000"
                      className="bg-black/40 border-white/10 text-white rounded-xl h-11 text-xs focus:border-[#D4AF37]/50"
                    />
                  </div>
                </div>

                {/* Email (Read Only Warning) */}
                <div className="space-y-1 bg-zinc-950/40 p-3 rounded-xl border border-white/5">
                  <span className="text-[10px] text-zinc-500 font-bold uppercase tracking-wider block">Conta Atrelada (E-mail)</span>
                  <span className="text-xs text-zinc-300 font-mono block select-none">{myProfile?.email}</span>
                  <p className="text-[9px] text-zinc-500">Para alterar seu e-mail cadastrado, entre em contato com seu administrador.</p>
                </div>

                {/* Primary function selection dropdown */}
                <div className="space-y-2">
                  <Label htmlFor="perfPrimary" className="text-xs font-semibold text-zinc-300">Função Principal <span className="text-[#D4AF37]">*</span></Label>
                  <div className="relative">
                    <select
                      id="perfPrimary"
                      value={editPrimary}
                      onChange={(e) => setEditPrimary(e.target.value)}
                      required
                      className="w-full bg-black/40 border border-white/10 text-white rounded-xl h-11 px-3 text-xs focus:outline-none focus:border-primary appearance-none cursor-pointer"
                    >
                      <option value="">-- Escolha sua função principal --</option>
                      {PROFESSIONAL_SPECIALTIES.map((spec) => (
                        <option key={spec} value={spec}>{spec}</option>
                      ))}
                    </select>
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500 text-xs">
                      ▼
                    </div>
                  </div>

                  {editPrimary === 'Outro' && (
                    <div className="pt-2">
                      <Label htmlFor="perfCustomPrimary" className="text-[10px] text-zinc-400">Escreva qual é o seu cargo/função principal:</Label>
                      <Input
                        id="perfCustomPrimary"
                        value={editCustomPrimary}
                        onChange={(e) => setEditCustomPrimary(e.target.value)}
                        placeholder="Ex: Cabeleireira Visagista"
                        className="bg-black/40 border-white/10 text-white rounded-xl h-11 text-xs focus:border-[#D4AF37]/50 mt-1"
                        required
                      />
                    </div>
                  )}
                </div>

                {/* Additional Functions Checkboxes Grid */}
                <div className="space-y-2 pt-1">
                  <Label className="text-xs font-semibold text-zinc-300">Funções Adicionais / Especialidades Extras</Label>
                  <p className="text-[11px] text-zinc-400 font-light leading-relaxed">
                    Marque todas as outras funções que você realiza além da sua principal. No LumiereOS, você usa um único cadastro para todas as suas frentes.
                  </p>
                  
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-52 overflow-y-auto p-3 bg-black/40 border border-[#ffffff05] rounded-2xl scrollbar-thin">
                    {PROFESSIONAL_SPECIALTIES.filter(s => s !== editPrimary).map((spec) => {
                      const isChecked = editExtras.includes(spec);
                      return (
                        <button
                          key={spec}
                          type="button"
                          onClick={() => {
                            setEditExtras(prev =>
                              prev.includes(spec) ? prev.filter(p => p !== spec) : [...prev, spec]
                            );
                          }}
                          className={`flex items-center gap-2.5 p-2 rounded-xl text-left text-xs transition-all border ${
                            isChecked 
                              ? 'bg-primary/10 border-primary/45 text-primary font-semibold shadow-[0_2px_10px_rgba(212,175,55,0.05)]' 
                              : 'bg-black/30 border-[#ffffff05] text-zinc-400 hover:border-white/10 hover:text-zinc-200'
                          }`}
                          style={{ minHeight: '44px' }}
                        >
                          <div className={`w-4 h-4 rounded flex items-center justify-center border text-[10px] ${isChecked ? 'bg-primary border-primary text-black' : 'border-zinc-500'} shrink-0`}>
                            {isChecked && <CheckCircle className="w-3 h-3 stroke-[2.5]" />}
                          </div>
                          <span className="truncate leading-none">{spec}</span>
                        </button>
                      );
                    })}
                  </div>

                  {editExtras.includes('Outro') && (
                    <div className="pt-2">
                      <Label htmlFor="perfCustomExtras" className="text-[10px] text-zinc-400">Escreva suas outras funções adicionais separadas por vírgula:</Label>
                      <Input
                        id="perfCustomExtras"
                        value={editCustomExtras}
                        onChange={(e) => setEditCustomExtras(e.target.value)}
                        placeholder="Ex: Escovista, Designer de Cargas"
                        className="bg-black/40 border-white/10 text-white rounded-xl h-11 text-xs focus:border-[#D4AF37]/50 mt-1"
                        required
                      />
                    </div>
                  )}
                </div>

                {/* Submit Buttons footer */}
                <div className="flex justify-end gap-3 pt-4 border-t border-white/5">
                  <Button
                    type="submit"
                    disabled={isSaving}
                    className="bg-[#D4AF37] hover:bg-[#b08f2e] text-black font-semibold h-11 px-6 rounded-xl text-xs flex items-center justify-center gap-2 transition-all"
                  >
                    {isSaving ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Salvando...
                      </>
                    ) : (
                      "Salvar Dados do Perfil"
                    )}
                  </Button>
                </div>

              </form>
            </CardContent>
          </Card>

          {salonData?.id && userData?.id && (
            <PushNotificationSettingsCard
              salonId={salonData.id}
              userId={userData.id}
              professionalDocId={myProfile?.id}
              initialPushEnabled={myProfile?.pushEnabled}
              initialTokensCount={
                myProfile?.fcmTokens?.length || (myProfile?.fcmToken ? 1 : 0)
              }
              initialPreferences={myProfile?.pushPreferences}
            />
          )}
        </div>
      )}

      {/* Modal de Disparo de Confirmação WhatsApp (Fallback Link Seguro) */}
      <Dialog
        open={Boolean(waDispatchResult)}
        onOpenChange={(open) => !open && setWaDispatchResult(null)}
      >
        <DialogContent className="bg-white border border-[#E5E2DC] text-[#171717] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg text-[#171717] flex items-center gap-2">
              <MessageCircle className="w-5 h-5 text-emerald-600" />
              Confirmar com {waDispatchResult?.appointment.clientName}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#6B6B6B]">
              Envie esta mensagem pelo WhatsApp. Assim que o cliente tocar no link e confirmar, o agendamento muda para verde na sua agenda!
            </DialogDescription>
          </DialogHeader>

          {waDispatchResult && (
            <div className="space-y-4 pt-2 text-xs">
              <div className="bg-[#FAF9F7] border border-[#E5E2DC] rounded-xl p-3 whitespace-pre-wrap text-[11px] text-[#171717] leading-relaxed max-h-48 overflow-y-auto">
                {waDispatchResult.response.messageText}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <a
                  href={waDispatchResult.response.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setWaDispatchResult(null)}
                  className="flex-1 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-2 px-4 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Abrir WhatsApp Agora
                </a>
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    const copied = await copyTextToClipboard(waDispatchResult.response.confirmUrl);
                    if (copied) toast.success("Link de confirmação copiado!");
                    else toast.error("Não foi possível copiar.");
                  }}
                  className="h-10 rounded-xl border-[#E5E2DC] text-xs font-semibold gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copiar Link
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}
