import React, { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Loader2, ShieldAlert, Home, ArrowLeft, LogOut, RefreshCw } from 'lucide-react';
import { canAccessRoute } from '../lib/permissions';
import { Button } from '@/components/ui/button';
import { executeManualCachePurge } from '../lib/cacheControl';

export function ProtectedRoute({ children, requireAdmin = false }: { children: React.ReactNode; requireAdmin?: boolean }) {
  const { currentUser, userData, salonData, isPlatformAdmin, loading, syncError, logout, diagnostics } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [correcting, setCorrecting] = useState(false);

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#061A14]">
        <Loader2 className="w-8 h-8 animate-spin text-[#DFC498]" />
      </div>
    );
  }

  if (syncError) {
    const showDiagnostics = isPlatformAdmin;
    return (
      <div className="min-h-dvh bg-[#061A14] text-[#F5F9F7] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0A261E]/95 border border-[#17473A] p-8 rounded-2xl shadow-2xl backdrop-blur-xl text-center">
          <div className="w-16 h-16 bg-red-650/10 border border-red-500/20 rounded-full flex items-center justify-center mx-auto mb-6"><ShieldAlert className="w-8 h-8 text-red-500" /></div>
          <h2 className="text-2xl font-heading font-light text-white mb-2 tracking-tight">Problema de Acesso</h2>
          <p className="text-[#8FAEA2] text-sm font-light mb-6 leading-relaxed">{syncError}</p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button
              onClick={() => {
                void executeManualCachePurge();
              }}
              className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-semibold rounded-xl text-xs px-5 h-10 flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              Limpar Cache e Recarregar
            </Button>
            <Button onClick={logout} variant="outline" className="border-[#E5E2DC] bg-white text-[#171717] hover:bg-[#F5F1E9] hover:text-[#171717] font-medium rounded-xl text-xs px-5 h-10 flex items-center justify-center gap-2"><LogOut className="w-4 h-4" />Sair da Conta</Button>
          </div>
          {showDiagnostics && diagnostics && (
            <div className="mt-6 border-t border-white/5 pt-4 text-left font-mono text-[10px] space-y-1.5 text-zinc-400">
              <p className="text-zinc-500 font-bold uppercase tracking-wider text-[9px] mb-2 text-[#D4AF37]">🔍 Diagnóstico Master</p>
              <div className="flex justify-between border-b border-white/5 pb-1"><span>ProjectId:</span><span className="text-white select-all">{diagnostics.firebaseProjectId}</span></div>
              <div className="flex justify-between border-b border-white/5 pb-1"><span>AuthDomain:</span><span className="text-white select-all">{diagnostics.firebaseAuthDomain}</span></div>
              <div className="flex justify-between border-b border-white/5 pb-1"><span>UID:</span><span className="text-white select-all">{diagnostics.authUid || 'Nenhum'}</span></div>
              <div className="flex justify-between border-b border-white/5 pb-1"><span>E-mail:</span><span className="text-white select-all">{diagnostics.authEmail || 'Nenhum'}</span></div>
              <div className="flex justify-between border-b border-white/5 pb-1"><span>users/{'{uid}'} encontrado:</span><span className={diagnostics.userDocExists === 'sim' ? 'text-green-400 font-bold' : 'text-red-400 font-bold'}>{diagnostics.userDocExists}</span></div>
              <div className="flex justify-between border-b border-white/5 pb-1"><span>salonId encontrado:</span><span className="text-white select-all">{diagnostics.salonIdFound}</span></div>
              <div className="flex justify-between border-b border-white/5 pb-1"><span>Salons na coleção:</span><span className="text-white">{diagnostics.salonsCount}</span></div>
              <div className="flex flex-col border-b border-white/5 pb-1"><span>Erro Firestore:</span><span className={diagnostics.firestoreError === 'Sem erro' ? 'text-green-400 font-medium break-all' : 'text-red-400 font-bold break-all'}>{diagnostics.firestoreError}</span></div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!currentUser) {
    const searchParams = new URLSearchParams(location.search);
    if (location.pathname === '/dashboard/configurar-empresa' && searchParams.get('token')) {
      return <>{children}</>;
    }
    // Área do Cliente exige login. Link antigo com ?token= vira o convite de primeiro acesso.
    if (location.pathname === '/portal' || location.pathname === '/area-do-cliente') {
      const portalToken = searchParams.get('token') || searchParams.get('invite');
      if (portalToken) {
        return <Navigate to={`/portal/convite?token=${encodeURIComponent(portalToken)}`} replace />;
      }
      if (!searchParams.get('previewClient')) {
        return <Navigate to="/portal/entrar" state={{ from: location }} replace />;
      }
    }
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  const role = userData?.role;

  if (role === 'platform_admin' && !location.pathname.startsWith('/master')) return <Navigate to="/master" replace />;

  // Usuário do Portal do Cliente (cliente da agência)
  if (role === 'client') {
    if (location.pathname.startsWith('/portal') || location.pathname === '/area-do-cliente') {
      return <>{children}</>;
    }
    return <Navigate to="/portal" replace />;
  }

  // Durante o cadastro, o usuário precisa acessar a tela de dados de faturamento
  // antes de o webhook da Asaas promover a conta de pending para owner.
  if ((role as string) === 'pending') {
    if (location.pathname === '/dashboard/dados-faturamento') return <>{children}</>;
    if (location.pathname === '/dashboard/configurar-empresa') return <>{children}</>;
    if (location.pathname !== '/aguardando-pagamento') return <Navigate to="/aguardando-pagamento" replace />;
    return <>{children}</>;
  }

  if (role === 'owner' && userData.onboardingStatus === 'pending_setup') {
    if (location.pathname !== '/dashboard/configurar-empresa') return <Navigate to="/dashboard/configurar-empresa" replace />;
    return <>{children}</>;
  }

  if ((role as string) === 'function_link' || (role && !['platform_admin', 'owner', 'manager', 'receptionist', 'attendant', 'professional', 'pending', 'client'].includes(role))) {
    return (
      <div className="min-h-dvh bg-[#061A14] text-[#F5F9F7] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0A261E]/95 border border-[#17473A] p-8 rounded-2xl shadow-2xl backdrop-blur-xl text-center">
          <div className="w-16 h-16 bg-yellow-600/10 border border-yellow-500/20 rounded-full flex items-center justify-center mx-auto mb-6"><ShieldAlert className="w-8 h-8 text-yellow-500" /></div>
          <h2 className="text-2xl font-heading font-light text-white mb-2 tracking-tight">Configuração Inválida</h2>
          <p className="text-[#8FAEA2] text-sm font-light mb-6 leading-relaxed">Seu perfil está com uma configuração de acesso inválida (<span className="text-yellow-400 font-medium font-mono">{role}</span>).</p>
          <div className="mb-6 p-4 bg-yellow-500/5 border border-yellow-500/10 rounded-xl text-left">
            <p className="text-[12px] text-[#8FAEA2] leading-relaxed">Entre em contato com o administrador global ou o dono do salão para redefinir o seu nível de acesso.</p>
            {(userData?.specialty || userData?.professionalFunction) && <p className="text-[12px] text-[#8FAEA2] leading-relaxed mt-2 border-t border-white/5 pt-2">Identificamos que você tem a função <span className="text-white font-medium">{userData.specialty || userData.professionalFunction}</span> cadastrada. O dono do salão deve alterar seu acesso para <b>Profissional</b> nas configurações do painel ou no banco de dados.</p>}
          </div>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button
              disabled={correcting}
              onClick={async () => {
                setCorrecting(true);
                try {
                  if (currentUser) {
                    const idToken = await currentUser.getIdToken(true);
                    await fetch('/api/auth/resolve-salon', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
                      body: JSON.stringify({ email: currentUser.email || '' }),
                    });
                    window.location.reload();
                  }
                } finally {
                  setCorrecting(false);
                }
              }}
              className="bg-[#DFC498] hover:bg-[#C5A880] text-[#04140F] font-semibold rounded-xl text-xs px-5 h-10 flex items-center justify-center gap-2"
            >
              {correcting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Sincronizar Perfil
            </Button>
            <Button onClick={logout} variant="outline" className="border-[#E5E2DC] bg-white text-[#171717] hover:bg-[#F5F1E9] hover:text-[#171717] font-medium rounded-xl text-xs px-5 h-10 flex items-center justify-center gap-2"><LogOut className="w-4 h-4" />Sair da Conta</Button>
          </div>
        </div>
      </div>
    );
  }

  if (requireAdmin && !isPlatformAdmin) {
    return (
      <div className="min-h-dvh bg-[#061A14] text-[#F5F9F7] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0A261E]/95 border border-[#17473A] p-8 rounded-2xl shadow-2xl backdrop-blur-xl text-center">
          <div className="w-16 h-16 bg-red-600/10 border border-red-500/20 rounded-full flex items-center justify-center mx-auto mb-6"><ShieldAlert className="w-8 h-8 text-red-500" /></div>
          <h2 className="text-2xl font-heading font-light text-white mb-2 tracking-tight">Painel Master Restrito</h2>
          <p className="text-[#8FAEA2] text-sm font-light mb-6 leading-relaxed">Esta área é reservada para administradores globais do LumiereOS. O seu perfil não possui acesso administrativo.</p>
          <Button onClick={() => navigate('/dashboard')} className="bg-primary hover:bg-gold-500 text-[#04140F] font-semibold rounded-xl text-xs px-5 h-10 flex items-center justify-center gap-2"><Home className="w-4 h-4" />Painel Principal</Button>
        </div>
      </div>
    );
  }

  // Conta híbrida (admin da plataforma com salão próprio): o /master vale pela marcação de admin, não pelo papel
  const isMasterRouteForAdmin = isPlatformAdmin && location.pathname.startsWith('/master');
  const isRouteAllowed = !userData ? true : isMasterRouteForAdmin || canAccessRoute(role, location.pathname, {
    permissions: userData?.permissions,
    isOwner: !!currentUser?.uid && salonData?.ownerId === currentUser.uid,
  });
  if (!isRouteAllowed) {
    return (
      <div className="min-h-dvh bg-[#061A14] text-[#F5F9F7] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0A261E]/95 border border-[#17473A] p-8 rounded-2xl shadow-2xl backdrop-blur-xl text-center">
          <div className="w-16 h-16 bg-primary/10 border border-primary/20 rounded-full flex items-center justify-center mx-auto mb-6"><ShieldAlert className="w-8 h-8 text-primary" /></div>
          <h2 className="text-2xl font-heading font-light text-white mb-2 tracking-tight">Acesso Restrito</h2>
          <p className="text-[#8FAEA2] text-sm font-light mb-6 leading-relaxed">Seu perfil como <span className="text-primary font-medium">{role}</span> não possui autorização para visualizar esta página ({location.pathname}).</p>
          <div className="flex flex-col gap-3 justify-center">
            <Button onClick={() => navigate(-1)} variant="outline" className="border-[#E5E2DC] bg-white text-[#171717] hover:bg-[#F5F1E9] hover:text-[#171717] font-medium rounded-xl text-xs px-5 h-10 flex items-center justify-center gap-2"><ArrowLeft className="w-4 h-4" />Voltar</Button>
            <Button onClick={() => navigate('/dashboard')} className="bg-primary hover:bg-gold-500 text-[#04140F] font-semibold rounded-xl text-xs px-5 h-10 flex items-center justify-center gap-2"><Home className="w-4 h-4" />Ver Meu Painel</Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
