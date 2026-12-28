import { isLifetimeSession, resolveSessionLicenceType } from './entitlements.ts';
import { normalizeLifetimeLicenceConfig, getPackageEffectivePricing, DEFAULT_PUBLIC_PACKAGES } from './packagePricing.ts';
import type { TenantSessionContext } from './tenantContext.ts';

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

// Minimal browser globals for headless Node/tsx execution
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map<string, string>();
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}
if (typeof globalThis.sessionStorage === 'undefined') {
  const store = new Map<string, string>();
  (globalThis as unknown as Record<string, unknown>).sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

const baseEntitlements = DEFAULT_PUBLIC_PACKAGES[1].entitlements;

function makeCtx(overrides: Partial<TenantSessionContext>): TenantSessionContext {
  return {
    tenantId: 't_test',
    businessName: 'Test Shop',
    slug: 'test-shop',
    packageId: 'enterprise',
    billingCycle: 'monthly',
    subscriptionStatus: 'active',
    trialEndsAt: 0,
    currentPeriodEnd: Date.now() + 20 * 24 * 60 * 60 * 1000,
    graceEndsAt: Date.now() + 25 * 24 * 60 * 60 * 1000,
    entitlements: baseEntitlements,
    isSuperAdmin: false,
    ...overrides,
  };
}

function run() {
  // 1. Lifetime detection across fields
  const lt = makeCtx({
    billingCycle: 'lifetime',
    licenceType: 'lifetime',
    isLifetime: true,
    currentPeriodEnd: 0,
    graceEndsAt: 0,
  });
  assertEqual(isLifetimeSession(lt), true, 'isLifetimeSession should detect lifetime licence');
  assertEqual(resolveSessionLicenceType(lt), 'lifetime', 'resolveSessionLicenceType should resolve lifetime');

  // 2. Suspended lifetime still resolves cleanly to suspended status while retaining lifetime flag lookup
  const suspendedLt = makeCtx({
    ...lt,
    subscriptionStatus: 'suspended',
    suspensionReason: 'Admin compliance review',
  });
  assertEqual(isLifetimeSession(suspendedLt), true, 'suspended lifetime keeps lifetime entitlement flag');
  assertEqual(resolveSessionLicenceType(suspendedLt), 'suspended', 'suspended tenant resolves suspended status');

  // 3. Monthly & Annual & Trial licence classification
  assertEqual(resolveSessionLicenceType(makeCtx({ billingCycle: 'monthly', subscriptionStatus: 'active' })), 'monthly', 'monthly classification');
  assertEqual(resolveSessionLicenceType(makeCtx({ billingCycle: 'annual', subscriptionStatus: 'active' })), 'annual', 'annual classification');
  assertEqual(resolveSessionLicenceType(makeCtx({ subscriptionStatus: 'trial' })), 'trial', 'trial classification');

  // 4. Configurable lifetime config normalization (never negative or malformed)
  const customCfg = normalizeLifetimeLicenceConfig({
    enabled: true,
    price: 2250000,
    currency: 'mwk',
    packageId: 'enterprise',
    paymentInstructions: 'Custom bank instructions',
  });
  assertEqual(customCfg.price, 2250000, 'configured lifetime price preserved');
  assertEqual(customCfg.currency, 'MWK', 'currency normalized uppercase');
  assertEqual(customCfg.packageId, 'enterprise', 'configured tier preserved');

  // 5. Monthly / annual promo pricing continues functioning alongside lifetime
  const eff = getPackageEffectivePricing(DEFAULT_PUBLIC_PACKAGES[0]);
  assertTrue(eff.monthlyPriceMwk > 0 && eff.annualPriceMwk > 0, 'monthly/annual pricing preserved');

  console.log('✓ All frontend licensing & pricing unit assertions passed (5/5)');
}

run();
