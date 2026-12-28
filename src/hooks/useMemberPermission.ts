import { useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { effectiveRoleFor, hasMemberPermission, type MemberPermissionKey } from '../lib/memberPermissions';

/** `can('agenda_cancel')`: o papel permite e a proprietária não tirou essa permissão desta pessoa. */
export function useMemberPermission() {
  const { userData, salonData, currentUser, isPlatformAdmin } = useAuth();
  const isOwner = isPlatformAdmin || (!!currentUser?.uid && salonData?.ownerId === currentUser.uid);
  return useCallback(
    (key: MemberPermissionKey) =>
      hasMemberPermission({ role: userData?.role, permissions: userData?.permissions, isOwner }, key),
    [userData?.role, userData?.permissions, isOwner]
  );
}

export const NO_PERMISSION_MESSAGE = 'Você não tem permissão para isso. Fale com a proprietária.';

/**
 * Papel com que a pessoa trabalha dentro de uma área: quem recebeu a área liberada a mais
 * pela proprietária usa a tela como gerente (só nessa área).
 */
export function useAreaRole(keys: MemberPermissionKey | MemberPermissionKey[], elevated: 'manager' | 'receptionist' = 'manager'): string | undefined {
  const { userData, salonData, currentUser, isPlatformAdmin } = useAuth();
  const isOwner = isPlatformAdmin || (!!currentUser?.uid && salonData?.ownerId === currentUser.uid);
  return effectiveRoleFor({ role: userData?.role, permissions: userData?.permissions, isOwner }, keys, elevated);
}
