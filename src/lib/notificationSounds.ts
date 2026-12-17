/**
 * Sons dos avisos, gerados pelo próprio navegador (sem arquivos). Tocam só com o LumièreOS aberto:
 * com o sistema fechado, o celular usa o som padrão de notificação.
 * A escolha fica salva neste aparelho, então cada profissional escolhe o seu.
 */
export type NotificationSoundId = 'campainha' | 'sino' | 'suave' | 'alerta' | 'desligado';

export const NOTIFICATION_SOUNDS: Array<{ id: NotificationSoundId; label: string }> = [
  { id: 'campainha', label: 'Campainha' },
  { id: 'sino', label: 'Sino' },
  { id: 'suave', label: 'Suave' },
  { id: 'alerta', label: 'Alerta' },
  { id: 'desligado', label: 'Sem som' },
];

const STORAGE_KEY = 'lumiere:notificationSound';

export function getNotificationSound(): NotificationSoundId {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY) as NotificationSoundId | null;
    return v && NOTIFICATION_SOUNDS.some((s) => s.id === v) ? v : 'campainha';
  } catch {
    return 'campainha';
  }
}

export function setNotificationSound(id: NotificationSoundId) {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Sem armazenamento local: vale só nesta sessão
  }
}

const PATTERNS: Record<Exclude<NotificationSoundId, 'desligado'>, Array<[number, number, number]>> = {
  // [frequência Hz, início s, duração s]
  campainha: [[880, 0, 0.18], [660, 0.2, 0.28]],
  sino: [[1320, 0, 0.6], [1760, 0, 0.4]],
  suave: [[523, 0, 0.25], [659, 0.22, 0.25], [784, 0.44, 0.35]],
  alerta: [[988, 0, 0.12], [988, 0.18, 0.12], [988, 0.36, 0.12]],
};

let ctx: AudioContext | null = null;
const recentlyPlayed = new Map<string, number>();

/** `dedupeKey`: o mesmo aviso pode chegar pelo push e pelo painel; toca uma vez só. */
export function playNotificationSound(id: NotificationSoundId = getNotificationSound(), dedupeKey?: string) {
  if (id === 'desligado' || typeof window === 'undefined') return;
  if (dedupeKey) {
    const last = recentlyPlayed.get(dedupeKey) || 0;
    if (Date.now() - last < 15000) return;
    recentlyPlayed.set(dedupeKey, Date.now());
  }
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    for (const [freq, start, dur] of PATTERNS[id]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = id === 'alerta' ? 'square' : 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + start);
      gain.gain.exponentialRampToValueAtTime(id === 'alerta' ? 0.12 : 0.3, t0 + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + start);
      osc.stop(t0 + start + dur + 0.05);
    }
  } catch {
    // Navegador sem áudio ou bloqueado até a primeira interação
  }
}
