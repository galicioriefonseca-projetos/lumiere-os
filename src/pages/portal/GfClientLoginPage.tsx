import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { GoogleAuthProvider, sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPopup } from 'firebase/auth';
import { ArrowLeft, ArrowRight, BarChart3, CheckCircle2, Eye, EyeOff, FileText, KeyRound, Loader2, Mail, Sparkles } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { translateAuthError } from '@/lib/auth-helpers';

/**
 * Área do Cliente GF: entrada dos clientes da GF Soluções Digitais, com a identidade visual da GF
 * e a indicação de que o sistema é o LumièreOS. O cliente entra com o e-mail que a GF cadastrou:
 * pelo Google, ou criando a senha pelo link que chega no e-mail. Não há convite nem link que expira.
 */

const GF = { navy: '#101B35', navySoft: '#1B2A4D', green: '#20C997', greenDark: '#17A57C' };

const HIGHLIGHTS = [
  { icon: BarChart3, title: 'Relatórios do seu Google', text: 'Veja como sua empresa está aparecendo e evoluindo.' },
  { icon: CheckCircle2, title: 'Plano de ação', text: 'O que a GF está fazendo e o que depende de você.' },
  { icon: FileText, title: 'Contratos e serviços', text: 'Seus documentos e novos serviços num só lugar.' },
];

const inputClass =
  'w-full pl-10 pr-4 py-3 bg-[#F6F8FB] border border-[#D5DCE6] hover:border-[#20C997]/60 focus:border-[#20C997] focus:bg-white focus:outline-none rounded-xl text-sm text-[#101B35] placeholder:text-slate-400 transition-colors';

function GfMark({ size = 44 }: { size?: number }) {
  return (
    <div
      className="rounded-full flex items-center justify-center font-black tracking-tight shrink-0"
      style={{ width: size, height: size, background: '#FFFFFF', color: GF.navy, fontSize: size * 0.38, boxShadow: `inset 0 0 0 3px ${GF.green}` }}
      aria-hidden
    >
      GF
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden>
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.9-5.5 3.9-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3.1 14.7 2 12 2 6.5 2 2 6.5 2 12s4.5 10 10 10c5.8 0 9.6-4.1 9.6-9.8 0-.7-.1-1.2-.2-1.7H12z" />
    </svg>
  );
}

export default function GfClientLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { currentUser, userData, refreshUserData } = useAuth();
  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const target =
    from?.pathname?.startsWith('/portal') && !from.pathname.startsWith('/portal/entrar') ? `${from.pathname}${from.search || ''}` : '/portal';

  const [mode, setMode] = useState<'login' | 'access'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [linkSent, setLinkSent] = useState(false);

  useEffect(() => {
    document.title = 'Área do Cliente GF · LumièreOS';
  }, []);

  // Já está logado como cliente: vai direto para a Área do Cliente
  useEffect(() => {
    if (currentUser && userData?.role === 'client') navigate(target, { replace: true });
  }, [currentUser, userData, navigate, target]);

  /** Confere no servidor se o e-mail é de um cliente cadastrado e libera o portal. */
  const finishLogin = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setStatusText('Abrindo sua Área do Cliente...');
    const idToken = await user.getIdToken(true);
    const res = await fetch('/api/client-portal/portal-login', { method: 'POST', headers: { Authorization: `Bearer ${idToken}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      await auth.signOut().catch(() => undefined);
      setLoading(false);
      setError(body.error || 'Não foi possível entrar agora. Tente de novo em instantes.');
      return;
    }
    await refreshUserData().catch(() => undefined);
    setLoading(false);
    navigate(target, { replace: true });
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Informe seu e-mail e sua senha.');
      return;
    }
    setLoading(true);
    setError(null);
    setStatusText('Entrando...');
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
      await finishLogin();
    } catch (err: any) {
      setLoading(false);
      const code = String(err?.code || '');
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setError('E-mail ou senha não conferem. Primeira vez aqui? Clique em "Primeiro acesso ou esqueci a senha".');
      } else {
        setError(translateAuthError(code || 'error', err?.message));
      }
    }
  };

  const handleGoogle = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setStatusText('Conectando com o Google...');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
      await finishLogin();
    } catch (err: any) {
      setLoading(false);
      const code = String(err?.code || '');
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
      if (code === 'auth/popup-blocked') {
        setError('O navegador bloqueou a janela do Google. Libere as janelas pop-up deste site (ícone na barra de endereço ou no bloqueador) e tente de novo.');
        return;
      }
      setError(translateAuthError(code || 'error', err?.message));
    }
  };

  /** Primeiro acesso e esqueci a senha: o mesmo link, que chega no e-mail cadastrado. */
  const handleSendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Informe o e-mail que você passou para a GF.');
      return;
    }
    setLoading(true);
    setError(null);
    setStatusText('Preparando seu acesso...');
    try {
      await fetch('/api/client-portal/first-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      setStatusText('Enviando o link...');
      await sendPasswordResetEmail(auth, cleanEmail, { url: `${window.location.origin}/cliente` }).catch(() => undefined);
    } catch {
      // A resposta é sempre a mesma, para não revelar quais e-mails estão cadastrados
    }
    setLoading(false);
    setLinkSent(true);
  };

  const switchMode = (next: 'login' | 'access') => {
    setMode(next);
    setError(null);
    setLinkSent(false);
  };

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-[#F6F8FB]">
      {/* Lado da marca */}
      <aside
        className="relative overflow-hidden lg:w-[46%] px-6 py-8 sm:px-10 lg:px-14 lg:py-12 text-white flex flex-col"
        style={{ background: `linear-gradient(160deg, ${GF.navy} 0%, ${GF.navySoft} 100%)` }}
      >
        <div className="absolute -right-24 -bottom-24 w-80 h-80 rounded-full opacity-20" style={{ background: GF.green }} aria-hidden />
        <div className="relative flex items-center gap-3">
          <GfMark />
          <div className="leading-tight">
            <p className="font-bold text-base">GF Soluções Digitais</p>
            <p className="text-xs text-white/70">Área do Cliente</p>
          </div>
        </div>

        <div className="relative mt-8 lg:mt-auto lg:mb-auto max-w-md">
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold leading-tight">
            Acompanhe o crescimento da sua empresa <span style={{ color: GF.green }}>no Google</span>.
          </h1>
          <p className="mt-3 text-sm text-white/75 hidden sm:block">
            Tudo o que a GF faz pela sua presença digital, num só lugar e quando você quiser.
          </p>
          <ul className="mt-8 space-y-4 hidden lg:block">
            {HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(32,201,151,0.15)' }}>
                  <Icon className="w-4 h-4" style={{ color: GF.green }} />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs text-white/65">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative mt-8 text-[11px] text-white/50 hidden lg:block">
          Sistema LumièreOS, desenvolvido pela GF Soluções Digitais.
        </p>
      </aside>

      {/* Formulário */}
      <main className="flex-1 flex items-center justify-center px-5 py-8 sm:px-8">
        <div className="w-full max-w-md">
          <div className="bg-white rounded-2xl border border-[#E3E8EF] shadow-sm p-6 sm:p-8">
            {mode === 'login' ? (
              <>
                <h2 className="text-xl font-bold" style={{ color: GF.navy }}>Entrar na Área do Cliente</h2>
                <p className="text-sm text-slate-500 mt-1">Use o e-mail que você passou para a GF.</p>

                <button
                  type="button"
                  onClick={handleGoogle}
                  disabled={loading}
                  className="mt-6 w-full py-3 px-4 rounded-xl bg-white hover:bg-slate-50 border border-[#D5DCE6] text-[#101B35] font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
                >
                  <GoogleIcon />
                  Entrar com Google
                </button>

                <div className="relative my-6">
                  <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-[#E3E8EF]" /></div>
                  <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
                    <span className="bg-white px-3 text-slate-400">ou com e-mail e senha</span>
                  </div>
                </div>

                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label htmlFor="gf-email" className="block text-xs font-semibold text-slate-600 mb-1.5">E-mail</label>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input id="gf-email" type="email" autoComplete="email" placeholder="voce@empresa.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="gf-password" className="block text-xs font-semibold text-slate-600 mb-1.5">Senha</label>
                    <div className="relative">
                      <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        id="gf-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        placeholder="Sua senha"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className={`${inputClass} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Esconder senha' : 'Mostrar senha'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#101B35]"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 rounded-xl text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                    style={{ background: GF.navy }}
                  >
                    Entrar <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => switchMode('access')}
                  className="mt-5 w-full text-center text-sm font-semibold hover:underline"
                  style={{ color: GF.greenDark }}
                >
                  Primeiro acesso ou esqueci a senha
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => switchMode('login')} className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#101B35]">
                  <ArrowLeft className="w-3.5 h-3.5" /> Voltar
                </button>
                <h2 className="mt-4 text-xl font-bold" style={{ color: GF.navy }}>Criar ou redefinir sua senha</h2>
                {linkSent ? (
                  <div className="mt-5 rounded-xl border border-[#20C997]/40 bg-[#20C997]/10 p-4 text-sm text-[#0E5E47]">
                    <p className="font-semibold flex items-center gap-2"><Sparkles className="w-4 h-4" /> Pronto! Confira seu e-mail.</p>
                    <p className="mt-2">
                      Se <strong>{email.trim().toLowerCase()}</strong> estiver cadastrado na GF, chega um link em alguns minutos para você
                      criar a sua senha. Olhe também a caixa de spam.
                    </p>
                    <p className="mt-2">Depois de criar a senha, volte aqui e entre com o e-mail e a senha nova.</p>
                  </div>
                ) : (
                  <form onSubmit={handleSendLink} className="mt-5 space-y-4">
                    <p className="text-sm text-slate-500">
                      Digite o e-mail que você passou para a GF. Vamos mandar um link para você criar a sua senha. Se você usa Gmail, pode
                      só voltar e tocar em <strong>Entrar com Google</strong>.
                    </p>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input type="email" autoComplete="email" placeholder="voce@empresa.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-3.5 rounded-xl text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                      style={{ background: GF.green }}
                    >
                      Receber o link no e-mail <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                )}
              </>
            )}

            {loading && (
              <p className="mt-4 flex items-center justify-center gap-2 text-xs text-slate-500" role="status">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> {statusText}
              </p>
            )}
            {error && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
                {error}
              </div>
            )}
          </div>

          <div className="mt-6 flex items-center justify-center gap-2 text-xs text-slate-500">
            <img src="/logo-symbol.png" alt="" className="w-5 h-5 rounded" />
            <span>
              Sistema <strong className="text-slate-700">LumièreOS</strong> · GF Soluções Digitais
            </span>
          </div>
          <p className="mt-2 text-center text-[11px] text-slate-400">
            Problemas para entrar? Fale com a GF pelo WhatsApp que você já usa com a gente.
          </p>
        </div>
      </main>
    </div>
  );
}
