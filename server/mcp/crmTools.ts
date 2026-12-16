import { z } from "zod";
import type { Firestore } from "firebase-admin/firestore";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { formatBrazilPhoneE164 } from "../services/crmWebhookSync.js";

/**
 * Ferramentas de CRM expostas ao Claude pelo conector MCP.
 *
 * Todas trabalham em UM salão (o da chave). Nenhuma apaga dados: o conector só lê,
 * cria leads, muda etapa/campos e adiciona notas, sempre registrando no histórico.
 */

export const CONNECTOR_ACTOR_NAME = "Claude (conector)";

export const CRM_STAGES = [
  "new_lead",
  "awaiting_reply",
  "in_service",
  "interested",
  "scheduled",
  "proposal_sent",
  "won",
  "lost",
  "other",
] as const;
export type ConnectorStage = (typeof CRM_STAGES)[number];

export const CRM_ORIGINS = [
  "receptivo",
  "confirmacao",
  "marketing",
  "attendant",
  "prospecting",
  "referral",
  "instagram",
] as const;

const CLOSED_STAGES: ReadonlySet<string> = new Set(["won", "lost", "other"]);
const LEAD_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const isoDate = z
  .string()
  .regex(ISO_DATE_REGEX, "Use o formato AAAA-MM-DD.")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T12:00:00Z`)), "Data inválida.");
const leadId = z.string().regex(LEAD_ID_REGEX, "leadId inválido.");
const shortText = (max: number) => z.string().trim().max(max);

export const listLeadsShape = {
  stage: z.enum(CRM_STAGES).optional().describe("Filtra por etapa do funil."),
  search: shortText(80).optional().describe("Busca no nome, telefone, nicho ou cidade."),
  limit: z.number().int().min(1).max(200).default(50),
};

export const getLeadShape = {
  leadId: leadId.describe("Id do lead (campo id devolvido pelas outras ferramentas)."),
};

export const createLeadShape = {
  name: shortText(120).min(1).describe("Nome do negócio ou da pessoa."),
  phone: shortText(30).optional().describe("Telefone com DDD. Usado para evitar duplicados."),
  businessNiche: shortText(80).optional().describe("Nicho ou ramo, ex.: odontologia, lava-rápido."),
  city: shortText(80).optional(),
  stage: z.enum(CRM_STAGES).default("new_lead"),
  origin: z.enum(CRM_ORIGINS).default("prospecting"),
  nextFollowUpDate: isoDate.optional().describe("Próximo contato combinado (AAAA-MM-DD)."),
  estimatedValue: z.number().min(0).max(1_000_000).optional(),
  serviceInterest: shortText(200).optional().describe("Serviço de interesse ou proposta."),
  note: shortText(2000).optional().describe("Primeira nota do lead."),
};

export const updateLeadShape = {
  leadId,
  stage: z.enum(CRM_STAGES).optional(),
  nextFollowUpDate: isoDate.nullable().optional().describe("Use null para limpar a data."),
  businessNiche: shortText(80).optional(),
  city: shortText(80).optional(),
  name: shortText(120).min(1).optional(),
  phone: shortText(30).optional(),
  estimatedValue: z.number().min(0).max(1_000_000).optional(),
  serviceInterest: shortText(200).optional(),
  closeReason: shortText(300).optional().describe("Motivo ao fechar (cliente fechado, perdido...)."),
};

export const addNoteShape = {
  leadId,
  text: shortText(2000).min(1),
};

export const listFollowUpsShape = {
  until: isoDate.optional().describe("Até esta data (inclusive). Padrão: hoje, fuso de São Paulo."),
  limit: z.number().int().min(1).max(200).default(50),
};

export const listClientsShape = {
  search: shortText(80).optional().describe("Busca no nome ou telefone."),
  limit: z.number().int().min(1).max(200).default(50),
};

export type ListLeadsInput = z.infer<z.ZodObject<typeof listLeadsShape>>;
export type CreateLeadInput = z.infer<z.ZodObject<typeof createLeadShape>>;
export type UpdateLeadInput = z.infer<z.ZodObject<typeof updateLeadShape>>;
export type ListFollowUpsInput = z.infer<z.ZodObject<typeof listFollowUpsShape>>;
export type ListClientsInput = z.infer<z.ZodObject<typeof listClientsShape>>;

export class ConnectorToolError extends Error {}

interface StoredNote {
  id: string;
  text: string;
  authorId: string;
  authorName: string;
  createdAt: number;
}

interface StoredHistory {
  id: string;
  action: string;
  detail: string;
  actorName: string;
  createdAt: number;
}

export interface LeadSummary {
  id: string;
  number: number;
  name: string;
  phone: string;
  stage: string;
  origin: string;
  businessNiche: string;
  city: string;
  nextFollowUpDate: string | null;
  estimatedValue: number;
  serviceInterest: string;
  updatedAt: number;
}

export interface LeadDetail extends LeadSummary {
  notes: Array<{ text: string; authorName: string; createdAt: number }>;
  history: Array<{ action: string; detail: string; actorName: string; createdAt: number }>;
}

type DocData = Record<string, unknown>;

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toSummary(id: string, data: DocData): LeadSummary {
  return {
    id,
    number: asNumber(data.opportunityNumber),
    name: asString(data.clientName),
    phone: asString(data.clientPhone),
    stage: asString(data.stage),
    origin: asString(data.origin),
    businessNiche: asString(data.businessNiche),
    city: asString(data.city),
    nextFollowUpDate: asString(data.nextFollowUpDate) || null,
    estimatedValue: asNumber(data.estimatedValue),
    serviceInterest: asString(data.serviceInterest),
    updatedAt: asNumber(data.updatedAt),
  };
}

function toDetail(id: string, data: DocData): LeadDetail {
  const notes = Array.isArray(data.notes) ? (data.notes as StoredNote[]) : [];
  const history = Array.isArray(data.history) ? (data.history as StoredHistory[]) : [];
  return {
    ...toSummary(id, data),
    notes: notes.slice(-30).map((n) => ({
      text: asString(n?.text),
      authorName: asString(n?.authorName),
      createdAt: asNumber(n?.createdAt),
    })),
    history: history.slice(-30).map((h) => ({
      action: asString(h?.action),
      detail: asString(h?.detail),
      actorName: asString(h?.actorName),
      createdAt: asNumber(h?.createdAt),
    })),
  };
}

export function todayInSaoPaulo(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
}

function matchesSearch(lead: LeadSummary, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  return (
    lead.name.toLowerCase().includes(q) ||
    lead.businessNiche.toLowerCase().includes(q) ||
    lead.city.toLowerCase().includes(q) ||
    (digits.length >= 4 && lead.phone.includes(digits))
  );
}

function opportunitiesPath(salonId: string): string {
  return `salons/${salonId}/crmOpportunities`;
}

function historyEntry(action: string, detail: string, now: number, seq = 0): StoredHistory {
  return { id: `hist_${now}_${seq}`, action, detail, actorName: CONNECTOR_ACTOR_NAME, createdAt: now };
}

export async function listLeads(db: Firestore, salonId: string, input: ListLeadsInput): Promise<LeadSummary[]> {
  let query = db.collection(opportunitiesPath(salonId)).orderBy("updatedAt", "desc");
  if (input.stage) {
    query = db.collection(opportunitiesPath(salonId)).where("stage", "==", input.stage);
  }
  // Busca textual é feita em memória sobre uma janela limitada, para não exigir índices novos.
  const windowSize = input.search || input.stage ? 500 : input.limit;
  const snap = await query.limit(windowSize).get();
  return snap.docs
    .map((d) => toSummary(d.id, d.data()))
    .filter((lead) => (input.search ? matchesSearch(lead, input.search) : true))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, input.limit);
}

export async function getLead(db: Firestore, salonId: string, id: string): Promise<LeadDetail> {
  const snap = await db.doc(`${opportunitiesPath(salonId)}/${id}`).get();
  if (!snap.exists) throw new ConnectorToolError("Lead não encontrado neste salão.");
  return toDetail(snap.id, snap.data() || {});
}

export async function createLead(
  db: Firestore,
  salonId: string,
  input: CreateLeadInput,
  nowMs: number = Date.now()
): Promise<{ created: boolean; lead: LeadSummary }> {
  const phone = input.phone ? formatBrazilPhoneE164(input.phone) || input.phone.trim() : "";
  const collection = db.collection(opportunitiesPath(salonId));

  if (phone) {
    const existing = await collection.where("clientPhone", "==", phone).limit(1).get();
    if (!existing.empty) {
      const doc = existing.docs[0];
      return { created: false, lead: toSummary(doc.id, doc.data()) };
    }
  }

  const ref = collection.doc();
  const opportunityNumber = Math.floor(1000 + (nowMs % 8999));
  const notes: StoredNote[] = input.note
    ? [
        {
          id: `note_${nowMs}`,
          text: input.note,
          authorId: "claude-connector",
          authorName: CONNECTOR_ACTOR_NAME,
          createdAt: nowMs,
        },
      ]
    : [];

  const data: DocData = {
    id: ref.id,
    opportunityNumber,
    clientId: "",
    clientName: input.name,
    clientPhone: phone,
    stage: input.stage,
    origin: input.origin,
    assignedAttendantId: "",
    assignedAttendantName: "",
    estimatedValue: input.estimatedValue ?? 0,
    valueSource: "manual",
    serviceInterest: input.serviceInterest ?? "",
    businessNiche: input.businessNiche ?? "",
    city: input.city ?? "",
    ...(input.nextFollowUpDate ? { nextFollowUpDate: input.nextFollowUpDate } : {}),
    waitingSince: 0,
    notes,
    history: [historyEntry("created", `Lead #${opportunityNumber} criado pelo conector do Claude`, nowMs)],
    ...(CLOSED_STAGES.has(input.stage) ? { closedAt: nowMs } : {}),
    createdAt: nowMs,
    updatedAt: nowMs,
  };

  await ref.set(data);
  return { created: true, lead: toSummary(ref.id, data) };
}

const STAGE_LABELS: Record<ConnectorStage, string> = {
  new_lead: "Novo lead",
  awaiting_reply: "Aguardando resposta",
  in_service: "Em atendimento",
  interested: "Interessado",
  scheduled: "Agendado",
  proposal_sent: "Proposta enviada",
  won: "Cliente fechado",
  lost: "Perdido",
  other: "Outro",
};

export async function updateLead(
  db: Firestore,
  salonId: string,
  input: UpdateLeadInput,
  nowMs: number = Date.now()
): Promise<LeadSummary> {
  const ref = db.doc(`${opportunitiesPath(salonId)}/${input.leadId}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ConnectorToolError("Lead não encontrado neste salão.");
    const current = snap.data() || {};
    const patch: DocData = {};
    const newHistory: StoredHistory[] = [];
    let seq = 0;

    if (input.stage && input.stage !== current.stage) {
      const fromLabel = STAGE_LABELS[current.stage as ConnectorStage] || asString(current.stage);
      patch.stage = input.stage;
      newHistory.push(
        historyEntry(
          "stage_changed",
          `Etapa: ${fromLabel} → ${STAGE_LABELS[input.stage]}${input.closeReason ? ` (${input.closeReason})` : ""}`,
          nowMs,
          seq++
        )
      );
      if (CLOSED_STAGES.has(input.stage)) {
        patch.closedAt = nowMs;
        patch.waitingSince = 0;
        if (input.closeReason) patch.closeReason = input.closeReason;
      } else {
        patch.closedAt = null;
      }
    }

    if (input.nextFollowUpDate !== undefined) {
      patch.nextFollowUpDate = input.nextFollowUpDate;
      newHistory.push(
        historyEntry(
          "follow_up_set",
          input.nextFollowUpDate ? `Próximo contato: ${input.nextFollowUpDate}` : "Próximo contato removido",
          nowMs,
          seq++
        )
      );
    }

    const simpleFields: Array<[keyof UpdateLeadInput, string, string]> = [
      ["businessNiche", "businessNiche", "Nicho"],
      ["city", "city", "Cidade"],
      ["name", "clientName", "Nome"],
      ["serviceInterest", "serviceInterest", "Interesse"],
    ];
    for (const [inputKey, field, label] of simpleFields) {
      const value = input[inputKey];
      if (typeof value === "string" && value !== current[field]) {
        patch[field] = value;
        newHistory.push(historyEntry("field_updated", `${label} atualizado`, nowMs, seq++));
      }
    }

    if (input.phone !== undefined) {
      const phone = formatBrazilPhoneE164(input.phone) || input.phone.trim();
      if (phone !== current.clientPhone) {
        patch.clientPhone = phone;
        newHistory.push(historyEntry("field_updated", "Telefone atualizado", nowMs, seq++));
      }
    }

    if (input.estimatedValue !== undefined && input.estimatedValue !== current.estimatedValue) {
      patch.estimatedValue = input.estimatedValue;
      patch.valueSource = "manual";
      newHistory.push(historyEntry("value_updated", `Valor estimado: R$ ${input.estimatedValue}`, nowMs, seq++));
    }

    if (newHistory.length === 0) {
      return toSummary(snap.id, current);
    }

    const history = Array.isArray(current.history) ? (current.history as StoredHistory[]) : [];
    patch.history = [...history, ...newHistory];
    patch.updatedAt = nowMs;
    tx.update(ref, patch);
    return toSummary(snap.id, { ...current, ...patch });
  });
}

export async function addNote(
  db: Firestore,
  salonId: string,
  id: string,
  text: string,
  nowMs: number = Date.now()
): Promise<LeadSummary> {
  const ref = db.doc(`${opportunitiesPath(salonId)}/${id}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ConnectorToolError("Lead não encontrado neste salão.");
    const current = snap.data() || {};
    const notes = Array.isArray(current.notes) ? (current.notes as StoredNote[]) : [];
    const history = Array.isArray(current.history) ? (current.history as StoredHistory[]) : [];
    const note: StoredNote = {
      id: `note_${nowMs}`,
      text,
      authorId: "claude-connector",
      authorName: CONNECTOR_ACTOR_NAME,
      createdAt: nowMs,
    };
    const patch: DocData = {
      notes: [...notes, note],
      history: [...history, historyEntry("note_added", "Nota adicionada", nowMs)],
      updatedAt: nowMs,
    };
    tx.update(ref, patch);
    return toSummary(snap.id, { ...current, ...patch });
  });
}

export async function listFollowUps(
  db: Firestore,
  salonId: string,
  input: ListFollowUpsInput,
  now: Date = new Date()
): Promise<{ until: string; leads: LeadSummary[] }> {
  const until = input.until || todayInSaoPaulo(now);
  // Filtro de campo único (sem índice composto); etapas fechadas saem em memória.
  const snap = await db
    .collection(opportunitiesPath(salonId))
    .where("nextFollowUpDate", "<=", until)
    .orderBy("nextFollowUpDate", "asc")
    .limit(Math.min(input.limit * 3, 300))
    .get();
  const leads = snap.docs
    .map((d) => toSummary(d.id, d.data()))
    .filter((lead) => lead.nextFollowUpDate && !CLOSED_STAGES.has(lead.stage))
    .slice(0, input.limit);
  return { until, leads };
}

export async function listClients(
  db: Firestore,
  salonId: string,
  input: ListClientsInput
): Promise<Array<{ id: string; name: string; phone: string }>> {
  const windowSize = input.search ? 500 : input.limit;
  const snap = await db.collection(`salons/${salonId}/clients`).limit(windowSize).get();
  const q = (input.search || "").trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  return snap.docs
    .map((d) => {
      const data = d.data();
      return { id: d.id, name: asString(data.name), phone: asString(data.phone) };
    })
    .filter((c) => {
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || (digits.length >= 4 && c.phone.replace(/\D/g, "").includes(digits));
    })
    .slice(0, input.limit);
}

function ok(payload: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

function fail(error: unknown): CallToolResult {
  const message =
    error instanceof ConnectorToolError ? error.message : "Erro interno ao acessar o CRM. Tente de novo.";
  if (!(error instanceof ConnectorToolError)) {
    console.error("[Claude Connector] Falha em ferramenta do CRM:", error);
  }
  return { isError: true, content: [{ type: "text", text: message }] };
}

async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await fn());
  } catch (error) {
    return fail(error);
  }
}

/** Registra as ferramentas de CRM num servidor MCP já ligado a um único salão. */
export function registerCrmTools(server: McpServer, db: Firestore, salonId: string): void {
  server.registerTool(
    "crm_list_leads",
    {
      title: "Listar leads do CRM",
      description: "Lista oportunidades/leads do funil do LumièreOS, mais recentes primeiro.",
      inputSchema: listLeadsShape,
      annotations: { readOnlyHint: true },
    },
    async (args) => run(() => listLeads(db, salonId, args))
  );

  server.registerTool(
    "crm_get_lead",
    {
      title: "Ver um lead",
      description: "Mostra um lead com notas e histórico recentes.",
      inputSchema: getLeadShape,
      annotations: { readOnlyHint: true },
    },
    async (args) => run(() => getLead(db, salonId, args.leadId))
  );

  server.registerTool(
    "crm_create_lead",
    {
      title: "Criar lead",
      description:
        "Cria um lead no funil. Se já existir um lead com o mesmo telefone, não duplica e devolve o existente (created: false).",
      inputSchema: createLeadShape,
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) => run(() => createLead(db, salonId, args))
  );

  server.registerTool(
    "crm_update_lead",
    {
      title: "Atualizar lead",
      description:
        "Muda etapa, próximo contato, nicho, cidade, nome, telefone, valor ou interesse de um lead. Registra tudo no histórico.",
      inputSchema: updateLeadShape,
      annotations: { destructiveHint: false },
    },
    async (args) => run(() => updateLead(db, salonId, args))
  );

  server.registerTool(
    "crm_add_note",
    {
      title: "Adicionar nota",
      description: "Adiciona uma nota ao lead.",
      inputSchema: addNoteShape,
      annotations: { destructiveHint: false },
    },
    async (args) => run(() => addNote(db, salonId, args.leadId, args.text))
  );

  server.registerTool(
    "crm_list_follow_ups",
    {
      title: "Follow-ups do dia",
      description:
        "Lista leads abertos com próximo contato até a data indicada (padrão: hoje no fuso de São Paulo), incluindo atrasados.",
      inputSchema: listFollowUpsShape,
      annotations: { readOnlyHint: true },
    },
    async (args) => run(() => listFollowUps(db, salonId, args))
  );

  server.registerTool(
    "crm_list_clients",
    {
      title: "Listar clientes",
      description: "Lista clientes cadastrados (nome e telefone), somente leitura.",
      inputSchema: listClientsShape,
      annotations: { readOnlyHint: true },
    },
    async (args) => run(() => listClients(db, salonId, args))
  );
}
