import React, { useState, useEffect } from "react";
import { useAreaRole } from '@/hooks/useMemberPermission';
import { useAuth } from "../../contexts/AuthContext";
import { db } from "@/lib/firebase";
import { logAuditEvent } from "../../lib/audit";
import {
  collection,
  query,
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { Goal, Professional, Service, Appointment, ProfessionalGoal } from "../../types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { normalizeGoal, calculateGoalProgress, GoalProgress, getDaysCount, generateDefaultWeeklySplits, calculateGoalPredictability, NormalizedGoal } from "../../lib/goals";
import { WeeklyGoalSplit } from "../../types";
import { canManageGoals } from "../../lib/permissions";
import { applyXPGain } from "../../lib/gamification";
import { GoalPredictabilityPanel } from "@/components/goals/GoalPredictabilityPanel";
import {
  Loader2,
  Plus,
  Target,
  TrendingUp,
  Edit2,
  Users,
  Award,
  DollarSign,
  TrendingDown,
  User,
  Calendar,
  Clock,
  AlertCircle,
  Trophy,
  Medal,
  Crown,
  Sparkles,
  CheckCircle2,
  Flame,
  Zap,
  Check,
  ChevronRight,
  ArrowUpRight,
} from "lucide-react";
import { formatBRL, cn, getLocalDateString, parseLocalDate } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";

export default function GoalsPage() {
  const { salonData, userData, currentUser } = useAuth();
  const areaRole = useAreaRole('area_goals');

  // Tabs state
  const [activeTab, setActiveTab] = useState<"salon" | "professionals">("salon");
  const [subTab, setSubTab] = useState<"overview" | "ranking" | "monthly" | "weekly" | "daily" | "by_professional">("overview");
  const [rankingFilter, setRankingFilter] = useState<"all" | "hit" | "in_progress" | "behind" | "no_goal">("all");
  const [useBusinessDays, setUseBusinessDays] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(
    () => getLocalDateString().substring(0, 7)
  );

  const availableMonths = React.useMemo(() => {
    const months = [];
    const today = new Date();
    for (let i = -5; i <= 2; i++) {
      const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const label = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
      months.push({ value: `${y}-${m}`, label: label.charAt(0).toUpperCase() + label.slice(1) });
    }
    return months;
  }, []);

  // States for manual progress updates
  const [selectedProfForProgress, setSelectedProfForProgress] = useState<Professional | null>(null);
  const [selectedGoalForProgress, setSelectedGoalForProgress] = useState<any | null>(null);
  const [isProgressDialogOpen, setIsProgressDialogOpen] = useState(false);
  const [progressUpdateMode, setProgressUpdateMode] = useState<"set" | "add">("set");
  const [manualProgressValue, setManualProgressValue] = useState("");

  // States for general goals
  const [goals, setGoals] = useState<Goal[]>([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [formData, setFormData] = useState({
    title: "",
    month: getLocalDateString().substring(0, 7),
    targetAmount: "",
    currentAmount: "0",
    periodType: "mensal",
  });

  // States for professional goals
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [professionalGoals, setProfessionalGoals] = useState<ProfessionalGoal[]>([]);
  const [selectedProf, setSelectedProf] = useState<Professional | null>(null);
  const [profGoalTargetAmount, setProfGoalTargetAmount] = useState("");
  const [isProfGoalDialogOpen, setIsProfGoalDialogOpen] = useState(false);
  const [pendingProfGoalConfirm, setPendingProfGoalConfirm] = useState<{
    docId: string;
    profId: string;
    profName: string;
    target: number;
    previousTarget: number;
    weeklyGoals: WeeklyGoalSplit[];
    createdAt: number;
  } | null>(null);

  // States for weekly goals modal
  const [isWeeklyConfigOpen, setIsWeeklyConfigOpen] = useState(false);
  const [weeklyConfigType, setWeeklyConfigType] = useState<'salon' | 'professional'>('salon');
  const [weeklyConfigMonth, setWeeklyConfigMonth] = useState('');
  const [weeklyConfigTargetTotal, setWeeklyConfigTargetTotal] = useState(0);
  const [weeklyConfigEntityName, setWeeklyConfigEntityName] = useState('');
  const [weeklyConfigTargetId, setWeeklyConfigTargetId] = useState('');
  const [editingWeeklySplits, setEditingWeeklySplits] = useState<WeeklyGoalSplit[]>([]);

  const [loading, setLoading] = useState(true);

  // Load all required collections in a single hook
  useEffect(() => {
    if (!salonData) return;

    const unsubs: (() => void)[] = [];

    // 1. General Salon Goals
    const qg = query(collection(db, `salons/${salonData.id}/goals`));
    unsubs.push(
      onSnapshot(qg, (snapshot) => {
        const arr: Goal[] = [];
        snapshot.forEach((doc) => arr.push({ id: doc.id, ...doc.data() } as Goal));
        setGoals(arr.sort((a, b) => b.month.localeCompare(a.month)));
      }, (error) => {
        console.error("Erro ao carregar metas gerais:", error);
        setLoading(false);
      })
    );

    // 2. Active Professionals
    const qp = query(collection(db, `salons/${salonData.id}/professionals`));
    unsubs.push(
      onSnapshot(qp, (snapshot) => {
        const arr: Professional[] = [];
        snapshot.forEach((doc) => arr.push({ id: doc.id, ...doc.data() } as Professional));
        const filteredPros = arr.filter((p) => {
          const isActive =
            (p.isActive === true ||
             p.active === true ||
             p.status === "active" ||
             p.status === "ativo" ||
             (p.status === undefined && p.isActive !== false)) &&
            p.status !== "inactive" &&
            p.status !== "deleted" &&
            !p.deletedAt;
          if (!isActive) return false;
          const role = p.role || "professional";
          return ["professional", "manager", "receptionist", "attendant"].includes(role);
        });
        setProfessionals(filteredPros);
      }, (error) => {
        console.error("Erro ao carregar profissionais:", error);
        setLoading(false);
      })
    );

    // 3. Services
    const qs = query(collection(db, `salons/${salonData.id}/services`));
    unsubs.push(
      onSnapshot(qs, (snapshot) => {
        const arr: Service[] = [];
        snapshot.forEach((doc) => arr.push({ id: doc.id, ...doc.data() } as Service));
        setServices(arr);
      }, (error) => {
        console.error("Erro ao carregar serviço:", error);
        setLoading(false);
      })
    );

    // 4. Appointments
    const qa = query(collection(db, `salons/${salonData.id}/appointments`));
    unsubs.push(
      onSnapshot(qa, (snapshot) => {
        const arr: Appointment[] = [];
        snapshot.forEach((doc) => arr.push({ id: doc.id, ...doc.data() } as Appointment));
        setAppointments(arr);
      }, (error) => {
        console.error("Erro ao carregar agendamentos:", error);
        setLoading(false);
      })
    );

    // 5. Professional Goals
    const qpg = query(collection(db, `salons/${salonData.id}/professionalGoals`));
    unsubs.push(
      onSnapshot(qpg, (snapshot) => {
        const arr: ProfessionalGoal[] = [];
        snapshot.forEach((doc) => arr.push({ id: doc.id, ...doc.data() } as ProfessionalGoal));
        setProfessionalGoals(arr);
        setLoading(false);
      }, (err) => {
        console.error("Error fetching professional goals:", err);
        setLoading(false);
      })
    );

    return () => unsubs.forEach((unsub) => unsub());
  }, [salonData]);

  // Salon-level Goals Handlers
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData) return;

    try {
      const target = parseFloat(formData.targetAmount.replace(",", "."));
      const current = parseFloat(formData.currentAmount.replace(",", "."));

      const payload = {
        title: formData.title,
        month: formData.month,
        targetAmount: target,
        currentAmount: current,
        periodType: formData.periodType,
        weeklyGoals: editingGoal?.weeklyGoals || generateDefaultWeeklySplits(formData.month, target),
        updatedAt: Date.now(),
      };

      if (editingGoal) {
        const ref = doc(db, `salons/${salonData.id}/goals`, editingGoal.id);
        await updateDoc(ref, payload);

        // Audit log
        logAuditEvent(
          salonData.id,
          currentUser?.uid || '',
          userData?.fullName || '',
          currentUser?.email || userData?.email || '',
          userData?.role || 'professional',
          {
            action: 'update',
            targetEntity: 'goals',
            targetId: editingGoal.id,
            description: `${userData?.fullName || 'Usuário'} atualizou a meta do salão "${payload.title}" para R$ ${payload.targetAmount}`,
            details: payload
          }
        ).catch(err => console.error('[Audit] Error logging goal update:', err));

        toast.success("Meta do salão atualizada com sucesso!");
      } else {
        const ref = doc(collection(db, `salons/${salonData.id}/goals`));
        const finalData = {
          id: ref.id,
          ...payload,
          createdAt: Date.now(),
        };
        await setDoc(ref, finalData);

        // Audit log
        logAuditEvent(
          salonData.id,
          currentUser?.uid || '',
          userData?.fullName || '',
          currentUser?.email || userData?.email || '',
          userData?.role || 'professional',
          {
            action: 'create',
            targetEntity: 'goals',
            targetId: ref.id,
            description: `${userData?.fullName || 'Usuário'} criou a nova meta do salão "${payload.title}" com alvo de R$ ${payload.targetAmount}`,
            details: finalData
          }
        ).catch(err => console.error('[Audit] Error logging goal create:', err));

        toast.success("Meta do salão criada com sucesso!");
      }
      setIsDialogOpen(false);
      resetForm();
    } catch (error) {
      console.error(error);
      toast.error("Erro ao salvar meta do salão.");
    }
  };

  const resetForm = () => {
    setEditingGoal(null);
    setFormData({
      title: "",
      month: new Date().toISOString().substring(0, 7),
      targetAmount: "",
      currentAmount: "0",
      periodType: "mensal",
    });
  };

  const openEdit = (g: Goal) => {
    setEditingGoal(g);
    setFormData({
      title: g.title || "",
      month: g.month,
      targetAmount: g.targetAmount.toString(),
      currentAmount: g.currentAmount.toString(),
      periodType: g.periodType || "mensal",
    });
    setIsDialogOpen(true);
  };

  // Professional-level Goals Handlers
  const openProfGoalEdit = (prof: Professional, currentTarget: number) => {
    setSelectedProf(prof);
    setProfGoalTargetAmount(currentTarget > 0 ? currentTarget.toString() : "");
    setIsProfGoalDialogOpen(true);
  };

  const persistProfGoalPayload = async (params: {
    docId: string;
    profId: string;
    profName: string;
    target: number;
    weeklyGoals: WeeklyGoalSplit[];
    createdAt: number;
  }) => {
    if (!salonData) return;
    const payload = {
      id: params.docId,
      professionalId: params.profId,
      professionalName: params.profName,
      month: selectedMonth,
      targetAmount: params.target,
      weeklyGoals: params.weeklyGoals,
      updatedAt: Date.now(),
      createdAt: params.createdAt,
    };

    const ref = doc(db, `salons/${salonData.id}/professionalGoals`, params.docId);
    await setDoc(ref, payload, { merge: true });

    toast.success(`Meta para ${params.profName} definida com sucesso!`);
    setPendingProfGoalConfirm(null);
    setIsProfGoalDialogOpen(false);
    setSelectedProf(null);
    setProfGoalTargetAmount("");
  };

  const handleSaveProfGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData || !selectedProf) return;

    try {
      const target = parseFloat(profGoalTargetAmount.replace(",", "."));
      if (isNaN(target) || target < 0) {
        toast.error("Por favor, digite um valor de faturamento válido.");
        return;
      }

      const docId = `${selectedProf.id}_${selectedMonth}`;
      const existingGoal = professionalGoals.find(
        (g) => g.professionalId === selectedProf.id && g.month === selectedMonth
      );

      const nextWeeklyGoals =
        existingGoal?.weeklyGoals || generateDefaultWeeklySplits(selectedMonth, target);
      const createdAt = existingGoal?.createdAt || Date.now();

      if (existingGoal && existingGoal.targetAmount !== target) {
        setPendingProfGoalConfirm({
          docId,
          profId: selectedProf.id,
          profName: selectedProf.name,
          target,
          previousTarget: existingGoal.targetAmount,
          weeklyGoals: nextWeeklyGoals,
          createdAt,
        });
        return;
      }

      await persistProfGoalPayload({
        docId,
        profId: selectedProf.id,
        profName: selectedProf.name,
        target,
        weeklyGoals: nextWeeklyGoals,
        createdAt,
      });
    } catch (err) {
      console.error("Error setting professional goal:", err);
      toast.error("Erro ao salvar meta para o profissional.");
    }
  };

  // Weekly Goals Configuration Handlers
  const openSalonWeeklyConfig = (goal: Goal) => {
    setWeeklyConfigType('salon');
    setWeeklyConfigMonth(goal.month);
    setWeeklyConfigTargetTotal(goal.targetAmount);
    setWeeklyConfigEntityName(goal.title || 'Metas Gerais do Salão');
    setWeeklyConfigTargetId(goal.id);
    const splits = goal.weeklyGoals && goal.weeklyGoals.length > 0
      ? goal.weeklyGoals
      : generateDefaultWeeklySplits(goal.month, goal.targetAmount);
    setEditingWeeklySplits(splits.map(s => ({ ...s })));
    setIsWeeklyConfigOpen(true);
  };

  const openProfWeeklyConfig = (prof: Professional, targetOverride?: number) => {
    const existingGoal = professionalGoals.find(
      (g) => g.professionalId === prof.id && g.month === selectedMonth
    );
    const target = targetOverride !== undefined && targetOverride > 0
      ? targetOverride
      : (existingGoal?.targetAmount || 0);

    setWeeklyConfigType('professional');
    setWeeklyConfigMonth(selectedMonth);
    setWeeklyConfigTargetTotal(target);
    setWeeklyConfigEntityName(prof.name);
    setWeeklyConfigTargetId(`${prof.id}_${selectedMonth}`);
    const splits = existingGoal?.weeklyGoals && existingGoal.weeklyGoals.length > 0
      ? existingGoal.weeklyGoals
      : generateDefaultWeeklySplits(selectedMonth, target);
    setEditingWeeklySplits(splits.map(s => ({ ...s })));
    setIsWeeklyConfigOpen(true);
  };

  const handleDistributeEqually = () => {
    const splits = generateDefaultWeeklySplits(weeklyConfigMonth, weeklyConfigTargetTotal);
    setEditingWeeklySplits(splits);
    toast.success("Meta distribuída igualmente em 4 semanas!");
  };

  const handleUpdateWeeklySplitValue = (idx: number, valStr: string) => {
    const num = parseFloat(valStr.replace(',', '.')) || 0;
    setEditingWeeklySplits(prev => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], targetAmount: Math.max(0, num) };
      return copy;
    });
  };

  const handleSaveWeeklyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData) return;

    try {
      if (weeklyConfigType === 'salon') {
        const ref = doc(db, `salons/${salonData.id}/goals`, weeklyConfigTargetId);
        await updateDoc(ref, {
          weeklyGoals: editingWeeklySplits,
          weeklyDistributionMode: 'custom',
          updatedAt: Date.now(),
        });
        toast.success("Metas semanais do salão atualizadas com sucesso!");
      } else {
        const ref = doc(db, `salons/${salonData.id}/professionalGoals`, weeklyConfigTargetId);
        const existingGoal = professionalGoals.find(g => g.id === weeklyConfigTargetId);

        await setDoc(ref, {
          id: weeklyConfigTargetId,
          professionalId: weeklyConfigTargetId.split('_')[0],
          professionalName: weeklyConfigEntityName,
          month: weeklyConfigMonth,
          targetAmount: weeklyConfigTargetTotal,
          weeklyGoals: editingWeeklySplits,
          weeklyDistributionMode: 'custom',
          updatedAt: Date.now(),
          createdAt: existingGoal?.createdAt || Date.now(),
        }, { merge: true });

        toast.success(`Metas semanais para ${weeklyConfigEntityName} salvas com sucesso!`);
      }
      setIsWeeklyConfigOpen(false);
    } catch (err) {
      console.error("Erro ao salvar metas semanais:", err);
      toast.error("Erro ao salvar metas semanais.");
    }
  };

  const openUpdateProgress = (prof: Professional, goalObj?: any) => {
    setSelectedProfForProgress(prof);
    setSelectedGoalForProgress(goalObj || null);
    setProgressUpdateMode("set");
    setManualProgressValue("");
    setIsProgressDialogOpen(true);
  };

  const handleSaveProgress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonData || !selectedProfForProgress) return;

    try {
      const value = parseFloat(manualProgressValue.replace(",", "."));
      if (isNaN(value) || value < 0) {
        toast.error("Por favor, insira um valor numérico válido.");
        return;
      }

      const docId = `${selectedProfForProgress.id}_${selectedMonth}`;
      const autoRevenue = calculateRevenue(selectedProfForProgress.id);
      
      const currentManualVal = selectedGoalForProgress ? (
        selectedGoalForProgress.currentValue ?? 
        selectedGoalForProgress.realizedValue ?? 
        selectedGoalForProgress.achievedValue ?? 
        0
      ) : 0;

      let newValue = value;
      if (progressUpdateMode === "add") {
        newValue = currentManualVal + value;
      }

      const matchingGoalInList = professionalGoals.find(g => g.professionalId === selectedProfForProgress.id && g.month === selectedMonth);
      const targetAmount = selectedGoalForProgress?.targetAmount ?? matchingGoalInList?.targetAmount ?? 0;
      const alreadyAwarded = !!(selectedGoalForProgress?.goalXPAwardedAt || matchingGoalInList?.goalXPAwardedAt);

      const payload: any = {
        id: docId,
        professionalId: selectedProfForProgress.id,
        professionalName: selectedProfForProgress.name,
        month: selectedMonth,
        currentValue: newValue,
        lastProgressUpdateAt: Date.now(),
        lastProgressUpdatedBy: userData?.fullName || userData?.email || "Manager",
        updatedAt: Date.now(),
      };

      if (targetAmount > 0 && newValue >= targetAmount && !alreadyAwarded) {
        payload.goalXPAwardedAt = Date.now();
        try {
          await applyXPGain(salonData.id, selectedProfForProgress.id, 'MONTHLY_GOAL_HIT', undefined, {
            fullName: selectedProfForProgress.name || 'Colaborador',
            role: selectedProfForProgress.role || 'professional',
            reason: 'Meta faturamento mensal batida'
          });
          toast.success(`🎯 ${selectedProfForProgress.name} bateu a meta! +500 XP`);
        } catch (xpErr) {
          console.error("Erro ao aplicar XP ao bater meta:", xpErr);
        }
      }

      const ref = doc(db, `salons/${salonData.id}/professionalGoals`, docId);
      await setDoc(ref, payload, { merge: true });

      toast.success(`Faturamento de ${selectedProfForProgress.name} atualizado para ${formatBRL(newValue)}!`);
      setIsProgressDialogOpen(false);
      setManualProgressValue("");
      setSelectedProfForProgress(null);
      setSelectedGoalForProgress(null);
    } catch (err) {
      console.error("Error saving manual progress:", err);
      toast.error("Erro ao salvar realizado.");
    }
  };

  // Calculate dynamic stats for currently completed appointments for professionals
  const calculateRevenue = (profId: string) => {
    return appointments
      .filter(
        (app) =>
          app.professionalId === profId &&
          app.status === "completed" &&
          app.date.substring(0, 7) === selectedMonth
      )
      .reduce((total, app) => {
        const srv = services.find((s) => s.id === app.serviceId);
        return total + (srv ? srv.price : 0);
      }, 0);
  };

  // Cumulative sums for Summary Header in professional section
  const totalCompletedProfRevenue = professionals.reduce(
    (sum, p) => sum + calculateRevenue(p.id),
    0
  );

  const totalDefinedProfGoals = professionals.reduce((sum, p) => {
    const goalObj = professionalGoals.find(
      (g) => g.professionalId === p.id && g.month === selectedMonth
    );
    return sum + (goalObj ? goalObj.targetAmount : 0);
  }, 0);

  const totalGoalsCount = professionals.filter((p) => {
    const goalObj = professionalGoals.find(
      (g) => g.professionalId === p.id && g.month === selectedMonth
    );
    return goalObj && goalObj.targetAmount > 0;
  }).length;

  const totalCompletedPct =
    totalDefinedProfGoals > 0
      ? Math.min(
          Math.round((totalCompletedProfRevenue / totalDefinedProfGoals) * 100),
          105
        )
      : 0;

  // HIGH-FIDELITY CALCULATIONS FOR THE UPGRADED PROGRESSION DASHBOARD
  const normalizedProfGoals = professionals.map((p) => {
    const rawGoal = professionalGoals.find(
      (g) => g.professionalId === p.id && g.month === selectedMonth
    );
    const autoRevenue = calculateRevenue(p.id);
    const [ymYearStr, ymMonthStr] = selectedMonth.split("-");
    const ymYear = parseInt(ymYearStr, 10) || new Date().getFullYear();
    const ymMonth = parseInt(ymMonthStr, 10) || new Date().getMonth() + 1;
    const defaultStartDate = parseLocalDate(`${selectedMonth}-01`) || new Date(ymYear, ymMonth - 1, 1, 12, 0, 0);
    const defaultEndDate = new Date(ymYear, ymMonth, 0, 12, 0, 0);

    const goalObj: NormalizedGoal = rawGoal ? normalizeGoal(rawGoal, autoRevenue) : {
      id: `${p.id}_${selectedMonth}`,
      professionalId: p.id,
      professionalName: p.name,
      month: selectedMonth,
      period: "mensal",
      targetValue: 0,
      currentValue: autoRevenue,
      startDate: defaultStartDate,
      endDate: defaultEndDate,
      weeklyGoals: generateDefaultWeeklySplits(selectedMonth, 0),
      weeklyDistributionMode: 'equal',
      lastProgressUpdateAt: 0,
      lastProgressUpdatedBy: "",
    };
    
    // Check if progress contains manually added fields
    const hasManualProgress = rawGoal && (
      rawGoal.currentValue !== undefined || 
      rawGoal.realizedValue !== undefined || 
      rawGoal.achievedValue !== undefined
    );

    const progress = calculateGoalProgress(goalObj, { useBusinessDays });
    return {
      professional: p,
      goalObj,
      progress,
      autoRevenue,
      hasManualProgress: !!hasManualProgress,
    };
  });

  const activeGoalsCount = normalizedProfGoals.filter(i => i.progress.targetValue > 0).length;
  const totalDefinedGoalsSum = normalizedProfGoals.reduce((sum, i) => sum + i.progress.targetValue, 0);
  const totalRealizedSum = normalizedProfGoals.reduce((sum, i) => sum + i.progress.currentValue, 0);
  const totalRemainingSum = normalizedProfGoals.reduce((sum, i) => sum + i.progress.remainingValue, 0);
  const teamProgressPct = totalDefinedGoalsSum > 0 
    ? Math.min(Math.round((totalRealizedSum / totalDefinedGoalsSum) * 100), 100)
    : 0;

  const professionalsBehind = normalizedProfGoals.filter(
    i => i.progress.targetValue > 0 && (i.progress.status === "behind" || i.progress.status === "attention")
  );
  
  const professionalsOnTrack = normalizedProfGoals.filter(
    i => i.progress.targetValue > 0 && (i.progress.status === "on_track" || i.progress.status === "completed")
  );

  // RANKING DE PROFISSIONAIS POR ATINGIMENTO DE METAS DO MÊS
  const rankedProfGoals = React.useMemo(() => {
    return [...normalizedProfGoals].sort((a, b) => {
      const aHasGoal = a.progress.targetValue > 0;
      const bHasGoal = b.progress.targetValue > 0;
      if (aHasGoal && !bHasGoal) return -1;
      if (!aHasGoal && bHasGoal) return 1;
      
      // Ordenação primária: % da meta atingida (descendente)
      if (b.progress.progressPercent !== a.progress.progressPercent) {
        return b.progress.progressPercent - a.progress.progressPercent;
      }
      // Desempate: faturamento realizado total
      return b.progress.currentValue - a.progress.currentValue;
    });
  }, [normalizedProfGoals]);

  const prosWithGoals = normalizedProfGoals.filter(p => p.progress.targetValue > 0);
  const prosHitGoals = normalizedProfGoals.filter(p => p.progress.targetValue > 0 && p.progress.progressPercent >= 100);
  const prosInProgress = normalizedProfGoals.filter(p => p.progress.targetValue > 0 && p.progress.progressPercent >= 50 && p.progress.progressPercent < 100);
  const prosBehindGoals = normalizedProfGoals.filter(p => p.progress.targetValue > 0 && p.progress.progressPercent < 50);
  const prosNoGoal = normalizedProfGoals.filter(p => p.progress.targetValue === 0);

  const totalSurplus = prosHitGoals.reduce((sum, p) => sum + Math.max(0, p.progress.currentValue - p.progress.targetValue), 0);
  const hitRate = prosWithGoals.length > 0 ? Math.round((prosHitGoals.length / prosWithGoals.length) * 100) : 0;
  const topPerformer = rankedProfGoals[0]?.progress.targetValue > 0 ? rankedProfGoals[0] : null;

  const filteredRankedGoals = React.useMemo(() => {
    if (rankingFilter === "hit") return rankedProfGoals.filter(p => p.progress.targetValue > 0 && p.progress.progressPercent >= 100);
    if (rankingFilter === "in_progress") return rankedProfGoals.filter(p => p.progress.targetValue > 0 && p.progress.progressPercent >= 50 && p.progress.progressPercent < 100);
    if (rankingFilter === "behind") return rankedProfGoals.filter(p => p.progress.targetValue > 0 && p.progress.progressPercent < 50);
    if (rankingFilter === "no_goal") return rankedProfGoals.filter(p => p.progress.targetValue === 0);
    return rankedProfGoals;
  }, [rankedProfGoals, rankingFilter]);

  // Check authorization after all hooks
  if (userData && !canManageGoals(areaRole as any)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4 font-sans">
        <div className="max-w-md w-full bg-card border border-border p-8 rounded-2xl shadow-2xl backdrop-blur-xl text-center">
          <div className="w-16 h-16 bg-red-600/10 border border-red-500/20 rounded-full flex items-center justify-center mx-auto mb-6">
            <AlertCircle className="w-8 h-8 text-red-500 animate-pulse" />
          </div>
          <h2 className="text-2xl font-heading font-light text-white mb-2 tracking-tight">Acesso Restrito</h2>
          <p className="text-[#a1a1aa] text-sm font-light mb-6 leading-relaxed">
            Seu perfil como <span className="text-primary font-medium">{userData.role === 'receptionist' ? 'Recepcionista' : (userData.role || 'Usuário')}</span> não possui autorização para acessar Metas.
          </p>
          <div className="flex justify-center flex-col sm:flex-row gap-3">
            <Button 
              onClick={() => window.location.href = '/dashboard'}
              className="bg-primary hover:bg-gold-500 text-black font-semibold rounded-xl text-xs px-5 h-10"
            >
              Voltar ao Meu Painel
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Check loading state after all hooks
  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Banner & Tab Switcher */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 flex-wrap pb-4 border-b border-border">
        <div>
          <h2 className="text-2xl font-heading font-light tracking-tight text-foreground">
            Painel de Metas
          </h2>
          <p className="text-muted-foreground text-xs mt-0.5">
            Defina e monitore objetivos financeiros para o salão e para sua equipe de especialistas.
          </p>
        </div>

        {/* Tab selector switcher */}
        <div className="flex p-1 bg-secondary rounded-2xl border border-border w-full sm:w-auto">
          <button
            onClick={() => setActiveTab("salon")}
            className={`flex-1 sm:flex-initial px-5 py-2.5 rounded-xl text-xs font-semibold tracking-wide transition-all ${
              activeTab === "salon"
                ? "bg-[#171717] text-white font-bold shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/80"
            }`}
          >
            Metas Gerais do Salão
          </button>
          <button
            onClick={() => setActiveTab("professionals")}
            className={`flex-1 sm:flex-initial px-5 py-2.5 rounded-xl text-xs font-semibold tracking-wide transition-all ${
              activeTab === "professionals"
                ? "bg-[#171717] text-white font-bold shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/80"
            }`}
          >
            Metas de Profissionais
          </button>
        </div>
      </div>

      {activeTab === "salon" ? (
        // SALON TAB
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 bg-white border border-[#E5E2DC] px-3 py-2 rounded-xl">
              <Calendar className="w-4 h-4 text-[#8A6D36] shrink-0" />
              <span className="text-xs text-[#6B6B6B] font-medium">Competência:</span>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent border-none text-xs font-semibold text-[#171717] focus:outline-none cursor-pointer"
              />
            </div>

            <Dialog
              open={isDialogOpen}
              onOpenChange={(open) => {
                setIsDialogOpen(open);
                if (!open) resetForm();
              }}
            >
              <DialogTrigger asChild>
                <Button className="bg-[#171717] hover:bg-[#2B2B2B] text-white font-semibold rounded-xl text-xs h-9 px-4 cursor-pointer">
                  <Plus className="w-4 h-4 mr-1.5" /> Nova Meta do Salão
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-[425px] bg-card border border-border rounded-3xl p-6 shadow-2xl">
                <DialogHeader>
                  <DialogTitle className="font-heading text-lg font-semibold text-foreground">
                    {editingGoal ? "Editar Meta do Salão" : "Nova Meta do Salão"}
                  </DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4 pt-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Título (Opcional)</Label>
                    <Input
                      value={formData.title}
                      onChange={(e) =>
                        setFormData((p) => ({ ...p, title: e.target.value }))
                      }
                      className="bg-card border-border"
                      placeholder="Ex: Faturamento do Mês"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Tipo de Meta</Label>
                    <Select
                      value={formData.periodType}
                      onValueChange={(val) => setFormData((p) => ({ ...p, periodType: val as 'mensal' | 'semanal' }))}
                    >
                      <SelectTrigger className="bg-card border-border">
                        <SelectValue placeholder="Selecione o período" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mensal">Mensal</SelectItem>
                        <SelectItem value="semanal">Semanal</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Mês Referência</Label>
                    <Input
                      required
                      type="month"
                      value={formData.month}
                      onChange={(e) =>
                        setFormData((p) => ({ ...p, month: e.target.value }))
                      }
                      className="bg-card border-border"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Valor da Meta (R$)</Label>
                    <Input
                      required
                      type="number"
                      step="0.01"
                      value={formData.targetAmount}
                      onChange={(e) =>
                        setFormData((p) => ({ ...p, targetAmount: e.target.value }))
                      }
                      className="bg-card border-border"
                    />
                  </div>
                  {editingGoal && (
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">
                        Valor Realizado Até Agora (R$)
                      </Label>
                      <Input
                        required
                        type="number"
                        step="0.01"
                        value={formData.currentAmount}
                        onChange={(e) =>
                          setFormData((p) => ({ ...p, currentAmount: e.target.value }))
                        }
                        className="bg-card border-border"
                      />
                    </div>
                  )}
                  <Button
                    type="submit"
                    className="w-full bg-[#171717] hover:bg-[#2B2B2B] text-white font-semibold h-11 rounded-xl transition-all cursor-pointer"
                  >
                    {editingGoal ? "Salvar Alterações" : "Criar Meta"}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          <GoalPredictabilityPanel
            mode="team"
            professionals={professionals}
            appointments={appointments}
            services={services}
            goals={professionalGoals}
            salonGoals={goals}
            selectedMonth={selectedMonth}
            title="Previsibilidade Semanal do Salão (Base Agendamentos Confirmados)"
          />

          {goals.length === 0 ? (
            <Card className="border border-border bg-card rounded-2xl shadow-xs">
              <CardContent className="flex flex-col items-center justify-center py-16 text-center">
                <div className="w-14 h-14 rounded-2xl bg-accent border border-primary/20 flex items-center justify-center mb-4">
                  <Target className="w-6 h-6 text-primary" />
                </div>
                <h3 className="text-base font-semibold text-foreground">
                  Sem metas gerais hoje
                </h3>
                <p className="text-muted-foreground text-xs mt-1 max-w-sm">
                  Defina os objetivos globais de faturamento do salão para acompanhar o progresso total.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {goals.map((g) => {
                const pct = Math.min(
                  Math.round((g.currentAmount / g.targetAmount) * 100),
                  100
                );
                const remaining = Math.max(g.targetAmount - g.currentAmount, 0);

                return (
                  <Card key={g.id} className="border border-border bg-card rounded-2xl shadow-xs relative overflow-hidden">
                    <CardHeader className="pb-2">
                      <div className="flex justify-between items-start">
                        <div>
                          <p className="text-xs font-semibold text-primary uppercase tracking-wider">
                            {g.month}
                          </p>
                          <CardTitle className="text-base font-semibold mt-1">
                            {g.title || "Faturamento Mensal"}
                          </CardTitle>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => openEdit(g)}
                          className="-mt-2 -mr-2 h-8 w-8 text-muted-foreground hover:text-primary"
                        >
                          <Edit2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="flex justify-between items-end">
                        <div>
                          <p className="text-xs text-muted-foreground mb-0.5">Realizado</p>
                          <p className="text-2xl font-light text-foreground select-all">
                            {formatBRL(g.currentAmount)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs text-muted-foreground mb-0.5">Meta</p>
                          <p className="text-sm text-muted-foreground font-medium select-all">
                            {formatBRL(g.targetAmount)}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs font-medium">
                          <span className="text-primary">{pct}%</span>
                          {remaining > 0 ? (
                            <span className="text-muted-foreground font-light">
                              Falta {formatBRL(remaining)}
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-semibold flex items-center">
                              <TrendingUp className="w-3.5 h-3.5 mr-1 text-emerald-600" /> Meta Batida!
                            </span>
                          )}
                        </div>
                        <Progress value={pct} className="h-2 bg-secondary" />
                      </div>

                      {/* Weekly Breakdown Panel & Action */}
                      <div className="pt-3 border-t border-border/70 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider font-mono flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-primary" />
                            Metas por Semana (4 Semanas)
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openSalonWeeklyConfig(g)}
                            className="text-[10px] h-7 px-2.5 rounded-lg border-primary/30 text-primary hover:bg-primary/10 font-semibold"
                          >
                            📅 Definir por Semana
                          </Button>
                        </div>

                        {/* 4 Weeks pills */}
                        <div className="grid grid-cols-4 gap-1.5 text-center">
                          {(g.weeklyGoals && g.weeklyGoals.length > 0 ? g.weeklyGoals : generateDefaultWeeklySplits(g.month, g.targetAmount)).map((w) => (
                            <div key={w.weekNumber} className="bg-secondary/70 p-1.5 rounded-lg border border-border/80">
                              <span className="text-[9px] text-muted-foreground font-semibold block">Sem {w.weekNumber}</span>
                              <span className="text-[10px] font-bold font-mono text-foreground">{formatBRL(w.targetAmount)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        // INDIVIDUAL REPRESENTATIVES GOALS TAB (PROFESSIONALS)
        <div className="space-y-6">
          {/* Header Filtering, Calulator Mode & Global Target Cumulative Panel */}
          <Card className="border border-border bg-card rounded-2xl shadow-xs p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">Indicador Mensal & Configurações de Progressão</p>
                <p className="text-xs text-muted-foreground">
                  Selecione o mês e o método de cálculo de dias úteis para faturamento da equipe.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {/* Mode toggle */}
                <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/10">
                  <button
                    type="button"
                    onClick={() => setUseBusinessDays(false)}
                    className={`px-3 py-1.5 rounded-lg text-[10px] uppercase font-bold tracking-wider transition-all/all ${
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
                    className={`px-3 py-1.5 rounded-lg text-[10px] uppercase font-bold tracking-wider transition-all/all ${
                      useBusinessDays
                        ? "bg-primary text-black font-extrabold"
                        : "text-muted-foreground hover:text-white"
                    }`}
                  >
                    Dias Úteis
                  </button>
                </div>

                {/* Month filter trigger */}
                <div className="flex items-center gap-2 bg-white/5 p-2 rounded-xl border border-white/10 min-w-[150px]">
                  <Calendar className="w-4 h-4 text-primary shrink-0" />
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="bg-transparent border-none text-xs text-foreground focus:outline-none font-medium text-white cursor-pointer w-full"
                  />
                </div>
              </div>
            </div>

            {/* Consolidate Analytics Row */}
            {totalDefinedGoalsSum > 0 && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6 pt-5 border-t border-white/5">
                <div className="space-y-1">
                  <p className="text-[10px] uppercase font-bold text-muted-foreground">
                    Metas Definidas
                  </p>
                  <p className="text-base font-semibold text-primary">
                    {activeGoalsCount} de {professionals.length} pros
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] uppercase font-bold text-muted-foreground">
                    Total das Metas
                  </p>
                  <p className="text-base font-semibold text-foreground select-all">
                    {formatBRL(totalDefinedGoalsSum)}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] uppercase font-bold text-muted-foreground">
                    Realizado Equipe
                  </p>
                  <p className="text-base font-semibold text-green-400 select-all font-mono">
                    {formatBRL(totalRealizedSum)}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] uppercase font-bold text-muted-foreground">
                    Progresso Geral
                  </p>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <span className="text-sm font-bold text-white">
                      {teamProgressPct}%
                    </span>
                    <Progress value={teamProgressPct} className="h-1.5 w-16 bg-white/10" />
                  </div>
                </div>
              </div>
            )}
          </Card>

          {/* Sub-tabs indicators */}
          <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
            <button
              onClick={() => setSubTab("overview")}
              className={`px-4 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all flex items-center gap-1.5 ${
                subTab === "overview"
                  ? "bg-[#171717] text-white font-bold shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <Target className="w-3.5 h-3.5" /> Visão Geral
            </button>
            <button
              onClick={() => setSubTab("ranking")}
              className={`px-4 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all flex items-center gap-1.5 ${
                subTab === "ranking"
                  ? "bg-[#171717] text-white font-bold shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <Trophy className="w-3.5 h-3.5 text-primary" /> Ranking de Metas ({prosHitGoals.length} bateram)
            </button>
            <button
              onClick={() => setSubTab("monthly")}
              className={`px-4 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all flex items-center gap-1.5 ${
                subTab === "monthly"
                  ? "bg-[#171717] text-white font-bold shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <Calendar className="w-3.5 h-3.5" /> Metas Mensais
            </button>
            <button
              onClick={() => setSubTab("weekly")}
              className={`px-4 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all flex items-center gap-1.5 ${
                subTab === "weekly"
                  ? "bg-[#171717] text-white font-bold shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <Calendar className="w-3.5 h-3.5 text-primary" /> Metas Semanais (4 Semanas)
            </button>
            <button
              onClick={() => setSubTab("daily")}
              className={`px-4 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all flex items-center gap-1.5 ${
                subTab === "daily"
                  ? "bg-[#171717] text-white font-bold shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <Clock className="w-3.5 h-3.5" /> Ref. Diárias Derivadas
            </button>
            <button
              onClick={() => setSubTab("by_professional")}
              className={`px-4 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all flex items-center gap-1.5 ${
                subTab === "by_professional"
                  ? "bg-[#171717] text-white font-bold shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <User className="w-3.5 h-3.5" /> Por Profissional
            </button>
          </div>

          {professionals.length === 0 ? (
            <Card className="border-border bg-card rounded-2xl shadow-xs">
              <CardContent className="flex flex-col items-center justify-center py-16 text-center">
                <div className="w-14 h-14 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-4">
                  <Users className="w-6 h-6 text-primary" />
                </div>
                <h3 className="text-base font-semibold text-foreground">
                  Sem profissionais ativos
                </h3>
                <p className="text-muted-foreground text-xs mt-1 max-w-sm">
                  Cadastre profissionais na aba de equipe antes de poder definir metas individuais.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-6">
              {/* SUBTAB: OVERVIEW */}
              {subTab === "overview" && (
                <div className="space-y-6">
                  <GoalPredictabilityPanel
                    mode="team"
                    professionals={professionals}
                    appointments={appointments}
                    services={services}
                    goals={professionalGoals}
                    selectedMonth={selectedMonth}
                    onSelectProfessional={(pid) => {
                      if (pid) {
                        const found = professionals.find((pr) => pr.id === pid);
                        if (found) setSelectedProf(found);
                      }
                    }}
                  />

                  {/* General Summary Stats Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <Card className="border-border bg-card p-5 rounded-2xl space-y-2 shadow-xs">
                      <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider mr-1 block">Metas Coletivas</span>
                      <p className="text-2xl font-bold font-mono text-foreground select-all">{formatBRL(totalDefinedGoalsSum)}</p>
                      <p className="text-xs text-muted-foreground">Soma das metas individuais do mês</p>
                    </Card>

                    <Card className="border-border bg-card p-5 rounded-2xl space-y-2 shadow-xs">
                      <span className="text-[10px] text-emerald-700 uppercase font-bold tracking-wider mr-1 block">Produção Acumulada</span>
                      <p className="text-2xl font-bold font-mono text-emerald-700 select-all">{formatBRL(totalRealizedSum)}</p>
                      <p className="text-xs text-muted-foreground">{teamProgressPct}% da meta total atingida</p>
                    </Card>

                    <Card className="border-border bg-card p-5 rounded-2xl space-y-2 shadow-xs">
                      <span className="text-[10px] text-primary uppercase font-bold tracking-wider mr-1 block">Quem Bateu a Meta</span>
                      <div className="flex items-baseline gap-2">
                        <p className="text-2xl font-bold font-mono text-primary select-all">
                          {prosHitGoals.length} <span className="text-sm font-normal text-muted-foreground">/ {prosWithGoals.length}</span>
                        </p>
                        <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          {hitRate}% do time
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {totalSurplus > 0 ? `+${formatBRL(totalSurplus)} em superávit` : "Especialistas com 100%+"}
                      </p>
                    </Card>

                    <Card className="border-border bg-card p-5 rounded-2xl space-y-2 shadow-xs">
                      <span className="text-[10px] text-[#9F844A] uppercase font-bold tracking-wider mr-1 block">Média Diária Coletiva</span>
                      {(() => {
                        const anyProgress = normalizedProfGoals.find(i => i.progress.totalDays > 0)?.progress;
                        const totalDays = anyProgress?.totalDays || 30;
                        const elapsedDays = anyProgress?.elapsedDays || 0;
                        const remDays = Math.max(totalDays - elapsedDays, 0);
                        const dailyNeeded = remDays > 0 ? totalRemainingSum / remDays : 0;
                        return (
                          <>
                            <p className="text-2xl font-bold font-mono text-foreground select-all">{formatBRL(dailyNeeded)}</p>
                            <p className="text-xs text-muted-foreground">Para os {remDays} dias restantes</p>
                          </>
                        );
                      })()}
                    </Card>
                  </div>

                  {/* High-Impact Destaque: Ranking Rápido dos Profissionais */}
                  <Card className="border-border bg-card rounded-2xl shadow-xs overflow-hidden">
                    <CardHeader className="border-b border-border/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Trophy className="w-5 h-5 text-primary" />
                          <CardTitle className="text-base font-bold text-foreground">
                            Ranking de Metas dos Profissionais ({availableMonths.find(m => m.value === selectedMonth)?.label || selectedMonth})
                          </CardTitle>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          Classificação ordenada por atingimento de meta individual. Saiba quem já garantiu a meta do mês e quem está acelerando.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setSubTab("ranking")}
                          className="text-xs font-semibold text-foreground border-border hover:bg-secondary h-8 gap-1.5"
                        >
                          Ver Podium & Detalhes <ChevronRight className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </CardHeader>

                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs font-sans">
                          <thead className="bg-[#FAF9F7] border-b border-border text-muted-foreground font-semibold uppercase tracking-wider text-[10px]">
                            <tr>
                              <th className="p-3.5 pl-5 text-center w-14">Pos.</th>
                              <th className="p-3.5">Profissional</th>
                              <th className="p-3.5 text-right">Meta (R$)</th>
                              <th className="p-3.5 text-right">Faturamento Realizado</th>
                              <th className="p-3.5 text-center min-w-[160px]">Progresso</th>
                              <th className="p-3.5 text-center">Status da Meta</th>
                              <th className="p-3.5 pr-5 text-center">Ações</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {rankedProfGoals.map(({ professional: p, goalObj, progress, autoRevenue, hasManualProgress }, index) => {
                              const isHit = progress.targetValue > 0 && progress.progressPercent >= 100;
                              const isClose = progress.targetValue > 0 && progress.progressPercent >= 80 && progress.progressPercent < 100;
                              const isSet = progress.targetValue > 0;
                              const rankPosition = index + 1;

                              return (
                                <tr key={p.id} className={`hover:bg-accent/30 transition-colors ${isHit ? "bg-emerald-50/30" : ""}`}>
                                  {/* Position */}
                                  <td className="p-3.5 pl-5 text-center">
                                    {rankPosition === 1 && isSet ? (
                                      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-amber-100 border border-amber-300 text-amber-800 font-bold text-xs shadow-xs" title="1º Lugar">
                                        🥇
                                      </span>
                                    ) : rankPosition === 2 && isSet ? (
                                      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs" title="2º Lugar">
                                        🥈
                                      </span>
                                    ) : rankPosition === 3 && isSet ? (
                                      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-orange-100 border border-orange-300 text-orange-800 font-bold text-xs" title="3º Lugar">
                                        🥉
                                      </span>
                                    ) : (
                                      <span className="font-mono text-muted-foreground font-semibold text-xs">
                                        #{rankPosition}
                                      </span>
                                    )}
                                  </td>

                                  {/* Professional */}
                                  <td className="p-3.5">
                                    <div className="flex items-center gap-3">
                                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs uppercase border ${
                                        isHit 
                                          ? "bg-emerald-100 border-emerald-300 text-emerald-800" 
                                          : "bg-secondary border-border text-foreground"
                                      }`}>
                                        {p.name.charAt(0)}
                                      </div>
                                      <div>
                                        <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                                          {p.name}
                                          {isHit && (
                                            <span className="inline-flex items-center gap-0.5 text-[9px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold">
                                              <Sparkles className="w-2.5 h-2.5" /> Bateu!
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-mono">
                                          {p.role || "Especialista"}
                                        </span>
                                      </div>
                                    </div>
                                  </td>

                                  {/* Goal Target */}
                                  <td className="p-3.5 text-right font-mono font-medium text-foreground">
                                    {isSet ? formatBRL(progress.targetValue) : <span className="text-muted-foreground italic text-[11px]">Não definida</span>}
                                  </td>

                                  {/* Realized Revenue */}
                                  <td className="p-3.5 text-right font-mono font-bold text-foreground">
                                    <div className={isHit ? "text-emerald-700 font-extrabold" : "text-foreground"}>
                                      {formatBRL(progress.currentValue)}
                                    </div>
                                    <span className="text-[9px] text-muted-foreground font-light block">
                                      {hasManualProgress ? "Manual + Agenda" : "Dinâmico da agenda"}
                                    </span>
                                  </td>

                                  {/* Progress bar */}
                                  <td className="p-3.5">
                                    {isSet ? (
                                      <div className="space-y-1 max-w-[180px] mx-auto">
                                        <div className="flex justify-between text-[11px] font-mono">
                                          <span className={`font-bold ${isHit ? "text-emerald-700" : isClose ? "text-amber-600" : "text-foreground"}`}>
                                            {progress.progressPercent}%
                                          </span>
                                          <span className="text-[10px] text-muted-foreground">
                                            {progress.remainingValue <= 0 
                                              ? `+${formatBRL(Math.abs(progress.remainingValue))}` 
                                              : `Falta ${formatBRL(progress.remainingValue)}`}
                                          </span>
                                        </div>
                                        <div className="w-full bg-secondary border border-border/80 rounded-full h-2 overflow-hidden">
                                          <div
                                            className={`h-full transition-all duration-500 rounded-full ${
                                              isHit 
                                                ? "bg-emerald-600" 
                                                : isClose
                                                ? "bg-amber-500"
                                                : progress.progressPercent >= 50
                                                ? "bg-primary"
                                                : "bg-rose-500"
                                            }`}
                                            style={{ width: `${Math.min(progress.progressPercent, 100)}%` }}
                                          />
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="text-center text-[10px] text-muted-foreground italic">
                                        Defina uma meta para acompanhar
                                      </div>
                                    )}
                                  </td>

                                  {/* Goal Status Badge */}
                                  <td className="p-3.5 text-center">
                                    {isSet ? (
                                      isHit ? (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-xs">
                                          <CheckCircle2 className="w-3 h-3 text-emerald-700" /> META BATIDA!
                                        </span>
                                      ) : isClose ? (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                                          <Flame className="w-3 h-3 text-amber-600" /> RETA FINAL ({progress.progressPercent}%)
                                        </span>
                                      ) : progress.progressPercent >= 50 ? (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200">
                                          <TrendingUp className="w-3 h-3 text-blue-600" /> EM ANDAMENTO
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 border border-rose-200">
                                          <TrendingDown className="w-3 h-3 text-rose-600" /> ABAIXO DO RITMO
                                        </span>
                                      )
                                    ) : (
                                      <span className="text-[10px] text-muted-foreground bg-secondary px-2 py-0.5 rounded border border-border">
                                        Sem Meta
                                      </span>
                                    )}
                                  </td>

                                  {/* Actions */}
                                  <td className="p-3.5 pr-5 text-center">
                                    <div className="flex items-center justify-center gap-1.5">
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => openProfWeeklyConfig(p, progress.targetValue)}
                                        className="text-[10px] h-7 px-2 rounded-lg border-primary/30 text-primary hover:bg-primary/10 font-semibold"
                                        title="Definir metas semanais deste profissional"
                                      >
                                        <Calendar className="w-3 h-3 mr-1" /> Semanas
                                      </Button>
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => openUpdateProgress(p, goalObj)}
                                        className="text-[10px] h-7 px-2.5 rounded-lg border-border hover:bg-secondary font-medium"
                                        title="Atualizar ou lançar faturamento"
                                      >
                                        Lançar
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => openProfGoalEdit(p, progress.targetValue)}
                                        className="h-7 w-7 p-0 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary"
                                        title="Editar valor da meta"
                                      >
                                        <Edit2 className="w-3.5 h-3.5" />
                                      </Button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Pacing lists - Below and On Track */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Column 1: Below Pacing */}
                    <Card className="border-border bg-card p-5 rounded-2xl space-y-4 shadow-xs">
                      <div className="flex items-center gap-2 border-b border-border/70 pb-2.5">
                        <TrendingDown className="w-4 h-4 text-rose-600" />
                        <h4 className="text-sm font-semibold text-rose-700 uppercase tracking-wider font-heading">Abaixo do Ritmo Esperado</h4>
                      </div>
                      {professionalsBehind.length === 0 ? (
                        <p className="text-xs text-muted-foreground py-6 text-center italic font-light">Nenhum profissional abaixo do ritmo. Excelente!</p>
                      ) : (
                        <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1">
                          {professionalsBehind.map(({ professional, progress }) => (
                            <div key={professional.id} className="bg-secondary/60 p-3.5 rounded-xl border border-border space-y-2 flex flex-col justify-between">
                              <div className="flex justify-between items-start">
                                <div>
                                  <p className="text-xs font-bold text-foreground">{professional.name}</p>
                                  <p className="text-[10px] text-muted-foreground">{professional.role || "Especialista"}</p>
                                </div>
                                <span className="text-[10px] bg-rose-50 text-rose-700 border border-rose-200 font-bold px-2 py-0.5 rounded-md font-mono">
                                  {progress.progressPercent}%
                                </span>
                              </div>
                              <div className="space-y-1">
                                <div className="flex justify-between text-[10px] font-mono text-muted-foreground">
                                  <span>Falta: {formatBRL(progress.remainingValue)}</span>
                                  <span>Meta: {formatBRL(progress.targetValue)}</span>
                                </div>
                                <Progress value={progress.progressPercent} className="h-1.5 bg-secondary" />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>

                    {/* Column 2: On Track / Success */}
                    <Card className="border-border bg-card p-5 rounded-2xl space-y-4 shadow-xs">
                      <div className="flex items-center gap-2 border-b border-border/70 pb-2.5">
                        <Award className="w-4 h-4 text-emerald-600" />
                        <h4 className="text-sm font-semibold text-emerald-700 uppercase tracking-wider font-heading">No Ritmo ou Meta Batida</h4>
                      </div>
                      {professionalsOnTrack.length === 0 ? (
                        <p className="text-xs text-muted-foreground py-6 text-center italic font-light">Nenhum profissional no ritmo ideal ainda.</p>
                      ) : (
                        <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1">
                          {professionalsOnTrack.map(({ professional, progress }) => (
                            <div key={professional.id} className="bg-secondary/60 p-3.5 rounded-xl border border-border space-y-2 flex flex-col justify-between">
                              <div className="flex justify-between items-start">
                                <div>
                                  <p className="text-xs font-bold text-foreground">{professional.name}</p>
                                  <p className="text-[10px] text-muted-foreground">{professional.role || "Especialista"}</p>
                                </div>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md font-mono border ${
                                  progress.status === "completed" 
                                    ? "bg-emerald-100 text-emerald-800 border-emerald-300" 
                                    : "bg-amber-100 text-amber-800 border-amber-300"
                                }`}>
                                  {progress.progressPercent}%
                                </span>
                              </div>
                              <div className="space-y-1">
                                <div className="flex justify-between text-[10px] font-mono text-muted-foreground">
                                  <span>Realizado: {formatBRL(progress.currentValue)}</span>
                                  <span>Meta: {formatBRL(progress.targetValue)}</span>
                                </div>
                                <Progress value={progress.progressPercent} className="h-1.5 bg-secondary" />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  </div>
                </div>
              )}

              {/* SUBTAB: RANKING DEDICATED VIEW */}
              {subTab === "ranking" && (
                <div className="space-y-6">
                  {/* Podium dos 3 Melhores do Mês */}
                  {rankedProfGoals.filter(p => p.progress.targetValue > 0).length >= 1 && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* 2nd place */}
                      {rankedProfGoals[1] && rankedProfGoals[1].progress.targetValue > 0 ? (
                        <Card className="border-border bg-card rounded-2xl p-5 shadow-xs flex flex-col justify-between order-2 md:order-1 relative overflow-hidden">
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-800 border border-slate-300">
                                🥈 2º Lugar
                              </span>
                              <span className="text-xs font-bold font-mono text-foreground">
                                {rankedProfGoals[1].progress.progressPercent}% da Meta
                              </span>
                            </div>
                            <div>
                              <h4 className="text-base font-bold text-foreground">{rankedProfGoals[1].professional.name}</h4>
                              <p className="text-[11px] text-muted-foreground">{rankedProfGoals[1].professional.role || "Especialista"}</p>
                            </div>
                            <div className="bg-secondary/70 p-3 rounded-xl border border-border/80 space-y-1 text-xs">
                              <div className="flex justify-between text-muted-foreground">
                                <span>Realizado:</span>
                                <span className="font-mono font-bold text-foreground">{formatBRL(rankedProfGoals[1].progress.currentValue)}</span>
                              </div>
                              <div className="flex justify-between text-muted-foreground">
                                <span>Meta:</span>
                                <span className="font-mono text-foreground">{formatBRL(rankedProfGoals[1].progress.targetValue)}</span>
                              </div>
                            </div>
                          </div>
                          <div className="pt-3 mt-3 border-t border-border flex justify-between items-center">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              rankedProfGoals[1].progress.progressPercent >= 100 
                                ? "bg-emerald-100 text-emerald-800" 
                                : "bg-amber-100 text-amber-800"
                            }`}>
                              {rankedProfGoals[1].progress.progressPercent >= 100 ? "META BATIDA" : `Falta ${formatBRL(rankedProfGoals[1].progress.remainingValue)}`}
                            </span>
                            <Button size="sm" variant="ghost" onClick={() => openUpdateProgress(rankedProfGoals[1].professional, rankedProfGoals[1].goalObj)} className="text-xs h-7">
                              Atualizar
                            </Button>
                          </div>
                        </Card>
                      ) : <div className="hidden md:block order-1" />}

                      {/* 1st place - Campeão */}
                      {rankedProfGoals[0] && rankedProfGoals[0].progress.targetValue > 0 && (
                        <Card className="border-primary/40 bg-gradient-to-b from-[#FFFDF8] to-card rounded-2xl p-6 shadow-md flex flex-col justify-between order-1 md:order-2 relative overflow-hidden border-2 ring-1 ring-primary/20">
                          <div className="absolute top-0 right-0 p-3 opacity-15">
                            <Crown className="w-20 h-20 text-primary" />
                          </div>
                          <div className="space-y-3 relative">
                            <div className="flex items-center justify-between">
                              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 shadow-xs">
                                👑 1º Lugar • Campeão
                              </span>
                              <span className="text-sm font-black font-mono text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                                {rankedProfGoals[0].progress.progressPercent}%
                              </span>
                            </div>
                            <div>
                              <h4 className="text-lg font-bold text-foreground">{rankedProfGoals[0].professional.name}</h4>
                              <p className="text-xs text-muted-foreground">{rankedProfGoals[0].professional.role || "Especialista"}</p>
                            </div>
                            <div className="bg-white/80 p-3.5 rounded-xl border border-primary/20 space-y-1.5 text-xs shadow-xs">
                              <div className="flex justify-between text-muted-foreground">
                                <span>Faturamento Realizado:</span>
                                <span className="font-mono font-extrabold text-foreground text-sm">{formatBRL(rankedProfGoals[0].progress.currentValue)}</span>
                              </div>
                              <div className="flex justify-between text-muted-foreground">
                                <span>Meta do Mês:</span>
                                <span className="font-mono text-foreground font-semibold">{formatBRL(rankedProfGoals[0].progress.targetValue)}</span>
                              </div>
                              {rankedProfGoals[0].progress.remainingValue <= 0 && (
                                <div className="flex justify-between text-emerald-700 font-bold border-t border-border pt-1">
                                  <span>Superávit / Excedente:</span>
                                  <span className="font-mono">+{formatBRL(Math.abs(rankedProfGoals[0].progress.remainingValue))}</span>
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="pt-3 mt-3 border-t border-border flex justify-between items-center relative">
                            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                              <Check className="w-3 h-3 text-emerald-700" /> Líder em Atingimento
                            </span>
                            <Button size="sm" onClick={() => openUpdateProgress(rankedProfGoals[0].professional, rankedProfGoals[0].goalObj)} className="bg-[#171717] text-white hover:bg-[#2B2B2B] text-xs h-8">
                              Lançar Produção
                            </Button>
                          </div>
                        </Card>
                      )}

                      {/* 3rd place */}
                      {rankedProfGoals[2] && rankedProfGoals[2].progress.targetValue > 0 ? (
                        <Card className="border-border bg-card rounded-2xl p-5 shadow-xs flex flex-col justify-between order-3 relative overflow-hidden">
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-orange-100 text-orange-800 border border-orange-300">
                                🥉 3º Lugar
                              </span>
                              <span className="text-xs font-bold font-mono text-foreground">
                                {rankedProfGoals[2].progress.progressPercent}% da Meta
                              </span>
                            </div>
                            <div>
                              <h4 className="text-base font-bold text-foreground">{rankedProfGoals[2].professional.name}</h4>
                              <p className="text-[11px] text-muted-foreground">{rankedProfGoals[2].professional.role || "Especialista"}</p>
                            </div>
                            <div className="bg-secondary/70 p-3 rounded-xl border border-border/80 space-y-1 text-xs">
                              <div className="flex justify-between text-muted-foreground">
                                <span>Realizado:</span>
                                <span className="font-mono font-bold text-foreground">{formatBRL(rankedProfGoals[2].progress.currentValue)}</span>
                              </div>
                              <div className="flex justify-between text-muted-foreground">
                                <span>Meta:</span>
                                <span className="font-mono text-foreground">{formatBRL(rankedProfGoals[2].progress.targetValue)}</span>
                              </div>
                            </div>
                          </div>
                          <div className="pt-3 mt-3 border-t border-border flex justify-between items-center">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              rankedProfGoals[2].progress.progressPercent >= 100 
                                ? "bg-emerald-100 text-emerald-800" 
                                : "bg-amber-100 text-amber-800"
                            }`}>
                              {rankedProfGoals[2].progress.progressPercent >= 100 ? "META BATIDA" : `Falta ${formatBRL(rankedProfGoals[2].progress.remainingValue)}`}
                            </span>
                            <Button size="sm" variant="ghost" onClick={() => openUpdateProgress(rankedProfGoals[2].professional, rankedProfGoals[2].goalObj)} className="text-xs h-7">
                              Atualizar
                            </Button>
                          </div>
                        </Card>
                      ) : <div className="hidden md:block order-3" />}
                    </div>
                  )}

                  {/* Filter Pills */}
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-secondary p-2 rounded-2xl border border-border">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        onClick={() => setRankingFilter("all")}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                          rankingFilter === "all"
                            ? "bg-card text-foreground shadow-xs border border-border"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Todos ({rankedProfGoals.length})
                      </button>
                      <button
                        onClick={() => setRankingFilter("hit")}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
                          rankingFilter === "hit"
                            ? "bg-emerald-100 text-emerald-900 shadow-xs border border-emerald-300 font-bold"
                            : "text-emerald-700 hover:bg-emerald-50"
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Bateram a Meta ({prosHitGoals.length})
                      </button>
                      <button
                        onClick={() => setRankingFilter("in_progress")}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                          rankingFilter === "in_progress"
                            ? "bg-card text-foreground shadow-xs border border-border font-bold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Em Andamento ({prosInProgress.length})
                      </button>
                      <button
                        onClick={() => setRankingFilter("behind")}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                          rankingFilter === "behind"
                            ? "bg-card text-foreground shadow-xs border border-border font-bold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Abaixo do Ritmo ({prosBehindGoals.length})
                      </button>
                      <button
                        onClick={() => setRankingFilter("no_goal")}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                          rankingFilter === "no_goal"
                            ? "bg-card text-foreground shadow-xs border border-border font-bold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Sem Meta ({prosNoGoal.length})
                      </button>
                    </div>

                    <span className="text-xs text-muted-foreground pr-2">
                      Mês: <strong className="text-foreground">{availableMonths.find(m => m.value === selectedMonth)?.label || selectedMonth}</strong>
                    </span>
                  </div>

                  {/* Full Ranking Table */}
                  <Card className="border-border bg-card rounded-2xl shadow-xs overflow-hidden">
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs font-sans">
                          <thead className="bg-[#FAF9F7] border-b border-border text-muted-foreground font-semibold uppercase tracking-wider text-[10px]">
                            <tr>
                              <th className="p-4 pl-6 text-center w-16">Posição</th>
                              <th className="p-4">Profissional</th>
                              <th className="p-4 text-right">Meta Contratada</th>
                              <th className="p-4 text-right">Faturamento Realizado</th>
                              <th className="p-4 text-center min-w-[180px]">Progresso da Meta</th>
                              <th className="p-4 text-right">Média Diária Restante</th>
                              <th className="p-4 text-center">Situação</th>
                              <th className="p-4 pr-6 text-center">Ações</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {filteredRankedGoals.length === 0 ? (
                              <tr>
                                <td colSpan={8} className="p-12 text-center text-muted-foreground italic">
                                  Nenhum profissional encontrado para o filtro selecionado.
                                </td>
                              </tr>
                            ) : (
                              filteredRankedGoals.map(({ professional: p, goalObj, progress, autoRevenue, hasManualProgress }, index) => {
                                const isHit = progress.targetValue > 0 && progress.progressPercent >= 100;
                                const isClose = progress.targetValue > 0 && progress.progressPercent >= 80 && progress.progressPercent < 100;
                                const isSet = progress.targetValue > 0;
                                const originalPos = rankedProfGoals.findIndex(r => r.professional.id === p.id) + 1;

                                return (
                                  <tr key={p.id} className={`hover:bg-accent/30 transition-colors ${isHit ? "bg-emerald-50/25" : ""}`}>
                                    {/* Position */}
                                    <td className="p-4 pl-6 text-center">
                                      {originalPos === 1 && isSet ? (
                                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-amber-100 border border-amber-300 text-amber-800 font-bold text-xs shadow-xs">
                                          🥇
                                        </span>
                                      ) : originalPos === 2 && isSet ? (
                                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs">
                                          🥈
                                        </span>
                                      ) : originalPos === 3 && isSet ? (
                                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-orange-100 border border-orange-300 text-orange-800 font-bold text-xs">
                                          🥉
                                        </span>
                                      ) : (
                                        <span className="font-mono text-muted-foreground font-semibold text-xs">
                                          #{originalPos}
                                        </span>
                                      )}
                                    </td>

                                    {/* Professional details */}
                                    <td className="p-4">
                                      <div className="flex items-center gap-3">
                                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs uppercase border ${
                                          isHit 
                                            ? "bg-emerald-100 border-emerald-300 text-emerald-800" 
                                            : "bg-secondary border-border text-foreground"
                                        }`}>
                                          {p.name.charAt(0)}
                                        </div>
                                        <div>
                                          <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                                            {p.name}
                                            {isHit && (
                                              <span className="inline-flex items-center gap-0.5 text-[9px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold">
                                                <Sparkles className="w-2.5 h-2.5" /> Meta Batida
                                              </span>
                                            )}
                                          </div>
                                          <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-mono">
                                            {p.role || "Especialista"}
                                          </span>
                                        </div>
                                      </div>
                                    </td>

                                    {/* Target */}
                                    <td className="p-4 text-right font-mono font-medium text-foreground">
                                      {isSet ? formatBRL(progress.targetValue) : <span className="text-muted-foreground italic text-[11px]">Sem meta</span>}
                                    </td>

                                    {/* Realized */}
                                    <td className="p-4 text-right font-mono font-bold">
                                      <div className={isHit ? "text-emerald-700 text-sm font-extrabold" : "text-foreground"}>
                                        {formatBRL(progress.currentValue)}
                                      </div>
                                      <span className="text-[9px] text-muted-foreground font-light block">
                                        {hasManualProgress ? "🔒 Lançamento manual" : "⚙️ Automático da agenda"}
                                      </span>
                                    </td>

                                    {/* Progress */}
                                    <td className="p-4">
                                      {isSet ? (
                                        <div className="space-y-1.5 max-w-[200px] mx-auto">
                                          <div className="flex justify-between text-[11px] font-mono">
                                            <span className={`font-bold ${isHit ? "text-emerald-700" : isClose ? "text-amber-600" : "text-foreground"}`}>
                                              {progress.progressPercent}%
                                            </span>
                                            <span className="text-[10px] text-muted-foreground">
                                              {progress.remainingValue <= 0 
                                                ? `+${formatBRL(Math.abs(progress.remainingValue))}` 
                                                : `Falta ${formatBRL(progress.remainingValue)}`}
                                            </span>
                                          </div>
                                          <div className="w-full bg-secondary border border-border/80 rounded-full h-2 overflow-hidden">
                                            <div
                                              className={`h-full transition-all duration-500 rounded-full ${
                                                isHit 
                                                  ? "bg-emerald-600" 
                                                  : isClose
                                                  ? "bg-amber-500"
                                                  : progress.progressPercent >= 50
                                                  ? "bg-primary"
                                                  : "bg-rose-500"
                                              }`}
                                              style={{ width: `${Math.min(progress.progressPercent, 100)}%` }}
                                            />
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="text-center text-[10px] text-muted-foreground italic">
                                          Meta não estipulada
                                        </div>
                                      )}
                                    </td>

                                    {/* Daily average needed */}
                                    <td className="p-4 text-right font-mono text-xs">
                                      {isSet ? (
                                        progress.remainingValue <= 0 ? (
                                          <span className="text-emerald-700 font-bold text-[11px]">Meta atingida! 🎉</span>
                                        ) : (
                                          <div>
                                            <span className="font-bold text-foreground">{formatBRL(progress.dailyAverageRequired)}</span>
                                            <span className="text-[9px] text-muted-foreground block">por dia</span>
                                          </div>
                                        )
                                      ) : (
                                        <span className="text-muted-foreground text-[10px]">-</span>
                                      )}
                                    </td>

                                    {/* Status Badge */}
                                    <td className="p-4 text-center">
                                      {isSet ? (
                                        isHit ? (
                                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-xs">
                                            <CheckCircle2 className="w-3 h-3 text-emerald-700" /> BATEU A META!
                                          </span>
                                        ) : isClose ? (
                                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                                            <Flame className="w-3 h-3 text-amber-600" /> RETA FINAL
                                          </span>
                                        ) : progress.progressPercent >= 50 ? (
                                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200">
                                            <TrendingUp className="w-3 h-3 text-blue-600" /> EM ANDAMENTO
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 border border-rose-200">
                                            <TrendingDown className="w-3 h-3 text-rose-600" /> ABAIXO DA META
                                          </span>
                                        )
                                      ) : (
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() => openProfGoalEdit(p, 0)}
                                          className="text-[10px] h-6 px-2 text-primary hover:bg-primary/10 font-semibold"
                                        >
                                          + Definir Meta
                                        </Button>
                                      )}
                                    </td>

                                    {/* Actions */}
                                    <td className="p-4 pr-6 text-center">
                                      <div className="flex items-center justify-center gap-1.5">
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => openUpdateProgress(p, goalObj)}
                                          className="text-[10px] h-7 px-2.5 rounded-lg border-border hover:bg-secondary font-medium"
                                        >
                                          Lançar
                                        </Button>
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          onClick={() => openProfGoalEdit(p, progress.targetValue)}
                                          className="h-7 w-7 p-0 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary"
                                          title="Editar valor da meta"
                                        >
                                          <Edit2 className="w-3.5 h-3.5" />
                                        </Button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              )}

              {/* SUBTAB: MONTHLY */}
              {subTab === "monthly" && (
                <div className="grid gap-4 md:grid-cols-2">
                  {normalizedProfGoals.map(({ professional: p, goalObj, progress, autoRevenue, hasManualProgress }) => {
                    const isSet = progress.targetValue > 0;

                    return (
                      <Card key={p.id} className="border-white/10 bg-card/35 rounded-2xl shadow-xl relative overflow-hidden flex flex-col justify-between min-h-[300px]">
                        <CardHeader className="pb-2">
                          <div className="flex justify-between items-start">
                            <div className="space-y-0.5">
                              <p className="text-xs font-semibold text-primary uppercase tracking-wider">
                                {selectedMonth}
                              </p>
                              <CardTitle className="text-base font-bold mt-1 text-white">
                                {p.name}
                              </CardTitle>
                              <span className="inline-block text-[9px] bg-white/5 border border-white/5 text-muted-foreground rounded-full px-2 py-0.5 font-medium">
                                {p.role || "Especialista"}
                              </span>
                            </div>

                            {/* Status Badge */}
                            {isSet && (
                              <div className="space-y-1 text-right">
                                <span className={`inline-block text-[10px] font-bold tracking-wider rounded-md px-2.5 py-1 ${
                                  progress.status === "completed" 
                                    ? "bg-green-500/10 text-green-400 border border-green-500/20" 
                                    : progress.status === "on_track"
                                    ? "bg-amber-400/10 text-amber-300 border border-amber-400/20"
                                    : progress.status === "attention"
                                    ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                    : "bg-red-500/10 text-red-400 border border-red-500/20"
                                }`}>
                                  {progress.status === "completed" 
                                    ? "META BATIDA" 
                                    : progress.status === "on_track"
                                    ? "EM DIA"
                                    : progress.status === "attention"
                                    ? "ATENÇÃO"
                                    : "ATRASADO"}
                                </span>
                              </div>
                            )}
                          </div>
                        </CardHeader>

                        <CardContent className="space-y-4 pt-1 flex-1 flex flex-col justify-between">
                          {isSet ? (
                            <>
                              {/* Numbers Row */}
                              <div className="grid grid-cols-2 gap-4 bg-white/5 p-4 rounded-xl border border-white/5 mt-2">
                                <div className="space-y-0.5">
                                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Realizado</p>
                                  <p className="text-lg font-bold text-white font-mono">{formatBRL(progress.currentValue)}</p>
                                  <p className="text-[9px] text-muted-foreground font-light text-zinc-400 border-t border-white/5 pt-0.5 mt-0.5">
                                    {hasManualProgress ? "🔒 Lançamento manual" : "⚙️ Dinâmico da agenda"}
                                  </p>
                                </div>
                                <div className="space-y-0.5 text-right">
                                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Meta</p>
                                  <p className="text-lg font-bold text-[#D4AF37] font-mono">{formatBRL(progress.targetValue)}</p>
                                  <p className="text-[9px] text-muted-foreground font-light text-zinc-400 border-t border-white/5 pt-0.5 mt-0.5">Definido pela gerência</p>
                                </div>
                              </div>

                              {/* Progress bar and details */}
                              <div className="space-y-2">
                                <div className="flex justify-between text-xs">
                                  <span className="font-semibold text-primary">{progress.progressPercent}%</span>
                                  {progress.remainingValue > 0 ? (
                                    <span className="text-muted-foreground font-light text-zinc-300">
                                      Falta {formatBRL(progress.remainingValue)}
                                    </span>
                                  ) : (
                                    <span className="text-green-400 font-semibold">
                                      Excedeu {formatBRL(Math.abs(progress.remainingValue))}!
                                    </span>
                                  )}
                                </div>
                                <Progress value={progress.progressPercent} className="h-2 bg-white/5" />
                              </div>

                              {/* Required daily metrics */}
                              <div className="bg-white/5 p-3 rounded-xl space-y-1 border border-white/5 text-xs text-zinc-300">
                                <div className="flex justify-between items-center">
                                  <span className="text-muted-foreground">Dias úteis calculados:</span>
                                  <span className="font-mono text-white font-medium">{useBusinessDays ? "Sim (Dias Úteis)" : "Não (Corridos)"}</span>
                                </div>
                                <div className="flex justify-between items-center">
                                  <span className="text-muted-foreground">Dias Restantes:</span>
                                  <span className="font-semibold text-white">{progress.totalDays - progress.elapsedDays} de {progress.totalDays} dias</span>
                                </div>
                                <div className="flex justify-between items-center pt-1 border-t border-white/5 mt-0.5">
                                  <span className="text-primary font-bold">Média p/ Dia Necessária:</span>
                                  <span className="font-bold text-primary text-sm font-mono">{progress.remainingValue > 0 ? formatBRL(progress.dailyAverageRequired) : "R$ 0,00"}</span>
                                </div>
                              </div>

                              {/* Actions Block */}
                              <div className="mt-2 pt-2 border-t border-white/5 flex gap-2">
                                <Button
                                  variant="outline"
                                  onClick={() => openUpdateProgress(p, goalObj)}
                                  className="flex-1 bg-white/5 border-white/10 hover:bg-white/10 text-xs h-9 rounded-xl font-medium text-white transition-all/all"
                                >
                                  Atualizar Realizado
                                </Button>
                                <Button
                                  variant="ghost"
                                  onClick={() => openProfGoalEdit(p, progress.targetValue)}
                                  className="h-9 w-9 p-0 text-muted-foreground hover:text-primary rounded-xl flex items-center justify-center border border-white/5"
                                  title="Ajustar meta contratada"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </Button>
                              </div>
                            </>
                          ) : (
                            <div className="flex flex-col items-center justify-center py-6 text-center h-full">
                              <Target className="w-8 h-8 text-muted-foreground mb-2 opacity-50" />
                              <p className="text-xs text-muted-foreground max-w-xs mb-4">
                                Nenhuma meta contratual definida para este profissional.
                              </p>
                              <Button
                                variant="outline"
                                onClick={() => openProfGoalEdit(p, 0)}
                                className="w-full border-dashed border-white/15 hover:border-primary/45 hover:bg-primary/5 text-xs h-9 font-semibold rounded-xl text-muted-foreground hover:text-primary transition-all/all"
                              >
                                Definir uma meta para {p.name.split(" ")[0]}
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}

              {/* SUBTAB: WEEKLY */}
              {subTab === "weekly" && (
                <div className="space-y-6">
                  <div className="bg-[#121217] border border-white/5 rounded-2xl p-4 md:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-white font-heading flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-primary" />
                        Metas Semanais por Profissional • {selectedMonth}
                      </h4>
                      <p className="text-xs text-muted-foreground">
                        Cada mês é organizado em 4 semanas. Você pode ajustar a meta de cada semana individualmente para que os profissionais vejam um objetivo leve e próximo de atingir.
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-6 md:grid-cols-2">
                    {normalizedProfGoals.map(({ professional: p, goalObj, progress }) => {
                      if (progress.targetValue === 0) {
                        return (
                          <Card key={p.id} className="border-white/5 bg-[#15151b] p-5 rounded-2xl flex flex-col items-center justify-center text-center py-8">
                            <Target className="w-8 h-8 text-muted-foreground opacity-30 mb-2" />
                            <p className="text-xs font-bold text-white mb-1">{p.name}</p>
                            <p className="text-[11px] text-zinc-400 mb-3">Nenhuma meta definida para {selectedMonth}.</p>
                            <Button
                              size="sm"
                              onClick={() => openProfWeeklyConfig(p, 2000)}
                              className="text-xs bg-primary text-black font-bold h-8 rounded-xl"
                            >
                              + Definir Meta & Semanas
                            </Button>
                          </Card>
                        );
                      }

                      const splits = (goalObj?.weeklyGoals && goalObj.weeklyGoals.length > 0)
                        ? goalObj.weeklyGoals
                        : generateDefaultWeeklySplits(selectedMonth, progress.targetValue);

                      return (
                        <Card key={p.id} className="border-white/5 bg-[#15151b] p-5 rounded-2xl space-y-4 flex flex-col justify-between">
                          <div className="space-y-3">
                            <div className="flex justify-between items-start border-b border-white/5 pb-2.5">
                              <div>
                                <p className="text-sm font-bold text-white">{p.name}</p>
                                <p className="text-[10px] text-muted-foreground">{p.role || "Especialista"} • Meta Total do Mês: <b className="text-[#D4AF37] font-mono">{formatBRL(progress.targetValue)}</b></p>
                              </div>
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => openProfWeeklyConfig(p, progress.targetValue)}
                                className="text-[10px] h-7 px-2.5 rounded-lg border-primary/30 text-primary hover:bg-primary/10 font-semibold"
                              >
                                ⚙️ Ajustar Semanas
                              </Button>
                            </div>

                            {/* 4 Semanas Detalhadas */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                              {splits.map((w) => {
                                const wPred = calculateGoalPredictability(
                                  appointments,
                                  services,
                                  p.id,
                                  w.startDate,
                                  w.endDate,
                                  w.targetAmount || 0
                                );
                                const wRev = wPred.realizedRevenue;
                                const wConfirmedTotal = wPred.confirmedTotalRevenue;
                                const isHit = w.targetAmount > 0 && wRev >= w.targetAmount;
                                const isConfirmedGuaranteed = w.targetAmount > 0 && wConfirmedTotal >= w.targetAmount;
                                const wPct = w.targetAmount > 0 ? Math.min(Math.round((wRev / w.targetAmount) * 100), 100) : 0;
                                const wRemWithConfirmed = wPred.missingWithConfirmed;

                                return (
                                  <div key={w.weekNumber} className="bg-[#FAF9F7] p-3 rounded-xl border border-[#E5E2DC] space-y-1.5">
                                    <div className="flex justify-between items-center text-xs">
                                      <span className="font-semibold text-[#171717] text-[11px]">Semana {w.weekNumber}</span>
                                      <span className={cn(
                                        "text-[9px] font-bold px-1.5 py-0.5 rounded font-mono",
                                        isHit
                                          ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                          : isConfirmedGuaranteed
                                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                            : "text-[#6B6B6B]"
                                      )}>
                                        {isHit ? "✓ Batida!" : isConfirmedGuaranteed ? "✓ Garantida" : `${wPct}%`}
                                      </span>
                                    </div>

                                    <div className="flex justify-between text-[10px] font-mono">
                                      <span className="text-[#171717] font-bold">{formatBRL(wRev)}</span>
                                      <span className="text-[#6B6B6B]">Alvo: {formatBRL(w.targetAmount)}</span>
                                    </div>

                                    <Progress value={wPct} className="h-1 bg-[#EAE7E0]" />

                                    <div className="flex justify-between text-[9px] font-mono pt-0.5">
                                      <span className="text-emerald-700 font-semibold">
                                        Projetado: {formatBRL(wConfirmedTotal)}
                                      </span>
                                      <span className="text-[#6B6B6B]">
                                        {isConfirmedGuaranteed
                                          ? `+${formatBRL(wPred.surplusWithConfirmed)}`
                                          : `Falta: ${formatBRL(wRemWithConfirmed)}`}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="pt-2 border-t border-white/5 flex justify-between items-center text-[10px] text-zinc-400">
                            <span>Soma das semanas: <b className="text-white font-mono">{formatBRL(splits.reduce((acc, s) => acc + s.targetAmount, 0))}</b></span>
                            <span className="text-[#D4AF37] font-medium cursor-pointer hover:underline" onClick={() => openProfWeeklyConfig(p, progress.targetValue)}>
                              Editar Distribuição ➔
                            </span>
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SUBTAB: DAILY */}
              {subTab === "daily" && (
                <div className="space-y-4">
                  <div className="bg-[#121217] border border-white/5 rounded-2xl p-4 md:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-white font-heading">Referências Diárias Derivadas</h4>
                      <p className="text-xs text-muted-foreground">
                        Faturamento mínimo ideal por dia útil ou corrido de trabalho necessário para faturar 100% da meta.
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    {normalizedProfGoals.map(({ professional: p, progress }) => {
                      if (progress.targetValue === 0) return null;

                      const dailyRefTarget = progress.targetValue / progress.totalDays;
                      const dailyRefRealized = progress.currentValue / Math.max(progress.elapsedDays, 1);

                      return (
                        <Card key={p.id} className="border-white/5 bg-[#15151b] p-5 rounded-2xl space-y-4 flex flex-col justify-between">
                          <div className="space-y-4">
                            <div className="flex justify-between items-start border-b border-white/5 pb-2.5">
                              <div>
                                <p className="text-xs font-bold text-white">{p.name}</p>
                                <p className="text-[10px] text-muted-foreground font-light">Soma de dias: {progress.totalDays} ({useBusinessDays ? "Dias Úteis" : "Dias Corridos"})</p>
                              </div>
                              <span className="text-[10px] bg-primary/10 text-primary font-bold px-2 py-0.5 rounded-full font-mono">
                                Pacing Diário
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-4 text-xs font-mono">
                              <div className="space-y-1">
                                <span className="text-zinc-400 font-sans block">Média Faturada Diária:</span>
                                <p className="text-sm font-bold text-green-400 font-mono">{formatBRL(dailyRefRealized)}</p>
                              </div>
                              <div className="space-y-1 text-right">
                                <span className="text-primary font-bold font-sans block">Média Sugerida por Dia:</span>
                                <p className="text-sm font-bold text-primary font-mono">{formatBRL(dailyRefTarget)}</p>
                              </div>
                            </div>
                          </div>

                          <Button
                            variant="outline"
                            onClick={() => {
                              toast.success(`Meta diária de ${formatBRL(dailyRefTarget)} simulada para ${p.name}!`);
                            }}
                            className="w-full bg-white/5 border-white/10 hover:bg-white/10 text-xs h-9 rounded-xl font-medium text-white transition-all/all mt-4"
                          >
                            Criar meta diária a partir da mensal (Simular)
                          </Button>
                        </Card>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SUBTAB: BY PROFESSIONAL */}
              {subTab === "by_professional" && (
                <div className="space-y-6">
                  {/* Combobox or select professional */}
                  <div className="flex items-center gap-3 bg-[#121217] p-4 rounded-3xl border border-white/5 max-w-sm">
                    <User className="w-4 h-4 text-primary shrink-0" />
                    <select
                      value={selectedProf?.id || ""}
                      onChange={(e) => {
                        const found = professionals.find(p => p.id === e.target.value);
                        setSelectedProf(found || null);
                      }}
                      className="bg-transparent border-none text-xs text-white focus:outline-none font-medium cursor-pointer w-full"
                    >
                      <option value="" className="bg-[#121217] text-zinc-300">Selecione um Profissional...</option>
                      {professionals.map(p => (
                        <option key={p.id} value={p.id} className="bg-[#121217] text-white font-sans text-xs">
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedProf ? (() => {
                    const matchedItem = normalizedProfGoals.find(i => i.professional.id === selectedProf.id);
                    if (!matchedItem || matchedItem.progress.targetValue === 0) {
                      return (
                        <div className="bg-[#15151b] p-8 rounded-3xl border border-white/5 text-center text-zinc-400 select-none max-w-sm">
                          <Target className="w-10 h-10 mx-auto mb-3 opacity-30 text-primary" />
                          <p className="text-sm font-medium">Nenhuma meta ativa definida para {selectedProf.name} em {selectedMonth}</p>
                          <Button
                            onClick={() => openProfGoalEdit(selectedProf, 0)}
                            className="mt-4 bg-primary text-black font-bold text-xs h-9 rounded-xl font-sans"
                          >
                            Definir Meta Agora
                          </Button>
                        </div>
                      );
                    }

                    const { progress, hasManualProgress } = matchedItem;

                    return (
                      <div className="space-y-6">
                        <GoalPredictabilityPanel
                          mode="professional"
                          professionals={[selectedProf]}
                          appointments={appointments}
                          services={services}
                          goals={professionalGoals}
                          selectedMonth={selectedMonth}
                          focusedProfessionalId={selectedProf.id}
                          title={`Previsibilidade Semanal & Saldo de Metas — ${selectedProf.name}`}
                        />

                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        {/* Summary Column */}
                        <Card className="lg:col-span-1 border-white/5 bg-[#15151b] p-5 rounded-3xl space-y-6 flex flex-col justify-between">
                          <div className="space-y-4">
                            <div className="space-y-1.5 flex flex-col">
                              <span className="inline-block self-start text-[10px] bg-primary/10 text-primary uppercase font-extrabold tracking-wider px-3 py-1 rounded-full">Meta Individual Ativa</span>
                              <h3 className="text-xl font-extrabold text-white pt-2">{selectedProf.name}</h3>
                              <p className="text-xs text-muted-foreground font-sans">{selectedProf.role || "Especialista"}</p>
                            </div>

                            <div className="space-y-1 border-t border-white/5 pt-4">
                              <span className="text-xs text-zinc-400">Total Faturado</span>
                              <p className="text-3xl font-bold text-white select-all font-mono">{formatBRL(progress.currentValue)}</p>
                              <p className="text-[10px] text-zinc-500 font-sans font-light mt-1 leading-relaxed">{hasManualProgress ? "🔒 Lançado manualmente pelo gestor" : "⚙️ Calculado dinamicamente através da agenda"}</p>
                            </div>

                            <div className="space-y-1 pt-1">
                              <span className="text-zinc-400 text-xs block">Objetivo Contratado</span>
                              <p className="text-lg font-bold text-primary select-all font-mono">{formatBRL(progress.targetValue)}</p>
                            </div>

                            <div className="space-y-1.5 pt-2">
                              <div className="flex justify-between text-xs text-zinc-300">
                                <span className="font-sans">Aderência</span>
                                <span className="font-bold font-mono">{progress.progressPercent}%</span>
                              </div>
                              <Progress value={progress.progressPercent} className="h-2.5 bg-black/50" />
                            </div>
                          </div>

                          <Button
                            variant="outline"
                            onClick={() => openUpdateProgress(selectedProf, matchedItem.goalObj)}
                            className="w-full bg-[#121217] border border-white/10 hover:bg-white/5 text-xs font-semibold h-10 rounded-xl mt-4"
                          >
                            Ajustar Faturamento Manual
                          </Button>
                        </Card>

                        {/* Calculations & Timeline details Column */}
                        <Card className="lg:col-span-2 border-white/5 bg-[#15151b] p-6 rounded-3xl space-y-6">
                          <h4 className="text-sm font-semibold text-white border-b border-white/5 pb-2.5 font-heading">Projeções & Plano de Ação</h4>
                          
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="bg-black/35 p-4 rounded-2xl border border-white/5 space-y-1.5 flex flex-col justify-between">
                              <span className="text-[10px] text-zinc-400 uppercase font-bold tracking-wider">Restante p/ Atingir</span>
                              <p className="text-xl font-bold font-mono text-white mt-1">{formatBRL(progress.remainingValue)}</p>
                              <p className="text-xs text-muted-foreground border-t border-white/5 pt-1 mt-1 font-sans">
                                {progress.remainingValue > 0 ? "Faltante para atingimento pleno do objetivo." : "Meta 100% batida! Parabéns!"}
                              </p>
                            </div>

                            <div className="bg-black/35 p-4 rounded-2xl border border-white/5 space-y-1.5 flex flex-col justify-between">
                              <span className="text-[10px] text-zinc-400 uppercase font-bold tracking-wider">Média Diária Necessária</span>
                              <p className="text-xl font-bold font-mono text-primary mt-1">{formatBRL(progress.dailyAverageRequired)}</p>
                              <p className="text-xs text-muted-foreground border-t border-white/5 pt-1 mt-1 font-sans">
                                Nos próximos {progress.totalDays - progress.elapsedDays} dias ({useBusinessDays ? "úteis" : "corridos"}).
                              </p>
                            </div>
                          </div>

                          <div className="space-y-3 bg-black/20 p-4 rounded-2xl border border-white/5 text-xs text-zinc-200">
                            <div className="flex justify-between">
                              <span className="text-zinc-400 font-sans">Total de dias do período de referência:</span>
                              <span className="font-semibold text-white font-mono">{progress.totalDays} dias ({useBusinessDays ? "Sem Finais de Semana" : "Dias Corridos"})</span>
                            </div>
                            <div className="flex justify-between border-t border-white/5 pt-2">
                              <span className="text-zinc-400 font-sans block">Dias já transcorridos do mês:</span>
                              <span className="font-semibold text-white font-mono">{progress.elapsedDays} dias</span>
                            </div>
                            <div className="flex justify-between border-t border-white/5 pt-2">
                              <span className="text-zinc-400 font-sans block">Última alteração de progresso:</span>
                              <span className="font-semibold text-zinc-300 font-sans">
                                {matchedItem.goalObj?.lastProgressUpdateAt 
                                  ? `${new Date(matchedItem.goalObj.lastProgressUpdateAt).toLocaleDateString()} por ${matchedItem.goalObj.lastProgressUpdatedBy || "Gerente"}`
                                  : "Nenhuma modificação manual feita nesta meta"}
                              </span>
                            </div>
                          </div>

                          {progress.progressPercent >= 100 && (
                            <div className="flex gap-3 bg-green-500/10 border border-green-500/20 p-4 rounded-2xl items-center text-xs text-green-400 mt-2">
                              <Award className="w-5 h-5 text-green-400 shrink-0" />
                              <p className="leading-relaxed font-sans">Este profissional já excedeu o faturamento contratado para {selectedMonth}. Excelente performance registrada!</p>
                            </div>
                          )}
                        </Card>
                        </div>
                      </div>
                    );
                  })() : (
                    <div className="text-center py-12 text-muted-foreground border border-dashed border-white/5 rounded-3xl">
                      <p className="text-xs italic font-sans font-light">Nenhum profissional selecionado para faturamento analítico.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Manual progress override / update Dialog */}
      <Dialog
        open={isProgressDialogOpen}
        onOpenChange={(open) => {
          setIsProgressDialogOpen(open);
          if (!open) {
            setSelectedProfForProgress(null);
            setSelectedGoalForProgress(null);
            setManualProgressValue("");
          }
        }}
      >
        <DialogContent className="sm:max-w-[425px] bg-card border border-white/15 rounded-3xl p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-primary" />
              Atualizar Realizado Manualmente
            </DialogTitle>
          </DialogHeader>
          {selectedProfForProgress && (
            <form onSubmit={handleSaveProgress} className="space-y-5 pt-3">
              <div className="space-y-1 bg-white/5 p-4 rounded-2xl border border-white/10 text-xs">
                <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider mr-1 block">Profissional</span>
                <p className="text-sm font-bold text-white mt-1 leading-none">{selectedProfForProgress.name}</p>
                <p className="text-xs text-primary font-medium mt-1 select-none">{selectedProfForProgress.role || "Especialista"}</p>
              </div>

              {/* Modes of update */}
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground font-semibold">Tipo de Atualização</Label>
                <div className="grid grid-cols-2 gap-2 bg-white/5 p-1 rounded-xl border border-white/10">
                  <button
                    type="button"
                    onClick={() => setProgressUpdateMode("set")}
                    className={`py-2 rounded-lg text-xs font-bold transition-all/all ${
                      progressUpdateMode === "set"
                        ? "bg-primary text-black font-extrabold shadow-md"
                        : "text-muted-foreground hover:text-white"
                    }`}
                  >
                    Definir Total
                  </button>
                  <button
                    type="button"
                    onClick={() => setProgressUpdateMode("add")}
                    className={`py-2 rounded-lg text-xs font-bold transition-all/all ${
                      progressUpdateMode === "add"
                        ? "bg-primary text-black font-extrabold shadow-md"
                        : "text-muted-foreground hover:text-white"
                    }`}
                  >
                    Somar Valor
                  </button>
                </div>
                <p className="text-[10px] text-muted-foreground italic px-1 pt-1 leading-snug">
                  {progressUpdateMode === "set" 
                    ? "Substitui o faturamento atual pelo novo valor digitado." 
                    : "Soma o novo valor digitado diretamente ao faturamento acumulado atualmente."}
                </p>
              </div>

              {/* Input */}
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground font-semibold">
                  Valor em Reais (R$)
                </Label>
                <Input
                  required
                  type="text"
                  value={manualProgressValue}
                  onChange={(e) => setManualProgressValue(e.target.value)}
                  className="bg-background border-white/10 rounded-xl font-mono text-zinc-100"
                  placeholder="Ex: 1250,50 ou 1250"
                  autoFocus
                />
              </div>

              <div className="mt-4 pt-2 border-t border-white/5 flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsProgressDialogOpen(false)}
                  className="flex-1 text-xs h-11 rounded-xl"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  className="flex-1 bg-primary text-black font-bold text-xs h-11 rounded-xl shadow-md hover:bg-yellow-450"
                >
                  Gravar Progresso
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog for setting professional goals */}
      <Dialog
        open={isProfGoalDialogOpen}
        onOpenChange={(open) => {
          setIsProfGoalDialogOpen(open);
          if (!open) {
            setSelectedProf(null);
            setProfGoalTargetAmount("");
          }
        }}
      >
        <DialogContent className="sm:max-w-[425px] bg-card border border-white/15 rounded-3xl p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold text-white flex items-center gap-2">
              <Target className="w-5 h-5 text-primary" />
              Meta de Faturamento Contratual
            </DialogTitle>
          </DialogHeader>
          {selectedProf && (
            <form onSubmit={handleSaveProfGoal} className="space-y-5 pt-3">
              <div className="space-y-1 bg-white/5 p-4 rounded-2xl border border-white/10">
                <p className="text-[10px] uppercase font-extrabold text-muted-foreground tracking-wider leading-none">
                  Profissional
                </p>
                <p className="text-sm font-bold text-white mt-1 border-b border-white/5 pb-1 select-none">{selectedProf.name}</p>
                <p className="text-xs text-primary font-medium mt-1 leading-relaxed select-none">{selectedProf.role}</p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground font-medium">
                  Mês de Referência
                </Label>
                <Input
                  disabled
                  value={selectedMonth}
                  className="bg-white/5 border-white/10 text-xs text-muted-foreground rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground font-medium">
                  Meta de Faturamento (R$)
                </Label>
                <Input
                  required
                  type="number"
                  step="0.01"
                  value={profGoalTargetAmount}
                  onChange={(e) => setProfGoalTargetAmount(e.target.value)}
                  className="bg-background border-white/10 rounded-xl"
                  placeholder="Ex: 8500"
                  autoFocus
                />
              </div>

              <Button
                type="submit"
                className="w-full bg-primary hover:bg-gold-400 text-black font-semibold h-11 rounded-xl transition-all shadow-md mt-2"
              >
                Salvar Meta de Equipe
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog for setting weekly goals (Salon or Professional) */}
      <Dialog
        open={isWeeklyConfigOpen}
        onOpenChange={(open) => {
          setIsWeeklyConfigOpen(open);
          if (!open) {
            setEditingWeeklySplits([]);
            setWeeklyConfigTargetTotal(0);
          }
        }}
      >
        <DialogContent className="sm:max-w-[500px] bg-card border border-border rounded-3xl p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold text-foreground flex items-center gap-2">
              <Calendar className="w-5 h-5 text-primary" />
              {weeklyConfigType === 'salon' ? 'Metas Semanais do Salão' : `Metas Semanais • ${weeklyConfigEntityName}`}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSaveWeeklyConfig} className="space-y-5 pt-3">
            {/* Summary banner */}
            <div className="bg-secondary/70 p-4 rounded-2xl border border-border space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="text-muted-foreground uppercase tracking-wider font-semibold font-mono">
                  {weeklyConfigType === 'salon' ? 'Meta Geral do Salão' : `Profissional: ${weeklyConfigEntityName}`}
                </span>
                <span className="text-primary font-mono font-bold">{weeklyConfigMonth}</span>
              </div>
              <div className="flex justify-between items-baseline pt-1">
                <span className="text-xs text-muted-foreground">Meta Mensal Total:</span>
                <span className="text-lg font-bold text-foreground font-mono">{formatBRL(weeklyConfigTargetTotal)}</span>
              </div>
            </div>

            {/* Quick Action: Distribute equally */}
            <div className="flex justify-between items-center">
              <span className="text-xs text-muted-foreground font-medium">Definição das 4 Semanas:</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDistributeEqually}
                className="text-[11px] h-7 px-3 rounded-lg border-primary/30 text-primary hover:bg-primary/10 font-semibold"
              >
                ⚡ Distribuir Igualmente (25%)
              </Button>
            </div>

            {/* Inputs for each of the 4 weeks */}
            <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
              {editingWeeklySplits.map((week, idx) => (
                <div key={week.weekNumber} className="bg-secondary/50 p-3 rounded-xl border border-border space-y-1.5">
                  <div className="flex justify-between items-center">
                    <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-primary/20 text-primary font-bold text-[10px] flex items-center justify-center">
                        {week.weekNumber}
                      </span>
                      {week.label}
                    </Label>
                    <span className="text-[10px] text-muted-foreground font-mono">
                      {week.startDate.slice(8, 10)}/{week.startDate.slice(5, 7)} a {week.endDate.slice(8, 10)}/{week.endDate.slice(5, 7)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground font-mono">R$</span>
                    <Input
                      type="number"
                      step="0.01"
                      value={week.targetAmount || ''}
                      onChange={(e) => handleUpdateWeeklySplitValue(idx, e.target.value)}
                      className="bg-background border-border text-xs h-9 rounded-xl font-mono text-foreground"
                      placeholder="0.00"
                      required
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Sum validation indicator */}
            {(() => {
              const currentSum = editingWeeklySplits.reduce((acc, s) => acc + (Number(s.targetAmount) || 0), 0);
              const diff = Math.round((currentSum - weeklyConfigTargetTotal) * 100) / 100;
              const isMatch = Math.abs(diff) < 0.05;

              return (
                <div className={cn(
                  "p-3 rounded-xl border text-xs flex justify-between items-center",
                  isMatch 
                    ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-700"
                    : "bg-amber-500/10 border-amber-500/20 text-amber-700"
                )}>
                  <span>Soma das Semanas: <strong className="font-mono">{formatBRL(currentSum)}</strong></span>
                  {isMatch ? (
                    <span className="font-bold">✓ Bate 100% da Meta Mensal</span>
                  ) : (
                    <span className="font-medium font-mono">
                      {diff > 0 ? `+${formatBRL(diff)} acima da meta` : `${formatBRL(diff)} abaixo da meta`}
                    </span>
                  )}
                </div>
              );
            })()}

            <div className="flex gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsWeeklyConfigOpen(false)}
                className="flex-1 text-xs h-10 rounded-xl"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                className="flex-1 bg-primary hover:bg-[#2B2B2B] text-black font-semibold text-xs h-10 rounded-xl shadow-md"
              >
                Salvar Metas Semanais
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(pendingProfGoalConfirm)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPendingProfGoalConfirm(null);
        }}
      >
        <DialogContent className="bg-card border-border sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-base font-semibold text-foreground">
              Confirmar alteração de meta
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Você está atualizando a meta definida para {pendingProfGoalConfirm?.profName}.
            </DialogDescription>
          </DialogHeader>
          {pendingProfGoalConfirm && (
            <div className="space-y-4 pt-2 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-border bg-secondary/40 p-3">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                    Meta Anterior
                  </span>
                  <strong className="text-sm font-mono text-foreground">
                    {formatBRL(pendingProfGoalConfirm.previousTarget)}
                  </strong>
                </div>
                <div className="rounded-xl border border-primary/30 bg-accent/50 p-3">
                  <span className="text-[10px] uppercase tracking-wider text-primary block">
                    Nova Meta
                  </span>
                  <strong className="text-sm font-mono text-primary">
                    {formatBRL(pendingProfGoalConfirm.target)}
                  </strong>
                </div>
              </div>
              <div className="flex gap-2 pt-2 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPendingProfGoalConfirm(null)}
                  className="flex-1 text-xs h-10 rounded-xl"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  onClick={async () => {
                    try {
                      await persistProfGoalPayload(pendingProfGoalConfirm);
                    } catch (err) {
                      console.error("Error confirming professional goal update:", err);
                      toast.error("Erro ao salvar meta para o profissional.");
                    }
                  }}
                  className="flex-1 bg-primary hover:bg-[#2B2B2B] text-white font-semibold text-xs h-10 rounded-xl"
                >
                  Confirmar Alteração
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
