/**
 * Data-driven & adaptive synchronization scheduler helpers.
 * Keeps idle connected clients quiet (30-minute safety-net heartbeat, zero Firestore reads)
 * while reacting immediately to dirty offline queues, reconnects, and 429 rate limits.
 */

import { computeBackoffDelayMs } from './retryBackoff.ts';

export const IDLE_ONLINE_SYNC_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
export const IDLE_OFFLINE_PASSIVE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
export const PENDING_OFFLINE_PROBE_MS = 45 * 1000; // 45 seconds when records are queued offline
export const VISIBILITY_RECHECK_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes when clean & online
export const DIRTY_QUEUE_DEBOUNCE_MS = 1_500; // Allow in-flight checkout upload to settle before sweep

export interface SyncScheduleInput {
  isOnline: boolean;
  pendingCount: number;
  consecutiveFailures: number;
  isRateLimited?: boolean;
  random?: () => number;
}

export function computeNextSyncIntervalMs(input: SyncScheduleInput): number {
  const { isOnline, pendingCount, consecutiveFailures, isRateLimited, random } = input;

  if (pendingCount > 0) {
    if (!isOnline) {
      return PENDING_OFFLINE_PROBE_MS;
    }
    if (isRateLimited) {
      // Back off respectfully on 429 RESOURCE_EXHAUSTED: ~20s -> 40s -> 80s ... -> 15 min max
      return computeBackoffDelayMs(consecutiveFailures, {
        baseMs: 20_000,
        maxMs: 900_000,
        jitterRatio: 0.2,
        random,
      });
    }
    // Transient upload failure backoff: ~4s -> 8s -> 16s ... -> 5 min max
    return computeBackoffDelayMs(consecutiveFailures, {
      baseMs: 4_000,
      maxMs: 300_000,
      jitterRatio: 0.2,
      random,
    });
  }

  return isOnline ? IDLE_ONLINE_SYNC_INTERVAL_MS : IDLE_OFFLINE_PASSIVE_INTERVAL_MS;
}

export interface VisibilityProbeInput {
  isOnline: boolean;
  pendingCount: number;
  lastCheckAt: number;
  now: number;
}

export function shouldProbeConnectivityOnVisibility(input: VisibilityProbeInput): boolean {
  if (input.pendingCount > 0) return true;
  if (!input.isOnline) return true;
  return input.now - input.lastCheckAt >= VISIBILITY_RECHECK_COOLDOWN_MS;
}

export interface NetworkConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
}

export function getAdaptiveBatchSize(connection?: NetworkConnectionLike | null): number {
  if (!connection) return 5;
  if (connection.saveData) return 2;
  const eff = String(connection.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g') return 2;
  return 5;
}
