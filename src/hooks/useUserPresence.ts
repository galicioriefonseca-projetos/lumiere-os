import { useEffect, useRef } from 'react';
import { User as FirebaseAuthUser } from 'firebase/auth';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { buildCurrentPresencePayload } from '@/lib/devicePresence';

const HEARTBEAT_INTERVAL_MS = 45_000;
const MIN_WRITE_GAP_MS = 10_000;

export async function markUserPresenceOffline(uid?: string | null): Promise<void> {
  if (!uid || !db) return;
  try {
    const payload = buildCurrentPresencePayload(false, Date.now());
    await updateDoc(doc(db, 'users', uid), {
      presence: payload,
      updatedAt: payload.lastSeenAt,
    });
  } catch {
    // Non-blocking best-effort offline update
  }
}

export function useUserPresence(
  currentUser: FirebaseAuthUser | null,
  hasLoadedUserDoc: boolean
): void {
  const lastWriteAtRef = useRef<number>(0);
  const uid = currentUser?.uid || null;

  useEffect(() => {
    if (!uid || !hasLoadedUserDoc || !db) return;
    let isDisposed = false;

    const writePresence = async (isOnline: boolean, force = false) => {
      if (isDisposed || !db) return;
      const now = Date.now();
      if (!force && now - lastWriteAtRef.current < MIN_WRITE_GAP_MS) {
        return;
      }
      lastWriteAtRef.current = now;
      const payload = buildCurrentPresencePayload(isOnline, now);
      try {
        await updateDoc(doc(db, 'users', uid), {
          presence: payload,
          updatedAt: now,
        });
      } catch {
        // Ignore transient offline or permission errors without breaking UX
      }
    };

    const sendOfflineKeepalive = () => {
      if (!currentUser) return;
      const payload = buildCurrentPresencePayload(false, Date.now());
      currentUser
        .getIdToken()
        .then((token) => {
          if (!token) return;
          void fetch('/api/auth/presence-offline', {
            method: 'POST',
            keepalive: true,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ presence: payload }),
          }).catch(() => undefined);
        })
        .catch(() => undefined);
    };

    void writePresence(navigator.onLine !== false, true);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        void writePresence(true, true);
      }
    }, HEARTBEAT_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void writePresence(navigator.onLine !== false, true);
      } else {
        void writePresence(false, false);
      }
    };

    const handleOnline = () => {
      void writePresence(true, true);
    };

    const handleOffline = () => {
      void writePresence(false, true);
    };

    const handlePageHide = () => {
      sendOfflineKeepalive();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      isDisposed = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [uid, hasLoadedUserDoc, currentUser]);
}
