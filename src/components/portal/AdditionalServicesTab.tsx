import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { ArrowRight, Check, Loader2, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { PortalService } from '@/components/portal/portalServices';

interface AdditionalServicesTabProps {
  currentUser: any;
  agencyName: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
}

/** Serviços que a agência oferece (definidos por ela no painel). O cliente pede um orçamento. */
export default function AdditionalServicesTab({ currentUser, agencyName, clientName, clientEmail, clientPhone }: AdditionalServicesTabProps) {
  const [services, setServices] = useState<PortalService[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedService, setSelectedService] = useState<PortalService | null>(null);
  const [requestNotes, setRequestNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [filterCategory, setFilterCategory] = useState<string>('all');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const idToken = await currentUser?.getIdToken?.();
        const res = await fetch('/api/client-portal/portal-services', { headers: { Authorization: `Bearer ${idToken}` } });
        const body = await res.json().catch(() => ({}));
        if (alive && res.ok) setServices(Array.isArray(body.data) ? body.data : []);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentUser]);

  const categories = useMemo(() => [...new Set(services.map((s) => s.category || 'Outros'))], [services]);
  const filteredServices = services.filter((s) => filterCategory === 'all' || (s.category || 'Outros') === filterCategory);

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedService) return;
    try {
      setSubmitting(true);
      const idToken = await currentUser?.getIdToken?.();
      const res = await fetch('/api/client-portal/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          serviceId: selectedService.id,
          serviceName: selectedService.name,
          category: selectedService.category,
          notes: requestNotes.trim(),
          clientName: clientName || currentUser?.displayName || 'Cliente',
          clientEmail: clientEmail || currentUser?.email || '',
          clientPhone: clientPhone || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao registrar a solicitação.');
      toast.success(`Pedido de "${selectedService.name}" enviado! A equipe da ${agencyName} vai falar com você.`);
      setSelectedService(null);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao enviar o pedido.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#0A261E] border border-[#17473A] p-6 rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs text-[#DFC498] font-semibold uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            Serviços da {agencyName}
          </div>
          <h3 className="text-xl font-bold text-white">Contratar serviços</h3>
          <p className="text-xs text-[#8FAEA2] max-w-xl leading-relaxed">
            Escolha um serviço e peça um orçamento. A equipe da <strong className="text-white">{agencyName}</strong> responde com a proposta e os prazos.
          </p>
        </div>
        <div className="bg-white/5 border border-white/10 px-4 py-2.5 rounded-xl text-xs text-[#DFC498] font-medium flex items-center gap-2 shrink-0">
          <ShieldCheck className="w-4 h-4 text-emerald-400" /> Atendimento personalizado
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center text-[#8FAEA2]">
          <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#DFC498]" />
          Carregando serviços...
        </div>
      ) : services.length === 0 ? (
        <div className="p-10 text-center text-sm text-[#8FAEA2] bg-[#0A261E] border border-[#17473A] rounded-2xl">
          Em breve os serviços aparecem aqui. Enquanto isso, fale com a {agencyName} pelo WhatsApp.
        </div>
      ) : (
        <>
          {categories.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 bg-[#082019] p-3 rounded-xl border border-white/5 text-xs">
              {['all', ...categories].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setFilterCategory(cat)}
                  className={`px-3 py-1 rounded-lg transition-colors ${
                    filterCategory === cat ? 'bg-[#DFC498] text-[#04140F] font-bold' : 'bg-white/5 text-[#8FAEA2] hover:text-white'
                  }`}
                >
                  {cat === 'all' ? `Todos (${services.length})` : cat}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredServices.map((service) => (
              <Card key={service.id} className="bg-[#0A261E] border-[#17473A] hover:border-[#DFC498]/40 transition-all flex flex-col justify-between shadow-xl">
                <CardHeader className="space-y-2 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge className="bg-[#DFC498]/15 text-[#DFC498] border-[#DFC498]/30 text-[10px]">{service.category || 'Outros'}</Badge>
                    {service.estimatedDelivery && <span className="text-[10px] text-[#8FAEA2] font-mono">{service.estimatedDelivery}</span>}
                  </div>
                  <CardTitle className="text-base font-bold text-white leading-snug">{service.name}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 pt-0">
                  {service.description && <p className="text-xs text-[#8FAEA2] leading-relaxed">{service.description}</p>}
                  {service.deliverables?.length > 0 && (
                    <div className="space-y-1.5 bg-black/25 p-3 rounded-xl border border-white/5 text-xs">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-white block">O que está incluso</span>
                      <ul className="space-y-1 text-[#8FAEA2] text-[11px]">
                        {service.deliverables.map((d, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <span>{d}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <Button
                    onClick={() => {
                      setSelectedService(service);
                      setRequestNotes('');
                    }}
                    className="w-full bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-9 rounded-xl gap-2 shadow"
                  >
                    Pedir orçamento <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      <Dialog open={!!selectedService} onOpenChange={(open) => !open && setSelectedService(null)}>
        <DialogContent className="bg-[#0A261E] border-[#17473A] text-white max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <Zap className="w-5 h-5 text-[#DFC498]" />
              {selectedService?.name}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#8FAEA2]">A {agencyName} vai falar com você para apresentar a proposta e alinhar os prazos.</DialogDescription>
          </DialogHeader>
          {selectedService && (
            <form onSubmit={handleSendRequest} className="space-y-3.5 pt-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-[#8FAEA2]">Quer contar algo a mais? (opcional)</Label>
                <Textarea
                  rows={3}
                  value={requestNotes}
                  onChange={(e) => setRequestNotes(e.target.value)}
                  placeholder="Ex.: quero começar no mês que vem."
                  className="bg-black/30 border-white/10 text-white rounded-xl text-xs focus:border-[#DFC498] resize-none"
                />
              </div>
              <div className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-[11px] text-[#8FAEA2] space-y-0.5">
                <p>• Contato: <strong className="text-white">{clientName || 'Cliente'}</strong></p>
                {clientEmail && <p>• E-mail: <strong className="text-white">{clientEmail}</strong></p>}
                {clientPhone && <p>• Telefone: <strong className="text-white">{clientPhone}</strong></p>}
              </div>
              <div className="flex items-center gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setSelectedService(null)} className="flex-1 border-white/10 text-white hover:bg-white/5 rounded-xl h-10 text-xs">
                  Cancelar
                </Button>
                <Button type="submit" disabled={submitting} className="flex-1 bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-bold text-xs h-10 rounded-xl shadow-lg">
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Enviar pedido'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
