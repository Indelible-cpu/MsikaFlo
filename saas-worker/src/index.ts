import {
  adminCreateAuthUser,
  adminDeleteAuthUser,
  adminGeneratePasswordResetLink,
  adminLookupAuthByEmail,
  adminLookupAuthByUid,
  adminSetCustomClaims,
  adminUpdateUserPasswordAndState,
  createFirebaseCustomToken,
  fsBatchDelete,
  fsBatchWrite,
  fsBatchWriteChunked,
  fsBeginTransaction,
  fsCommitTx,
  fsDeleteDoc,
  fsGetDoc,
  fsGetDocTx,
  fsListAllDocPaths,
  fsListAllDocs,
  fsListCollection,
  fsQueryEquals,
  fsRollbackTx,
  fsSetDoc,
  FsTxConflictError,
  sendFcmMessages,
  UpstreamServiceError,
  verifyFirebaseIdToken,
} from './firebaseAdmin';
import { signOfflineLease } from './lease';
import { DEFAULT_PACKAGES, getTrialEntitlements } from './packages';
import {
  buildBillingAccountsList,
  computeNewPeriodEnd,
  expectedPackageAmountMwk,
  EXTERNAL_PAYMENT_CHANNELS,
  getEffectivePackagePrices,
  isLifetimeTenant,
  normalizeLifetimeLicenceConfig,
  resolvePaymentPurchaseType,
  resolveTenantLicenceType,
} from './payments';
import {
  ALL_LEGAL_DOCUMENT_KEYS,
  buildLegalDocumentRecord,
  DEFAULT_LEGAL_DRAFTS,
  getAllEffectiveLegalDocuments,
  getLegalConsentWordingForScope,
  getRequiredLegalKeysForScope,
  isResendEmailConfigured,
  LEGAL_CONSENT_WORDING,
  sha256Text,
  validateLegalAcceptanceSubmission,
} from './legal';
import {
  buildApprovalNotification,
  buildPasswordResetEmailHtml,
  buildPendingVerificationNotification,
  buildRejectedPaymentNotification,
} from './notifications';
import {
  applyProportionateContainment,
  bumpStrikeCounter,
  checkActiveContainment,
  escapeHtml,
  formatMalawiTimestamp,
  getClientIp,
  processSecurityAlertRetryQueue,
  recordSecurityIncident,
  sanitizeClientError,
} from './security';
import type {
  BillingCycle,
  CustomerNotificationRecord,
  Env,
  LegalAcceptanceRecord,
  LegalAcceptanceScope,
  LegalAcceptanceSubmission,
  LegalDocumentKey,
  LegalDocumentRecord,
  LegalDocumentVersionRecord,
  LifetimeLicenceConfig,
  PackageId,
  PurchaseType,
  SecurityIncidentRecord,
  SubscriptionPackage,
  SubscriptionStatus,
  SystemNoticeAcknowledgementRecord,
  SystemUpdateNoticeRecord,
  SystemUpdateSeverity,
  SystemUpdateUsabilityMode,
  TenantRecord,
  UserRole,
  VerifiedFirebaseUser,
} from './types';

type Json = Record<string, unknown>;

const TENANT_SUBCOLLECTIONS = [
  'settings',
  'users',
  'products',
  'media',
  'sales',
  'expenses',
  'stationeryServices',
  'employees',
  'branches',
  'auditLogs',
  'passwordRequests',
  'onlineOrders',
  'storefrontAnalytics',
  'mraPayments',
  'inventoryMovements',
] as const;

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, maxRequests: number, windowSec = 60): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  const entry = rateLimitMap.get(key);
  if (!entry || nowSec >= entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: nowSec + windowSec });
    if (rateLimitMap.size > 3000) {
      for (const [k, v] of rateLimitMap.entries()) {
        if (nowSec >= v.resetAt) rateLimitMap.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

function isAllowedOrigin(origin: string | null, env: Env): boolean {
  if (!origin) return false;
  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (configured.includes(origin)) return true;
  if (origin.startsWith(`https://${env.FIREBASE_PROJECT_ID}--`) && origin.endsWith('.web.app')) return true;
  if (origin.startsWith('https://msikaflo--') && origin.endsWith('.web.app')) return true;
  return false;
}

function corsHeaders(request: Request, env: Env): Headers {
  const origin = request.headers.get('Origin');
  const h = new Headers({
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  });
  if (origin && isAllowedOrigin(origin, env)) {
    h.set('Access-Control-Allow-Origin', origin);
  }
  return h;
}

function jsonResponse(request: Request, env: Env, body: Json, status = 200): Response {
  const headers = corsHeaders(request, env);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  headers.set('referrer-policy', 'no-referrer');
  return new Response(JSON.stringify(body), { status, headers });
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody<T = Json>(request: Request, maxBytes = 256 * 1024): Promise<T> {
  const lenHeader = Number(request.headers.get('Content-Length') || 0);
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    throw new HttpError(413, `Payload exceeds maximum allowed size (${Math.round(maxBytes / 1024)} KB).`);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new HttpError(413, `Payload exceeds maximum allowed size (${Math.round(maxBytes / 1024)} KB).`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON payload.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Invalid JSON payload.');
  }
  return raw as T;
}

const COMMON_WEAK_PASSWORDS_LIST = new Set([
  '123456',
  '1234567',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password123',
  'qwerty123',
  'admin123',
  'msikaflo',
]);

function validatePasswordStrength(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (COMMON_WEAK_PASSWORDS_LIST.has(password.toLowerCase()) || /^([a-zA-Z0-9])\1+$/.test(password)) {
    return 'Password is too predictable. Please mix letters, numbers, or symbols.';
  }
  return null;
}

interface LiveSessionResult {
  caller: VerifiedFirebaseUser;
  callerUser: Record<string, any> | null;
  liveRole: UserRole;
}

async function verifyLiveRequestSession(
  request: Request,
  env: Env,
  options: {
    requireTenant?: boolean;
    allowedRoles?: UserRole[];
    roleError?: string;
    requireSuperAdmin?: boolean;
    allowMissingTenantUserDoc?: boolean;
  } = {},
): Promise<LiveSessionResult> {
  const clientIp = getClientIp(request);
  const ipBlock = await checkActiveContainment(env, clientIp);
  if (ipBlock) {
    throw new HttpError(429, 'Access temporarily restricted due to suspicious activity. Please retry later.');
  }

  let caller: VerifiedFirebaseUser;
  try {
    caller = await verifyFirebaseIdToken(request, env);
  } catch (authErr) {
    const strikes = bumpStrikeCounter(`auth_fail:${clientIp}`, 5 * 60 * 1000);
    if (strikes === 10 || strikes === 25) {
      const block = await applyProportionateContainment(env, {
        scope: 'IP',
        value: clientIp,
        reason: `Repeated failed authentication attempts (${strikes} in 5m).`,
        attackCategory: 'BRUTE_FORCE_ATTACK',
        severity: strikes >= 25 ? 'HIGH' : 'MEDIUM',
        strikeCount: strikes,
      });
      await recordSecurityIncident(env, request, {
        attemptedOperation: 'API authentication',
        attackCategory: 'BRUTE_FORCE_ATTACK',
        severity: strikes >= 25 ? 'HIGH' : 'MEDIUM',
        detectionMechanism: 'Token verification strike counter',
        securityResponse: block ? 'Temporary IP cooldown applied' : 'Rejected unauthenticated request',
        outcome: 'CONTAINED',
        details: `Detected ${strikes} failed token/auth checks from ${clientIp} within 5 minutes.`,
      });
    }
    throw authErr;
  }

  const acctBlock = await checkActiveContainment(env, clientIp, caller.uid);
  const emailBlock = acctBlock || (caller.email ? await checkActiveContainment(env, clientIp, caller.email) : null);
  if (emailBlock) {
    throw new HttpError(429, 'This account or network is temporarily restricted pending security verification.');
  }

  const authRec = await adminLookupAuthByUid(env, caller.uid).catch(() => undefined);
  if (authRec === null) {
    await recordSecurityIncident(env, request, {
      caller,
      attemptedOperation: 'Access protected endpoint with removed auth user',
      attackCategory: 'AUTH_BYPASS_ATTEMPT',
      severity: 'HIGH',
      detectionMechanism: 'Firebase Identity Toolkit live user lookup',
      securityResponse: 'Rejected request (401)',
      outcome: 'BLOCKED',
      details: `UID ${caller.uid} presented a token but no active Firebase Auth record exists.`,
    });
    throw new HttpError(401, 'Account no longer exists or session is invalid.');
  }

  if (authRec) {
    if (authRec.disabled) {
      await recordSecurityIncident(env, request, {
        caller,
        attemptedOperation: 'Disabled account API access attempt',
        attackCategory: 'AUTH_BYPASS_ATTEMPT',
        severity: 'MEDIUM',
        detectionMechanism: 'Live Firebase Auth disabled check',
        securityResponse: 'Rejected request (403)',
        outcome: 'BLOCKED',
        details: `Disabled account ${caller.email || caller.uid} attempted to access ${new URL(request.url).pathname}.`,
      });
      throw new HttpError(403, 'This account has been disabled by an administrator.');
    }

    const validSinceSec = authRec.validSince ? Number(authRec.validSince) : 0;
    if (validSinceSec > 0 && caller.authTime && caller.authTime < validSinceSec) {
      await recordSecurityIncident(env, request, {
        caller,
        attemptedOperation: 'Use revoked authentication token',
        attackCategory: 'SESSION_HIJACKING',
        severity: 'HIGH',
        detectionMechanism: 'Live tokensValidAfterTime vs auth_time verification',
        securityResponse: 'Rejected revoked session (401)',
        outcome: 'BLOCKED',
        details: `Token auth_time (${caller.authTime}) predates validSince (${validSinceSec}) for ${caller.email || caller.uid}.`,
      });
      throw new HttpError(401, 'Session has been revoked. Please sign in again.');
    }

    if (authRec.customAttributes) {
      try {
        const liveClaims = JSON.parse(authRec.customAttributes) as Record<string, unknown>;
        if (typeof liveClaims.tenantId === 'string') {
          caller.tenantId = liveClaims.tenantId;
        } else if ('tenantId' in liveClaims && liveClaims.tenantId == null) {
          caller.tenantId = undefined;
        }
        if (typeof liveClaims.role === 'string' && ['ADMIN', 'MANAGER', 'CASHIER'].includes(liveClaims.role)) {
          caller.role = liveClaims.role as UserRole;
        }
        if ('isSuperAdmin' in liveClaims) {
          const superEmails = new Set(
            (env.SUPER_ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
          );
          caller.isSuperAdmin = liveClaims.isSuperAdmin === true || superEmails.has(caller.email);
        }
      } catch {
        // Ignore malformed customAttributes JSON
      }
    }
  }

  if (options.requireSuperAdmin) {
    if (!caller.isSuperAdmin) {
      const strikes = bumpStrikeCounter(`super_probe:${caller.uid || clientIp}`, 15 * 60 * 1000);
      if (strikes >= 3) {
        await applyProportionateContainment(env, {
          scope: caller.uid ? 'ACCOUNT' : 'IP',
          value: caller.uid || clientIp,
          reason: 'Repeated unauthorized attempts to access Super Admin endpoints.',
          attackCategory: 'PRIVILEGE_ESCALATION',
          severity: 'CRITICAL',
          strikeCount: strikes,
          revokeUid: caller.uid || undefined,
        });
      }
      await recordSecurityIncident(env, request, {
        caller,
        attemptedOperation: 'Unauthorized Super Admin console access',
        attackCategory: 'PRIVILEGE_ESCALATION',
        severity: 'CRITICAL',
        detectionMechanism: 'Server-side Super Admin authorization gate',
        securityResponse: strikes >= 3 ? 'Blocked + temporary containment & token revocation' : 'Blocked (403)',
        outcome: strikes >= 3 ? 'CONTAINED' : 'BLOCKED',
        notifyImmediately: true,
        details: `Non-SuperAdmin account (${caller.email || caller.uid}) attempted ${request.method} ${new URL(request.url).pathname}.`,
      });
      throw new HttpError(403, 'Forbidden: Indelible Technologies Super Admin access required.');
    }

    return {
      caller,
      callerUser: null,
      liveRole: (caller.role || 'ADMIN') as UserRole,
    };
  }

  if (options.requireTenant && !caller.tenantId) {
    throw new HttpError(403, 'Tenant authentication required.');
  }

  let callerUser: Record<string, any> | null = null;
  let liveRole: UserRole = (caller.role || 'CASHIER') as UserRole;
  if (caller.tenantId) {
    try {
      callerUser = await fsGetDoc<Record<string, any>>(env, `tenants/${caller.tenantId}/users/${caller.uid}`);
    } catch (err) {
      if (options.allowMissingTenantUserDoc) {
        callerUser = null;
      } else {
        throw err;
      }
    }
    if (!options.allowMissingTenantUserDoc) {
      if (!callerUser || callerUser.isSuspended === true || callerUser.isActive === false) {
        throw new HttpError(403, 'Your staff account is inactive or suspended.');
      }
    }
    if (callerUser?.role && ['ADMIN', 'MANAGER', 'CASHIER'].includes(String(callerUser.role))) {
      liveRole = String(callerUser.role) as UserRole;
    }
  }

  if (options.allowedRoles && !options.allowedRoles.includes(liveRole)) {
    const strikes = bumpStrikeCounter(`role_probe:${caller.uid || clientIp}`, 10 * 60 * 1000);
    await recordSecurityIncident(env, request, {
      caller,
      targetTenantId: caller.tenantId,
      attemptedOperation: `Privileged action attempted by ${liveRole}`,
      attackCategory: 'PRIVILEGE_ESCALATION',
      severity: strikes >= 5 ? 'HIGH' : 'MEDIUM',
      detectionMechanism: 'Live Firestore RBAC enforcement',
      securityResponse: 'Rejected insufficient role (403)',
      outcome: 'BLOCKED',
      details: `User ${caller.email} (live role ${liveRole}) attempted ${request.method} ${new URL(request.url).pathname}.`,
    });
    throw new HttpError(403, options.roleError || 'Insufficient permissions for this action.');
  }

  return { caller, callerUser, liveRole };
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'shop';
}

function normalizeMalawiPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.startsWith('265')) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `265${digits.slice(1)}`;
  return digits;
}

function computePhysicalDemand(saleData: Record<string, any>): Map<string, number> {
  const demand = new Map<string, number>();
  const addDemand = (productId: string, qty: number) => {
    const cleanId = String(productId || '').trim();
    if (!cleanId || cleanId.startsWith('other_') || cleanId.startsWith('stationery_')) return;
    if (!Number.isFinite(qty) || qty <= 0) return;
    demand.set(cleanId, (demand.get(cleanId) || 0) + qty);
  };

  const items = Array.isArray(saleData.items) ? saleData.items : [];
  for (const item of items) {
    const itemQty = Number(item?.quantity) || 0;
    if (itemQty <= 0) continue;
    const isMaterialService = Array.isArray(item?.materialsConsumed) && item.materialsConsumed.length > 0;
    if (!item?.isService && !item?.isOther && !item?.isStationeryService && !isMaterialService) {
      const pid = String(item?.productId || item?.id || '').trim();
      addDemand(pid, itemQty);
    } else if (isMaterialService) {
      for (const mat of item.materialsConsumed) {
        const matId = String(mat?.inventoryItemId || mat?.productId || '').trim();
        const perUnit = Number(mat?.quantityPerUnit ?? mat?.quantityUsed ?? 1) || 1;
        addDemand(matId, perUnit * itemQty);
      }
    }
  }

  if (saleData.isStationeryService && Array.isArray(saleData.materialsConsumed)) {
    for (const mat of saleData.materialsConsumed) {
      const matId = String(mat?.productId || mat?.inventoryItemId || '').trim();
      const qtyUsed = Number(mat?.quantityUsed || 0);
      addDemand(matId, qtyUsed);
    }
  }

  return demand;
}

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildTenantBackupSnapshot(
  env: Env,
  tenant: TenantRecord,
  exportedBy: string,
  includeInternalCollections = true,
) {
  const tenantId = tenant.id;
  const storeSlug = tenant.slug
    ? await fsGetDoc<Record<string, unknown>>(env, `storeSlugs/${tenant.slug}`).catch(() => null)
    : null;

  const targetCollections = includeInternalCollections
    ? [...TENANT_SUBCOLLECTIONS]
    : TENANT_SUBCOLLECTIONS.filter((c) => c !== 'passwordRequests');

  const collections: Record<string, Array<Record<string, any>>> = {};
  await Promise.all(
    targetCollections.map(async (col) => {
      collections[col] = await fsListAllDocs(env, `tenants/${tenantId}/${col}`, 5000);
    }),
  );

  const subcollections: {
    heldCarts: Record<string, Array<Record<string, any>>>;
    advanceHistory: Record<string, Array<Record<string, any>>>;
    salaryHistory: Record<string, Array<Record<string, any>>>;
  } = {
    heldCarts: {},
    advanceHistory: {},
    salaryHistory: {},
  };

  for (const u of collections.users || []) {
    const held = await fsListAllDocs(env, `tenants/${tenantId}/users/${u.id}/heldCarts`, 500);
    if (held.length > 0) subcollections.heldCarts[u.id] = held;
  }
  for (const emp of collections.employees || []) {
    const [adv, sal] = await Promise.all([
      fsListAllDocs(env, `tenants/${tenantId}/employees/${emp.id}/advanceHistory`, 1000),
      fsListAllDocs(env, `tenants/${tenantId}/employees/${emp.id}/salaryHistory`, 1000),
    ]);
    if (adv.length > 0) subcollections.advanceHistory[emp.id] = adv;
    if (sal.length > 0) subcollections.salaryHistory[emp.id] = sal;
  }

  const exportedAt = Date.now();
  return {
    version: 1,
    exportedAt,
    exportedBy,
    projectId: env.FIREBASE_PROJECT_ID,
    tenantId,
    tenant,
    storeSlug,
    collections,
    subcollections,
  };
}

function normalizeBackupCollections(rawBackup: Record<string, any>): {
  backupTenantId: string;
  collections: Record<string, Array<Record<string, any>>>;
  subcollections: {
    heldCarts: Record<string, Array<Record<string, any>>>;
    advanceHistory: Record<string, Array<Record<string, any>>>;
    salaryHistory: Record<string, Array<Record<string, any>>>;
  };
} {
  const backupTenantId = String(rawBackup.tenantId || rawBackup.tenant?.id || '').trim();
  if (rawBackup.collections && typeof rawBackup.collections === 'object' && !Array.isArray(rawBackup.collections)) {
    return {
      backupTenantId,
      collections: rawBackup.collections as Record<string, Array<Record<string, any>>>,
      subcollections: {
        heldCarts: (rawBackup.subcollections?.heldCarts || {}) as Record<string, Array<Record<string, any>>>,
        advanceHistory: (rawBackup.subcollections?.advanceHistory || {}) as Record<string, Array<Record<string, any>>>,
        salaryHistory: (rawBackup.subcollections?.salaryHistory || {}) as Record<string, Array<Record<string, any>>>,
      },
    };
  }

  if (rawBackup.records && typeof rawBackup.records === 'object') {
    const rec = rawBackup.records as Record<string, any>;
    const collections: Record<string, Array<Record<string, any>>> = {};
    if (rec.settings && typeof rec.settings === 'object') {
      const cleanSettings: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rec.settings)) {
        if (typeof v !== 'function' && v !== undefined) cleanSettings[k] = v;
      }
      collections.settings = [{ id: 'global', ...cleanSettings }];
    }
    for (const col of ['branches', 'products', 'sales', 'expenses', 'employees'] as const) {
      if (Array.isArray(rec[col])) {
        collections[col] = rec[col].filter((d: any) => d && typeof d === 'object' && d.id);
      }
    }
    return {
      backupTenantId,
      collections,
      subcollections: { heldCarts: {}, advanceHistory: {}, salaryHistory: {} },
    };
  }

  throw new Error('Unrecognized backup JSON format. Export a backup from MsikaFlo first.');
}

function mergePackageWithDefault(packageId: PackageId, doc?: Partial<SubscriptionPackage> | null): SubscriptionPackage {
  const base = DEFAULT_PACKAGES[packageId];
  const mergedEntitlements = {
    ...base.entitlements,
    ...(doc?.entitlements || {}),
  };
  const promo = doc?.promotion
    ? {
        enabled: Boolean(doc.promotion.enabled),
        label: String(doc.promotion.label || '').trim(),
        discountPercent: Number(doc.promotion.discountPercent || 0) || 0,
        promoMonthlyPriceMwk: Number(doc.promotion.promoMonthlyPriceMwk || 0) || 0,
        promoAnnualPriceMwk: Number(doc.promotion.promoAnnualPriceMwk || 0) || 0,
        endsAt: typeof doc.promotion.endsAt === 'number' && doc.promotion.endsAt > 0 ? doc.promotion.endsAt : null,
      }
    : undefined;
  return {
    ...base,
    ...(doc || {}),
    id: packageId,
    name: String(doc?.name || base.name).trim() || base.name,
    tagline: String(doc?.tagline ?? base.tagline).trim(),
    monthlyPriceMwk: Number(doc?.monthlyPriceMwk) > 0 ? Number(doc?.monthlyPriceMwk) : base.monthlyPriceMwk,
    annualPriceMwk: Number(doc?.annualPriceMwk) > 0 ? Number(doc?.annualPriceMwk) : base.annualPriceMwk,
    trialDays: Number(doc?.trialDays) > 0 ? Number(doc?.trialDays) : base.trialDays,
    isActive: doc?.isActive !== undefined ? Boolean(doc.isActive) : base.isActive,
    entitlements: mergedEntitlements,
    ...(promo ? { promotion: promo } : {}),
  };
}

async function getPackageConfig(env: Env, packageId: PackageId): Promise<SubscriptionPackage> {
  const doc = await fsGetDoc<SubscriptionPackage>(env, `packages/${packageId}`).catch(() => null);
  return mergePackageWithDefault(packageId, doc);
}

async function getAllPackages(env: Env): Promise<SubscriptionPackage[]> {
  const stored = await fsListCollection<SubscriptionPackage>(env, 'packages').catch(() => []);
  const storedMap = new Map<string, SubscriptionPackage>();
  for (const pkg of stored) storedMap.set(pkg.id, pkg);
  return (['basic', 'professional', 'enterprise'] as PackageId[]).map((id) =>
    mergePackageWithDefault(id, storedMap.get(id) || null),
  );
}

async function getLifetimeLicenceConfig(env: Env): Promise<LifetimeLicenceConfig> {
  const doc = await fsGetDoc<Partial<LifetimeLicenceConfig>>(env, 'platformConfig/lifetimeLicence').catch(() => null);
  return normalizeLifetimeLicenceConfig(doc);
}

async function sendEmailIfConfigured(env: Env, to: string, subject: string, html: string): Promise<boolean> {
  if (!isResendEmailConfigured(env) || !to) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM || 'MsikaFlo <noreply@msikaflo.web.app>',
        to: [to],
        subject,
        html,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function writeTenantNotification(
  env: Env,
  notif: CustomerNotificationRecord,
  createOnly = true,
): Promise<void> {
  await fsSetDoc(
    env,
    `tenants/${notif.tenantId}/notifications/${notif.id}`,
    { ...notif } as unknown as Record<string, unknown>,
    !createOnly,
  ).catch(() => {});
}

async function notifyTenantAdmins(
  env: Env,
  tenant: TenantRecord,
  title: string,
  bodyText: string,
  url: string,
  emailSubject: string,
  emailHtml: string,
): Promise<void> {
  try {
    const users = await fsListCollection<any>(env, `tenants/${tenant.id}/users`, 100).catch(() => []);
    const tokens: string[] = [];
    for (const u of users) {
      if (u.isSuspended === true || u.isActive === false) continue;
      if (u.role !== 'ADMIN' && u.role !== 'MANAGER') continue;
      if (Array.isArray(u.fcmTokens)) tokens.push(...u.fcmTokens);
    }
    if (tokens.length > 0) {
      await sendFcmMessages(env, tokens, {
        title,
        body: bodyText,
        url,
        data: { type: 'SUBSCRIPTION_ALERT', tenantId: tenant.id },
      }).catch(() => {});
    }
  } catch {
    // Non-blocking push alert
  }
  await sendEmailIfConfigured(env, tenant.ownerEmail, emailSubject, emailHtml);
}

async function notifySuperAdminsOfSuspension(
  env: Env,
  tenant: TenantRecord,
  reason: string,
  triggerSource: 'TRIAL_EXPIRED' | 'GRACE_EXPIRED' | 'MANUAL_ADMIN',
): Promise<void> {
  const nowMs = Date.now();
  const notifId = crypto.randomUUID();
  const title = `Workspace Locked: ${tenant.businessName}`;
  const bodyText = `${tenant.businessName} (${tenant.ownerEmail}) was locked (${triggerSource.replace('_', ' ')}): ${reason}`;

  await fsSetDoc(
    env,
    `platformNotifications/${notifId}`,
    {
      id: notifId,
      type: 'TENANT_SUSPENDED',
      tenantId: tenant.id,
      businessName: tenant.businessName,
      ownerEmail: tenant.ownerEmail,
      phone: tenant.phone || '',
      triggerSource,
      reason,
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
        title,
        body: bodyText,
        url: '/admin?tab=tenants',
        data: { type: 'TENANT_SUSPENDED', tenantId: tenant.id, notifId },
      }).catch(() => {});
    }
  } catch {
    // Non-blocking
  }

  const adminEmails = String(env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  for (const adminEmail of adminEmails) {
    await sendEmailIfConfigured(
      env,
      adminEmail,
      `[MsikaFlo Alert] ${tenant.businessName} Workspace Locked`,
      `<p>Hello Super Admin,</p><p><strong>${tenant.businessName}</strong> (${tenant.ownerEmail}) has been <strong>locked</strong> (${triggerSource}).</p><p><strong>Reason:</strong> ${reason}</p>`,
    );
  }
}

async function autoSuspendExpiredTenant(
  env: Env,
  tenant: TenantRecord,
  nowMs: number,
  reason: string,
  triggerSource: 'TRIAL_EXPIRED' | 'GRACE_EXPIRED',
): Promise<TenantRecord> {
  await fsSetDoc(env, `tenants/${tenant.id}`, {
    subscriptionStatus: 'suspended',
    suspensionReason: reason,
    suspendedAt: nowMs,
    updatedAt: nowMs,
  });

  await writeTenantNotification(env, {
    id: `sub_exp_${tenant.id}_${triggerSource.toLowerCase()}_${Math.floor(nowMs / (24 * 60 * 60 * 1000))}`,
    tenantId: tenant.id,
    type: 'SUBSCRIPTION_EXPIRED',
    category: 'SUBSCRIPTION',
    title: 'Workspace Temporarily Locked — Renewal Needed',
    headline: 'Subscription Expired',
    message: reason,
    actionUrl: '/billing',
    actionLabel: 'Renew Plan',
    read: false,
    readAt: null,
    createdAt: nowMs,
  });

  await notifyTenantAdmins(
    env,
    tenant,
    'Workspace Temporarily Locked — Renewal Needed',
    reason,
    '/billing',
    `MsikaFlo Workspace Locked — ${tenant.businessName}`,
    `<p>Hello ${tenant.ownerName},</p><p>Your workspace for <strong>${tenant.businessName}</strong> is temporarily locked.</p><p><strong>Reason:</strong> ${reason}</p><p>Please complete payment and upload your proof of payment under Plan &amp; Billing to restore full access.</p>`,
  );

  await notifySuperAdminsOfSuspension(env, tenant, reason, triggerSource);

  return {
    ...tenant,
    subscriptionStatus: 'suspended',
    suspensionReason: reason,
    suspendedAt: nowMs,
    updatedAt: nowMs,
  };
}

async function applyVerifiedPayment(
  env: Env,
  txRef: string,
  verifyResult: {
    verified: boolean;
    provider: string;
    status: string;
    amount: number;
    currency: string;
    channel?: string;
    gatewayReference?: string;
    verifiedBy?: string;
  },
): Promise<{ activated: boolean; alreadyProcessed?: boolean; reason?: string; purchaseType?: PurchaseType }> {
  const prePaymentDoc = await fsGetDoc<any>(env, `payments/${txRef}`);
  if (!prePaymentDoc) return { activated: false, reason: 'Payment reference not found.' };

  if (prePaymentDoc.status === 'VERIFIED') {
    return {
      activated: true,
      alreadyProcessed: true,
      purchaseType: resolvePaymentPurchaseType(prePaymentDoc),
    };
  }

  if (!verifyResult.verified) {
    await fsSetDoc(env, `payments/${txRef}`, {
      status: 'FAILED',
      gatewayStatus: verifyResult.status,
      updatedAt: Date.now(),
    });
    return { activated: false, reason: `Gateway status: ${verifyResult.status}` };
  }

  const verifiedBy = String(verifyResult.verifiedBy || 'Super Admin').trim() || 'Super Admin';
  const rawGatewayRef = String(verifyResult.gatewayReference || prePaymentDoc.gatewayReference || txRef).trim();
  const refUpper = rawGatewayRef.toUpperCase();
  const refLockId = `ref_${await sha256Hex(refUpper)}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    const tx = await fsBeginTransaction(env);
    try {
      const [paymentDoc, tenant, existingRefLock, lifetimeConfigDoc] = await Promise.all([
        fsGetDocTx<any>(env, `payments/${txRef}`, tx),
        fsGetDocTx<TenantRecord>(env, `tenants/${prePaymentDoc.tenantId}`, tx),
        fsGetDocTx<any>(env, `paymentReferences/${refLockId}`, tx),
        fsGetDocTx<Partial<LifetimeLicenceConfig>>(env, 'platformConfig/lifetimeLicence', tx),
      ]);

      if (!paymentDoc) {
        await fsRollbackTx(env, tx);
        return { activated: false, reason: 'Payment reference not found.' };
      }

      const purchaseType = resolvePaymentPurchaseType(paymentDoc);

      if (paymentDoc.status === 'VERIFIED') {
        await fsRollbackTx(env, tx);
        return { activated: true, alreadyProcessed: true, purchaseType };
      }
      if (paymentDoc.status === 'REJECTED' || paymentDoc.status === 'FAILED') {
        await fsRollbackTx(env, tx);
        return { activated: false, reason: `Cannot approve payment with status ${paymentDoc.status}.` };
      }

      if (!tenant || tenant.deletedAt) {
        await fsRollbackTx(env, tx);
        return { activated: false, reason: 'Associated tenant record not found or deleted.' };
      }
      if (paymentDoc.tenantId !== tenant.id) {
        await fsRollbackTx(env, tx);
        return { activated: false, reason: 'Payment tenant mismatch.' };
      }

      if (existingRefLock) {
        await fsRollbackTx(env, tx);
        return {
          activated: false,
          reason: `Transaction reference "${rawGatewayRef}" has already been used to verify payment ${existingRefLock.txRef || ''}.`,
        };
      }

      const nowMs = Date.now();
      const lifetimeConfig = normalizeLifetimeLicenceConfig(lifetimeConfigDoc);
      const isLifetimePurchase = purchaseType === 'LIFETIME_LICENCE' || paymentDoc.billingCycle === 'lifetime';
      if (isLifetimeTenant(tenant)) {
        await fsRollbackTx(env, tx);
        return {
          activated: false,
          reason: isLifetimePurchase
            ? 'This tenant already holds an active Lifetime Licence.'
            : 'This tenant already holds a permanent Lifetime Licence and cannot be switched to a recurring subscription without explicit revocation.',
        };
      }
      const expectedCurrency = String(
        paymentDoc.currency || (isLifetimePurchase ? lifetimeConfig.currency : 'MWK') || 'MWK',
      ).toUpperCase();
      const requiredAmount = isLifetimePurchase
        ? Math.max(Number(paymentDoc.expectedAmountMwk || 0), Number(lifetimeConfig.price || 0))
        : Number(paymentDoc.expectedAmountMwk || 0);
      const verifiedAmount = Number(verifyResult.amount || 0);
      const verifiedCurrency = String(verifyResult.currency || expectedCurrency).toUpperCase();

      if (isLifetimePurchase && Number(paymentDoc.expectedAmountMwk || 0) !== Number(lifetimeConfig.price || 0)) {
        // If configured price changed after submission, ensure paid amount satisfies current configured price
        if (verifiedAmount < Number(lifetimeConfig.price || 0)) {
          await fsRollbackTx(env, tx);
          await fsSetDoc(env, `payments/${txRef}`, {
            status: 'AMOUNT_MISMATCH',
            paidAmount: verifiedAmount,
            paidCurrency: verifiedCurrency,
            reviewNote: `Submitted amount (${verifiedCurrency} ${verifiedAmount.toLocaleString()}) is below configured Lifetime Licence price (${lifetimeConfig.currency} ${lifetimeConfig.price.toLocaleString()}).`,
            updatedAt: nowMs,
          });
          return {
            activated: false,
            reason: `Amount (${verifiedCurrency} ${verifiedAmount.toLocaleString()}) does not match configured Lifetime Licence price (${lifetimeConfig.currency} ${lifetimeConfig.price.toLocaleString()}).`,
          };
        }
      }

      if (verifiedCurrency !== expectedCurrency || !Number.isFinite(verifiedAmount) || verifiedAmount < requiredAmount) {
        await fsRollbackTx(env, tx);
        await fsSetDoc(env, `payments/${txRef}`, {
          status: 'AMOUNT_MISMATCH',
          paidAmount: verifiedAmount,
          paidCurrency: verifiedCurrency,
          updatedAt: nowMs,
        });
        return { activated: false, reason: 'Payment currency or amount mismatch.' };
      }

      const targetPackageId = (
        isLifetimePurchase
          ? (['basic', 'professional', 'enterprise'].includes(paymentDoc.packageId) ? paymentDoc.packageId : lifetimeConfig.packageId)
          : (['basic', 'professional', 'enterprise'].includes(paymentDoc.packageId) ? paymentDoc.packageId : tenant.packageId)
      ) as PackageId;
      const pkg = await getPackageConfig(env, targetPackageId);
      const finalChannel = String(verifyResult.channel || paymentDoc.channel || paymentDoc.provider || 'AIRTEL_MONEY');

      const tenantUpdates: Record<string, unknown> = isLifetimePurchase
        ? {
            packageId: pkg.id,
            billingCycle: 'lifetime',
            licenceType: 'lifetime',
            isLifetime: true,
            subscriptionStatus: 'active',
            suspensionReason: '',
            suspendedAt: null,
            currentPeriodStart: nowMs,
            currentPeriodEnd: 0,
            graceEndsAt: 0,
            entitlements: pkg.entitlements,
            lastReminderDays: null,
            lifetimeActivatedAt: nowMs,
            lifetimePaymentRef: txRef,
            lifetimeGatewayRef: rawGatewayRef,
            lifetimeAmountPaid: verifiedAmount,
            lifetimeCurrency: verifiedCurrency,
            lifetimeChannel: finalChannel,
            lifetimeVerifiedBy: verifiedBy,
            lifetimeVerifiedAt: nowMs,
            lifetimeRevokedAt: null,
            lifetimeRevokedBy: '',
            lifetimeRevokeReason: '',
            updatedAt: nowMs,
          }
        : (() => {
            const cycle: BillingCycle = paymentDoc.billingCycle === 'annual' ? 'annual' : 'monthly';
            const { startMs, endMs, graceEndsAt } = computeNewPeriodEnd(
              isLifetimeTenant(tenant) ? 0 : (tenant.currentPeriodEnd || 0),
              cycle,
              nowMs,
            );
            return {
              packageId: pkg.id,
              billingCycle: cycle,
              licenceType: cycle,
              isLifetime: false,
              subscriptionStatus: 'active',
              suspensionReason: '',
              suspendedAt: null,
              currentPeriodStart: startMs,
              currentPeriodEnd: endMs,
              graceEndsAt,
              entitlements: pkg.entitlements,
              lastReminderDays: null,
              updatedAt: nowMs,
            };
          })();

      const { notification: approvalNotif, emailSubject, emailHtml } = buildApprovalNotification({
        txRef,
        tenantId: tenant.id,
        businessName: tenant.businessName,
        planType: isLifetimePurchase ? 'LIFETIME_LICENCE' : (paymentDoc.billingCycle === 'annual' ? 'ANNUAL' : 'MONTHLY'),
        amount: verifiedAmount,
        currency: verifiedCurrency,
        paymentReference: rawGatewayRef,
        activatedAtMs: nowMs,
        nextRenewalAtMs: isLifetimePurchase ? undefined : Number(tenantUpdates.currentPeriodEnd || nowMs),
      });

      const txWrites: Array<{
        docPath: string;
        data: Record<string, unknown>;
        createOnly?: boolean;
        updateTime?: string;
        updateMaskFields?: string[];
      }> = [
        {
          docPath: `paymentReferences/${refLockId}`,
          data: {
            refLockId,
            txRef,
            tenantId: tenant.id,
            businessName: tenant.businessName,
            purchaseType,
            channel: finalChannel,
            gatewayReference: rawGatewayRef,
            gatewayReferenceUpper: refUpper,
            verifiedAmount,
            currency: verifiedCurrency,
            verifiedBy,
            verifiedAt: nowMs,
          },
          createOnly: true,
        },
        {
          docPath: `payments/${txRef}`,
          data: {
            status: 'VERIFIED',
            purchaseType,
            currency: verifiedCurrency,
            paidAmountMwk: verifiedAmount,
            channel: finalChannel,
            gatewayReference: rawGatewayRef,
            gatewayReferenceUpper: refUpper,
            reviewedBy: verifiedBy,
            verifiedBy,
            verifiedAt: nowMs,
            activationMessage: approvalNotif.message,
            updatedAt: nowMs,
          },
          updateTime: paymentDoc._updateTime,
          updateMaskFields: [
            'status',
            'purchaseType',
            'currency',
            'paidAmountMwk',
            'channel',
            'gatewayReference',
            'gatewayReferenceUpper',
            'reviewedBy',
            'verifiedBy',
            'verifiedAt',
            'activationMessage',
            'updatedAt',
          ],
        },
        {
          docPath: `tenants/${tenant.id}`,
          data: tenantUpdates,
          updateTime: tenant._updateTime,
          updateMaskFields: Object.keys(tenantUpdates),
        },
        {
          docPath: `tenants/${tenant.id}/notifications/${approvalNotif.id}`,
          data: { ...approvalNotif, emailSent: isResendEmailConfigured(env) },
          createOnly: true,
        },
        {
          docPath: `platformAuditLogs/${crypto.randomUUID()}`,
          data: {
            actor: verifiedBy,
            action: isLifetimePurchase ? 'LIFETIME_LICENCE_ACTIVATED' : 'ADMIN_PAYMENT_APPROVED',
            txRef,
            tenantId: tenant.id,
            businessName: tenant.businessName,
            purchaseType,
            amount: verifiedAmount,
            currency: verifiedCurrency,
            channel: finalChannel,
            gatewayReference: rawGatewayRef,
            timestamp: nowMs,
          },
          createOnly: true,
        },
        {
          docPath: `tenants/${tenant.id}/auditLogs/${crypto.randomUUID()}`,
          data: {
            action: isLifetimePurchase ? 'LIFETIME_LICENCE_ACTIVATED' : 'SUBSCRIPTION_ACTIVATED',
            details: isLifetimePurchase
              ? `Lifetime Licence activated via ${finalChannel} (${verifiedCurrency} ${verifiedAmount.toLocaleString()}, Ref: ${rawGatewayRef}). Approved by ${verifiedBy}.`
              : `${pkg.name} (${paymentDoc.billingCycle}) subscription activated (${verifiedCurrency} ${verifiedAmount.toLocaleString()}, Ref: ${rawGatewayRef}). Approved by ${verifiedBy}.`,
            user: verifiedBy,
            timestamp: nowMs,
          },
          createOnly: true,
        },
      ];

      await fsCommitTx(env, tx, txWrites);

      await sendEmailIfConfigured(env, tenant.ownerEmail, emailSubject, emailHtml);
      await notifyTenantAdmins(
        env,
        tenant,
        approvalNotif.title,
        approvalNotif.headline,
        '/',
        emailSubject,
        '',
      ).catch(() => {});

      return { activated: true, purchaseType };
    } catch (err) {
      await fsRollbackTx(env, tx);
      if (err instanceof FsTxConflictError && attempt < 2) {
        continue;
      }
      if (err instanceof FsTxConflictError) {
        return { activated: false, reason: 'Concurrent modification or duplicate reference conflict detected. Please retry.' };
      }
      throw err;
    }
  }

  return { activated: false, reason: 'Could not verify payment after retries.' };
}

export async function runDailySubscriptionLifecycle(env: Env): Promise<{
  checked: number;
  movedToGrace: number;
  suspended: number;
  remindersSent: number;
}> {
  const tenants = await fsListAllDocs<TenantRecord>(env, 'tenants', 50000);
  const nowMs = Date.now();
  const trialGraceDays = Number(env.TRIAL_GRACE_DAYS ?? 0);
  const paidGraceDays = Number(env.PAID_GRACE_DAYS || 5);

  let movedToGrace = 0;
  let suspended = 0;
  let remindersSent = 0;

  for (const tenant of tenants) {
    if (tenant.subscriptionStatus === 'suspended' || tenant.deletedAt) continue;
    // Lifetime licences never expire and must never be suspended or reminded by recurring billing jobs
    if (isLifetimeTenant(tenant)) continue;

    // 14-day free trial: auto-lock / auto-suspend immediately on Day 14 (nowMs >= trialEndsAt)
    if (tenant.subscriptionStatus === 'trial') {
      const trialEnd = Number(tenant.trialEndsAt || 0);
      const effectiveTrialEnd = trialEnd + Math.max(0, trialGraceDays) * 24 * 60 * 60 * 1000;
      if (effectiveTrialEnd > 0 && nowMs >= effectiveTrialEnd) {
        await autoSuspendExpiredTenant(
          env,
          tenant,
          nowMs,
          'Your 14-day free trial has ended. Please pay and upload your payment proof to continue using MsikaFlo.',
          'TRIAL_EXPIRED',
        );
        suspended += 1;
        continue;
      }

      const daysLeft = Math.max(1, Math.ceil((trialEnd - nowMs) / (24 * 60 * 60 * 1000)));
      if ([13, 10, 7, 5, 4, 3, 2, 1].includes(daysLeft) && tenant.lastReminderDays !== daysLeft) {
        await fsSetDoc(env, `tenants/${tenant.id}`, {
          lastReminderDays: daysLeft,
          updatedAt: nowMs,
        });
        remindersSent += 1;
        await notifyTenantAdmins(
          env,
          tenant,
          `Free Trial Countdown: ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Left`,
          `Your 14-day free trial for ${tenant.businessName} expires in ${daysLeft} day(s). Pay and upload proof of payment to avoid auto-lock.`,
          '/billing',
          `MsikaFlo Trial Reminder: ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Left`,
          `<p>Hello ${tenant.ownerName},</p><p>Your 14-day free trial for <strong>${tenant.businessName}</strong> expires in <strong>${daysLeft} day(s)</strong>.</p><p>Please subscribe and upload your proof of payment under Plan &amp; Billing before Day 14 to keep uninterrupted access.</p>`,
        );
      }
      continue;
    }

    const periodEnd = tenant.currentPeriodEnd;
    const graceEnd = tenant.graceEndsAt || periodEnd + paidGraceDays * 24 * 60 * 60 * 1000;

    if (nowMs >= graceEnd) {
      await autoSuspendExpiredTenant(
        env,
        tenant,
        nowMs,
        'Your subscription period has ended. Please pay and upload your payment proof to continue using MsikaFlo.',
        'GRACE_EXPIRED',
      );
      suspended += 1;
      continue;
    }

    if (nowMs >= periodEnd && tenant.subscriptionStatus !== 'grace') {
      await fsSetDoc(env, `tenants/${tenant.id}`, {
        subscriptionStatus: 'grace',
        graceEndsAt: graceEnd,
        updatedAt: nowMs,
      });
      movedToGrace += 1;
      await notifyTenantAdmins(
        env,
        tenant,
        `Subscription Expired (${paidGraceDays}-Day Grace)`,
        `Your MsikaFlo plan for ${tenant.businessName} expired. Renew within ${paidGraceDays} days before auto-suspension.`,
        '/billing',
        `Action Required: MsikaFlo Subscription Expired (${paidGraceDays}-Day Grace)`,
        `<p>Hello ${tenant.ownerName},</p><p>Your MsikaFlo plan for <strong>${tenant.businessName}</strong> has expired. You have ${paidGraceDays} days of grace before suspension.</p>`,
      );
      continue;
    }

    const daysLeft = Math.ceil((periodEnd - nowMs) / (24 * 60 * 60 * 1000));
    if ([7, 3, 1].includes(daysLeft) && tenant.lastReminderDays !== daysLeft) {
      await fsSetDoc(env, `tenants/${tenant.id}`, {
        lastReminderDays: daysLeft,
        updatedAt: nowMs,
      });
      remindersSent += 1;
      await writeTenantNotification(env, {
        id: `sub_rem_${tenant.id}_${daysLeft}d_${Math.floor(nowMs / (24 * 60 * 60 * 1000))}`,
        tenantId: tenant.id,
        type: 'SUBSCRIPTION_REMINDER',
        category: 'SUBSCRIPTION',
        title: `Renewal Reminder: ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Left`,
        headline: 'Subscription Renewal Reminder',
        message: `Your MsikaFlo subscription for ${tenant.businessName} expires in ${daysLeft} day(s). Renew anytime from Plan & Billing to avoid service interruption.`,
        actionUrl: '/billing',
        actionLabel: 'Renew Subscription',
        read: false,
        readAt: null,
        createdAt: nowMs,
      });
      await notifyTenantAdmins(
        env,
        tenant,
        `Renewal Reminder: ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Left`,
        `Your MsikaFlo subscription for ${tenant.businessName} expires in ${daysLeft} day(s).`,
        '/billing',
        `MsikaFlo Renewal Reminder: ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Left`,
        `<p>Hello ${tenant.ownerName},</p><p>Your MsikaFlo subscription for <strong>${tenant.businessName}</strong> expires in <strong>${daysLeft} day(s)</strong>. Renew anytime from Plan &amp; Billing.</p>`,
      );
    }
  }

  // Monitor nightly pre-midnight backup heartbeat (alert Super Admin if overdue > 26 hours)
  try {
    const lastBackup = await fsGetDoc<{
      lastSuccessAt?: number;
      lastMissedAlertAt?: number;
      backupDateCat?: string;
      status?: string;
    }>(env, 'platformConfig/lastDailyBackup').catch(() => null);
    const activeCount = tenants.filter((t) => !t.deletedAt).length;
    if (
      activeCount > 0 &&
      lastBackup?.lastSuccessAt &&
      nowMs - Number(lastBackup.lastSuccessAt) > 26 * 60 * 60 * 1000 &&
      (!lastBackup.lastMissedAlertAt || nowMs - Number(lastBackup.lastMissedAlertAt) > 12 * 60 * 60 * 1000)
    ) {
      const notifId = crypto.randomUUID();
      const reason = `Automatic pre-midnight backup has not completed since ${new Date(lastBackup.lastSuccessAt).toLocaleString()}.`;
      await fsSetDoc(env, `platformNotifications/${notifId}`, {
        id: notifId,
        type: 'BACKUP_MISSED',
        tenantId: 'platform',
        businessName: 'MsikaFlo Daily Backup',
        ownerEmail: 'indelibletechnologiesmw@gmail.com',
        triggerSource: 'BACKUP_HEARTBEAT_CHECK',
        reason,
        read: false,
        createdAt: nowMs,
      }, false).catch(() => {});
      await fsSetDoc(env, 'platformConfig/lastDailyBackup', { lastMissedAlertAt: nowMs }, true).catch(() => {});
      const adminEmails = String(env.SUPER_ADMIN_EMAILS || '').split(',').map((e) => e.trim()).filter(Boolean);
      for (const adminEmail of adminEmails) {
        await sendEmailIfConfigured(
          env,
          adminEmail,
          '[MsikaFlo Urgent] Nightly Pre-Midnight Backup Overdue',
          `<p>Hello Super Admin,</p><p>${escapeHtml(reason)}</p><p>Please check GitHub Actions (Daily Pre-Midnight Tenant Backup).</p>`,
        );
      }
      await recordSecurityIncident(env, null, {
        endpoint: '/cron/backup-heartbeat',
        method: 'SCHEDULED',
        attemptedOperation: 'Verify scheduled backup completion',
        attackCategory: 'BACKUP_FAILURE',
        severity: 'CRITICAL',
        detectionMechanism: 'Scheduled backup heartbeat monitor (>26h overdue)',
        securityResponse: 'Alerted Super Admins + logged CRITICAL incident',
        outcome: 'DETECTED',
        notifyImmediately: true,
        details: reason,
      }).catch(() => {});
    }
  } catch {
    // Non-blocking heartbeat monitor
  }

  // Retry any critical/high security alerts that previously failed email delivery
  await processSecurityAlertRetryQueue(env).catch(() => {});

  return { checked: tenants.length, movedToGrace, suspended, remindersSent };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    const clientIp = getClientIp(request);
    const url = new URL(request.url);

    const isMediaGet = request.method === 'GET' && (
      url.pathname.startsWith('/v1/media/') ||
      url.pathname.includes('/media/')
    );

    if (request.method === 'OPTIONS') {
      if (origin && !isAllowedOrigin(origin, env)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (!isMediaGet && origin && !isAllowedOrigin(origin, env)) {
      await recordSecurityIncident(env, request, {
        attemptedOperation: `Disallowed CORS Origin (${origin})`,
        attackCategory: 'INVALID_ORIGIN',
        severity: 'LOW',
        detectionMechanism: 'CORS strict origin allowlist',
        securityResponse: 'Blocked request (403)',
        outcome: 'BLOCKED',
        details: `Rejected cross-origin request from unapproved origin: ${origin}`,
      }).catch(() => {});
      return jsonResponse(request, env, { error: 'Origin not allowed.' }, 403);
    }

    const activeIpBlock = await checkActiveContainment(env, clientIp).catch(() => null);
    if (activeIpBlock && url.pathname !== '/health' && !isMediaGet) {
      return jsonResponse(
        request,
        env,
        { error: 'Access temporarily restricted due to repeated suspicious activity. Please retry later.' },
        429,
      );
    }

    try {
      // ── 1. Health ───────────────────────────────────────────────────────────
      if (url.pathname === '/health' && request.method === 'GET') {
        return jsonResponse(request, env, {
          ok: true,
          service: 'msikaflo-saas-api',
          projectId: env.FIREBASE_PROJECT_ID,
          sparkFreeMode: true,
        });
      }

      // ── 2. Public Packages & Platform Branding ──────────────────────────────
      if (url.pathname === '/v1/platform/branding' && request.method === 'GET') {
        const brandingDoc = await fsGetDoc<{ logoUrl?: string; updatedAt?: number }>(env, 'platformConfig/branding').catch(() => null);
        return jsonResponse(request, env, {
          logoUrl: String(brandingDoc?.logoUrl || ''),
          updatedAt: Number(brandingDoc?.updatedAt || 0),
        });
      }

      if (url.pathname === '/v1/platform/branding/logo' && request.method === 'GET') {
        const brandingDoc = await fsGetDoc<{ logoUrl?: string }>(env, 'platformConfig/branding').catch(() => null);
        const rawLogo = String(brandingDoc?.logoUrl || '').trim();
        const dataMatch = rawLogo.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (dataMatch) {
          const binStr = atob(dataMatch[2]);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
          return new Response(bytes, {
            headers: {
              'Content-Type': dataMatch[1],
              'Cache-Control': 'public, max-age=3600',
            },
          });
        }
        if (rawLogo.startsWith('https://')) {
          return Response.redirect(rawLogo, 302);
        }
        return Response.redirect('https://msikaflo.web.app/pwa-512x512.png', 302);
      }

      if (url.pathname === '/v1/auth/request-password-reset' && request.method === 'POST') {
        if (!checkRateLimit(`ip:pw_reset:${clientIp}`, 10, 300)) {
          return jsonResponse(request, env, { error: 'Too many password reset requests. Please try again later.' }, 429);
        }
        const input = await readJsonBody<{ email?: string }>(request, 16 * 1024);
        const targetEmail = String(input.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
          return jsonResponse(request, env, { error: 'Please enter a valid email address.' }, 400);
        }
        if (!checkRateLimit(`email:pw_reset:${targetEmail}`, 3, 300)) {
          return jsonResponse(request, env, { error: 'Too many reset attempts for this email. Please wait a few minutes.' }, 429);
        }

        const linkRes = await adminGeneratePasswordResetLink(env, targetEmail, undefined, false);

        if (linkRes.oobLink) {
          const logoUrl =
            url.protocol === 'https:'
              ? `${url.origin}/v1/platform/branding/logo`
              : 'https://msikaflo-saas-api.dicksonpetroj1.workers.dev/v1/platform/branding/logo';
          const emailHtml = buildPasswordResetEmailHtml({
            logoUrl,
            resetUrl: linkRes.oobLink,
          });
          const sentViaResend = await sendEmailIfConfigured(
            env,
            targetEmail,
            'Reset Your MsikaFlo Password',
            emailHtml,
          );
          if (!sentViaResend) {
            // Fallback to Firebase Auth native email if Resend sandbox domain restricts external recipient
            await adminGeneratePasswordResetLink(env, targetEmail, undefined, true);
          }
        }

        // Uniform response prevents account enumeration
        return jsonResponse(request, env, {
          ok: true,
          message: 'If an account matches that email address, a password reset email has been sent.',
        });
      }

      if (url.pathname === '/v1/packages' && request.method === 'GET') {
        const [packages, brandingDoc, lifetimeConfig, legalBundle] = await Promise.all([
          getAllPackages(env),
          fsGetDoc<{ logoUrl?: string }>(env, 'platformConfig/branding').catch(() => null),
          getLifetimeLicenceConfig(env),
          getAllEffectiveLegalDocuments(() => fsListAllDocs<LegalDocumentRecord>(env, 'legalDocuments')),
        ]);
        return jsonResponse(request, env, {
          packages: packages.filter((p) => p.isActive),
          platformLogoUrl: String(brandingDoc?.logoUrl || ''),
          lifetimeConfig,
          legalSummary: legalBundle.docs.map((d) => ({
            id: d.id,
            title: d.title,
            version: d.version,
            effectiveDate: d.effectiveDate,
            status: d.status,
            documentHash: d.documentHash,
            isProvisionalDraft: Boolean(d.isProvisionalDraft),
          })),
          emailConfigured: isResendEmailConfigured(env),
        });
      }

      if (url.pathname === '/v1/legal/documents' && request.method === 'GET') {
        const scopeRaw = String(url.searchParams.get('scope') || 'all').trim().toLowerCase();
        const { docs } = await getAllEffectiveLegalDocuments(() =>
          fsListAllDocs<LegalDocumentRecord>(env, 'legalDocuments'),
        );
        const isValidScope = (['signup', 'monthly', 'annual', 'lifetime', 'reacceptance'] as const).includes(scopeRaw as any);
        const scopedKeys = isValidScope
          ? getRequiredLegalKeysForScope(scopeRaw as LegalAcceptanceScope)
          : ALL_LEGAL_DOCUMENT_KEYS;
        const requiredDocs = docs.filter((d) => scopedKeys.includes(d.id));
        const privacyPolicy = docs.find((d) => d.id === 'privacy_policy') || null;
        return jsonResponse(request, env, {
          documents: requiredDocs,
          allDocuments: docs,
          privacyPolicy,
          requiredKeys: scopedKeys,
          consentWording: isValidScope
            ? getLegalConsentWordingForScope(scopeRaw as LegalAcceptanceScope)
            : LEGAL_CONSENT_WORDING,
        });
      }

      if (url.pathname === '/v1/legal/acceptances' && request.method === 'GET') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const [legalBundle, rawAcceptances] = await Promise.all([
          getAllEffectiveLegalDocuments(() => fsListAllDocs<LegalDocumentRecord>(env, 'legalDocuments')),
          fsListAllDocs<LegalAcceptanceRecord>(env, `tenants/${caller.tenantId}/legalAcceptances`, 500).catch(() => []),
        ]);
        const latestByDoc = new Map<string, LegalAcceptanceRecord>();
        for (const rec of rawAcceptances) {
          const prev = latestByDoc.get(rec.documentId);
          if (!prev || Number(rec.acceptedAt || 0) > Number(prev.acceptedAt || 0)) {
            latestByDoc.set(rec.documentId, rec);
          }
        }
        const pendingReacceptance = legalBundle.docs.filter((doc) => {
          if (doc.status !== 'PUBLISHED' || !doc.requiresReacceptance) return false;
          const acc = latestByDoc.get(doc.id);
          return !acc || acc.documentVersion !== doc.version || acc.documentHash !== doc.documentHash;
        });
        return jsonResponse(request, env, {
          acceptances: rawAcceptances.sort((a, b) => Number(b.acceptedAt || 0) - Number(a.acceptedAt || 0)),
          pendingReacceptance,
          consentWording: LEGAL_CONSENT_WORDING,
        });
      }

      if (url.pathname === '/v1/legal/accept' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only business administrators can record legal acceptance.',
        });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt) {
          return jsonResponse(request, env, { error: 'Workspace not found.' }, 404);
        }
        const input = await readJsonBody<{
          legalAcceptance?: LegalAcceptanceSubmission;
          scope?: LegalAcceptanceScope;
          selectedPlan?: string;
        }>(request);
        const legalBundle = await getAllEffectiveLegalDocuments(() =>
          fsListAllDocs<LegalDocumentRecord>(env, 'legalDocuments'),
        );
        const sub = input.legalAcceptance;
        const acceptedWording = String(sub?.consentWording || '').trim();
        const reqScope = input.scope || 'reacceptance';
        if (
          !sub ||
          sub.accepted !== true ||
          (acceptedWording !== getLegalConsentWordingForScope(reqScope) && acceptedWording !== LEGAL_CONSENT_WORDING)
        ) {
          return jsonResponse(request, env, { error: 'Explicit legal acceptance confirmation is required.' }, 400);
        }
        const nowMs = Date.now();
        const writes: Array<{ docPath: string; data: Record<string, unknown>; createOnly?: boolean }> = [];
        const recordedIds: string[] = [];

        for (const item of sub.acceptedDocuments || []) {
          const doc = legalBundle.map.get(item.documentId);
          if (!doc) {
            return jsonResponse(request, env, { error: `Unknown legal document: ${item.documentId}` }, 400);
          }
          if (item.scrolledToEnd !== true) {
            return jsonResponse(request, env, { error: `Please read "${doc.title}" completely before accepting.` }, 400);
          }
          if (item.version !== doc.version || item.documentHash !== doc.documentHash) {
            return jsonResponse(request, env, {
              error: `Document version mismatch for "${doc.title}". Please reload and review the latest version.`,
            }, 409);
          }
          const acceptanceId = `acc_${caller.tenantId}_${doc.id}_${nowMs}_${crypto.randomUUID().slice(0, 6)}`;
          recordedIds.push(acceptanceId);
          const rec: LegalAcceptanceRecord = {
            acceptanceId,
            tenantId: String(caller.tenantId),
            businessName: tenant.businessName,
            userId: caller.uid,
            userEmail: caller.email,
            userRole: 'ADMIN',
            documentId: doc.id,
            documentTitle: doc.title,
            documentVersion: doc.version,
            documentHash: doc.documentHash,
            documentStatus: doc.status,
            acceptedAt: nowMs,
            status: 'ACCEPTED',
            selectedPlan: String(input.selectedPlan || tenant.licenceType || tenant.packageId),
            consentWording: acceptedWording || getLegalConsentWordingForScope(reqScope),
            scope: reqScope,
          };
          writes.push({
            docPath: `tenants/${caller.tenantId}/legalAcceptances/${acceptanceId}`,
            data: { ...rec },
            createOnly: true,
          });
          writes.push({
            docPath: `legalAcceptances/${acceptanceId}`,
            data: { ...rec },
            createOnly: true,
          });
        }

        if (writes.length === 0) {
          return jsonResponse(request, env, { error: 'No legal documents were accepted.' }, 400);
        }
        writes.push({
          docPath: `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`,
          data: {
            action: 'LEGAL_TERMS_ACCEPTED',
            details: `Accepted ${recordedIds.length} legal document(s) (${(sub.acceptedDocuments || []).map((d) => `${d.documentId}@${d.version}`).join(', ')}).`,
            user: caller.email,
            userId: caller.uid,
            timestamp: nowMs,
          },
          createOnly: true,
        });
        await fsBatchWriteChunked(env, writes);

        // Remove only legal notifications whose exact document/version was accepted.
        // Any notification for a still-pending or newer version remains visible.
        const acceptedVersions = new Set(
          (sub.acceptedDocuments || []).map((item) => `${item.documentId}::${item.version}`),
        );
        const existingNotifs = await fsListAllDocs<CustomerNotificationRecord>(
          env,
          `tenants/${caller.tenantId}/notifications`,
          200,
        ).catch(() => []);
        const acknowledgedLegalNotifs = existingNotifs.filter(
          (n) =>
            (n.type === 'LEGAL_REACCEPTANCE_REQUIRED' || n.type === 'LEGAL_DOCUMENT_PUBLISHED') &&
            n.documentId &&
            n.documentVersion &&
            acceptedVersions.has(`${n.documentId}::${n.documentVersion}`),
        );
        await Promise.all(
          acknowledgedLegalNotifs.map((n) =>
            fsDeleteDoc(env, `tenants/${caller.tenantId}/notifications/${n.id}`).catch(() => {}),
          ),
        );
        return jsonResponse(request, env, { ok: true, acceptanceIds: recordedIds });
      }

      if (url.pathname === '/v1/tenant/notifications' && request.method === 'GET') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const nowMs = Date.now();
        const stored = await fsListAllDocs<CustomerNotificationRecord>(
          env,
          `tenants/${caller.tenantId}/notifications`,
          250,
        ).catch(() => []);
        // Expired scheduled system notices must not be returned to any device/session.
        const expiredSystemNotices = stored.filter(
          (n) => n.type === 'SYSTEM_UPDATE_NOTICE' && Number(n.expiresAt || 0) > 0 && Number(n.expiresAt) <= nowMs,
        );
        if (expiredSystemNotices.length > 0) {
          await Promise.all(
            expiredSystemNotices.map((n) =>
              fsDeleteDoc(env, `tenants/${caller.tenantId}/notifications/${n.id}`).catch(() => {}),
            ),
          );
        }
        const list = stored
          .filter((n) => !expiredSystemNotices.some((expired) => expired.id === n.id))
          .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        return jsonResponse(request, env, {
          notifications: list,
          unreadCount: list.filter((n) => !n.read).length,
          emailConfigured: isResendEmailConfigured(env),
        });
      }

      if (url.pathname === '/v1/tenant/notifications/read' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const input = await readJsonBody<{ id?: string; all?: boolean; dismissCelebration?: boolean }>(request).catch(() => ({} as any));
        const nowMs = Date.now();
        if (input.id) {
          const safeId = String(input.id).replace(/[^a-zA-Z0-9_-]/g, '');
          if (!safeId) return jsonResponse(request, env, { error: 'Invalid notification ID.' }, 400);
          await fsSetDoc(env, `tenants/${caller.tenantId}/notifications/${safeId}`, {
            read: true,
            readAt: nowMs,
            ...(input.dismissCelebration ? { celebrationDismissed: true } : {}),
          });
        } else {
          const allNotifs = await fsListAllDocs<CustomerNotificationRecord>(
            env,
            `tenants/${caller.tenantId}/notifications`,
            250,
          ).catch(() => []);
          const unread = allNotifs.filter((n) => !n.read);
          if (unread.length > 0) {
            await fsBatchWriteChunked(
              env,
              unread.map((n) => ({
                docPath: `tenants/${caller.tenantId}/notifications/${n.id}`,
                data: { read: true, readAt: nowMs },
              })),
            );
          }
        }
        return jsonResponse(request, env, { ok: true });
      }

      if (url.pathname === '/v1/tenant/system-notice' && request.method === 'GET') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const activeDoc = await fsGetDoc<SystemUpdateNoticeRecord & { activeNoticeId?: string | null }>(
          env,
          'platformConfig/activeSystemNotice',
        ).catch(() => null);
        if (!activeDoc || activeDoc.status !== 'ACTIVE' || !activeDoc.id) {
          return jsonResponse(request, env, { activeNotice: null, acknowledged: false });
        }
        const ack = await fsGetDoc<SystemNoticeAcknowledgementRecord>(
          env,
          `systemNotices/${activeDoc.id}/acknowledgements/${caller.uid}`,
        ).catch(() => null);
        return jsonResponse(request, env, {
          activeNotice: activeDoc,
          acknowledged: Boolean(ack),
          acknowledgedAt: ack?.acknowledgedAt || null,
        });
      }

      const tenantNoticeAckMatch = url.pathname.match(/^\/v1\/tenant\/system-notices\/([^/]+)\/acknowledge$/);
      if (tenantNoticeAckMatch && request.method === 'POST') {
        const { caller, callerUser, liveRole } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const noticeId = decodeURIComponent(tenantNoticeAckMatch[1] || '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (!noticeId) {
          return jsonResponse(request, env, { error: 'Invalid system notice ID.' }, 400);
        }
        const notice = await fsGetDoc<SystemUpdateNoticeRecord>(env, `systemNotices/${noticeId}`).catch(() => null);
        if (!notice) {
          return jsonResponse(request, env, { error: 'System notice not found.' }, 404);
        }
        const tenantId = String(caller.tenantId || '').trim();
        const tenantDoc = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`).catch(() => null);
        const nowMs = Date.now();
        const existingAck = await fsGetDoc<SystemNoticeAcknowledgementRecord>(
          env,
          `systemNotices/${noticeId}/acknowledgements/${caller.uid}`,
        ).catch(() => null);

        const ackRecord: SystemNoticeAcknowledgementRecord = {
          id: caller.uid,
          noticeId,
          tenantId,
          businessName: String(tenantDoc?.businessName || tenantId),
          userId: caller.uid,
          userName: String(callerUser?.name || caller.email.split('@')[0] || 'User'),
          userEmail: caller.email,
          userRole: liveRole,
          acknowledgedAt: existingAck?.acknowledgedAt || nowMs,
        };

        await Promise.all([
          fsSetDoc(
            env,
            `systemNotices/${noticeId}/acknowledgements/${caller.uid}`,
            ackRecord as unknown as Record<string, unknown>,
            false,
          ),
          ...(!existingAck
            ? [
                fsSetDoc(env, `systemNotices/${noticeId}`, {
                  acknowledgedCount: Number(notice.acknowledgedCount || 0) + 1,
                }).catch(() => {}),
              ]
            : []),
          fsSetDoc(env, `tenants/${caller.tenantId}/notifications/sys_upd_${noticeId}`, {
            read: true,
            readAt: nowMs,
            celebrationDismissed: true,
          }).catch(() => {}),
        ]);

        return jsonResponse(request, env, { ok: true, acknowledgement: ackRecord });
      }

      // ── 3. Public Storefront Resolution (Hides costPrice!) ──────────────────
      const publicMediaMatch = url.pathname.match(/^\/v1\/storefront\/([^/]+)\/media\/([^/]+)$/);
      if (publicMediaMatch && request.method === 'GET') {
        const slug = decodeURIComponent(publicMediaMatch[1] || '').toLowerCase();
        const assetId = decodeURIComponent(publicMediaMatch[2] || '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (!slug || !assetId) return new Response('Not found', { status: 404 });

        const slugDoc = await fsGetDoc<{ tenantId: string }>(env, `storeSlugs/${slug}`);
        if (!slugDoc?.tenantId) return new Response('Not found', { status: 404 });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${slugDoc.tenantId}`);
        if (!tenant || tenant.deletedAt || tenant.subscriptionStatus === 'suspended' || !tenant.entitlements?.storefrontEnabled) {
          return new Response('Unavailable', { status: 403 });
        }

        if (
          assetId.startsWith('emp_') ||
          assetId.startsWith('profile_') ||
          assetId.startsWith('employees_') ||
          assetId.startsWith('profiles_')
        ) {
          return new Response('Forbidden', { status: 403 });
        }

        const mediaDoc = await fsGetDoc<{ dataUrl?: string; folder?: string }>(env, `tenants/${tenant.id}/media/${assetId}`);
        if (!mediaDoc) return new Response('Not found', { status: 404 });
        if (mediaDoc.folder === 'employees' || mediaDoc.folder === 'profiles') {
          return new Response('Forbidden', { status: 403 });
        }

        const expectedRef = `media://${assetId}`;
        const [settingsDoc, rawProducts] = await Promise.all([
          fsGetDoc<Record<string, any>>(env, `tenants/${tenant.id}/settings/global`),
          fsListAllDocs<Record<string, any>>(env, `tenants/${tenant.id}/products`),
        ]);
        const isPublicAsset =
          settingsDoc?.companyLogo === expectedRef ||
          rawProducts.some(
            (p) => !p.isEquipment && Array.isArray(p.images) && p.images.includes(expectedRef),
          );
        if (!isPublicAsset) {
          return new Response('Forbidden', { status: 403 });
        }

        const match = String(mediaDoc?.dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) return new Response('Not found', { status: 404 });

        const binStr = atob(match[2]);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        return new Response(bytes, {
          headers: {
            'Content-Type': match[1],
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }

      if (url.pathname.startsWith('/v1/storefront/') && request.method === 'GET') {
        const parts = url.pathname.split('/').filter(Boolean); // ['v1','storefront',':slug']
        if (parts.length !== 3) return jsonResponse(request, env, { error: 'Not found.' }, 404);
        const slug = decodeURIComponent(parts[2] || '').toLowerCase();
        if (!slug) return jsonResponse(request, env, { error: 'Store slug required.' }, 400);

        const slugDoc = await fsGetDoc<{ tenantId: string }>(env, `storeSlugs/${slug}`);
        if (!slugDoc?.tenantId) return jsonResponse(request, env, { error: 'Storefront not found.' }, 404);

        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${slugDoc.tenantId}`);
        if (!tenant || tenant.deletedAt || tenant.subscriptionStatus === 'suspended' || !tenant.entitlements?.storefrontEnabled) {
          return jsonResponse(request, env, { error: 'This storefront is currently unavailable.' }, 403);
        }

        const [settingsDoc, rawProducts, rawServices] = await Promise.all([
          fsGetDoc<Record<string, any>>(env, `tenants/${tenant.id}/settings/global`),
          fsListCollection<Record<string, any>>(env, `tenants/${tenant.id}/products`, 500),
          fsListCollection<Record<string, any>>(env, `tenants/${tenant.id}/stationeryServices`, 200),
        ]);

        if (settingsDoc?.storefrontEnabled === false) {
          return jsonResponse(request, env, { error: 'Storefront is paused by the store owner.' }, 403);
        }

        const resolvePublicMedia = (val: unknown): string => {
          if (typeof val !== 'string') return '';
          if (val.startsWith('media://')) {
            const assetId = val.slice('media://'.length);
            return `${url.origin}/v1/storefront/${encodeURIComponent(slug)}/media/${encodeURIComponent(assetId)}`;
          }
          return val;
        };

        const servicesEnabled = settingsDoc?.servicesEnabled !== false;
        const stationeryServicesEnabled = servicesEnabled && settingsDoc?.stationeryServicesEnabled !== false;

        // Strip costPrice and internal warehouse fields before returning to public visitors
        // Public storefront is Retail-only: exclude equipment and wholesale-only products
        const publicProducts = rawProducts
          .filter((p) => !p.isEquipment && p.retailAvailable !== false && (servicesEnabled || !p.isService))
          .map((p) => ({
            id: p.id,
            name: p.name || 'Unnamed Item',
            sku: p.sku || '',
            category: p.category || 'General',
            sellingPrice: Number(p.sellingPrice) || 0,
            stock: Number(p.stock) || 0,
            isService: !!p.isService,
            unit: p.unit || 'pcs',
            aliases: Array.isArray(p.aliases) ? p.aliases : [],
            images: Array.isArray(p.images) ? p.images.map(resolvePublicMedia).filter(Boolean) : [],
          }));

        return jsonResponse(request, env, {
          tenantId: tenant.id,
          slug: tenant.slug,
          settings: {
            companyName: settingsDoc?.companyName || tenant.businessName,
            companyLogo: resolvePublicMedia(settingsDoc?.companyLogo || ''),
            address: settingsDoc?.address || tenant.city,
            phone: settingsDoc?.phone || tenant.phone,
            currency: settingsDoc?.currency || 'MWK',
            taxRate: settingsDoc?.taxRate || 0,
            taxName: settingsDoc?.taxName || 'VAT',
            workTimeStart: settingsDoc?.workTimeStart || '07:30',
            workTimeEnd: settingsDoc?.workTimeEnd || '17:30',
            storefrontEnabled: settingsDoc?.storefrontEnabled !== false,
            storefrontWhatsApp: settingsDoc?.storefrontWhatsApp || settingsDoc?.phone || tenant.phone,
            storefrontBanner: settingsDoc?.storefrontBanner || '',
            storefrontDeliveryFee: Number(settingsDoc?.storefrontDeliveryFee ?? 2500),
            storefrontMinOrder: Number(settingsDoc?.storefrontMinOrder ?? 0),
            storefrontAbout: settingsDoc?.storefrontAbout || '',
            servicesEnabled,
            stationeryServicesEnabled,
          },
          products: publicProducts,
          stationeryServices: stationeryServicesEnabled
            ? rawServices.map((s) => ({
                id: s.id,
                serviceName: s.serviceName || '',
                sellingPrice: Number(s.sellingPrice) || 0,
                unit: s.unit || 'page',
              }))
            : [],
        });
      }

      if (url.pathname.match(/^\/v1\/storefront\/[^/]+\/orders$/) && request.method === 'POST') {
        if (!checkRateLimit(`ip:store_order:${clientIp}`, 15, 60)) {
          return jsonResponse(request, env, { error: 'Too many order submissions. Please wait a minute.' }, 429);
        }
        const slug = decodeURIComponent(url.pathname.split('/')[3] || '').toLowerCase();
        const slugDoc = await fsGetDoc<{ tenantId: string }>(env, `storeSlugs/${slug}`);
        if (!slugDoc?.tenantId) return jsonResponse(request, env, { error: 'Storefront not found.' }, 404);
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${slugDoc.tenantId}`);
        if (!tenant || tenant.deletedAt || tenant.subscriptionStatus === 'suspended' || !tenant.entitlements?.storefrontEnabled) {
          return jsonResponse(request, env, { error: 'This storefront is currently unavailable.' }, 403);
        }

        const payload = await readJsonBody<any>(request);
        if (typeof payload.website === 'string' && payload.website.trim().length > 0) {
          return jsonResponse(request, env, { error: 'Automated submission rejected.' }, 400);
        }
        const customerName = String(payload.customerName || '').trim().slice(0, 120);
        const customerPhone = String(payload.customerPhone || '').trim().slice(0, 40);
        const phoneDigits = customerPhone.replace(/[^0-9]/g, '');
        const deliveryMethod = payload.deliveryMethod === 'DELIVERY' ? 'DELIVERY' : 'PICKUP';
        const deliveryAddress = deliveryMethod === 'DELIVERY'
          ? String(payload.deliveryAddress || '').trim().slice(0, 240)
          : 'Store Pickup';
        const notes = String(payload.notes || '').trim().slice(0, 500);
        const rawItems = Array.isArray(payload.items) ? payload.items : [];

        if (!customerName || phoneDigits.length < 7) {
          return jsonResponse(request, env, { error: 'Customer name and valid phone number are required.' }, 400);
        }
        if (deliveryMethod === 'DELIVERY' && !deliveryAddress) {
          return jsonResponse(request, env, { error: 'Delivery address is required for delivery orders.' }, 400);
        }
        if (rawItems.length === 0 || rawItems.length > 100) {
          return jsonResponse(request, env, { error: 'Order must contain between 1 and 100 line items.' }, 400);
        }

        const [settingsDoc, rawProducts, rawServices] = await Promise.all([
          fsGetDoc<Record<string, any>>(env, `tenants/${tenant.id}/settings/global`),
          fsListAllDocs<Record<string, any>>(env, `tenants/${tenant.id}/products`),
          fsListAllDocs<Record<string, any>>(env, `tenants/${tenant.id}/stationeryServices`),
        ]);
        if (settingsDoc?.storefrontEnabled === false) {
          return jsonResponse(request, env, { error: 'Storefront is paused by the store owner.' }, 403);
        }

        const productMap = new Map(rawProducts.map((p) => [p.id, p]));
        const serviceMap = new Map(rawServices.map((s) => [s.id, s]));

        const verifiedItems: Array<{
          id: string;
          name: string;
          category: string;
          sellingPrice: number;
          quantity: number;
          unit: string;
          lineTotal: number;
        }> = [];
        let subtotal = 0;

        for (const item of rawItems) {
          const itemId = String(item?.id || '').trim();
          const qty = Math.floor(Number(item?.quantity) || 0);
          if (!itemId || !Number.isFinite(qty) || qty < 1 || qty > 1000) {
            return jsonResponse(request, env, { error: 'Invalid item or quantity in order.' }, 400);
          }

          if (itemId.startsWith('stationery_')) {
            const svcId = itemId.slice('stationery_'.length);
            const svc = serviceMap.get(svcId);
            if (!svc) {
              return jsonResponse(request, env, { error: `Stationery service "${itemId}" is no longer available.` }, 400);
            }
            const unitPrice = Number(svc.sellingPrice) || 0;
            const lineTotal = unitPrice * qty;
            subtotal += lineTotal;
            verifiedItems.push({
              id: itemId,
              name: String(svc.serviceName || 'Stationery Service'),
              category: 'Stationery Services',
              sellingPrice: unitPrice,
              quantity: qty,
              unit: String(svc.unit || 'page'),
              lineTotal,
            });
          } else {
            const product = productMap.get(itemId);
            if (!product || product.isEquipment || product.retailAvailable === false) {
              return jsonResponse(request, env, { error: `Product "${itemId}" is unavailable for retail online ordering.` }, 400);
            }
            if (!product.isService) {
              const available = Number(product.stock) || 0;
              if (available < qty) {
                return jsonResponse(request, env, {
                  error: `Insufficient stock for "${product.name}". Available: ${available}, requested: ${qty}.`,
                }, 409);
              }
            }
            const unitPrice = Number(product.sellingPrice) || 0;
            const lineTotal = unitPrice * qty;
            subtotal += lineTotal;
            verifiedItems.push({
              id: product.id,
              name: String(product.name || 'Unnamed Item'),
              category: String(product.category || 'General'),
              sellingPrice: unitPrice,
              quantity: qty,
              unit: String(product.unit || 'pcs'),
              lineTotal,
            });
          }
        }

        const minOrder = Number(settingsDoc?.storefrontMinOrder || 0);
        if (Number.isFinite(minOrder) && minOrder > 0 && subtotal < minOrder) {
          return jsonResponse(request, env, {
            error: `Minimum order subtotal is ${String(settingsDoc?.currency || 'MWK')} ${minOrder.toLocaleString()}.`,
          }, 400);
        }
        const deliveryFee = deliveryMethod === 'DELIVERY' ? Number(settingsDoc?.storefrontDeliveryFee ?? 2500) : 0;
        const total = subtotal + deliveryFee;
        const currency = String(settingsDoc?.currency || 'MWK');
        const safeClientRef = String(payload.orderId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        const orderId = safeClientRef || `ORD-${Math.floor(100000 + Math.random() * 900000)}`;
        const docId = crypto.randomUUID();
        await fsSetDoc(env, `tenants/${tenant.id}/onlineOrders/${docId}`, {
          orderId,
          customerName,
          customerPhone,
          deliveryMethod,
          deliveryAddress,
          notes,
          items: verifiedItems,
          subtotal,
          deliveryFee,
          total,
          currency,
          branchId: 'main',
          status: 'PENDING',
          source: 'STOREFRONT_WHATSAPP',
          createdAt: Date.now(),
        }, false);

        // Notify tenant ADMIN/MANAGER users
        const users = await fsListAllDocs<any>(env, `tenants/${tenant.id}/users`);
        const tokens: string[] = [];
        for (const u of users) {
          if ((u.role === 'ADMIN' || u.role === 'MANAGER') && u.isActive !== false && u.isSuspended !== true) {
            if (Array.isArray(u.fcmTokens)) tokens.push(...u.fcmTokens);
          }
        }
        await sendFcmMessages(env, tokens, {
          title: 'New Online Order',
          body: `Order #${orderId} - ${currency} ${total.toLocaleString()}`,
          url: '/online-orders',
          data: { type: 'ONLINE_ORDER', orderNumber: orderId },
        });

        return jsonResponse(request, env, { ok: true, id: docId, orderId }, 201);
      }

      if (url.pathname.match(/^\/v1\/storefront\/[^/]+\/analytics$/) && request.method === 'POST') {
        if (!checkRateLimit(`ip:store_analytics:${clientIp}`, 60, 60)) {
          return jsonResponse(request, env, { ok: true });
        }
        const slug = decodeURIComponent(url.pathname.split('/')[3] || '').toLowerCase();
        const slugDoc = await fsGetDoc<{ tenantId: string }>(env, `storeSlugs/${slug}`);
        if (!slugDoc?.tenantId) return jsonResponse(request, env, { ok: false }, 404);
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${slugDoc.tenantId}`);
        if (!tenant || tenant.deletedAt || tenant.subscriptionStatus === 'suspended' || !tenant.entitlements?.storefrontEnabled) {
          return jsonResponse(request, env, { ok: false }, 403);
        }
        const body = await readJsonBody<any>(request);
        const utcTodayStr = new Date().toISOString().slice(0, 10);
        const rawDate = String(body.date || utcTodayStr).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
          return jsonResponse(request, env, { error: 'Invalid analytics date format.' }, 400);
        }
        const dateDiffDays = Math.abs(Date.parse(`${rawDate}T00:00:00Z`) - Date.parse(`${utcTodayStr}T00:00:00Z`)) / 86_400_000;
        if (!Number.isFinite(dateDiffDays) || dateDiffDays > 2) {
          return jsonResponse(request, env, { error: 'Analytics date outside allowed window.' }, 400);
        }
        const today = rawDate;
        const eventType = ['visit', 'cart_add', 'checkout'].includes(String(body.event || ''))
          ? String(body.event)
          : '';
        if (!eventType) {
          return jsonResponse(request, env, { error: 'Invalid analytics event.' }, 400);
        }
        const eventTotal = Number(body.total);
        const safeTotal = eventType === 'checkout' && Number.isFinite(eventTotal) && eventTotal >= 0 && eventTotal <= 1_000_000_000
          ? eventTotal
          : 0;
        const dailyRef = `tenants/${slugDoc.tenantId}/storefrontAnalytics/${today}`;
        const existing = await fsGetDoc<any>(env, dailyRef);
        await fsSetDoc(env, dailyRef, {
          date: today,
          pageViews: (existing?.pageViews || 0) + (eventType === 'visit' ? 1 : 0),
          uniqueVisitors: (existing?.uniqueVisitors || 0) + (eventType === 'visit' && body.isUniqueToday ? 1 : 0),
          cartAdds: (existing?.cartAdds || 0) + (eventType === 'cart_add' ? 1 : 0),
          purchasesInitiated: (existing?.purchasesInitiated || 0) + (eventType === 'checkout' ? 1 : 0),
          revenuePotential: (existing?.revenuePotential || 0) + safeTotal,
          updatedAt: Date.now(),
        });
        return jsonResponse(request, env, { ok: true });
      }

      if (url.pathname === '/v1/tenant/export' && request.method === 'GET') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only tenant administrators can export business backups.',
        });
        const exportBurst = !checkRateLimit(`tenant:export:${caller.tenantId}:${caller.uid}`, 5, 300);
        if (exportBurst) {
          await recordSecurityIncident(env, request, {
            caller,
            targetTenantId: caller.tenantId,
            attemptedOperation: 'Rapid repeated workspace JSON exports',
            attackCategory: 'LARGE_DATA_EXPORT',
            severity: 'HIGH',
            detectionMechanism: 'Tenant export rate limit',
            securityResponse: 'Rate-limited (429)',
            outcome: 'BLOCKED',
            details: `Admin ${caller.email} exceeded 5 exports in 5 minutes for tenant ${caller.tenantId}.`,
          });
          return jsonResponse(request, env, { error: 'Too many backup exports. Please wait a few minutes.' }, 429);
        }
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt) {
          return jsonResponse(request, env, { error: 'Business workspace not found.' }, 404);
        }

        const backupPayload = await buildTenantBackupSnapshot(env, tenant, caller.email, false);
        const nowMs = Date.now();
        await Promise.all([
          fsSetDoc(env, `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`, {
            action: 'BACKUP_EXPORTED',
            details: `Tenant backup JSON exported by ${caller.email}.`,
            user: caller.email,
            userId: caller.uid,
            timestamp: nowMs,
          }, false).catch(() => {}),
          recordSecurityIncident(env, request, {
            caller,
            targetTenantId: caller.tenantId,
            attemptedOperation: 'Full workspace JSON backup export',
            attackCategory: 'LARGE_DATA_EXPORT',
            severity: 'LOW',
            detectionMechanism: 'Tenant export audit monitor',
            securityResponse: 'Logged export event (allowed)',
            outcome: 'ALLOWED',
            details: `Authorized tenant admin ${caller.email} exported full JSON backup for ${tenant.businessName}.`,
          }),
        ]);
        const headers = corsHeaders(request, env);
        headers.set('content-type', 'application/json; charset=utf-8');
        headers.set('cache-control', 'no-store');
        const dateTag = new Date(backupPayload.exportedAt).toISOString().slice(0, 10);
        const safeSlug = slugify(tenant.slug || tenant.businessName || tenant.id);
        headers.set('content-disposition', `attachment; filename="MsikaFlo_Backup_${safeSlug}_${dateTag}.json"`);
        return new Response(JSON.stringify(backupPayload, null, 2), { status: 200, headers });
      }

      if (url.pathname === '/v1/tenant/restore-backup' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only tenant administrators can restore business backups.',
        });
        if (!checkRateLimit(`tenant:restore:${caller.tenantId}:${caller.uid}`, 3, 300)) {
          return jsonResponse(request, env, { error: 'Too many restore attempts. Please wait a few minutes.' }, 429);
        }
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt || tenant.subscriptionStatus === 'suspended') {
          return jsonResponse(request, env, { error: 'Business workspace is inactive or locked.' }, 403);
        }

        const input = await readJsonBody<{ backup?: Record<string, any> }>(request, 6 * 1024 * 1024);
        const rawBackup = (input.backup && typeof input.backup === 'object' ? input.backup : input) as Record<string, any>;
        const { backupTenantId, collections, subcollections } = normalizeBackupCollections(rawBackup);

        if (!backupTenantId || backupTenantId !== caller.tenantId) {
          const strikes = bumpStrikeCounter(`cross_tenant:${caller.uid || clientIp}`, 15 * 60 * 1000);
          if (strikes >= 2) {
            await applyProportionateContainment(env, {
              scope: 'ACCOUNT',
              value: caller.uid || caller.email || clientIp,
              reason: 'Repeated cross-tenant backup import attempts.',
              attackCategory: 'CROSS_TENANT_ACCESS',
              severity: 'CRITICAL',
              strikeCount: strikes,
              revokeUid: caller.uid,
            });
          }
          await recordSecurityIncident(env, request, {
            caller,
            targetTenantId: backupTenantId || 'unknown',
            attemptedOperation: `Cross-tenant backup restore into ${caller.tenantId}`,
            attackCategory: 'CROSS_TENANT_ACCESS',
            severity: 'CRITICAL',
            detectionMechanism: 'Tenant backup ownership check',
            securityResponse: strikes >= 2 ? 'Blocked + account contained & session revoked' : 'Rejected (403)',
            outcome: strikes >= 2 ? 'CONTAINED' : 'BLOCKED',
            notifyImmediately: true,
            details: `User ${caller.email} (tenant ${caller.tenantId}) attempted to restore backup belonging to "${backupTenantId || 'missing'}".`,
          });
          return jsonResponse(
            request,
            env,
            { error: 'This backup does not match your business workspace and cannot be imported here.' },
            403,
          );
        }

        const safeDocId = (rawId: unknown): string => {
          const clean = String(rawId || '').trim();
          return /^[a-zA-Z0-9_-]{1,128}$/.test(clean) ? clean : '';
        };

        const prodCount = Array.isArray(collections.products) ? collections.products.length : 0;
        const branchCount = Array.isArray(collections.branches) ? collections.branches.length : 0;
        const empCount = Array.isArray(collections.employees) ? collections.employees.length : 0;
        if (prodCount > (tenant.entitlements?.maxProducts || 300)) {
          return jsonResponse(request, env, {
            error: `Backup contains ${prodCount} products, exceeding your plan limit of ${tenant.entitlements?.maxProducts || 300}.`,
          }, 403);
        }
        if (branchCount > (tenant.entitlements?.maxBranches || 1)) {
          return jsonResponse(request, env, {
            error: `Backup contains ${branchCount} branches, exceeding your plan limit of ${tenant.entitlements?.maxBranches || 1}.`,
          }, 403);
        }
        if (empCount > (tenant.entitlements?.maxEmployees || 3)) {
          return jsonResponse(request, env, {
            error: `Backup contains ${empCount} employees, exceeding your plan limit of ${tenant.entitlements?.maxEmployees || 3}.`,
          }, 403);
        }

        const allowedTenantCols = new Set([
          'settings',
          'branches',
          'products',
          'media',
          'sales',
          'expenses',
          'stationeryServices',
          'employees',
          'auditLogs',
          'onlineOrders',
          'storefrontAnalytics',
          'mraPayments',
        ]);

        const writes: Array<{ docPath: string; data: Record<string, unknown> }> = [];
        const collectionCounts: Record<string, number> = {};

        for (const [col, docs] of Object.entries(collections)) {
          if (!allowedTenantCols.has(col) || !Array.isArray(docs)) continue;
          let count = 0;
          for (const item of docs) {
            if (!item || typeof item !== 'object') continue;
            const docId = safeDocId(item.id);
            if (!docId) continue;
            const { id: _ignored, ...rest } = item;
            writes.push({ docPath: `tenants/${caller.tenantId}/${col}/${docId}`, data: rest });
            count += 1;
          }
          if (count > 0) collectionCounts[col] = count;
        }

        for (const [rawEmpId, advList] of Object.entries(subcollections.advanceHistory || {})) {
          const empId = safeDocId(rawEmpId);
          if (!empId || !Array.isArray(advList)) continue;
          for (const item of advList) {
            const docId = safeDocId(item?.id);
            if (!docId) continue;
            const { id: _ignored, ...rest } = item;
            writes.push({ docPath: `tenants/${caller.tenantId}/employees/${empId}/advanceHistory/${docId}`, data: rest });
          }
        }
        for (const [rawEmpId, salList] of Object.entries(subcollections.salaryHistory || {})) {
          const empId = safeDocId(rawEmpId);
          if (!empId || !Array.isArray(salList)) continue;
          for (const item of salList) {
            const docId = safeDocId(item?.id);
            if (!docId) continue;
            const { id: _ignored, ...rest } = item;
            writes.push({ docPath: `tenants/${caller.tenantId}/employees/${empId}/salaryHistory/${docId}`, data: rest });
          }
        }

        if (writes.length === 0) {
          return jsonResponse(request, env, { error: 'Backup file contained no restorable records.' }, 400);
        }

        const restoredDocs = await fsBatchWriteChunked(env, writes);
        await fsSetDoc(env, `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`, {
          action: 'BACKUP_RESTORED',
          details: `Admin (${caller.email}) restored ${restoredDocs} record(s) from JSON backup.`,
          user: caller.email,
          userId: caller.uid,
          timestamp: Date.now(),
        }, false).catch(() => {});

        return jsonResponse(request, env, {
          ok: true,
          restoredDocs,
          collectionCounts,
        });
      }

      if (url.pathname === '/v1/tenant/sales-cleanup' && (request.method === 'GET' || request.method === 'POST')) {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only tenant administrators can clean up historical sales.',
        });
        const isDelete = request.method === 'POST';
        if (!checkRateLimit(`tenant:sales-cleanup:${caller.tenantId}:${caller.uid}`, isDelete ? 2 : 20, 300)) {
          return jsonResponse(request, env, { error: 'Too many cleanup requests. Please wait a few minutes.' }, 429);
        }
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt || tenant.subscriptionStatus === 'suspended') {
          return jsonResponse(request, env, { error: 'Business workspace is inactive or locked.' }, 403);
        }

        const input: { beforeDate?: string; confirmKeyword?: string; backupConfirmed?: boolean; expectedEligibleCount?: number } = isDelete
          ? await readJsonBody<{ beforeDate?: string; confirmKeyword?: string; backupConfirmed?: boolean; expectedEligibleCount?: number }>(request)
          : { beforeDate: url.searchParams.get('beforeDate') || '' };
        const beforeDate = String(input.beforeDate || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(beforeDate) || Number.isNaN(Date.parse(`${beforeDate}T00:00:00Z`)) || new Date(`${beforeDate}T00:00:00Z`).toISOString().slice(0, 10) !== beforeDate) {
          return jsonResponse(request, env, { error: 'Choose a valid cutoff date in YYYY-MM-DD format.' }, 400);
        }
        if (isDelete && String(input.confirmKeyword || '').trim().toUpperCase() !== 'DELETE') {
          return jsonResponse(request, env, { error: 'Type DELETE to confirm permanent sales cleanup.' }, 400);
        }
        if (isDelete && input.backupConfirmed !== true) {
          return jsonResponse(request, env, { error: 'Confirm that you have downloaded and safely stored a business backup before deleting sales.' }, 400);
        }

        const sales = await fsListAllDocs<Record<string, any>>(env, `tenants/${caller.tenantId}/sales`, 10000);
        const eligiblePaths: string[] = [];
        let protectedCreditCount = 0;
        let undatedCount = 0;
        for (const sale of sales) {
          const validCreatedAt = typeof sale.createdAt === 'number' && Number.isFinite(sale.createdAt) && sale.createdAt > 0 && sale.createdAt <= 8640000000000000;
          const saleDate = typeof sale.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sale.date)
            ? sale.date.slice(0, 10)
            : (validCreatedAt ? new Date(sale.createdAt).toISOString().slice(0, 10) : '');
          if (!saleDate) {
            undatedCount += 1;
            continue;
          }
          if (saleDate >= beforeDate) continue;

          if (sale.isCredit === true || String(sale.paymentMethod || '').toUpperCase() === 'CREDIT') {
            const total = Number(sale.total || 0);
            const initialDeposit = Number(sale.amountPaid || 0);
            const repayments = Array.isArray(sale.repayments)
              ? sale.repayments.reduce((sum: number, repayment: any) => sum + Math.max(0, Number(repayment?.amount) || 0), 0)
              : Math.max(0, Number(sale.creditPaid || 0));
            const paid = initialDeposit + repayments;
            if (!(total > 0) || paid + 0.01 < total) {
              protectedCreditCount += 1;
              continue;
            }
          }
          eligiblePaths.push(`tenants/${caller.tenantId}/sales/${sale.id}`);
        }

        if (!isDelete) {
          return jsonResponse(request, env, {
            ok: true,
            beforeDate,
            eligibleCount: eligiblePaths.length,
            protectedCreditCount,
            undatedCount,
            scanLimitReached: sales.length >= 10000,
          });
        }

        if (isDelete && Number.isInteger(input.expectedEligibleCount) && input.expectedEligibleCount !== eligiblePaths.length) {
          return jsonResponse(request, env, { error: 'Sales changed after the preview. Run Preview records again before deleting.' }, 409);
        }

        if (eligiblePaths.length === 0) {
          return jsonResponse(request, env, {
            ok: true,
            deletedCount: 0,
            protectedCreditCount,
            undatedCount,
            scanLimitReached: sales.length >= 10000,
            message: 'No eligible historical sales were found.',
          });
        }

        const deletedCount = await fsBatchDelete(env, eligiblePaths);
        const nowMs = Date.now();
        await fsSetDoc(env, `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`, {
          action: 'HISTORICAL_SALES_CLEANUP',
          details: `Admin ${caller.email} permanently deleted ${deletedCount} historical sales dated before ${beforeDate}. Outstanding credit sales were preserved. Inventory movements, products, expenses, customers, and staff were not changed.`,
          user: caller.email,
          userId: caller.uid,
          timestamp: nowMs,
          beforeDate,
          deletedCount,
          protectedCreditCount,
        }, false).catch(() => {});

        return jsonResponse(request, env, {
          ok: true,
          beforeDate,
          deletedCount,
          protectedCreditCount,
          undatedCount,
          scanLimitReached: sales.length >= 10000,
        });
      }

      if (url.pathname === '/v1/tenant/reset-data' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only tenant administrators can reset business data.',
        });
        if (!checkRateLimit(`tenant:reset:${caller.tenantId}:${caller.uid}`, 3, 300)) {
          return jsonResponse(request, env, { error: 'Too many data reset attempts. Please wait a few minutes.' }, 429);
        }
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt || tenant.subscriptionStatus === 'suspended') {
          return jsonResponse(request, env, { error: 'Business workspace is inactive or locked.' }, 403);
        }

        const input = await readJsonBody<{
          confirmKeyword?: string;
          scope?: 'range' | 'all';
          startMs?: number;
          endMs?: number;
          options?: {
            sales?: boolean;
            expenses?: boolean;
            inventory?: boolean;
            auditLogs?: boolean;
            onlineOrders?: boolean;
            employees?: boolean;
            stationeryServices?: boolean;
            mraPayments?: boolean;
            storefrontAnalytics?: boolean;
          };
        }>(request);

        if (String(input.confirmKeyword || '').trim().toUpperCase() !== 'DELETE') {
          return jsonResponse(
            request,
            env,
            { error: 'Type DELETE in confirmKeyword to authorize business data deletion.' },
            400,
          );
        }

        const scope = input.scope === 'all' ? 'all' : 'range';
        const isRange = scope === 'range';
        const startMs = Number(input.startMs || 0);
        const endMs = Number(input.endMs || Number.MAX_SAFE_INTEGER);
        if (isRange && (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs)) {
          return jsonResponse(request, env, { error: 'Invalid date range.' }, 400);
        }

        const opts = input.options || {};
        const resolveTs = (data: Record<string, any>): number => {
          if (typeof data.createdAt === 'number' && data.createdAt > 0) return data.createdAt;
          if (typeof data.timestamp === 'number' && data.timestamp > 0) return data.timestamp;
          if (typeof data.updatedAt === 'number' && data.updatedAt > 0) return data.updatedAt;
          const dateStr = typeof data.date === 'string' && data.date
            ? data.date
            : (typeof data.paymentDate === 'string' && data.paymentDate ? data.paymentDate : '');
          if (dateStr) {
            const parsed = new Date(`${dateStr}T${data.time || '12:00'}:00`).getTime();
            if (Number.isFinite(parsed)) return parsed;
          }
          return 0;
        };

        const collectPaths = async (col: string, filterByRange: boolean): Promise<string[]> => {
          const basePath = `tenants/${caller.tenantId}/${col}`;
          if (!filterByRange) {
            return await fsListAllDocPaths(env, basePath);
          }
          const docs = await fsListAllDocs<Record<string, any>>(env, basePath, 5000);
          return docs
            .filter((d) => {
              const ts = resolveTs(d);
              return ts >= startMs && ts <= endMs;
            })
            .map((d) => `${basePath}/${d.id}`);
        };

        const pathsToDelete: string[] = [];
        const purgedTargets: string[] = [];

        if (opts.sales) {
          const [salesPaths, creditPaths] = await Promise.all([
            collectPaths('sales', isRange),
            collectPaths('credits', isRange),
          ]);
          pathsToDelete.push(...salesPaths, ...creditPaths);
          purgedTargets.push(`sales (${salesPaths.length})`);
          if (creditPaths.length > 0) purgedTargets.push(`credits (${creditPaths.length})`);
          if (!isRange) {
            const tenantUsers = await fsListAllDocs<{ id: string }>(env, `tenants/${caller.tenantId}/users`, 500);
            for (const u of tenantUsers) {
              const heldPaths = await fsListAllDocPaths(env, `tenants/${caller.tenantId}/users/${u.id}/heldCarts`);
              pathsToDelete.push(...heldPaths);
            }
          }
        }

        if (opts.expenses) {
          const expPaths = await collectPaths('expenses', isRange);
          pathsToDelete.push(...expPaths);
          purgedTargets.push(`expenses (${expPaths.length})`);
        }

        if (opts.onlineOrders) {
          const orderPaths = await collectPaths('onlineOrders', isRange);
          pathsToDelete.push(...orderPaths);
          purgedTargets.push(`onlineOrders (${orderPaths.length})`);
        }

        if (opts.mraPayments) {
          const mraPaths = await collectPaths('mraPayments', isRange);
          pathsToDelete.push(...mraPaths);
          purgedTargets.push(`mraPayments (${mraPaths.length})`);
        }

        if (opts.inventory && !isRange) {
          const [prodPaths, movementPaths, mediaDocs] = await Promise.all([
            collectPaths('products', false),
            collectPaths('inventoryMovements', false),
            fsListAllDocs<{ id: string; folder?: string }>(env, `tenants/${caller.tenantId}/media`, 5000).catch(() => []),
          ]);
          const productMediaPaths = mediaDocs
            .filter((m) => m.id.startsWith('products_') || m.folder === 'products')
            .map((m) => `tenants/${caller.tenantId}/media/${m.id}`);
          pathsToDelete.push(...prodPaths, ...movementPaths, ...productMediaPaths);
          purgedTargets.push(`products (${prodPaths.length})`);
        } else if (opts.sales && isRange) {
          const movementPaths = await collectPaths('inventoryMovements', true);
          pathsToDelete.push(...movementPaths);
        }

        if (opts.stationeryServices && !isRange) {
          const statPaths = await collectPaths('stationeryServices', false);
          pathsToDelete.push(...statPaths);
          purgedTargets.push(`stationeryServices (${statPaths.length})`);
        }

        if (opts.storefrontAnalytics && !isRange) {
          const analyticsPaths = await collectPaths('storefrontAnalytics', false);
          pathsToDelete.push(...analyticsPaths);
          purgedTargets.push(`storefrontAnalytics (${analyticsPaths.length})`);
        }

        if (opts.employees && !isRange) {
          const empDocs = await fsListAllDocs<{ id: string }>(env, `tenants/${caller.tenantId}/employees`, 5000);
          for (const emp of empDocs) {
            const [advPaths, salPaths] = await Promise.all([
              fsListAllDocPaths(env, `tenants/${caller.tenantId}/employees/${emp.id}/advanceHistory`),
              fsListAllDocPaths(env, `tenants/${caller.tenantId}/employees/${emp.id}/salaryHistory`),
            ]);
            pathsToDelete.push(...advPaths, ...salPaths);
          }
          const empPaths = empDocs.map((emp) => `tenants/${caller.tenantId}/employees/${emp.id}`);
          pathsToDelete.push(...empPaths);
          purgedTargets.push(`employees (${empPaths.length})`);
        }

        if (opts.auditLogs) {
          const logPaths = await collectPaths('auditLogs', isRange);
          pathsToDelete.push(...logPaths);
          purgedTargets.push(`auditLogs (${logPaths.length})`);
        }

        const uniquePaths = Array.from(new Set(pathsToDelete));

        const deletedCount = await fsBatchDelete(env, uniquePaths);

        const nowMs = Date.now();
        if (opts.inventory && !isRange) {
          await fsSetDoc(env, `tenants/${caller.tenantId}`, {
            productCount: 0,
            updatedAt: nowMs,
          }).catch(() => {});
        }
        await fsSetDoc(env, `tenants/${caller.tenantId}/settings/global`, {
          lastDataClearDate: nowMs,
        }).catch(() => {});

        if (!opts.auditLogs) {
          await fsSetDoc(env, `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`, {
            action: 'DATA_PURGED',
            details: `Permanently deleted [${purgedTargets.join(', ')}] (${isRange ? new Date(startMs).toISOString() + ' to ' + new Date(endMs).toISOString() : 'ALL TIME'})`,
            user: caller.email,
            userId: caller.uid,
            timestamp: nowMs,
          }, false).catch(() => {});
        }

        // Always record immutable platform security incident & platform audit log (cannot be erased by opts.auditLogs)
        await Promise.all([
          fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'TENANT_DATA_RESET',
            tenantId: caller.tenantId,
            scope,
            deletedCount,
            purgedTargets,
            timestamp: nowMs,
          }, false).catch(() => {}),
          recordSecurityIncident(env, request, {
            caller,
            targetTenantId: caller.tenantId,
            attemptedOperation: `Mass data reset (${scope}): ${purgedTargets.join(', ')}`,
            attackCategory: 'MASS_DELETION',
            severity: deletedCount >= 50 || scope === 'all' ? 'CRITICAL' : 'HIGH',
            detectionMechanism: 'Mass deletion endpoint monitor',
            securityResponse: 'Executed & recorded immutable audit trail',
            outcome: 'DETECTED',
            notifyImmediately: deletedCount >= 20 || scope === 'all',
            details: `Admin ${caller.email} deleted ${deletedCount} document(s) in ${tenant.businessName} (${purgedTargets.join(', ')}).`,
          }),
        ]);

        return jsonResponse(request, env, {
          ok: true,
          deletedCount,
          purgedTargets,
        });
      }

      // ── 4. Self-Serve Tenant Registration & Provisioning ────────────────────
      if (url.pathname === '/v1/auth/register-tenant' && request.method === 'POST') {
        if (!checkRateLimit(`ip:reg_tenant:${clientIp}`, 5, 300)) {
          return jsonResponse(request, env, { error: 'Too many registration attempts. Please try again later.' }, 429);
        }
        const input = await readJsonBody<any>(request);
        if (typeof input.website === 'string' && input.website.trim().length > 0) {
          return jsonResponse(request, env, { error: 'Automated registration rejected.' }, 400);
        }
        const businessName = String(input.businessName || '').trim();
        const businessCategory = String(input.businessCategory || 'Retail & General').trim();
        const city = String(input.city || 'Blantyre').trim();
        const country = String(input.country || 'Malawi').trim();
        const phone = normalizeMalawiPhone(String(input.phone || ''));
        const ownerName = String(input.ownerName || '').trim();
        const ownerEmail = String(input.ownerEmail || '').trim().toLowerCase();
        const password = String(input.password || '');
        const packageId = (['basic', 'professional', 'enterprise'].includes(input.packageId)
          ? input.packageId
          : 'professional') as PackageId;
        const billingCycle = (input.billingCycle === 'annual' ? 'annual' : 'monthly') as BillingCycle;
        const stationeryEnabled = input.stationeryEnabled === true || businessCategory.toLowerCase().includes('stationery');

        if (businessName.length < 2) return jsonResponse(request, env, { error: 'Business name is required.' }, 400);
        if (ownerName.length < 2) return jsonResponse(request, env, { error: 'Owner full name is required.' }, 400);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) return jsonResponse(request, env, { error: 'Valid email address is required.' }, 400);
        if (phone.length < 9) return jsonResponse(request, env, { error: 'Valid phone number is required.' }, 400);
        if (password.length < 8) return jsonResponse(request, env, { error: 'Password must be at least 8 characters.' }, 400);
        const COMMON_WEAK_PASSWORDS = new Set(['12345678', '123456789', '1234567890', 'password', 'password123', 'qwerty123', 'admin123', 'msikaflo']);
        if (COMMON_WEAK_PASSWORDS.has(password.toLowerCase()) || /^([a-zA-Z0-9])\1+$/.test(password)) {
          return jsonResponse(request, env, { error: 'Password is too predictable. Please mix letters, numbers, or symbols.' }, 400);
        }

        if (env.RECAPTCHA_SECRET_KEY) {
          const captchaToken = String(input.captchaToken || '').trim();
          if (!captchaToken) {
            return jsonResponse(request, env, { error: 'Security verification is required.' }, 400);
          }
          const verifyRes = await fetch('https://www.google.com/recaptcha/api/siteverify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              secret: env.RECAPTCHA_SECRET_KEY,
              response: captchaToken,
              remoteip: clientIp,
            }),
          });
          const verifyData = (await verifyRes.json().catch(() => ({}))) as {
            success?: boolean;
            score?: number;
            action?: string;
          };
          const badAction = typeof verifyData.action === 'string' && verifyData.action !== 'register_tenant';
          if (!verifyData.success || badAction || (typeof verifyData.score === 'number' && verifyData.score < 0.5)) {
            return jsonResponse(request, env, { error: 'Bot protection verification failed. Please try again.' }, 403);
          }
        }

        // Abuse guard: 1 free trial per phone number
        const phoneHash = await sha256Hex(phone);
        const existingTrial = await fsGetDoc(env, `trialPhones/${phoneHash}`);
        if (existingTrial) {
          return jsonResponse(request, env, {
            error: 'A business trial has already been registered with this phone number. Please sign in or contact Indelible Technologies.',
          }, 409);
        }

        const pkg = await getPackageConfig(env, packageId);
        const legalBundle = await getAllEffectiveLegalDocuments(() =>
          fsListAllDocs<LegalDocumentRecord>(env, 'legalDocuments'),
        );
        const legalCheck = validateLegalAcceptanceSubmission(
          legalBundle.map,
          'signup',
          input.legalAcceptance as LegalAcceptanceSubmission | undefined,
        );
        if (!legalCheck.ok) {
          return jsonResponse(request, env, { error: legalCheck.error, code: 'LEGAL_ACCEPTANCE_REQUIRED' }, 400);
        }

        const tenantId = `t_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const requestedSlug = String(input.slug || '').trim();
        const sanitizedRequestedSlug = requestedSlug ? slugify(requestedSlug) : '';
        let slug = sanitizedRequestedSlug.length >= 2 ? sanitizedRequestedSlug : slugify(businessName);
        const slugConflict = await fsGetDoc(env, `storeSlugs/${slug}`);
        if (slugConflict) slug = `${slug}-${tenantId.slice(-4)}`;

        let uid = '';
        const logId = crypto.randomUUID();
        const nowMs = Date.now();
        const trialDays = Number(env.DEFAULT_TRIAL_DAYS || pkg.trialDays || 14);
        const trialEndsAt = nowMs + trialDays * 24 * 60 * 60 * 1000;
        const trialGraceDays = Number(env.TRIAL_GRACE_DAYS ?? 0);
        const graceEndsAt = trialEndsAt + Math.max(0, trialGraceDays) * 24 * 60 * 60 * 1000;
        const trialEntitlements = getTrialEntitlements(pkg.entitlements);

        try {
          uid = await adminCreateAuthUser(env, {
            email: ownerEmail,
            password,
            displayName: ownerName,
          });
          await adminSetCustomClaims(env, uid, {
            tenantId,
            role: 'ADMIN',
            isSuperAdmin: false,
          });

          const tenantDoc: TenantRecord = {
            id: tenantId,
            businessName,
            slug,
            businessCategory,
            country,
            city,
            phone,
            ownerUid: uid,
            ownerName,
            ownerEmail,
            packageId,
            billingCycle,
            licenceType: 'trial',
            isLifetime: false,
            subscriptionStatus: 'trial',
            trialEndsAt,
            currentPeriodStart: nowMs,
            currentPeriodEnd: trialEndsAt,
            graceEndsAt,
            entitlements: trialEntitlements,
            userCount: 1,
            branchCount: 1,
            productCount: 0,
            createdAt: nowMs,
            updatedAt: nowMs,
          };

          const signupConsentWording = String(input.legalAcceptance?.consentWording || getLegalConsentWordingForScope('signup')).trim();
          const legalAcceptanceBatch = legalCheck.matchedDocs.flatMap((doc) => {
            const acceptanceId = `acc_${tenantId}_${doc.id}_${nowMs}`;
            const rec: LegalAcceptanceRecord = {
              acceptanceId,
              tenantId,
              businessName,
              userId: uid,
              userEmail: ownerEmail,
              userRole: 'ADMIN',
              documentId: doc.id,
              documentTitle: doc.title,
              documentVersion: doc.version,
              documentHash: doc.documentHash,
              documentStatus: doc.status,
              acceptedAt: nowMs,
              status: 'ACCEPTED',
              selectedPlan: `${packageId}:${billingCycle}`,
              consentWording: signupConsentWording,
              scope: 'signup',
            };
            return [
              { docPath: `tenants/${tenantId}/legalAcceptances/${acceptanceId}`, data: { ...rec }, createOnly: true },
              { docPath: `legalAcceptances/${acceptanceId}`, data: { ...rec }, createOnly: true },
            ];
          });

          await fsBatchWrite(env, [
            { docPath: `tenants/${tenantId}`, data: tenantDoc as unknown as Record<string, unknown>, createOnly: true },
            { docPath: `storeSlugs/${slug}`, data: { tenantId, businessName, createdAt: nowMs }, createOnly: true },
            { docPath: `trialPhones/${phoneHash}`, data: { tenantId, createdAt: nowMs }, createOnly: true },
            {
              docPath: `tenants/${tenantId}/users/${uid}`,
              data: {
                name: ownerName,
                email: ownerEmail,
                role: 'ADMIN',
                branchId: 'main',
                branchName: 'Main Branch',
                isActive: true,
                isSuspended: false,
                requiresPasswordChange: false,
                createdAt: nowMs,
              },
              createOnly: true,
            },
            {
              docPath: `tenants/${tenantId}/branches/main`,
              data: {
                name: 'Main Branch',
                location: `${city}, ${country}`,
                phone,
                managerName: ownerName,
                isActive: true,
                createdAt: nowMs,
              },
              createOnly: true,
            },
            {
              docPath: `tenants/${tenantId}/settings/global`,
              data: {
                companyName: businessName,
                address: `${city}, ${country}`,
                phone,
                email: ownerEmail,
                taxNumber: '',
                taxRate: 0,
                taxName: 'VAT',
                taxType: 'EXCLUSIVE',
                currency: 'MWK',
                quickActions: ['new-sale', 'add-item', 'new-expense', 'find-receipt'],
                autoLockEnabled: false,
                workTimeStart: '07:30',
                workTimeEnd: '17:30',
                idleLockMinutes: 10,
                storefrontEnabled: trialEntitlements.storefrontEnabled,
                storefrontWhatsApp: phone,
                storefrontBanner: `Welcome to ${businessName} Online! Buy directly via WhatsApp.`,
                storefrontDeliveryFee: 2500,
                storefrontMinOrder: 0,
                storefrontAbout: `Official online catalog for ${businessName}.`,
                dailySavingsEnabled: true,
                dailySavingsPercentage: 10,
                dailySavingsPurpose: 'Business Reserve & Emergency Fund',
                servingReminderMinutes: 10,
                stationeryServicesEnabled: stationeryEnabled,
              },
              createOnly: true,
            },
            {
              docPath: `provisioningLogs/${logId}`,
              data: {
                tenantId,
                businessName,
                ownerEmail,
                packageId,
                status: 'SUCCESS',
                createdAt: nowMs,
              },
              createOnly: true,
            },
            {
              docPath: `tenants/${tenantId}/auditLogs/${crypto.randomUUID()}`,
              data: {
                action: 'LEGAL_TERMS_ACCEPTED',
                details: `Accepted Terms of Service (${legalCheck.matchedDocs.map((d) => `${d.id}@${d.version}`).join(', ')}). Privacy Policy notice acknowledged${input.legalAcceptance?.privacyVersion ? ` (v${String(input.legalAcceptance.privacyVersion)})` : ''}.`,
                user: ownerEmail,
                userId: uid,
                privacyAcknowledged: Boolean(input.legalAcceptance?.privacyAcknowledged ?? true),
                timestamp: nowMs,
              },
              createOnly: true,
            },
            ...legalAcceptanceBatch,
          ]);

          const customToken = await createFirebaseCustomToken(env, uid, {
            tenantId,
            role: 'ADMIN',
            isSuperAdmin: false,
          });
          const lease = await signOfflineLease(env, {
            tenantId,
            packageId,
            billingCycle,
            licenceType: 'trial',
            isLifetime: false,
            subscriptionStatus: 'trial',
            entitlements: trialEntitlements,
            graceEndsAt,
          });

          await sendEmailIfConfigured(
            env,
            ownerEmail,
            `Welcome to MsikaFlo — ${businessName}`,
            `<p>Hello ${escapeHtml(ownerName)},</p><p>Your 14-day free trial for <strong>${escapeHtml(businessName)}</strong> is ready! Your storefront link is <code>/s/${escapeHtml(slug)}</code>.</p>`,
          );

          return jsonResponse(request, env, {
            ok: true,
            tenantId,
            slug,
            customToken,
            offlineLease: lease.token,
            tenant: tenantDoc,
          }, 201);
        } catch (err: any) {
          if (uid) await adminDeleteAuthUser(env, uid).catch(() => {});
          await fsSetDoc(env, `provisioningLogs/${logId}`, {
            tenantId,
            businessName,
            ownerEmail,
            packageId,
            status: 'FAILED',
            error: err?.message || 'Provisioning error',
            createdAt: nowMs,
          }).catch(() => {});
          throw err;
        }
      }

      // ── 5. Offline License Lease & Tenant Context ───────────────────────────
      if (url.pathname === '/v1/tenant/lease' && request.method === 'POST') {
        const { caller: user } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        let tenant = await fsGetDoc<TenantRecord>(env, `tenants/${user.tenantId}`);
        if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);
        if (tenant.deletedAt) {
          return jsonResponse(request, env, { error: 'This business workspace is currently in Trash. Contact Indelible Support to restore it.' }, 403);
        }

        const nowMs = Date.now();
        const tenantIsLifetime = isLifetimeTenant(tenant);
        if (!tenantIsLifetime) {
          if (tenant.subscriptionStatus === 'trial' && tenant.trialEndsAt > 0 && nowMs >= tenant.trialEndsAt) {
            tenant = await autoSuspendExpiredTenant(
              env,
              tenant,
              nowMs,
              'Your 14-day free trial has ended. Please pay and upload your payment proof to continue using MsikaFlo.',
              'TRIAL_EXPIRED',
            );
          } else if (tenant.subscriptionStatus === 'grace' && tenant.graceEndsAt > 0 && nowMs >= tenant.graceEndsAt) {
            tenant = await autoSuspendExpiredTenant(
              env,
              tenant,
              nowMs,
              'Your subscription period has ended. Please pay and upload your payment proof to continue using MsikaFlo.',
              'GRACE_EXPIRED',
            );
          }
        }

        const licenceType = resolveTenantLicenceType(tenant);
        const lease = await signOfflineLease(env, {
          tenantId: tenant.id,
          packageId: tenant.packageId,
          billingCycle: tenant.billingCycle,
          licenceType,
          isLifetime: tenantIsLifetime,
          subscriptionStatus: tenant.subscriptionStatus,
          entitlements: tenant.entitlements,
          graceEndsAt: tenantIsLifetime ? 0 : tenant.graceEndsAt,
        });
        return jsonResponse(request, env, {
          tenant: {
            ...tenant,
            licenceType,
            isLifetime: tenantIsLifetime,
          },
          offlineLease: lease.token,
          leasePayload: lease.payload,
        });
      }

      // ── 6. Tenant Staff Management (Server-Side Custom Claims & Limits) ─────
      if (url.pathname === '/v1/tenant/users' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only tenant administrators can add staff.',
        });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.subscriptionStatus === 'suspended') {
          return jsonResponse(request, env, { error: 'Subscription inactive or suspended.' }, 403);
        }
        const currentUsers = await fsListCollection(env, `tenants/${caller.tenantId}/users`, 200);
        if (currentUsers.length >= (tenant.entitlements?.maxUsers || 3)) {
          return jsonResponse(request, env, {
            error: `User limit reached (${tenant.entitlements?.maxUsers || 3}) for your ${tenant.packageId} plan. Please upgrade to add more staff.`,
          }, 403);
        }

        const input = await readJsonBody<any>(request);
        const name = String(input.name || '').trim();
        const email = String(input.email || '').trim().toLowerCase();
        const password = String(input.password || '');
        const role = (['ADMIN', 'MANAGER', 'CASHIER'].includes(input.role) ? input.role : 'CASHIER') as UserRole;
        const branchId = String(input.branchId || 'main');

        if (!name || !email.includes('@')) {
          return jsonResponse(request, env, { error: 'Valid name, email, and strong password (min 8 chars) are required.' }, 400);
        }
        const pwErr = validatePasswordStrength(password);
        if (pwErr) {
          return jsonResponse(request, env, { error: pwErr }, 400);
        }

        const uid = await adminCreateAuthUser(env, { email, password, displayName: name });
        try {
          await adminSetCustomClaims(env, uid, {
            tenantId: caller.tenantId,
            role,
            isSuperAdmin: false,
          });

          await fsSetDoc(env, `tenants/${caller.tenantId}/users/${uid}`, {
            name,
            email,
            role,
            branchId,
            isActive: true,
            isSuspended: false,
            requiresPasswordChange: true,
            createdAt: Date.now(),
          }, false);

          await fsSetDoc(env, `tenants/${caller.tenantId}`, {
            userCount: currentUsers.length + 1,
            updatedAt: Date.now(),
          });
        } catch (setupErr) {
          await adminDeleteAuthUser(env, uid).catch(() => {});
          await fsDeleteDoc(env, `tenants/${caller.tenantId}/users/${uid}`).catch(() => {});
          throw setupErr;
        }

        return jsonResponse(request, env, { ok: true, uid }, 201);
      }

      if (url.pathname.match(/^\/v1\/tenant\/users\/[^/]+$/) && request.method === 'PATCH') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Admin access required.',
        });
        const targetUid = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
        if (!targetUid) return jsonResponse(request, env, { error: 'User ID required.' }, 400);

        const existingTarget = await fsGetDoc<any>(env, `tenants/${caller.tenantId}/users/${targetUid}`);
        if (!existingTarget) {
          return jsonResponse(request, env, { error: 'User not found in your business.' }, 404);
        }

        const input = await readJsonBody<any>(request);
        if (
          targetUid === caller.uid &&
          (input.isSuspended === true || input.isActive === false || (input.role && input.role !== 'ADMIN'))
        ) {
          return jsonResponse(request, env, { error: 'You cannot suspend, deactivate, or demote your own admin account.' }, 400);
        }

        const updates: Record<string, unknown> = {};
        if (typeof input.name === 'string') updates.name = input.name.trim();
        if (typeof input.branchId === 'string') updates.branchId = input.branchId;
        if (typeof input.isActive === 'boolean') updates.isActive = input.isActive;
        if (typeof input.isSuspended === 'boolean') updates.isSuspended = input.isSuspended;
        if (['ADMIN', 'MANAGER', 'CASHIER'].includes(input.role)) {
          updates.role = input.role;
          await adminSetCustomClaims(env, targetUid, {
            tenantId: caller.tenantId,
            role: input.role,
            isSuperAdmin: false,
          });
        }
        if (input.isSuspended === true || input.isActive === false) {
          await adminUpdateUserPasswordAndState(env, targetUid, { disableUser: true, revokeTokens: true });
        } else if (input.isSuspended === false && input.isActive === true) {
          await adminUpdateUserPasswordAndState(env, targetUid, { disableUser: false });
        }
        await fsSetDoc(env, `tenants/${caller.tenantId}/users/${targetUid}`, updates);
        return jsonResponse(request, env, { ok: true });
      }

      if (url.pathname.match(/^\/v1\/tenant\/users\/[^/]+\/reset-password$/) && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Admin access required.',
        });
        const targetUid = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
        const existingUser = await fsGetDoc(env, `tenants/${caller.tenantId}/users/${targetUid}`);
        if (!existingUser) return jsonResponse(request, env, { error: 'User not found in your business.' }, 404);
        const input = await readJsonBody<{ newPassword: string }>(request);
        const pwErr = validatePasswordStrength(String(input.newPassword || ''));
        if (pwErr) {
          return jsonResponse(request, env, { error: pwErr }, 400);
        }
        await adminUpdateUserPasswordAndState(env, targetUid, { password: input.newPassword, revokeTokens: true });
        await fsSetDoc(env, `tenants/${caller.tenantId}/users/${targetUid}`, { requiresPasswordChange: true });
        return jsonResponse(request, env, { ok: true });
      }

      if (url.pathname.match(/^\/v1\/tenant\/users\/[^/]+$/) && request.method === 'DELETE') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Admin access required.',
        });
        const targetUid = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
        if (!targetUid) return jsonResponse(request, env, { error: 'User ID required.' }, 400);
        if (targetUid === caller.uid) return jsonResponse(request, env, { error: 'Cannot delete yourself.' }, 400);

        const existingTarget = await fsGetDoc<any>(env, `tenants/${caller.tenantId}/users/${targetUid}`);
        if (!existingTarget) {
          return jsonResponse(request, env, { error: 'User not found in your business.' }, 404);
        }

        await fsDeleteDoc(env, `tenants/${caller.tenantId}/users/${targetUid}`);
        await adminDeleteAuthUser(env, targetUid).catch(() => {});
        const remainingUsers = await fsListAllDocs<any>(env, `tenants/${caller.tenantId}/users`);
        await fsSetDoc(env, `tenants/${caller.tenantId}`, {
          userCount: remainingUsers.length,
          updatedAt: Date.now(),
        });
        return jsonResponse(request, env, { ok: true });
      }

      // ── 6b. Transactional POS Sale & Atomic Stock Boundary ─────────────────
      if (url.pathname === '/v1/tenant/sales' && request.method === 'POST') {
        const { caller, callerUser } = await verifyLiveRequestSession(request, env, { requireTenant: true });

        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || !['trial', 'active', 'grace'].includes(tenant.subscriptionStatus)) {
          return jsonResponse(request, env, { error: 'Business subscription is inactive or suspended.' }, 403);
        }

        const body = await readJsonBody<{ saleId?: string; sale?: Record<string, any> }>(request);
        const saleId = String(body.saleId || body.sale?.id || '').trim();
        const saleInput = body.sale;
        if (!/^[a-zA-Z0-9_-]{6,64}$/.test(saleId) || !saleInput || typeof saleInput !== 'object') {
          return jsonResponse(request, env, { error: 'Valid saleId and sale payload are required.' }, 400);
        }
        if (!Array.isArray(saleInput.items) || saleInput.items.length === 0) {
          return jsonResponse(request, env, { error: 'Sale must include at least one line item.' }, 400);
        }
        const sellingMode = String(saleInput.sellingMode || '').toUpperCase() === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';
        const settingsDoc = await fsGetDoc<Record<string, any>>(env, `tenants/${caller.tenantId}/settings/global`).catch(() => null);

        if (sellingMode === 'WHOLESALE') {
          const isWholesaleActive = settingsDoc?.wholesaleEnabled === true;
          const isPreDisableOfflineSale =
            typeof saleInput.createdAt === 'number' &&
            typeof settingsDoc?.wholesaleDisabledAt === 'number' &&
            saleInput.createdAt < settingsDoc.wholesaleDisabledAt;
          if (!isWholesaleActive && !isPreDisableOfflineSale) {
            return jsonResponse(request, env, { error: 'Wholesale selling is not enabled for this business.' }, 403);
          }
        }

        for (const item of saleInput.items) {
          const qty = Number(item?.quantity);
          if (!Number.isFinite(qty) || qty <= 0) {
            return jsonResponse(request, env, { error: 'Each sale item must have a quantity greater than 0.' }, 400);
          }
          if (item?.unitPrice !== undefined) {
            const up = Number(item.unitPrice);
            if (!Number.isFinite(up) || up < 0) {
              return jsonResponse(request, env, { error: 'Sale item unit price must be non-negative.' }, 400);
            }
          }
          if (item?.discount !== undefined) {
            const disc = Number(item.discount);
            if (!Number.isFinite(disc) || disc < 0) {
              return jsonResponse(request, env, { error: 'Sale item discount must be non-negative.' }, 400);
            }
          }
          const rawItemPid = String(item?.productId || item?.id || '').trim();
          const isServiceOrCustomItem =
            Boolean(item?.isService) ||
            Boolean(item?.isOther) ||
            Boolean(item?.isStationeryService) ||
            rawItemPid.startsWith('stationery_') ||
            rawItemPid.startsWith('other_');
          if (sellingMode === 'WHOLESALE' && isServiceOrCustomItem) {
            return jsonResponse(request, env, {
              error: `Item "${String(item?.name || rawItemPid || 'Service')}" is a service/custom item and is only available in Retail mode.`,
            }, 400);
          }
        }
        const saleTotal = Number(saleInput.total);
        if (!Number.isFinite(saleTotal) || saleTotal < 0) {
          return jsonResponse(request, env, { error: 'Sale total must be a valid non-negative number.' }, 400);
        }
        if (saleInput.paymentMethod === 'CREDIT') {
          if (!tenant.entitlements?.creditsEnabled) {
            return jsonResponse(request, env, { error: 'Customer credit sales are not included in your current plan.' }, 403);
          }
          const creditPaid = Number(saleInput.creditPaid ?? 0);
          if (!Number.isFinite(creditPaid) || creditPaid < 0 || (saleTotal > 0 && creditPaid >= saleTotal)) {
            return jsonResponse(request, env, { error: 'Initial credit payment must be non-negative and less than the sale total.' }, 400);
          }
        }

        const callerRole = String(callerUser?.role || caller.role || 'CASHIER');
        const callerBranch = String(callerUser?.branchId || 'main');
        const requestedBranch = String(saleInput.branchId || callerBranch || 'main');
        if (callerRole !== 'ADMIN' && requestedBranch !== callerBranch) {
          return jsonResponse(request, env, { error: 'Branch mismatch for your staff account.' }, 403);
        }

        const demandMap = computePhysicalDemand(saleInput);
        const lineProductIds = Array.from(
          new Set(
            saleInput.items
              .filter((item: any) => {
                const pid = String(item?.productId || item?.id || '').trim();
                return pid && !item?.isOther && !item?.isStationeryService && !pid.startsWith('other_') && !pid.startsWith('stationery_');
              })
              .map((item: any) => String(item.productId || item.id).trim()),
          ),
        );
        const allProductIdsToRead = Array.from(new Set([...demandMap.keys(), ...lineProductIds]));

        const { syncStatus: _ignoredSync, backupAt: _ignoredBackup, ...cleanSaleInput } = saleInput;
        const nowMs = Date.now();
        const canonicalSale: Record<string, unknown> = {
          ...cleanSaleInput,
          id: saleId,
          branchId: requestedBranch,
          sellingMode,
          status: 'completed',
          createdAt: typeof cleanSaleInput.createdAt === 'number' ? cleanSaleInput.createdAt : nowMs,
          recordedByUid: caller.uid,
          updatedAt: nowMs,
        };

        for (let attempt = 0; attempt < 3; attempt++) {
          const tx = await fsBeginTransaction(env);
          try {
            const demandEntries = Array.from(demandMap.entries());
            const [existingSale, ...fetchedProductDocs] = await Promise.all([
              fsGetDocTx<any>(env, `tenants/${caller.tenantId}/sales/${saleId}`, tx),
              ...allProductIdsToRead.map((productId) =>
                fsGetDocTx<any>(env, `tenants/${caller.tenantId}/products/${productId}`, tx),
              ),
            ]);
            if (existingSale) {
              await fsRollbackTx(env, tx);
              return jsonResponse(request, env, { ok: true, id: saleId, alreadyExists: true }, 200);
            }

            const txProductMap = new Map<string, any>();
            for (let i = 0; i < allProductIdsToRead.length; i++) {
              txProductMap.set(allProductIdsToRead[i], fetchedProductDocs[i]);
            }

            // Validate selling mode eligibility, minimum wholesale qty, and price integrity
            const saleCreatedAt = typeof canonicalSale.createdAt === 'number' ? canonicalSale.createdAt : nowMs;
            for (const item of saleInput.items) {
              const pid = String(item?.productId || item?.id || '').trim();
              if (!pid || item?.isOther || item?.isStationeryService || pid.startsWith('other_') || pid.startsWith('stationery_')) {
                continue;
              }
              const prod = txProductMap.get(pid);
              if (!prod) continue;
              const isPreEditOfflineSale = typeof prod.updatedAt === 'number' && saleCreatedAt < prod.updatedAt;
              if (isPreEditOfflineSale) continue;

              const itemQty = Number(item?.quantity) || 0;
              const itemPrice = Number(item?.unitPrice);

              if (sellingMode === 'WHOLESALE') {
                if (prod.isService || prod.isEquipment) {
                  await fsRollbackTx(env, tx);
                  return jsonResponse(request, env, {
                    error: 'MODE_NOT_ELIGIBLE',
                    message: `"${prod.name || pid}" is only available for Retail sales.`,
                  }, 400);
                }
                const hasWs = prod.wholesaleAvailable === true && typeof prod.wholesalePrice === 'number' && Number.isFinite(prod.wholesalePrice);
                if (!hasWs) {
                  await fsRollbackTx(env, tx);
                  return jsonResponse(request, env, {
                    error: 'WHOLESALE_PRICE_MISSING',
                    message: `"${prod.name || pid}" does not have wholesale pricing configured.`,
                  }, 400);
                }
                const minWsQty = typeof prod.minWholesaleQty === 'number' && prod.minWholesaleQty > 1 ? Math.floor(prod.minWholesaleQty) : 1;
                if (itemQty < minWsQty) {
                  await fsRollbackTx(env, tx);
                  return jsonResponse(request, env, {
                    error: 'WHOLESALE_MIN_QTY_NOT_MET',
                    message: `"${prod.name || pid}" requires a minimum wholesale quantity of ${minWsQty} (requested ${itemQty}).`,
                  }, 400);
                }
                if (Number.isFinite(itemPrice) && Math.abs(itemPrice - Number(prod.wholesalePrice)) > 0.01) {
                  await fsRollbackTx(env, tx);
                  return jsonResponse(request, env, {
                    error: 'PRICE_MISMATCH',
                    message: `Wholesale price mismatch for "${prod.name || pid}". Expected ${prod.wholesalePrice}, got ${itemPrice}.`,
                  }, 400);
                }
              } else {
                if (!prod.isService && prod.retailAvailable === false) {
                  await fsRollbackTx(env, tx);
                  return jsonResponse(request, env, {
                    error: 'RETAIL_NOT_AVAILABLE',
                    message: `"${prod.name || pid}" is configured for Wholesale Only and cannot be sold at Retail.`,
                  }, 400);
                }
                if (!prod.isService && typeof prod.sellingPrice === 'number' && Number.isFinite(itemPrice) && Math.abs(itemPrice - Number(prod.sellingPrice)) > 0.01) {
                  await fsRollbackTx(env, tx);
                  return jsonResponse(request, env, {
                    error: 'PRICE_MISMATCH',
                    message: `Retail price mismatch for "${prod.name || pid}". Expected ${prod.sellingPrice}, got ${itemPrice}.`,
                  }, 400);
                }
              }
            }

            const shortages: Array<{ productId: string; name: string; available: number; requested: number }> = [];
            const txWrites: Array<{
              docPath: string;
              data: Record<string, unknown>;
              createOnly?: boolean;
              updateTime?: string;
              updateMaskFields?: string[];
            }> = [
              {
                docPath: `tenants/${caller.tenantId}/sales/${saleId}`,
                data: canonicalSale,
                createOnly: true,
              },
            ];

            for (let i = 0; i < demandEntries.length; i++) {
              const [productId, requestedQty] = demandEntries[i];
              const prod = txProductMap.get(productId);
              if (!prod) {
                await fsRollbackTx(env, tx);
                return jsonResponse(request, env, {
                  error: 'PRODUCT_NOT_FOUND',
                  message: `Product "${productId}" no longer exists in inventory.`,
                }, 400);
              }
              if (prod.isService) continue;

              const currentStock = Number(prod.stock) || 0;
              if (currentStock < requestedQty) {
                shortages.push({
                  productId,
                  name: String(prod.name || productId),
                  available: Math.max(0, currentStock),
                  requested: requestedQty,
                });
                continue;
              }

              const nextStock = Number((currentStock - requestedQty).toFixed(4));
              txWrites.push({
                docPath: `tenants/${caller.tenantId}/products/${productId}`,
                data: { stock: nextStock, updatedAt: nowMs },
                updateTime: prod._updateTime,
                updateMaskFields: ['stock', 'updatedAt'],
              });
              txWrites.push({
                docPath: `tenants/${caller.tenantId}/inventoryMovements/${saleId}_${productId}`,
                data: {
                  type: 'SALE_DEDUCTION',
                  saleId,
                  invoiceNumber: String(canonicalSale.invoiceNumber || saleId),
                  productId,
                  productName: String(prod.name || ''),
                  delta: -requestedQty,
                  stockBefore: currentStock,
                  stockAfter: nextStock,
                  branchId: requestedBranch,
                  actorUid: caller.uid,
                  actorName: String(canonicalSale.cashier || callerUser?.name || caller.email || 'Staff'),
                  createdAt: nowMs,
                },
                createOnly: true,
              });
            }

            if (shortages.length > 0) {
              await fsRollbackTx(env, tx);
              const first = shortages[0];
              return jsonResponse(request, env, {
                error: 'INSUFFICIENT_STOCK',
                message: `Insufficient stock for "${first.name}". Available: ${first.available}, requested: ${first.requested}.`,
                shortages,
              }, 409);
            }

            await fsCommitTx(env, tx, txWrites);
            return jsonResponse(request, env, { ok: true, id: saleId }, 201);
          } catch (err) {
            await fsRollbackTx(env, tx);
            if (err instanceof FsTxConflictError && attempt < 2) {
              continue;
            }
            if (err instanceof FsTxConflictError) {
              return jsonResponse(request, env, {
                error: 'TRANSACTION_CONFLICT',
                message: 'Concurrent inventory update detected. Please try completing the sale again.',
              }, 409);
            }
            throw err;
          }
        }
      }

      if (url.pathname.match(/^\/v1\/tenant\/sales\/[^/]+\/status$/) && request.method === 'POST') {
        const { caller, callerUser, liveRole } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN', 'MANAGER'],
          roleError: 'Admin or Manager permission is required to change sale status.',
        });
        const saleId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
        if (!/^[a-zA-Z0-9_-]{6,64}$/.test(saleId)) {
          return jsonResponse(request, env, { error: 'Valid saleId is required.' }, 400);
        }

        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || !['trial', 'active', 'grace'].includes(tenant.subscriptionStatus)) {
          return jsonResponse(request, env, { error: 'Business subscription is inactive or suspended.' }, 403);
        }

        const input = await readJsonBody<{ status?: string }>(request);
        const nextStatus = String(input.status || '').toLowerCase();
        if (!['completed', 'voided', 'refunded'].includes(nextStatus)) {
          return jsonResponse(request, env, { error: 'Invalid status. Must be completed, voided, or refunded.' }, 400);
        }

        const nowMs = Date.now();
        for (let attempt = 0; attempt < 3; attempt++) {
          const tx = await fsBeginTransaction(env);
          try {
            const saleDoc = await fsGetDocTx<any>(env, `tenants/${caller.tenantId}/sales/${saleId}`, tx);
            if (!saleDoc) {
              await fsRollbackTx(env, tx);
              return jsonResponse(request, env, { error: 'Sale record not found.' }, 404);
            }
            const callerBranch = String(callerUser?.branchId || 'main');
            const saleBranch = String(saleDoc.branchId || 'main');
            if (liveRole !== 'ADMIN' && saleBranch !== callerBranch) {
              await fsRollbackTx(env, tx);
              return jsonResponse(request, env, { error: 'Cannot modify a sale from another branch.' }, 403);
            }

            const prevStatus = String(saleDoc.status || 'completed').toLowerCase();
            if (prevStatus === nextStatus) {
              await fsRollbackTx(env, tx);
              return jsonResponse(request, env, { ok: true, id: saleId, status: nextStatus, idempotent: true });
            }

            let multiplier = 0;
            if (prevStatus === 'completed' && (nextStatus === 'voided' || nextStatus === 'refunded')) {
              multiplier = 1;
            } else if ((prevStatus === 'voided' || prevStatus === 'refunded') && nextStatus === 'completed') {
              multiplier = -1;
            }

            const txWrites: Array<{
              docPath: string;
              data: Record<string, unknown>;
              createOnly?: boolean;
              updateTime?: string;
              updateMaskFields?: string[];
            }> = [
              {
                docPath: `tenants/${caller.tenantId}/sales/${saleId}`,
                data: { status: nextStatus, updatedAt: nowMs },
                updateTime: saleDoc._updateTime,
                updateMaskFields: ['status', 'updatedAt'],
              },
            ];

            if (multiplier !== 0) {
              const demandMap = computePhysicalDemand(saleDoc);
              for (const [productId, qty] of demandMap.entries()) {
                const prod = await fsGetDocTx<any>(env, `tenants/${caller.tenantId}/products/${productId}`, tx);
                if (!prod || prod.isService) continue;
                const currentStock = Number(prod.stock) || 0;
                const delta = multiplier * qty;
                const nextStock = Number((currentStock + delta).toFixed(4));
                if (nextStock < 0) {
                  await fsRollbackTx(env, tx);
                  return jsonResponse(request, env, {
                    error: 'INSUFFICIENT_STOCK',
                    message: `Cannot restore sale: insufficient stock for "${prod.name || productId}" (available: ${Math.max(0, currentStock)}, needed: ${qty}).`,
                  }, 409);
                }
                txWrites.push({
                  docPath: `tenants/${caller.tenantId}/products/${productId}`,
                  data: { stock: nextStock, updatedAt: nowMs },
                  updateTime: prod._updateTime,
                  updateMaskFields: ['stock', 'updatedAt'],
                });
                txWrites.push({
                  docPath: `tenants/${caller.tenantId}/inventoryMovements/${saleId}_${nowMs}_${productId}`,
                  data: {
                    type: multiplier > 0 ? 'SALE_REVERSAL' : 'SALE_RESTORE',
                    saleId,
                    invoiceNumber: String(saleDoc.invoiceNumber || saleId),
                    productId,
                    productName: String(prod.name || ''),
                    delta,
                    stockBefore: currentStock,
                    stockAfter: nextStock,
                    branchId: saleBranch,
                    actorUid: caller.uid,
                    actorName: String(callerUser?.name || caller.email || 'Admin'),
                    createdAt: nowMs,
                  },
                  createOnly: true,
                });
              }
            }

            await fsCommitTx(env, tx, txWrites);
            return jsonResponse(request, env, { ok: true, id: saleId, status: nextStatus });
          } catch (err) {
            await fsRollbackTx(env, tx);
            if (err instanceof FsTxConflictError && attempt < 2) {
              continue;
            }
            if (err instanceof FsTxConflictError) {
              return jsonResponse(request, env, {
                error: 'TRANSACTION_CONFLICT',
                message: 'Concurrent sale update detected. Please retry.',
              }, 409);
            }
            throw err;
          }
        }
      }

      if (url.pathname === '/v1/tenant/inventory/restock' && request.method === 'POST') {
        const { caller, callerUser, liveRole } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN', 'MANAGER'],
          roleError: 'Admin or Manager permission is required to restock inventory.',
        });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt || !['trial', 'active', 'grace'].includes(tenant.subscriptionStatus)) {
          return jsonResponse(request, env, { error: 'Business subscription is inactive or suspended.' }, 403);
        }

        const input = await readJsonBody<{
          items?: Array<{ productId?: string; quantity?: number }>;
          note?: string;
        }>(request);
        const rawItems = Array.isArray(input.items) ? input.items : [];
        if (rawItems.length === 0 || rawItems.length > 200) {
          return jsonResponse(request, env, { error: 'Provide between 1 and 200 restock items.' }, 400);
        }

        const qtyByProduct = new Map<string, number>();
        for (const row of rawItems) {
          const pid = String(row?.productId || '').trim();
          const qty = Number(row?.quantity);
          if (!pid || !/^[a-zA-Z0-9_-]{1,128}$/.test(pid) || !Number.isFinite(qty) || qty <= 0) {
            return jsonResponse(request, env, { error: 'Each restock line must have a valid productId and positive quantity.' }, 400);
          }
          qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + qty);
        }

        const callerBranch = String(callerUser?.branchId || 'main');
        const nowMs = Date.now();
        const entries = Array.from(qtyByProduct.entries());

        for (let attempt = 0; attempt < 3; attempt++) {
          const tx = await fsBeginTransaction(env);
          try {
            const productDocs = await Promise.all(
              entries.map(([pid]) => fsGetDocTx<any>(env, `tenants/${caller.tenantId}/products/${pid}`, tx)),
            );
            const txWrites: Array<{ docPath: string; data: Record<string, unknown>; createOnly?: boolean }> = [];
            const summaryParts: string[] = [];

            for (let i = 0; i < entries.length; i++) {
              const [pid, qty] = entries[i];
              const pDoc = productDocs[i];
              if (!pDoc) {
                await fsRollbackTx(env, tx);
                return jsonResponse(request, env, { error: `Product ${pid} not found.` }, 404);
              }
              const productBranch = String(pDoc.branchId || 'main');
              if (liveRole !== 'ADMIN' && productBranch !== callerBranch) {
                await fsRollbackTx(env, tx);
                return jsonResponse(request, env, { error: `Cannot restock product "${pDoc.name || pid}" outside your branch.` }, 403);
              }
              const previousStock = Number(pDoc.stock || 0);
              const nextStock = previousStock + qty;
              txWrites.push({
                docPath: `tenants/${caller.tenantId}/products/${pid}`,
                data: { stock: nextStock, updatedAt: nowMs },
              });
              txWrites.push({
                docPath: `tenants/${caller.tenantId}/inventoryMovements/${crypto.randomUUID()}`,
                data: {
                  productId: pid,
                  productName: pDoc.name || pid,
                  branchId: productBranch,
                  type: 'RESTOCK_BATCH',
                  quantityDelta: qty,
                  previousStock,
                  nextStock,
                  note: String(input.note || '').slice(0, 200),
                  actorUid: caller.uid,
                  actorEmail: caller.email,
                  createdAt: nowMs,
                },
                createOnly: true,
              });
              summaryParts.push(`${pDoc.name || pid} +${qty}`);
            }

            await fsCommitTx(env, tx, txWrites);
            await fsSetDoc(env, `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`, {
              action: 'RESTOCK_APPLIED',
              details: `Restocked ${entries.length} item(s): ${summaryParts.join(', ')}`.slice(0, 500),
              user: caller.email,
              userId: caller.uid,
              timestamp: nowMs,
            }, false).catch(() => {});
            return jsonResponse(request, env, { ok: true, count: entries.length });
          } catch (err) {
            await fsRollbackTx(env, tx);
            if (err instanceof FsTxConflictError && attempt < 2) {
              continue;
            }
            if (err instanceof FsTxConflictError) {
              return jsonResponse(request, env, { error: 'Concurrent inventory update detected. Please retry.' }, 409);
            }
            throw err;
          }
        }
      }

      // ── 6c. Authoritative Product, Branch & Credit Repayment Controls ───────
      if (url.pathname === '/v1/tenant/products' && request.method === 'POST') {
        const { caller, callerUser, liveRole } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN', 'MANAGER'],
          roleError: 'Only Admin or Manager can create products.',
        });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt || !['trial', 'active', 'grace'].includes(tenant.subscriptionStatus)) {
          return jsonResponse(request, env, { error: 'Business subscription is inactive or suspended.' }, 403);
        }
        const existingProducts = await fsListAllDocs<any>(env, `tenants/${caller.tenantId}/products`, 15000);
        const body = await readJsonBody<Record<string, any>>(request, 512 * 1024);
        const name = String(body.name || '').trim().slice(0, 160);
        const normalizedName = name.toLocaleLowerCase();
        const sku = String(body.sku || '').trim();
        const normalizedSku = sku.toLocaleLowerCase();
        const duplicateName = existingProducts.find((item: any) =>
          String(item.name || '').trim().toLocaleLowerCase() === normalizedName
        );
        if (duplicateName) {
          return jsonResponse(request, env, {
            error: 'Product already saved.',
            code: 'DUPLICATE_PRODUCT_NAME',
          }, 409);
        }
        if (normalizedSku) {
          const duplicateSku = existingProducts.find((item: any) =>
            String(item.sku || '').trim().toLocaleLowerCase() === normalizedSku
          );
          if (duplicateSku) {
            return jsonResponse(request, env, {
              error: 'Product already saved.',
              code: 'DUPLICATE_PRODUCT_SKU',
            }, 409);
          }
        }
        const maxProducts = Number(tenant.entitlements?.maxProducts || 300);
        if (existingProducts.length >= maxProducts) {
          return jsonResponse(request, env, { error: `Product limit reached (${maxProducts}) for your ${tenant.packageId} plan.` }, 403);
        }
        const isService = Boolean(body.isService);
        const isEquipment = Boolean(body.isEquipment);
        const retailAvailable = isEquipment ? false : (isService ? true : body.retailAvailable !== false);
        const wholesaleAvailable = !isService && !isEquipment && body.wholesaleAvailable === true;
        const price = retailAvailable ? Number(body.sellingPrice ?? body.price ?? 0) : 0;
        const wholesalePriceRaw = body.wholesalePrice !== undefined && body.wholesalePrice !== null && body.wholesalePrice !== ''
          ? Number(body.wholesalePrice)
          : null;
        const minWholesaleQtyRaw = body.minWholesaleQty !== undefined && body.minWholesaleQty !== null && body.minWholesaleQty !== ''
          ? Number(body.minWholesaleQty)
          : null;
        const costPrice = Number(body.costPrice ?? 0);
        const stock = Number(body.stock ?? 0);
        const callerBranch = String(callerUser?.branchId || 'main');
        const branchId = liveRole === 'ADMIN' ? String(body.branchId || callerBranch) : callerBranch;
        if (!name || !Number.isFinite(costPrice) || costPrice < 0 || !Number.isFinite(stock) || stock < 0) {
          return jsonResponse(request, env, { error: 'Valid product name and non-negative cost/stock are required.' }, 400);
        }
        if (!isEquipment && !retailAvailable && !wholesaleAvailable) {
          return jsonResponse(request, env, { error: 'Product must be enabled for Retail, Wholesale, or both.' }, 400);
        }
        if (retailAvailable && (!Number.isFinite(price) || price < 0)) {
          return jsonResponse(request, env, { error: 'Retail selling price must be non-negative.' }, 400);
        }
        if (wholesaleAvailable && (wholesalePriceRaw === null || !Number.isFinite(wholesalePriceRaw) || wholesalePriceRaw < 0)) {
          return jsonResponse(request, env, { error: 'Wholesale selling price must be a valid non-negative number.' }, 400);
        }
        if (minWholesaleQtyRaw !== null && (!Number.isFinite(minWholesaleQtyRaw) || minWholesaleQtyRaw < 1)) {
          return jsonResponse(request, env, { error: 'Minimum wholesale quantity must be at least 1.' }, 400);
        }
        const wholesalePrice = wholesaleAvailable && wholesalePriceRaw !== null ? wholesalePriceRaw : null;
        const minWholesaleQty = wholesaleAvailable && minWholesaleQtyRaw !== null && minWholesaleQtyRaw > 1 ? Math.floor(minWholesaleQtyRaw) : null;
        const prodId = String(body.id || '').trim() && /^[a-zA-Z0-9_-]{3,128}$/.test(String(body.id))
          ? String(body.id).trim()
          : `prod_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const nowMs = Date.now();
        const productDoc = {
          ...body,
          id: prodId,
          name,
          sellingPrice: price,
          price,
          retailAvailable,
          wholesaleAvailable,
          wholesalePrice,
          minWholesaleQty,
          costPrice,
          stock,
          branchId,
          createdAt: typeof body.createdAt === 'number' ? body.createdAt : nowMs,
          updatedAt: nowMs,
        };
        await Promise.all([
          fsSetDoc(env, `tenants/${caller.tenantId}/products/${prodId}`, productDoc, false),
          fsSetDoc(env, `tenants/${caller.tenantId}`, { productCount: existingProducts.length + 1, updatedAt: nowMs }),
        ]);
        return jsonResponse(request, env, { ok: true, id: prodId, product: productDoc }, 201);
      }

      if (url.pathname.match(/^\/v1\/tenant\/products\/[^/]+$/) && request.method === 'DELETE') {
        const { caller, callerUser, liveRole } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN', 'MANAGER'],
          roleError: 'Only Admin or Manager can delete products.',
        });
        const prodId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(prodId)) {
          return jsonResponse(request, env, { error: 'Invalid product ID.' }, 400);
        }
        const existing = await fsGetDoc<any>(env, `tenants/${caller.tenantId}/products/${prodId}`);
        if (!existing) return jsonResponse(request, env, { error: 'Product not found.' }, 404);
        if (liveRole !== 'ADMIN' && String(existing.branchId || 'main') !== String(callerUser?.branchId || 'main')) {
          return jsonResponse(request, env, { error: 'Cannot delete products from another branch.' }, 403);
        }
        await fsDeleteDoc(env, `tenants/${caller.tenantId}/products/${prodId}`);
        await fsSetDoc(env, `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`, {
          action: 'PRODUCT_DELETED',
          details: `Deleted product ${existing.name || prodId} (${prodId})`,
          user: caller.email,
          userId: caller.uid,
          timestamp: Date.now(),
        }, false).catch(() => {});
        return jsonResponse(request, env, { ok: true });
      }

      if (url.pathname === '/v1/tenant/branches' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only tenant administrators can add branches.',
        });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt || !['trial', 'active', 'grace'].includes(tenant.subscriptionStatus)) {
          return jsonResponse(request, env, { error: 'Business subscription is inactive or suspended.' }, 403);
        }
        const existingBranches = await fsListAllDocs<any>(env, `tenants/${caller.tenantId}/branches`, 200);
        const maxBranches = Number(tenant.entitlements?.maxBranches || 1);
        if (existingBranches.length >= maxBranches) {
          return jsonResponse(request, env, { error: `Branch limit reached (${maxBranches}) for your ${tenant.packageId} plan.` }, 403);
        }
        const body = await readJsonBody<{ id?: string; name?: string; location?: string; phone?: string }>(request);
        const name = String(body.name || '').trim().slice(0, 100);
        if (!name) return jsonResponse(request, env, { error: 'Branch name is required.' }, 400);
        const branchId = body.id && /^[a-zA-Z0-9_-]{2,64}$/.test(body.id) ? body.id : `br_${crypto.randomUUID().slice(0, 12)}`;
        await fsSetDoc(env, `tenants/${caller.tenantId}/branches/${branchId}`, {
          id: branchId,
          name,
          location: String(body.location || '').trim().slice(0, 160),
          phone: String(body.phone || '').trim().slice(0, 40),
          createdAt: Date.now(),
        }, false);
        return jsonResponse(request, env, { ok: true, id: branchId }, 201);
      }

      if (url.pathname.match(/^\/v1\/tenant\/credits\/[^/]+\/repay$/) && request.method === 'POST') {
        const { caller, callerUser, liveRole } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
        });
        const saleId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
        if (!/^[a-zA-Z0-9_-]{3,128}$/.test(saleId)) {
          return jsonResponse(request, env, { error: 'Valid saleId is required.' }, 400);
        }
        const body = await readJsonBody<{ amount?: number; repaymentId?: string; method?: string; note?: string; cashierName?: string }>(request);
        const amount = Number(body.amount);
        const repaymentId = String(body.repaymentId || '').trim().slice(0, 80);
        if (!Number.isFinite(amount) || amount <= 0) {
          return jsonResponse(request, env, { error: 'Repayment amount must be a positive number.' }, 400);
        }
        const callerBranch = String(callerUser?.branchId || 'main');
        const tx = await fsBeginTransaction(env);
        try {
          const saleDoc = await fsGetDocTx<any>(env, `tenants/${caller.tenantId}/sales/${saleId}`, tx);
          if (!saleDoc) {
            await fsRollbackTx(env, tx);
            return jsonResponse(request, env, { error: 'Credit sale record not found.' }, 404);
          }
          if (liveRole !== 'ADMIN' && String(saleDoc.branchId || 'main') !== callerBranch) {
            await fsRollbackTx(env, tx);
            return jsonResponse(request, env, { error: 'Cannot record repayments for another branch.' }, 403);
          }
          const existingHistory = Array.isArray(saleDoc.repaymentHistory) ? saleDoc.repaymentHistory : [];
          const existingRepayments = Array.isArray(saleDoc.repayments) ? saleDoc.repayments : [];
          if (
            repaymentId &&
            (existingHistory.some((r: any) => r?.repaymentId === repaymentId) ||
              existingRepayments.some((r: any) => r?.id === repaymentId))
          ) {
            await fsRollbackTx(env, tx);
            return jsonResponse(request, env, { ok: true, idempotent: true, saleId });
          }
          const total = Number(saleDoc.total || 0);
          const initialDeposit = Number(saleDoc.amountPaid || 0);
          const prevPaid = Number(saleDoc.creditPaid || 0);
          const remaining = Math.max(0, total - initialDeposit - prevPaid);
          if (amount > remaining + 0.01) {
            await fsRollbackTx(env, tx);
            return jsonResponse(request, env, { error: `Repayment (${amount}) exceeds remaining balance (${remaining}).` }, 400);
          }
          const nextPaid = Math.min(Math.max(0, total - initialDeposit), prevPaid + amount);
          const isFullyPaid = initialDeposit + nextPaid >= total - 0.01;
          const nowMs = Date.now();
          const finalRepId = repaymentId || crypto.randomUUID();
          const cashierDisplay = String(body.cashierName || callerUser?.name || caller.email || 'Staff').slice(0, 120);
          const methodClean = String(body.method || 'CASH').slice(0, 32);
          const repaymentEntry = {
            repaymentId: finalRepId,
            amount,
            method: methodClean,
            note: String(body.note || '').slice(0, 200),
            recordedBy: caller.email,
            recordedAt: nowMs,
          };
          const clientRepEntry = {
            id: finalRepId,
            amount,
            method: methodClean,
            date: new Date(nowMs).toISOString(),
            cashier: cashierDisplay,
          };
          await fsCommitTx(env, tx, [
            {
              docPath: `tenants/${caller.tenantId}/sales/${saleId}`,
              data: {
                ...saleDoc,
                creditPaid: nextPaid,
                creditStatus: isFullyPaid ? 'PAID' : 'PARTIAL',
                repayments: [...existingRepayments, clientRepEntry],
                repaymentHistory: [...existingHistory, repaymentEntry],
                updatedAt: nowMs,
              },
            },
            {
              docPath: `tenants/${caller.tenantId}/auditLogs/${crypto.randomUUID()}`,
              data: {
                action: 'CREDIT_REPAYMENT',
                details: `Recorded credit repayment of ${amount} on sale ${saleId} (new paid total: ${initialDeposit + nextPaid}/${total})`,
                user: caller.email,
                userId: caller.uid,
                timestamp: nowMs,
              },
              createOnly: true,
            },
          ]);
          return jsonResponse(request, env, { ok: true, saleId, creditPaid: nextPaid, creditStatus: isFullyPaid ? 'PAID' : 'PARTIAL' });
        } catch (err) {
          await fsRollbackTx(env, tx);
          if (err instanceof FsTxConflictError) {
            return jsonResponse(request, env, { error: 'Concurrent credit update detected. Please retry.' }, 409);
          }
          throw err;
        }
      }

      if (url.pathname === '/v1/tenant/me/password-changed' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        await fsSetDoc(env, `tenants/${caller.tenantId}/users/${caller.uid}`, {
          requiresPasswordChange: false,
          passwordChangedAt: Date.now(),
        });
        return jsonResponse(request, env, { ok: true });
      }

      if (url.pathname === '/v1/notify' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant || tenant.deletedAt || !['trial', 'active', 'grace'].includes(tenant.subscriptionStatus)) {
          return jsonResponse(request, env, { error: 'Business subscription is inactive or suspended.' }, 403);
        }
        if (!tenant.entitlements?.pushNotificationsEnabled) {
          return jsonResponse(request, env, { error: 'Push notifications are not enabled on your current plan.' }, 403);
        }
        const body = await readJsonBody<any>(request);
        const users = await fsListCollection<any>(env, `tenants/${caller.tenantId}/users`, 100);
        const tokens: string[] = [];

        for (const u of users) {
          if (u.isSuspended === true || u.isActive === false) continue;
          if (body.type === 'SERVING_DUE') {
            if (u.role !== 'CASHIER') continue;
          } else {
            if (u.role !== 'ADMIN' && u.role !== 'MANAGER') continue;
            if (body.type === 'SALE' && body.cashierUid && u.id === body.cashierUid) continue;
            if (body.type === 'SALE' && u.notificationPrefs?.notifyCashierSales === false) continue;
            if (body.type === 'ONLINE_ORDER' && u.notificationPrefs?.notifyOnlineOrders === false) continue;
          }
          if (Array.isArray(u.fcmTokens)) tokens.push(...u.fcmTokens);
        }

        const formatted = Number(body.amount || 0).toLocaleString();
        const cur = body.currency || 'MWK';
        let title = 'New Sale';
        let text = `Cashier: ${body.cashierName || 'Staff'} • ${cur} ${formatted}`;
        let targetUrl = '/sales';

        if (body.type === 'SERVING_DUE') {
          title = 'Daily Savings Remittance Due';
          text = `Today's target: ${cur} ${formatted}. Closing soon.`;
          targetUrl = '/pos';
        } else if (body.type === 'ONLINE_ORDER') {
          title = 'New Online Order';
          text = `Order #${body.orderNumber || ''} • ${cur} ${formatted}`;
          targetUrl = '/online-orders';
        }

        const sentCount = await sendFcmMessages(env, tokens, {
          title,
          body: text,
          url: targetUrl,
          data: { type: String(body.type || 'SALE'), invoiceNumber: String(body.invoiceNumber || '') },
        });
        return jsonResponse(request, env, { ok: true, sentCount });
      }

      // ── 8. External Malawi Payments (Airtel Money, TNM Mpamba, NBS, NBM) ───
      if (url.pathname === '/v1/billing/accounts' && request.method === 'GET') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          allowMissingTenantUserDoc: true,
        });
        if (!caller.tenantId && !caller.isSuperAdmin) {
          return jsonResponse(request, env, { error: 'Tenant required.' }, 403);
        }
        const [configDoc, lifetimeConfig] = await Promise.all([
          fsGetDoc<Record<string, any>>(env, 'platformConfig/billingAccounts').catch(() => null),
          getLifetimeLicenceConfig(env),
        ]);
        return jsonResponse(request, env, {
          accounts: buildBillingAccountsList(env, configDoc),
          lifetimeConfig,
        });
      }

      if (url.pathname === '/v1/billing/manual-payment' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, {
          requireTenant: true,
          allowedRoles: ['ADMIN'],
          roleError: 'Only business administrators can submit payment proofs.',
        });
        if (!checkRateLimit(`tenant:manual_pay:${caller.tenantId}:${caller.uid}`, 10, 300)) {
          return jsonResponse(request, env, { error: 'Too many payment submissions. Please wait a few minutes.' }, 429);
        }
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);
        if (tenant.deletedAt) {
          return jsonResponse(request, env, { error: 'This workspace is deactivated.' }, 403);
        }

        const input = await readJsonBody<any>(request, 1_600_000);
        const requestedCycle = String(input.billingCycle || 'monthly').trim().toLowerCase();
        const isLifetimePurchase = requestedCycle === 'lifetime' || input.purchaseType === 'LIFETIME_LICENCE';
        const billingCycle: BillingCycle = isLifetimePurchase
          ? 'lifetime'
          : (requestedCycle === 'annual' ? 'annual' : 'monthly');
        const purchaseType: PurchaseType = isLifetimePurchase
          ? 'LIFETIME_LICENCE'
          : (billingCycle === 'annual' ? 'ANNUAL' : 'MONTHLY');

        let packageId: PackageId = (['basic', 'professional', 'enterprise'].includes(input.packageId)
          ? input.packageId
          : tenant.packageId) as PackageId;
        let expectedAmountMwk = 0;
        let currency = 'MWK';

        if (isLifetimeTenant(tenant)) {
          return jsonResponse(request, env, {
            error:
              tenant.subscriptionStatus === 'suspended'
                ? 'This Lifetime workspace is currently suspended. Contact Indelible Support to restore access rather than repurchasing.'
                : 'Your business already holds an active Lifetime Licence.',
          }, 409);
        }

        if (isLifetimePurchase) {
          const lifetimeConfig = await getLifetimeLicenceConfig(env);
          if (!lifetimeConfig.enabled) {
            return jsonResponse(request, env, { error: 'Lifetime Licence purchasing is currently unavailable.' }, 400);
          }
          packageId = lifetimeConfig.packageId;
          expectedAmountMwk = lifetimeConfig.price;
          currency = lifetimeConfig.currency || 'MWK';
        } else {
          const pkg = await getPackageConfig(env, packageId);
          expectedAmountMwk = expectedPackageAmountMwk(pkg, billingCycle, packageId);
        }

        if (!Number.isFinite(expectedAmountMwk) || expectedAmountMwk <= 0) {
          return jsonResponse(request, env, { error: 'Invalid configured plan amount.' }, 400);
        }

        const reference = String(input.reference || '').trim();
        const rawChannel = String(input.channel || 'AIRTEL_MONEY').trim().toUpperCase();
        const channel = EXTERNAL_PAYMENT_CHANNELS.includes(rawChannel as any) ? rawChannel : 'NBM_BANK';
        if (reference.length < 4) {
          return jsonResponse(request, env, { error: 'Valid Airtel Money, Mpamba, NBS, or NBM transaction reference is required.' }, 400);
        }

        if (isLifetimePurchase && input.confirmed !== true) {
          return jsonResponse(request, env, { error: 'Please confirm that your submitted payment details are accurate.' }, 400);
        }

        const rawProofImage = typeof input.proofImage === 'string' ? input.proofImage.trim() : '';
        let proofImage = '';
        if (isLifetimePurchase && !rawProofImage) {
          return jsonResponse(request, env, { error: 'Payment evidence screenshot is required for Lifetime Licence purchases.' }, 400);
        }
        if (rawProofImage) {
          if (!rawProofImage.startsWith('data:image/')) {
            return jsonResponse(request, env, { error: 'Payment proof must be an image file.' }, 400);
          }
          if (rawProofImage.length > 480000) {
            return jsonResponse(request, env, { error: 'Payment proof image is too large. Please upload a smaller screenshot.' }, 400);
          }
          proofImage = rawProofImage;
        }

        const refUpper = reference.toUpperCase();
        const refLockId = `ref_${await sha256Hex(refUpper)}`;

        const [existingRefLock, upperMatches, exactMatches, tenantPayments] = await Promise.all([
          fsGetDoc<any>(env, `paymentReferences/${refLockId}`).catch(() => null),
          fsQueryEquals<any>(env, 'payments', [{ field: 'gatewayReferenceUpper', value: refUpper }], 20),
          fsQueryEquals<any>(env, 'payments', [{ field: 'gatewayReference', value: reference }], 20),
          fsQueryEquals<any>(env, 'payments', [{ field: 'tenantId', value: tenant.id }], 50),
        ]);

        if (existingRefLock) {
          const strikes = bumpStrikeCounter(`pay_replay:${caller.uid || clientIp}`, 15 * 60 * 1000);
          if (strikes >= 3) {
            await recordSecurityIncident(env, request, {
              caller,
              targetTenantId: tenant.id,
              attemptedOperation: 'Repeated submission of already-verified payment reference',
              attackCategory: 'PAYMENT_TAMPERING',
              severity: 'HIGH',
              detectionMechanism: 'Payment reference replay guard',
              securityResponse: 'Rejected (409) + security alert',
              outcome: 'BLOCKED',
              details: `Admin ${caller.email} repeatedly submitted used payment reference "${reference}".`,
            });
          }
          return jsonResponse(request, env, {
            error: 'This transaction reference has already been verified for a previous purchase.',
          }, 409);
        }

        const duplicateRef = [...upperMatches, ...exactMatches].find(
          (p) =>
            String(p.gatewayReference || '').trim().toUpperCase() === refUpper &&
            (p.status === 'PENDING_MANUAL' || p.status === 'VERIFIED'),
        );
        if (duplicateRef) {
          return jsonResponse(request, env, {
            error: 'This transaction reference has already been submitted.',
          }, 409);
        }

        if (isLifetimePurchase) {
          const pendingLifetime = tenantPayments.find(
            (p) =>
              p.status === 'PENDING_MANUAL' &&
              (p.purchaseType === 'LIFETIME_LICENCE' || p.billingCycle === 'lifetime'),
          );
          if (pendingLifetime) {
            return jsonResponse(request, env, {
              error: `You already have a Lifetime Licence purchase (${pendingLifetime.txRef}) awaiting verification.`,
            }, 409);
          }
        }

        const legalScope: LegalAcceptanceScope = isLifetimePurchase
          ? 'lifetime'
          : (billingCycle === 'annual' ? 'annual' : 'monthly');
        const legalBundle = await getAllEffectiveLegalDocuments(() =>
          fsListAllDocs<LegalDocumentRecord>(env, 'legalDocuments'),
        );
        const legalCheck = validateLegalAcceptanceSubmission(
          legalBundle.map,
          legalScope,
          input.legalAcceptance as LegalAcceptanceSubmission | undefined,
        );
        if (!legalCheck.ok) {
          return jsonResponse(request, env, { error: legalCheck.error, code: 'LEGAL_ACCEPTANCE_REQUIRED' }, 400);
        }

        const nowMs = Date.now();
        const txRef = `EXT-${tenant.id.slice(-6).toUpperCase()}-${nowMs}`;
        const acceptanceWrites: Array<{ docPath: string; data: Record<string, unknown>; createOnly?: boolean }> = [];
        const legalAcceptanceIds: string[] = [];
        const billingConsentWording = String(input.legalAcceptance?.consentWording || getLegalConsentWordingForScope(legalScope)).trim();
        for (const doc of legalCheck.matchedDocs) {
          const acceptanceId = `acc_${tenant.id}_${doc.id}_${nowMs}_${txRef.slice(-6)}`;
          legalAcceptanceIds.push(acceptanceId);
          const accRec: LegalAcceptanceRecord = {
            acceptanceId,
            tenantId: tenant.id,
            businessName: tenant.businessName,
            userId: caller.uid,
            userEmail: caller.email,
            userRole: 'ADMIN',
            documentId: doc.id,
            documentTitle: doc.title,
            documentVersion: doc.version,
            documentHash: doc.documentHash,
            documentStatus: doc.status,
            acceptedAt: nowMs,
            status: 'ACCEPTED',
            selectedPlan: isLifetimePurchase ? `LIFETIME_LICENCE:${packageId}` : `${packageId}:${billingCycle}`,
            purchaseRef: txRef,
            consentWording: billingConsentWording,
            scope: legalScope,
          };
          acceptanceWrites.push({
            docPath: `tenants/${tenant.id}/legalAcceptances/${acceptanceId}`,
            data: { ...accRec },
            createOnly: true,
          });
          acceptanceWrites.push({
            docPath: `legalAcceptances/${acceptanceId}`,
            data: { ...accRec },
            createOnly: true,
          });
        }

        const planLabel = isLifetimePurchase
          ? 'Lifetime Licence'
          : (billingCycle === 'annual' ? 'Annual Subscription' : 'Monthly Subscription');
        const pendingNotif = buildPendingVerificationNotification({
          txRef,
          tenantId: tenant.id,
          businessName: tenant.businessName,
          planName: `${planLabel} (${packageId.charAt(0).toUpperCase() + packageId.slice(1)})`,
          planType: isLifetimePurchase ? 'LIFETIME_LICENCE' : (billingCycle === 'annual' ? 'ANNUAL' : 'MONTHLY'),
          amount: expectedAmountMwk,
          currency,
          paymentReference: reference,
          nowMs,
        });

        await fsSetDoc(env, `payments/${txRef}`, {
          txRef,
          tenantId: tenant.id,
          businessName: tenant.businessName,
          packageId,
          billingCycle,
          purchaseType,
          expectedAmountMwk,
          currency,
          provider: 'external_manual',
          channel,
          gatewayReference: reference,
          gatewayReferenceUpper: refUpper,
          senderName: String(input.senderName || tenant.ownerName || '').slice(0, 120),
          senderPhone: String(input.senderPhone || tenant.phone || '').slice(0, 40),
          notes: String(input.notes || '').slice(0, 300),
          confirmedByTenant: Boolean(input.confirmed),
          legalAcceptanceIds,
          legalConsentWording: LEGAL_CONSENT_WORDING,
          submittedByUid: caller.uid,
          submittedByEmail: caller.email,
          ...(proofImage ? { proofImage } : {}),
          status: 'PENDING_MANUAL',
          createdAt: nowMs,
          updatedAt: nowMs,
        }, false);

        await Promise.all([
          fsBatchWriteChunked(env, acceptanceWrites).catch(() => {}),
          writeTenantNotification(env, pendingNotif, true),
          fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: isLifetimePurchase ? 'LIFETIME_PURCHASE_SUBMITTED' : 'PAYMENT_SUBMITTED',
            txRef,
            tenantId: tenant.id,
            businessName: tenant.businessName,
            purchaseType,
            expectedAmountMwk,
            currency,
            channel,
            gatewayReference: reference,
            legalAcceptanceIds,
            timestamp: nowMs,
          }, false).catch(() => {}),
          fsSetDoc(env, `tenants/${tenant.id}/auditLogs/${crypto.randomUUID()}`, {
            action: isLifetimePurchase ? 'LIFETIME_PURCHASE_INITIATED' : 'PAYMENT_SUBMITTED',
            details: `Submitted ${purchaseType.replace('_', ' ')} payment proof (${currency} ${expectedAmountMwk.toLocaleString()} via ${channel}, Ref: ${reference}). Status: Pending Verification.`,
            user: caller.email,
            userId: caller.uid,
            timestamp: nowMs,
          }, false).catch(() => {}),
        ]);

        return jsonResponse(request, env, {
          ok: true,
          txRef,
          status: 'PENDING_MANUAL',
          purchaseType,
          expectedAmountMwk,
          currency,
          pendingNotification: pendingNotif,
          legalAcceptanceIds,
        }, 201);
      }

      if (url.pathname === '/v1/billing/history' && request.method === 'GET') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const mine = (await fsQueryEquals<any>(
          env,
          'payments',
          [{ field: 'tenantId', value: String(caller.tenantId) }],
          500,
        )).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        return jsonResponse(request, env, { payments: mine });
      }

      // ── 10. Tenant Support Ticket Submission ────────────────────────────────
      if (url.pathname === '/v1/support/tickets' && request.method === 'POST') {
        const { caller } = await verifyLiveRequestSession(request, env, { requireTenant: true });
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        const input = await readJsonBody<{ subject: string; message: string; priority?: string }>(request);
        const ticketId = crypto.randomUUID();
        await fsSetDoc(env, `supportTickets/${ticketId}`, {
          tenantId: caller.tenantId,
          businessName: tenant?.businessName || '',
          userEmail: caller.email,
          subject: String(input.subject || 'Support Request').slice(0, 140),
          message: String(input.message || '').slice(0, 2000),
          priority: ['LOW', 'NORMAL', 'HIGH'].includes(input.priority || '') ? input.priority : 'NORMAL',
          status: 'OPEN',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }, false);
        return jsonResponse(request, env, { ok: true, ticketId }, 201);
      }

      // ── 10b. Privacy-Safe Client Error Telemetry ────────────────────────────
      if (url.pathname === '/v1/telemetry/client-error' && request.method === 'POST') {
        if (!checkRateLimit(`ip:telemetry:${clientIp}`, 15, 60)) {
          return jsonResponse(request, env, { ok: true });
        }
        const input = await readJsonBody<any>(request).catch(() => ({} as any));
        const allowedCategories = new Set([
          'RENDER_CRASH',
          'RUNTIME_ERROR',
          'SYNC_FAILURE',
          'AUTH_ERROR',
          'UPDATE_FAILURE',
        ]);
        const category = allowedCategories.has(String(input.category)) ? String(input.category) : 'RUNTIME_ERROR';
        const message = String(input.message || 'Unknown error')
          .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
          .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
          .replace(/\b\d{8,15}\b/g, '[NUM]')
          .slice(0, 240);
        const route = String(input.route || '/').replace(/[^a-zA-Z0-9/_-]/g, '').slice(0, 80);
        const appVersion = String(input.appVersion || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24);
        const tenantId = String(input.tenantId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

        await fsSetDoc(env, `clientErrorLogs/${crypto.randomUUID()}`, {
          category,
          message,
          route,
          appVersion,
          tenantId,
          createdAt: Date.now(),
        }, false);
        return jsonResponse(request, env, { ok: true }, 201);
      }

      // ── 11. Indelible Technologies Super Admin Console APIs (/v1/admin/*) ───
      if (url.pathname.startsWith('/v1/admin/')) {
        const { caller } = await verifyLiveRequestSession(request, env, { requireSuperAdmin: true });

        if (url.pathname === '/v1/admin/overview' && request.method === 'GET') {
          const [allTenants, payments, provLogs, tickets, packages, accountsDoc, lifetimeDoc, brandingDoc, profileDoc, rawNotifications, dailyBackupDoc] = await Promise.all([
            fsListAllDocs<TenantRecord>(env, 'tenants'),
            fsListAllDocs<any>(env, 'payments'),
            fsListAllDocs<any>(env, 'provisioningLogs', 500),
            fsListAllDocs<any>(env, 'supportTickets', 500),
            getAllPackages(env),
            fsGetDoc<Record<string, any>>(env, 'platformConfig/billingAccounts').catch(() => null),
            fsGetDoc<Partial<LifetimeLicenceConfig>>(env, 'platformConfig/lifetimeLicence').catch(() => null),
            fsGetDoc<{ logoUrl?: string; updatedAt?: number }>(env, 'platformConfig/branding').catch(() => null),
            fsGetDoc<{ name?: string; profilePic?: string; updatedAt?: number }>(env, `platformConfig/adminProfile_${caller.uid}`).catch(() => null),
            fsListAllDocs<any>(env, 'platformNotifications', 200).catch(() => []),
            fsGetDoc<Record<string, any>>(env, 'platformConfig/lastDailyBackup').catch(() => null),
          ]);

          const lifetimeConfig = normalizeLifetimeLicenceConfig(lifetimeDoc);
          const tenants = allTenants.filter((t) => !t.deletedAt).map((t) => ({
            ...t,
            licenceType: resolveTenantLicenceType(t),
            isLifetime: isLifetimeTenant(t),
          }));
          const deletedTenants = allTenants.filter((t) => Boolean(t.deletedAt));

          const pkgMap = new Map(packages.map((p) => [p.id, p]));
          let mrrMwk = 0;
          let lifetimeTenantsCount = 0;
          const statusCounts = { trial: 0, active: 0, grace: 0, suspended: 0 };
          for (const t of tenants) {
            statusCounts[t.subscriptionStatus] = (statusCounts[t.subscriptionStatus] || 0) + 1;
            if (isLifetimeTenant(t)) {
              lifetimeTenantsCount += 1;
              continue; // Lifetime licences are one-time purchases, excluded from recurring MRR
            }
            if (t.subscriptionStatus === 'active' || t.subscriptionStatus === 'grace') {
              const pkg = pkgMap.get(t.packageId);
              if (pkg) {
                const eff = getEffectivePackagePrices(pkg);
                mrrMwk += t.billingCycle === 'annual' ? Math.round(eff.annualPriceMwk / 12) : eff.monthlyPriceMwk;
              }
            }
          }

          const verifiedRevenueMwk = payments
            .filter((p) => p.status === 'VERIFIED')
            .reduce((sum, p) => sum + Number(p.paidAmountMwk || p.expectedAmountMwk || 0), 0);
          const lifetimeRevenueMwk = payments
            .filter((p) => p.status === 'VERIFIED' && resolvePaymentPurchaseType(p) === 'LIFETIME_LICENCE')
            .reduce((sum, p) => sum + Number(p.paidAmountMwk || p.expectedAmountMwk || 0), 0);

          const sortedNotifications = rawNotifications
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
            .slice(0, 50);

          return jsonResponse(request, env, {
            kpis: {
              totalTenants: tenants.length,
              deletedTenants: deletedTenants.length,
              ...statusCounts,
              lifetimeTenants: lifetimeTenantsCount,
              mrrMwk,
              arrMwk: mrrMwk * 12,
              verifiedRevenueMwk,
              lifetimeRevenueMwk,
              pendingManualPayments: payments.filter((p) => p.status === 'PENDING_MANUAL').length,
              pendingLifetimePayments: payments.filter(
                (p) => p.status === 'PENDING_MANUAL' && resolvePaymentPurchaseType(p) === 'LIFETIME_LICENCE',
              ).length,
              failedProvisions: provLogs.filter((l) => l.status === 'FAILED').length,
              openSupportTickets: tickets.filter((t) => t.status !== 'RESOLVED').length,
              unreadNotifications: sortedNotifications.filter((n) => n.read !== true).length,
            },
            notifications: sortedNotifications,
            tenants: tenants.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
            deletedTenants: deletedTenants.sort((a, b) => Number(b.deletedAt || 0) - Number(a.deletedAt || 0)),
            payments: payments
              .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
              .slice(0, 200)
              .map(({ proofImage, ...rest }) => ({
                ...rest,
                purchaseType: resolvePaymentPurchaseType(rest),
                currency: String(rest.currency || 'MWK'),
                hasProofImage: Boolean(proofImage),
              })),
            lifetimeConfig,
            emailConfigured: isResendEmailConfigured(env),
            provisioningLogs: provLogs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 50),
            supportTickets: tickets.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 100),
            packages,
            billingAccounts: buildBillingAccountsList(env, accountsDoc),
            branding: {
              logoUrl: String(brandingDoc?.logoUrl || ''),
              updatedAt: Number(brandingDoc?.updatedAt || 0),
            },
            dailyBackupStatus: dailyBackupDoc
              ? {
                  backupDateCat: String(dailyBackupDoc.backupDateCat || ''),
                  lastSuccessAt: Number(dailyBackupDoc.lastSuccessAt || 0),
                  lastAttemptAt: Number(dailyBackupDoc.lastAttemptAt || 0),
                  tenantCount: Number(dailyBackupDoc.tenantCount || 0),
                  totalDocs: Number(dailyBackupDoc.totalDocs || 0),
                  status: String(dailyBackupDoc.status || ''),
                  source: String(dailyBackupDoc.source || ''),
                  error: String(dailyBackupDoc.error || ''),
                }
              : null,
            adminProfile: {
              uid: caller.uid,
              email: caller.email,
              name: String(profileDoc?.name || caller.email.split('@')[0] || 'Super Admin'),
              profilePic: String(profileDoc?.profilePic || ''),
            },
            billingAccountsConfig: {
              airtelNumber: String(accountsDoc?.airtelNumber ?? env.AIRTEL_MONEY_NUMBER ?? ''),
              airtelName: String(accountsDoc?.airtelName ?? env.AIRTEL_MONEY_NAME ?? 'Indelible Technologies'),
              mpambaNumber: String(accountsDoc?.mpambaNumber ?? env.TNM_MPAMBA_NUMBER ?? ''),
              mpambaName: String(accountsDoc?.mpambaName ?? env.TNM_MPAMBA_NAME ?? 'Indelible Technologies'),
              nbsAccountNumber: String(accountsDoc?.nbsAccountNumber ?? env.NBS_BANK_ACCOUNT ?? ''),
              nbsAccountName: String(accountsDoc?.nbsAccountName ?? env.NBS_BANK_NAME ?? 'Indelible Technologies'),
              nbmAccountNumber: String(accountsDoc?.nbmAccountNumber ?? env.NBM_BANK_ACCOUNT ?? ''),
              nbmAccountName: String(accountsDoc?.nbmAccountName ?? env.NBM_BANK_NAME ?? 'Indelible Technologies'),
            },
          });
        }

        if (url.pathname === '/v1/admin/analytics' && request.method === 'GET') {
          const nowMs = Date.now();
          const [allTenants, payments, provLogs] = await Promise.all([
            fsListAllDocs<TenantRecord>(env, 'tenants'),
            fsListAllDocs<any>(env, 'payments'),
            fsListAllDocs<any>(env, 'provisioningLogs', 500),
          ]);
          const tenants = allTenants.filter((t) => !t.deletedAt);

          const dailyMap = new Map<string, { date: string; label: string; signups: number; verifiedPaymentsMwk: number }>();
          for (let i = 6; i >= 0; i--) {
            const d = new Date(nowMs - i * 24 * 60 * 60 * 1000);
            const key = d.toISOString().slice(0, 10);
            const label = d.toLocaleDateString('en-US', { weekday: 'short' });
            dailyMap.set(key, { date: key, label, signups: 0, verifiedPaymentsMwk: 0 });
          }
          for (const t of tenants) {
            const key = new Date(Number(t.createdAt || 0)).toISOString().slice(0, 10);
            const row = dailyMap.get(key);
            if (row) row.signups += 1;
          }
          for (const p of payments) {
            if (p.status !== 'VERIFIED') continue;
            const key = new Date(Number(p.verifiedAt || p.updatedAt || p.createdAt || 0)).toISOString().slice(0, 10);
            const row = dailyMap.get(key);
            if (row) row.verifiedPaymentsMwk += Number(p.paidAmountMwk || p.expectedAmountMwk || 0);
          }

          const packageBreakdown = (['basic', 'professional', 'enterprise'] as PackageId[]).map((pid) => ({
            packageId: pid,
            label: pid.charAt(0).toUpperCase() + pid.slice(1),
            total: tenants.filter((t) => t.packageId === pid).length,
            active: tenants.filter((t) => t.packageId === pid && (t.subscriptionStatus === 'active' || t.subscriptionStatus === 'grace')).length,
            trial: tenants.filter((t) => t.packageId === pid && t.subscriptionStatus === 'trial').length,
            locked: tenants.filter((t) => t.packageId === pid && t.subscriptionStatus === 'suspended').length,
          }));

          const totalProvisionLogs = provLogs.length;
          const successProvisionLogs = provLogs.filter((l) => l.status !== 'FAILED').length;
          const provisioningSuccessRate =
            totalProvisionLogs > 0 ? Math.round((successProvisionLogs / totalProvisionLogs) * 100) : 100;

          return jsonResponse(request, env, {
            generatedAt: nowMs,
            totalTenantsCount: tenants.length,
            provisioningSuccessRate,
            packageBreakdown,
            dailyTrend: Array.from(dailyMap.values()),
          });
        }

        if (url.pathname.match(/^\/v1\/admin\/payments\/[^/]+\/proof$/) && request.method === 'GET') {
          const txRef = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
          if (!txRef) return jsonResponse(request, env, { error: 'Payment reference required.' }, 400);
          const payment = await fsGetDoc<{ proofImage?: string }>(env, `payments/${txRef}`);
          if (!payment) return jsonResponse(request, env, { error: 'Payment not found.' }, 404);
          return jsonResponse(request, env, {
            txRef,
            proofImage: String(payment.proofImage || ''),
          });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+$/) && request.method === 'PATCH') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '');
          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);
          if (tenant.deletedAt) {
            return jsonResponse(request, env, { error: 'Restore this business from Trash before editing it.' }, 400);
          }

          const input = await readJsonBody<any>(request);
          const updates: Record<string, unknown> = { updatedAt: Date.now() };
          const tenantIsLifetime = isLifetimeTenant(tenant);
          if (['trial', 'active', 'grace', 'suspended'].includes(input.subscriptionStatus)) {
            updates.subscriptionStatus = input.subscriptionStatus;
          }
          if (['basic', 'professional', 'enterprise'].includes(input.packageId)) {
            const pkg = await getPackageConfig(env, input.packageId as PackageId);
            updates.packageId = pkg.id;
            updates.entitlements = pkg.entitlements;
          }
          if (typeof input.extendDays === 'number' && input.extendDays > 0 && !tenantIsLifetime) {
            const addMs = input.extendDays * 24 * 60 * 60 * 1000;
            const currentBase = Math.max(Date.now(), tenant.currentPeriodEnd || tenant.trialEndsAt || 0);
            const nextEnd = currentBase + addMs;
            updates.currentPeriodEnd = nextEnd;
            updates.trialEndsAt = nextEnd;
            updates.graceEndsAt = nextEnd + 5 * 24 * 60 * 60 * 1000;
            if (!updates.subscriptionStatus && tenant.subscriptionStatus === 'suspended') {
              updates.subscriptionStatus = 'active';
            }
          }
          if (updates.subscriptionStatus === 'suspended') {
            const customReason = typeof input.suspensionReason === 'string' ? input.suspensionReason.trim().slice(0, 300) : '';
            updates.suspensionReason =
              customReason ||
              (tenantIsLifetime
                ? 'This Lifetime workspace was suspended by an administrator.'
                : 'Your subscription period has ended. Please pay and upload your payment proof to continue using MsikaFlo.');
            updates.suspendedAt = Date.now();
          } else if (
            updates.subscriptionStatus === 'active' ||
            updates.subscriptionStatus === 'trial' ||
            updates.subscriptionStatus === 'grace'
          ) {
            updates.suspensionReason = '';
            updates.suspendedAt = null;
            if (tenantIsLifetime && updates.subscriptionStatus !== 'active') {
              // Preserve lifetime activation when unlocking a suspended lifetime tenant
              updates.subscriptionStatus = 'active';
            }
            if (tenantIsLifetime) {
              updates.licenceType = 'lifetime';
              updates.isLifetime = true;
              updates.billingCycle = 'lifetime';
              updates.currentPeriodEnd = 0;
              updates.graceEndsAt = 0;
            }
          }

          await fsSetDoc(env, `tenants/${tenantId}`, updates);
          if (updates.subscriptionStatus === 'suspended' && tenant.subscriptionStatus !== 'suspended') {
            await notifySuperAdminsOfSuspension(
              env,
              tenant,
              String(updates.suspensionReason || 'Suspended by administrator.'),
              'MANUAL_ADMIN',
            );
          }
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: tenantIsLifetime && updates.subscriptionStatus === 'suspended'
              ? 'LIFETIME_LICENCE_SUSPENDED'
              : 'ADMIN_TENANT_UPDATE',
            tenantId,
            updates,
            timestamp: Date.now(),
          }, false);
          if (tenantIsLifetime && updates.subscriptionStatus === 'suspended') {
            await fsSetDoc(env, `tenants/${tenantId}/auditLogs/${crypto.randomUUID()}`, {
              action: 'LIFETIME_LICENCE_SUSPENDED',
              details: `Workspace suspended by administrator ${caller.email}: ${updates.suspensionReason}`,
              user: caller.email,
              timestamp: Date.now(),
            }, false);
          }

          return jsonResponse(request, env, { ok: true });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+\/lifetime\/grant$/) && request.method === 'POST') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);
          if (tenant.deletedAt) {
            return jsonResponse(request, env, { error: 'Restore this business from Trash before granting a Lifetime Licence.' }, 400);
          }

          const input = await readJsonBody<{ reason?: string; packageId?: PackageId; paymentRef?: string; amountPaid?: number; currency?: string }>(request);
          const reason = String(input.reason || '').trim().slice(0, 500);
          if (reason.length < 5) {
            return jsonResponse(request, env, { error: 'A clear administrative reason (at least 5 characters) is required to grant a Lifetime Licence.' }, 400);
          }

          const lifetimeConfig = await getLifetimeLicenceConfig(env);
          const targetPkgId: PackageId = ['basic', 'professional', 'enterprise'].includes(String(input.packageId || ''))
            ? (input.packageId as PackageId)
            : lifetimeConfig.packageId;
          const pkg = await getPackageConfig(env, targetPkgId);
          const nowMs = Date.now();
          const manualRef = String(input.paymentRef || `MANUAL-LT-${nowMs}`).trim().slice(0, 80);
          const verifiedAmount = Number(input.amountPaid ?? 0);
          const currency = String(input.currency || lifetimeConfig.currency || 'MWK').trim().toUpperCase().slice(0, 8);

          await fsSetDoc(env, `tenants/${tenantId}`, {
            packageId: pkg.id,
            billingCycle: 'lifetime',
            licenceType: 'lifetime',
            isLifetime: true,
            subscriptionStatus: 'active',
            suspensionReason: '',
            suspendedAt: null,
            currentPeriodEnd: 0,
            graceEndsAt: 0,
            entitlements: pkg.entitlements,
            lifetimeActivatedAt: nowMs,
            lifetimePaymentRef: manualRef,
            lifetimeGatewayRef: manualRef,
            lifetimeAmountPaid: verifiedAmount,
            lifetimeCurrency: currency,
            lifetimeChannel: 'MANUAL_ADMIN_GRANT',
            lifetimeVerifiedBy: caller.email,
            lifetimeVerifiedAt: nowMs,
            lifetimeManualReason: reason,
            lifetimeRevokedAt: null,
            lifetimeRevokedBy: '',
            lifetimeRevokeReason: '',
            updatedAt: nowMs,
          });

          await Promise.all([
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'MANUAL_LIFETIME_LICENCE_GRANTED',
              tenantId,
              businessName: tenant.businessName,
              packageId: pkg.id,
              reason,
              paymentRef: manualRef,
              amountPaid: verifiedAmount,
              currency,
              timestamp: nowMs,
            }, false),
            fsSetDoc(env, `tenants/${tenantId}/auditLogs/${crypto.randomUUID()}`, {
              action: 'MANUAL_LIFETIME_LICENCE_GRANTED',
              details: `Lifetime Licence manually granted by ${caller.email}. Reason: ${reason}`,
              user: caller.email,
              timestamp: nowMs,
            }, false),
          ]);

          return jsonResponse(request, env, { ok: true, tenantId, licenceType: 'lifetime', lifetimeActivatedAt: nowMs });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+\/lifetime\/revoke$/) && request.method === 'POST') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);
          if (!isLifetimeTenant(tenant)) {
            return jsonResponse(request, env, { error: 'This tenant does not hold an active Lifetime Licence.' }, 400);
          }

          const input = await readJsonBody<{ reason?: string; confirmKeyword?: string; nextStatus?: 'suspended' | 'trial'; trialDays?: number }>(request);
          const reason = String(input.reason || '').trim().slice(0, 500);
          if (reason.length < 5) {
            return jsonResponse(request, env, { error: 'A clear reason (at least 5 characters) is required to revoke a Lifetime Licence.' }, 400);
          }
          if (String(input.confirmKeyword || '').trim().toUpperCase() !== 'REVOKE') {
            return jsonResponse(request, env, { error: 'Type REVOKE to confirm revoking this Lifetime Licence.' }, 400);
          }

          const nowMs = Date.now();
          const nextStatus: SubscriptionStatus = input.nextStatus === 'trial' ? 'trial' : 'suspended';
          const trialDays = Math.min(90, Math.max(1, Number(input.trialDays || 7)));
          const nextTrialEnd = nextStatus === 'trial' ? nowMs + trialDays * 24 * 60 * 60 * 1000 : 0;

          await fsSetDoc(env, `tenants/${tenantId}`, {
            isLifetime: false,
            licenceType: nextStatus === 'trial' ? 'trial' : 'monthly',
            billingCycle: 'monthly',
            subscriptionStatus: nextStatus,
            suspensionReason: nextStatus === 'suspended' ? `Lifetime Licence revoked: ${reason}` : '',
            suspendedAt: nextStatus === 'suspended' ? nowMs : null,
            trialEndsAt: nextTrialEnd || tenant.trialEndsAt || nowMs,
            currentPeriodEnd: nextTrialEnd,
            graceEndsAt: nextTrialEnd,
            lifetimeRevokedAt: nowMs,
            lifetimeRevokedBy: caller.email,
            lifetimeRevokeReason: reason,
            updatedAt: nowMs,
          });

          await Promise.all([
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'LIFETIME_LICENCE_REVOKED',
              tenantId,
              businessName: tenant.businessName,
              reason,
              nextStatus,
              timestamp: nowMs,
            }, false),
            fsSetDoc(env, `tenants/${tenantId}/auditLogs/${crypto.randomUUID()}`, {
              action: 'LIFETIME_LICENCE_REVOKED',
              details: `Lifetime Licence revoked by ${caller.email}. Reason: ${reason}`,
              user: caller.email,
              timestamp: nowMs,
            }, false),
          ]);

          return jsonResponse(request, env, { ok: true, tenantId, nextStatus });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+\/export$/) && request.method === 'GET') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
          if (!tenantId) return jsonResponse(request, env, { error: 'Tenant ID is required.' }, 400);

          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);

          const backupPayload = await buildTenantBackupSnapshot(env, tenant, caller.email, true);
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_TENANT_EXPORTED',
            tenantId,
            businessName: tenant.businessName,
            timestamp: backupPayload.exportedAt,
          }, false).catch(() => {});

          const headers = corsHeaders(request, env);
          headers.set('content-type', 'application/json; charset=utf-8');
          headers.set('cache-control', 'no-store');
          const dateTag = new Date(backupPayload.exportedAt).toISOString().slice(0, 10);
          const safeSlug = slugify(tenant.slug || tenant.businessName || tenantId);
          headers.set('content-disposition', `attachment; filename="msikaflo-backup-${safeSlug}-${dateTag}.json"`);
          return new Response(JSON.stringify(backupPayload, null, 2), { status: 200, headers });
        }

        if (url.pathname === '/v1/admin/tenants/restore-backup' && request.method === 'POST') {
          const input = await readJsonBody<{ backup?: Record<string, any>; overwrite?: boolean }>(request, 6 * 1024 * 1024);
          const rawBackup = (input.backup && typeof input.backup === 'object' ? input.backup : input) as Record<string, any>;
          const { backupTenantId, collections, subcollections } = normalizeBackupCollections(rawBackup);

          const tenantObj = rawBackup.tenant && typeof rawBackup.tenant === 'object'
            ? (rawBackup.tenant as Partial<TenantRecord>)
            : null;
          const tenantId = String(backupTenantId || tenantObj?.id || '').trim();
          if (!tenantId || tenantId === 'legacy') {
            return jsonResponse(request, env, { error: 'Backup does not contain a valid tenant ID.' }, 400);
          }

          const existingTenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (existingTenant && !existingTenant.deletedAt && input.overwrite !== true) {
            return jsonResponse(
              request,
              env,
              {
                error: `Business "${existingTenant.businessName}" is currently active. Enable overwrite confirmation to restore over it.`,
                requiresOverwrite: true,
              },
              409,
            );
          }

          const nowMs = Date.now();
          const superEmails = new Set(
            String(env.SUPER_ADMIN_EMAILS || '')
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean),
          );

          const uidMap = new Map<string, string>();
          const tempPasswords: Array<{ email: string; tempPassword: string; role: string }> = [];
          const usersList = Array.isArray(collections.users) ? collections.users : [];
          const preparedUsers: Array<{ u: any; email: string; role: UserRole; isSuper: boolean; existingUid: string }> = [];

          for (const u of usersList) {
            const email = String(u?.email || '').trim().toLowerCase();
            if (!email) continue;
            const role = (['ADMIN', 'MANAGER', 'CASHIER'].includes(u.role) ? u.role : 'CASHIER') as UserRole;
            // Tenant backups must NEVER escalate restored accounts to Super Admin
            const isSuper = false;
            const existingAuth = await adminLookupAuthByEmail(env, email);
            if (existingAuth?.customAttributes) {
              try {
                const existingClaims = JSON.parse(existingAuth.customAttributes) as Record<string, unknown>;
                const existingTenantId = typeof existingClaims?.tenantId === 'string' ? existingClaims.tenantId.trim() : '';
                if (existingTenantId && existingTenantId !== tenantId) {
                  return jsonResponse(
                    request,
                    env,
                    {
                      error: `Cannot restore user "${email}": it already belongs to another active business workspace (${existingTenantId}).`,
                    },
                    409,
                  );
                }
              } catch {
                // Ignore malformed legacy customAttributes JSON
              }
            }
            preparedUsers.push({ u, email, role, isSuper, existingUid: existingAuth?.localId || '' });
          }

          for (const { u, email, role, isSuper, existingUid } of preparedUsers) {
            let uid = existingUid;
            if (!uid) {
              const tempPw = `MsikaFlo#${crypto.randomUUID().slice(0, 8)}`;
              uid = await adminCreateAuthUser(env, {
                email,
                password: tempPw,
                displayName: String(u.name || email.split('@')[0]),
              });
              tempPasswords.push({ email, tempPassword: tempPw, role });
            } else {
              await adminUpdateUserPasswordAndState(env, uid, { disableUser: false }).catch(() => {});
            }

            await adminSetCustomClaims(env, uid, {
              tenantId,
              role,
              isSuperAdmin: isSuper,
            });
            if (u.id) uidMap.set(String(u.id), uid);
          }

          const writes: Array<{ docPath: string; data: Record<string, unknown> }> = [];
          const allowedSet = new Set<string>(TENANT_SUBCOLLECTIONS);

          for (const [col, docs] of Object.entries(collections)) {
            if (!allowedSet.has(col) || !Array.isArray(docs)) continue;
            for (const doc of docs) {
              if (!doc || typeof doc !== 'object') continue;
              const docId = String(doc.id || '').trim();
              if (!docId || docId.includes('/')) continue;
              const { id: _ignored, ...rest } = doc;
              if (col === 'users') {
                const mappedUid = uidMap.get(docId) || docId;
                const email = String(rest.email || '').trim().toLowerCase();
                const hasTemp = tempPasswords.some((tp) => tp.email === email);
                writes.push({
                  docPath: `tenants/${tenantId}/users/${mappedUid}`,
                  data: {
                    ...rest,
                    isActive: rest.isActive !== false,
                    isSuspended: false,
                    ...(hasTemp ? { requiresPasswordChange: true } : {}),
                  },
                });
              } else if (col === 'passwordRequests') {
                const reqData = { ...rest };
                if (typeof reqData.userId === 'string' && uidMap.has(reqData.userId)) {
                  reqData.userId = uidMap.get(reqData.userId);
                }
                writes.push({ docPath: `tenants/${tenantId}/${col}/${docId}`, data: reqData });
              } else {
                writes.push({ docPath: `tenants/${tenantId}/${col}/${docId}`, data: rest });
              }
            }
          }

          for (const [oldUid, heldList] of Object.entries(subcollections.heldCarts || {})) {
            const targetUid = uidMap.get(oldUid) || oldUid;
            for (const item of heldList || []) {
              const docId = String(item?.id || '').trim();
              if (!docId) continue;
              const { id: _ignored, ...rest } = item;
              writes.push({ docPath: `tenants/${tenantId}/users/${targetUid}/heldCarts/${docId}`, data: rest });
            }
          }
          for (const [empId, advList] of Object.entries(subcollections.advanceHistory || {})) {
            for (const item of advList || []) {
              const docId = String(item?.id || '').trim();
              if (!docId) continue;
              const { id: _ignored, ...rest } = item;
              writes.push({ docPath: `tenants/${tenantId}/employees/${empId}/advanceHistory/${docId}`, data: rest });
            }
          }
          for (const [empId, salList] of Object.entries(subcollections.salaryHistory || {})) {
            for (const item of salList || []) {
              const docId = String(item?.id || '').trim();
              if (!docId) continue;
              const { id: _ignored, ...rest } = item;
              writes.push({ docPath: `tenants/${tenantId}/employees/${empId}/salaryHistory/${docId}`, data: rest });
            }
          }

          const baseTenant = tenantObj || existingTenant || ({} as Partial<TenantRecord>);
          const businessName = String(
            baseTenant.businessName || rawBackup.businessName || (collections.settings?.[0]?.companyName) || tenantId,
          ).trim();
          const slug = String(baseTenant.slug || slugify(businessName)).toLowerCase();
          const prevStatus = baseTenant.previousSubscriptionStatus;
          const restoredStatus: SubscriptionStatus =
            prevStatus && ['trial', 'active', 'grace'].includes(prevStatus)
              ? prevStatus
              : baseTenant.subscriptionStatus && baseTenant.subscriptionStatus !== 'suspended'
                ? baseTenant.subscriptionStatus
                : 'active';

          const defaultPkg = DEFAULT_PACKAGES[(baseTenant.packageId as PackageId) || 'basic'] || DEFAULT_PACKAGES.basic;
          const restoredTenantRecord: Record<string, unknown> = {
            ...baseTenant,
            id: tenantId,
            businessName,
            slug,
            businessCategory: baseTenant.businessCategory || 'Retail & General',
            country: baseTenant.country || 'Malawi',
            city: baseTenant.city || 'Blantyre',
            phone: baseTenant.phone || String(collections.settings?.[0]?.phone || ''),
            ownerUid: (baseTenant.ownerUid && uidMap.get(String(baseTenant.ownerUid))) || baseTenant.ownerUid || '',
            ownerName: baseTenant.ownerName || 'Owner',
            ownerEmail: baseTenant.ownerEmail || String(collections.settings?.[0]?.email || ''),
            packageId: baseTenant.packageId || 'basic',
            billingCycle: baseTenant.billingCycle || 'monthly',
            subscriptionStatus: restoredStatus,
            trialEndsAt: Number(baseTenant.trialEndsAt || nowMs + 14 * 24 * 60 * 60 * 1000),
            currentPeriodStart: Number(baseTenant.currentPeriodStart || nowMs),
            currentPeriodEnd: Number(baseTenant.currentPeriodEnd || nowMs + 30 * 24 * 60 * 60 * 1000),
            graceEndsAt: Number(baseTenant.graceEndsAt || nowMs + 35 * 24 * 60 * 60 * 1000),
            entitlements: baseTenant.entitlements || defaultPkg.entitlements,
            userCount: usersList.length || Number(baseTenant.userCount || 1),
            branchCount: (collections.branches || []).length || Number(baseTenant.branchCount || 1),
            productCount: (collections.products || []).length || Number(baseTenant.productCount || 0),
            deletedAt: null,
            deletedBy: '',
            deleteReason: '',
            previousSubscriptionStatus: null,
            suspensionReason: '',
            suspendedAt: null,
            createdAt: Number(baseTenant.createdAt || nowMs),
            updatedAt: nowMs,
          };

          await fsSetDoc(env, `tenants/${tenantId}`, restoredTenantRecord, false);
          if (slug) {
            const slugData = (rawBackup.storeSlug && typeof rawBackup.storeSlug === 'object')
              ? (() => {
                  const { id: _sid, ...sRest } = rawBackup.storeSlug as Record<string, unknown>;
                  return { ...sRest, tenantId, businessName };
                })()
              : { tenantId, businessName, createdAt: nowMs };
            await fsSetDoc(env, `storeSlugs/${slug}`, slugData, false);
          }

          const restoredDocs = await fsBatchWriteChunked(env, writes);

          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_TENANT_RESTORED_FROM_BACKUP',
            tenantId,
            businessName,
            restoredDocs,
            tempPasswordCount: tempPasswords.length,
            timestamp: nowMs,
          }, false);

          return jsonResponse(request, env, {
            ok: true,
            tenantId,
            businessName,
            restoredDocs,
            tempPasswords,
          });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+\/restore$/) && request.method === 'POST') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
          if (!tenantId) return jsonResponse(request, env, { error: 'Tenant ID is required.' }, 400);

          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);
          if (!tenant.deletedAt) {
            return jsonResponse(request, env, { error: 'This business is not in Trash.' }, 400);
          }

          const nowMs = Date.now();
          const prevStatus = tenant.previousSubscriptionStatus;
          const restoredStatus: SubscriptionStatus =
            prevStatus && ['trial', 'active', 'grace'].includes(prevStatus) ? prevStatus : 'active';

          const tenantUsers = await fsListCollection<{ email?: string; role?: UserRole }>(env, `tenants/${tenantId}/users`, 300);
          const superEmails = new Set(
            String(env.SUPER_ADMIN_EMAILS || '')
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean),
          );

          let restoredUsers = 0;
          for (const u of tenantUsers) {
            const emailLower = String(u.email || '').trim().toLowerCase();
            if (!u.id || u.id === caller.uid || (emailLower && superEmails.has(emailLower))) continue;
            await adminUpdateUserPasswordAndState(env, u.id, { disableUser: false }).catch(() => {});
            await adminSetCustomClaims(env, u.id, {
              tenantId,
              role: u.role || 'CASHIER',
              isSuperAdmin: false,
            }).catch(() => {});
            restoredUsers += 1;
          }

          if (tenant.slug) {
            await fsSetDoc(env, `storeSlugs/${tenant.slug}`, {
              tenantId,
              businessName: tenant.businessName,
              createdAt: tenant.createdAt || nowMs,
            }, false).catch(() => {});
          }

          await fsSetDoc(env, `tenants/${tenantId}`, {
            subscriptionStatus: restoredStatus,
            deletedAt: null,
            deletedBy: '',
            deleteReason: '',
            previousSubscriptionStatus: null,
            suspensionReason: '',
            suspendedAt: null,
            updatedAt: nowMs,
          });

          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_TENANT_RESTORED',
            tenantId,
            businessName: tenant.businessName,
            ownerEmail: tenant.ownerEmail,
            restoredStatus,
            restoredUsers,
            timestamp: nowMs,
          }, false);

          return jsonResponse(request, env, { ok: true, restoredStatus, restoredUsers });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+$/) && request.method === 'DELETE') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
          if (!tenantId) return jsonResponse(request, env, { error: 'Tenant ID is required.' }, 400);

          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);

          const input = await readJsonBody<{ permanent?: boolean; confirmBusinessName?: string; reason?: string }>(request)
            .catch(() => ({} as { permanent?: boolean; confirmBusinessName?: string; reason?: string }));
          const isPermanent = Boolean(input.permanent) || url.searchParams.get('permanent') === 'true';

          const expectedName = String(tenant.businessName || '').trim().toLowerCase();
          const providedName = String(input.confirmBusinessName || '').trim().toLowerCase();
          if (!providedName || providedName !== expectedName) {
            return jsonResponse(
              request,
              env,
              { error: `Confirmation failed: type the exact business name "${tenant.businessName}" to confirm.` },
              400,
            );
          }

          const tenantUsers = await fsListCollection<{ email?: string }>(env, `tenants/${tenantId}/users`, 300);
          const superEmails = new Set(
            String(env.SUPER_ADMIN_EMAILS || '')
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean),
          );

          if (!isPermanent) {
            if (tenant.deletedAt) {
              return jsonResponse(request, env, { error: 'This business is already in Trash.' }, 400);
            }
            const nowMs = Date.now();
            const deleteReason = String(input.reason || '').trim().slice(0, 300) || 'Moved to Trash by Super Admin';
            let disabledAuthUsers = 0;
            for (const u of tenantUsers) {
              const emailLower = String(u.email || '').trim().toLowerCase();
              if (!u.id || u.id === caller.uid || (emailLower && superEmails.has(emailLower))) continue;
              await adminUpdateUserPasswordAndState(env, u.id, { disableUser: true, revokeTokens: true }).catch(() => {});
              disabledAuthUsers += 1;
            }

            await fsSetDoc(env, `tenants/${tenantId}`, {
              deletedAt: nowMs,
              deletedBy: caller.email,
              deleteReason,
              previousSubscriptionStatus: tenant.subscriptionStatus,
              subscriptionStatus: 'suspended',
              suspensionReason: deleteReason,
              suspendedAt: nowMs,
              updatedAt: nowMs,
            });

            await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'ADMIN_TENANT_TRASHED',
              tenantId,
              businessName: tenant.businessName,
              ownerEmail: tenant.ownerEmail,
              reason: deleteReason,
              disabledAuthUsers,
              timestamp: nowMs,
            }, false);

            return jsonResponse(request, env, { ok: true, mode: 'trashed', disabledAuthUsers });
          }

          if (!tenant.deletedAt) {
            return jsonResponse(
              request,
              env,
              { error: 'Move this business to Trash first before permanently deleting it.' },
              400,
            );
          }

          const tenantEmployees = await fsListCollection(env, `tenants/${tenantId}/employees`, 300);

          const subcollectionPaths: string[] = [];
          for (const u of tenantUsers) {
            const held = await fsListAllDocPaths(env, `tenants/${tenantId}/users/${u.id}/heldCarts`);
            subcollectionPaths.push(...held);
          }
          for (const emp of tenantEmployees) {
            const [adv, sal] = await Promise.all([
              fsListAllDocPaths(env, `tenants/${tenantId}/employees/${emp.id}/advanceHistory`),
              fsListAllDocPaths(env, `tenants/${tenantId}/employees/${emp.id}/salaryHistory`),
            ]);
            subcollectionPaths.push(...adv, ...sal);
          }

          const tenantDocPaths: string[] = [...subcollectionPaths];
          for (const col of TENANT_SUBCOLLECTIONS) {
            const paths = await fsListAllDocPaths(env, `tenants/${tenantId}/${col}`);
            tenantDocPaths.push(...paths);
          }

          const deletedDocs = await fsBatchDelete(env, tenantDocPaths);

          // Delete Firebase Auth users belonging strictly to this tenant (never Super Admins)
          let deletedAuthUsers = 0;
          for (const u of tenantUsers) {
            const emailLower = String(u.email || '').trim().toLowerCase();
            if (!u.id || u.id === caller.uid || (emailLower && superEmails.has(emailLower))) continue;
            await adminDeleteAuthUser(env, u.id).catch(() => {});
            deletedAuthUsers += 1;
          }

          // Delete slug reservation if pointing to this tenant
          if (tenant.slug) {
            const slugDoc = await fsGetDoc<{ tenantId?: string }>(env, `storeSlugs/${tenant.slug}`).catch(() => null);
            if (slugDoc?.tenantId === tenantId) {
              await fsDeleteDoc(env, `storeSlugs/${tenant.slug}`).catch(() => {});
            }
          }

          // Delete open/closed support tickets belonging to this tenant
          const tickets = await fsListCollection<{ tenantId?: string }>(env, 'supportTickets', 500).catch(() => []);
          const ticketPaths = tickets.filter((tk) => tk.tenantId === tenantId).map((tk) => `supportTickets/${tk.id}`);
          await fsBatchDelete(env, ticketPaths).catch(() => {});

          await fsDeleteDoc(env, `tenants/${tenantId}`);

          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_TENANT_DELETED',
            tenantId,
            businessName: tenant.businessName,
            ownerEmail: tenant.ownerEmail,
            deletedDocs,
            deletedAuthUsers,
            timestamp: Date.now(),
          }, false);

          return jsonResponse(request, env, { ok: true, mode: 'permanent', deletedDocs, deletedAuthUsers });
        }

        if (url.pathname.match(/^\/v1\/admin\/payments\/[^/]+\/review$/) && request.method === 'POST') {
          const txRef = decodeURIComponent(url.pathname.split('/')[4] || '');
          const input = await readJsonBody<{ approve: boolean; reason?: string; verifiedAmount?: number }>(request);
          const paymentDoc = await fsGetDoc<any>(env, `payments/${txRef}`);
          if (!paymentDoc) return jsonResponse(request, env, { error: 'Payment not found.' }, 404);

          if (paymentDoc.status === 'VERIFIED') {
            return jsonResponse(request, env, { error: 'This payment has already been verified and activated.' }, 409);
          }

          if (!input.approve) {
            const reason = String(input.reason || '').trim().slice(0, 400);
            if (reason.length < 3) {
              return jsonResponse(request, env, { error: 'Please provide a rejection reason (at least 3 characters).' }, 400);
            }
            const nowMs = Date.now();
            await fsSetDoc(env, `payments/${txRef}`, {
              status: 'REJECTED',
              reviewedBy: caller.email,
              reviewedAt: nowMs,
              reviewNote: reason,
              updatedAt: nowMs,
            });
            const rejTenant = paymentDoc.tenantId
              ? await fsGetDoc<TenantRecord>(env, `tenants/${paymentDoc.tenantId}`).catch(() => null)
              : null;
            const rejBuilt = paymentDoc.tenantId
              ? buildRejectedPaymentNotification({
                  txRef,
                  tenantId: paymentDoc.tenantId,
                  businessName: String(paymentDoc.businessName || rejTenant?.businessName || 'Customer'),
                  reason,
                  paymentReference: String(paymentDoc.gatewayReference || txRef),
                  nowMs,
                })
              : null;
            await Promise.all([
              rejBuilt ? writeTenantNotification(env, { ...rejBuilt.notification, emailSent: isResendEmailConfigured(env) }, true) : Promise.resolve(),
              rejBuilt && rejTenant?.ownerEmail
                ? sendEmailIfConfigured(env, rejTenant.ownerEmail, rejBuilt.emailSubject, rejBuilt.emailHtml)
                : Promise.resolve(),
              fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
                actor: caller.email,
                action: 'ADMIN_PAYMENT_REJECTED',
                txRef,
                tenantId: paymentDoc.tenantId,
                purchaseType: resolvePaymentPurchaseType(paymentDoc),
                reason,
                timestamp: nowMs,
              }, false),
              paymentDoc.tenantId
                ? fsSetDoc(env, `tenants/${paymentDoc.tenantId}/auditLogs/${crypto.randomUUID()}`, {
                    action: 'PAYMENT_REJECTED',
                    details: `Payment submission (${txRef}) rejected by ${caller.email}: ${reason}`,
                    user: caller.email,
                    timestamp: nowMs,
                  }, false)
                : Promise.resolve(),
            ]);
            return jsonResponse(request, env, { ok: true, status: 'REJECTED', reason });
          }

          const amountToVerify =
            typeof input.verifiedAmount === 'number' && Number.isFinite(input.verifiedAmount) && input.verifiedAmount > 0
              ? input.verifiedAmount
              : Number(paymentDoc.paidAmountMwk || paymentDoc.expectedAmountMwk || 0);

          const res = await applyVerifiedPayment(env, txRef, {
            verified: true,
            provider: 'external_manual',
            status: 'success',
            amount: amountToVerify,
            currency: String(paymentDoc.currency || 'MWK'),
            channel: paymentDoc.channel || 'AIRTEL_MONEY',
            gatewayReference: paymentDoc.gatewayReference || txRef,
            verifiedBy: caller.email,
          });
          if (!res.activated) {
            return jsonResponse(request, env, { error: res.reason || 'Payment verification failed.' }, 409);
          }
          return jsonResponse(request, env, { ok: true, ...res });
        }

        if (url.pathname === '/v1/admin/lifetime-config' && request.method === 'PUT') {
          const input = await readJsonBody<Partial<LifetimeLicenceConfig>>(request);
          const price = Number(input.price);
          if (!Number.isFinite(price) || price <= 0) {
            return jsonResponse(request, env, { error: 'Lifetime Licence price must be a positive number.' }, 400);
          }
          const currency = String(input.currency || 'MWK').trim().toUpperCase().slice(0, 8) || 'MWK';
          const packageId: PackageId = ['basic', 'professional', 'enterprise'].includes(String(input.packageId || ''))
            ? (input.packageId as PackageId)
            : 'enterprise';
          const paymentInstructions = String(input.paymentInstructions || '').trim().slice(0, 1200);
          const updatedAt = Date.now();

          const savedConfig: LifetimeLicenceConfig = {
            enabled: input.enabled !== false,
            price: Math.round(price),
            currency,
            packageId,
            paymentInstructions,
            updatedBy: caller.email,
            updatedAt,
          };

          await fsSetDoc(env, 'platformConfig/lifetimeLicence', { ...savedConfig }, false);
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_LIFETIME_CONFIG_UPDATED',
            config: savedConfig,
            timestamp: updatedAt,
          }, false);

          return jsonResponse(request, env, { ok: true, lifetimeConfig: savedConfig });
        }

        if (url.pathname === '/v1/admin/billing-accounts' && request.method === 'PUT') {
          const input = await readJsonBody<Record<string, string>>(request);
          const updatedAt = Date.now();
          const savedConfig = {
            airtelNumber: String(input.airtelNumber || '').trim(),
            airtelName: String(input.airtelName || 'Indelible Technologies').trim() || 'Indelible Technologies',
            mpambaNumber: String(input.mpambaNumber || '').trim(),
            mpambaName: String(input.mpambaName || 'Indelible Technologies').trim() || 'Indelible Technologies',
            nbsAccountNumber: String(input.nbsAccountNumber || '').trim(),
            nbsAccountName: String(input.nbsAccountName || 'Indelible Technologies').trim() || 'Indelible Technologies',
            nbmAccountNumber: String(input.nbmAccountNumber || '').trim(),
            nbmAccountName: String(input.nbmAccountName || 'Indelible Technologies').trim() || 'Indelible Technologies',
            updatedBy: caller.email,
            updatedAt,
          };
          await fsSetDoc(env, 'platformConfig/billingAccounts', savedConfig, false);
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_BILLING_ACCOUNTS_UPDATE',
            timestamp: updatedAt,
          }, false);
          return jsonResponse(request, env, {
            ok: true,
            billingAccountsConfig: savedConfig,
            billingAccounts: buildBillingAccountsList(env, savedConfig),
          });
        }

        if (url.pathname === '/v1/admin/branding' && request.method === 'PUT') {
          const input = await readJsonBody<{ logoUrl?: string }>(request);
          const logoUrl = String(input.logoUrl || '').trim();
          if (logoUrl) {
            const isValidUrl = logoUrl.startsWith('data:image/') || logoUrl.startsWith('https://');
            if (!isValidUrl) {
              return jsonResponse(request, env, { error: 'Logo must be a valid image upload or HTTPS URL.' }, 400);
            }
            if (logoUrl.length > 480000) {
              return jsonResponse(request, env, { error: 'Logo payload too large. Please use a smaller image.' }, 400);
            }
          }
          const updatedAt = Date.now();
          await fsSetDoc(env, 'platformConfig/branding', {
            logoUrl,
            updatedBy: caller.email,
            updatedAt,
          }, false);
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_BRANDING_UPDATE',
            hasLogo: !!logoUrl,
            timestamp: updatedAt,
          }, false);
          return jsonResponse(request, env, { ok: true, logoUrl, updatedAt });
        }

        if (url.pathname === '/v1/admin/profile' && request.method === 'PUT') {
          const input = await readJsonBody<{ name?: string; profilePic?: string }>(request);
          const existing = await fsGetDoc<{ name?: string; profilePic?: string }>(env, `platformConfig/adminProfile_${caller.uid}`).catch(() => null);
          const nextName = input.name !== undefined ? String(input.name).trim() : (existing?.name || caller.email.split('@')[0] || 'Super Admin');
          const nextPic = input.profilePic !== undefined ? String(input.profilePic).trim() : (existing?.profilePic || '');
          if (nextPic && !nextPic.startsWith('data:image/') && !nextPic.startsWith('https://')) {
            return jsonResponse(request, env, { error: 'Profile photo must be a valid image.' }, 400);
          }
          if (nextPic.length > 450000) {
            return jsonResponse(request, env, { error: 'Profile photo too large.' }, 400);
          }
          const updatedAt = Date.now();
          await fsSetDoc(env, `platformConfig/adminProfile_${caller.uid}`, {
            uid: caller.uid,
            email: caller.email,
            name: nextName || 'Super Admin',
            profilePic: nextPic,
            updatedAt,
          }, false);
          return jsonResponse(request, env, { ok: true, name: nextName || 'Super Admin', profilePic: nextPic });
        }

        if (url.pathname.match(/^\/v1\/admin\/packages\/(basic|professional|enterprise)$/) && request.method === 'PUT') {
          const pkgId = url.pathname.split('/')[4] as PackageId;
          const input = await readJsonBody<Partial<SubscriptionPackage>>(request);
          const existing = await getPackageConfig(env, pkgId);
          const monthlyPriceMwk = Math.round(Number(input.monthlyPriceMwk ?? existing.monthlyPriceMwk));
          const annualPriceMwk = Math.round(Number(input.annualPriceMwk ?? existing.annualPriceMwk));
          const trialDays = Math.round(Number(input.trialDays ?? existing.trialDays));

          if (!Number.isFinite(monthlyPriceMwk) || monthlyPriceMwk < 100) {
            return jsonResponse(request, env, { error: 'Monthly price must be at least MK 100.' }, 400);
          }
          if (!Number.isFinite(annualPriceMwk) || annualPriceMwk < 100) {
            return jsonResponse(request, env, { error: 'Annual price must be at least MK 100.' }, 400);
          }
          if (!Number.isFinite(trialDays) || trialDays < 1 || trialDays > 90) {
            return jsonResponse(request, env, { error: 'Trial days must be between 1 and 90.' }, 400);
          }

          const rawEnt = { ...existing.entitlements, ...(input.entitlements || {}) };
          const entitlements = {
            ...rawEnt,
            maxBranches: Math.max(1, Math.round(Number(rawEnt.maxBranches || existing.entitlements.maxBranches))),
            maxUsers: Math.max(1, Math.round(Number(rawEnt.maxUsers || existing.entitlements.maxUsers))),
            maxProducts: Math.max(10, Math.round(Number(rawEnt.maxProducts || existing.entitlements.maxProducts))),
            maxEmployees: Math.max(1, Math.round(Number(rawEnt.maxEmployees || existing.entitlements.maxEmployees))),
          };

          const promoIn = input.promotion;
          const promoEnabled = Boolean(promoIn?.enabled);
          const promoMonthly = Math.max(0, Math.round(Number(promoIn?.promoMonthlyPriceMwk || 0)));
          const promoAnnual = Math.max(0, Math.round(Number(promoIn?.promoAnnualPriceMwk || 0)));
          const discountPercent = Math.min(95, Math.max(0, Math.round(Number(promoIn?.discountPercent || 0))));
          const promoLabel = String(promoIn?.label || '').trim().slice(0, 40);
          const endsAt = typeof promoIn?.endsAt === 'number' && promoIn.endsAt > 0 ? promoIn.endsAt : null;

          if (promoEnabled) {
            if (promoMonthly > 0 && promoMonthly >= monthlyPriceMwk) {
              return jsonResponse(request, env, { error: 'Promotional monthly price must be lower than regular monthly price.' }, 400);
            }
            if (promoAnnual > 0 && promoAnnual >= annualPriceMwk) {
              return jsonResponse(request, env, { error: 'Promotional annual price must be lower than regular annual price.' }, 400);
            }
            if (promoMonthly <= 0 && promoAnnual <= 0) {
              return jsonResponse(request, env, { error: 'Enter a discounted promotional monthly or annual price.' }, 400);
            }
          }

          const updatedAt = Date.now();
          const savedPackage: SubscriptionPackage & { updatedAt: number; updatedBy: string } = {
            id: pkgId,
            name: String(input.name ?? existing.name).trim().slice(0, 40) || existing.name,
            tagline: String(input.tagline ?? existing.tagline).trim().slice(0, 160),
            monthlyPriceMwk,
            annualPriceMwk,
            trialDays,
            isActive: input.isActive !== undefined ? Boolean(input.isActive) : existing.isActive,
            entitlements,
            promotion: {
              enabled: promoEnabled,
              label: promoLabel || (discountPercent > 0 ? `${discountPercent}% OFF` : 'Special Promo'),
              discountPercent,
              promoMonthlyPriceMwk: promoMonthly,
              promoAnnualPriceMwk: promoAnnual,
              endsAt,
            },
            updatedAt,
            updatedBy: caller.email,
          };

          await fsSetDoc(env, `packages/${pkgId}`, savedPackage as unknown as Record<string, unknown>, false);
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_PACKAGE_UPDATE',
            packageId: pkgId,
            promoEnabled,
            monthlyPriceMwk,
            promoMonthlyPriceMwk: promoMonthly,
            timestamp: updatedAt,
          }, false);
          return jsonResponse(request, env, { ok: true, package: savedPackage });
        }

        if (url.pathname === '/v1/admin/push-token' && request.method === 'POST') {
          const input = await readJsonBody<{ token?: string }>(request);
          const token = String(input.token || '').trim();
          if (!token) return jsonResponse(request, env, { error: 'FCM token is required.' }, 400);
          const existing = await fsGetDoc<{ tokens?: string[] }>(env, 'platformConfig/adminPushTokens').catch(() => null);
          const current = Array.isArray(existing?.tokens) ? existing.tokens.filter(Boolean) : [];
          const nextTokens = Array.from(new Set([token, ...current])).slice(0, 25);
          await fsSetDoc(env, 'platformConfig/adminPushTokens', {
            tokens: nextTokens,
            updatedAt: Date.now(),
          }, false);
          return jsonResponse(request, env, { ok: true, count: nextTokens.length });
        }

        if (url.pathname === '/v1/admin/notifications/read' && request.method === 'POST') {
          const input = await readJsonBody<{ id?: string; all?: boolean }>(request).catch(() => ({} as any));
          if (input.id) {
            await fsSetDoc(env, `platformNotifications/${String(input.id)}`, { read: true, readAt: Date.now() });
          } else {
            const allNotifs = await fsListAllDocs<any>(env, 'platformNotifications', 200).catch(() => []);
            const unread = allNotifs.filter((n) => n.read !== true);
            if (unread.length > 0) {
              await fsBatchWrite(
                env,
                unread.map((n) => ({
                  docPath: `platformNotifications/${n.id}`,
                  data: { read: true, readAt: Date.now() },
                })),
              );
            }
          }
          return jsonResponse(request, env, { ok: true });
        }

        if (url.pathname === '/v1/admin/legal/overview' && request.method === 'GET') {
          const [legalBundle, acceptances, allTenants] = await Promise.all([
            getAllEffectiveLegalDocuments(() => fsListAllDocs<LegalDocumentRecord>(env, 'legalDocuments')),
            fsListAllDocs<LegalAcceptanceRecord>(env, 'legalAcceptances', 500).catch(() => []),
            fsListAllDocs<TenantRecord>(env, 'tenants', 500).catch(() => []),
          ]);
          const versionsEntries = await Promise.all(
            legalBundle.docs.map(async (doc) => {
              const vers = await fsListAllDocs<LegalDocumentVersionRecord>(
                env,
                `legalDocuments/${doc.id}/versions`,
                50,
              ).catch(() => []);
              return [
                doc.id,
                vers.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)),
              ] as const;
            }),
          );
          const versionsByDoc: Record<string, LegalDocumentVersionRecord[]> = Object.fromEntries(versionsEntries);

          const activeTenants = allTenants.filter((t) => !t.deletedAt);
          const latestTenantDocAcc = new Map<string, LegalAcceptanceRecord>();
          for (const rec of acceptances) {
            const key = `${rec.tenantId}:${rec.documentId}`;
            const prev = latestTenantDocAcc.get(key);
            if (!prev || Number(rec.acceptedAt || 0) > Number(prev.acceptedAt || 0)) {
              latestTenantDocAcc.set(key, rec);
            }
          }
          const tenantsRequiringReacceptance = activeTenants
            .map((t) => {
              const pendingDocs = legalBundle.docs
                .filter((d) => d.status === 'PUBLISHED' && d.requiresReacceptance)
                .filter((d) => {
                  const acc = latestTenantDocAcc.get(`${t.id}:${d.id}`);
                  return !acc || acc.documentVersion !== d.version || acc.documentHash !== d.documentHash;
                })
                .map((d) => ({ id: d.id, title: d.title, version: d.version }));
              return { tenantId: t.id, businessName: t.businessName, ownerEmail: t.ownerEmail, pendingDocs };
            })
            .filter((row) => row.pendingDocs.length > 0);

          return jsonResponse(request, env, {
            documents: legalBundle.docs,
            versionsByDoc,
            acceptances: acceptances.sort((a, b) => Number(b.acceptedAt || 0) - Number(a.acceptedAt || 0)).slice(0, 300),
            tenantsRequiringReacceptance,
          });
        }

        if (url.pathname.match(/^\/v1\/admin\/legal\/documents\/[^/]+\/draft$/) && request.method === 'PUT') {
          const docKey = decodeURIComponent(url.pathname.split('/')[5] || '') as LegalDocumentKey;
          if (!ALL_LEGAL_DOCUMENT_KEYS.includes(docKey)) {
            return jsonResponse(request, env, { error: 'Invalid legal document identifier.' }, 400);
          }
          const input = await readJsonBody<{
            title?: string;
            version?: string;
            effectiveDate?: string;
            content?: string;
            requiresReacceptance?: boolean;
          }>(request);
          const existing = await fsGetDoc<LegalDocumentRecord>(env, `legalDocuments/${docKey}`).catch(() => null);
          const fallback = DEFAULT_LEGAL_DRAFTS[docKey];
          const draftContent = String(input.content ?? existing?.draftContent ?? existing?.content ?? fallback.content).trim();
          if (draftContent.length < 20) {
            return jsonResponse(request, env, { error: 'Legal document content is too short.' }, 400);
          }
          const draftVersion = String(input.version ?? existing?.draftVersion ?? fallback.version).trim().slice(0, 32) || '1.0-draft';
          const draftEffectiveDate = String(input.effectiveDate ?? existing?.draftEffectiveDate ?? fallback.effectiveDate).trim().slice(0, 80);
          const title = String(input.title ?? existing?.title ?? fallback.title).trim().slice(0, 120) || fallback.title;
          const nowMs = Date.now();

          await fsSetDoc(env, `legalDocuments/${docKey}`, {
            id: docKey,
            title,
            ...(existing?.status === 'PUBLISHED' ? {} : { status: 'DRAFT' }),
            draftVersion,
            draftEffectiveDate,
            draftContent,
            draftUpdatedAt: nowMs,
            draftUpdatedBy: caller.email,
            requiresReacceptance: input.requiresReacceptance !== undefined ? Boolean(input.requiresReacceptance) : Boolean(existing?.requiresReacceptance),
            createdBy: existing?.createdBy || caller.email,
            updatedAt: nowMs,
          });
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_LEGAL_DRAFT_SAVED',
            documentId: docKey,
            draftVersion,
            timestamp: nowMs,
          }, false);
          const refreshed = await buildLegalDocumentRecord(
            docKey,
            await fsGetDoc<LegalDocumentRecord>(env, `legalDocuments/${docKey}`),
          );
          return jsonResponse(request, env, { ok: true, document: refreshed });
        }

        if (url.pathname.match(/^\/v1\/admin\/legal\/documents\/[^/]+\/publish$/) && request.method === 'POST') {
          const docKey = decodeURIComponent(url.pathname.split('/')[5] || '') as LegalDocumentKey;
          if (!ALL_LEGAL_DOCUMENT_KEYS.includes(docKey)) {
            return jsonResponse(request, env, { error: 'Invalid legal document identifier.' }, 400);
          }
          const input = await readJsonBody<{
            version?: string;
            effectiveDate?: string;
            content?: string;
            requiresReacceptance?: boolean;
            notifyCustomers?: boolean;
          }>(request).catch(() => ({} as any));

          const existing = await fsGetDoc<LegalDocumentRecord>(env, `legalDocuments/${docKey}`).catch(() => null);
          const fallback = DEFAULT_LEGAL_DRAFTS[docKey];
          const title = String(existing?.title || fallback.title);
          const content = String(input.content ?? existing?.draftContent ?? existing?.content ?? fallback.content).trim();
          const version = String(input.version ?? existing?.draftVersion ?? '1.0').trim().slice(0, 32);
          const effectiveDate = String(input.effectiveDate ?? existing?.draftEffectiveDate ?? new Date().toISOString().slice(0, 10)).trim().slice(0, 80);
          if (!version || version.toLowerCase().includes('review') && !content.includes('Effective')) {
            // Allow publishing once version is explicit; warn only if empty
          }
          if (content.length < 30 || !version) {
            return jsonResponse(request, env, { error: 'Document version and complete legal text are required to publish.' }, 400);
          }

          const nowMs = Date.now();
          const versionId = `v_${version.replace(/[^a-zA-Z0-9._-]/g, '_')}_${nowMs}`;
          const documentHash = await sha256Text(`${docKey}|${version}|${effectiveDate}|${content}`);
          const requiresReacceptance = Boolean(input.requiresReacceptance);

          // Mark previously published immutable version as SUPERSEDED
          if (existing?.publishedVersionId) {
            await fsSetDoc(env, `legalDocuments/${docKey}/versions/${existing.publishedVersionId}`, {
              status: 'SUPERSEDED',
            }).catch(() => {});
          }

          const versionSnapshot: LegalDocumentVersionRecord = {
            versionId,
            documentId: docKey,
            title,
            version,
            effectiveDate,
            publishedAt: nowMs,
            content,
            documentHash,
            status: 'PUBLISHED',
            createdBy: caller.email,
            createdAt: nowMs,
            requiresReacceptance,
          };

          await Promise.all([
            fsSetDoc(env, `legalDocuments/${docKey}/versions/${versionId}`, { ...versionSnapshot }, false),
            fsSetDoc(env, `legalDocuments/${docKey}`, {
              id: docKey,
              title,
              version,
              effectiveDate,
              publishedAt: nowMs,
              status: 'PUBLISHED',
              content,
              documentHash,
              publishedVersionId: versionId,
              requiresReacceptance,
              draftVersion: version,
              draftEffectiveDate: effectiveDate,
              draftContent: content,
              draftUpdatedAt: nowMs,
              draftUpdatedBy: caller.email,
              createdBy: existing?.createdBy || caller.email,
              updatedAt: nowMs,
            }, false),
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'ADMIN_LEGAL_DOCUMENT_PUBLISHED',
              documentId: docKey,
              version,
              versionId,
              effectiveDate,
              requiresReacceptance,
              timestamp: nowMs,
            }, false),
          ]);

          let notifiedCount = 0;
          if (input.notifyCustomers || requiresReacceptance) {
            const allTenants = await fsListAllDocs<TenantRecord>(env, 'tenants', 500).catch(() => []);
            const activeTenants = allTenants.filter((t) => !t.deletedAt && t.subscriptionStatus !== 'suspended');
            const notifWrites = activeTenants.map((t) => ({
              docPath: `tenants/${t.id}/notifications/legal_${docKey}_${versionId}`,
              data: {
                id: `legal_${docKey}_${versionId}`,
                tenantId: t.id,
                type: requiresReacceptance ? 'LEGAL_REACCEPTANCE_REQUIRED' : 'LEGAL_DOCUMENT_PUBLISHED',
                category: 'LEGAL',
                title: requiresReacceptance
                  ? `Action Required: Updated ${title} (${version})`
                  : `Updated Legal Document: ${title} (${version})`,
                headline: requiresReacceptance ? 'Legal Re-Acceptance Required' : 'Policy Update Notice',
                message: requiresReacceptance
                  ? `Indelible Technologies published ${title} v${version} (effective ${effectiveDate}). Please review and confirm acceptance to keep your legal records current.`
                  : `Indelible Technologies published ${title} v${version} (effective ${effectiveDate}).`,
                documentId: docKey,
                documentVersion: version,
                actionUrl: '/billing',
                actionLabel: requiresReacceptance ? 'Review & Accept Terms' : 'View Legal Update',
                read: false,
                readAt: null,
                createdAt: nowMs,
              },
              createOnly: true,
            }));
            if (notifWrites.length > 0) {
              await fsBatchWriteChunked(env, notifWrites).catch(() => {});
              notifiedCount = notifWrites.length;
            }
          }

          return jsonResponse(request, env, { ok: true, versionId, version, notifiedCount });
        }

        if (url.pathname.match(/^\/v1\/admin\/legal\/documents\/[^/]+\/archive$/) && request.method === 'POST') {
          const docKey = decodeURIComponent(url.pathname.split('/')[5] || '') as LegalDocumentKey;
          if (!ALL_LEGAL_DOCUMENT_KEYS.includes(docKey)) {
            return jsonResponse(request, env, { error: 'Invalid legal document identifier.' }, 400);
          }
          const nowMs = Date.now();
          await fsSetDoc(env, `legalDocuments/${docKey}`, {
            status: 'ARCHIVED',
            requiresReacceptance: false,
            updatedAt: nowMs,
          });
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_LEGAL_DOCUMENT_ARCHIVED',
            documentId: docKey,
            timestamp: nowMs,
          }, false);
          return jsonResponse(request, env, { ok: true });
        }

        if (url.pathname.match(/^\/v1\/admin\/support\/[^/]+$/) && request.method === 'PATCH') {
          const ticketId = decodeURIComponent(url.pathname.split('/')[4] || '');
          const input = await readJsonBody<{ status: string; adminReply?: string }>(request);
          await fsSetDoc(env, `supportTickets/${ticketId}`, {
            status: input.status || 'RESOLVED',
            ...(input.adminReply ? { adminReply: input.adminReply } : {}),
            updatedAt: Date.now(),
          });
          return jsonResponse(request, env, { ok: true });
        }

        // ── 11b. Super Admin Security Intelligence & Containment Center ──────
        if (url.pathname === '/v1/admin/security/overview' && request.method === 'GET') {
          const [rawIncidents, rawBlocks, rawQueue, dailyBackupDoc] = await Promise.all([
            fsListAllDocs<SecurityIncidentRecord>(env, 'securityIncidents', 250).catch(() => []),
            fsListAllDocs<any>(env, 'securityBlocks', 150).catch(() => []),
            fsListAllDocs<any>(env, 'securityAlertQueue', 100).catch(() => []),
            fsGetDoc<Record<string, any>>(env, 'platformConfig/lastDailyBackup').catch(() => null),
          ]);
          const nowMs = Date.now();
          const incidents = rawIncidents.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0, 150);
          const blocks = rawBlocks
            .map((b) => ({
              ...b,
              active: !b.released && Number(b.expiresAt || 0) > nowMs,
            }))
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
            .slice(0, 100);
          const alertQueue = rawQueue
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
            .slice(0, 50);

          return jsonResponse(request, env, {
            kpis: {
              totalIncidents: incidents.length,
              openIncidents: incidents.filter((i) => !i.resolved).length,
              criticalOpen: incidents.filter((i) => !i.resolved && i.severity === 'CRITICAL').length,
              highOpen: incidents.filter((i) => !i.resolved && i.severity === 'HIGH').length,
              activeBlocks: blocks.filter((b) => b.active).length,
              failedAlertsPending: alertQueue.filter((q) => q.status === 'PENDING' || q.status === 'EXHAUSTED').length,
            },
            incidents,
            blocks,
            alertQueue,
            backupStatus: dailyBackupDoc || null,
          });
        }

        if (url.pathname.match(/^\/v1\/admin\/security\/incidents\/[^/]+\/resolve$/) && request.method === 'POST') {
          const incidentId = decodeURIComponent(url.pathname.split('/')[5] || '').replace(/[^a-zA-Z0-9_-]/g, '');
          if (!incidentId) return jsonResponse(request, env, { error: 'Incident ID required.' }, 400);
          const existing = await fsGetDoc<SecurityIncidentRecord>(env, `securityIncidents/${incidentId}`);
          if (!existing) return jsonResponse(request, env, { error: 'Security incident not found.' }, 404);
          const input = await readJsonBody<{ note?: string }>(request).catch(() => ({ note: '' }));
          const nowMs = Date.now();
          await Promise.all([
            fsSetDoc(env, `securityIncidents/${incidentId}`, {
              resolved: true,
              resolvedAt: nowMs,
              resolvedBy: caller.email,
              resolutionNote: String(input.note || 'Reviewed and resolved by Super Admin').slice(0, 400),
            }),
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'ADMIN_SECURITY_INCIDENT_RESOLVED',
              incidentId,
              timestamp: nowMs,
            }, false),
          ]);
          return jsonResponse(request, env, { ok: true, incidentId });
        }

        if (url.pathname.match(/^\/v1\/admin\/security\/blocks\/[^/]+\/release$/) && request.method === 'POST') {
          const blockId = decodeURIComponent(url.pathname.split('/')[5] || '').replace(/[^a-zA-Z0-9_-]/g, '');
          if (!blockId) return jsonResponse(request, env, { error: 'Block ID required.' }, 400);
          const existing = await fsGetDoc<any>(env, `securityBlocks/${blockId}`);
          if (!existing) return jsonResponse(request, env, { error: 'Containment block not found.' }, 404);
          const input = await readJsonBody<{ note?: string }>(request).catch(() => ({ note: '' }));
          const nowMs = Date.now();
          await Promise.all([
            fsSetDoc(env, `securityBlocks/${blockId}`, {
              released: true,
              releasedAt: nowMs,
              releasedBy: caller.email,
              releaseNote: String(input.note || 'Manually released by Super Admin').slice(0, 300),
            }),
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'ADMIN_SECURITY_BLOCK_RELEASED',
              blockId,
              scope: existing.scope,
              value: existing.value,
              timestamp: nowMs,
            }, false),
          ]);
          return jsonResponse(request, env, { ok: true, blockId });
        }

        if (url.pathname.match(/^\/v1\/admin\/security\/accounts\/[^/]+\/revoke$/) && request.method === 'POST') {
          const targetUid = decodeURIComponent(url.pathname.split('/')[5] || '').trim();
          if (!targetUid) return jsonResponse(request, env, { error: 'User UID required.' }, 400);
          const input = await readJsonBody<{ disableUser?: boolean; reason?: string }>(request).catch(() => ({
            disableUser: false,
            reason: '',
          }));
          await adminUpdateUserPasswordAndState(env, targetUid, {
            revokeTokens: true,
            ...(typeof input.disableUser === 'boolean' ? { disableUser: input.disableUser } : {}),
          });
          const nowMs = Date.now();
          await Promise.all([
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'ADMIN_SECURITY_SESSION_REVOKED',
              targetUid,
              disabled: Boolean(input.disableUser),
              reason: String(input.reason || '').slice(0, 300),
              timestamp: nowMs,
            }, false),
            recordSecurityIncident(env, request, {
              caller,
              attemptedOperation: `Revoked sessions for UID ${targetUid}`,
              attackCategory: 'SESSION_HIJACKING',
              severity: 'MEDIUM',
              detectionMechanism: 'Super Admin manual containment',
              securityResponse: input.disableUser ? 'Revoked tokens + disabled account' : 'Revoked refresh tokens',
              outcome: 'CONTAINED',
              details: `Super Admin ${caller.email} revoked active sessions for ${targetUid}. ${String(input.reason || '').slice(0, 180)}`,
            }),
          ]);
          return jsonResponse(request, env, { ok: true, targetUid });
        }

        if (url.pathname === '/v1/admin/system-notices' && request.method === 'GET') {
          const requestedNoticeId = String(url.searchParams.get('noticeId') || '').replace(/[^a-zA-Z0-9_-]/g, '');
          const [activeRaw, allNotices] = await Promise.all([
            fsGetDoc<SystemUpdateNoticeRecord & { status: string }>(env, 'platformConfig/activeSystemNotice').catch(() => null),
            fsListAllDocs<SystemUpdateNoticeRecord>(env, 'systemNotices', 40).catch(() => []),
          ]);
          const notices = allNotices.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
          const activeNotice = activeRaw && activeRaw.status === 'ACTIVE' ? activeRaw : null;
          const inspectNoticeId = requestedNoticeId || activeNotice?.id || notices[0]?.id || '';
          const acknowledgements = inspectNoticeId
            ? (await fsListAllDocs<SystemNoticeAcknowledgementRecord>(
                env,
                `systemNotices/${inspectNoticeId}/acknowledgements`,
                250,
              ).catch(() => []))
                .sort((a, b) => Number(b.acknowledgedAt || 0) - Number(a.acknowledgedAt || 0))
            : [];
          return jsonResponse(request, env, {
            activeNotice,
            notices,
            inspectNoticeId,
            acknowledgements,
          });
        }

        if (url.pathname === '/v1/admin/system-notices' && request.method === 'POST') {
          const input = await readJsonBody<{
            title?: string;
            message?: string;
            scheduledStartAt?: number | string;
            durationMinutes?: number;
            durationLabel?: string;
            usabilityMode?: SystemUpdateUsabilityMode;
            severity?: SystemUpdateSeverity;
          }>(request);

          const title = String(input.title || '').trim().slice(0, 140);
          const message = String(input.message || '').trim().slice(0, 2000);
          if (title.length < 4 || message.length < 8) {
            return jsonResponse(request, env, { error: 'Notice title and update activity details are required.' }, 400);
          }

          const rawStart = input.scheduledStartAt;
          const parsedStart =
            typeof rawStart === 'number' && Number.isFinite(rawStart) && rawStart > 0
              ? rawStart
              : rawStart
                ? Date.parse(String(rawStart))
                : Date.now();
          const scheduledStartAt = Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : Date.now();
          const durationMinutes = Math.max(1, Math.min(24 * 60, Math.round(Number(input.durationMinutes) || 15)));
          const durationLabel =
            String(input.durationLabel || '').trim().slice(0, 60) ||
            (durationMinutes >= 60 && durationMinutes % 60 === 0
              ? `${durationMinutes / 60} hour${durationMinutes === 60 ? '' : 's'}`
              : `${durationMinutes} minutes`);

          const usabilityMode: SystemUpdateUsabilityMode =
            input.usabilityMode === 'BRIEF_PAUSE' || input.usabilityMode === 'MAINTENANCE_WINDOW'
              ? input.usabilityMode
              : 'CONTINUE_NORMALLY';
          const canContinueUsing = usabilityMode === 'CONTINUE_NORMALLY';
          const usabilityGuidance =
            usabilityMode === 'CONTINUE_NORMALLY'
              ? 'You can continue using MsikaFlo normally during this update. Your sales, stock, and customer records stay safe — do not stop serving customers.'
              : usabilityMode === 'BRIEF_PAUSE'
                ? 'A brief reconnection may occur during this window. Offline POS mode keeps recording sales automatically.'
                : 'Planned maintenance window: please wrap up active checkouts and avoid starting bulk exports or resets during this period.';

          const severity: SystemUpdateSeverity =
            input.severity === 'CRITICAL' || input.severity === 'MAINTENANCE'
              ? input.severity
              : 'INFO';

          const nowMs = Date.now();
          const noticeId = `upd_${nowMs}_${crypto.randomUUID().slice(0, 6)}`;
          const scheduledTimeLabel = formatMalawiTimestamp(scheduledStartAt);

          const notice: SystemUpdateNoticeRecord = {
            id: noticeId,
            title,
            message,
            scheduledStartAt,
            scheduledTimeLabel,
            durationMinutes,
            durationLabel,
            expiresAt: scheduledStartAt + durationMinutes * 60 * 1000,
            usabilityMode,
            canContinueUsing,
            usabilityGuidance,
            severity,
            status: 'ACTIVE',
            publishedBy: caller.email,
            createdAt: nowMs,
            updatedAt: nowMs,
            completedAt: null,
            completedBy: '',
            acknowledgedCount: 0,
          };

          await Promise.all([
            fsSetDoc(env, `systemNotices/${noticeId}`, notice as unknown as Record<string, unknown>, false),
            fsSetDoc(env, 'platformConfig/activeSystemNotice', notice as unknown as Record<string, unknown>, false),
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'ADMIN_SYSTEM_NOTICE_PUBLISHED',
              noticeId,
              title,
              scheduledStartAt,
              durationLabel,
              usabilityMode,
              timestamp: nowMs,
            }, false),
          ]);

          const allTenants = await fsListAllDocs<TenantRecord>(env, 'tenants', 300).catch(() => []);
          const activeTenants = allTenants.filter((t) => !t.deletedAt && t.subscriptionStatus !== 'suspended');
          if (activeTenants.length > 0) {
            const notifWrites = activeTenants.map((t) => ({
              docPath: `tenants/${t.id}/notifications/sys_upd_${noticeId}`,
              data: {
                id: `sys_upd_${noticeId}`,
                tenantId: t.id,
                type: 'SYSTEM_UPDATE_NOTICE',
                category: 'SYSTEM',
                title,
                headline: `${scheduledTimeLabel} • Duration: ${durationLabel} • ${canContinueUsing ? 'Continue working normally' : 'Maintenance window'}`,
                message: `${usabilityGuidance}\n\nScheduled Time: ${scheduledTimeLabel}\nDuration: ${durationLabel}\n\n${message}`,
                celebratory: false,
                actionUrl: '/pos',
                actionLabel: 'Back to Work',
                read: false,
                readAt: null,
                createdAt: nowMs,
                expiresAt: scheduledStartAt + durationMinutes * 60 * 1000,
              },
              createOnly: false,
            }));
            await fsBatchWriteChunked(env, notifWrites).catch(() => {});

            const pushTokens: string[] = [];
            await Promise.all(
              activeTenants.slice(0, 80).map(async (t) => {
                const staff = await fsListAllDocs<any>(env, `tenants/${t.id}/users`, 50).catch(() => []);
                for (const s of staff) {
                  if (Array.isArray(s.fcmTokens)) {
                    for (const tok of s.fcmTokens) {
                      if (typeof tok === 'string' && tok.trim()) pushTokens.push(tok.trim());
                    }
                  }
                }
              }),
            );
            if (pushTokens.length > 0) {
              await sendFcmMessages(env, Array.from(new Set(pushTokens)).slice(0, 300), {
                title: `MsikaFlo Update: ${title}`,
                body: `${scheduledTimeLabel} (${durationLabel}) — ${canContinueUsing ? 'Safe to continue using MsikaFlo normally.' : usabilityGuidance}`,
                url: '/',
                data: { noticeId, type: 'SYSTEM_UPDATE_NOTICE' },
              }).catch(() => {});
            }
          }

          return jsonResponse(request, env, { ok: true, notice, tenantsNotified: activeTenants.length }, 201);
        }

        const completeNoticeMatch = url.pathname.match(/^\/v1\/admin\/system-notices\/([^/]+)\/complete$/);
        if (completeNoticeMatch && request.method === 'POST') {
          const noticeId = decodeURIComponent(completeNoticeMatch[1] || '').replace(/[^a-zA-Z0-9_-]/g, '');
          if (!noticeId) return jsonResponse(request, env, { error: 'Notice ID required.' }, 400);
          const existing = await fsGetDoc<SystemUpdateNoticeRecord>(env, `systemNotices/${noticeId}`).catch(() => null);
          if (!existing) return jsonResponse(request, env, { error: 'System notice not found.' }, 404);
          const nowMs = Date.now();
          await Promise.all([
            fsSetDoc(env, `systemNotices/${noticeId}`, {
              status: 'COMPLETED',
              completedAt: nowMs,
              completedBy: caller.email,
              updatedAt: nowMs,
            }),
            fsSetDoc(
              env,
              'platformConfig/activeSystemNotice',
              {
                id: noticeId,
                status: 'COMPLETED',
                completedAt: nowMs,
                updatedAt: nowMs,
              },
              false,
            ),
            fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
              actor: caller.email,
              action: 'ADMIN_SYSTEM_NOTICE_COMPLETED',
              noticeId,
              timestamp: nowMs,
            }, false),
          ]);
          return jsonResponse(request, env, { ok: true, noticeId });
        }

        return jsonResponse(request, env, { error: 'Admin endpoint not found.' }, 404);
      }

      return jsonResponse(request, env, { error: 'Not found.' }, 404);
    } catch (err: any) {
      if (err instanceof HttpError) {
        return jsonResponse(request, env, { error: sanitizeClientError(err) }, err.status);
      }
      if (err instanceof UpstreamServiceError) {
        const msg =
          err.status === 429
            ? 'Server database capacity temporarily reached. Please retry in a moment.'
            : 'Database service is temporarily unavailable. Please retry shortly.';
        return jsonResponse(request, env, { error: msg, retryable: true }, err.status);
      }
      return jsonResponse(request, env, { error: sanitizeClientError(err, 'Unexpected server error.') }, 400);
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runDailySubscriptionLifecycle(env));
  },
};
