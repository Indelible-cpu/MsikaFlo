import { lazy, type ComponentType } from 'react';
import { isInteractiveWorkBusy } from './appSessionGuard';

const CHUNK_RELOAD_KEY = 'last_chunk_reload';
const CHUNK_RELOAD_COOLDOWN_MS = 15000;

export function isChunkLoadError(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '').toLowerCase();
  const name = String((error as any)?.name || '').toLowerCase();
  return (
    name === 'chunkloaderror' ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('failed to load module script') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk')
  );
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wraps React.lazy with bounded retries for transient mobile network blips
 * and safe auto-reload when a new deployment invalidates stale chunk hashes.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    const delays = [350, 900];
    let lastError: unknown;

    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (attempt < delays.length && isChunkLoadError(err)) {
          await wait(delays[attempt]);
          continue;
        }
        break;
      }
    }

    if (isChunkLoadError(lastError) && typeof window !== 'undefined' && !isInteractiveWorkBusy()) {
      try {
        const lastReload = sessionStorage.getItem(CHUNK_RELOAD_KEY);
        const now = Date.now();
        if (!lastReload || now - parseInt(lastReload, 10) > CHUNK_RELOAD_COOLDOWN_MS) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
          window.location.reload();
          // Keep Suspense spinner visible briefly while the browser reloads
          await wait(2000);
        }
      } catch {
        // Fall through to ErrorBoundary if sessionStorage or reload is blocked
      }
    }

    throw lastError;
  });
}
