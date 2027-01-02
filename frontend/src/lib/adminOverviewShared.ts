/**
 * Shared in-flight deduplication and short-lived cache for Super Admin `/v1/admin/overview`.
 * Prevents Layout alert sync and SuperAdminDashboard mount from issuing duplicate
 * simultaneous requests to the Worker and Firestore.
 */

let cachedOverview: any | null = null;
let cachedAt = 0;
let inFlightPromise: Promise<any> | null = null;

const OVERVIEW_DEDUP_TTL_MS = 15_000;

export function getCachedAdminOverviewSnapshot<T = any>(): T | null {
  return cachedOverview as T | null;
}

export function clearCachedAdminOverview(): void {
  cachedOverview = null;
  cachedAt = 0;
}

export async function fetchSharedAdminOverview<T = any>(
  fetcher: () => Promise<T>,
  options?: { force?: boolean; ttlMs?: number },
): Promise<T> {
  const force = Boolean(options?.force);
  const ttlMs = options?.ttlMs ?? OVERVIEW_DEDUP_TTL_MS;

  if (!force && cachedOverview !== null && Date.now() - cachedAt < ttlMs) {
    return cachedOverview as T;
  }
  if (!force && inFlightPromise) {
    return inFlightPromise as Promise<T>;
  }

  const run = (async () => {
    const result = await fetcher();
    cachedOverview = result;
    cachedAt = Date.now();
    return result;
  })();

  inFlightPromise = run;
  try {
    return await run;
  } finally {
    if (inFlightPromise === run) {
      inFlightPromise = null;
    }
  }
}
