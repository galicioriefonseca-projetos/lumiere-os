/**
 * Pesquisa de Satisfação + Briefing do cliente da agência.
 * Compartilhado entre o servidor (validação) e as telas (formulário e análise).
 */

export type SurveyQuestionType = 'nps' | 'rating' | 'single' | 'multi' | 'text' | 'testimonial';

export interface SurveyQuestion {
  id: string;
  type: SurveyQuestionType;
  title: string;
  help?: string;
  required?: boolean;
  options?: string[];
  /** Para "rating": cada item recebe de 1 a 5 estrelas. */
  items?: { id: string; label: string }[];
  section: 'satisfaction' | 'briefing' | 'growth';
}

export interface SurveyTestimonialAnswer {
  text: string;
  allowPublic: boolean;
}

export type SurveyAnswerValue = number | string | string[] | Record<string, number> | SurveyTestimonialAnswer;
export type SurveyAnswers = Record<string, SurveyAnswerValue>;

export interface ClientSurvey {
  id: string;
  salonId: string;
  clientId: string;
  clientName: string;
  clientEmail?: string;
  title: string;
  intro: string;
  questions: SurveyQuestion[];
  templateVersion: number;
  status: 'pending' | 'answered' | 'canceled';
  sentAt: number;
  sentBy?: string;
  answeredAt?: number | null;
  answeredByEmail?: string;
  answers?: SurveyAnswers | null;
  /** Resumo calculado no envio da resposta (para listar e somar sem reler tudo). */
  summary?: SurveySummary | null;
  createdAt: number;
  updatedAt: number;
}

export interface SurveySummary {
  nps: number | null;
  npsGroup: 'promoter' | 'passive' | 'detractor' | null;
  ratingAvg: number | null;
  ratings: Record<string, number>;
  priorities: string[];
  interests: string[];
  improve: string;
  valued: string;
  testimonial: SurveyTestimonialAnswer | null;
}

export const SURVEY_TEMPLATE_VERSION = 1;

export const DEFAULT_SURVEY_QUESTIONS: SurveyQuestion[] = [
  {
    id: 'nps',
    type: 'nps',
    section: 'satisfaction',
    required: true,
    title: 'De 0 a 10, o quanto você indicaria o nosso trabalho para um amigo ou outro empresário?',
    help: '0 = não indicaria de jeito nenhum · 10 = indicaria com certeza',
  },
  {
    id: 'ratings',
    type: 'rating',
    section: 'satisfaction',
    required: true,
    title: 'Como você avalia cada parte do nosso trabalho?',
    help: 'Toque nas estrelas: 1 = muito ruim · 5 = excelente',
    items: [
      { id: 'results', label: 'Resultados no Google' },
      { id: 'communication', label: 'Atendimento e comunicação' },
      { id: 'deadlines', label: 'Cumprimento de prazos' },
      { id: 'reports', label: 'Clareza dos relatórios' },
      { id: 'value', label: 'Custo-benefício' },
    ],
  },
  {
    id: 'perceived',
    type: 'multi',
    section: 'satisfaction',
    title: 'O que você já percebeu de diferença desde que começamos?',
    help: 'Marque quantas quiser',
    options: [
      'Mais ligações e mensagens',
      'Mais clientes chegando pelo Google',
      'Mais avaliações no Google',
      'Perfil mais bonito e profissional',
      'Mais gente me encontrando na região',
      'Ainda não percebi diferença',
    ],
  },
  {
    id: 'valued',
    type: 'text',
    section: 'satisfaction',
    title: 'O que você mais valoriza no nosso trabalho?',
  },
  {
    id: 'improve',
    type: 'text',
    section: 'satisfaction',
    title: 'O que podemos fazer melhor?',
    help: 'Pode ser bem sincero(a): é assim que a gente melhora.',
  },
  {
    id: 'priority',
    type: 'single',
    section: 'briefing',
    required: true,
    title: 'Qual é a sua prioridade para os próximos meses?',
    options: [
      'Atrair mais clientes novos',
      'Fazer quem já é cliente voltar mais',
      'Divulgar um serviço ou produto novo',
      'Ter mais e melhores avaliações',
      'Aparecer nas respostas das IAs (ChatGPT, Gemini)',
      'Outra',
    ],
  },
  {
    id: 'goals',
    type: 'text',
    section: 'briefing',
    title: 'Tem alguma meta, data importante ou novidade chegando que a gente precisa saber?',
    help: 'Ex.: inauguração, promoção, novo serviço, mudança de endereço, época de mais movimento.',
  },
  {
    id: 'interests',
    type: 'multi',
    section: 'growth',
    title: 'Algum destes serviços te ajudaria agora?',
    help: 'Só para sabermos. Não é compromisso.',
    options: [
      'Site profissional',
      'Instagram e conteúdo',
      'Anúncios no Google ou Meta',
      'Sistema de gestão e agenda (LumièreOS)',
      'Fotos e vídeos profissionais',
      'Nenhum por enquanto',
    ],
  },
  {
    id: 'testimonial',
    type: 'testimonial',
    section: 'growth',
    title: 'Quer deixar um depoimento sobre a nossa parceria?',
    help: 'Opcional. Se autorizar, podemos mostrar o seu depoimento (com o nome da sua empresa) na nossa divulgação.',
  },
];

export const DEFAULT_SURVEY_TITLE = 'Pesquisa de satisfação';
export const defaultSurveyIntro = (agencyName: string) =>
  `Leva uns 2 minutos. Suas respostas vão direto para a equipe da ${agencyName} e nos ajudam a fazer um trabalho cada vez melhor para você.`;

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function cleanText(v: unknown, max = 2000): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** Valida e limpa as respostas contra as perguntas da pesquisa. Devolve erro legível ou as respostas limpas. */
export function sanitizeSurveyAnswers(
  questions: SurveyQuestion[],
  raw: unknown
): { ok: true; answers: SurveyAnswers } | { ok: false; error: string } {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const answers: SurveyAnswers = {};
  for (const q of questions) {
    const v = input[q.id];
    switch (q.type) {
      case 'nps': {
        const n = typeof v === 'string' ? Number(v) : v;
        if (isNum(n) && n >= 0 && n <= 10) answers[q.id] = Math.round(n);
        break;
      }
      case 'rating': {
        const obj = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
        const out: Record<string, number> = {};
        for (const item of q.items || []) {
          const n = obj[item.id];
          if (isNum(n) && n >= 1 && n <= 5) out[item.id] = Math.round(n);
        }
        if (Object.keys(out).length) answers[q.id] = out;
        if (q.required && Object.keys(out).length < (q.items || []).length) {
          return { ok: false, error: `Responda todos os itens de: ${q.title}` };
        }
        continue;
      }
      case 'single': {
        const s = cleanText(v, 200);
        if (s && (q.options || []).includes(s)) answers[q.id] = s;
        break;
      }
      case 'multi': {
        const arr = Array.isArray(v) ? v.map((x) => cleanText(x, 200)).filter((x) => (q.options || []).includes(x)) : [];
        if (arr.length) answers[q.id] = Array.from(new Set(arr));
        break;
      }
      case 'text': {
        const s = cleanText(v);
        if (s) answers[q.id] = s;
        break;
      }
      case 'testimonial': {
        const obj = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
        const text = cleanText(obj.text, 1200);
        if (text) answers[q.id] = { text, allowPublic: obj.allowPublic === true };
        break;
      }
    }
    if (q.required && answers[q.id] === undefined) {
      return { ok: false, error: `Responda: ${q.title}` };
    }
  }
  return { ok: true, answers };
}

export function npsGroup(score: number | null | undefined): SurveySummary['npsGroup'] {
  if (!isNum(score)) return null;
  if (score >= 9) return 'promoter';
  if (score >= 7) return 'passive';
  return 'detractor';
}

export function summarizeSurvey(questions: SurveyQuestion[], answers: SurveyAnswers): SurveySummary {
  const byType = (t: SurveyQuestionType) => questions.find((q) => q.type === t);
  const npsQ = byType('nps');
  const nps = npsQ && isNum(answers[npsQ.id]) ? (answers[npsQ.id] as number) : null;
  const ratingQ = byType('rating');
  const ratings = (ratingQ && (answers[ratingQ.id] as Record<string, number>)) || {};
  const ratingVals = Object.values(ratings).filter(isNum);
  const testimonialQ = byType('testimonial');
  const t = testimonialQ ? (answers[testimonialQ.id] as SurveyTestimonialAnswer | undefined) : undefined;
  const asList = (id: string) => {
    const v = answers[id];
    return Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [];
  };
  return {
    nps,
    npsGroup: npsGroup(nps),
    ratingAvg: ratingVals.length ? Number((ratingVals.reduce((s, v) => s + v, 0) / ratingVals.length).toFixed(1)) : null,
    ratings,
    priorities: asList('priority'),
    interests: asList('interests').filter((x) => x !== 'Nenhum por enquanto'),
    improve: typeof answers.improve === 'string' ? answers.improve : '',
    valued: typeof answers.valued === 'string' ? answers.valued : '',
    testimonial: t && t.text ? t : null,
  };
}

export interface SurveyOverview {
  answeredCount: number;
  pendingCount: number;
  /** NPS clássico: % promotores − % detratores (de −100 a 100). Usa a resposta mais recente de cada cliente. */
  nps: number | null;
  promoters: number;
  passives: number;
  detractors: number;
  ratingAverages: { id: string; label: string; avg: number; count: number }[];
  interestCounts: { label: string; count: number; clients: string[] }[];
  testimonials: { clientName: string; text: string; nps: number | null; answeredAt: number }[];
  /** Clientes cuja resposta mais recente pede atenção (nota até 6). */
  alerts: { surveyId: string; clientName: string; nps: number; improve: string; answeredAt: number }[];
}

export function buildSurveyOverview(surveys: ClientSurvey[]): SurveyOverview {
  const answered = surveys.filter((s) => s.status === 'answered' && s.summary).sort((a, b) => (b.answeredAt || 0) - (a.answeredAt || 0));
  const latestByClient = new Map<string, ClientSurvey>();
  for (const s of answered) if (!latestByClient.has(s.clientId)) latestByClient.set(s.clientId, s);
  const latest = [...latestByClient.values()];

  let promoters = 0;
  let passives = 0;
  let detractors = 0;
  for (const s of latest) {
    const g = s.summary?.npsGroup;
    if (g === 'promoter') promoters += 1;
    else if (g === 'passive') passives += 1;
    else if (g === 'detractor') detractors += 1;
  }
  const npsTotal = promoters + passives + detractors;

  const ratingDefs = DEFAULT_SURVEY_QUESTIONS.find((q) => q.type === 'rating')?.items || [];
  const ratingAverages = ratingDefs
    .map((item) => {
      const vals = latest.map((s) => s.summary?.ratings?.[item.id]).filter(isNum);
      return { id: item.id, label: item.label, avg: vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)) : 0, count: vals.length };
    })
    .filter((r) => r.count > 0);

  const interestMap = new Map<string, Set<string>>();
  for (const s of latest) for (const i of s.summary?.interests || []) {
    if (!interestMap.has(i)) interestMap.set(i, new Set());
    interestMap.get(i)!.add(s.clientName);
  }

  return {
    answeredCount: answered.length,
    pendingCount: surveys.filter((s) => s.status === 'pending').length,
    nps: npsTotal ? Math.round(((promoters - detractors) / npsTotal) * 100) : null,
    promoters,
    passives,
    detractors,
    ratingAverages,
    interestCounts: [...interestMap.entries()]
      .map(([label, set]) => ({ label, count: set.size, clients: [...set] }))
      .sort((a, b) => b.count - a.count),
    testimonials: answered
      .filter((s) => s.summary?.testimonial?.allowPublic && s.summary.testimonial.text)
      .map((s) => ({ clientName: s.clientName, text: s.summary!.testimonial!.text, nps: s.summary!.nps, answeredAt: s.answeredAt || 0 })),
    // Só a resposta mais recente de cada cliente: uma nota baixa antiga já superada não fica como alerta
    alerts: latest
      .filter((s) => isNum(s.summary?.nps) && (s.summary!.nps as number) <= 6)
      .map((s) => ({ surveyId: s.id, clientName: s.clientName, nps: s.summary!.nps as number, improve: s.summary!.improve, answeredAt: s.answeredAt || 0 })),
  };
}

/** Empresa que recebe a pesquisa, com o que a mensagem de WhatsApp precisa. */
export interface SurveyCompany {
  id: string;
  name: string;
  contactName?: string;
  phone?: string;
  inviteToken?: string;
  /** active = já criou o acesso ao portal; invited = convite esperando; none = sem convite */
  portalAccess?: 'active' | 'invited' | 'none';
}

/** Número no formato do WhatsApp (55 + DDD + número). Sem número: abre o WhatsApp para escolher o contato. */
export function waNumber(phone?: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  return digits.length >= 10 ? `55${digits}` : '';
}

/**
 * Mensagem da pesquisa para o WhatsApp. Quem já tem acesso vai direto para a pesquisa;
 * quem ainda não tem recebe o link de primeiro acesso (depois de criar, a pesquisa aparece no topo do portal).
 */
export function buildSurveyWhatsAppMessage(params: { company: SurveyCompany; agencyName: string; origin: string; reminder?: boolean }) {
  const { company, agencyName, origin, reminder } = params;
  const firstName = String(company.contactName || '').trim().split(/\s+/)[0] || '';
  const hello = firstName ? `Oi, ${firstName}! Tudo bem?` : 'Oi! Tudo bem?';
  const surveyLink = `${origin}/portal/pesquisa`;
  const opening = reminder
    ? `${hello} Passando para lembrar da nossa pesquisa rápida sobre o trabalho da ${agencyName} com a ${company.name}. 😊`
    : `${hello} Queremos ouvir você sobre o trabalho da ${agencyName} com a ${company.name}. 😊`;
  const body = 'São 2 minutinhos, uma pergunta por tela, pelo celular mesmo. Sua resposta vai direto para a nossa equipe e ajuda a gente a planejar os próximos meses com você.';
  if (company.portalAccess === 'active' || !company.inviteToken) {
    return `${opening}\n\n${body}\n\n👉 Responda aqui (entre com o seu e-mail de acesso):\n${surveyLink}\n\nObrigado pela parceria! 🙏`;
  }
  return `${opening}\n\n${body}\n\n1️⃣ Crie seu acesso à Área do Cliente (1 minuto, pode ser com sua conta Google):\n${origin}/portal/convite?token=${encodeURIComponent(company.inviteToken)}\n\n2️⃣ A pesquisa aparece logo no topo. Depois, é só entrar quando quiser em:\n${origin}/portal/entrar\n\nObrigado pela parceria! 🙏`;
}

