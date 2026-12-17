import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { User as AuthUser, onAuthStateChanged, signOut, GoogleAuthProvider, signInWithPopup, getAuth } from 'firebase/auth';
import { auth, db } from '@/lib/firebase';
import { doc, getDoc, onSnapshot, setDoc, updateDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { User, Salon, Role } from '../types';
import { AuthService } from '../services/AuthService';
import { DEMO_SALON_ID, isDemoEmailAddress } from '@/lib/seedTutorialSalon';
import { installDemoGuards, setDemoSimulation } from '@/lib/demoMode';

installDemoGuards();
import { logAuthAuditEvent } from '../lib/audit';
import { markUserPresenceOffline, useUserPresence } from '../hooks/useUserPresence';

interface AuthContextType {
  currentUser: AuthUser | null;
  userData: User | null;
  salonData: Salon | null;
  isPlatformAdmin: boolean;
  loading: boolean;
  syncError: string | null;
  logout: () => Promise<void>;
  refreshUserData: () => Promise<void>;
  signInWithGoogle: () => Promise<AuthUser | null>;
  signInWithGoogleForRegister: (
    salonFields: {
      salonName: string;
      businessType: string;
      city: string;
      state: string;
      phone: string;
      plan: string;
      limit: number;
      ownerName?: string;
      businessSegment?: string;
      estimatedProfessionals?: string;
      recommendedPlan?: string;
    },
    optionalFullName?: string
  ) => Promise<AuthUser | null>;
  signInWithGoogleForInvite: (
    inviteData: any,
    phone?: string,
    optionalFullName?: string,
    choices?: { primaryFunction?: string; additionalFunctions?: string[] }
  ) => Promise<AuthUser | null>;
  signInAsDemo: (source?: 'login' | 'landing' | 'tour') => Promise<AuthUser>;
  demoRole?: Role | null;
  setDemoRole?: (role: Role | null) => void;
  diagnostics?: {
    firebaseProjectId: string;
    firebaseAuthDomain: string;
    authUid: string | null;
    authEmail: string | null;
    userDocExists: string;
    salonIdFound: string;
    salonsCount: number;
    firestoreError: string;
  };
}

const AuthContext = createContext<AuthContextType>({
  currentUser: null,
  userData: null,
  salonData: null,
  isPlatformAdmin: false,
  loading: true,
  syncError: null,
  logout: async () => {},
  refreshUserData: async () => {},
  signInWithGoogle: async () => { throw new Error('Not implemented'); },
  signInWithGoogleForRegister: async () => { throw new Error('Not implemented'); },
  signInWithGoogleForInvite: async () => { throw new Error('Not implemented'); },
  signInAsDemo: async () => { throw new Error('Not implemented'); },
  demoRole: null,
  setDemoRole: () => {},
  diagnostics: {
    firebaseProjectId: 'Não informada',
    firebaseAuthDomain: 'Não informada',
    authUid: null,
    authEmail: null,
    userDocExists: 'não',
    salonIdFound: 'Nenhum',
    salonsCount: 0,
    firestoreError: 'Sem erro'
  }
});

const isOfflineError = (error: any): boolean => {
  if (!error) return false;
  const errMsg = error.message || '';
  const errCode = error.code || '';
  return (
    errCode === 'unavailable' ||
    errCode === 'failed-precondition' ||
    errMsg.toLowerCase().includes('offline') ||
    errMsg.toLowerCase().includes('failed to get document')
  );
};

const DEMO_MODE_ENABLED = import.meta.env.VITE_ENABLE_DEMO_MODE === "true";
const DEMO_USER_EMAIL = import.meta.env.VITE_DEMO_USER_EMAIL || "";


/** Admin da plataforma pelo papel gravado em users/{uid} (o servidor grava após validar e-mail verificado). */
async function hasPlatformAdminRole(uid: string): Promise<boolean> {
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    return userSnap.exists() && userSnap.data()?.role === 'platform_admin';
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [userData, setUserData] = useState<User | null>(null);
  const [salonData, setSalonData] = useState<Salon | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  // Confirmação do servidor (/api/auth/admin-status): vale também para conta híbrida (agência + admin)
  const serverAdminRef = useRef<{ uid: string; isAdmin: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [demoRole, setDemoRole] = useState<Role | null>(() => {
    try {
      return sessionStorage.getItem('demo_role') as Role | null;
    } catch (e) {
      return null;
    }
  });

  const handleSetDemoRole = (role: Role | null) => {
    try {
      if (role) {
        sessionStorage.setItem('demo_role', role);
      } else {
        sessionStorage.removeItem('demo_role');
      }
    } catch (e) {
      console.error('Failed to set demo role in session storage', e);
    }
    setDemoRole(role);
  };

  // Para a conta oficial do Essenza, desativa qualquer simulação de função residual
  // Pergunta ao servidor se a conta é admin da plataforma a cada sessão (não depende da tela de login)
  useEffect(() => {
    if (!currentUser) {
      serverAdminRef.current = null;
      return;
    }
    if (serverAdminRef.current?.uid === currentUser.uid) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await currentUser.getIdToken();
        const resp = await fetch('/api/auth/admin-status', { headers: { Authorization: `Bearer ${token}` } });
        if (!resp.ok) return;
        const data = await resp.json().catch(() => ({}));
        if (cancelled) return;
        serverAdminRef.current = { uid: currentUser.uid, isAdmin: data?.isPlatformAdmin === true };
        if (data?.isPlatformAdmin === true) {
          setIsPlatformAdmin(true);
        } else if (data?.needsEmailVerification) {
          console.warn('[AuthContext] Conta listada como admin, mas o e-mail ainda não foi confirmado. Entre pelo Google ou confirme o e-mail.');
        }
      } catch (err) {
        console.warn('[AuthContext] Não foi possível verificar o status de admin:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser]);

  useEffect(() => {
    const isEssenza = Boolean(
      salonData?.id === 'c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4' ||
      userData?.salonId === 'c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4' ||
      (salonData?.name && /essenza/i.test(salonData.name)) ||
      ((userData as any)?.salonName && /essenza/i.test((userData as any).salonName)) ||
      (salonData as any)?.hideDemoRoleSwitcher === true ||
      salonData?.ownerEmail?.toLowerCase() === 'lamalacarneoliveira@gmail.com' ||
      currentUser?.email?.toLowerCase() === 'lamalacarneoliveira@gmail.com' ||
      currentUser?.email?.toLowerCase() === 'laismalacarne@hotmail.com'
    );
    if (isEssenza) {
      if (demoRole) {
        setDemoRole(null);
      }
      try {
        sessionStorage.removeItem('demo_role');
      } catch (e) {}
    }
  }, [salonData?.id, userData?.salonId, salonData?.name, (userData as any)?.salonName, (salonData as any)?.hideDemoRoleSwitcher, salonData?.ownerEmail, currentUser?.email, demoRole]);

  const [diagnostics, setDiagnostics] = useState({
    firebaseProjectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'Não informada',
    firebaseAuthDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'Não informada',
    authUid: null as string | null,
    authEmail: null as string | null,
    userDocExists: 'não',
    salonIdFound: 'Nenhum',
    salonsCount: 0,
    firestoreError: 'Sem erro'
  });

  const updateDiagnostics = (updates: Partial<typeof diagnostics>) => {
    setDiagnostics(prev => ({ ...prev, ...updates }));
  };

  useEffect(() => {
    try {
      if (userData) {
        sessionStorage.setItem('lumiere_logged_user', JSON.stringify({
          id: userData.id,
          fullName: userData.fullName,
          email: userData.email,
          role: userData.role,
          salonId: userData.salonId
        }));
      } else {
        sessionStorage.removeItem('lumiere_logged_user');
      }
    } catch (e) {
      console.error('Failed to sync user to sessionStorage', e);
    }
  }, [userData]);

  useEffect(() => {
    if (!currentUser || !isPlatformAdmin) return;

    const countSalons = async () => {
      try {
        const snap = await getDocs(collection(db, 'salons'));
        updateDiagnostics({ salonsCount: snap.size });
      } catch (err: any) {
        console.log("diagnostics debug salons count fail:", err);
      }
    };

    countSalons();
  }, [currentUser, isPlatformAdmin]);


  if (!auth || !db) {
    return (
      <div className="min-h-dvh bg-background flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-card p-8 rounded-2xl border border-destructive/30 text-center shadow-lg">
          <div className="w-16 h-16 bg-destructive/10 rounded-full flex items-center justify-center mx-auto mb-6">
            <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-destructive"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
          </div>
          <h2 className="text-2xl font-heading mb-3">Configuração Ausente</h2>
          <p className="text-muted-foreground text-sm font-light">
            As variáveis de ambiente do Firebase não foram encontradas.
            <br/><br/>
            Adicione <b>VITE_FIREBASE_API_KEY</b> e demais chaves no painel <i>Settings &gt; Secrets</i> ou no arquivo <code>.env</code> para continuar.
          </p>
        </div>
      </div>
    );
  }

   const logSecurityState = (details: {
    uid: string;
    email: string | null;
    userDocExists: boolean;
    platformAdminDocExists: boolean;
    finalRole: string | null;
    finalSalonId: string | null;
    salonDataLoaded: boolean;
    error: string | null;
  }) => {
    console.log(`[SecurityLog] SECURE AUTH SYNC REPORT:
- UID autenticado: ${details.uid}
- Email: ${details.email}
- users/{uid} existe?: ${details.userDocExists}
- platformAdmins/{uid} existe?: ${details.platformAdminDocExists}
- role final: ${details.finalRole}
- salonId final: ${details.finalSalonId}
- salonData carregou?: ${details.salonDataLoaded}
- erro final: ${details.error || 'Nenhum'}`);
  };

  const logAuthDebug = (info: {
    authUid: string | null;
    authEmail: string | null;
    userDocCheck: 'success' | 'error';
    userDocExists: boolean;
    userSalonId: string | null;
    salonDocCheck: 'success' | 'error' | 'none';
    salonDocExists: boolean;
    offlineError: boolean;
  }) => {
    const firebaseProjectId = db?.app?.options?.projectId || import.meta.env.VITE_FIREBASE_PROJECT_ID || 'unknown';
    const userDocPath = info.authUid ? `users/${info.authUid}` : 'none';
    console.log(`[AuthDebug]
- firebaseProjectId: ${firebaseProjectId}
- authUid: ${info.authUid}
- authEmail: ${info.authEmail}
- userDocPath: ${userDocPath}
- userDocCheck: ${info.userDocCheck}
- userDocExists: ${info.userDocExists}
- userSalonId: ${info.userSalonId || 'none'}
- salonDocCheck: ${info.salonDocCheck}
- salonDocExists: ${info.salonDocExists}
- offlineError: ${info.offlineError}`);
  };

  const runDemoBootstrapFallback = async (uid: string, email: string, displayName: string | null) => {
    const demoSalonId = DEMO_SALON_ID;
    try {
      // Os dados da demonstração são preparados pelo servidor no login (/api/auth/demo-login).
      void email;
      void displayName;
      const userSnap = await getDoc(doc(db, 'users', uid));
      const uData = userSnap.exists() ? { ...userSnap.data(), id: uid } : null;
      return { uData, demoSalonId };
    } catch (err) {
      console.warn("[AuthDemoBootstrap] Aviso no bootstrap de demonstração (tratado):", err);
      return { uData: null, demoSalonId };
    }
  };

  const trySalonFallback = async (
    uid: string,
    email: string | null
  ): Promise<{ id: string; data: () => any; role?: Role; user?: any; blocked?: boolean; error?: string } | null> => {
    try {
      // 1. Tenta documento determinístico salon_{uid} diretamente (getDoc é permitido para o próprio ownerId)
      try {
        const directSnap = await getDoc(doc(db, 'salons', `salon_${uid}`));
        if (directSnap.exists()) {
          return {
            id: directSnap.id,
            data: () => directSnap.data(),
            role: 'owner',
          };
        }
      } catch {
        // Silencioso se o documento ainda não existir ou estiver sendo criado no cadastro
      }

      // 2. Fallback seguro via Admin SDK no servidor (resolve dono, profissional pré-cadastrado e convites)
      const activeAuthUser = getAuth().currentUser;
      if (activeAuthUser) {
        const idToken = await activeAuthUser.getIdToken();
        const resp = await fetch('/api/auth/resolve-salon', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ email: email || activeAuthUser.email || '' }),
        });
        const result = await resp.json().catch(() => ({}));
        if (resp.status === 403 || result?.blocked) {
          return {
            id: '',
            data: () => null,
            blocked: true,
            error: result?.error || 'Sua conta está inativa no salão.',
          };
        }
        if (resp.ok && result?.found && result?.salonId && result?.salonData) {
          return {
            id: result.salonId,
            data: () => result.salonData,
            role: (result.role as Role) || 'professional',
            user: result.user || null,
          };
        }
      }
    } catch (err) {
      console.warn("[AuthFallback] Aviso silencioso ao verificar salão:", err);
    }
    return null;
  };

  const fetchUserData = async (uid: string) => {
    let userDocCheck: 'success' | 'error' = 'success';
    let userDocExists = false;
    let userSalonId: string | null = null;
    let salonDocCheck: 'success' | 'error' | 'none' = 'none';
    let salonDocExists = false;
    let offlineError = false;

    try {
      setSyncError(null);
      
      const adminRef = doc(db, 'platformAdmins', uid);
      const adminSnap = await getDoc(adminRef);
      let isPlatformAdminFromColl = adminSnap.exists();
      if (!isPlatformAdminFromColl) {
        isPlatformAdminFromColl = await hasPlatformAdminRole(uid);
      }
      setIsPlatformAdmin(isPlatformAdminFromColl || (serverAdminRef.current?.uid === uid && serverAdminRef.current.isAdmin));

      const normalizedFetchEmail = (currentUser?.email || '').trim().toLowerCase();
      const isProtectedEssenzaEmail =
        normalizedFetchEmail === 'lamalacarneoliveira@gmail.com' ||
        normalizedFetchEmail === 'laismalacarne@hotmail.com';
      const isTargetDemo = !isPlatformAdminFromColl && !isProtectedEssenzaEmail && Boolean(
        DEMO_MODE_ENABLED === true ||
        (DEMO_USER_EMAIL && normalizedFetchEmail === DEMO_USER_EMAIL.toLowerCase()) ||
        isDemoEmailAddress(normalizedFetchEmail)
      );
      if (isTargetDemo && currentUser?.email) {
        await runDemoBootstrapFallback(uid, currentUser.email, currentUser.displayName);
      }

      let userSnap;
      try {
        userSnap = await getDoc(doc(db, 'users', uid));
        userDocExists = userSnap.exists();
        userDocCheck = 'success';
        updateDiagnostics({
          userDocExists: userSnap.exists() ? 'sim' : 'não',
          salonIdFound: userSnap.exists() ? (userSnap.data()?.salonId || 'Nenhum') : 'Nenhum',
          firestoreError: 'Sem erro'
        });
      } catch (err: any) {
        userDocCheck = 'error';
        updateDiagnostics({
          userDocExists: 'não',
          firestoreError: err.message || String(err)
        });
        if (isOfflineError(err)) {
          offlineError = true;
        }
        throw err;
      }

      let uData: User | null = null;

      if (userDocExists) {
        uData = { id: userSnap.id, ...userSnap.data() } as User;
        userSalonId = uData.salonId || null;
        
        // Active status filtering (Task 2 / Compatibilidade com usuários antigos Requirement 5)
        const isBlocked = uData.isActive === false || uData.status === 'inactive' || uData.status === 'deleted' || (uData as { accessBlocked?: boolean }).accessBlocked === true;
        if (isBlocked) {
          setUserData(null);
          setSalonData(null);
          setSyncError((uData as { accessBlocked?: boolean }).accessBlocked === true ? "Seu acesso foi bloqueado pelo salão. Fale com a gerência." : "Sua conta está inativa. Fale com o administrador.");
          logSecurityState({
            uid,
            email: currentUser?.email || null,
            userDocExists: true,
            platformAdminDocExists: isPlatformAdminFromColl,
            finalRole: uData.role,
            finalSalonId: uData.salonId || null,
            salonDataLoaded: false,
            error: `Conta de usuário inativa/bloqueada (status: ${uData.status}, isActive: ${uData.isActive})`,
          });
          logAuthDebug({
            authUid: uid,
            authEmail: currentUser?.email || null,
            userDocCheck,
            userDocExists,
            userSalonId,
            salonDocCheck,
            salonDocExists,
            offlineError,
          });
          return;
        }

        if ((isPlatformAdminFromColl && !uData.salonId) || uData.role === 'platform_admin') {
          uData.role = 'platform_admin';
          uData.salonId = '';
          userSalonId = '';
        }
      } else if (isPlatformAdminFromColl) {
        uData = {
          id: uid,
          fullName: currentUser?.displayName || 'Administrador da Plataforma',
          email: currentUser?.email || '',
          phone: '',
          role: 'platform_admin',
          isActive: true,
          salonId: '',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as User;
        await setDoc(doc(db, 'users', uid), uData);
        userDocExists = true;
        userSalonId = '';
      }

      if (uData && (uData.role as string) === 'function_link') {
        uData.role = 'professional';
      }

      if (!uData || (!uData.salonId && uData.role !== 'platform_admin' && (uData.role as string) !== 'pending')) {
        const foundSalonDoc = await trySalonFallback(uid, currentUser?.email || null);
        if (foundSalonDoc?.blocked) {
          setUserData(null);
          setSalonData(null);
          setSyncError(foundSalonDoc.error || "Sua conta está inativa.");
          return;
        }
        if (foundSalonDoc && foundSalonDoc.id) {
          console.log("[AuthFallback] Recuperação via servidor concluída. Salão:", foundSalonDoc.id, "Role:", foundSalonDoc.role);
          const foundSalonId = foundSalonDoc.id;
          const resolvedRole = foundSalonDoc.role || 'owner';
          if (foundSalonDoc.user) {
            uData = { id: uid, ...foundSalonDoc.user, role: resolvedRole, salonId: foundSalonId } as User;
          } else {
            const sDataForCheck = foundSalonDoc.data();
            uData = {
              ...(uData || {}),
              id: uid,
              fullName: uData?.fullName || currentUser?.displayName || sDataForCheck?.ownerName || 'Proprietário',
              email: uData?.email || currentUser?.email || sDataForCheck?.ownerEmail || '',
              phone: uData?.phone || currentUser?.phoneNumber || sDataForCheck?.phone || '',
              salonId: foundSalonId,
              role: resolvedRole,
              isActive: true,
              status: 'active',
              createdAt: uData?.createdAt || Date.now(),
              updatedAt: Date.now()
            } as User;
            if (resolvedRole === 'owner') {
              await setDoc(doc(db, 'users', uid), uData, { merge: true });
            }
          }
          userDocExists = true;
          userSalonId = foundSalonId;
        }
      }

      if (!uData) {
        setUserData(null);
        setSalonData(null);
        setSyncError("Sua conta foi autenticada, mas ainda não está vinculada a um salão. Entre em contato com o administrador.");
        logSecurityState({
          uid,
          email: currentUser?.email || null,
          userDocExists: false,
          platformAdminDocExists: isPlatformAdminFromColl,
          finalRole: null,
          finalSalonId: null,
          salonDataLoaded: false,
          error: "Usuário sem registro users/{uid}",
        });
        logAuthDebug({
          authUid: uid,
          authEmail: currentUser?.email || null,
          userDocCheck,
          userDocExists,
          userSalonId,
          salonDocCheck,
          salonDocExists,
          offlineError,
        });
        return;
      }

      if (uData.role === 'platform_admin') {
        setUserData(uData);
        setSalonData(null);
        setSyncError(null);
        logSecurityState({
          uid,
          email: currentUser?.email || null,
          userDocExists: true,
          platformAdminDocExists: isPlatformAdminFromColl,
          finalRole: 'platform_admin',
          finalSalonId: '',
          salonDataLoaded: false,
          error: null,
        });
        logAuthDebug({
          authUid: uid,
          authEmail: currentUser?.email || null,
          userDocCheck,
          userDocExists,
          userSalonId,
          salonDocCheck,
          salonDocExists,
          offlineError,
        });
        return;
      }

      let salonDocToLoad = null;
      if (uData.salonId) {
        try {
          salonDocCheck = 'success';
          const salonSnap = await getDoc(doc(db, 'salons', uData.salonId));
          if (salonSnap.exists()) {
            salonDocToLoad = salonSnap;
            salonDocExists = true;
          }
        } catch (err: any) {
          salonDocCheck = 'error';
          console.warn("[Auth] Aviso ao obter salão do usuário:", uData.salonId, err);
          if (isOfflineError(err)) {
            offlineError = true;
            throw err;
          }
        }
      }

      // Try fallback (Task 3)
      if (!salonDocToLoad && (uData.role as string) !== 'pending') {
        const foundSalonDoc = await trySalonFallback(uid, currentUser?.email || null);
        if (foundSalonDoc?.blocked) {
          setUserData(null);
          setSalonData(null);
          setSyncError(foundSalonDoc.error || "Sua conta está inativa.");
          return;
        }
        if (foundSalonDoc && foundSalonDoc.id) {
          console.log("[AuthFallback] Recuperação manual bem sucedida. Salão:", foundSalonDoc.id, "Role:", foundSalonDoc.role);
          const foundSalonId = foundSalonDoc.id;
          const resolvedRole = foundSalonDoc.role || uData.role || 'owner';

          if (!foundSalonDoc.user && resolvedRole === 'owner') {
            const sDataForCheck = foundSalonDoc.data();
            await setDoc(doc(db, 'users', uid), {
              fullName: uData.fullName || currentUser?.displayName || sDataForCheck?.ownerName || 'Proprietário',
              email: uData.email || currentUser?.email || sDataForCheck?.ownerEmail || '',
              phone: uData.phone || currentUser?.phoneNumber || sDataForCheck?.phone || '',
              salonId: foundSalonId,
              role: 'owner',
              isActive: true,
              status: 'active',
              updatedAt: Date.now()
            }, { merge: true });
          }

          uData.salonId = foundSalonId;
          uData.role = resolvedRole;
          salonDocToLoad = foundSalonDoc;
          salonDocExists = true;
          userSalonId = foundSalonId;
        }
      }

      if (!uData.salonId) {
        setUserData(uData);
        setSalonData(null);
        setSyncError("Erro: Salão não vinculado. Sua conta precisa estar associada a um salão operacional para acessar o painel.");
        logSecurityState({
          uid,
          email: currentUser?.email || null,
          userDocExists: true,
          platformAdminDocExists: isPlatformAdminFromColl,
          finalRole: uData.role,
          finalSalonId: null,
          salonDataLoaded: false,
          error: "Usuário sem salonId no Firestore e nenhum salão encontrado por fallback seguro (ownerId)",
        });
        logAuthDebug({
          authUid: uid,
          authEmail: currentUser?.email || null,
          userDocCheck,
          userDocExists,
          userSalonId,
          salonDocCheck,
          salonDocExists,
          offlineError,
        });
        return;
      }

      if (!salonDocToLoad) {
        setUserData(uData);
        setSalonData(null);
        setSyncError(`Erro: Salão não encontrado. O salão vinculado a esta conta no Firestore (ID: ${uData.salonId}) não foi localizado ou foi excluído.`);
        logSecurityState({
          uid,
          email: currentUser?.email || null,
          userDocExists: true,
          platformAdminDocExists: isPlatformAdminFromColl,
          finalRole: uData.role,
          finalSalonId: uData.salonId,
          salonDataLoaded: false,
          error: `ID de salão ${uData.salonId} inexistente ou excluído no Firestore`,
        });
        logAuthDebug({
          authUid: uid,
          authEmail: currentUser?.email || null,
          userDocCheck,
          userDocExists,
          userSalonId,
          salonDocCheck,
          salonDocExists,
          offlineError,
        });
        return;
      }

      const sData = { id: salonDocToLoad.id, ...salonDocToLoad.data() } as Salon;

      // Check salon status (Task 2)
      const isSalonSuspended = sData.isActive === false || sData.activationStatus === 'blocked' || sData.activationStatus === 'canceled';
      if (isSalonSuspended) {
        setSalonData(null);
        setSyncError("Seu salão está suspenso ou inativo. Em caso de dúvidas, fale com o suporte.");
        setUserData(uData);
        logSecurityState({
          uid,
          email: currentUser?.email || null,
          userDocExists: true,
          platformAdminDocExists: isPlatformAdminFromColl,
          finalRole: uData.role,
          finalSalonId: uData.salonId,
          salonDataLoaded: false,
          error: `Salão suspenso ou inativo (activationStatus: ${sData.activationStatus}, isActive: ${sData.isActive})`,
        });
        logAuthDebug({
          authUid: uid,
          authEmail: currentUser?.email || null,
          userDocCheck,
          userDocExists,
          userSalonId,
          salonDocCheck,
          salonDocExists,
          offlineError,
        });
        return;
      }

      setSalonData(sData);
      setSyncError(null);
      setUserData(uData);
      logSecurityState({
        uid,
        email: currentUser?.email || null,
        userDocExists: true,
        platformAdminDocExists: isPlatformAdminFromColl,
        finalRole: uData.role,
        finalSalonId: uData.salonId,
        salonDataLoaded: true,
        error: null,
      });
      logAuthDebug({
        authUid: uid,
        authEmail: currentUser?.email || null,
        userDocCheck,
        userDocExists,
        userSalonId,
        salonDocCheck,
        salonDocExists,
        offlineError,
      });

    } catch (error: any) {
      console.error('Error fetching user data manually:', error);
      updateDiagnostics({
        firestoreError: error.message || String(error)
      });
      if (isOfflineError(error)) {
        offlineError = true;
        setSyncError("Não foi possível conectar ao banco de dados. Verifique sua conexão e tente novamente.");
      } else {
        setSyncError(error.message || "Erro ao recuperar dados.");
      }
      logAuthDebug({
        authUid: uid,
        authEmail: currentUser?.email || null,
        userDocCheck,
        userDocExists,
        userSalonId,
        salonDocCheck,
        salonDocExists,
        offlineError,
      });
    }
  };

  const refreshUserData = async () => {
    if (currentUser) {
      await fetchUserData(currentUser.uid);
    }
  };

  useEffect(() => {
    let isMounted = true;
    let unsubscribeAuth: (() => void) | null = null;
    let unsubscribeUserSnapshot: (() => void) | null = null;
    let unsubscribeSalonSnapshot: (() => void) | null = null;

    const initAuth = async () => {
      const redirectResult = await AuthService.completePendingRedirect();
      if (!isMounted) return;
      if (redirectResult?.error) {
        setSyncError(redirectResult.error);
      }

      unsubscribeAuth = onAuthStateChanged(getAuth(), async (user) => {
        if (!isMounted) return;
        // Conta demonstração: tudo o que alteraria dados vira simulação (nada é gravado).
        setDemoSimulation(isDemoEmailAddress(user?.email));
        setCurrentUser(user);

        if (unsubscribeUserSnapshot) {
          unsubscribeUserSnapshot();
          unsubscribeUserSnapshot = null;
        }
        if (unsubscribeSalonSnapshot) {
          unsubscribeSalonSnapshot();
          unsubscribeSalonSnapshot = null;
        }

      if (user) {
        setLoading(true);
        setSyncError(null);
        console.log("[AuthInit] Usuário autenticado no Firebase Auth. UID:", user.uid, "Email:", user.email);
        updateDiagnostics({
          authUid: user.uid,
          authEmail: user.email,
        });

        let isPlatformAdminFromColl = false;
        try {
          const adminRef = doc(db, 'platformAdmins', user.uid);
          const adminSnap = await getDoc(adminRef);
          isPlatformAdminFromColl = adminSnap.exists();
          console.log("[AuthInit] PlatformAdmin doc existe em platformAdmins/", user.uid, "?", isPlatformAdminFromColl);
        } catch (err) {
          console.error("[AuthInit] Erro ao buscar platformAdmins document:", err);
        }

        if (!isPlatformAdminFromColl) {
          isPlatformAdminFromColl = await hasPlatformAdminRole(user.uid);
        }
        setIsPlatformAdmin(isPlatformAdminFromColl || (serverAdminRef.current?.uid === user.uid && serverAdminRef.current.isAdmin));

        const normalizedInitEmail = (user.email || '').trim().toLowerCase();
        const isProtectedInitEmail =
          normalizedInitEmail === 'lamalacarneoliveira@gmail.com' ||
          normalizedInitEmail === 'laismalacarne@hotmail.com';
        const isTargetDemo = !isPlatformAdminFromColl && !isProtectedInitEmail && Boolean(
          DEMO_MODE_ENABLED === true ||
          (DEMO_USER_EMAIL && normalizedInitEmail === DEMO_USER_EMAIL.toLowerCase()) ||
          isDemoEmailAddress(normalizedInitEmail)
        );
        if (isTargetDemo && user.email) {
          try {
            await runDemoBootstrapFallback(user.uid, user.email, user.displayName);
          } catch (err) {
            console.warn("[AuthInit] Falha ao rodar bootstrap Conta Demonstração (ignorado):", err);
          }
        }

        // Listen to users/{uid} document in real-time
        unsubscribeUserSnapshot = onSnapshot(doc(db, 'users', user.uid), async (userSnap) => {
          let uData: User | null = null;
          let userDocExists = userSnap.exists();
          updateDiagnostics({
            userDocExists: userSnap.exists() ? 'sim' : 'não',
            salonIdFound: userSnap.exists() ? (userSnap.data()?.salonId || 'Nenhum') : 'Nenhum',
            firestoreError: 'Sem erro'
          });
          let platformAdminDocExists = isPlatformAdminFromColl;
          let finalRole: string | null = null;
          let finalSalonId: string | null = null;
          let salonDataLoaded = false;

          let userDocCheck: 'success' | 'error' = 'success';
          let userSalonId: string | null = null;
          let salonDocCheck: 'success' | 'error' | 'none' = 'none';
          let salonDocExists = false;
          let offlineError = false;

          try {
            if (userSnap.exists()) {
              uData = { id: userSnap.id, ...userSnap.data() } as User;
              userSalonId = uData.salonId || null;
              console.log("[AuthInit] users doc existe. Role:", uData.role, "SalonId:", uData.salonId);
              
              // Active status filtering (Task 2 / Compatibilidade com usuários antigos Requirement 5)
              const isBlocked = uData.isActive === false || uData.status === 'inactive' || uData.status === 'deleted' || (uData as { accessBlocked?: boolean }).accessBlocked === true;
              if (isBlocked) {
                setUserData(null);
                setSalonData(null);
                setSyncError((uData as { accessBlocked?: boolean }).accessBlocked === true ? "Seu acesso foi bloqueado pelo salão. Fale com a gerência." : "Sua conta está inativa. Fale com o administrador.");
                setLoading(false);
                logSecurityState({
                  uid: user.uid,
                  email: user.email,
                  userDocExists: true,
                  platformAdminDocExists: isPlatformAdminFromColl,
                  finalRole: uData.role,
                  finalSalonId: uData.salonId || null,
                  salonDataLoaded: false,
                  error: `Conta de usuário inativa/bloqueada (status: ${uData.status}, isActive: ${uData.isActive})`,
                });
                logAuthDebug({
                  authUid: user.uid,
                  authEmail: user.email,
                  userDocCheck,
                  userDocExists,
                  userSalonId,
                  salonDocCheck,
                  salonDocExists,
                  offlineError,
                });
                return;
              }

              if ((isPlatformAdminFromColl && !uData.salonId) || uData.role === 'platform_admin') {
                uData.role = 'platform_admin';
                uData.salonId = '';
                userSalonId = '';
              }
            } else if (isPlatformAdminFromColl) {
              console.log("[AuthInit] users doc não existe, mas platform admin. Gerando perfil virtual...");
              uData = {
                id: user.uid,
                fullName: user.displayName || 'Administrador da Plataforma',
                email: user.email || '',
                phone: '',
                role: 'platform_admin',
                isActive: true,
                salonId: '',
                createdAt: Date.now(),
                updatedAt: Date.now(),
              } as User;
              try {
                await setDoc(doc(db, 'users', user.uid), uData);
                userDocExists = true;
                userSalonId = '';
                userDocCheck = 'success';
              } catch (e: any) {
                console.error("Error saving virtual platform admin doc:", e);
                if (isOfflineError(e)) {
                  offlineError = true;
                }
              }
            }

            if (uData && (uData.role as string) === 'function_link') {
              uData.role = 'professional';
            }

            if (!uData || (!uData.salonId && uData.role !== 'platform_admin' && (uData.role as string) !== 'pending')) {
              const foundSalonDoc = await trySalonFallback(user.uid, user.email);
              if (foundSalonDoc?.blocked) {
                setUserData(null);
                setSalonData(null);
                setSyncError(foundSalonDoc.error || "Sua conta está inativa.");
                setLoading(false);
                return;
              }
              if (foundSalonDoc && foundSalonDoc.id) {
                console.log("[AuthFallback] Reativo: Salão localizado por fallback:", foundSalonDoc.id, "Role:", foundSalonDoc.role);
                const foundSalonId = foundSalonDoc.id;
                const resolvedRole = foundSalonDoc.role || 'owner';

                if (foundSalonDoc.user) {
                  uData = { id: user.uid, ...foundSalonDoc.user, role: resolvedRole, salonId: foundSalonId } as User;
                } else {
                  const sDataForCheck = foundSalonDoc.data();
                  uData = {
                    ...(uData || {}),
                    id: user.uid,
                    fullName: uData?.fullName || user.displayName || sDataForCheck?.ownerName || 'Proprietário',
                    email: uData?.email || user.email || sDataForCheck?.ownerEmail || '',
                    phone: uData?.phone || user.phoneNumber || sDataForCheck?.phone || '',
                    salonId: foundSalonId,
                    role: resolvedRole,
                    isActive: true,
                    status: 'active',
                    createdAt: uData?.createdAt || Date.now(),
                    updatedAt: Date.now()
                  } as User;

                  if (resolvedRole === 'owner') {
                    await setDoc(doc(db, 'users', user.uid), uData, { merge: true });
                  }
                }
                userDocExists = true;
                userSalonId = foundSalonId;
              }
            }

            if (!uData) {
              setUserData(null);
              setSalonData(null);
              setSyncError("Sua conta foi autenticada, mas ainda não está vinculada a um salão. Entre em contato com o administrador.");
              setLoading(false);
              logSecurityState({
                uid: user.uid,
                email: user.email,
                userDocExists: false,
                platformAdminDocExists: isPlatformAdminFromColl,
                finalRole: null,
                finalSalonId: null,
                salonDataLoaded: false,
                error: "Usuário sem registro users/{uid}",
              });
              logAuthDebug({
                authUid: user.uid,
                authEmail: user.email,
                userDocCheck,
                userDocExists,
                userSalonId,
                salonDocCheck,
                salonDocExists,
                offlineError,
              });
              return;
            }

            finalRole = uData.role;
            finalSalonId = uData.salonId || '';

            if (uData.role === 'platform_admin') {
              setUserData(uData);
              setSalonData(null);
              setSyncError(null);
              setLoading(false);
              logSecurityState({
                uid: user.uid,
                email: user.email,
                userDocExists: userDocExists,
                platformAdminDocExists: isPlatformAdminFromColl,
                finalRole: uData.role,
                finalSalonId: '',
                salonDataLoaded: false,
                error: null,
              });
              logAuthDebug({
                authUid: user.uid,
                authEmail: user.email,
                userDocCheck,
                userDocExists,
                userSalonId,
                salonDocCheck,
                salonDocExists,
                offlineError,
              });
              return;
            }

            let salonDocToLoad = null;
            if (uData.salonId) {
              try {
                salonDocCheck = 'success';
                const salonSnap = await getDoc(doc(db, 'salons', uData.salonId));
                if (salonSnap.exists()) {
                  salonDocToLoad = salonSnap;
                  salonDocExists = true;
                }
              } catch (err: any) {
                salonDocCheck = 'error';
                console.warn("[AuthInit] Aviso ao obter salons doc:", uData.salonId, err);
                if (isOfflineError(err)) {
                  offlineError = true;
                  throw err;
                }
              }
            }

            // Try fallback (Task 3)
            if (!salonDocToLoad && (uData.role as string) !== 'pending') {
              const foundSalonDoc = await trySalonFallback(user.uid, user.email);
              if (foundSalonDoc?.blocked) {
                setUserData(null);
                setSalonData(null);
                setSyncError(foundSalonDoc.error || "Sua conta está inativa.");
                setLoading(false);
                return;
              }
              if (foundSalonDoc && foundSalonDoc.id) {
                console.log("[AuthFallback] Reativo: Salão localizado por fallback:", foundSalonDoc.id, "Role:", foundSalonDoc.role);
                const foundSalonId = foundSalonDoc.id;
                const resolvedRole = foundSalonDoc.role || uData.role || 'owner';

                if (!foundSalonDoc.user && resolvedRole === 'owner') {
                  const sDataForCheck = foundSalonDoc.data();
                  await setDoc(doc(db, 'users', user.uid), {
                    fullName: uData.fullName || user.displayName || sDataForCheck?.ownerName || 'Proprietário',
                    email: uData.email || user.email || sDataForCheck?.ownerEmail || '',
                    phone: uData.phone || user.phoneNumber || sDataForCheck?.phone || '',
                    salonId: foundSalonId,
                    role: 'owner',
                    isActive: true,
                    status: 'active',
                    updatedAt: Date.now()
                  }, { merge: true });
                }

                uData.salonId = foundSalonId;
                uData.role = resolvedRole;
                salonDocToLoad = foundSalonDoc;
                salonDocExists = true;
                userSalonId = foundSalonId;
              }
            }

            if (!uData.salonId) {
              setUserData(uData);
              setSalonData(null);
              setSyncError("Erro: Salão não vinculado. Sua conta precisa estar associada a um salão operacional para acessar o painel.");
              setLoading(false);
              logSecurityState({
                uid: user.uid,
                email: user.email,
                userDocExists: userDocExists,
                platformAdminDocExists: isPlatformAdminFromColl,
                finalRole: uData.role,
                finalSalonId: null,
                salonDataLoaded: false,
                error: "Usuário sem salonId no Firestore e nenhum salão encontrado por fallback seguro (ownerId)",
              });
              logAuthDebug({
                authUid: user.uid,
                authEmail: user.email,
                userDocCheck,
                userDocExists,
                userSalonId,
                salonDocCheck,
                salonDocExists,
                offlineError,
              });
              return;
            }

            if (!salonDocToLoad) {
              setUserData(uData);
              setSalonData(null);
              setSyncError(`Erro: Salão não encontrado. O salão vinculado a esta conta no Firestore (ID: ${uData.salonId}) não foi localizado ou foi excluído.`);
              setLoading(false);
              logSecurityState({
                uid: user.uid,
                email: user.email,
                userDocExists: userDocExists,
                platformAdminDocExists: isPlatformAdminFromColl,
                finalRole: uData.role,
                finalSalonId: uData.salonId,
                salonDataLoaded: false,
                error: `ID de salão ${uData.salonId} inexistente ou excluído no Firestore`,
              });
              logAuthDebug({
                authUid: user.uid,
                authEmail: user.email,
                userDocCheck,
                userDocExists,
                userSalonId,
                salonDocCheck,
                salonDocExists,
                offlineError,
              });
              return;
            }

            if (unsubscribeSalonSnapshot) {
              unsubscribeSalonSnapshot();
            }
            unsubscribeSalonSnapshot = onSnapshot(doc(db, 'salons', uData.salonId), (salonSnap) => {
              if (salonSnap.exists()) {
                const sData = { id: salonSnap.id, ...salonSnap.data() } as Salon;

                // Check salon status (Task 2)
                const isSalonSuspended = sData.isActive === false || sData.activationStatus === 'blocked' || sData.activationStatus === 'canceled';
                if (isSalonSuspended) {
                  setSalonData(null);
                  setSyncError("Seu salão está suspenso ou inativo. Em caso de dúvidas, fale com o suporte.");
                  setUserData(uData!);
                  setLoading(false);
                  logSecurityState({
                    uid: user.uid,
                    email: user.email,
                    userDocExists: userDocExists,
                    platformAdminDocExists: isPlatformAdminFromColl,
                    finalRole: uData!.role,
                    finalSalonId: uData!.salonId,
                    salonDataLoaded: false,
                    error: `Salão suspenso ou inativo (activationStatus: ${sData.activationStatus}, isActive: ${sData.isActive})`,
                  });
                  logAuthDebug({
                    authUid: user.uid,
                    authEmail: user.email,
                    userDocCheck,
                    userDocExists,
                    userSalonId,
                    salonDocCheck: 'success',
                    salonDocExists: true,
                    offlineError: false,
                  });
                  return;
                }

                setSalonData(sData);
                setSyncError(null);
                setUserData(uData!);
                setLoading(false);
                logSecurityState({
                  uid: user.uid,
                  email: user.email,
                  userDocExists: userDocExists,
                  platformAdminDocExists: isPlatformAdminFromColl,
                  finalRole: uData!.role,
                  finalSalonId: uData!.salonId,
                  salonDataLoaded: true,
                  error: null,
                });
                logAuthDebug({
                  authUid: user.uid,
                  authEmail: user.email,
                  userDocCheck,
                  userDocExists,
                  userSalonId,
                  salonDocCheck: 'success',
                  salonDocExists: true,
                  offlineError: false,
                });
              } else {
                setSalonData(null);
                setSyncError(`Erro: Salão não encontrado. O salão vinculado a esta conta no Firestore (ID: ${uData!.salonId}) não foi localizado ou foi excluído.`);
                setUserData(uData!);
                setLoading(false);
                logSecurityState({
                  uid: user.uid,
                  email: user.email,
                  userDocExists: userDocExists,
                  platformAdminDocExists: isPlatformAdminFromColl,
                  finalRole: uData!.role,
                  finalSalonId: uData!.salonId,
                  salonDataLoaded: false,
                  error: `ID de salão ${uData!.salonId} inexistente ou excluído no Firestore`,
                });
                logAuthDebug({
                  authUid: user.uid,
                  authEmail: user.email,
                  userDocCheck,
                  userDocExists,
                  userSalonId,
                  salonDocCheck: 'error',
                  salonDocExists: false,
                  offlineError: false,
                });
              }
            }, (err) => {
              console.error("[AuthInit] Erro ao ouvir salons doc:", err);
              updateDiagnostics({
                firestoreError: err.message || String(err)
              });
              setSalonData(null);
              const isOffline = isOfflineError(err);
              if (isOffline) {
                setSyncError("Não foi possível conectar ao banco de dados. Verifique sua conexão e tente novamente.");
              } else {
                setSyncError("Erro: Dados do salão falharam ao carregar (Firestore). Se o problema persistir, fale com o suporte técnico.");
              }
              setLoading(false);
              logSecurityState({
                uid: user.uid,
                email: user.email,
                userDocExists: userDocExists,
                platformAdminDocExists: isPlatformAdminFromColl,
                finalRole: uData!.role,
                finalSalonId: uData!.salonId,
                salonDataLoaded: false,
                error: err.message,
              });
              logAuthDebug({
                authUid: user.uid,
                authEmail: user.email,
                userDocCheck,
                userDocExists,
                userSalonId,
                salonDocCheck: 'error',
                salonDocExists: false,
                offlineError: isOffline,
              });
            });

          } catch (syncErr: any) {
            console.error("[AuthInit] Erro no fluxo de sincronização de snapshot:", syncErr);
            const isOffline = isOfflineError(syncErr);
            if (isOffline) {
              setSyncError("Não foi possível conectar ao banco de dados. Verifique sua conexão e tente novamente.");
            } else if (isPlatformAdminFromColl) {
              console.log("[AuthInit] Ativando perfil virtual de platform_admin sob erro no fluxo de sincronização.");
              setIsPlatformAdmin(true);
              setUserData({
                id: user.uid,
                fullName: user.displayName || 'Platform Admin',
                email: user.email || '',
                phone: '',
                role: 'platform_admin',
                isActive: true,
                salonId: '',
                createdAt: Date.now(),
                updatedAt: Date.now(),
              } as User);
              setSalonData(null);
              setSyncError(null);
            } else {
              setSyncError(syncErr.message || "Erro de sincronização");
            }
            setLoading(false);
            logAuthDebug({
              authUid: user.uid,
              authEmail: user.email,
              userDocCheck,
              userDocExists,
              userSalonId,
              salonDocCheck,
              salonDocExists,
              offlineError: isOffline,
            });
          }
        }, (err) => {
          console.error("[AuthInit] Erro ao escutar users doc snapshot:", err);
          updateDiagnostics({
            firestoreError: err.message || String(err)
          });
          let offlineError = isOfflineError(err);
          
          if (offlineError) {
            setSyncError("Não foi possível conectar ao banco de dados. Verifique sua conexão e tente novamente.");
          } else if (isPlatformAdminFromColl) {
            console.log("[AuthInit] Ativando perfil virtual de platform_admin sob erro de permissão.");
            setIsPlatformAdmin(true);
            setUserData({
              id: user.uid,
              fullName: user.displayName || 'Platform Admin',
              email: user.email || '',
              phone: '',
              role: 'platform_admin',
              isActive: true,
              salonId: '',
              createdAt: Date.now(),
              updatedAt: Date.now(),
            } as User);
          } else {
            setSyncError("Erro de permissão ou acesso aos dados de usuário no Firestore.");
          }
          setLoading(false);
          logSecurityState({
            uid: user.uid,
            email: user.email,
            userDocExists: false,
            platformAdminDocExists: isPlatformAdminFromColl,
            finalRole: null,
            finalSalonId: null,
            salonDataLoaded: false,
            error: err.message,
          });
          logAuthDebug({
            authUid: user.uid,
            authEmail: user.email,
            userDocCheck: 'error',
            userDocExists: false,
            userSalonId: null,
            salonDocCheck: 'none',
            salonDocExists: false,
            offlineError,
          });
        });

      } else {
        setUserData(null);
        setSalonData(null);
        setIsPlatformAdmin(false);
        setSyncError(null);
        setLoading(false);
        updateDiagnostics({
          authUid: null,
          authEmail: null,
          userDocExists: 'não',
          salonIdFound: 'Nenhum',
          salonsCount: 0,
          firestoreError: 'Sem erro'
        });
      }
      });
    };

    initAuth();

    return () => {
      isMounted = false;
      if (unsubscribeAuth) unsubscribeAuth();
      if (unsubscribeUserSnapshot) unsubscribeUserSnapshot();
      if (unsubscribeSalonSnapshot) unsubscribeSalonSnapshot();
    };
  }, []);

  useUserPresence(currentUser, Boolean(userData?.id));

  const logout = async () => {
    setLoading(true);
    const userEmail = currentUser?.email || currentUser?.uid || 'Unknown';
    const uid = currentUser?.uid;
    try {
      await markUserPresenceOffline(uid);
      sessionStorage.removeItem('demo_role');
    } catch (e) {}
    setDemoRole(null);
    setUserData(null);
    setSalonData(null);
    setIsPlatformAdmin(false);
    await AuthService.logout(userEmail);
    setLoading(false);
  };

  const signInWithGoogle = async (): Promise<AuthUser | null> => {
    return AuthService.signInWithGoogle();
  };

  const signInWithGoogleForRegister = async (
    _salonFields: {
      salonName: string;
      businessType: string;
      city: string;
      state: string;
      phone: string;
      plan: string;
      limit: number;
      ownerName?: string;
      businessSegment?: string;
      estimatedProfessionals?: string;
      recommendedPlan?: string;
    },
    optionalFullName?: string
  ): Promise<AuthUser | null> => {
    return AuthService.signInWithGoogleForRegister(_salonFields, optionalFullName);
  };

  const signInWithGoogleForInvite = async (
    inviteData: any,
    phone?: string,
    optionalFullName?: string,
    choices?: { primaryFunction?: string; additionalFunctions?: string[] }
  ): Promise<AuthUser | null> => {
    const res = await AuthService.signInWithGoogleForInvite(inviteData, phone, optionalFullName, choices);
    if (!res) return null;
    await refreshUserData();
    return res.user;
  };

  const signInAsDemo = async (source: 'login' | 'landing' | 'tour' = 'login'): Promise<AuthUser> => {
    const user = await AuthService.signInAsDemo(source);
    await fetchUserData(user.uid);
    return user;
  };

  const isEssenzaSalon = Boolean(
    salonData?.id === 'c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4' ||
    userData?.salonId === 'c2c4ec8f-55f4-4f9b-ae7f-3fd38d7dc6a4' ||
    (salonData?.name && /essenza/i.test(salonData.name)) ||
    ((userData as any)?.salonName && /essenza/i.test((userData as any).salonName)) ||
    (salonData as any)?.hideDemoRoleSwitcher === true ||
    salonData?.ownerEmail?.toLowerCase() === 'lamalacarneoliveira@gmail.com' ||
    currentUser?.email?.toLowerCase() === 'lamalacarneoliveira@gmail.com' ||
    currentUser?.email?.toLowerCase() === 'laismalacarne@hotmail.com'
  );

  const effectiveDemoRole = (!currentUser || isEssenzaSalon) ? null : demoRole;

  const isTargetDemo = Boolean(currentUser) && !isEssenzaSalon && Boolean(
    DEMO_MODE_ENABLED === true ||
    (DEMO_USER_EMAIL && currentUser?.email?.toLowerCase() === DEMO_USER_EMAIL.toLowerCase()) ||
    // Só o admin "puro" (sem salão próprio) cai no salão demo como vitrine.
    // Conta híbrida (admin + dono de salão real) nunca pode abrir na demo:
    // se o salão dela não carregar, mostra o erro real em vez de mascarar.
    (isPlatformAdmin && userData?.role === 'platform_admin') ||
    isDemoEmailAddress(currentUser?.email)
  );

  const simulatedUserData = !currentUser ? null : (effectiveDemoRole ? {
    ...(userData || {
      id: currentUser.uid,
      fullName: currentUser.displayName || 'Administrador de Demonstração',
      email: currentUser.email || 'demo@lumiereos.com.br',
      phone: '',
      salonId: salonData?.id || 'tutorial_lumiere_studio',
      isActive: true,
      status: 'active',
      isDemoUser: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
    role: effectiveDemoRole
  } : (userData || (isTargetDemo ? {
    id: currentUser.uid,
    fullName: currentUser.displayName || 'Administrador de Demonstração',
    email: currentUser.email || 'demo@lumiereos.com.br',
    phone: '',
    salonId: 'tutorial_lumiere_studio',
    role: 'owner',
    isActive: true,
    status: 'active',
    isDemoUser: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  } as User : null)));

  const effectiveSalonData = !currentUser ? null : (salonData || ((effectiveDemoRole || isTargetDemo) ? ({
    id: 'tutorial_lumiere_studio',
    name: "Lumiere Beauty Studio — Demo",
    businessName: "Lumiere Beauty Studio — Demo",
    slug: "lumiere-beauty-studio-demo",
    city: "Fernandópolis",
    state: "SP",
    phone: "17999999999",
    plan: "founder",
    subscriptionStatus: "active",
    activationStatus: "active",
    isActive: true,
    isDemo: true,
    isTutorial: true,
    ownerId: currentUser.uid,
    ownerEmail: currentUser.email || 'demo@lumiereos.com.br',
    ownerName: currentUser.displayName || 'Administrador de Demonstração',
    professionalsLimit: 22,
    professionalLimit: 22,
    maxProfessionals: 22,
    businessType: 'salon',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  } as unknown as Salon) : null));

  const effectiveIsPlatformAdmin = !currentUser
    ? false
    : (effectiveDemoRole ? (effectiveDemoRole === 'platform_admin') : isPlatformAdmin);

  return (
    <AuthContext.Provider value={{
      currentUser,
      userData: simulatedUserData,
      salonData: effectiveSalonData,
      isPlatformAdmin: effectiveIsPlatformAdmin,
      loading,
      syncError: (isTargetDemo || effectiveDemoRole) ? null : syncError,
      logout,
      refreshUserData,
      signInWithGoogle,
      signInWithGoogleForRegister,
      signInWithGoogleForInvite,
      signInAsDemo,
      demoRole: effectiveDemoRole,
      setDemoRole: handleSetDemoRole,
      diagnostics
    }}>
      {loading ? (
        <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-background text-foreground">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#D4AF37" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="animate-spin mb-6">
            <line x1="12" y1="2" x2="12" y2="6"></line>
            <line x1="12" y1="18" x2="12" y2="22"></line>
            <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line>
            <line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line>
            <line x1="2" y1="12" x2="6" y2="12"></line>
            <line x1="18" y1="12" x2="22" y2="12"></line>
            <line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line>
            <line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
          </svg>
          <p className="text-zinc-500 font-medium">Verificando sessão...</p>
        </div>
      ) : children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
