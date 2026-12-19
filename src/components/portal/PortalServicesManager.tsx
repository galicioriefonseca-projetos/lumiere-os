import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Eye, EyeOff, Loader2, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { SUGGESTED_PORTAL_SERVICES, type PortalService } from './portalServices';

type Draft = { id?: string; name: string; category: string; description: string; deliverables: string; estimatedDelivery: string; active: boolean; order?: number };
const emptyDraft: Draft = { name: '', category: '', description: '', deliverables: '', estimatedDelivery: '', active: true };

/** A agência define os serviços que aparecem para os clientes em "Contratar serviços". */
export default function PortalServicesManager({ currentUser }: { currentUser: any }) {
  const [services, setServices] = useState<PortalService[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);

  const api = useCallback(
    async (path: string, init?: RequestInit) => {
      const idToken = await currentUser?.getIdToken?.();
      const res = await fetch(`/api/client-portal${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}`, ...(init?.headers || {}) },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Não foi possível concluir.');
      return body;
    },
    [currentUser]
  );

  const load = useCallback(async () => {
    try {
      const body = await api('/portal-services');
      setServices(Array.isArray(body.data) ? body.data : []);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (payload: Partial<PortalService> & { name: string }) => {
    await api('/portal-services', { method: 'POST', body: JSON.stringify(payload) });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draft.name.trim()) return;
    setSaving(true);
    try {
      await save({
        id: draft.id,
        name: draft.name,
        category: draft.category,
        description: draft.description,
        deliverables: draft.deliverables.split('\n').map((x) => x.trim()).filter(Boolean),
        estimatedDelivery: draft.estimatedDelivery,
        active: draft.active,
        order: draft.order,
      });
      toast.success('Serviço salvo.');
      setDraft(null);
      await load();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (s: PortalService) => {
    try {
      await save({ ...s, active: !s.active });
      await load();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const remove = async (s: PortalService) => {
    if (!confirm(`Excluir o serviço "${s.name}"? Os pedidos já feitos continuam na lista.`)) return;
    try {
      await api(`/portal-services/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
      await load();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const useSuggestions = async () => {
    setSaving(true);
    try {
      let order = Date.now();
      for (const s of SUGGESTED_PORTAL_SERVICES) await save({ ...s, order: order++ });
      toast.success('Serviços sugeridos adicionados. Edite à vontade.');
      await load();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[#0A261E] border border-[#17473A] rounded-2xl p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white">Serviços que você oferece</h3>
          <p className="text-xs text-[#8FAEA2]">É o que os clientes veem em "Contratar serviços" na Área do Cliente. Serviços ocultos não aparecem para eles.</p>
        </div>
        <div className="flex gap-2">
          {!loading && services.length === 0 && (
            <Button onClick={useSuggestions} disabled={saving} size="sm" variant="outline" className="border-[#DFC498]/40 bg-[#DFC498]/10 text-[#DFC498] hover:bg-[#DFC498]/20 text-xs h-9 rounded-xl gap-1.5">
              <Sparkles className="w-3.5 h-3.5" /> Começar com os serviços da GF
            </Button>
          )}
          <Button onClick={() => setDraft({ ...emptyDraft })} size="sm" className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-9 rounded-xl gap-1.5">
            <Plus className="w-3.5 h-3.5" /> Novo serviço
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="py-6 text-center text-[#8FAEA2] text-xs">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-[#DFC498]" /> Carregando serviços...
        </div>
      ) : services.length === 0 ? (
        <p className="py-4 text-center text-xs text-[#8FAEA2]">Nenhum serviço cadastrado. Os clientes ainda não veem nada em "Contratar serviços".</p>
      ) : (
        <ul className="divide-y divide-[#17473A]">
          {services.map((s) => (
            <li key={s.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-sm font-semibold ${s.active === false ? 'text-[#8FAEA2] line-through' : 'text-white'}`}>{s.name}</span>
                  <Badge className="bg-[#DFC498]/15 text-[#DFC498] border-[#DFC498]/30 text-[10px]">{s.category || 'Outros'}</Badge>
                  {s.active === false && <Badge className="bg-white/5 text-[#8FAEA2] border-white/10 text-[10px]">Oculto</Badge>}
                </div>
                {s.description && <p className="text-xs text-[#8FAEA2] truncate max-w-xl">{s.description}</p>}
              </div>
              <div className="flex gap-1.5 shrink-0">
                <Button onClick={() => toggleActive(s)} size="sm" variant="ghost" className="h-8 px-2 text-[#8FAEA2] hover:text-white hover:bg-white/5" title={s.active === false ? 'Mostrar para os clientes' : 'Ocultar dos clientes'}>
                  {s.active === false ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                </Button>
                <Button
                  onClick={() =>
                    setDraft({
                      id: s.id,
                      name: s.name,
                      category: s.category || '',
                      description: s.description || '',
                      deliverables: (s.deliverables || []).join('\n'),
                      estimatedDelivery: s.estimatedDelivery || '',
                      active: s.active !== false,
                      order: s.order,
                    })
                  }
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-[#8FAEA2] hover:text-white hover:bg-white/5"
                  title="Editar"
                >
                  <Pencil className="w-4 h-4" />
                </Button>
                <Button onClick={() => remove(s)} size="sm" variant="ghost" className="h-8 px-2 text-red-300 hover:text-red-200 hover:bg-red-500/10" title="Excluir">
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">{draft?.id ? 'Editar serviço' : 'Novo serviço'}</DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">Escreva como o cliente vai ler. Evite prometer posição no Google ou número de clientes.</DialogDescription>
          </DialogHeader>
          {draft && (
            <form onSubmit={handleSubmit} className="space-y-3 pt-1">
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Nome do serviço</Label>
                <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required maxLength={120} className="bg-black/30 border-white/10 text-white text-xs rounded-xl" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-[#8FAEA2]">Categoria</Label>
                  <Input value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} placeholder="Google, Instagram, Site..." maxLength={60} className="bg-black/30 border-white/10 text-white text-xs rounded-xl" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-[#8FAEA2]">Prazo</Label>
                  <Input value={draft.estimatedDelivery} onChange={(e) => setDraft({ ...draft, estimatedDelivery: e.target.value })} placeholder="Ex.: 30 dias" maxLength={80} className="bg-black/30 border-white/10 text-white text-xs rounded-xl" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Descrição</Label>
                <Textarea rows={3} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} maxLength={600} className="bg-black/30 border-white/10 text-white text-xs rounded-xl resize-none" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">O que está incluso (um item por linha)</Label>
                <Textarea rows={4} value={draft.deliverables} onChange={(e) => setDraft({ ...draft, deliverables: e.target.value })} className="bg-black/30 border-white/10 text-white text-xs rounded-xl resize-none" />
              </div>
              <label className="flex items-center gap-2 text-xs text-[#8FAEA2] cursor-pointer">
                <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
                Mostrar para os clientes
              </label>
              <div className="flex gap-2 pt-1">
                <Button type="button" variant="outline" onClick={() => setDraft(null)} className="flex-1 border-white/10 text-white hover:bg-white/5 rounded-xl h-10 text-xs">
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving} className="flex-1 bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-10 rounded-xl">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Salvar'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
