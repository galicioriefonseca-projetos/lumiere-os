import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Gift, Instagram, Loader2, MessageCircle, Sparkles, Wallet } from 'lucide-react';
import { copyTextToClipboard } from '@/lib/utils';
import {
  generateProCaption,
  generateProFollowup,
  getMyLumiWallet,
  purchaseMyLumiCredits,
  type LumiPersonalWallet,
} from '@/services/lumiCreditsService';

const card = 'rounded-2xl border border-white/10 bg-zinc-950 p-5';
const field =
  'w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-[#D4AF37]';
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Ferramentas da Lumi para o profissional, pagas pela carteira pessoal. */
/** `canContactClients`: a proprietária liberou o contato direto das profissionais com as clientes do salão. */
export function LumiProfessionalTools({ canContactClients = false }: { canContactClients?: boolean }) {
  const [wallet, setWallet] = useState<LumiPersonalWallet | null>(null);
  const [loading, setLoading] = useState(true);

  // Legenda
  const [service, setService] = useState('');
  const [details, setDetails] = useState('');
  const [city, setCity] = useState('');
  const [tone, setTone] = useState<'descontraido' | 'elegante' | 'tecnico'>('descontraido');
  const [caption, setCaption] = useState('');
  const [captionLoading, setCaptionLoading] = useState(false);

  // Retorno
  const [clientName, setClientName] = useState('');
  const [fuService, setFuService] = useState('');
  const [goal, setGoal] = useState<'retorno' | 'agradecimento' | 'avaliacao' | 'manutencao'>('retorno');
  const [days, setDays] = useState('');
  const [followup, setFollowup] = useState('');
  const [fuLoading, setFuLoading] = useState(false);

  // Compra
  const [cpf, setCpf] = useState('');
  const [buying, setBuying] = useState<string | null>(null);

  const load = async () => {
    try {
      setWallet(await getMyLumiWallet());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível carregar seus créditos.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const priceOf = (feature: string) => wallet?.actions.find((a) => a.feature === feature)?.credits ?? 1;

  const runCaption = async () => {
    if (service.trim().length < 2) return toast.error('Diga qual foi o serviço.');
    setCaptionLoading(true);
    try {
      const r = await generateProCaption({
        service: service.trim(),
        details: details.trim() || undefined,
        city: city.trim() || undefined,
        tone,
        withHashtags: true,
      });
      setCaption(r.text);
      toast.success(`Legenda pronta · ${r.creditsCharged} crédito(s) usado(s).`);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível gerar a legenda.');
    } finally {
      setCaptionLoading(false);
    }
  };

  const runFollowup = async () => {
    if (!clientName.trim() || fuService.trim().length < 2) return toast.error('Informe o nome da cliente e o serviço.');
    setFuLoading(true);
    try {
      const r = await generateProFollowup({
        clientFirstName: clientName.trim().split(/\s+/)[0],
        service: fuService.trim(),
        goal,
        daysSince: days ? Number(days) : undefined,
      });
      setFollowup(r.text);
      toast.success(`Mensagem pronta · ${r.creditsCharged} crédito(s) usado(s).`);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível gerar a mensagem.');
    } finally {
      setFuLoading(false);
    }
  };

  const buy = async (packId: string) => {
    const tab = window.open('', '_blank');
    setBuying(packId);
    try {
      const r = await purchaseMyLumiCredits(packId, cpf.replace(/\D/g, '') || undefined);
      if (tab) tab.location.href = r.invoiceUrl;
      else window.location.href = r.invoiceUrl;
      toast.success('Fatura gerada no seu nome. Os créditos entram assim que o pagamento for confirmado.');
      void load();
    } catch (err) {
      tab?.close();
      toast.error(err instanceof Error ? err.message : 'Não foi possível gerar a fatura.');
    } finally {
      setBuying(null);
    }
  };

  const copy = async (text: string) => {
    if (await copyTextToClipboard(text)) toast.success('Copiado!');
    else toast.error('Não foi possível copiar.');
  };

  if (loading) {
    return (
      <div className="flex justify-center p-10">
        <Loader2 className="h-6 w-6 animate-spin text-[#D4AF37]" />
      </div>
    );
  }
  if (!wallet) return null;

  const noCredits = wallet.total <= 0;

  return (
    <div className="space-y-5">
      <div className={`${card} flex flex-wrap items-center justify-between gap-4`}>
        <div className="flex items-center gap-3">
          <Wallet className="h-6 w-6 text-[#D4AF37]" />
          <div>
            <p className="text-2xl font-semibold tabular-nums text-white">{wallet.total}</p>
            <p className="text-xs text-zinc-500">seus créditos da Lumi</p>
          </div>
        </div>
        <div className="text-xs text-zinc-400 space-y-0.5 text-right">
          {wallet.bonus > 0 && (
            <p className="flex items-center justify-end gap-1">
              <Gift className="h-3.5 w-3.5 text-[#D4AF37]" /> {wallet.bonus} de bonificação
              {wallet.salonName ? ` de ${wallet.salonName}` : ''}
            </p>
          )}
          <p>{wallet.purchased} comprados por você</p>
          <p className="text-zinc-600">A bonificação é usada primeiro.</p>
        </div>
      </div>

      {!wallet.enabled && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          As ferramentas de IA da Lumi estão sendo ativadas. Em breve você poderá usá-las aqui.
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <div className={card}>
          <div className="flex items-center gap-2">
            <Instagram className="h-5 w-5 text-[#D4AF37]" />
            <h3 className="font-semibold text-white">Legenda para o seu Instagram</h3>
          </div>
          <p className="mt-1 text-xs text-zinc-500">Postou um trabalho? A Lumi escreve a legenda. {priceOf('pro_caption')} crédito(s).</p>
          <div className="mt-3 space-y-2">
            <input className={field} value={service} onChange={(e) => setService(e.target.value)} placeholder="Serviço (ex.: mechas loiro perolado)" />
            <textarea className={`${field} min-h-16`} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Detalhes (opcional): técnica, produto, como ficou..." />
            <div className="grid grid-cols-2 gap-2">
              <input className={field} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Cidade (opcional)" />
              <select className={field} value={tone} onChange={(e) => setTone(e.target.value as typeof tone)}>
                <option value="descontraido">Descontraído</option>
                <option value="elegante">Elegante</option>
                <option value="tecnico">Técnico</option>
              </select>
            </div>
            <button
              onClick={() => void runCaption()}
              disabled={captionLoading || noCredits || !wallet.enabled}
              className="w-full rounded-xl bg-[#D4AF37] px-4 py-2 text-sm font-bold text-black disabled:opacity-40"
            >
              {captionLoading ? 'Escrevendo...' : 'Gerar legenda'}
            </button>
          </div>
          {caption && (
            <div className="mt-3 rounded-xl border border-white/10 bg-black/40 p-3">
              <p className="whitespace-pre-wrap text-sm text-zinc-200">{caption}</p>
              <button onClick={() => void copy(caption)} className="mt-2 flex items-center gap-1 text-xs text-[#D4AF37]">
                <Copy className="h-3.5 w-3.5" /> Copiar
              </button>
            </div>
          )}
        </div>

        {canContactClients && (
        <div className={card}>
          <div className="flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-[#D4AF37]" />
            <h3 className="font-semibold text-white">Mensagem para sua cliente</h3>
          </div>
          <p className="mt-1 text-xs text-zinc-500">Retorno, agradecimento, avaliação ou manutenção. {priceOf('pro_followup')} crédito(s).</p>
          <div className="mt-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <input className={field} value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Nome da cliente" />
              <input className={field} value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} placeholder="Há quantos dias? (opcional)" inputMode="numeric" />
            </div>
            <input className={field} value={fuService} onChange={(e) => setFuService(e.target.value)} placeholder="Serviço feito" />
            <select className={field} value={goal} onChange={(e) => setGoal(e.target.value as typeof goal)}>
              <option value="retorno">Convidar para voltar</option>
              <option value="agradecimento">Agradecer a visita</option>
              <option value="avaliacao">Pedir avaliação no Google</option>
              <option value="manutencao">Lembrar da manutenção</option>
            </select>
            <button
              onClick={() => void runFollowup()}
              disabled={fuLoading || noCredits || !wallet.enabled}
              className="w-full rounded-xl bg-[#D4AF37] px-4 py-2 text-sm font-bold text-black disabled:opacity-40"
            >
              {fuLoading ? 'Escrevendo...' : 'Gerar mensagem'}
            </button>
          </div>
          {followup && (
            <div className="mt-3 rounded-xl border border-white/10 bg-black/40 p-3">
              <p className="whitespace-pre-wrap text-sm text-zinc-200">{followup}</p>
              <button onClick={() => void copy(followup)} className="mt-2 flex items-center gap-1 text-xs text-[#D4AF37]">
                <Copy className="h-3.5 w-3.5" /> Copiar
              </button>
            </div>
          )}
        </div>
        )}
      </div>

      <div className={card}>
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-[#D4AF37]" />
          <h3 className="font-semibold text-white">Comprar créditos para você</h3>
        </div>
        <p className="mt-1 text-xs text-zinc-500">
          A cobrança sai no seu nome (CPF) e os créditos são seus, mesmo se você mudar de salão.
        </p>
        {!wallet.hasBillingProfile && (
          <input
            className={`${field} mt-3 max-w-xs`}
            value={cpf}
            onChange={(e) => setCpf(e.target.value.replace(/[^\d.-]/g, '').slice(0, 14))}
            placeholder="Seu CPF (só na primeira compra)"
            inputMode="numeric"
          />
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {wallet.packs.map((p) => (
            <div key={p.id} className="rounded-xl border border-white/10 bg-black/30 p-3">
              <p className="text-xl font-semibold tabular-nums text-white">{p.credits}</p>
              <p className="text-xs text-zinc-500">créditos · {money(p.priceBrl)}</p>
              <button
                onClick={() => void buy(p.id)}
                disabled={buying !== null || !wallet.enabled}
                className="mt-2 w-full rounded-lg border border-[#D4AF37]/60 px-3 py-1.5 text-xs text-[#D4AF37] disabled:opacity-40"
              >
                {!wallet.enabled ? 'Em breve' : buying === p.id ? 'Gerando...' : 'Comprar'}
              </button>
            </div>
          ))}
        </div>
        {wallet.pendingPurchases.length > 0 && (
          <div className="mt-3 space-y-1">
            {wallet.pendingPurchases.map((p) => (
              <a key={p.id} href={p.invoiceUrl} target="_blank" rel="noreferrer" className="block text-xs text-[#D4AF37] underline">
                Fatura pendente: {p.credits} créditos · {money(p.priceBrl)}
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
