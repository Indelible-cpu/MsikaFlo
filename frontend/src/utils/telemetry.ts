import { SAAS_API_URL, getActiveTenantId } from '../lib/tenantContext';
import { APP_VERSION } from './version';

export type TelemetryCategory =
  | 'RENDER_CRASH'
  | 'RUNTIME_ERROR'
  | 'SYNC_FAILURE'
  | 'AUTH_ERROR'
  | 'UPDATE_FAILURE';

function sanitizeErrorMessage(raw: string): string {
  return String(raw || 'Unknown error')
    // Redact Bearer tokens, emails, and long numeric strings (phones/IDs)
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/\b\d{8,15}\b/g, '[NUM]')
    .slice(0, 240);
}

const recentSentKeys = new Map<string, number>();

export function reportClientError(category: TelemetryCategory, message: string): void {
  if (typeof window === 'undefined' || !SAAS_API_URL) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const cleanMsg = sanitizeErrorMessage(message);
  const route = window.location.pathname.slice(0, 80);
  const dedupeKey = `${category}:${route}:${cleanMsg.slice(0, 60)}`;
  const now = Date.now();
  const prev = recentSentKeys.get(dedupeKey);
  if (prev && now - prev < 60_000) return;
  recentSentKeys.set(dedupeKey, now);

  try {
    void fetch(`${SAAS_API_URL}/v1/telemetry/client-error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        category,
        message: cleanMsg,
        route,
        appVersion: APP_VERSION,
        tenantId: getActiveTenantId() || '',
      }),
    }).catch(() => {});
  } catch {
    // Non-blocking telemetry
  }
}
