import { describe, it, expect, afterEach, vi } from 'vitest';

vi.mock('@/lib/firebase', () => ({
  app: null,
  auth: null,
  db: null,
  analytics: null,
}));

import {
  detectDeviceInfo,
  detectIsPwa,
  resolvePresenceState,
  ONLINE_FRESHNESS_MS,
} from '@/lib/devicePresence';
import {
  parseLocalDate,
  parseLocalDateTimeMs,
  formatDateBR,
  getLocalDateString,
} from '@/lib/utils';
import {
  getNextBillingDate,
  isPaymentOverdue,
  isPaymentDueInDays,
} from '@/lib/billing';
import {
  getCalendarWeekRange,
  generateDefaultWeeklySplits,
  normalizeGoal,
} from '@/lib/goals';

interface MockBrowserEnv {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  displayModeStandalone?: boolean;
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
}

function stubBrowserEnv(env: MockBrowserEnv): void {
  const nav = {
    userAgent: env.userAgent,
    platform: env.platform ?? '',
    maxTouchPoints: env.maxTouchPoints ?? 0,
    standalone: env.standalone ?? false,
    userAgentData: env.userAgentData,
  };

  const win = {
    navigator: nav,
    matchMedia: (query: string) => ({
      matches:
        query === '(display-mode: standalone)'
          ? Boolean(env.displayModeStandalone)
          : false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  };

  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('window', win);
}

describe('Cross-OS & Device Detection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detects iPhone Safari accurately', () => {
    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    const info = detectDeviceInfo();
    expect(info.category).toBe('ios');
    expect(info.os).toBe('iOS');
    expect(info.browser).toBe('Safari');
    expect(info.isPwa).toBe(false);
  });

  it('detects iPhone Chrome (CriOS) running as standalone iOS PWA', () => {
    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5,
      standalone: true,
    });

    expect(detectIsPwa()).toBe(true);
    const info = detectDeviceInfo();
    expect(info.category).toBe('ios');
    expect(info.os).toBe('iOS');
    expect(info.browser).toBe('Chrome (iOS)');
    expect(info.isPwa).toBe(true);
  });

  it('detects explicit iPad UA and modern iPadOS 13+ (Macintosh + touch points)', () => {
    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
      platform: 'iPad',
      maxTouchPoints: 5,
    });
    expect(detectDeviceInfo().category).toBe('ipad');

    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    });
    const ipadOs = detectDeviceInfo();
    expect(ipadOs.category).toBe('ipad');
    expect(ipadOs.os).toBe('iPadOS');
    expect(ipadOs.browser).toBe('Safari');
  });

  it('distinguishes Android smartphones, Android tablets, and Android WebAPK standalone', () => {
    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      platform: 'Linux armv8l',
      maxTouchPoints: 5,
      displayModeStandalone: true,
    });
    const phone = detectDeviceInfo();
    expect(phone.category).toBe('android');
    expect(phone.os).toBe('Android');
    expect(phone.browser).toBe('Chrome');
    expect(phone.isPwa).toBe(true);

    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      platform: 'Linux armv8l',
      maxTouchPoints: 5,
    });
    const tablet = detectDeviceInfo();
    expect(tablet.category).toBe('tablet');
    expect(tablet.os).toBe('Android');
    expect(tablet.deviceLabel).toBe('Tablet (Android)');
  });

  it('detects macOS Safari, macOS Chrome, and Windows desktop accurately', () => {
    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 0,
    });
    const macSafari = detectDeviceInfo();
    expect(macSafari.category).toBe('desktop');
    expect(macSafari.os).toBe('macOS');
    expect(macSafari.browser).toBe('Safari');

    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      platform: 'MacIntel',
      maxTouchPoints: 0,
    });
    const macChrome = detectDeviceInfo();
    expect(macChrome.category).toBe('desktop');
    expect(macChrome.os).toBe('macOS');
    expect(macChrome.browser).toBe('Chrome');

    stubBrowserEnv({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      platform: 'Win32',
      maxTouchPoints: 0,
    });
    const winDesktop = detectDeviceInfo();
    expect(winDesktop.category).toBe('desktop');
    expect(winDesktop.os).toBe('Windows');
  });

  it('resolves online, recent, and offline presence states consistently', () => {
    const now = 1_760_000_000_000;
    const onlineState = resolvePresenceState(
      {
        isOnline: true,
        lastSeenAt: now - 30_000,
        deviceCategory: 'ios',
        deviceLabel: 'iOS (iPhone)',
        os: 'iOS',
        browser: 'Safari',
        isPwa: true,
      },
      now
    );
    expect(onlineState.status).toBe('online');
    expect(onlineState.isOnlineNow).toBe(true);
    expect(onlineState.deviceFullLabel).toContain('App PWA');

    const recentState = resolvePresenceState(
      {
        isOnline: true,
        lastSeenAt: now - ONLINE_FRESHNESS_MS - 60_000,
        deviceCategory: 'desktop',
        deviceLabel: 'Computador',
        os: 'macOS',
        browser: 'Safari',
        isPwa: false,
      },
      now
    );
    expect(recentState.status).toBe('recent');
    expect(recentState.isOnlineNow).toBe(false);

    const offlineState = resolvePresenceState(
      {
        isOnline: false,
        lastSeenAt: now - 60 * 60_000,
        deviceCategory: 'android',
        deviceLabel: 'Android',
        os: 'Android',
        browser: 'Chrome',
        isPwa: false,
      },
      now
    );
    expect(offlineState.status).toBe('offline');
  });
});

describe('Safari / WebKit Safe Local Date & Time Helpers', () => {
  it('parses YYYY-MM and YYYY-MM-DD in local time without UTC backward day shift', () => {
    const ym = parseLocalDate('2026-01');
    expect(ym).not.toBeNull();
    expect(ym?.getFullYear()).toBe(2026);
    expect(ym?.getMonth()).toBe(0);
    expect(ym?.getDate()).toBe(1);

    const ymd = parseLocalDate('2026-10-02');
    expect(ymd).not.toBeNull();
    expect(ymd?.getFullYear()).toBe(2026);
    expect(ymd?.getMonth()).toBe(9);
    expect(ymd?.getDate()).toBe(2);

    expect(formatDateBR('2026-10-02')).toBe('02/10/2026');
    expect(getLocalDateString(new Date(2026, 9, 2, 23, 50, 0))).toBe('2026-10-02');
  });

  it('handles unpadded WebKit times like 9:30 and sorts appointments chronologically', () => {
    const tEarly = parseLocalDateTimeMs('2026-12-03', '9:05');
    const tMid = parseLocalDateTimeMs('2026-12-03', '09:30');
    const tLate = parseLocalDateTimeMs('2026-12-03', '14:15');
    const tNextDay = parseLocalDateTimeMs('2026-12-04', '8:00');

    expect(Number.isNaN(tEarly)).toBe(false);
    expect(tEarly).toBeGreaterThan(0);
    expect(tEarly).toBeLessThan(tMid);
    expect(tMid).toBeLessThan(tLate);
    expect(tLate).toBeLessThan(tNextDay);
  });

  it('computes billing due dates safely across date strings', () => {
    const today = new Date();
    const futureDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3);
    const pastDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3);

    const futureYmd = getLocalDateString(futureDate);
    const pastYmd = getLocalDateString(pastDate);

    expect(getNextBillingDate(futureYmd)?.getDate()).toBe(futureDate.getDate());
    expect(isPaymentDueInDays({ billing: { nextDueDate: futureYmd } }, 5)).toBe(true);
    expect(isPaymentOverdue({ billing: { status: 'ACTIVE', nextDueDate: futureYmd } })).toBe(false);
    expect(isPaymentOverdue({ billing: { status: 'ACTIVE', nextDueDate: pastYmd } })).toBe(true);
  });

  it('generates calendar weeks and goal month ranges consistently', () => {
    const week = getCalendarWeekRange('2026-12-02'); // Wednesday
    expect(week.startDate).toBe('2026-11-30'); // Monday
    expect(week.endDate).toBe('2026-12-06');   // Sunday
    expect(week.days).toHaveLength(7);

    const splits = generateDefaultWeeklySplits('2026-02', 4000);
    expect(splits).toHaveLength(4);
    expect(splits[0].startDate).toBe('2026-02-01');
    expect(splits[3].endDate).toBe('2026-02-28');

    const goal = normalizeGoal({
      id: 'g1',
      targetValue: 10000,
      month: '2026-01',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    });
    expect(goal.startDate.getMonth()).toBe(0);
    expect(goal.startDate.getDate()).toBe(1);
    expect(goal.endDate.getMonth()).toBe(0);
    expect(goal.endDate.getDate()).toBe(31);
  });
});
