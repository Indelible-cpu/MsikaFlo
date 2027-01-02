import { clearCachedAdminOverview, fetchSharedAdminOverview } from './adminOverviewShared.ts';

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

async function main() {
  clearCachedAdminOverview();
  let callCount = 0;

  let resolveFirst!: (val: { ok: boolean; seq: number }) => void;
  const slowFetcher = () => {
    callCount += 1;
    return new Promise<{ ok: boolean; seq: number }>((resolve) => {
      resolveFirst = resolve;
    });
  };

  // Two simultaneous callers (Layout + SuperAdminDashboard) must share 1 in-flight request
  const p1 = fetchSharedAdminOverview(slowFetcher, { force: false });
  const p2 = fetchSharedAdminOverview(slowFetcher, { force: false });
  assertEqual(callCount, 1, 'Concurrent overview mounts must deduplicate to 1 network request');

  resolveFirst({ ok: true, seq: 1 });
  const [r1, r2] = await Promise.all([p1, p2]);
  assertEqual(r1.seq, 1, 'First caller receives payload');
  assertEqual(r2.seq, 1, 'Second caller receives shared payload');

  // Subsequent non-forced call within TTL returns cached snapshot with zero extra calls
  const r3 = await fetchSharedAdminOverview(async () => {
    callCount += 1;
    return { ok: true, seq: 2 };
  }, { force: false, ttlMs: 15_000 });
  assertEqual(r3.seq, 1, 'Call within TTL reuses cached overview');
  assertEqual(callCount, 1, 'TTL hit must not trigger new network request');

  // Forced call bypasses TTL after explicit refresh or mutation
  const r4 = await fetchSharedAdminOverview(async () => {
    callCount += 1;
    return { ok: true, seq: 3 };
  }, { force: true });
  assertEqual(r4.seq, 3, 'Forced refresh returns fresh payload');
  assertEqual(callCount, 2, 'Forced refresh increments network count');

  clearCachedAdminOverview();
  console.log('✓ adminOverviewShared unit tests passed');
}

main().catch((err) => {
  console.error(err);
  throw err;
});
