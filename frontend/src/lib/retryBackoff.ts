/**
 * Shared bounded exponential backoff with jitter and retryability classifiers
 * for offline queue retries and Firestore listener recovery.
 */

export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  jitterRatio?: number;
  random?: () => number;
}

export function computeBackoffDelayMs(failures: number, options?: BackoffOptions): number {
  const baseMs = Math.max(250, options?.baseMs ?? 4_000);
  const maxMs = Math.max(baseMs, options?.maxMs ?? 300_000);
  const jitterRatio = Math.min(0.5, Math.max(0, options?.jitterRatio ?? 0.2));
  const randomFn = options?.random ?? Math.random;

  const exponent = Math.min(Math.max(0, Math.floor(failures)), 12);
  const raw = Math.min(maxMs, baseMs * Math.pow(2, exponent));
  const spread = raw * jitterRatio;
  const jittered = raw + (randomFn() * 2 - 1) * spread;
  return Math.max(baseMs, Math.min(maxMs, Math.round(jittered)));
}

const NON_RETRYABLE_FIRESTORE_CODES = new Set([
  'permission-denied',
  'unauthenticated',
  'invalid-argument',
  'not-found',
  'already-exists',
  'failed-precondition',
  'out-of-range',
  'unimplemented',
]);

export function isNonRetryableFirestoreError(error: any): boolean {
  const code = String(error?.code || '').trim().toLowerCase();
  if (!code) return false;
  return NON_RETRYABLE_FIRESTORE_CODES.has(code);
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 401 || status === 408 || status === 409 || status === 429 || status >= 500;
}

export interface ListenerRetryController {
  schedule: (
    tenantKey: string,
    canRetry: () => boolean,
    retryFn: () => Promise<unknown> | unknown,
    error?: any,
  ) => boolean;
  reset: () => void;
  cancelTimer: () => void;
  getFailures: () => number;
}

export function createListenerRetryController(options?: { baseMs?: number; maxMs?: number }): ListenerRetryController {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  const baseMs = options?.baseMs ?? 10_000;
  const maxMs = options?.maxMs ?? 120_000;

  return {
    schedule: (_tenantKey, canRetry, retryFn, error) => {
      if (isNonRetryableFirestoreError(error)) {
        return false;
      }
      if (timer || !canRetry()) {
        return false;
      }
      const delayMs = computeBackoffDelayMs(failures, { baseMs, maxMs, jitterRatio: 0.25 });
      failures += 1;
      timer = setTimeout(() => {
        timer = null;
        if (!canRetry()) return;
        Promise.resolve(retryFn()).catch(() => {});
      }, delayMs);
      return true;
    },
    reset: () => {
      failures = 0;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    cancelTimer: () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    getFailures: () => failures,
  };
}
