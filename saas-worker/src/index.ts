import {
  adminCreateAuthUser,
  adminDeleteAuthUser,
  adminSetCustomClaims,
  adminUpdateUserPasswordAndState,
  createFirebaseCustomToken,
  fsBatchDelete,
  fsBatchWrite,
  fsDeleteDoc,
  fsGetDoc,
  fsListAllDocPaths,
  fsListCollection,
  fsSetDoc,
  sendFcmMessages,
  verifyFirebaseIdToken,
} from './firebaseAdmin';
import { signOfflineLease } from './lease';
import { DEFAULT_PACKAGES, getTrialEntitlements } from './packages';
import {
  buildBillingAccountsList,
  computeNewPeriodEnd,
  expectedPackageAmountMwk,
  EXTERNAL_PAYMENT_CHANNELS,
} from './payments';
import type {
  BillingCycle,
  Env,
  PackageId,
  SubscriptionPackage,
  SubscriptionStatus,
  TenantRecord,
  UserRole,
} from './types';

type Json = Record<string, unknown>;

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
  return new Response(JSON.stringify(body), { status, headers });
}

async function readJsonBody<T = Json>(request: Request): Promise<T> {
  const raw = await request.json();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid JSON payload.');
  }
  return raw as T;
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

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getPackageConfig(env: Env, packageId: PackageId): Promise<SubscriptionPackage> {
  const doc = await fsGetDoc<SubscriptionPackage>(env, `packages/${packageId}`).catch(() => null);
  if (doc && doc.monthlyPriceMwk) return doc;
  return DEFAULT_PACKAGES[packageId];
}

async function getAllPackages(env: Env): Promise<SubscriptionPackage[]> {
  const stored = await fsListCollection<SubscriptionPackage>(env, 'packages').catch(() => []);
  const map = new Map<string, SubscriptionPackage>();
  for (const pkg of Object.values(DEFAULT_PACKAGES)) map.set(pkg.id, pkg);
  for (const pkg of stored) map.set(pkg.id, pkg);
  return ['basic', 'professional', 'enterprise'].map((id) => map.get(id)!).filter(Boolean);
}

async function sendEmailIfConfigured(env: Env, to: string, subject: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY || !to) return;
  try {
    await fetch('https://api.resend.com/emails', {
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
  } catch {
    // Non-blocking notification
  }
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
  },
): Promise<{ activated: boolean; alreadyProcessed?: boolean; reason?: string }> {
  const paymentDoc = await fsGetDoc<any>(env, `payments/${txRef}`);
  if (!paymentDoc) return { activated: false, reason: 'Payment reference not found.' };

  if (paymentDoc.status === 'VERIFIED') {
    return { activated: true, alreadyProcessed: true };
  }

  if (!verifyResult.verified) {
    await fsSetDoc(env, `payments/${txRef}`, {
      status: 'FAILED',
      gatewayStatus: verifyResult.status,
      updatedAt: Date.now(),
    });
    return { activated: false, reason: `Gateway status: ${verifyResult.status}` };
  }

  const expectedAmount = Number(paymentDoc.expectedAmountMwk || 0);
  if (verifyResult.currency !== 'MWK' || verifyResult.amount < expectedAmount) {
    await fsSetDoc(env, `payments/${txRef}`, {
      status: 'AMOUNT_MISMATCH',
      paidAmount: verifyResult.amount,
      paidCurrency: verifyResult.currency,
      updatedAt: Date.now(),
    });
    return { activated: false, reason: 'Payment currency or amount mismatch.' };
  }

  const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${paymentDoc.tenantId}`);
  if (!tenant) return { activated: false, reason: 'Tenant record not found.' };

  const pkg = await getPackageConfig(env, paymentDoc.packageId as PackageId);
  const nowMs = Date.now();
  const { startMs, endMs, graceEndsAt } = computeNewPeriodEnd(
    tenant.currentPeriodEnd || 0,
    paymentDoc.billingCycle as BillingCycle,
    nowMs,
  );

  await fsBatchWrite(env, [
    {
      docPath: `payments/${txRef}`,
      data: {
        status: 'VERIFIED',
        paidAmountMwk: verifyResult.amount,
        channel: verifyResult.channel || paymentDoc.provider,
        gatewayReference: verifyResult.gatewayReference || txRef,
        verifiedAt: nowMs,
        updatedAt: nowMs,
      },
    },
    {
      docPath: `tenants/${tenant.id}`,
      data: {
        packageId: pkg.id,
        billingCycle: paymentDoc.billingCycle,
        subscriptionStatus: 'active',
        currentPeriodStart: startMs,
        currentPeriodEnd: endMs,
        graceEndsAt,
        entitlements: pkg.entitlements,
        lastReminderDays: null,
        updatedAt: nowMs,
      },
    },
  ]);

  await sendEmailIfConfigured(
    env,
    tenant.ownerEmail,
    `MsikaFlo Subscription Activated — ${pkg.name}`,
    `<p>Hello ${tenant.ownerName},</p><p>Your payment of <strong>MWK ${verifyResult.amount.toLocaleString()}</strong> (Ref: <code>${txRef}</code>) has been verified. Your <strong>${pkg.name}</strong> plan for <strong>${tenant.businessName}</strong> is active until <strong>${new Date(endMs).toDateString()}</strong>.</p>`,
  );

  return { activated: true };
}

export async function runDailySubscriptionLifecycle(env: Env): Promise<{
  checked: number;
  movedToGrace: number;
  suspended: number;
  remindersSent: number;
}> {
  const tenants = await fsListCollection<TenantRecord>(env, 'tenants', 500);
  const nowMs = Date.now();
  const trialGraceDays = Number(env.TRIAL_GRACE_DAYS || 3);
  const paidGraceDays = Number(env.PAID_GRACE_DAYS || 5);

  let movedToGrace = 0;
  let suspended = 0;
  let remindersSent = 0;

  for (const tenant of tenants) {
    if (tenant.subscriptionStatus === 'suspended') continue;

    const periodEnd = tenant.subscriptionStatus === 'trial' ? tenant.trialEndsAt : tenant.currentPeriodEnd;
    const graceDays = tenant.subscriptionStatus === 'trial' ? trialGraceDays : paidGraceDays;
    const graceEnd = tenant.graceEndsAt || periodEnd + graceDays * 24 * 60 * 60 * 1000;

    if (nowMs >= graceEnd) {
      await fsSetDoc(env, `tenants/${tenant.id}`, {
        subscriptionStatus: 'suspended',
        updatedAt: nowMs,
      });
      suspended += 1;
      await sendEmailIfConfigured(
        env,
        tenant.ownerEmail,
        `MsikaFlo Account Suspended — ${tenant.businessName}`,
        `<p>Hello ${tenant.ownerName},</p><p>Your subscription grace period for <strong>${tenant.businessName}</strong> has ended. Please renew in MsikaFlo Billing to restore full access.</p>`,
      );
      continue;
    }

    if (nowMs >= periodEnd && tenant.subscriptionStatus !== 'grace') {
      await fsSetDoc(env, `tenants/${tenant.id}`, {
        subscriptionStatus: 'grace',
        graceEndsAt: graceEnd,
        updatedAt: nowMs,
      });
      movedToGrace += 1;
      await sendEmailIfConfigured(
        env,
        tenant.ownerEmail,
        `Action Required: MsikaFlo Subscription Expired (${graceDays}-Day Grace)`,
        `<p>Hello ${tenant.ownerName},</p><p>Your MsikaFlo plan for <strong>${tenant.businessName}</strong> has expired. You have ${graceDays} days of grace before suspension.</p>`,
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
      await sendEmailIfConfigured(
        env,
        tenant.ownerEmail,
        `MsikaFlo Renewal Reminder: ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Left`,
        `<p>Hello ${tenant.ownerName},</p><p>Your MsikaFlo subscription for <strong>${tenant.businessName}</strong> expires in <strong>${daysLeft} day(s)</strong>. Renew anytime from Settings &rarr; Billing.</p>`,
      );
    }
  }

  return { checked: tenants.length, movedToGrace, suspended, remindersSent };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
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
      return jsonResponse(request, env, { error: 'Origin not allowed.' }, 403);
    }

    try {
      // ── 1. Health ───────────────────────────────────────────────────────────
      if (url.pathname === '/health' && request.method === 'GET') {
        return jsonResponse(request, env, {
          ok: true,
          service: 'msikaflo-saas-api',
          projectId: env.FIREBASE_PROJECT_ID,
          r2Enabled: !!env.MEDIA_BUCKET,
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

      if (url.pathname === '/v1/packages' && request.method === 'GET') {
        const [packages, brandingDoc] = await Promise.all([
          getAllPackages(env),
          fsGetDoc<{ logoUrl?: string }>(env, 'platformConfig/branding').catch(() => null),
        ]);
        return jsonResponse(request, env, {
          packages: packages.filter((p) => p.isActive),
          platformLogoUrl: String(brandingDoc?.logoUrl || ''),
        });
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
        if (!tenant || tenant.subscriptionStatus === 'suspended' || !tenant.entitlements?.storefrontEnabled) {
          return new Response('Unavailable', { status: 403 });
        }

        const mediaDoc = await fsGetDoc<{ dataUrl?: string }>(env, `tenants/${tenant.id}/media/${assetId}`);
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
        if (!tenant || tenant.subscriptionStatus === 'suspended' || !tenant.entitlements?.storefrontEnabled) {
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

        // Strip costPrice and internal warehouse fields before returning to public visitors
        const publicProducts = rawProducts
          .filter((p) => !p.isEquipment)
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
            stationeryServicesEnabled: settingsDoc?.stationeryServicesEnabled !== false,
          },
          products: publicProducts,
          stationeryServices: rawServices.map((s) => ({
            id: s.id,
            serviceName: s.serviceName || '',
            sellingPrice: Number(s.sellingPrice) || 0,
            unit: s.unit || 'page',
          })),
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
        if (!tenant || tenant.subscriptionStatus === 'suspended') {
          return jsonResponse(request, env, { error: 'Storefront unavailable.' }, 403);
        }

        const payload = await readJsonBody<any>(request);
        const orderId = String(payload.orderId || `ORD-${Math.floor(100000 + Math.random() * 900000)}`);
        const docId = crypto.randomUUID();
        await fsSetDoc(env, `tenants/${tenant.id}/onlineOrders/${docId}`, {
          ...payload,
          orderId,
          status: 'PENDING',
          createdAt: Date.now(),
        }, false);

        // Notify tenant ADMIN/MANAGER users
        const users = await fsListCollection<any>(env, `tenants/${tenant.id}/users`, 100);
        const tokens: string[] = [];
        for (const u of users) {
          if ((u.role === 'ADMIN' || u.role === 'MANAGER') && u.isActive !== false && u.isSuspended !== true) {
            if (Array.isArray(u.fcmTokens)) tokens.push(...u.fcmTokens);
          }
        }
        await sendFcmMessages(env, tokens, {
          title: 'New Online Order',
          body: `Order #${orderId} - ${payload.currency || 'MWK'} ${Number(payload.total || 0).toLocaleString()}`,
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
        const body = await readJsonBody<any>(request);
        const today = String(body.date || new Date().toISOString().slice(0, 10));
        const dailyRef = `tenants/${slugDoc.tenantId}/storefrontAnalytics/${today}`;
        const existing = await fsGetDoc<any>(env, dailyRef);
        await fsSetDoc(env, dailyRef, {
          date: today,
          pageViews: (existing?.pageViews || 0) + (body.event === 'visit' ? 1 : 0),
          uniqueVisitors: (existing?.uniqueVisitors || 0) + (body.isUniqueToday ? 1 : 0),
          cartAdds: (existing?.cartAdds || 0) + (body.event === 'cart_add' ? 1 : 0),
          purchasesInitiated: (existing?.purchasesInitiated || 0) + (body.event === 'checkout' ? 1 : 0),
          revenuePotential: (existing?.revenuePotential || 0) + (Number(body.total) || 0),
          updatedAt: Date.now(),
        });
        return jsonResponse(request, env, { ok: true });
      }

      // ── 4. Self-Serve Tenant Registration & Provisioning ────────────────────
      if (url.pathname === '/v1/auth/register-tenant' && request.method === 'POST') {
        if (!checkRateLimit(`ip:reg_tenant:${clientIp}`, 5, 300)) {
          return jsonResponse(request, env, { error: 'Too many registration attempts. Please try again later.' }, 429);
        }
        const input = await readJsonBody<any>(request);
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
        if (!ownerEmail.includes('@')) return jsonResponse(request, env, { error: 'Valid email address is required.' }, 400);
        if (phone.length < 9) return jsonResponse(request, env, { error: 'Valid phone number is required.' }, 400);
        if (password.length < 8) return jsonResponse(request, env, { error: 'Password must be at least 8 characters.' }, 400);

        // Abuse guard: 1 free trial per phone number
        const phoneHash = await sha256Hex(phone);
        const existingTrial = await fsGetDoc(env, `trialPhones/${phoneHash}`);
        if (existingTrial) {
          return jsonResponse(request, env, {
            error: 'A business trial has already been registered with this phone number. Please sign in or contact Indelible Technologies.',
          }, 409);
        }

        const pkg = await getPackageConfig(env, packageId);
        const tenantId = `t_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        let slug = slugify(businessName);
        const slugConflict = await fsGetDoc(env, `storeSlugs/${slug}`);
        if (slugConflict) slug = `${slug}-${tenantId.slice(-4)}`;

        let uid = '';
        const logId = crypto.randomUUID();
        const nowMs = Date.now();
        const trialDays = Number(env.DEFAULT_TRIAL_DAYS || pkg.trialDays || 14);
        const trialEndsAt = nowMs + trialDays * 24 * 60 * 60 * 1000;
        const trialGraceDays = Number(env.TRIAL_GRACE_DAYS || 3);
        const graceEndsAt = trialEndsAt + trialGraceDays * 24 * 60 * 60 * 1000;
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
          ]);

          const customToken = await createFirebaseCustomToken(env, uid, {
            tenantId,
            role: 'ADMIN',
            isSuperAdmin: false,
          });
          const lease = await signOfflineLease(env, {
            tenantId,
            packageId,
            subscriptionStatus: 'trial',
            entitlements: trialEntitlements,
            graceEndsAt,
          });

          await sendEmailIfConfigured(
            env,
            ownerEmail,
            `Welcome to MsikaFlo — ${businessName}`,
            `<p>Hello ${ownerName},</p><p>Your 14-day free trial for <strong>${businessName}</strong> is ready! Your storefront link is <code>/s/${slug}</code>.</p>`,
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
        const user = await verifyFirebaseIdToken(request, env);
        if (!user.tenantId) return jsonResponse(request, env, { error: 'No tenant associated with account.' }, 403);
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${user.tenantId}`);
        if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);

        const lease = await signOfflineLease(env, {
          tenantId: tenant.id,
          packageId: tenant.packageId,
          subscriptionStatus: tenant.subscriptionStatus,
          entitlements: tenant.entitlements,
          graceEndsAt: tenant.graceEndsAt,
        });
        return jsonResponse(request, env, {
          tenant,
          offlineLease: lease.token,
          leasePayload: lease.payload,
        });
      }

      // ── 6. Tenant Staff Management (Server-Side Custom Claims & Limits) ─────
      if (url.pathname === '/v1/tenant/users' && request.method === 'POST') {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId || caller.role !== 'ADMIN') {
          return jsonResponse(request, env, { error: 'Only tenant administrators can add staff.' }, 403);
        }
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

        if (!name || !email.includes('@') || password.length < 6) {
          return jsonResponse(request, env, { error: 'Valid name, email, and password (min 6 chars) are required.' }, 400);
        }

        const uid = await adminCreateAuthUser(env, { email, password, displayName: name });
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

        return jsonResponse(request, env, { ok: true, uid }, 201);
      }

      if (url.pathname.match(/^\/v1\/tenant\/users\/[^/]+$/) && request.method === 'PATCH') {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId || caller.role !== 'ADMIN') {
          return jsonResponse(request, env, { error: 'Admin access required.' }, 403);
        }
        const targetUid = decodeURIComponent(url.pathname.split('/')[4] || '');
        const input = await readJsonBody<any>(request);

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
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId || caller.role !== 'ADMIN') {
          return jsonResponse(request, env, { error: 'Admin access required.' }, 403);
        }
        const targetUid = decodeURIComponent(url.pathname.split('/')[4] || '');
        const existingUser = await fsGetDoc(env, `tenants/${caller.tenantId}/users/${targetUid}`);
        if (!existingUser) return jsonResponse(request, env, { error: 'User not found in your business.' }, 404);
        const input = await readJsonBody<{ newPassword: string }>(request);
        if (!input.newPassword || input.newPassword.length < 6) {
          return jsonResponse(request, env, { error: 'Password must be at least 6 characters.' }, 400);
        }
        await adminUpdateUserPasswordAndState(env, targetUid, { password: input.newPassword, revokeTokens: true });
        await fsSetDoc(env, `tenants/${caller.tenantId}/users/${targetUid}`, { requiresPasswordChange: true });
        return jsonResponse(request, env, { ok: true });
      }

      if (url.pathname.match(/^\/v1\/tenant\/users\/[^/]+$/) && request.method === 'DELETE') {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId || caller.role !== 'ADMIN') {
          return jsonResponse(request, env, { error: 'Admin access required.' }, 403);
        }
        const targetUid = decodeURIComponent(url.pathname.split('/')[4] || '');
        if (targetUid === caller.uid) return jsonResponse(request, env, { error: 'Cannot delete yourself.' }, 400);
        await fsDeleteDoc(env, `tenants/${caller.tenantId}/users/${targetUid}`);
        await adminDeleteAuthUser(env, targetUid).catch(() => {});
        return jsonResponse(request, env, { ok: true });
      }

      // ── 7. Tenant-Scoped Push Notifications ─────────────────────────────────
      if (url.pathname === '/v1/notify' && request.method === 'POST') {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId) return jsonResponse(request, env, { error: 'Tenant context missing.' }, 403);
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
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId && !caller.isSuperAdmin) {
          return jsonResponse(request, env, { error: 'Tenant required.' }, 403);
        }
        const configDoc = await fsGetDoc<Record<string, any>>(env, 'platformConfig/billingAccounts').catch(() => null);
        return jsonResponse(request, env, {
          accounts: buildBillingAccountsList(env, configDoc),
        });
      }

      if (url.pathname === '/v1/billing/manual-payment' && request.method === 'POST') {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId || caller.role !== 'ADMIN') {
          return jsonResponse(request, env, { error: 'Only business administrators can submit payment proofs.' }, 403);
        }
        const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${caller.tenantId}`);
        if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);
        const input = await readJsonBody<any>(request);
        const packageId = (['basic', 'professional', 'enterprise'].includes(input.packageId) ? input.packageId : tenant.packageId) as PackageId;
        const billingCycle = (input.billingCycle === 'annual' ? 'annual' : 'monthly') as BillingCycle;
        const pkg = await getPackageConfig(env, packageId);
        const expectedAmountMwk = expectedPackageAmountMwk(pkg, billingCycle, packageId);
        const reference = String(input.reference || '').trim();
        const rawChannel = String(input.channel || 'AIRTEL_MONEY').trim().toUpperCase();
        const channel = EXTERNAL_PAYMENT_CHANNELS.includes(rawChannel as any) ? rawChannel : 'NBM_BANK';
        if (reference.length < 4) {
          return jsonResponse(request, env, { error: 'Valid Airtel Money, Mpamba, NBS, or NBM transaction reference is required.' }, 400);
        }

        const recentPayments = await fsListCollection<any>(env, 'payments', 300);
        const duplicateRef = recentPayments.find(
          (p) =>
            p.channel === channel &&
            String(p.gatewayReference || '').trim().toUpperCase() === reference.toUpperCase() &&
            (p.status === 'PENDING_MANUAL' || p.status === 'VERIFIED'),
        );
        if (duplicateRef) {
          return jsonResponse(request, env, {
            error: 'This transaction reference has already been submitted.',
          }, 409);
        }

        const rawProofImage = typeof input.proofImage === 'string' ? input.proofImage.trim() : '';
        let proofImage = '';
        if (rawProofImage) {
          if (!rawProofImage.startsWith('data:image/')) {
            return jsonResponse(request, env, { error: 'Payment proof must be an image file.' }, 400);
          }
          if (rawProofImage.length > 480000) {
            return jsonResponse(request, env, { error: 'Payment proof image is too large. Please upload a smaller screenshot.' }, 400);
          }
          proofImage = rawProofImage;
        }

        const txRef = `EXT-${tenant.id.slice(-6).toUpperCase()}-${Date.now()}`;
        await fsSetDoc(env, `payments/${txRef}`, {
          txRef,
          tenantId: tenant.id,
          businessName: tenant.businessName,
          packageId,
          billingCycle,
          expectedAmountMwk,
          currency: 'MWK',
          provider: 'external_manual',
          channel,
          gatewayReference: reference,
          senderName: String(input.senderName || tenant.ownerName || '').slice(0, 120),
          senderPhone: String(input.senderPhone || tenant.phone || '').slice(0, 40),
          notes: String(input.notes || '').slice(0, 300),
          ...(proofImage ? { proofImage } : {}),
          status: 'PENDING_MANUAL',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }, false);

        return jsonResponse(request, env, { ok: true, txRef, status: 'PENDING_MANUAL' }, 201);
      }

      if (url.pathname === '/v1/billing/history' && request.method === 'GET') {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId) return jsonResponse(request, env, { error: 'Tenant required.' }, 403);
        const all = await fsListCollection<any>(env, 'payments', 300);
        const mine = all
          .filter((p) => p.tenantId === caller.tenantId)
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        return jsonResponse(request, env, { payments: mine });
      }

      // ── 9. Optional Cloudflare R2 Free-Tier Media Proxy (Zero Egress) ────────
      if (url.pathname === '/v1/media/upload' && request.method === 'POST') {
        if (!env.MEDIA_BUCKET) {
          return jsonResponse(request, env, { error: 'R2 media bucket not configured; use Spark media fallback.' }, 501);
        }
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId) return jsonResponse(request, env, { error: 'Tenant required.' }, 403);
        const body = await readJsonBody<{ dataUrl: string; folder: string; assetId?: string }>(request);
        const match = String(body.dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) return jsonResponse(request, env, { error: 'Invalid image data URL.' }, 400);

        const mime = match[1];
        const binStr = atob(match[2]);
        if (binStr.length > 2 * 1024 * 1024) {
          return jsonResponse(request, env, { error: 'Image must be under 2 MB.' }, 400);
        }
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

        const safeFolder = String(body.folder || 'general').replace(/[^a-z0-9-_]/gi, '');
        const assetId = String(body.assetId || crypto.randomUUID()).replace(/[^a-z0-9-_]/gi, '');
        const key = `${caller.tenantId}/${safeFolder}/${assetId}`;
        await env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: mime } });
        return jsonResponse(request, env, { ok: true, key, url: `${url.origin}/v1/media/${key}` });
      }

      if (url.pathname.startsWith('/v1/media/') && request.method === 'GET') {
        if (!env.MEDIA_BUCKET) return new Response('Not configured', { status: 404 });
        const key = url.pathname.replace('/v1/media/', '');
        const obj = await env.MEDIA_BUCKET.get(key);
        if (!obj) return new Response('Not found', { status: 404 });
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        return new Response(obj.body, { headers });
      }

      // ── 10. Tenant Support Ticket Submission ────────────────────────────────
      if (url.pathname === '/v1/support/tickets' && request.method === 'POST') {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.tenantId) return jsonResponse(request, env, { error: 'Tenant required.' }, 403);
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

      // ── 11. Indelible Technologies Super Admin Console APIs (/v1/admin/*) ───
      if (url.pathname.startsWith('/v1/admin/')) {
        const caller = await verifyFirebaseIdToken(request, env);
        if (!caller.isSuperAdmin) {
          return jsonResponse(request, env, { error: 'Forbidden: Indelible Technologies Super Admin access required.' }, 403);
        }

        if (url.pathname === '/v1/admin/overview' && request.method === 'GET') {
          const [tenants, payments, provLogs, tickets, packages, accountsDoc, brandingDoc, profileDoc] = await Promise.all([
            fsListCollection<TenantRecord>(env, 'tenants', 500),
            fsListCollection<any>(env, 'payments', 500),
            fsListCollection<any>(env, 'provisioningLogs', 100),
            fsListCollection<any>(env, 'supportTickets', 200),
            getAllPackages(env),
            fsGetDoc<Record<string, any>>(env, 'platformConfig/billingAccounts').catch(() => null),
            fsGetDoc<{ logoUrl?: string; updatedAt?: number }>(env, 'platformConfig/branding').catch(() => null),
            fsGetDoc<{ name?: string; profilePic?: string; updatedAt?: number }>(env, `platformConfig/adminProfile_${caller.uid}`).catch(() => null),
          ]);

          const pkgMap = new Map(packages.map((p) => [p.id, p]));
          let mrrMwk = 0;
          const statusCounts = { trial: 0, active: 0, grace: 0, suspended: 0 };
          for (const t of tenants) {
            statusCounts[t.subscriptionStatus] = (statusCounts[t.subscriptionStatus] || 0) + 1;
            if (t.subscriptionStatus === 'active' || t.subscriptionStatus === 'grace') {
              const pkg = pkgMap.get(t.packageId);
              if (pkg) {
                mrrMwk += t.billingCycle === 'annual' ? Math.round(pkg.annualPriceMwk / 12) : pkg.monthlyPriceMwk;
              }
            }
          }

          const verifiedRevenueMwk = payments
            .filter((p) => p.status === 'VERIFIED')
            .reduce((sum, p) => sum + Number(p.paidAmountMwk || p.expectedAmountMwk || 0), 0);

          return jsonResponse(request, env, {
            kpis: {
              totalTenants: tenants.length,
              ...statusCounts,
              mrrMwk,
              arrMwk: mrrMwk * 12,
              verifiedRevenueMwk,
              pendingManualPayments: payments.filter((p) => p.status === 'PENDING_MANUAL').length,
              failedProvisions: provLogs.filter((l) => l.status === 'FAILED').length,
              openSupportTickets: tickets.filter((t) => t.status !== 'RESOLVED').length,
            },
            tenants: tenants.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
            payments: payments.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 100),
            provisioningLogs: provLogs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 50),
            supportTickets: tickets.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 100),
            packages,
            billingAccounts: buildBillingAccountsList(env, accountsDoc),
            branding: {
              logoUrl: String(brandingDoc?.logoUrl || ''),
              updatedAt: Number(brandingDoc?.updatedAt || 0),
            },
            adminProfile: {
              uid: caller.uid,
              email: caller.email,
              name: String(profileDoc?.name || caller.email.split('@')[0] || 'Super Admin'),
              profilePic: String(profileDoc?.profilePic || ''),
            },
            billingAccountsConfig: accountsDoc || {
              airtelNumber: env.AIRTEL_MONEY_NUMBER || '',
              airtelName: env.AIRTEL_MONEY_NAME || 'Indelible Technologies',
              mpambaNumber: env.TNM_MPAMBA_NUMBER || '',
              mpambaName: env.TNM_MPAMBA_NAME || 'Indelible Technologies',
              nbsAccountNumber: env.NBS_BANK_ACCOUNT || '',
              nbsAccountName: env.NBS_BANK_NAME || 'Indelible Technologies',
              nbmAccountNumber: env.NBM_BANK_ACCOUNT || '',
              nbmAccountName: env.NBM_BANK_NAME || 'Indelible Technologies',
            },
          });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+$/) && request.method === 'PATCH') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '');
          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);

          const input = await readJsonBody<any>(request);
          const updates: Record<string, unknown> = { updatedAt: Date.now() };
          if (['trial', 'active', 'grace', 'suspended'].includes(input.subscriptionStatus)) {
            updates.subscriptionStatus = input.subscriptionStatus;
          }
          if (['basic', 'professional', 'enterprise'].includes(input.packageId)) {
            const pkg = await getPackageConfig(env, input.packageId as PackageId);
            updates.packageId = pkg.id;
            updates.entitlements = pkg.entitlements;
          }
          if (typeof input.extendDays === 'number' && input.extendDays > 0) {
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

          await fsSetDoc(env, `tenants/${tenantId}`, updates);
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_TENANT_UPDATE',
            tenantId,
            updates,
            timestamp: Date.now(),
          }, false);

          return jsonResponse(request, env, { ok: true });
        }

        if (url.pathname.match(/^\/v1\/admin\/tenants\/[^/]+$/) && request.method === 'DELETE') {
          const tenantId = decodeURIComponent(url.pathname.split('/')[4] || '').trim();
          if (!tenantId) return jsonResponse(request, env, { error: 'Tenant ID is required.' }, 400);

          const tenant = await fsGetDoc<TenantRecord>(env, `tenants/${tenantId}`);
          if (!tenant) return jsonResponse(request, env, { error: 'Tenant not found.' }, 404);

          const tenantUsers = await fsListCollection<{ email?: string }>(env, `tenants/${tenantId}/users`, 300);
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

          const collectionsToDelete = [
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
          ];

          const tenantDocPaths: string[] = [...subcollectionPaths];
          for (const col of collectionsToDelete) {
            const paths = await fsListAllDocPaths(env, `tenants/${tenantId}/${col}`);
            tenantDocPaths.push(...paths);
          }

          const deletedDocs = await fsBatchDelete(env, tenantDocPaths);

          // Delete Firebase Auth users belonging strictly to this tenant (never Super Admins)
          const superEmails = new Set(
            String(env.SUPER_ADMIN_EMAILS || '')
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean),
          );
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

          // Delete R2 objects if configured
          if (env.MEDIA_BUCKET) {
            try {
              const listed = await env.MEDIA_BUCKET.list({ prefix: `${tenantId}/` });
              if (listed.objects.length > 0) {
                await Promise.all(listed.objects.map((o) => env.MEDIA_BUCKET!.delete(o.key)));
              }
            } catch {
              // ignore non-critical R2 cleanup errors
            }
          }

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

          return jsonResponse(request, env, { ok: true, deletedDocs, deletedAuthUsers });
        }

        if (url.pathname.match(/^\/v1\/admin\/payments\/[^/]+\/review$/) && request.method === 'POST') {
          const txRef = decodeURIComponent(url.pathname.split('/')[4] || '');
          const input = await readJsonBody<{ approve: boolean; reason?: string }>(request);
          const paymentDoc = await fsGetDoc<any>(env, `payments/${txRef}`);
          if (!paymentDoc) return jsonResponse(request, env, { error: 'Payment not found.' }, 404);

          if (!input.approve) {
            await fsSetDoc(env, `payments/${txRef}`, {
              status: 'REJECTED',
              reviewedBy: caller.email,
              reviewNote: String(input.reason || 'Rejected by admin'),
              updatedAt: Date.now(),
            });
            return jsonResponse(request, env, { ok: true, status: 'REJECTED' });
          }

          const res = await applyVerifiedPayment(env, txRef, {
            verified: true,
            provider: 'external_manual',
            status: 'success',
            amount: Number(paymentDoc.expectedAmountMwk || 0),
            currency: 'MWK',
            channel: paymentDoc.channel || 'AIRTEL_MONEY',
            gatewayReference: paymentDoc.gatewayReference || txRef,
          });
          await fsSetDoc(env, `platformAuditLogs/${crypto.randomUUID()}`, {
            actor: caller.email,
            action: 'ADMIN_MANUAL_PAYMENT_APPROVED',
            txRef,
            tenantId: paymentDoc.tenantId,
            timestamp: Date.now(),
          }, false);
          return jsonResponse(request, env, { ok: true, ...res });
        }

        if (url.pathname === '/v1/admin/billing-accounts' && request.method === 'PUT') {
          const input = await readJsonBody<Record<string, string>>(request);
          await fsSetDoc(env, 'platformConfig/billingAccounts', {
            airtelNumber: String(input.airtelNumber || '').trim(),
            airtelName: String(input.airtelName || 'Indelible Technologies').trim(),
            mpambaNumber: String(input.mpambaNumber || '').trim(),
            mpambaName: String(input.mpambaName || 'Indelible Technologies').trim(),
            nbsAccountNumber: String(input.nbsAccountNumber || '').trim(),
            nbsAccountName: String(input.nbsAccountName || 'Indelible Technologies').trim(),
            nbmAccountNumber: String(input.nbmAccountNumber || '').trim(),
            nbmAccountName: String(input.nbmAccountName || 'Indelible Technologies').trim(),
            updatedBy: caller.email,
            updatedAt: Date.now(),
          }, false);
          return jsonResponse(request, env, { ok: true });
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
          const input = await readJsonBody<SubscriptionPackage>(request);
          await fsSetDoc(env, `packages/${pkgId}`, { ...input, id: pkgId, updatedAt: Date.now() }, false);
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

        return jsonResponse(request, env, { error: 'Admin endpoint not found.' }, 404);
      }

      return jsonResponse(request, env, { error: 'Not found.' }, 404);
    } catch (err: any) {
      return jsonResponse(request, env, { error: err?.message || 'Unexpected server error.' }, 400);
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runDailySubscriptionLifecycle(env));
  },
};
