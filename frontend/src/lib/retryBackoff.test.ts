import {
  computeBackoffDelayMs,
  createListenerRetryController,
  isNonRetryableFirestoreError,
  isRetryableHttpStatus,
} from './retryBackoff.ts';

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

function assertTrue(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

// 1. Deterministic jitter-free exponential growth checks
assertEqual(
  computeBackoffDelayMs(0, { baseMs: 4000, maxMs: 300000, jitterRatio: 0.2, random: () => 0.5 }),
  4000,
  'Failure 0 should schedule at base delay',
);
assertEqual(
  computeBackoffDelayMs(1, { baseMs: 4000, maxMs: 300000, jitterRatio: 0.2, random: () => 0.5 }),
  8000,
  'Failure 1 should double',
);
assertEqual(
  computeBackoffDelayMs(4, { baseMs: 4000, maxMs: 300000, jitterRatio: 0.2, random: () => 0.5 }),
  64000,
  'Failure 4 should be 64s',
);
assertEqual(
  computeBackoffDelayMs(10, { baseMs: 4000, maxMs: 300000, jitterRatio: 0.2, random: () => 0.5 }),
  300000,
  'Large failure count must cap at maxMs',
);

// 2. Bounds with jitter extremes
const low = computeBackoffDelayMs(2, { baseMs: 4000, maxMs: 300000, jitterRatio: 0.2, random: () => 0 });
const high = computeBackoffDelayMs(2, { baseMs: 4000, maxMs: 300000, jitterRatio: 0.2, random: () => 1 });
assertTrue(low >= 12800 && low <= 16000, `Lower jitter bound out of range: ${low}`);
assertTrue(high >= 16000 && high <= 19200, `Upper jitter bound out of range: ${high}`);

// 3. Non-retryable Firestore errors must stop tight retry loops
assertTrue(isNonRetryableFirestoreError({ code: 'permission-denied' }), 'permission-denied is non-retryable');
assertTrue(isNonRetryableFirestoreError({ code: 'failed-precondition' }), 'failed-precondition is non-retryable');
assertTrue(!isNonRetryableFirestoreError({ code: 'resource-exhausted' }), 'resource-exhausted is retryable with backoff');
assertTrue(!isNonRetryableFirestoreError({ code: 'unavailable' }), 'unavailable is retryable with backoff');

// 4. HTTP retryability must preserve 401/408/409/429/5xx and drop 400/403/404/422
assertTrue(isRetryableHttpStatus(401), '401 token expiry should be retryable');
assertTrue(isRetryableHttpStatus(429), '429 rate limit should be retryable');
assertTrue(isRetryableHttpStatus(503), '503 service unavailable should be retryable');
assertTrue(!isRetryableHttpStatus(400), '400 validation error should not retry');
assertTrue(!isRetryableHttpStatus(403), '403 authorization rejection should not retry');
assertTrue(!isRetryableHttpStatus(422), '422 validation error should not retry');

// 5. ListenerRetryController skips permission-denied and schedules backoff on transient errors
const controller = createListenerRetryController({ baseMs: 1000, maxMs: 10000 });
const deniedScheduled = controller.schedule('t1', () => true, () => {}, { code: 'permission-denied' });
assertEqual(deniedScheduled, false, 'Should not schedule retry loop on permission-denied');
assertEqual(controller.getFailures(), 0, 'Failure count must stay 0 when skipped');

const transientScheduled = controller.schedule('t1', () => true, () => {}, { code: 'resource-exhausted' });
assertEqual(transientScheduled, true, 'Should schedule retry on resource-exhausted');
assertEqual(controller.getFailures(), 1, 'Failure count increments after scheduling');
controller.reset();
assertEqual(controller.getFailures(), 0, 'Reset clears failures and pending timer');

console.log('✓ retryBackoff unit tests passed');
