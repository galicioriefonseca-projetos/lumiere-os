import { auth } from '@/lib/firebase';

export interface ClaudeConnectorKey {
  id: string;
  label: string;
  suffix: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CreatedClaudeConnectorKey {
  key: Pick<ClaudeConnectorKey, 'id' | 'label' | 'suffix' | 'createdAt'>;
  secret: string;
  connectorUrl: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function readJson<T>(res: Response, fallback: string): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    throw new Error(fallback);
  }
  const typed = payload as { ok?: boolean; error?: string };
  if (!res.ok || typed?.ok === false) {
    throw new Error(typed?.error || fallback);
  }
  return payload as T;
}

export async function listClaudeConnectorKeys(salonId: string): Promise<ClaudeConnectorKey[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/integrations/claude-keys?salonId=${encodeURIComponent(salonId)}`, { headers });
  const data = await readJson<{ keys: ClaudeConnectorKey[] }>(res, 'Não foi possível carregar as chaves.');
  return data.keys;
}

export async function createClaudeConnectorKey(
  salonId: string,
  label: string
): Promise<CreatedClaudeConnectorKey> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/integrations/claude-keys', {
    method: 'POST',
    headers,
    body: JSON.stringify({ salonId, label }),
  });
  return readJson<CreatedClaudeConnectorKey>(res, 'Não foi possível criar a chave.');
}

export async function revokeClaudeConnectorKey(salonId: string, keyId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/integrations/claude-keys/revoke', {
    method: 'POST',
    headers,
    body: JSON.stringify({ salonId, keyId }),
  });
  await readJson<{ ok: boolean }>(res, 'Não foi possível revogar a chave.');
}
