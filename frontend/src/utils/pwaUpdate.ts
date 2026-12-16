import { registerSW } from 'virtual:pwa-register';
import { toast } from 'sonner';
import { isInteractiveWorkBusy, onIdleForUpdate } from './appSessionGuard';

let registrationRef: ServiceWorkerRegistration | null = null;
let isUpdating = false;
let pendingReloadOnIdle = false;
let lastUpdateCheckAt = 0;
const UPDATE_CHECK_COOLDOWN_MS = 5 * 60 * 1000;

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

export function initPWAUpdate() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    toast.success('System updated', {
      id: 'pwa-system-update',
      description: isInteractiveWorkBusy()
        ? 'Update ready — page will refresh safely after you finish your active task.'
        : 'Applying the latest version now...',
      duration: 4000,
    });
    setTimeout(() => {
      performReloadIfIdle();
    }, 800);
  });

  const applyPendingUpdate = () => {
    if (isUpdating) return;
    if (isInteractiveWorkBusy()) {
      toast.info('Update available', {
        id: 'pwa-system-update',
        description: 'New version will apply quietly once your active sale or form completes.',
        duration: 5000,
      });
      const unsub = onIdleForUpdate(() => {
        if (isInteractiveWorkBusy() || isUpdating) return;
        unsub();
        applyPendingUpdate();
      });
      return;
    }
    isUpdating = true;
    toast.info('System is updating', {
      id: 'pwa-system-update',
      description: 'Applying latest system version...',
      duration: 5000,
    });
    updateSW(true);
  };

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      applyPendingUpdate();
    },
    onOfflineReady() {
      console.log('MsikaFlo is ready to work offline.');
    },
    onRegisteredSW(_swScriptUrl, registration) {
      if (registration) {
        registrationRef = registration;

        const throttledUpdateCheck = () => {
          const now = Date.now();
          if (now - lastUpdateCheckAt < UPDATE_CHECK_COOLDOWN_MS) return;
          lastUpdateCheckAt = now;
          registration.update().catch(() => {});
        };

        // Check for updates every 15 minutes
        setInterval(() => {
          lastUpdateCheckAt = Date.now();
          registration.update().catch(() => {});
        }, 15 * 60 * 1000);

        window.addEventListener('focus', throttledUpdateCheck);
        window.addEventListener('online', throttledUpdateCheck);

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
                toast.dismiss('pwa-system-update');
              }
            });
          }
        });
      }
    },
    onRegisterError(error) {
      console.warn('Service worker registration failed:', error);
    },
  });
}

export async function checkForAppUpdates(showToast = false) {
  if (!registrationRef) {
    if (showToast) {
      toast.info('System is up to date', { duration: 3000 });
    }
    return;
  }

  try {
    if (showToast) {
      toast.loading('Checking for updates...', { id: 'manual-update-check' });
    }
    await registrationRef.update();
    if (showToast) {
      toast.dismiss('manual-update-check');
      if (!isUpdating) {
        toast.success('System is up to date', { duration: 3000 });
      }
    }
  } catch (err) {
    if (showToast) {
      toast.dismiss('manual-update-check');
      toast.error('Failed to check for updates');
    }
  }
}
