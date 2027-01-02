import {
  IDLE_ONLINE_SYNC_INTERVAL_MS,
  IDLE_OFFLINE_PASSIVE_INTERVAL_MS,
  PENDING_OFFLINE_PROBE_MS,
  VISIBILITY_RECHECK_COOLDOWN_MS,
  computeNextSyncIntervalMs,
  shouldProbeConnectivityOnVisibility,
  getAdaptiveBatchSize,
} from './syncScheduler.ts';

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

// 1. Idle clean states: 30 minutes online, 5 minutes passive offline
assertEqual(
  computeNextSyncIntervalMs({ isOnline: true, pendingCount: 0, consecutiveFailures: 0 }),
  IDLE_ONLINE_SYNC_INTERVAL_MS,
  'Clean online client must sleep for 30 minutes',
);
assertEqual(IDLE_ONLINE_SYNC_INTERVAL_MS, 1_800_000, 'Idle online interval should be 1,800,000 ms');

assertEqual(
  computeNextSyncIntervalMs({ isOnline: false, pendingCount: 0, consecutiveFailures: 0 }),
  IDLE_OFFLINE_PASSIVE_INTERVAL_MS,
  'Clean offline client must not spam /health every few seconds',
);

// 2. Dirty offline queue waiting on network recovery
assertEqual(
  computeNextSyncIntervalMs({ isOnline: false, pendingCount: 2, consecutiveFailures: 0 }),
  PENDING_OFFLINE_PROBE_MS,
  'Dirty offline queue probes connectivity every 45s while offline',
);

// 3. Dirty online transient failure backoff (jitter-free midpoint random = 0.5)
assertEqual(
  computeNextSyncIntervalMs({ isOnline: true, pendingCount: 1, consecutiveFailures: 0, isRateLimited: false, random: () => 0.5 }),
  4_000,
  'First transient online retry starts at 4s',
);
assertEqual(
  computeNextSyncIntervalMs({ isOnline: true, pendingCount: 1, consecutiveFailures: 3, isRateLimited: false, random: () => 0.5 }),
  32_000,
  'Fourth transient online retry backs off to 32s',
);

// 4. Rate-limited (429 RESOURCE_EXHAUSTED) uses stricter 20s base up to 15 min
assertEqual(
  computeNextSyncIntervalMs({ isOnline: true, pendingCount: 1, consecutiveFailures: 0, isRateLimited: true, random: () => 0.5 }),
  20_000,
  '429 rate-limited queue starts backoff at 20s',
);
assertEqual(
  computeNextSyncIntervalMs({ isOnline: true, pendingCount: 1, consecutiveFailures: 8, isRateLimited: true, random: () => 0.5 }),
  900_000,
  'Sustained 429 rate-limited queue caps at 15 minutes',
);

// 5. Visibility re-probe skips recent healthy checks when queue is empty
assertEqual(
  shouldProbeConnectivityOnVisibility({
    isOnline: true,
    pendingCount: 0,
    lastCheckAt: 1_000_000,
    now: 1_000_000 + VISIBILITY_RECHECK_COOLDOWN_MS - 1_000,
  }),
  false,
  'Must skip visibility /health check within 5m cooldown when clean & online',
);
assertEqual(
  shouldProbeConnectivityOnVisibility({
    isOnline: true,
    pendingCount: 0,
    lastCheckAt: 1_000_000,
    now: 1_000_000 + VISIBILITY_RECHECK_COOLDOWN_MS + 1,
  }),
  true,
  'Must probe connectivity after 5m visibility cooldown elapses',
);
assertEqual(
  shouldProbeConnectivityOnVisibility({
    isOnline: true,
    pendingCount: 1,
    lastCheckAt: 1_000_000,
    now: 1_000_500,
  }),
  true,
  'Must always probe on visibility when pending records exist',
);
assertEqual(
  shouldProbeConnectivityOnVisibility({
    isOnline: false,
    pendingCount: 0,
    lastCheckAt: 1_000_000,
    now: 1_000_500,
  }),
  true,
  'Must probe on visibility when client was marked offline',
);

// 6. Adaptive batch sizing on constrained rural networks
assertEqual(getAdaptiveBatchSize({ saveData: true, effectiveType: '4g' }), 2, 'Save-Data uses smaller batch');
assertEqual(getAdaptiveBatchSize({ effectiveType: '2g' }), 2, '2G connection uses smaller batch');
assertEqual(getAdaptiveBatchSize({ effectiveType: '4g' }), 5, 'Healthy connection uses batch size 5');
assertEqual(getAdaptiveBatchSize(null), 5, 'Missing NetworkInformation defaults to batch size 5');

console.log('✓ syncScheduler unit tests passed');
