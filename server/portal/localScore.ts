/**
 * Relatório LocalScore no Portal do Cliente.
 *
 * O PDF do LocalScore tem um "Plano de Ação Comercial" com "Serviço para oferecer" em cada item:
 * é material de venda da agência e NUNCA vai para o cliente. Só guardamos dados do perfil e
 * recomendações escritas para o dono do negócio.
 */

export type LocalScoreSeverity = "critical" | "important" | "opportunity";

export interface LocalScoreMetrics {
  reportDate: string; // YYYY-MM-DD
  profileName: string;
  category: string;
  score: number; // 0–100
  scoreLabel: string; // Crítico | Fraco | Razoável | Bom | Excelente
  pillars: {
    reputation: number;
    optimization: number;
    media: number;
    registry: number;
  };
  reviews: {
    count: number;
    rating: number;
    lastReviewDays: number | null;
    respondedCount: number | null;
    respondedOf: number | null;
    recommendedCount: number | null;
  };
  media: {
    photos: number;
    videos: number;
    lastOwnerPhotoDays: number | null;
    recommendedPhotos: number | null;
  };
  competition: {
    radiusKm: number | null;
    position: number | null;
    total: number | null;
    segmentAverageReviews: number | null;
    leaderReviews: number | null;
    competitors: Array<{ position: number; name: string; rating: number | null; reviews: number }>;
  } | null;
  geogrid: {
    keyword: string;
    top3Percentage: number | null;
    coverage: string;
    averagePosition: number | null;
    scanDate: string;
  } | null;
  recommendations: Array<{
    severity: LocalScoreSeverity;
    title: string;
    why: string;
    steps: string[];
  }>;
  /** A agência decide se o cliente vê os nomes dos concorrentes ou só a posição. */
  showCompetitorNames: boolean;
}

export const SCORE_LABELS = ["Crítico", "Fraco", "Razoável", "Bom", "Excelente"] as const;

export function scoreLabelFor(score: number): string {
  if (score >= 85) return "Excelente";
  if (score >= 70) return "Bom";
  if (score >= 55) return "Razoável";
  if (score >= 40) return "Fraco";
  return "Crítico";
}

const MAX_TEXT = 400;
const MAX_NAME = 160;

function num(value: any, { min = 0, max = Number.MAX_SAFE_INTEGER, decimals = 0 } = {}): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(",", ".").replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(parsed)) return null;
  const clamped = Math.min(max, Math.max(min, parsed));
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

function text(value: any, max = MAX_TEXT): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function isoDate(value: any): string {
  const raw = text(value, 40);
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return "";
}

// Frases de venda que não podem chegar ao cliente
const SALES_PATTERN = /servi[çc]o para oferecer|argumento de venda|oportunidades? de venda|plano de a[çc][ãa]o comercial/i;

/** Valida e limpa os dados vindos da IA ou do formulário da agência. */
export function sanitizeLocalScoreMetrics(input: any): LocalScoreMetrics {
  const src = input && typeof input === "object" ? input : {};
  const score = num(src.score, { max: 100 }) ?? 0;
  const pillars = src.pillars || {};
  const reviews = src.reviews || {};
  const media = src.media || {};
  const competition = src.competition || null;
  const geogrid = src.geogrid || null;

  const competitors = Array.isArray(competition?.competitors)
    ? competition.competitors
        .map((c: any) => ({
          position: num(c?.position, { min: 1, max: 1000 }) ?? 0,
          name: text(c?.name, MAX_NAME),
          rating: num(c?.rating, { max: 5, decimals: 1 }),
          reviews: num(c?.reviews) ?? 0,
        }))
        .filter((c: any) => c.name && c.position > 0)
        .slice(0, 15)
    : [];

  const recommendations = Array.isArray(src.recommendations)
    ? src.recommendations
        .map((r: any) => ({
          severity: (["critical", "important", "opportunity"].includes(r?.severity) ? r.severity : "opportunity") as LocalScoreSeverity,
          title: text(r?.title, 200),
          why: text(r?.why),
          steps: Array.isArray(r?.steps) ? r.steps.map((s: any) => text(s, 240)).filter(Boolean).slice(0, 6) : [],
        }))
        .map((r: any) => ({ ...r, steps: r.steps.filter((s: string) => !SALES_PATTERN.test(s)) }))
        .filter((r: any) => r.title && !SALES_PATTERN.test(r.title) && !SALES_PATTERN.test(r.why))
        .slice(0, 10)
    : [];

  const hasCompetition = competition && (competition.position != null || competitors.length > 0);
  const hasGeogrid = geogrid && text(geogrid.keyword);

  return {
    reportDate: isoDate(src.reportDate),
    profileName: text(src.profileName, MAX_NAME),
    category: text(src.category, MAX_NAME),
    score,
    scoreLabel: SCORE_LABELS.includes(src.scoreLabel) ? src.scoreLabel : scoreLabelFor(score),
    pillars: {
      reputation: num(pillars.reputation, { max: 100 }) ?? 0,
      optimization: num(pillars.optimization, { max: 100 }) ?? 0,
      media: num(pillars.media, { max: 100 }) ?? 0,
      registry: num(pillars.registry, { max: 100 }) ?? 0,
    },
    reviews: {
      count: num(reviews.count) ?? 0,
      rating: num(reviews.rating, { max: 5, decimals: 1 }) ?? 0,
      lastReviewDays: num(reviews.lastReviewDays, { max: 100000 }),
      respondedCount: num(reviews.respondedCount),
      respondedOf: num(reviews.respondedOf),
      recommendedCount: num(reviews.recommendedCount),
    },
    media: {
      photos: num(media.photos) ?? 0,
      videos: num(media.videos) ?? 0,
      lastOwnerPhotoDays: num(media.lastOwnerPhotoDays, { max: 100000 }),
      recommendedPhotos: num(media.recommendedPhotos),
    },
    competition: hasCompetition
      ? {
          radiusKm: num(competition.radiusKm, { max: 500, decimals: 1 }),
          position: num(competition.position, { min: 1, max: 1000 }),
          total: num(competition.total, { min: 1, max: 1000 }),
          segmentAverageReviews: num(competition.segmentAverageReviews),
          leaderReviews: num(competition.leaderReviews),
          competitors,
        }
      : null,
    geogrid: hasGeogrid
      ? {
          keyword: text(geogrid.keyword, 120),
          top3Percentage: num(geogrid.top3Percentage, { max: 100 }),
          coverage: text(geogrid.coverage, 20),
          averagePosition: num(geogrid.averagePosition, { min: 1, max: 20, decimals: 1 }),
          scanDate: isoDate(geogrid.scanDate),
        }
      : null,
    recommendations,
    showCompetitorNames: src.showCompetitorNames !== false,
  };
}

export const LOCAL_SCORE_PROMPT = `Você vai ler um relatório do LocalScore (localscore.com.br) sobre um Perfil da Empresa no Google.
Extraia SOMENTE números e fatos que estão escritos no documento. Não invente nada: se um dado não aparecer, use null.

O documento tem uma seção "Plano de Ação Comercial" com "SERVIÇO PARA OFERECER" em cada item. Isso é material de venda
da agência e NÃO pode aparecer no resultado. Nas recomendações, use apenas o problema ("POR QUE ISSO IMPORTA") e os passos
("COMO CORRIGIR"), escritos para o dono do negócio, em português do Brasil, sem mencionar serviços, venda ou agência.

Retorne ESTRITAMENTE um JSON (sem markdown) neste formato:
{
  "reportDate": "YYYY-MM-DD (data da avaliação)",
  "profileName": string,
  "category": string,
  "score": number (nota geral 0-100),
  "scoreLabel": "Crítico" | "Fraco" | "Razoável" | "Bom" | "Excelente",
  "pillars": { "reputation": number, "optimization": number, "media": number, "registry": number },
  "reviews": {
    "count": number, "rating": number,
    "lastReviewDays": number | null (dias desde a última avaliação),
    "respondedCount": number | null, "respondedOf": number | null,
    "recommendedCount": number | null (volume recomendado de avaliações)
  },
  "media": { "photos": number, "videos": number, "lastOwnerPhotoDays": number | null, "recommendedPhotos": number | null },
  "competition": {
    "radiusKm": number | null, "position": number | null, "total": number | null,
    "segmentAverageReviews": number | null, "leaderReviews": number | null,
    "competitors": [ { "position": number, "name": string, "rating": number | null, "reviews": number } ]
  } | null,
  "geogrid": {
    "keyword": string, "top3Percentage": number | null (SoLV em %),
    "coverage": string (ex: "9/9"), "averagePosition": number | null (ARP), "scanDate": "YYYY-MM-DD"
  } | null,
  "recommendations": [
    { "severity": "critical" | "important" | "opportunity", "title": string, "why": string, "steps": [string] }
  ]
}

Mapeamento dos pilares: Reputação → reputation, Otimização → optimization, Mídia → media, Saúde Cadastral → registry.
Em "recommendations", mantenha a classificação do documento (CRÍTICOS → critical, IMPORTANTES → important, OPORTUNIDADES → opportunity).`;
