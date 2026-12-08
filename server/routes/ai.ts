import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { aiLimiter } from "../middleware/rateLimiter.js";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { extractJson } from "../lumi/claudeClient.js";
import { LUMI_USAGE_ROLES, LumiAccessError, resolveLumiCaller } from "../lumi/lumiAccess.js";
import { lumiErrorResponse, runLumi } from "../lumi/runLumi.js";
import { InsufficientCreditsError, MonthlyLimitError } from "../lumi/creditWallet.js";

/**
 * Rotas da Lumi IA (motor: Claude).
 * Toda rota exige login, resolve o salão pelo perfil do usuário no servidor
 * e debita da carteira de créditos do salão. Sem créditos, as rotas que têm
 * versão básica (heurística) devolvem essa versão gratuita com um aviso.
 */

const router = Router();

function noticeFor(err: unknown): string | undefined {
  if (err instanceof InsufficientCreditsError) {
    return "Sem créditos da Lumi: mostrando a análise básica gratuita. Recarregue a carteira para usar a IA.";
  }
  if (err instanceof MonthlyLimitError) {
    return "Limite mensal de créditos da Lumi atingido: mostrando a análise básica gratuita.";
  }
  const status = (err as { status?: number })?.status;
  if (status === 503 || status === 504 || status === 502) {
    return "A Lumi IA não respondeu agora: mostrando a análise básica gratuita.";
  }
  return undefined;
}

function sendAccessError(res: Response, err: unknown): boolean {
  if (err instanceof LumiAccessError) {
    res.status(err.status).json({ error: err.message });
    return true;
  }
  return false;
}

const LUMI_VOICE = `Você é a Lumi, consultora de gestão do LumièreOS para salões de beleza, barbearias, clínicas de estética e spas.
Escreva em português do Brasil, com tom elegante, direto e prático.
Use apenas os dados fornecidos. Nunca invente números, serviços, preços ou fatos que não estejam no contexto.`;

// Helper de fallback heurístico inteligente quando a API externa não estiver disponível
function buildHeuristicDailyInsights(data: {
  salonName: string;
  todayTarget: number;
  todayAchieved: number;
  progressPct: number;
  monthlyTarget: number;
  monthlyAchieved: number;
  monthlyProgressPct: number;
  scheduledCount: number;
  completedCount: number;
  pendingCount: number;
  checklistRunsCount: number;
  expensesToday: number;
  netCashToday: number;
}) {
  const {
    salonName,
    todayTarget,
    todayAchieved,
    progressPct,
    monthlyTarget,
    monthlyAchieved,
    monthlyProgressPct,
    scheduledCount,
    pendingCount,
    checklistRunsCount,
    expensesToday,
    netCashToday,
  } = data;

  let status: 'optimal' | 'attention' | 'critical' = 'optimal';
  let statusLabel = 'Operação em Ritmo Saudável';
  let executiveSummary = `O ritmo de atendimento do ${salonName} está em fluxo consistente hoje, com metas alinhadas ao planejamento semanal.`;

  if (progressPct < 40 && pendingCount > 3) {
    status = 'critical';
    statusLabel = 'Atenção Operacional & Metas';
    executiveSummary = `Atingimento de metas em ritmo lento para o horário e acúmulo de agendamentos pendentes demandam intervenção imediata da recepção.`;
  } else if (progressPct < 70 || pendingCount > 1 || expensesToday > todayAchieved) {
    status = 'attention';
    statusLabel = 'Ajustes de Ritmo Recomendados';
    executiveSummary = `Bom volume de operações em andamento, porém há pendências a confirmar e margem para acelerar o ticket médio antes do fechamento.`;
  }

  const pendenciesList: any[] = [];
  if (pendingCount > 0) {
    pendenciesList.push({
      id: 'pend_appointments',
      category: 'appointments',
      priority: pendingCount > 2 ? 'high' : 'medium',
      title: `${pendingCount} agendamento(s) aguardando confirmação`,
      description: `Clientes agendados para hoje ainda não confirmaram presença via WhatsApp ou recepção.`,
      actionLabel: 'Ver Agendamentos',
      actionUrl: '/dashboard/agendamentos'
    });
  }
  if (checklistRunsCount === 0) {
    pendenciesList.push({
      id: 'pend_checklist',
      category: 'checklists',
      priority: 'medium',
      title: 'Checklist Operacional Diário não registrado',
      description: 'O checklist de abertura e conformidade dos postos de atendimento ainda não foi concluído hoje.',
      actionLabel: 'Abrir Checklists',
      actionUrl: '/dashboard/checklist'
    });
  }
  if (pendenciesList.length === 0) {
    pendenciesList.push({
      id: 'pend_crm',
      category: 'team',
      priority: 'low',
      title: 'Rotina de CRM & Pós-Atendimento',
      description: 'Aproveite os intervalos da tarde para convidar clientes inativos para serviços de manutenção.',
      actionLabel: 'Ver CRM',
      actionUrl: '/dashboard/clientes'
    });
  }

  const financialAlertsList: any[] = [];
  if (netCashToday > 0) {
    financialAlertsList.push({
      id: 'fin_positive_flow',
      type: 'positive',
      title: 'Fluxo Líquido Positivo',
      description: `Saldo líquido do dia favorável em R$ ${netCashToday.toLocaleString('pt-BR')}, superando as despesas imediatas.`,
      highlight: `+ R$ ${netCashToday.toLocaleString('pt-BR')}`
    });
  } else if (netCashToday < 0) {
    financialAlertsList.push({
      id: 'fin_negative_flow',
      type: 'warning',
      title: 'Despesas Superiores à Entrada',
      description: `Despesas registradas hoje (R$ ${expensesToday.toLocaleString('pt-BR')}) superam os recebimentos imediatos. Acelere os fechamentos de comanda.`,
      highlight: `- R$ ${Math.abs(netCashToday).toLocaleString('pt-BR')}`
    });
  }

  if (todayTarget > 0 && todayAchieved < todayTarget) {
    const gap = todayTarget - todayAchieved;
    financialAlertsList.push({
      id: 'fin_goal_gap',
      type: 'info',
      title: 'Gap de Meta Diária',
      description: `Faltam R$ ${gap.toLocaleString('pt-BR')} para completar a cota prevista de hoje.`,
      highlight: `Faltam R$ ${gap.toLocaleString('pt-BR')}`
    });
  }

  return {
    executiveSummary,
    status,
    statusLabel,
    goalsDiagnosis: {
      analysis: `A meta diária atingiu ${Math.round(progressPct)}% do planejado (R$ ${todayAchieved.toLocaleString('pt-BR')} de R$ ${todayTarget.toLocaleString('pt-BR')}). No acumulado mensal, o salão alcançou ${Math.round(monthlyProgressPct)}% de R$ ${monthlyTarget.toLocaleString('pt-BR')}.`,
      paceDescription: todayAchieved >= todayTarget
        ? 'Meta diária superada com sucesso! Foque em upsell de produtos home care.'
        : `Faltam R$ ${(todayTarget - todayAchieved > 0 ? todayTarget - todayAchieved : 0).toLocaleString('pt-BR')} para cumprir a meta do dia.`
    },
    goals: {
      todayTarget,
      todayAchieved,
      progressPct: Math.round(progressPct),
      monthlyTarget,
      monthlyAchieved,
      monthlyProgressPct: Math.round(monthlyProgressPct)
    },
    pendencies: pendenciesList,
    financialAlerts: financialAlertsList,
    strategicTip: `Ofereça um serviço complementar express (como nutrição capilar ou spa de pés) durante os agendamentos já confirmados para elevar o ticket médio e fechar o dia acima da meta.`
  };
}

const campaignCopySchema = z.object({
  salonName: z.string().max(120).default("Nosso Salão"),
  campaignType: z.enum([
    "confirmation",
    "birthday",
    "service_return",
    "inactive_clients",
    "post_service_csat",
    "promotion",
  ]),
  tone: z.enum(["acolhedor", "sofisticado", "objetivo"]).default("sofisticado"),
  promoServiceName: z.string().max(140).optional(),
  promoDiscountLabel: z.string().max(80).optional(),
  customGoal: z.string().max(300).optional(),
});

function buildHeuristicCampaignCopy(input: z.infer<typeof campaignCopySchema>): string {
  const servicePart = input.promoServiceName ? input.promoServiceName : "{servico}";
  const offerPart = input.promoDiscountLabel ? ` (${input.promoDiscountLabel})` : "";
  switch (input.campaignType) {
    case "confirmation":
      return `Olá {cliente}! ✨ Tudo pronto no {salao} para o seu momento de ${servicePart} no dia {data} às {hora}. Podemos confirmar seu horário? Se precisar ajustar, me avise por aqui!`;
    case "birthday":
      return `Feliz aniversário, {cliente}! ✨ Toda a equipe do {salao} deseja um novo ciclo iluminado. Para celebrar com você, reservamos um cuidado especial em ${servicePart}${offerPart}. Qual dia desta semana fica melhor para você?`;
    case "service_return":
      return `Oi {cliente}, tudo bem? ✨ Notei que já se aproxima o prazo ideal para renovar ${servicePart} aqui no {salao} e manter o resultado impecável. Quer que eu separe os melhores horários desta semana para você?`;
    case "inactive_clients":
      return `Olá {cliente}, sentimos sua falta por aqui no {salao}! ✨ Preparamos novidades em ${servicePart}${offerPart} e alguns horários reservados para receber você com calma. Vamos agendar seu retorno?`;
    case "post_service_csat":
      return `Oi {cliente}! ✨ Esperamos que você tenha saído do {salao} amando o seu ${servicePart}. De 1 a 5, como você avalia sua experiência com a nossa equipe hoje?`;
    case "promotion":
      return `Olá {cliente}! ✨ Esta semana no {salao} abrimos uma condição exclusiva em ${servicePart}${offerPart} para horários selecionados. Posso verificar a disponibilidade para você?`;
  }
}

const reportDiagnosisSchema = z.object({
  salonName: z.string().max(140).default("Nosso Salão"),
  periodLabel: z.string().max(120),
  totalRevenue: z.number(),
  completedCount: z.number(),
  canceledOrNoShowCount: z.number(),
  uniqueClientsCount: z.number(),
  averageTicket: z.number(),
  topProfessionalName: z.string().max(120).optional(),
  topServiceName: z.string().max(120).optional(),
  peakSlotLabel: z.string().max(80).optional(),
  revenueDeltaPct: z.number().nullable().optional(),
});

// =====================================================
// Importação de catálogo em PDF
// =====================================================

/** Claude cobra cada página de PDF como texto + imagem; estimativa conservadora. */
const TOKENS_PER_PDF_PAGE = 3_500;
const MAX_CATALOG_PDF_PAGES = 25;

/** Conta páginas pelo marcador /Type /Page; sem marcador legível, estima pelo tamanho. */
function estimatePdfPages(base64: string): number {
  const buf = Buffer.from(base64, "base64");
  const matches = buf.toString("latin1").match(/\/Type\s*\/Page(?!s)/g);
  if (matches && matches.length > 0) return matches.length;
  return Math.max(1, Math.ceil(buf.length / 150_000));
}

const catalogRequestSchema = z.object({
  pdfBase64: z.string().min(100).max(6_000_000),
  salonName: z.string().max(140).optional(),
});

const catalogItemSchema = z.object({
  name: z.string().min(1).max(200),
  category: z.string().max(80).default("Geral"),
  price: z.coerce.number().min(0).max(1_000_000).default(0),
  type: z.enum(["service", "product"]).catch("service"),
  priceType: z.enum(["fixed", "from", "variable"]).catch("fixed"),
  durationMinutes: z.coerce.number().int().min(0).max(1440).catch(0),
  description: z.string().max(400).optional(),
});
const catalogResultSchema = z.object({ items: z.array(catalogItemSchema).max(500) });

router.post("/parse-catalog-pdf", aiLimiter, async (req: Request, res: Response) => {
  try {
    const caller = await resolveLumiCaller(req, new Set(["owner", "admin", "manager"]));
    const parsed = catalogRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Envie um PDF válido de até cerca de 5 MB." });
    }
    const data = parsed.data.pdfBase64.split(",").pop() || "";
    const pages = estimatePdfPages(data);
    if (pages > MAX_CATALOG_PDF_PAGES) {
      return res.status(413).json({
        error: `O PDF tem cerca de ${pages} páginas. Envie no máximo ${MAX_CATALOG_PDF_PAGES} páginas por vez (divida o arquivo).`,
      });
    }
    const salonName = parsed.data.salonName || String(caller.salonData.name || "Salão");

    const result = await runLumi({
      salonId: caller.salonId,
      uid: caller.uid,
      feature: "catalog_pdf",
      estimatedInputTokens: Math.max(5_000, pages * TOKENS_PER_PDF_PAGE),
      system: `${LUMI_VOICE}
Sua tarefa é extrair itens de catálogos e tabelas de preço. Responda SOMENTE com JSON válido.`,
      messages: [
        {
          role: "user",
          content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data } },
            {
              type: "text",
              text: `Extraia TODOS os serviços e produtos do catálogo do estabelecimento "${salonName}".
Responda apenas com JSON no formato:
{"items":[{"name":"","category":"","price":0,"type":"service|product","priceType":"fixed|from|variable","durationMinutes":0,"description":""}]}
Regras:
- price: número em reais. Sob consulta ou ausente = 0. Faixa de preço = menor valor e priceType "from".
- priceType: "from" se houver "a partir de"; "variable" se não houver preço; senão "fixed".
- type: "service" para serviço prestado, "product" para produto de revenda.
- durationMinutes: só para serviços, e apenas se constar no PDF; caso contrário 0. Produtos sempre 0.
- category: categoria curta em português (ex.: Cabelo, Unhas, Estética, Produtos).
- description: uma frase curta, só com o que estiver no PDF; se não houver, deixe vazio.`,
            },
          ],
        },
      ],
    });

    const items = catalogResultSchema.parse(extractJson(result.text)).items;
    return res.json({ items, creditsCharged: result.creditsCharged, creditsBalance: result.balanceAfter });
  } catch (err) {
    if (sendAccessError(res, err)) return;
    if (err instanceof z.ZodError || (err instanceof Error && err.message.includes("JSON"))) {
      return res.status(502).json({ error: "A Lumi não conseguiu ler este PDF. Tente um arquivo com texto selecionável." });
    }
    const { status, body } = lumiErrorResponse(err);
    return res.status(status).json(body);
  }
});

// =====================================================
// Resumo executivo diário (dashboard)
// =====================================================

const dailyInsightSchema = z.object({
  executiveSummary: z.string().min(1).max(600),
  status: z.enum(["optimal", "attention", "critical"]).catch("attention"),
  statusLabel: z.string().max(80),
  goalsDiagnosis: z.object({ analysis: z.string().max(600), paceDescription: z.string().max(300) }),
  pendencies: z
    .array(
      z.object({
        id: z.string().max(60),
        category: z.enum(["appointments", "checklists", "financial", "team"]).catch("team"),
        priority: z.enum(["high", "medium", "low"]).catch("medium"),
        title: z.string().max(140),
        description: z.string().max(400),
        actionLabel: z.string().max(40),
        actionUrl: z.string().max(120),
      })
    )
    .max(6),
  financialAlerts: z
    .array(
      z.object({
        id: z.string().max(60),
        type: z.enum(["positive", "warning", "danger", "info"]).catch("info"),
        title: z.string().max(140),
        description: z.string().max(400),
        highlight: z.string().max(60).optional(),
      })
    )
    .max(6),
  strategicTip: z.string().max(500),
});

const ALLOWED_ACTION_URLS = new Set([
  "/dashboard/agendamentos",
  "/dashboard/checklist",
  "/dashboard/clientes",
  "/dashboard/financeiro",
  "/dashboard/equipe",
  "/dashboard/metas",
]);

router.post("/lumiere-insights/daily", aiLimiter, async (req: Request, res: Response) => {
  let caller;
  try {
    caller = await resolveLumiCaller(req, LUMI_USAGE_ROLES, req.body?.salonId);
  } catch (err) {
    if (sendAccessError(res, err)) return;
    return res.status(500).json({ error: "Falha ao validar acesso." });
  }

  try {
    const { date, clientMetrics, forceRefresh } = req.body || {};
    const salonId = caller.salonId;
    const todayStr = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().substring(0, 10);
    const currentMonthStr = todayStr.substring(0, 7);
    const [yy, mm, dd] = todayStr.split("-").map(Number);
    const daysInMonth = new Date(yy, mm, 0).getDate();
    const currentDay = dd;
    const adminDb = getAdminDb();
    const savedRef = adminDb.doc(`salons/${salonId}/lumiInsights/${todayStr}`);

    // 1. Análise com IA já gerada hoje: devolve sem cobrar de novo.
    if (!forceRefresh) {
      const saved = await savedRef.get();
      if (saved.exists) return res.json(saved.data());
    }

    const salonName = String(caller.salonData.name || "Nosso Salão");
    const businessType = String(caller.salonData.businessType || "Salão de Beleza");
    const metrics = (clientMetrics && typeof clientMetrics === "object" ? clientMetrics : {}) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

    let monthlyTarget = num(metrics.monthlyGoal);
    let monthlyAchieved = num(metrics.monthRevenue);
    let todayTarget = num(metrics.dailyGoal);
    let todayAchieved = num(metrics.todayRevenue);
    let scheduledCount = num(metrics.scheduledAppointments);
    let completedCount = num(metrics.completedAppointments);
    let pendingCount = num(metrics.pendingAppointments);
    let checklistRunsCount = num(metrics.checklistRunsCount);
    let expensesToday = num(metrics.expensesToday);

    try {
      const salonRef = adminDb.collection("salons").doc(salonId);
      if (!monthlyTarget) {
        const goalsSnap = await salonRef.collection("goals").where("month", "==", currentMonthStr).get();
        goalsSnap.forEach((doc) => {
          const g = doc.data();
          monthlyTarget += Number(g.targetAmount || g.targetValue || 0);
          monthlyAchieved += Number(g.currentAmount || g.currentValue || 0);
        });
      }
      if (scheduledCount === 0 && completedCount === 0 && pendingCount === 0) {
        const appointmentsSnap = await salonRef.collection("appointments").where("date", "==", todayStr).get();
        appointmentsSnap.forEach((doc) => {
          const appt = doc.data();
          const price = Number(appt.price || 0);
          if (appt.status === "completed") {
            completedCount++;
            if (!metrics.todayRevenue) todayAchieved += price;
          } else if (appt.status === "scheduled" || appt.status === "pending") {
            pendingCount++;
            scheduledCount++;
          } else if (appt.status === "confirmed") {
            scheduledCount++;
          }
        });
      }
      if (expensesToday === 0) {
        const finSnap = await salonRef.collection("financialTransactions").where("date", "==", todayStr).get();
        finSnap.forEach((doc) => {
          const t = doc.data();
          const amount = Number(t.amount || 0);
          if (t.type === "expense") expensesToday += amount;
          else if (t.type === "revenue" && !metrics.todayRevenue) todayAchieved += amount;
        });
      }
      if (checklistRunsCount === 0) {
        const checklistSnap = await salonRef.collection("checklistRuns").where("date", "==", todayStr).get();
        checklistRunsCount = checklistSnap.size;
      }
    } catch {
      // Falha não impeditiva: segue com os dados enviados pelo painel.
    }

    if (!todayTarget) todayTarget = monthlyTarget > 0 ? Math.round(monthlyTarget / daysInMonth) : 1000;
    if (!monthlyTarget) monthlyTarget = todayTarget * daysInMonth;
    const progressPct = todayTarget > 0 ? Math.min(Math.round((todayAchieved / todayTarget) * 100), 250) : 0;
    const monthlyProgressPct = monthlyTarget > 0 ? Math.min(Math.round((monthlyAchieved / monthlyTarget) * 100), 200) : 0;
    const netCashToday = todayAchieved - expensesToday;

    const baseData = {
      salonName,
      todayTarget,
      todayAchieved,
      progressPct,
      monthlyTarget,
      monthlyAchieved,
      monthlyProgressPct,
      scheduledCount,
      completedCount,
      pendingCount,
      checklistRunsCount,
      expensesToday,
      netCashToday,
    };
    const goals = { todayTarget, todayAchieved, progressPct, monthlyTarget, monthlyAchieved, monthlyProgressPct };

    const heuristicPayload = (notice?: string) => ({
      ...buildHeuristicDailyInsights(baseData),
      isAiGenerated: false,
      engine: "Análise básica (gratuita)",
      generatedAt: new Date().toISOString(),
      ...(notice ? { notice } : {}),
    });

    // 2. Sem pedido explícito, entrega a análise básica gratuita (não gasta créditos ao abrir o painel).
    if (!forceRefresh) {
      return res.json({ ...heuristicPayload(), canUseAi: true });
    }

    // 3. Pedido explícito: usa a IA e cobra da carteira.
    try {
      const brl = (v: number) => `R$ ${v.toLocaleString("pt-BR")}`;
      const result = await runLumi({
        salonId,
        uid: caller.uid,
        feature: "daily_insights",
        system: `${LUMI_VOICE}
Gere o resumo executivo do dia do salão. Responda SOMENTE com JSON válido.`,
        messages: [
          {
            role: "user",
            content: `Indicadores de hoje (${todayStr}) do "${salonName}" (${businessType}):
- Meta diária: ${brl(todayAchieved)} de ${brl(todayTarget)} (${progressPct}%).
- Meta mensal: ${brl(monthlyAchieved)} de ${brl(monthlyTarget)} (${monthlyProgressPct}%, dia ${currentDay}/${daysInMonth}).
- Agendamentos: ${scheduledCount} agendados/confirmados, ${completedCount} concluídos, ${pendingCount} pendentes.
- Checklists concluídos hoje: ${checklistRunsCount}.
- Financeiro hoje: receitas ${brl(todayAchieved)}, despesas ${brl(expensesToday)}, saldo ${brl(netCashToday)}.

Responda com este JSON (até 4 pendências e 3 alertas):
{"executiveSummary":"1-2 frases","status":"optimal|attention|critical","statusLabel":"frase curta",
"goalsDiagnosis":{"analysis":"1-2 frases","paceDescription":"1 frase"},
"pendencies":[{"id":"","category":"appointments|checklists|financial|team","priority":"high|medium|low","title":"","description":"","actionLabel":"","actionUrl":"${[...ALLOWED_ACTION_URLS].join("|")}"}],
"financialAlerts":[{"id":"","type":"positive|warning|danger|info","title":"","description":"","highlight":""}],
"strategicTip":"1 dica prática para hoje"}`,
          },
        ],
      });

      const ai = dailyInsightSchema.parse(extractJson(result.text));
      ai.pendencies = ai.pendencies.map((p) => ({
        ...p,
        actionUrl: ALLOWED_ACTION_URLS.has(p.actionUrl) ? p.actionUrl : "/dashboard",
      }));
      const payload = {
        ...ai,
        goals,
        isAiGenerated: true,
        engine: "Lumi IA",
        generatedAt: new Date().toISOString(),
        creditsCharged: result.creditsCharged,
        creditsBalance: result.balanceAfter,
      };
      await savedRef.set({ ...payload, savedAt: Date.now() }).catch(() => undefined);
      return res.json(payload);
    } catch (err) {
      const notice = noticeFor(err) || "A Lumi não conseguiu gerar a análise agora: mostrando a versão básica.";
      if (!(err instanceof InsufficientCreditsError) && !(err instanceof MonthlyLimitError)) console.error("[Lumi daily]", err);
      return res.json(heuristicPayload(notice));
    }
  } catch (err) {
    console.error("Erro ao gerar Lumière Daily Insights:", err);
    return res.status(500).json({ error: "Falha ao processar os insights diários." });
  }
});

// =====================================================
// Texto de campanha (WhatsApp)
// =====================================================

router.post("/campaign-copy", aiLimiter, async (req: Request, res: Response) => {
  let caller;
  try {
    caller = await resolveLumiCaller(req, LUMI_USAGE_ROLES);
  } catch (err) {
    if (sendAccessError(res, err)) return;
    return res.status(500).json({ error: "Falha ao validar acesso." });
  }
  const parsed = campaignCopySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Parâmetros inválidos para geração de mensagem." });
  }
  const input = parsed.data;

  try {
    const result = await runLumi({
      salonId: caller.salonId,
      uid: caller.uid,
      feature: "campaign_copy",
      temperature: 0.8,
      system: LUMI_VOICE,
      messages: [
        {
          role: "user",
          content: `Crie UMA mensagem curta para WhatsApp do salão "${input.salonName}".
Objetivo da campanha: ${input.campaignType}.
Tom de voz: ${input.tone}.
${input.promoServiceName ? `Serviço em destaque: ${input.promoServiceName}.` : ""}
${input.promoDiscountLabel ? `Benefício/condição: ${input.promoDiscountLabel}.` : ""}
${input.customGoal ? `Contexto do gestor: ${input.customGoal}.` : ""}
Regras:
- Use as variáveis literais {cliente} e {salao} (e {servico}, {data}, {hora} quando fizer sentido).
- Máximo 280 caracteres, sem aspas externas, sem hashtags, sem parecer spam.
- Responda só com o texto final da mensagem.`,
        },
      ],
    });
    const template = result.text.replace(/^["“]|["”]$/g, "").trim();
    return res.json({
      template: template || buildHeuristicCampaignCopy(input),
      isAiGenerated: Boolean(template),
      creditsCharged: result.creditsCharged,
      creditsBalance: result.balanceAfter,
    });
  } catch (err) {
    return res.json({
      template: buildHeuristicCampaignCopy(input),
      isAiGenerated: false,
      notice: noticeFor(err) || "A Lumi não respondeu agora: usando um modelo pronto.",
    });
  }
});

// =====================================================
// Diagnóstico de relatório
// =====================================================

router.post("/report-diagnosis", aiLimiter, async (req: Request, res: Response) => {
  let caller;
  try {
    caller = await resolveLumiCaller(req, new Set(["owner", "admin", "manager"]));
  } catch (err) {
    if (sendAccessError(res, err)) return;
    return res.status(500).json({ error: "Falha ao validar acesso." });
  }
  const parsed = reportDiagnosisSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Dados de relatório inválidos." });
  }
  const d = parsed.data;
  const cancelRate =
    d.completedCount + d.canceledOrNoShowCount > 0
      ? Math.round((d.canceledOrNoShowCount / (d.completedCount + d.canceledOrNoShowCount)) * 100)
      : 0;
  const money = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2 });

  const heuristicSummary = [
    `No período (${d.periodLabel}), foram concluídos ${d.completedCount} atendimentos para ${d.uniqueClientsCount} clientes únicos, somando R$ ${money(d.totalRevenue)} com ticket médio de R$ ${money(d.averageTicket)}.`,
    cancelRate >= 15
      ? `A taxa combinada de cancelamentos e faltas atingiu ${cancelRate}% (${d.canceledOrNoShowCount} ocorrências): vale reforçar a confirmação 24h antes.`
      : `A taxa de cancelamentos e faltas ficou em ${cancelRate}% (${d.canceledOrNoShowCount} registros).`,
    d.peakSlotLabel
      ? `O maior pico de demanda ocorreu em ${d.peakSlotLabel}${d.topServiceName ? `, puxado por ${d.topServiceName}` : ""}. Use horários vizinhos mais livres para campanhas direcionadas.`
      : `Use o Mapa de Calor para identificar janelas ociosas e criar campanhas de preenchimento de agenda.`,
  ].join(" ");

  try {
    const result = await runLumi({
      salonId: caller.salonId,
      uid: caller.uid,
      feature: "report_diagnosis",
      system: LUMI_VOICE,
      messages: [
        {
          role: "user",
          content: `Números reais do período (${d.periodLabel}) do negócio "${d.salonName}":
- Faturamento: R$ ${d.totalRevenue.toFixed(2)}
- Atendimentos concluídos: ${d.completedCount}
- Clientes únicos: ${d.uniqueClientsCount}
- Cancelamentos + faltas: ${d.canceledOrNoShowCount} (${cancelRate}%)
- Ticket médio: R$ ${d.averageTicket.toFixed(2)}
- Profissional destaque: ${d.topProfessionalName || "N/A"}
- Serviço mais rentável: ${d.topServiceName || "N/A"}
- Horário de pico: ${d.peakSlotLabel || "N/A"}
- Variação vs período anterior: ${d.revenueDeltaPct !== null && d.revenueDeltaPct !== undefined ? `${d.revenueDeltaPct}%` : "não comparada"}

Escreva exatamente 3 frases curtas, sem saudação e sem markdown: 1) leitura financeira, 2) risco de agenda/retenção, 3) ação prática imediata.`,
        },
      ],
    });
    return res.json({
      diagnosis: result.text || heuristicSummary,
      isAiGenerated: Boolean(result.text),
      creditsCharged: result.creditsCharged,
      creditsBalance: result.balanceAfter,
    });
  } catch (err) {
    return res.json({
      diagnosis: heuristicSummary,
      isAiGenerated: false,
      notice: noticeFor(err) || "A Lumi não respondeu agora: mostrando a análise básica.",
    });
  }
});

export { router as aiRoutes };
