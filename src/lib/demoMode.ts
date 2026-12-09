/*
 * Modo simulação da conta demonstração.
 *
 * Com a conta demo aberta, nenhuma gravação sai do navegador: as funções de escrita do
 * Firestore (via src/lib/firestoreDemoShim.ts) e as chamadas que alteram dados na API
 * terminam aqui, sem tocar no banco, e o visitante vê um aviso de que a ação foi simulada.
 * As regras do Firestore e o servidor recusam essas gravações de qualquer forma; esta
 * camada existe para a experiência ficar clara em vez de mostrar erros.
 */
import { toast } from 'sonner';

let simulationActive = false;
let lastUserGestureAt = 0;
let lastNoticeAt = 0;

const NOTICE_ID = 'lumiere-demo-simulated';
const DEMO_API_ALLOWED = [
  /^\/api\/auth\/demo-login\/?$/,
  /^\/api\/auth\/login\/?$/,
  /^\/api\/auth\/presence-offline\/?$/,
];

export function setDemoSimulation(active: boolean): void {
  simulationActive = active;
}

export function isDemoSimulation(): boolean {
  return simulationActive;
}

/**
 * Avisa que a ação foi simulada. Só aparece logo depois de um clique ou tecla, para que
 * gravações automáticas (presença, sincronizações) não gerem avisos sem motivo.
 */
export function notifySimulatedAction(): void {
  const now = Date.now();
  if (now - lastUserGestureAt > 4000) return;
  if (now - lastNoticeAt < 2500) return;
  lastNoticeAt = now;
  toast.info('Ação simulada', {
    id: NOTICE_ID,
    description: 'Esta é a conta demonstração: nada é salvo. Na sua conta, isso ficaria registrado.',
  });
}

export const DEMO_SIMULATED_ERROR = 'Conta demonstração: esta ação é apenas simulada e nada foi salvo.';

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.method.toUpperCase();
  return 'GET';
}

function requestPath(input: RequestInfo | URL): string | null {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

let installed = false;

/** Intercepta chamadas que alteram dados na API enquanto a conta demo está aberta. */
export function installDemoGuards(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const markGesture = () => {
    lastUserGestureAt = Date.now();
  };
  window.addEventListener('pointerdown', markGesture, true);
  window.addEventListener('keydown', markGesture, true);

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (simulationActive) {
      const method = requestMethod(input, init);
      const path = requestPath(input);
      const mutates = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
      if (mutates && path && path.startsWith('/api/') && !DEMO_API_ALLOWED.some((re) => re.test(path))) {
        notifySimulatedAction();
        return new Response(
          JSON.stringify({ ok: false, code: 'DEMO_READ_ONLY', demo: true, error: DEMO_SIMULATED_ERROR }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }
    return originalFetch(input, init);
  };
}
