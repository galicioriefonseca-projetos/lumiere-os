import React, { useRef, useState } from 'react';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import SalonLogo from './SalonLogo';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Logo do salão (white label do salão). Aparece no painel do salão, na página de
 * agendamento online e na confirmação de horário. A marca LumièreOS continua no menu,
 * no login e no ícone do aplicativo.
 */
export default function SalonLogoSettingsCard() {
  const { currentUser, salonData, userData, isPlatformAdmin } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const canEdit = isPlatformAdmin || ['owner', 'admin', 'manager'].includes(String(userData?.role || ''));
  if (!salonData?.id) return null;
  const logoUrl = salonData.branding?.logoUrl || null;

  const call = async (method: 'POST' | 'DELETE', body: Record<string, unknown>) => {
    if (!currentUser) throw new Error('Faça login novamente.');
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/branding/logo', {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) throw new Error(data.error || 'Não foi possível salvar a logo.');
  };

  const onFile = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Escolha um arquivo de imagem (PNG, JPG, WEBP ou SVG).');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error('A imagem passa de 5 MB. Use um arquivo menor.');
      return;
    }
    setBusy(true);
    try {
      await call('POST', { salonId: salonData.id, imageBase64: await readAsDataUrl(file) });
      toast.success('Logo do salão atualizada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar a logo.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const onRemove = async () => {
    setBusy(true);
    try {
      await call('DELETE', { salonId: salonData.id });
      toast.success('Logo removida.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível remover a logo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-[#E5E2DC] bg-white p-5 md:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center gap-5">
        <SalonLogo name={salonData.name} logoUrl={logoUrl} size={88} />
        <div className="flex-1 min-w-0">
          <h3 className="text-base font-semibold text-[#171717]">Logo do salão</h3>
          <p className="mt-1 text-xs text-[#5E5B55] leading-relaxed">
            Aparece no painel do seu salão, na página de agendamento online e na confirmação de horário enviada aos
            clientes. O nome e a logo do LumièreOS continuam no menu, no login e no ícone do aplicativo.
          </p>
          <p className="mt-1 text-[11px] text-[#8A867E]">PNG com fundo transparente fica melhor. Até 5 MB.</p>
        </div>
        {canEdit ? (
          <div className="flex sm:flex-col gap-2 shrink-0">
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="h-10 px-4 rounded-full bg-[#171717] hover:bg-[#2B2B2B] text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
              {logoUrl ? 'Trocar logo' : 'Enviar logo'}
            </button>
            {logoUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={onRemove}
                className="h-10 px-4 rounded-full border border-[#E5E2DC] text-sm font-medium text-[#8A3B2E] inline-flex items-center gap-2 hover:bg-[#FBF3F1] disabled:opacity-60 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" /> Remover
              </button>
            )}
          </div>
        ) : (
          <p className="text-xs text-[#8A867E] shrink-0">Só o proprietário ou o gerente pode alterar.</p>
        )}
      </div>
    </section>
  );
}
