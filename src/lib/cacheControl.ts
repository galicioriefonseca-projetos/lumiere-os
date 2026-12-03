import { APP_INFO } from '../config/appInfo';

const BUILD_STORAGE_KEY = 'lumiere_app_build_id';
const VERSION_STORAGE_KEY = 'lumiere_app_version';
const REFRESH_TIME_KEY = 'lumiere_cache_refresh_time';

function isPwaOrPushScript(scriptUrl: string): boolean {
  const lower = scriptUrl.toLowerCase();
  return lower.includes('firebase-messaging-sw.js') || lower.endsWith('/sw.js');
}

/**
 * Safely clears stale Cache API storages associated with LumiereOS
 */
export async function clearLumiereCaches(): Promise<void> {
  if (typeof window === 'undefined' || !window.caches) return;
  try {
    const keys = await window.caches.keys();
    let clearedCount = 0;
    await Promise.all(
      keys
        .filter((key) => {
          const lowerKey = key.toLowerCase();
          return (
            lowerKey.includes('lumiere') ||
            lowerKey.includes('workbox') ||
            lowerKey.includes('vite') ||
            lowerKey.includes('precache') ||
            lowerKey.includes('runtime') ||
            lowerKey.includes('core-application-cache') ||
            lowerKey.includes('pages-cache')
          );
        })
        .map((key) => {
          clearedCount++;
          return window.caches.delete(key);
        })
    );
    console.info(`[LumiereOS] ${clearedCount} caches cleared successfully.`);
  } catch (error) {
    console.error('[LumiereOS] Error clearing Cache API caches:', error);
  }
}

/**
 * Gently updates active Service Workers in place without breaking installed WebAPKs or FCM push SW.
 * Only unregisters legacy unknown Service Workers.
 */
export async function updateOrCleanServiceWorkers(options?: { unregisterLegacyOnly?: boolean }): Promise<void> {
  if (typeof window === 'undefined' || !navigator.serviceWorker) return;
  const unregisterLegacyOnly = options?.unregisterLegacyOnly ?? true;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const registration of registrations) {
      const scriptUrl =
        registration.active?.scriptURL ||
        registration.waiting?.scriptURL ||
        registration.installing?.scriptURL ||
        '';

      if (unregisterLegacyOnly && isPwaOrPushScript(scriptUrl)) {
        try {
          await registration.update();
          if (registration.waiting) {
            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        } catch {
          // Ignore transient offline update failures
        }
        continue;
      }

      if (!unregisterLegacyOnly && scriptUrl.toLowerCase().includes('firebase-messaging-sw.js')) {
        continue;
      }

      await registration.unregister();
    }
  } catch (error) {
    console.error('[LumiereOS] Error updating/cleaning service workers:', error);
  }
}

/**
 * Strips any stale `fresh` query parameter cleanly once the app boots.
 */
export function cleanupFreshUrlParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('fresh')) {
      url.searchParams.delete('fresh');
      const cleanUrl = url.pathname + (url.searchParams.toString() ? `?${url.searchParams.toString()}` : '') + url.hash;
      window.history.replaceState(window.history.state, '', cleanUrl || '/');
    }
  } catch {
    // Ignore URL errors safely
  }
}

/**
 * Reloads the current route cleanly with cache bypass.
 */
export function forceFreshReload(path?: string): void {
  if (typeof window === 'undefined') return;
  const currentPath = path || window.location.pathname + window.location.search;

  let cleanPath = currentPath;
  try {
    const url = new URL(window.location.origin + currentPath);
    url.searchParams.delete('fresh');
    cleanPath = url.pathname + url.search;
  } catch {
    cleanPath = currentPath.replace(/[?&]fresh=[^&]+/g, '');
  }

  const separator = cleanPath.includes('?') ? '&' : '?';
  const freshUrl = `${cleanPath}${separator}fresh=${Date.now()}`;
  window.location.replace(freshUrl);
}

/**
 * Checks whether a new deploy/build exists using the automatic buildId
 * and updates SW + caches seamlessly WITHOUT wiping auth or breaking installed PWAs.
 */
export async function checkAppVersionAndRefresh(options?: { force?: boolean } | boolean): Promise<void> {
  if (typeof window === 'undefined') return;

  cleanupFreshUrlParam();

  const force = typeof options === 'boolean' ? options : Boolean(options?.force);
  const currentBuild = APP_INFO.buildId;
  const currentVersion = APP_INFO.version;

  try {
    const cachedBuild = localStorage.getItem(BUILD_STORAGE_KEY);
    const cachedVersion = localStorage.getItem(VERSION_STORAGE_KEY);

    if (force) {
      localStorage.setItem(REFRESH_TIME_KEY, String(Date.now()));
      localStorage.setItem(BUILD_STORAGE_KEY, currentBuild);
      localStorage.setItem(VERSION_STORAGE_KEY, currentVersion);

      await clearLumiereCaches();
      await updateOrCleanServiceWorkers({ unregisterLegacyOnly: true });
      forceFreshReload();
      return;
    }

    const hasBuildChanged = Boolean(cachedBuild && cachedBuild !== currentBuild);
    const hasVersionChanged = Boolean(cachedVersion && cachedVersion !== currentVersion);

    if (hasBuildChanged || hasVersionChanged) {
      const now = Date.now();
      const lastRefreshStr = localStorage.getItem(REFRESH_TIME_KEY);

      if (lastRefreshStr) {
        const lastRefresh = parseInt(lastRefreshStr, 10);
        if (Number.isFinite(lastRefresh) && now - lastRefresh < 60_000) {
          localStorage.setItem(BUILD_STORAGE_KEY, currentBuild);
          localStorage.setItem(VERSION_STORAGE_KEY, currentVersion);
          return;
        }
      }

      console.info(
        `[LumiereOS] New deploy detected (${cachedBuild || cachedVersion} -> ${currentBuild}). Syncing caches cleanly.`
      );
      localStorage.setItem(REFRESH_TIME_KEY, String(now));
      localStorage.setItem(BUILD_STORAGE_KEY, currentBuild);
      localStorage.setItem(VERSION_STORAGE_KEY, currentVersion);

      await clearLumiereCaches();
      await updateOrCleanServiceWorkers({ unregisterLegacyOnly: true });
      return;
    }

    localStorage.setItem(BUILD_STORAGE_KEY, currentBuild);
    localStorage.setItem(VERSION_STORAGE_KEY, currentVersion);

    // Background non-blocking check so PWA SW stays current on every session open
    if ('serviceWorker' in navigator && navigator.serviceWorker) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          regs.forEach((reg) => {
            if (isPwaOrPushScript(reg.active?.scriptURL || '')) {
              void reg.update().catch(() => undefined);
              if (reg.waiting) {
                reg.waiting.postMessage({ type: 'SKIP_WAITING' });
              }
            }
          });
        })
        .catch(() => undefined);
    }
  } catch (e) {
    console.error('[LumiereOS] Error in app version validator:', e);
    if (force) {
      forceFreshReload();
    }
  }
}

/**
 * Executes a thorough safe cache cleanup while preserving Firebase Auth and PWA install state.
 */
export async function executeManualCachePurge(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    console.info('[LumiereOS] Manual cache purge requested.');

    await clearLumiereCaches();
    await updateOrCleanServiceWorkers({ unregisterLegacyOnly: true });

    // Preserve Firebase auth keys and PWA prompt preferences
    const keysToPreserve: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith('firebase:') ||
          key.includes('firebase:Auth') ||
          key.startsWith('lumiere_pwa_'))
      ) {
        keysToPreserve.push(key);
      }
    }

    const salvagedData: Record<string, string | null> = {};
    keysToPreserve.forEach((key) => {
      salvagedData[key] = localStorage.getItem(key);
    });

    localStorage.clear();

    Object.entries(salvagedData).forEach(([key, val]) => {
      if (val !== null) localStorage.setItem(key, val);
    });

    sessionStorage.clear();
    localStorage.removeItem(REFRESH_TIME_KEY);
    localStorage.setItem(BUILD_STORAGE_KEY, APP_INFO.buildId);
    localStorage.setItem(VERSION_STORAGE_KEY, APP_INFO.version);

    forceFreshReload();
  } catch (e) {
    console.error('[LumiereOS] Failed to clear manual cache safely:', e);
    window.location.reload();
  }
}
