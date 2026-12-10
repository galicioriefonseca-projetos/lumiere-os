import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { buildGrowthReport } from '@/lib/growthReport';
import GrowthJourneyView from '@/components/portal/GrowthJourneyView';
import type { ClientApproval, ClientContract, ClientDeliverable, ClientMission, ClientReport } from '@/types';

interface PortalPayload {
  agency: { name: string; phone?: string; email?: string };
  client: { name: string; contactName?: string };
  reports: ClientReport[];
  contracts: ClientContract[];
  approvals: ClientApproval[];
  deliverables: ClientDeliverable[];
  missions?: ClientMission[];
}

/**
 * Relatório completo de evolução: página limpa para "Salvar como PDF" e levar para a
 * conversa de renovação. Usa os mesmos dados do portal (cliente logado ou pré-visualização da agência).
 */
export default function ClientGrowthReportPage() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<PortalPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const previewClient = searchParams.get('previewClient') || '';
  const previewSalon = searchParams.get('previewSalon') || '';

  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    (async () => {
      try {
        const qs = new URLSearchParams();
        if (previewClient) qs.set('clientId', previewClient);
        if (previewSalon) qs.set('salonId', previewSalon);
        const res = await fetch(`/api/client-portal/client-view?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${await currentUser.getIdToken()}` },
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Não foi possível carregar o relatório.');
        if (!cancelled) setData(body);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Erro ao carregar o relatório.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser, previewClient, previewSalon]);

  const report = useMemo(
    () =>
      data
        ? buildGrowthReport({
            reports: data.reports || [],
            contracts: data.contracts || [],
            deliverables: data.deliverables || [],
            approvals: data.approvals || [],
            missions: data.missions || [],
          })
        : null,
    [data]
  );

  useEffect(() => {
    if (data) document.title = `${report?.mode === 'project' ? 'Antes e depois' : 'Relatório de evolução'} · ${data.client.name}`;
  }, [data, report]);

  const backToPortal = () => {
    const qs = new URLSearchParams(searchParams);
    qs.set('tab', 'growth');
    navigate(`/portal?${qs.toString()}`);
  };

  if (loading || !data || !report) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F6F5F2]">
        <Loader2 className="w-6 h-6 animate-spin text-[#8A6D36]" />
      </div>
    );
  }

  const generatedAt = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });

  return (
    <div className="min-h-dvh bg-[#F6F5F2] print:bg-white" style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
      <div className="print:hidden sticky top-0 z-20 border-b border-[#E5E2DC] bg-white/90 backdrop-blur px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <button type="button" onClick={backToPortal} className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B6B6B] hover:text-[#171717]">
            <ArrowLeft className="w-4 h-4" /> Voltar ao portal
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
            style={{ backgroundColor: '#171717', color: '#FFFFFF' }}
          >
            <Printer className="w-4 h-4" /> Salvar em PDF
          </button>
        </div>
      </div>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 print:p-0 space-y-6">
        <header className="rounded-2xl border border-[#E5E2DC] p-6 sm:p-8" style={{ background: 'linear-gradient(150deg,#FFFFFF 40%,#F6F1E6)' }}>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#8A6D36]">{report.mode === 'project' ? 'Relatório antes e depois' : 'Relatório de evolução'}</p>
          <h1 className="mt-2 text-3xl sm:text-4xl font-semibold tracking-tight text-[#171717]">{data.client.name}</h1>
          <p className="mt-2 text-sm text-[#6B6B6B]">
            Preparado por <strong className="text-[#171717]">{data.agency.name}</strong> · {generatedAt}
          </p>
          {report.firstPeriod && report.lastPeriod && (
            <p className="mt-1 text-sm text-[#6B6B6B]">
              Período analisado: {report.firstPeriod} a {report.lastPeriod}
            </p>
          )}
        </header>

        <GrowthJourneyView report={report} agencyName={data.agency.name} clientName={data.client.name} variant="print" />

        <footer className="pt-2 pb-6 text-center text-[11px] text-[#77746D] space-y-1">
          <p>Números tirados dos relatórios mensais publicados pela {data.agency.name}. Métricas sem dado em pelo menos dois meses não entram na comparação.</p>
          {(data.agency.phone || data.agency.email) && (
            <p>
              Fale com a agência: {[data.agency.phone, data.agency.email].filter(Boolean).join(' · ')}
            </p>
          )}
        </footer>
      </main>
    </div>
  );
}
