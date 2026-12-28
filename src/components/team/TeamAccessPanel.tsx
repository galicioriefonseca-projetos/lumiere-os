import React, { useMemo, useState } from 'react';
import { auth } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Loader2, Lock, LockOpen, ShieldCheck, SlidersHorizontal, UserMinus } from 'lucide-react';
import type { User } from '../../types';
import {
  MEMBER_PERMISSIONS,
  ROLE_LABEL,
  roleAllows,
  type MemberPermissionKey,
  type MemberPermissions,
} from '@/lib/memberPermissions';

interface TeamAccessPanelProps {
  salonId: string;
  ownerId?: string;
  currentUserId?: string;
  users: User[];
  /** Proprietária ou admin da plataforma: define permissões e tira contas da equipe. */
  canEditPermissions: boolean;
  /** Avisa que a conta saiu da equipe (some da lista). */
  onUserRemoved?: (userId: string) => void;
  /** Quem pode bloquear o login (dona e gerente). */
  canBlock: boolean;
  onUserChanged: (userId: string, patch: Partial<User>) => void;
  /** Regra do salão: profissionais podem ver os dados e falar com as clientes. Padrão: não. */
  professionalsCanContactClients?: boolean;
}

const GROUPS = ['Agenda', 'Comandas e caixa', 'Clientes', 'Áreas do sistema'] as const;

async function postTeam(path: string, body: Record<string, unknown>) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(`/api/team/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; permissions?: MemberPermissions };
  if (!res.ok) throw new Error(data.error || 'Não foi possível salvar.');
  return data;
}

/**
 * Acessos da equipe: a proprietária vê todo mundo que tem login no salão
 * (gerente, recepção, atendentes e profissionais) e define o que cada pessoa pode fazer.
 */
export function TeamAccessPanel({
  salonId,
  ownerId,
  currentUserId,
  users,
  canEditPermissions,
  canBlock,
  onUserChanged,
  onUserRemoved,
  professionalsCanContactClients = false,
}: TeamAccessPanelProps) {
  const [contactPolicy, setContactPolicy] = useState(professionalsCanContactClients);
  const [savingPolicy, setSavingPolicy] = useState(false);
  React.useEffect(() => setContactPolicy(professionalsCanContactClients), [professionalsCanContactClients]);

  const togglePolicy = async () => {
    const next = !contactPolicy;
    setSavingPolicy(true);
    try {
      await postTeam('policy', { salonId, professionalsCanContactClients: next });
      setContactPolicy(next);
      toast.success(
        next
          ? 'As profissionais agora podem ver os dados e falar com as clientes.'
          : 'Dados e contato das clientes restritos ao salão.'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSavingPolicy(false);
    }
  };
  const [editing, setEditing] = useState<User | null>(null);
  const [draft, setDraft] = useState<MemberPermissions>({});
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const members = useMemo(
    () =>
      users
        .filter((u) => u.id !== ownerId && ['manager', 'receptionist', 'attendant', 'professional'].includes(String(u.role)))
        .sort((a, b) => String(a.fullName || a.email).localeCompare(String(b.fullName || b.email), 'pt-BR')),
    [users, ownerId]
  );

  if (members.length === 0) return null;

  const restrictedCount = (u: User) =>
    MEMBER_PERMISSIONS.filter((p) => roleAllows(u.role, p.key) && u.permissions?.[p.key] === false).length;
  const grantedCount = (u: User) =>
    MEMBER_PERMISSIONS.filter((p) => !roleAllows(u.role, p.key) && u.permissions?.[p.key] === true).length;

  // Ligada = a pessoa pode. O mapa guarda só o que difere do papel.
  const isOn = (key: MemberPermissionKey) => (draft[key] === undefined ? roleAllows(editing?.role, key) : draft[key] === true);

  const openEditor = (u: User) => {
    setEditing(u);
    setDraft({ ...(u.permissions || {}) });
  };

  const toggle = (key: MemberPermissionKey) => {
    setDraft((prev) => {
      const next = { ...prev };
      const byRole = roleAllows(editing?.role, key);
      const current = prev[key] === undefined ? byRole : prev[key] === true;
      const wanted = !current;
      if (wanted === byRole) delete next[key];
      else next[key] = wanted;
      return next;
    });
  };

  const setAll = (value: boolean) => {
    if (!editing) return;
    const next: MemberPermissions = {};
    MEMBER_PERMISSIONS.forEach((p) => {
      if (value !== roleAllows(editing.role, p.key)) next[p.key] = value;
    });
    setDraft(next);
  };

  const removeFromTeam = async (u: User) => {
    const name = u.fullName || u.email;
    if (
      !window.confirm(
        `Tirar ${name} da equipe?\n\nA conta deixa de fazer parte deste salão e sai da lista. O histórico (agenda, comandas e comissões) continua guardado. Dá para chamar de novo pelo convite.`
      )
    ) {
      return;
    }
    setBusyId(u.id);
    try {
      await postTeam('remove', { salonId, userId: u.id });
      onUserRemoved?.(u.id);
      toast.success(`${name} saiu da equipe.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível tirar da equipe.');
    } finally {
      setBusyId(null);
    }
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const data = await postTeam('permissions', { salonId, userId: editing.id, permissions: draft });
      onUserChanged(editing.id, { permissions: data.permissions || {} });
      toast.success(`Permissões de ${editing.fullName || editing.email} salvas. Valem no próximo carregamento da tela dela.`);
      setEditing(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  };

  const toggleBlock = async (u: User) => {
    const block = u.accessBlocked !== true;
    const name = u.fullName || u.email;
    if (
      !window.confirm(
        block
          ? `Bloquear o login de ${name}?\n\nA pessoa sai na hora de todos os aparelhos e não consegue entrar. Use quando ela sair da equipe. Para só limitar o que ela faz, use "Permissões".`
          : `Liberar o login de ${name}?`
      )
    ) {
      return;
    }
    setBusyId(u.id);
    try {
      await postTeam('access', { salonId, userId: u.id, blocked: block });
      onUserChanged(u.id, { accessBlocked: block });
      toast.success(block ? `Login de ${name} bloqueado.` : `Login de ${name} liberado.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível alterar o acesso.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="bg-white border border-[#E5E2DC] rounded-2xl p-5 shadow-[0_1px_3px_rgba(23,23,23,0.04)] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="font-heading text-base font-bold text-[#171717] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#8A6D36]" /> Acessos da equipe
          </h2>
          <p className="text-xs text-[#6B6B6B]">
            {canEditPermissions
              ? 'Você tem o controle total: libera ou tira qualquer permissão de qualquer pessoa, inclusive da gerente.'
              : 'Só a proprietária muda as permissões.'}
          </p>
        </div>
      </div>

      {canEditPermissions && (
        <label className="flex items-start justify-between gap-3 rounded-xl border border-[#E5E2DC] bg-[#FAF9F7] px-4 py-3 cursor-pointer">
          <span>
            <span className="text-sm font-semibold text-[#171717] block">Profissionais podem falar com as clientes</span>
            <span className="text-[11px] text-[#6B6B6B]">
              Desligado: as clientes são do salão. A profissional não vê telefone nem dados delas e não manda WhatsApp; o contato é feito pela recepção.
            </span>
          </span>
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 accent-[#8A6D36]"
            checked={contactPolicy}
            disabled={savingPolicy}
            onChange={togglePolicy}
          />
        </label>
      )}

      <div className="divide-y divide-[#E5E2DC] border border-[#E5E2DC] rounded-xl">
        {members.map((u) => {
          const restricted = restrictedCount(u);
          const granted = grantedCount(u);
          return (
            <div key={u.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#171717] truncate">{u.fullName || u.email}</div>
                <div className="text-[11px] text-[#6B6B6B] flex flex-wrap items-center gap-1.5">
                  <span>{ROLE_LABEL[u.role] || u.role}</span>
                  {granted > 0 && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                      {granted} liberada(s) a mais
                    </span>
                  )}
                  {restricted > 0 && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                      {restricted} tirada(s)
                    </span>
                  )}
                  {u.accessBlocked && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-700">
                      <Lock className="w-3 h-3" /> Login bloqueado
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {canEditPermissions && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openEditor(u)}
                    className="h-8 px-3 text-xs border-[#E5E2DC] rounded-lg"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 mr-1.5" /> Permissões
                  </Button>
                )}
                {canEditPermissions && u.id !== currentUserId && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busyId === u.id}
                    onClick={() => removeFromTeam(u)}
                    className="h-8 px-2.5 text-xs rounded-lg text-[#6B6B6B] hover:bg-red-50 hover:text-red-700"
                    title="Tirar da equipe"
                    aria-label={`Tirar ${u.fullName || u.email} da equipe`}
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                  </Button>
                )}
                {canBlock && u.id !== currentUserId && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busyId === u.id}
                    onClick={() => toggleBlock(u)}
                    className={`h-8 px-2.5 text-xs rounded-lg ${u.accessBlocked ? 'text-red-700 hover:bg-red-50' : 'text-[#6B6B6B] hover:bg-[#F0EFEC]'}`}
                    title={u.accessBlocked ? 'Liberar login' : 'Bloquear login'}
                  >
                    {busyId === u.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : u.accessBlocked ? (
                      <><Lock className="w-3.5 h-3.5 mr-1" /> Liberar</>
                    ) : (
                      <LockOpen className="w-3.5 h-3.5" />
                    )}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="bg-white border border-[#E5E2DC] text-[#171717] max-w-lg rounded-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg">
              Permissões de {editing?.fullName || editing?.email}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#6B6B6B]">
              Papel: {editing ? ROLE_LABEL[editing.role] || editing.role : ''}. Você escolhe tudo: ligue o que quer liberar e desligue o
              que não quer. O que vem com o papel aparece como "padrão do papel"; o que você liberar a mais fica marcado em verde.
            </DialogDescription>
          </DialogHeader>

          {editing && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => setDraft({})} className="h-8 text-[11px] border-[#E5E2DC]">
                  Voltar ao padrão do papel
                </Button>
                <Button type="button" variant="outline" onClick={() => setAll(true)} className="h-8 text-[11px] border-[#E5E2DC]">
                  Liberar tudo
                </Button>
                <Button type="button" variant="outline" onClick={() => setAll(false)} className="h-8 text-[11px] border-[#E5E2DC]">
                  Tirar tudo
                </Button>
              </div>
              {GROUPS.map((group) => (
                <div key={group} className="space-y-1.5">
                  <div className="font-semibold text-[#8A6D36] uppercase tracking-wide text-[10px]">{group}</div>
                  {MEMBER_PERMISSIONS.filter((p) => p.group === group).map((p) => {
                    const byRole = roleAllows(editing.role, p.key);
                    const on = isOn(p.key);
                    const extra = on && !byRole;
                    const removed = !on && byRole;
                    return (
                      <label
                        key={p.key}
                        className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 cursor-pointer hover:bg-[#FAF9F7] ${
                          extra ? 'border-emerald-300 bg-emerald-50/60' : removed ? 'border-amber-300 bg-amber-50/50' : 'border-[#E5E2DC]'
                        }`}
                      >
                        <span>
                          <span className="font-medium text-[#171717] block">{p.label}</span>
                          {p.hint && <span className="text-[11px] text-[#6B6B6B] block">{p.hint}</span>}
                          <span
                            className={`text-[10px] font-semibold ${extra ? 'text-emerald-700' : removed ? 'text-amber-700' : 'text-[#9E9889]'}`}
                          >
                            {extra ? 'Liberado a mais por você' : removed ? 'Tirado por você' : byRole ? 'Padrão do papel' : 'Não vem com o papel'}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 accent-[#8A6D36]"
                          checked={on}
                          onChange={() => toggle(p.key)}
                        />
                      </label>
                    );
                  })}
                </div>
              ))}
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setEditing(null)} className="h-9 text-xs border-[#E5E2DC]">
                  Cancelar
                </Button>
                <Button type="button" disabled={saving} onClick={save} className="h-9 text-xs bg-[#171717] text-white">
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />} Salvar permissões
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
