import React, { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Plug, ShieldOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ClaudeConnectorKey,
  CreatedClaudeConnectorKey,
  createClaudeConnectorKey,
  listClaudeConnectorKeys,
  revokeClaudeConnectorKey,
} from '@/services/claudeConnectorService';

interface ClaudeConnectorPanelProps {
  salonId: string;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export default function ClaudeConnectorPanel({ salonId }: ClaudeConnectorPanelProps) {
  const [keys, setKeys] = useState<ClaudeConnectorKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('Claude');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedClaudeConnectorKey | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setKeys(await listClaudeConnectorKeys(salonId));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível carregar as chaves.');
    } finally {
      setLoading(false);
    }
  }, [salonId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const result = await createClaudeConnectorKey(salonId, label.trim() || 'Claude');
      setCreated(result);
      toast.success('Chave criada. Copie o endereço agora: ele não aparece de novo.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível criar a chave.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (keyId: string) => {
    setRevokingId(keyId);
    try {
      await revokeClaudeConnectorKey(salonId, keyId);
      toast.success('Chave revogada. O Claude perdeu o acesso por ela.');
      if (created?.key.id === keyId) setCreated(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível revogar a chave.');
    } finally {
      setRevokingId(null);
    }
  };

  const copyUrl = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.connectorUrl);
      toast.success('Endereço copiado.');
    } catch {
      toast.error('Não foi possível copiar. Selecione o texto e copie manualmente.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-card border border-border rounded-xl p-4 space-y-2">
        <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <Plug className="w-4 h-4" /> Conectar ao Claude
        </h4>
        <p className="text-xs text-muted-foreground">
          Gere um endereço de conector e cole em Configurações do Claude como conector personalizado. O Claude
          passa a ler o funil, criar leads, mudar etapas, marcar o próximo contato e adicionar notas. Ele não
          apaga nada e só enxerga este salão.
        </p>
        <p className="text-xs text-muted-foreground">
          O endereço funciona como uma senha: não compartilhe. Se vazar, revogue a chave abaixo e gere outra.
        </p>
      </div>

      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <Label className="text-xs">Nome da chave</Label>
            <Input
              value={label}
              maxLength={60}
              onChange={(e) => setLabel(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={creating}
            onClick={handleCreate}
            className="h-8 px-3 bg-[#171717] text-white text-xs gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5" /> {creating ? 'Gerando...' : 'Gerar endereço do conector'}
          </Button>
        </div>

        {created && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
            <p className="text-xs font-medium text-amber-900">
              Copie agora. Por segurança, este endereço não aparece de novo.
            </p>
            <div className="flex items-center gap-2">
              <Input readOnly value={created.connectorUrl} className="h-8 text-[11px] font-mono" />
              <Button type="button" size="sm" variant="outline" onClick={copyUrl} className="h-8 gap-1.5 text-xs">
                <Copy className="w-3.5 h-3.5" /> Copiar
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-center text-xs text-muted-foreground">Carregando chaves...</div>
        ) : keys.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">Nenhuma chave criada ainda.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-secondary/50 text-muted-foreground">
                  <th className="py-2.5 px-4 font-medium">Nome</th>
                  <th className="py-2.5 px-4 font-medium">Final</th>
                  <th className="py-2.5 px-4 font-medium">Criada</th>
                  <th className="py-2.5 px-4 font-medium">Último uso</th>
                  <th className="py-2.5 px-4 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-3 px-4 font-medium text-foreground">{k.label}</td>
                    <td className="py-3 px-4 font-mono text-muted-foreground">…{k.suffix}</td>
                    <td className="py-3 px-4 text-muted-foreground">{formatDateTime(k.createdAt)}</td>
                    <td className="py-3 px-4 text-muted-foreground">{formatDateTime(k.lastUsedAt)}</td>
                    <td className="py-3 px-4 text-right">
                      {k.revokedAt ? (
                        <span className="text-[11px] text-rose-700">Revogada</span>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={revokingId === k.id}
                          onClick={() => handleRevoke(k.id)}
                          className="h-7 px-2 text-[11px] gap-1 text-rose-700"
                        >
                          <ShieldOff className="w-3.5 h-3.5" /> Revogar
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
