/**
 * Quem fez o quê num agendamento: quem agendou, confirmou, recebeu, iniciou,
 * concluiu ou cancelou. Cada mudança de status vira uma linha em `statusLog`.
 */
import type { AppointmentStatus } from '../types/index.js';

export interface AppointmentActor {
  uid: string;
  name: string;
}

export interface AppointmentStatusLogEntry {
  status: AppointmentStatus | 'created';
  byUid: string;
  byName: string;
  at: number;
}

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  created: 'Agendou',
  scheduled: 'Marcou como agendado',
  confirmed: 'Confirmou',
  waiting: 'Recebeu na recepção',
  in_service: 'Iniciou o atendimento',
  completed: 'Concluiu',
  canceled: 'Cancelou',
  no_show: 'Marcou falta da cliente',
  blocked: 'Bloqueou o horário',
};

/** Nome curto para mostrar: "Heleane Silva Paulino Ramos" → "Heleane Silva". */
export function shortActorName(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).join(' ') || 'Equipe';
}

export function actorFrom(user: { id?: string; fullName?: string; name?: string; email?: string } | null | undefined, uid?: string | null): AppointmentActor {
  const name = String(user?.fullName || user?.name || user?.email?.split('@')[0] || 'Equipe').trim().slice(0, 80);
  return { uid: String(uid || user?.id || ''), name };
}

export function logEntry(status: AppointmentStatusLogEntry['status'], actor: AppointmentActor, at = Date.now()): AppointmentStatusLogEntry {
  return { status, byUid: actor.uid, byName: actor.name, at };
}

/** Campos de auditoria para gravar junto com uma mudança de status. */
export function statusAuditFields(status: AppointmentStatus, actor: AppointmentActor, at = Date.now()): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    lastStatusByUid: actor.uid,
    lastStatusByName: actor.name,
    lastStatusAt: at,
  };
  if (status === 'canceled') Object.assign(fields, { canceledByUid: actor.uid, canceledByName: actor.name });
  if (status === 'confirmed') Object.assign(fields, { confirmedByName: actor.name });
  if (status === 'waiting' || status === 'in_service') Object.assign(fields, { attendedByUid: actor.uid, attendedByName: actor.name });
  return fields;
}

export interface AuditView {
  createdByName?: string;
  createdAt?: number;
  canceledByName?: string;
  canceledAt?: number;
  attendedByName?: string;
  log: AppointmentStatusLogEntry[];
}

/** Junta o que existe num agendamento (antigos não têm statusLog) para mostrar na tela. */
export function readAudit(appt: Record<string, any>): AuditView {
  const log = Array.isArray(appt.statusLog)
    ? (appt.statusLog as AppointmentStatusLogEntry[]).filter((e) => e && e.status && e.at).sort((a, b) => a.at - b.at)
    : [];
  const created = log.find((e) => e.status === 'created');
  const canceled = [...log].reverse().find((e) => e.status === 'canceled');
  return {
    createdByName: appt.createdByName || created?.byName,
    createdAt: appt.createdAt || created?.at,
    canceledByName: appt.status === 'canceled' ? appt.canceledByName || canceled?.byName : undefined,
    canceledAt: appt.status === 'canceled' ? appt.canceledAt || canceled?.at : undefined,
    attendedByName: appt.attendedByName,
    log,
  };
}

export function sourceLabel(source?: string): string | null {
  switch (source) {
    case 'whatsapp_lumi':
      return 'Lumi pelo WhatsApp';
    case 'legacy_import':
      return 'Importado do sistema anterior';
    case 'online':
    case 'portal':
      return 'Agendamento online';
    default:
      return null;
  }
}
