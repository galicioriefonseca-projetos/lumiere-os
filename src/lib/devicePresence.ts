import { APP_INFO } from '@/config/appInfo';

export type DeviceCategory = 'ios' | 'ipad' | 'android' | 'tablet' | 'desktop';

export interface UserPresence {
  isOnline: boolean;
  lastSeenAt: number;
  deviceCategory: DeviceCategory;
  deviceLabel: string;
  os: string;
  browser: string;
  isPwa: boolean;
  appVersion?: string;
}

export interface DetectedDeviceInfo {
  category: DeviceCategory;
  deviceLabel: string;
  os: string;
  browser: string;
  isPwa: boolean;
}

export type PresenceStatus = 'online' | 'recent' | 'offline';

export interface ResolvedPresence {
  status: PresenceStatus;
  isOnlineNow: boolean;
  statusLabel: string;
  lastSeenLabel: string;
  deviceCategory: DeviceCategory | null;
  deviceShortLabel: string;
  deviceFullLabel: string;
  os: string;
  browser: string;
  isPwa: boolean;
  appVersion: string;
}

export const ONLINE_FRESHNESS_MS = 150_000; // 2m30s (heartbeat runs every 45s)
export const RECENT_FRESHNESS_MS = 15 * 60_000; // 15 minutes

interface NavigatorWithExtras extends Navigator {
  standalone?: boolean;
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
}

function detectBrowser(ua: string): string {
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/CriOS/i.test(ua)) return 'Chrome (iOS)';
  if (/FxiOS/i.test(ua)) return 'Firefox (iOS)';
  if (/EdgA|EdgiOS|Edg\//i.test(ua)) return 'Edge';
  if (/OPR|Opera/i.test(ua)) return 'Opera';
  if (/Chrome|Chromium/i.test(ua) && !/Edg/i.test(ua)) return 'Chrome';
  if (/Firefox/i.test(ua)) return 'Firefox';
  if (/Safari/i.test(ua) && !/Chrome|Chromium/i.test(ua)) return 'Safari';
  return 'Navegador Web';
}

export function detectIsPwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as NavigatorWithExtras;
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches);
  return Boolean(standaloneMedia || nav.standalone === true);
}

export function detectDeviceInfo(): DetectedDeviceInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      category: 'desktop',
      deviceLabel: 'Computador',
      os: 'Desktop',
      browser: 'Navegador Web',
      isPwa: false,
    };
  }

  const nav = navigator as NavigatorWithExtras;
  const ua = nav.userAgent || '';
  const platform = nav.userAgentData?.platform || nav.platform || '';
  const maxTouch = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  const browser = detectBrowser(ua);
  const isPwa = detectIsPwa();

  // 1. iPad detection (explicit iPad UA OR iPadOS 13+ reporting Macintosh + touch points)
  const isIpad =
    /iPad/i.test(ua) ||
    (/Macintosh|MacIntel/i.test(`${ua} ${platform}`) && maxTouch > 1);
  if (isIpad) {
    return {
      category: 'ipad',
      deviceLabel: 'iPad',
      os: 'iPadOS',
      browser,
      isPwa,
    };
  }

  // 2. iOS (iPhone / iPod)
  if (/iPhone|iPod/i.test(ua)) {
    return {
      category: 'ios',
      deviceLabel: 'iOS (iPhone)',
      os: 'iOS',
      browser,
      isPwa,
    };
  }

  // 3. Android (Tablet vs Smartphone)
  if (/Android/i.test(ua)) {
    const isAndroidTablet = !/Mobile|Mobi/i.test(ua);
    if (isAndroidTablet) {
      return {
        category: 'tablet',
        deviceLabel: 'Tablet (Android)',
        os: 'Android',
        browser,
        isPwa,
      };
    }
    return {
      category: 'android',
      deviceLabel: 'Android',
      os: 'Android',
      browser,
      isPwa,
    };
  }

  // 4. Other Tablets (Silk, PlayBook, generic tablet UA)
  if (/Tablet|PlayBook|Silk|Kindle/i.test(ua)) {
    return {
      category: 'tablet',
      deviceLabel: 'Tablet',
      os: 'Tablet OS',
      browser,
      isPwa,
    };
  }

  // 5. Desktop (Windows, macOS, Linux, ChromeOS)
  let os = 'Desktop';
  if (/Win/i.test(`${ua} ${platform}`)) os = 'Windows';
  else if (/Mac/i.test(`${ua} ${platform}`)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux|X11/i.test(`${ua} ${platform}`)) os = 'Linux';

  return {
    category: 'desktop',
    deviceLabel: 'Computador',
    os,
    browser,
    isPwa,
  };
}

export function buildCurrentPresencePayload(isOnline: boolean, now = Date.now()): UserPresence {
  const detected = detectDeviceInfo();
  return {
    isOnline,
    lastSeenAt: now,
    deviceCategory: detected.category,
    deviceLabel: detected.deviceLabel,
    os: detected.os,
    browser: detected.browser,
    isPwa: detected.isPwa,
    appVersion: APP_INFO.version,
  };
}

export function getDeviceShortLabel(category?: DeviceCategory | null): string {
  switch (category) {
    case 'ios':
      return 'iOS';
    case 'ipad':
      return 'iPad';
    case 'android':
      return 'Android';
    case 'tablet':
      return 'Tablet';
    case 'desktop':
      return 'Computador';
    default:
      return 'Não identificado';
  }
}

export function formatLastSeen(lastSeenAt?: number, now = Date.now()): string {
  if (!lastSeenAt || !Number.isFinite(lastSeenAt)) {
    return 'Sem acesso registrado';
  }
  const diffMs = Math.max(0, now - lastSeenAt);
  if (diffMs < 60_000) return 'Agora mesmo';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `Há ${mins} min`;

  const date = new Date(lastSeenAt);
  const current = new Date(now);
  const sameDay =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate();

  const timeStr = date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (sameDay) {
    return `Hoje às ${timeStr}`;
  }

  const yesterday = new Date(current);
  yesterday.setDate(current.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) {
    return `Ontem às ${timeStr}`;
  }

  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function resolvePresenceState(
  presence?: UserPresence | null,
  now = Date.now()
): ResolvedPresence {
  if (!presence || !presence.lastSeenAt) {
    return {
      status: 'offline',
      isOnlineNow: false,
      statusLabel: 'Offline',
      lastSeenLabel: 'Sem acesso registrado',
      deviceCategory: null,
      deviceShortLabel: 'Sem registro',
      deviceFullLabel: 'Dispositivo ainda não registrado',
      os: '',
      browser: '',
      isPwa: false,
      appVersion: '',
    };
  }

  const ageMs = Math.max(0, now - presence.lastSeenAt);
  const isOnlineNow = Boolean(presence.isOnline) && ageMs <= ONLINE_FRESHNESS_MS;
  const isRecent = !isOnlineNow && ageMs <= RECENT_FRESHNESS_MS;
  const status: PresenceStatus = isOnlineNow ? 'online' : isRecent ? 'recent' : 'offline';

  const shortLabel = getDeviceShortLabel(presence.deviceCategory);
  const accessMode = presence.isPwa ? 'App PWA' : presence.browser || 'Navegador';
  const fullParts = [shortLabel];
  if (presence.os && presence.os !== shortLabel) {
    fullParts.push(presence.os);
  }
  fullParts.push(accessMode);

  const lastSeenLabel = isOnlineNow ? 'Agora mesmo' : formatLastSeen(presence.lastSeenAt, now);
  const statusLabel = isOnlineNow
    ? 'Online agora'
    : isRecent
      ? `Ausente · ${lastSeenLabel}`
      : `Offline · ${lastSeenLabel}`;

  return {
    status,
    isOnlineNow,
    statusLabel,
    lastSeenLabel,
    deviceCategory: presence.deviceCategory || null,
    deviceShortLabel: shortLabel,
    deviceFullLabel: fullParts.join(' · '),
    os: presence.os || '',
    browser: presence.browser || '',
    isPwa: Boolean(presence.isPwa),
    appVersion: presence.appVersion || '',
  };
}
