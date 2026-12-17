import React, { useEffect, useState } from 'react';
import { FileText, Image as ImageIcon, Loader2, Mic, Play } from 'lucide-react';
import { fetchCrmMediaObjectUrl } from '@/services/crmService';
import type { CrmMessage } from '../../types';

interface CrmMediaContentProps {
  salonId: string;
  message: CrmMessage;
}

/**
 * Mostra a foto, o áudio, o vídeo ou o documento de uma mensagem do WhatsApp.
 * Fotos e figurinhas carregam sozinhas; áudio, vídeo e documento só quando a pessoa toca,
 * para não baixar arquivos à toa.
 */
export function CrmMediaContent({ salonId, message }: CrmMediaContentProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const type = message.mediaType || 'text';
  const autoLoad = type === 'image' || type === 'sticker';

  const load = async () => {
    if (url || loading) return;
    setLoading(true);
    setError(null);
    try {
      setUrl(await fetchCrmMediaObjectUrl(salonId, message.conversationId, message.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível abrir o arquivo.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (autoLoad) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message.id]);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  if (!message.mediaId) return null;

  if (error) return <p className="text-[11px] italic opacity-80">{error}</p>;

  if (type === 'image' || type === 'sticker') {
    if (!url) {
      return (
        <div className="flex h-32 w-48 items-center justify-center rounded-lg bg-black/5">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-5 w-5 opacity-60" />}
        </div>
      );
    }
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img src={url} alt={message.mediaCaption || 'Foto enviada no WhatsApp'} className={`rounded-lg ${type === 'sticker' ? 'h-24 w-24 object-contain' : 'max-h-64 max-w-full object-cover'}`} />
      </a>
    );
  }

  if (!url) {
    const label =
      type === 'audio' ? 'Ouvir áudio' : type === 'video' ? 'Ver vídeo' : `Abrir ${message.mediaFileName || 'documento'}`;
    const Icon = type === 'audio' ? Mic : type === 'video' ? Play : FileText;
    return (
      <button
        type="button"
        onClick={() => void load()}
        className="flex items-center gap-2 rounded-lg border border-current/20 bg-black/5 px-3 py-2 text-xs font-semibold"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
        {label}
      </button>
    );
  }

  if (type === 'audio') return <audio src={url} controls autoPlay className="h-10 w-60 max-w-full" />;
  if (type === 'video') return <video src={url} controls autoPlay className="max-h-64 max-w-full rounded-lg" />;
  return (
    <a href={url} download={message.mediaFileName || 'documento'} className="flex items-center gap-2 text-xs font-semibold underline">
      <FileText className="h-4 w-4" /> Baixar {message.mediaFileName || 'documento'}
    </a>
  );
}
