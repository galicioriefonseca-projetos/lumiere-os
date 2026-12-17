import React, { useMemo, useState } from 'react';
import { auth } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Loader2, Lock, LockOpen, ShieldCheck, SlidersHorizontal } from 'lucide-react';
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
  /** Proprietária ou admin da plataforma: define permissões. */
  canEditPermissions: boolean;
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

  const openEditor = (u: User) => {
    setEditing(u);
    setDraft({ ...(u.permissions || {}) });
  };

  const toggle = (key: MemberPermissionKey) => {
    setDraft((prev) => {
      const next = { ...prev };
      if (next[key] === false) delete next[key];
      else next[key] = false;
      return next;
    });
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
              ? 'Você define o que cada pessoa pode fazer no sistema, inclusive a gerente.'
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
          return (
            <div key={u.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#171717] truncate">{u.fullName || u.email}</div>
                <div className="text-[11px] text-[#6B6B6B] flex flex-wrap items-center gap-1.5">
                  <span>{ROLE_LABEL[u.role] || u.role}</span>
                  {restricted > 0 && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                      {restricted} permissão(ões) tirada(s)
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
              Papel: {editing ? ROLE_LABEL[editing.role] || editing.role : ''}. Desligue o que esta pessoa não deve fazer.
              Itens apagados não fazem parte deste papel. Para dar mais poder, mude o papel dela.
            </DialogDescription>
          </DialogHeader>

          {editing && (
            <div className="space-y-4 text-xs">
              {GROUPS.map((group) => (
                <div key={group} className="space-y-1.5">
                  <div className="font-semibold text-[#8A6D36] uppercase tracking-wide text-[10px]">{group}</div>
                  {MEMBER_PERMISSIONS.filter((p) => p.group === group).map((p) => {
                    const available = roleAllows(editing.role, p.key);
                    const on = available && draft[p.key] !== false;
                    return (
                      <label
                        key={p.key}
                        className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 ${
                          available ? 'border-[#E5E2DC] cursor-pointer hover:bg-[#FAF9F7]' : 'border-dashed border-[#E5E2DC] opacity-50'
                        }`}
                      >
                        <span>
                          <span className="font-medium text-[#171717] block">{p.label}</span>
                          {p.hint && <span className="text-[11px] text-[#6B6B6B]">{p.hint}</span>}
                          {!available && <span className="text-[11px] text-[#6B6B6B]">Não faz parte deste papel.</span>}
                        </span>
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 accent-[#8A6D36]"
                          checked={on}
                          disabled={!available}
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
