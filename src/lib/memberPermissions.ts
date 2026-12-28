/**
 * Permissões por pessoa da equipe.
 *
 * Regra: cada papel (gerente, recepção, atendente, profissional) começa com o que já podia fazer.
 * A proprietária tem poder total sobre isso: pode TIRAR qualquer permissão (false) e também
 * LIBERAR a mais qualquer uma que o papel não tem (true), para qualquer pessoa da equipe.
 * O mapa guarda só as diferenças em relação ao papel.
 * A proprietária e o admin da plataforma sempre podem tudo.
 *
 * As chaves usam "_" porque também são lidas pelas regras do Firestore (users/{uid}.permissions).
 */

export type MemberPermissionKey =
  | 'agenda_create'
  | 'agenda_edit'
  | 'agenda_cancel'
  | 'agenda_no_show'
  | 'agenda_block'
  | 'agenda_delete'
  | 'comanda_discount'
  | 'comanda_close'
  | 'comanda_cancel'
  | 'comanda_internal'
  | 'clients_edit'
  | 'clients_delete'
  | 'area_crm'
  | 'area_checklist'
  | 'area_financial'
  | 'area_reports'
  | 'area_inventory'
  | 'area_services'
  | 'area_commissions'
  | 'area_goals'
  | 'area_team';

export type MemberPermissions = Partial<Record<MemberPermissionKey, boolean>>;

export interface MemberPermissionDef {
  key: MemberPermissionKey;
  group: 'Agenda' | 'Comandas e caixa' | 'Clientes' | 'Áreas do sistema';
  label: string;
  hint?: string;
}

export const MEMBER_PERMISSIONS: MemberPermissionDef[] = [
  { key: 'agenda_create', group: 'Agenda', label: 'Criar agendamentos' },
  { key: 'agenda_edit', group: 'Agenda', label: 'Editar e remarcar agendamentos', hint: 'Mudar dia, horário, profissional ou serviço.' },
  { key: 'agenda_cancel', group: 'Agenda', label: 'Cancelar agendamentos' },
  { key: 'agenda_no_show', group: 'Agenda', label: 'Marcar falta da cliente' },
  { key: 'agenda_block', group: 'Agenda', label: 'Bloquear horários na agenda' },
  { key: 'agenda_delete', group: 'Agenda', label: 'Excluir agendamentos', hint: 'Apagar some com o registro. Cancelar deixa histórico.' },
  { key: 'comanda_discount', group: 'Comandas e caixa', label: 'Dar desconto na comanda' },
  { key: 'comanda_close', group: 'Comandas e caixa', label: 'Fechar comanda e receber pagamento' },
  { key: 'comanda_cancel', group: 'Comandas e caixa', label: 'Cancelar ou excluir comanda' },
  { key: 'comanda_internal', group: 'Comandas e caixa', label: 'Lançar comanda interna (uso da casa)', hint: 'Não entra no faturamento; gera só a comissão.' },
  { key: 'clients_edit', group: 'Clientes', label: 'Cadastrar e editar clientes' },
  { key: 'clients_delete', group: 'Clientes', label: 'Excluir clientes' },
  { key: 'area_crm', group: 'Áreas do sistema', label: 'CRM e atendimento' },
  { key: 'area_checklist', group: 'Áreas do sistema', label: 'Checklist' },
  { key: 'area_financial', group: 'Áreas do sistema', label: 'Financeiro' },
  { key: 'area_reports', group: 'Áreas do sistema', label: 'Relatórios' },
  { key: 'area_inventory', group: 'Áreas do sistema', label: 'Estoque' },
  { key: 'area_services', group: 'Áreas do sistema', label: 'Serviços, preços e categorias' },
  { key: 'area_commissions', group: 'Áreas do sistema', label: 'Comissões' },
  { key: 'area_goals', group: 'Áreas do sistema', label: 'Metas' },
  { key: 'area_team', group: 'Áreas do sistema', label: 'Equipe' },
];

export const MEMBER_PERMISSION_KEYS = MEMBER_PERMISSIONS.map((p) => p.key);

const ALL = new Set<MemberPermissionKey>(MEMBER_PERMISSION_KEYS);

const FRONT_DESK = new Set<MemberPermissionKey>([
  'agenda_create',
  'agenda_edit',
  'agenda_cancel',
  'agenda_no_show',
  'agenda_block',
  'agenda_delete',
  'comanda_discount',
  'comanda_close',
  'comanda_cancel',
  'comanda_internal',
  'clients_edit',
  'area_crm',
  'area_checklist',
]);

// O profissional só mexe nos próprios atendimentos, pelo painel dele.
const PROFESSIONAL = new Set<MemberPermissionKey>(['agenda_cancel', 'agenda_no_show']);

/** O que o papel permite antes de qualquer ajuste da proprietária. */
export function roleAllows(role: string | undefined, key: MemberPermissionKey): boolean {
  switch (role) {
    case 'owner':
    case 'admin':
    case 'platform_admin':
    case 'manager':
      return ALL.has(key);
    case 'receptionist':
    case 'attendant':
      return FRONT_DESK.has(key);
    case 'professional':
      return PROFESSIONAL.has(key);
    default:
      return false;
  }
}

export interface PermissionSubject {
  role?: string;
  permissions?: MemberPermissions | null;
  /** Dona do salão ou admin da plataforma: sempre pode tudo. */
  isOwner?: boolean;
}

export function hasMemberPermission(subject: PermissionSubject, key: MemberPermissionKey): boolean {
  if (subject.isOwner || subject.role === 'owner' || subject.role === 'admin' || subject.role === 'platform_admin') return true;
  const value = subject.permissions?.[key];
  if (value === true) return true; // liberada a mais pela proprietária
  if (value === false) return false; // tirada pela proprietária
  return roleAllows(subject.role, key);
}

/** A proprietária liberou esta permissão a mais (além do papel). */
export function isGrantedExtra(subject: PermissionSubject, key: MemberPermissionKey): boolean {
  return subject.permissions?.[key] === true && !roleAllows(subject.role, key);
}

/**
 * Limpa o que veio do formulário: só chaves conhecidas e só o que difere do papel
 * (false = tirada do papel; true = liberada a mais).
 */
export function sanitizeMemberPermissions(input: unknown, role?: string): MemberPermissions {
  const out: MemberPermissions = {};
  if (!input || typeof input !== 'object') return out;
  for (const key of MEMBER_PERMISSION_KEYS) {
    const value = (input as Record<string, unknown>)[key];
    const byRole = roleAllows(role, key);
    if (value === false && byRole) out[key] = false;
    else if (value === true && !byRole) out[key] = true;
  }
  return out;
}

/**
 * Telas que abrem quando a proprietária libera a mais alguma destas permissões
 * (mesmo que o papel da pessoa não abra a tela).
 */
export const GRANT_ROUTES: Record<string, MemberPermissionKey[]> = {
  // As comandas ficam dentro da agenda
  '/dashboard/agendamentos': ['agenda_create', 'agenda_edit', 'agenda_block', 'agenda_delete', 'comanda_discount', 'comanda_close', 'comanda_cancel', 'comanda_internal'],
  '/dashboard/clientes': ['clients_edit', 'clients_delete'],
  '/dashboard/crm': ['area_crm'],
  '/dashboard/checklist': ['area_checklist'],
  '/dashboard/financeiro': ['area_financial'],
  '/dashboard/relatorios': ['area_reports'],
  '/dashboard/estoque': ['area_inventory'],
  '/dashboard/servicos': ['area_services'],
  '/dashboard/categorias': ['area_services'],
  '/dashboard/precificacao': ['area_services'],
  '/dashboard/comissoes': ['area_commissions'],
  '/dashboard/metas': ['area_goals'],
  '/dashboard/equipe': ['area_team'],
};

/** A pessoa ganhou acesso a esta tela por uma permissão liberada a mais. */
export function routeGrantedExtra(subject: PermissionSubject, route: string): boolean {
  const keys = GRANT_ROUTES[route.split('?')[0].replace(/\/$/, '')];
  return !!keys && keys.some((k) => subject.permissions?.[k] === true);
}

/**
 * Papel efetivo dentro de uma área: quem recebeu a área liberada a mais trabalha nela
 * como gerente (só nela). Fora disso, vale o papel real.
 */
export function effectiveRoleFor(
  subject: PermissionSubject,
  keys: MemberPermissionKey | MemberPermissionKey[],
  elevated: 'manager' | 'receptionist' = 'manager'
): string | undefined {
  const list = Array.isArray(keys) ? keys : [keys];
  if (subject.isOwner || ['owner', 'admin', 'platform_admin', 'manager'].includes(String(subject.role))) return subject.role;
  if (elevated === 'receptionist' && ['receptionist', 'attendant'].includes(String(subject.role))) return subject.role;
  return list.some((k) => subject.permissions?.[k] === true) ? elevated : subject.role;
}

/** Área do sistema exigida por cada rota do painel. */
export const ROUTE_PERMISSION: Record<string, MemberPermissionKey> = {
  '/dashboard/crm': 'area_crm',
  '/dashboard/checklist': 'area_checklist',
  '/dashboard/financeiro': 'area_financial',
  '/dashboard/relatorios': 'area_reports',
  '/dashboard/estoque': 'area_inventory',
  '/dashboard/servicos': 'area_services',
  '/dashboard/categorias': 'area_services',
  '/dashboard/precificacao': 'area_services',
  '/dashboard/comissoes': 'area_commissions',
  '/dashboard/metas': 'area_goals',
  '/dashboard/equipe': 'area_team',
};

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Proprietária',
  admin: 'Proprietária',
  manager: 'Gerente',
  receptionist: 'Recepção',
  attendant: 'Atendente',
  professional: 'Profissional',
};
