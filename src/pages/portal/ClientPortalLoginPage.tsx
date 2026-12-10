import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { signInWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth';
import { ArrowRight, CheckCircle2, ClipboardCheck, Eye, EyeOff, FileText, KeyRound, Mail, TrendingUp } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { AuthService } from '@/services/AuthService';
import AuthLayout from '@/components/auth/AuthLayout';
import AuthCard from '@/components/auth/AuthCard';
import { translateAuthError } from '@/lib/auth-helpers';

const PORTAL_HIGHLIGHTS = [
  { icon: TrendingUp, title: 'Relatórios', text: 'Os resultados que a agência publica para a sua empresa.' },
  { icon: ClipboardCheck, title: 'Entregas e aprovações', text: 'Acompanhe o que foi feito e aprove o que precisa de você.' },
  { icon: FileText, title: 'Contratos', text: 'Seus documentos sempre à mão, sem depender de link.' },
];

const inputClass =
  'w-full pl-10 pr-4 py-3 bg-[#FAF9F7] border border-[#D8D4CC] hover:border-[#B89B5E]/60 focus:border-[#B89B5E] focus:bg-white focus:outline-none rounded-xl text-sm text-[#171717] placeholder:text-zinc-400 transition-colors';

/** Entrada da Área do Cliente: o cliente da agência entra com a conta criada no convite, quando quiser. */
export default function ClientPortalLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { currentUser, userData, refreshUserData } = useAuth();
  // Volta para onde a pessoa queria ir (ex.: link da pesquisa enviado no WhatsApp)
  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const target = from?.pathname?.startsWith('/portal') && !from.pathname.startsWith('/portal/entrar') ? `${from.pathname}${from.search || ''}` : '/portal';
  const [mode, setMode] = useState<'login' | 'recovery'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recoverySent, setRecoverySent] = useState(false);

  // Já logado como cliente: vai direto ao portal
  useEffect(() => {
    if (currentUser && userData?.role === 'client') {
      navigate(target, { replace: true });
    }
  }, [currentUser, userData, navigate, target]);

  /** Confere no servidor se a conta tem Área do Cliente antes de abrir o portal. */
  const openPortalOrExplain = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setStatusText('Abrindo sua Área do Cliente...');
    const idToken = await user.getIdToken();
    const res = await fetch('/api/client-portal/client-view', { headers: { Authorization: `Bearer ${idToken}` } });
    if (!res.ok) {
      await auth.signOut();
      setLoading(false);
      setError(
        'Não encontramos uma Área do Cliente para este e-mail. Use o link de convite que a agência enviou para criar seu acesso, ou fale com a agência.'
      );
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
      await openPortalOrExplain();
    } catch (err: any) {
      setLoading(false);
      setError(translateAuthError(err?.code || 'error', err?.message));
    }
  };

  const handleGoogle = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setStatusText('Conectando com o Google...');
    try {
      const user = await AuthService.signInWithGoogle();
      if (!user) return; // redirecionamento em andamento (celular/PWA)
      await openPortalOrExplain();
    } catch (err: any) {
      setLoading(false);
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') return;
      setError(translateAuthError(err?.code || 'error', err?.message));
    }
  };

  const handleRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Informe o e-mail da sua conta.');
      return;
    }
    setLoading(true);
    setError(null);
    setStatusText('Enviando link...');
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch {
      // Não revela se o e-mail existe
    }
    setLoading(false);
    setRecoverySent(true);
  };

  return (
    <AuthLayout
      showBackButton={mode === 'recovery'}
      onBackClick={() => {
        setMode('login');
        setRecoverySent(false);
        setError(null);
      }}
      backText="Voltar para o login"
      heading={
        <>
          Sua Área do Cliente, <span className="text-[#C9A45C]">sempre à mão.</span>
        </>
      }
      subheading="Entre com o e-mail do seu acesso para acompanhar o trabalho da agência quando quiser."
      highlights={PORTAL_HIGHLIGHTS}
    >
      {mode === 'login' ? (
        <AuthCard
          title="Área do Cliente"
          subtitle="Entre com o mesmo e-mail que você usou ao criar seu acesso."
          loading={loading}
          statusText={statusText}
          error={error}
          onDismissError={() => setError(null)}
        >
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#44423E] mb-1.5">E-mail</label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="voce@empresa.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className={inputClass}
                />
              </div>
            </div>
            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="block text-xs font-medium text-[#44423E]">Senha</label>
                <button
                  type="button"
                  onClick={() => {
                    setMode('recovery');
                    setError(null);
                  }}
                  className="text-xs font-medium text-[#8A6D36] hover:underline"
                >
                  Esqueceu sua senha?
                </button>
              </div>
              <div className="relative">
                <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Sua senha"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className={`${inputClass} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Esconder senha' : 'Mostrar senha'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-[#171717]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-3.5 px-4 mt-2 rounded-xl bg-[#171717] hover:bg-[#2B2B2B] text-white font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors"
            >
              <span>Entrar</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#E5E2DC]" />
            </div>
            <div className="relative flex justify-center text-[10px] uppercase font-mono">
              <span className="bg-white px-3 text-[#77746D] tracking-wider">ou</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleGoogle}
            className="w-full py-3 px-4 rounded-xl bg-[#FAF9F7] hover:bg-zinc-100 border border-[#D8D4CC] text-[#171717] font-medium text-xs flex items-center justify-center gap-2.5 transition-colors"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="currentColor" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
              <path fill="currentColor" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
              <path fill="currentColor" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22c-.87-2.6-3.3-4.53-6.16-4.53z" />
              <path fill="currentColor" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
            </svg>
            <span>Entrar com Google</span>
          </button>

          <p className="mt-6 text-center text-xs text-[#6B6B6B] leading-relaxed">
            Primeiro acesso? Abra o link de convite que a agência enviou para criar sua conta.
          </p>
          <p className="mt-2 text-center text-[11px] text-[#77746D]">
            É dono de um negócio que usa o LumièreOS?{' '}
            <Link to="/login" className="font-medium text-[#8A6D36] hover:underline">
              Entrar no painel
            </Link>
          </p>
        </AuthCard>
      ) : (
        <AuthCard
          title="Recuperar senha"
          subtitle="Enviamos um link para você criar uma nova senha."
          loading={loading}
          statusText={statusText}
          error={error}
          onDismissError={() => setError(null)}
        >
          {recoverySent ? (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <p className="text-xs text-emerald-800 leading-relaxed">
                Se existir uma conta com esse e-mail, o link chega em alguns minutos. Confira também o spam.
                Se você entra com o Google, não precisa de senha: use "Entrar com Google".
              </p>
            </div>
          ) : (
            <form onSubmit={handleRecovery} className="space-y-4">
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="voce@empresa.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                className="w-full py-3.5 px-4 rounded-xl bg-[#171717] hover:bg-[#2B2B2B] text-white font-semibold text-sm transition-colors"
              >
                Enviar link
              </button>
            </form>
          )}
        </AuthCard>
      )}
    </AuthLayout>
  );
}
