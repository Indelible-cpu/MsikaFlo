import {
  adminUpdateUserPasswordAndState,
  fsDeleteDoc,
  fsGetDoc,
  fsListAllDocs,
  fsSetDoc,
  sendFcmMessages,
} from './firebaseAdmin';
import type {
  Env,
  SecurityAttackCategory,
  SecurityBlockRecord,
  SecurityIncidentRecord,
  SecurityOutcome,
  SecuritySeverity,
  VerifiedFirebaseUser,
} from './types';

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeClientError(err: unknown, fallback = 'Request could not be completed.'): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (!msg) return fallback;
  const lower = msg.toLowerCase();
  if (
    lower.includes('firestore') ||
    lower.includes('google oauth') ||
    lower.includes('private_key') ||
    lower.includes('service account') ||
    lower.includes('econn') ||
    lower.includes('stack') ||
    msg.length > 260
  ) {
    return fallback;
  }
  return msg;
}

export function formatMalawiTimestamp(nowMs = Date.now()): string {
  // Africa/Blantyre (CAT) is fixed UTC+2 with no DST.
  const catMs = nowMs + 2 * 60 * 60 * 1000;
  return `${new Date(catMs).toISOString().replace('T', ' ').slice(0, 19)} CAT (UTC+2)`;
}

export function parseUserAgentSummary(uaRaw: string | null): SecurityIncidentRecord['device'] {
  const ua = String(uaRaw || '').slice(0, 300);
  const lower = ua.toLowerCase();
  let deviceType: SecurityIncidentRecord['device']['deviceType'] = 'unknown';
  if (!ua || /bot|crawler|spider|curl|wget|python-requests|postman|insomnia|httpie/i.test(lower)) {
    deviceType = ua ? 'bot' : 'unknown';
  } else if (/ipad|tablet|playbook|silk/i.test(lower) || (/android/i.test(lower) && !/mobile/i.test(lower))) {
    deviceType = 'tablet';
  } else if (/mobi|iphone|ipod|android|opera mini|iemobile/i.test(lower)) {
    deviceType = 'mobile';
  } else {
    deviceType = 'desktop';
  }

  let browser = 'Unknown';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = 'Safari';
  else if (/curl/i.test(ua)) browser = 'curl';

  let os = 'Unknown';
  if (/windows nt/i.test(ua)) os = 'Windows';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/mac os x/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  return {
    deviceType,
    browser,
    os,
    deviceModelNote: 'Reported by User-Agent header (unverified; browsers generally mask exact hardware models).',
    userAgent: ua || 'Not supplied',
  };
}

export function extractGeoEstimate(request: Request): SecurityIncidentRecord['geoEstimate'] {
  const cf = (request as any).cf as Record<string, any> | undefined;
  return {
    country: String(cf?.country || 'Unknown'),
    city: String(cf?.city || 'Unknown'),
    region: String(cf?.region || 'Unknown'),
    ...(typeof cf?.asn === 'number' ? { asn: cf.asn } : {}),
    ...(typeof cf?.asOrganization === 'string' ? { asOrganization: cf.asOrganization } : {}),
    isEstimated: true,
    note: 'Approximate IP geolocation from edge network metadata (not GPS; VPN/mobile CGNAT may shift location).',
  };
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

// ── In-memory isolate cache for active containment blocks & alert dedup ────────
const blockCache = new Map<string, { block: SecurityBlockRecord | null; fetchedAt: number }>();
const strikeCounter = new Map<string, { count: number; resetAt: number }>();
const alertDedupeCache = new Map<string, number>();

export async function sha256Short(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

export async function checkActiveContainment(
  env: Env,
  ip: string,
  uidOrEmail?: string,
): Promise<SecurityBlockRecord | null> {
  const nowMs = Date.now();
  const candidates: Array<{ scope: 'IP' | 'ACCOUNT'; value: string; id: string }> = [];
  if (ip && ip !== 'unknown') {
    candidates.push({ scope: 'IP', value: ip, id: `ip_${await sha256Short(ip)}` });
  }
  if (uidOrEmail) {
    const clean = uidOrEmail.trim().toLowerCase();
    candidates.push({ scope: 'ACCOUNT', value: clean, id: `acct_${await sha256Short(clean)}` });
  }

  for (const c of candidates) {
    const cached = blockCache.get(c.id);
    if (cached && nowMs - cached.fetchedAt < 15_000) {
      if (cached.block && !cached.block.released && cached.block.expiresAt > nowMs) {
        return cached.block;
      }
      continue;
    }
    const doc = await fsGetDoc<SecurityBlockRecord>(env, `securityBlocks/${c.id}`).catch(() => null);
    blockCache.set(c.id, { block: doc, fetchedAt: nowMs });
    if (doc && !doc.released && Number(doc.expiresAt || 0) > nowMs) {
      return doc;
    }
  }
  return null;
}

export function bumpStrikeCounter(key: string, windowMs = 5 * 60 * 1000): number {
  const nowMs = Date.now();
  const entry = strikeCounter.get(key);
  if (!entry || nowMs >= entry.resetAt) {
    strikeCounter.set(key, { count: 1, resetAt: nowMs + windowMs });
    if (strikeCounter.size > 4000) {
      for (const [k, v] of strikeCounter.entries()) {
        if (nowMs >= v.resetAt) strikeCounter.delete(k);
      }
    }
    return 1;
  }
  entry.count += 1;
  return entry.count;
}

export async function applyProportionateContainment(
  env: Env,
  params: {
    scope: 'IP' | 'ACCOUNT';
    value: string;
    reason: string;
    attackCategory: SecurityAttackCategory;
    severity: SecuritySeverity;
    strikeCount: number;
    revokeUid?: string;
  },
): Promise<SecurityBlockRecord | null> {
  if (!params.value || params.value === 'unknown') return null;
  const nowMs = Date.now();
  const cleanVal = params.scope === 'ACCOUNT' ? params.value.trim().toLowerCase() : params.value.trim();
  const id = `${params.scope === 'IP' ? 'ip' : 'acct'}_${await sha256Short(cleanVal)}`;

  // Proportionate temporary cooldown (15m -> 1h -> 6h max; avoids permanent IP bans for shared mobile CGNAT/VPNs)
  const durationMs =
    params.severity === 'CRITICAL'
      ? 6 * 60 * 60 * 1000
      : params.strikeCount >= 10
        ? 60 * 60 * 1000
        : 15 * 60 * 1000;

  const block: SecurityBlockRecord = {
    id,
    scope: params.scope,
    value: cleanVal,
    reason: params.reason.slice(0, 300),
    attackCategory: params.attackCategory,
    severity: params.severity,
    strikeCount: params.strikeCount,
    createdAt: nowMs,
    expiresAt: nowMs + durationMs,
    released: false,
    releasedAt: null,
    releasedBy: '',
    releaseNote: '',
  };

  await fsSetDoc(env, `securityBlocks/${id}`, { ...block } as unknown as Record<string, unknown>, false).catch(() => {});
  blockCache.set(id, { block, fetchedAt: nowMs });

  if (params.revokeUid && params.severity === 'CRITICAL') {
    await adminUpdateUserPasswordAndState(env, params.revokeUid, { revokeTokens: true }).catch(() => {});
  }
  return block;
}

function getSecurityAdminEmails(env: Env): string[] {
  const combined = [env.SECURITY_ALERT_EMAILS || '', env.SUPER_ADMIN_EMAILS || '']
    .join(',')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return Array.from(new Set(combined));
}

function recommendedActionForCategory(category: SecurityAttackCategory): string {
  switch (category) {
    case 'SUPERADMIN_COMPROMISE':
      return 'Immediately revoke Super Admin sessions, rotate Firebase/Cloudflare credentials, review Platform Audit Logs, and verify backup integrity.';
    case 'CROSS_TENANT_ACCESS':
      return 'Inspect the source account and tenant claims, revoke compromised sessions if unauthorized, and verify tenant isolation logs.';
    case 'MASS_DELETION':
    case 'SUSPECTED_RANSOMWARE':
      return 'Suspend affected account sessions immediately, inspect pre-wipe backup snapshot, and restore missing records if unauthorized.';
    case 'PRIVILEGE_ESCALATION':
      return 'Audit target user role/claims in Firebase Auth and tenant user collection; revoke tokens and revert unauthorized privilege changes.';
    case 'BACKUP_FAILURE':
      return 'Inspect GitHub Actions backup workflow and R2/backup storage logs, resolve credential/quota errors, and trigger an immediate manual backup.';
    case 'BRUTE_FORCE_ATTACK':
      return 'Monitor targeted account/IP cooldown in the Security Dashboard; notify account owner if sustained credential stuffing continues.';
    case 'LARGE_DATA_EXPORT':
      return 'Verify with the tenant owner whether the full workspace export was authorized; revoke sessions if suspicious.';
    default:
      return 'Review incident details in the Super Admin Security Dashboard and release or escalate containment as needed.';
  }
}

async function dispatchSecurityEmail(
  env: Env,
  incident: SecurityIncidentRecord,
): Promise<{ sent: boolean; error?: string }> {
  const recipients = getSecurityAdminEmails(env);
  if (!env.RESEND_API_KEY || env.RESEND_API_KEY.trim().length < 8 || recipients.length === 0) {
    return { sent: false, error: 'RESEND_API_KEY or admin email is not configured.' };
  }

  const subject = `[MsikaFlo SECURITY ${incident.severity}] ${incident.attackCategory.replace(/_/g, ' ')} (${incident.outcome})`;
  const recAction = recommendedActionForCategory(incident.attackCategory);
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.55;color:#0f172a;max-width:640px">
      <div style="background:${incident.severity === 'CRITICAL' ? '#991b1b' : '#b45309'};color:#ffffff;padding:16px 20px;border-radius:10px 10px 0 0">
        <h2 style="margin:0;font-size:18px">MsikaFlo Security Alert — ${escapeHtml(incident.severity)}</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9">${escapeHtml(incident.attackCategory.replace(/_/g, ' '))}</p>
      </div>
      <div style="border:1px solid #e2e8f0;border-top:none;padding:18px 20px;border-radius:0 0 10px 10px;background:#ffffff">
        <table style="width:100%;border-collapse:collapse;font-size:13px">
          <tr><td style="padding:6px 0;color:#64748b;width:170px"><strong>Incident ID</strong></td><td>${escapeHtml(incident.id)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>UTC Time</strong></td><td>${escapeHtml(incident.utcTimestamp)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Malawi Time</strong></td><td>${escapeHtml(incident.malawiTimestamp)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Account / Email</strong></td><td>${escapeHtml(incident.accountName || 'Unknown')} (${escapeHtml(incident.email || 'N/A')})</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Target Tenant</strong></td><td>${escapeHtml(incident.targetTenantId || 'Platform / N/A')}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Source IP</strong></td><td>${escapeHtml(incident.sourceIp)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Approx. Location</strong></td><td>${escapeHtml(incident.geoEstimate.city)}, ${escapeHtml(incident.geoEstimate.country)} <em>(IP-estimated, not GPS)</em></td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Device (UA)</strong></td><td>${escapeHtml(incident.device.deviceType)} / ${escapeHtml(incident.device.os)} / ${escapeHtml(incident.device.browser)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Attempted Operation</strong></td><td>${escapeHtml(incident.httpMethod)} ${escapeHtml(incident.targetEndpoint)} — ${escapeHtml(incident.attemptedOperation)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Detection</strong></td><td>${escapeHtml(incident.detectionMechanism)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b"><strong>Security Response</strong></td><td><strong>${escapeHtml(incident.securityResponse)}</strong> (${escapeHtml(incident.outcome)})</td></tr>
        </table>
        <div style="margin-top:14px;padding:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;font-size:13px">
          <strong>Recommended Administrative Action:</strong><br/>
          ${escapeHtml(recAction)}
        </div>
        <p style="margin:14px 0 0;font-size:12px;color:#64748b">
          Details: ${escapeHtml(incident.details)}<br/>
          No passwords, authentication tokens, or sensitive customer payloads are included in this alert.
        </p>
      </div>
    </div>
  `;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM || 'MsikaFlo Security <noreply@msikaflo.web.app>',
        to: recipients,
        subject,
        html,
      }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      return { sent: false, error: `HTTP ${res.status}: ${errTxt.slice(0, 160)}` };
    }
    return { sent: true };
  } catch (err: any) {
    return { sent: false, error: String(err?.message || 'Network error').slice(0, 160) };
  }
}

export async function recordSecurityIncident(
  env: Env,
  request: Request | null,
  input: {
    caller?: Partial<VerifiedFirebaseUser> | null;
    accountName?: string;
    email?: string;
    phone?: string;
    targetTenantId?: string;
    endpoint?: string;
    method?: string;
    attemptedOperation: string;
    attackCategory: SecurityAttackCategory;
    severity: SecuritySeverity;
    detectionMechanism: string;
    securityResponse: string;
    outcome: SecurityOutcome;
    details: string;
    notifyImmediately?: boolean;
  },
): Promise<SecurityIncidentRecord> {
  const nowMs = Date.now();
  const id = `sec_${nowMs}_${crypto.randomUUID().slice(0, 8)}`;
  const urlPath = request ? new URL(request.url).pathname : (input.endpoint || '/system');
  const sourceIp = request ? getClientIp(request) : 'system';
  const geoEstimate = request
    ? extractGeoEstimate(request)
    : {
        country: 'System',
        city: 'Internal',
        region: 'Worker',
        isEstimated: true as const,
        note: 'Generated by internal background/scheduled job.',
      };
  const device = request
    ? parseUserAgentSummary(request.headers.get('User-Agent'))
    : {
        deviceType: 'bot' as const,
        browser: 'ScheduledWorker',
        os: 'CloudflareWorkers',
        deviceModelNote: 'Internal server task.',
        userAgent: 'ScheduledWorker',
      };

  const incident: SecurityIncidentRecord = {
    id,
    utcTimestamp: new Date(nowMs).toISOString(),
    malawiTimestamp: formatMalawiTimestamp(nowMs),
    createdAt: nowMs,
    sourceIp,
    geoEstimate,
    accountName: String(input.accountName || '').slice(0, 120),
    email: String(input.email || input.caller?.email || '').trim().toLowerCase().slice(0, 140),
    uid: String(input.caller?.uid || '').slice(0, 128),
    phone: String(input.phone || '').slice(0, 40),
    device,
    targetTenantId: String(input.targetTenantId || input.caller?.tenantId || '').slice(0, 80),
    targetEndpoint: String(input.endpoint || urlPath).slice(0, 140),
    httpMethod: String(input.method || request?.method || 'POST').slice(0, 16),
    attemptedOperation: String(input.attemptedOperation).slice(0, 160),
    attackCategory: input.attackCategory,
    severity: input.severity,
    detectionMechanism: String(input.detectionMechanism).slice(0, 160),
    securityResponse: String(input.securityResponse).slice(0, 200),
    outcome: input.outcome,
    details: String(input.details)
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
      .slice(0, 400),
    resolved: false,
    resolvedAt: null,
    resolvedBy: '',
    resolutionNote: '',
    alertSent: false,
  };

  // Deduplicate high-volume alerts (same category + IP + tenant within 10 minutes) while still logging the incident
  const dedupeKey = `${incident.attackCategory}:${incident.sourceIp}:${incident.targetTenantId}:${incident.email}`;
  const lastAlertAt = alertDedupeCache.get(dedupeKey) || 0;
  const shouldAlert =
    input.notifyImmediately === true ||
    ((incident.severity === 'CRITICAL' || incident.severity === 'HIGH') &&
      nowMs - lastAlertAt > 10 * 60 * 1000);

  if (shouldAlert) {
    alertDedupeCache.set(dedupeKey, nowMs);
    if (alertDedupeCache.size > 2000) {
      for (const [k, ts] of alertDedupeCache.entries()) {
        if (nowMs - ts > 15 * 60 * 1000) alertDedupeCache.delete(k);
      }
    }

    const emailRes = await dispatchSecurityEmail(env, incident);
    incident.alertSent = emailRes.sent;

    // Secondary operational notification: platformNotifications + Super Admin FCM push
    const notifId = `sec_notif_${id}`;
    await fsSetDoc(
      env,
      `platformNotifications/${notifId}`,
      {
        id: notifId,
        type: 'SECURITY_ALERT',
        severity: incident.severity,
        attackCategory: incident.attackCategory,
        tenantId: incident.targetTenantId || 'platform',
        businessName: `Security Alert: ${incident.attackCategory.replace(/_/g, ' ')}`,
        ownerEmail: incident.email || 'unknown',
        triggerSource: incident.detectionMechanism,
        reason: `${incident.severity} — ${incident.attemptedOperation} from ${incident.sourceIp} (${incident.outcome})`,
        read: false,
        createdAt: nowMs,
      },
      false,
    ).catch(() => {});

    try {
      const tokenDoc = await fsGetDoc<{ tokens?: string[] }>(env, 'platformConfig/adminPushTokens').catch(() => null);
      const tokens = Array.isArray(tokenDoc?.tokens) ? tokenDoc.tokens.filter(Boolean) : [];
      if (tokens.length > 0) {
        await sendFcmMessages(env, tokens, {
          title: `Security ${incident.severity}: ${incident.attackCategory.replace(/_/g, ' ')}`,
          body: `${incident.attemptedOperation} (${incident.sourceIp}) — ${incident.outcome}`,
          url: '/admin?tab=security',
          data: { type: 'SECURITY_ALERT', incidentId: incident.id, severity: incident.severity },
        }).catch(() => {});
      }
    } catch {
      // Non-blocking secondary push
    }

    // Never silently discard failed critical/high email alerts: enqueue for retry on cron
    if (!emailRes.sent) {
      const queueId = `retry_${id}`;
      incident.alertQueueId = queueId;
      await fsSetDoc(
        env,
        `securityAlertQueue/${queueId}`,
        {
          id: queueId,
          incidentId: incident.id,
          incident,
          attempts: 1,
          lastError: emailRes.error || 'Email delivery failed',
          nextRetryAt: nowMs + 5 * 60 * 1000,
          status: 'PENDING',
          createdAt: nowMs,
        },
        false,
      ).catch(() => {});
    }
  }

  await fsSetDoc(env, `securityIncidents/${incident.id}`, { ...incident } as unknown as Record<string, unknown>, false).catch(() => {});
  return incident;
}

export async function processSecurityAlertRetryQueue(env: Env): Promise<{ retried: number; delivered: number }> {
  const queued = await fsListAllDocs<{
    id: string;
    incident: SecurityIncidentRecord;
    attempts?: number;
    nextRetryAt?: number;
    status?: string;
  }>(env, 'securityAlertQueue', 50).catch(() => []);

  const nowMs = Date.now();
  let retried = 0;
  let delivered = 0;

  for (const item of queued) {
    if (item.status === 'DELIVERED' || item.status === 'EXHAUSTED') continue;
    if (item.nextRetryAt && nowMs < item.nextRetryAt) continue;
    retried += 1;
    const attempts = Number(item.attempts || 1) + 1;
    const res = await dispatchSecurityEmail(env, item.incident);
    if (res.sent) {
      delivered += 1;
      await fsSetDoc(env, `securityIncidents/${item.incident.id}`, { alertSent: true }, true).catch(() => {});
      await fsDeleteDoc(env, `securityAlertQueue/${item.id}`).catch(() => {});
    } else if (attempts >= 5) {
      await fsSetDoc(
        env,
        `securityAlertQueue/${item.id}`,
        {
          attempts,
          status: 'EXHAUSTED',
          lastError: res.error || 'Max retries exceeded',
          updatedAt: nowMs,
        },
        true,
      ).catch(() => {});
    } else {
      await fsSetDoc(
        env,
        `securityAlertQueue/${item.id}`,
        {
          attempts,
          lastError: res.error || 'Retry failed',
          nextRetryAt: nowMs + attempts * 15 * 60 * 1000,
          updatedAt: nowMs,
        },
        true,
      ).catch(() => {});
    }
  }

  return { retried, delivered };
}
