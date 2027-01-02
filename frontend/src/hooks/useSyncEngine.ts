import { useEffect } from 'react';
import {
  useSyncQueueStore,
  checkRealConnectivity,
  getLastConnectivityCheckAt,
  invalidateConnectivityCache,
  getOfflineSalesBackup,
  getOfflineOps,
} from '../store/syncQueueStore';
import {
  computeNextSyncIntervalMs,
  shouldProbeConnectivityOnVisibility,
  DIRTY_QUEUE_DEBOUNCE_MS,
} from '../lib/syncScheduler';
import { hasDirtyForm, isTransactionInFlight } from '../utils/appSessionGuard';

let daemonMountCount = 0;
let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
let listenersAttached = false;
let unsubscribeQueueObserver: (() => void) | null = null;
let nextRetryAllowedAt = 0;

function scheduleNextHeartbeat(overrideDelayMs?: number) {
  if (heartbeatTimer) {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (daemonMountCount <= 0) return;

  const { isOnline, pendingCount, consecutiveFailures, isRateLimited } = useSyncQueueStore.getState();
  const nextInterval =
    typeof overrideDelayMs === 'number'
      ? Math.max(250, overrideDelayMs)
      : computeNextSyncIntervalMs({ isOnline, pendingCount, consecutiveFailures, isRateLimited });

  if (pendingCount > 0 && consecutiveFailures > 0 && typeof overrideDelayMs !== 'number') {
    nextRetryAllowedAt = Date.now() + nextInterval;
  } else if (pendingCount === 0 || consecutiveFailures === 0) {
    nextRetryAllowedAt = 0;
  }

  heartbeatTimer = setTimeout(() => {
    runHeartbeat().catch(() => {});
  }, nextInterval);
}

async function runHeartbeat(ignoreBackoff = false) {
  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden' &&
    useSyncQueueStore.getState().pendingCount === 0
  ) {
    scheduleNextHeartbeat();
    return;
  }

  const preState = useSyncQueueStore.getState();
  // Idle & already online with no queued data: only run /health after the 30-min interval or cooldown
  const realOnline = await checkRealConnectivity();
  const state = useSyncQueueStore.getState();
  const wasOffline = !preState.isOnline;
  state.setOnline(realOnline);

  const backoffReady = ignoreBackoff || state.consecutiveFailures === 0 || Date.now() >= nextRetryAllowedAt;
  if (realOnline && (state.pendingCount > 0 || (wasOffline && state.pendingCount > 0)) && !state.isSyncing && backoffReady) {
    await state.syncAll(false, wasOffline).catch((e) => console.warn('Auto-sync cycle notice:', e));
  }

  scheduleNextHeartbeat();
}

function handleOnline() {
  invalidateConnectivityCache();
  nextRetryAllowedAt = 0;
  const store = useSyncQueueStore.getState();
  const wasOffline = !store.isOnline;
  store.setOnline(true);
  if (store.pendingCount > 0) {
    store.syncAll(false, wasOffline).catch((e) => console.warn('Online sync notice:', e));
  }
  scheduleNextHeartbeat();
}

function handleOffline() {
  invalidateConnectivityCache();
  useSyncQueueStore.getState().setOnline(false);
  scheduleNextHeartbeat();
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    const state = useSyncQueueStore.getState();
    const shouldProbe = shouldProbeConnectivityOnVisibility({
      isOnline: state.isOnline,
      pendingCount: state.pendingCount,
      lastCheckAt: getLastConnectivityCheckAt(),
      now: Date.now(),
    });
    if (shouldProbe) {
      runHeartbeat().catch(() => {});
    }
  } else if (document.visibilityState === 'hidden') {
    useSyncQueueStore.getState().flushOnPageHide();
  }
}

function handleFocus() {
  const state = useSyncQueueStore.getState();
  if (state.pendingCount === 0 || state.isSyncing) return;
  if (state.consecutiveFailures > 0 && Date.now() < nextRetryAllowedAt) return;
  state.syncAll(false).catch(() => {});
}

function handlePageHide() {
  useSyncQueueStore.getState().flushOnPageHide(true);
}

function handleBeforeUnload(e: BeforeUnloadEvent) {
  const localUnsynced = getOfflineSalesBackup().length + getOfflineOps().length;
  const activeWork = isTransactionInFlight() || hasDirtyForm();

  if (localUnsynced > 0) {
    useSyncQueueStore.getState().flushOnPageHide(true);
  }

  // Queued offline sales & ops are already durably persisted in localStorage,
  // so reloading never loses them. Only prompt Chrome's "Reload site?" dialog
  // when an active in-flight transaction or unsaved form edits would be interrupted.
  if (activeWork) {
    e.preventDefault();
    e.returnValue = 'You have unsaved changes or an active transaction in progress.';
    return e.returnValue;
  }
}

function startSyncDaemon() {
  daemonMountCount += 1;
  if (listenersAttached) return;
  listenersAttached = true;

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', handleFocus);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('beforeunload', handleBeforeUnload);

  // Data-driven observer: when queue becomes dirty while idle (on a 30m timer),
  // wake up quickly after the initial checkout call finishes rather than waiting 30m.
  let prevPending = useSyncQueueStore.getState().pendingCount;
  let prevOnline = useSyncQueueStore.getState().isOnline;
  unsubscribeQueueObserver = useSyncQueueStore.subscribe((state) => {
    if (prevPending === 0 && state.pendingCount > 0) {
      if (state.isOnline && !state.isSyncing && state.consecutiveFailures === 0) {
        scheduleNextHeartbeat(DIRTY_QUEUE_DEBOUNCE_MS);
      } else {
        scheduleNextHeartbeat();
      }
    } else if (prevPending > 0 && state.pendingCount === 0) {
      // Queue drained cleanly — relax timer back to 30 minutes
      scheduleNextHeartbeat();
    } else if (prevOnline !== state.isOnline) {
      scheduleNextHeartbeat();
    }
    prevPending = state.pendingCount;
    prevOnline = state.isOnline;
  });

  // Start cleanly: only flush right now if pending data already exists; otherwise schedule 30m safety net
  if (prevPending > 0) {
    runHeartbeat().catch(() => {});
  } else {
    scheduleNextHeartbeat();
  }
}

function stopSyncDaemon() {
  daemonMountCount = Math.max(0, daemonMountCount - 1);
  if (daemonMountCount > 0 || !listenersAttached) return;

  listenersAttached = false;
  nextRetryAllowedAt = 0;
  if (unsubscribeQueueObserver) {
    unsubscribeQueueObserver();
    unsubscribeQueueObserver = null;
  }
  if (heartbeatTimer) {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }

  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  window.removeEventListener('focus', handleFocus);
  window.removeEventListener('pagehide', handlePageHide);
  window.removeEventListener('beforeunload', handleBeforeUnload);
}

export const useSyncEngine = () => {
  const isOnline = useSyncQueueStore((s) => s.isOnline);
  const isSyncing = useSyncQueueStore((s) => s.isSyncing);
  const pendingCount = useSyncQueueStore((s) => s.pendingCount);
  const pendingSales = useSyncQueueStore((s) => s.pendingSales);
  const lastSyncedAt = useSyncQueueStore((s) => s.lastSyncedAt);
  const syncError = useSyncQueueStore((s) => s.syncError);
  const cloudReadError = useSyncQueueStore((s) => s.cloudReadError);
  const syncAll = useSyncQueueStore((s) => s.syncAll);

  useEffect(() => {
    startSyncDaemon();
    return () => {
      stopSyncDaemon();
    };
  }, []);

  const syncStatus: 'IDLE' | 'SYNCING' | 'ERROR' = isSyncing
    ? 'SYNCING'
    : syncError || cloudReadError
      ? 'ERROR'
      : 'IDLE';

  return {
    isOnline,
    isSyncing,
    pendingCount,
    pendingSales,
    lastSyncedAt,
    syncStatus,
    cloudReadError,
    syncAll,
    processQueue: syncAll,
  };
};
