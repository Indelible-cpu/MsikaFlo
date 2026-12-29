import { registerSW } from 'virtual:pwa-register';
import { toast } from 'sonner';
import { isInteractiveWorkBusy, onIdleForUpdate } from './appSessionGuard';

const RUNNING_BUILD_ID = (import.meta.env as Record<string, string | undefined>).VITE_BUILD_ID || '';
const FORCED_BUILD_KEY = 'msikaflo_forced_build_id';
const UPDATE_CHECK_COOLDOWN_MS = 20 * 1000; // 20s throttle across resume/focus/online events
const PERIODIC_UPDATE_POLL_MS = 90 * 1000; // Poll every 90s while visible and online

let registrationRef: ServiceWorkerRegistration | null = null;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let isUpdating = false;
let pendingReloadOnIdle = false;
let lastUpdateCheckAt = 0;
let forceUpgradeTimer: ReturnType<typeof setTimeout> | null = null;

function performReloadIfIdle() {
  if (isInteractiveWorkBusy()) {
    pendingReloadOnIdle = true;
    const unsub = onIdleForUpdate(() => {
      if (!pendingReloadOnIdle || isInteractiveWorkBusy()) return;
      pendingReloadOnIdle = false;
      unsub();
      window.location.reload();
    });
    return;
  }
  window.location.reload();
}

async function clearWorkboxPrecacheSafely(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.includes('workbox-precache') || k.includes('msikaflo-optional'))
        .map((k) => caches.delete(k).catch(() => false)),
    );
  } catch {
    // Ignore cache API failures on constrained browsers
  }
}

async function applyPendingUpdate() {
  if (isUpdating) return;
  if (isInteractiveWorkBusy()) {
    toast.info('Update available', {
      id: 'pwa-system-update',
      description: 'New version will apply automatically as soon as your active sale or form finishes.',
      duration: 5000,
    });
    const unsub = onIdleForUpdate(() => {
      if (isInteractiveWorkBusy() || isUpdating) return;
      unsub();
      void applyPendingUpdate();
    });
    return;
  }

  isUpdating = true;
  if (forceUpgradeTimer) {
    clearTimeout(forceUpgradeTimer);
    forceUpgradeTimer = null;
  }

  toast.info('Updating MsikaFlo', {
    id: 'pwa-system-update',
    description: 'Applying the latest version now...',
    duration: 4000,
  });

  if (updateSWFn) {
    try {
      await updateSWFn(true);
    } catch {
      // Fall through to reload guard below
    }
  } else if (registrationRef?.waiting) {
    registrationRef.waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  // Mobile safety fallback: if controllerchange doesn't fire within 2.5s, force reload cleanly
  setTimeout(() => {
    performReloadIfIdle();
  }, 2500);
}

async function checkLiveBuildManifest(): Promise<void> {
  if (typeof window === 'undefined' || !RUNNING_BUILD_ID) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (isUpdating) return;

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return;
    const data = (await res.json().catch(() => null)) as { buildId?: string; version?: string } | null;
    const remoteBuildId = String(data?.buildId || '').trim();
    if (!remoteBuildId || remoteBuildId === RUNNING_BUILD_ID) return;

    // Trigger SW update immediately if registered
    if (registrationRef) {
      registrationRef.update().catch(() => {});
      if (registrationRef.waiting) {
        void applyPendingUpdate();
        return;
      }
    }

    // Prevent infinite reload loops on the same build ID
    let alreadyForced = false;
    try {
      alreadyForced = sessionStorage.getItem(FORCED_BUILD_KEY) === remoteBuildId;
    } catch {
      alreadyForced = false;
    }
    if (alreadyForced || forceUpgradeTimer) return;

    toast.loading('Downloading latest MsikaFlo update...', {
      id: 'pwa-system-update',
      description: 'New version detected. Will apply automatically.',
    });

    // If SW doesn't finish installing/switching within 12s (e.g. stalled iOS PWA or slow mobile proxy),
    // purge old Workbox precache and reload cleanly once idle so the phone stays current.
    forceUpgradeTimer = setTimeout(() => {
      forceUpgradeTimer = null;
      if (isUpdating || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
      const runForce = async () => {
        if (registrationRef?.waiting) {
          await applyPendingUpdate();
          return;
        }
        try {
          sessionStorage.setItem(FORCED_BUILD_KEY, remoteBuildId);
        } catch {
          // Ignore storage restrictions
        }
        await clearWorkboxPrecacheSafely();
        window.location.reload();
      };

      if (isInteractiveWorkBusy()) {
        const unsub = onIdleForUpdate(() => {
          if (isInteractiveWorkBusy() || isUpdating) return;
          unsub();
          void runForce();
        });
      } else {
        void runForce();
      }
    }, 12000);
  } catch {
    // Offline or slow transient error — stay silent and preserve offline operation
  } finally {
    clearTimeout(abortTimer);
  }
}

export function initPWAUpdate() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    if (forceUpgradeTimer) {
      clearTimeout(forceUpgradeTimer);
      forceUpgradeTimer = null;
    }
    toast.success('System updated', {
      id: 'pwa-system-update',
      description: isInteractiveWorkBusy()
        ? 'Update ready — page will refresh safely after you finish your active task.'
        : 'Applying the latest version now...',
      duration: 4000,
    });
    setTimeout(() => {
      performReloadIfIdle();
    }, 600);
  });

  const runUpdateCheck = (force = false) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const now = Date.now();
    if (!force && now - lastUpdateCheckAt < UPDATE_CHECK_COOLDOWN_MS) return;
    lastUpdateCheckAt = now;
    if (registrationRef) {
      if (registrationRef.waiting) {
        void applyPendingUpdate();
        return;
      }
      registrationRef.update().catch(() => {});
    }
    void checkLiveBuildManifest();
  };

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      void applyPendingUpdate();
    },
    onOfflineReady() {
      console.log('MsikaFlo is ready to work offline.');
    },
    onRegisteredSW(_swScriptUrl, registration) {
      if (registration) {
        registrationRef = registration;

        if (registration.waiting) {
          void applyPendingUpdate();
        }

        // Immediate startup version & SW check (after app settles)
        setTimeout(() => {
          runUpdateCheck(true);
        }, 1500);

        // Frequent lightweight polling when app is open & visible
        setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          runUpdateCheck(true);
        }, PERIODIC_UPDATE_POLL_MS);

        // Check immediately when mobile PWA comes back to foreground (iOS & Android)
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            runUpdateCheck(false);
          }
        });
        window.addEventListener('pageshow', () => runUpdateCheck(false));
        window.addEventListener('focus', () => runUpdateCheck(false));
        window.addEventListener('online', () => runUpdateCheck(true));

        registration.addEventListener('updatefound', () => {
          const installingWorker = registration.installing;
          if (installingWorker) {
            installingWorker.addEventListener('statechange', () => {
              if (installingWorker.state === 'installing') {
                toast.loading('Downloading update', {
                  id: 'pwa-system-update',
                  description: 'Preparing latest version in background...',
                });
              } else if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                void applyPendingUpdate();
              }
            });
          }
        });
      }
    },
    onRegisterError(error) {
      console.warn('Service worker registration failed:', error);
      // Fallback for mobile WebViews / private mode where Service Worker is disabled:
      // still detect live /version.json changes and auto-refresh when idle!
      setTimeout(() => {
        void checkLiveBuildManifest();
      }, 2000);
      setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        void checkLiveBuildManifest();
      }, PERIODIC_UPDATE_POLL_MS);
    },
  });

  updateSWFn = updateSW;
}

export async function checkForAppUpdates(showToast = false) {
  if (!registrationRef) {
    await checkLiveBuildManifest();
    if (showToast) {
      toast.info('System is up to date', { duration: 3000 });
    }
    return;
  }

  try {
    if (showToast) {
      toast.loading('Checking for updates...', { id: 'manual-update-check' });
    }
    await Promise.all([
      registrationRef.update().catch(() => {}),
      checkLiveBuildManifest(),
    ]);
    if (showToast) {
      toast.dismiss('manual-update-check');
      if (!isUpdating) {
        toast.success('System is up to date', { duration: 3000 });
      }
    }
  } catch {
    if (showToast) {
      toast.dismiss('manual-update-check');
      toast.error('Failed to check for updates');
    }
  }
}
