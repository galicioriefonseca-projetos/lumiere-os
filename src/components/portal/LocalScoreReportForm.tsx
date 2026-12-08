import React, { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Upload, Loader2, Gauge, ShieldCheck, Trash2, Eye, EyeOff } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import type { LocalScoreMetrics } from '../../types';
import LocalScoreReportView from './LocalScoreReportView';

// A Vercel recusa corpos acima de ~4,5 MB; o PDF cresce ~33% ao virar base64.
const MAX_PDF_BYTES = 3.2 * 1024 * 1024;

interface Props {
  clientId: string;
  metrics: LocalScoreMetrics | null;
  onChange: (metrics: LocalScoreMetrics | null) => void;
  /** Preenche título, período e resumo a partir do PDF lido. */
  onParsed: (metrics: LocalScoreMetrics) => void;
  getIdToken: () => Promise<string>;
}

/** Envio do PDF do LocalScore e revisão dos dados antes de publicar. */
export default function LocalScoreReportForm({ clientId, metrics, onChange, onParsed, getIdToken }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const readAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
      reader.readAsDataURL(file);
    });

  const handleFile = async (file?: File) => {
    if (!file) return;
    if (!clientId) {
      toast.error('Selecione primeiro o cliente do relatório.');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      toast.error('Envie o PDF exportado do LocalScore.');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      toast.error('PDF acima de 3 MB. Exporte de novo com menos imagens ou comprima o arquivo.');
      return;
    }
    setLoading(true);
    try {
      const pdfBase64 = await readAsDataUrl(file);
      const idToken = await getIdToken();
      const res = await fetch('/api/client-portal/reports/parse-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ pdfBase64, fileName: file.name, clientId, reportType: 'local_score' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const busy = res.status === 503 || res.status === 504;
        throw new Error(
          data.error ||
            (busy
              ? 'A leitura demorou demais (IA sobrecarregada). Tente de novo em 1 ou 2 minutos.'
              : `Não foi possível ler o PDF (erro ${res.status}).`)
        );
      }
      const parsed = data.parsedData as LocalScoreMetrics;
      onChange(parsed);
      onParsed(parsed);
      toast.success('PDF lido. Revise os dados antes de publicar.');
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao ler o PDF.');
    } finally {
      setLoading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const setNumber = (path: string[], value: string) => {
    if (!metrics) return;
    const next: any = structuredClone(metrics);
    let target = next;
    for (const key of path.slice(0, -1)) target = target[key];
    const n = Number(value);
    target[path[path.length - 1]] = Number.isFinite(n) ? n : 0;
    onChange(next);
  };

  const removeRecommendation = (index: number) => {
    if (!metrics) return;
    onChange({ ...metrics, recommendations: metrics.recommendations.filter((_, i) => i !== index) });
  };

  return (
    <div className="p-3.5 rounded-xl bg-black/30 border border-[#DFC498]/30 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-[#DFC498] flex items-center gap-1.5 uppercase tracking-wider">
          <Gauge className="w-3.5 h-3.5" /> Relatório LocalScore
        </span>
        <span className="text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
          <ShieldCheck className="w-3 h-3" /> Plano comercial não vai para o cliente
        </span>
      </div>

      <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
      <button
        type="button"
        disabled={loading}
        onClick={() => fileRef.current?.click()}
        className="w-full border border-dashed border-[#DFC498]/40 hover:border-[#DFC498] rounded-xl p-4 text-xs text-[#8FAEA2] hover:text-white flex flex-col items-center gap-1.5 transition-colors disabled:opacity-60"
      >
        {loading ? <Loader2 className="w-5 h-5 animate-spin text-[#DFC498]" /> : <Upload className="w-5 h-5 text-[#DFC498]" />}
        {loading ? 'Lendo o PDF com IA…' : metrics ? 'Enviar outro PDF do LocalScore' : 'Enviar o PDF do LocalScore (até 3 MB)'}
        {!clientId && <span className="text-amber-300">Selecione o cliente antes de enviar.</span>}
      </button>

      {metrics && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {([
              ['Nota geral', ['score']],
              ['Reputação', ['pillars', 'reputation']],
              ['Otimização', ['pillars', 'optimization']],
              ['Mídia', ['pillars', 'media']],
              ['Saúde cadastral', ['pillars', 'registry']],
            ] as Array<[string, string[]]>).map(([label, path]) => (
              <div key={label} className="space-y-1">
                <Label className="text-[10px] text-[#8FAEA2]">{label}</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={path.reduce((acc: any, k) => acc?.[k], metrics) ?? 0}
                  onChange={(e) => setNumber(path, e.target.value)}
                  className="bg-black/40 border-white/10 text-white rounded-xl h-9 text-xs"
                />
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-[#8FAEA2] cursor-pointer">
            <input
              type="checkbox"
              checked={metrics.showCompetitorNames}
              onChange={(e) => onChange({ ...metrics, showCompetitorNames: e.target.checked })}
              className="accent-[#DFC498]"
            />
            {metrics.showCompetitorNames ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            Mostrar nomes dos concorrentes ao cliente (desligado: só a posição)
          </label>

          {metrics.recommendations.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-[11px] text-[#8FAEA2]">Próximos passos que o cliente vai ver</Label>
              {metrics.recommendations.map((r, i) => (
                <div key={i} className="flex items-start justify-between gap-2 bg-black/30 border border-white/5 rounded-lg px-2.5 py-1.5">
                  <span className="text-xs text-white">{r.title}</span>
                  <button
                    type="button"
                    onClick={() => removeRecommendation(i)}
                    className="text-[#8FAEA2] hover:text-red-300 shrink-0"
                    aria-label={`Remover recomendação ${r.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="text-xs text-[#DFC498] hover:underline flex items-center gap-1"
          >
            <Eye className="w-3.5 h-3.5" /> {showPreview ? 'Esconder prévia' : 'Ver como o cliente vai ver'}
          </button>
          {showPreview && (
            <div className="rounded-xl border border-white/10 p-3 bg-[#0A261E]">
              <LocalScoreReportView metrics={metrics} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
