export type SubscriptionStatus = 'trial' | 'active' | 'grace' | 'suspended';
export type PackageId = 'basic' | 'professional' | 'enterprise';
export type BillingCycle = 'monthly' | 'annual';

export interface PackageEntitlements {
  maxBranches: number;
  maxUsers: number;
  maxProducts: number;
  maxEmployees: number;
  creditsEnabled: boolean;
  payrollEnabled: boolean;
  stationeryEnabled: boolean;
  storefrontEnabled: boolean;
  pushNotificationsEnabled: boolean;
  passkeysEnabled: boolean;
  aiFinderEnabled: boolean;
  fullReportsEnabled: boolean;
}

export interface TenantSessionContext {
  tenantId: string;
  businessName: string;
  slug: string;
  packageId: PackageId;
  billingCycle: BillingCycle;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: number;
  currentPeriodEnd: number;
  graceEndsAt: number;
  entitlements: PackageEntitlements;
  isSuperAdmin: boolean;
  offlineLeaseToken?: string;
  leaseExpiresAt?: number;
  lastServerSyncAt?: number;
}

export const IS_SAAS_ENABLED = import.meta.env.VITE_SAAS_ENABLED === 'true';
export const SAAS_API_URL = (import.meta.env.VITE_SAAS_API_URL || '').replace(/\/$/, '');
export const DEFAULT_STORE_SLUG = (import.meta.env.VITE_DEFAULT_STORE_SLUG || '').trim().toLowerCase();

const TENANT_STORAGE_KEY = 'msikaflo_tenant_context';
const MAX_CLOCK_KEY = 'msikaflo_monotonic_clock';

let memoryContext: TenantSessionContext | null = null;

function loadFromStorage(): TenantSessionContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TENANT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as TenantSessionContext;
  } catch {
    return null;
  }
}

export function getTenantContext(): TenantSessionContext | null {
  if (!memoryContext) {
    memoryContext = loadFromStorage();
  }
  return memoryContext;
}

export function setTenantContext(ctx: TenantSessionContext | null): void {
  memoryContext = ctx;
  if (typeof window === 'undefined') return;
  try {
    if (ctx) {
      localStorage.setItem(TENANT_STORAGE_KEY, JSON.stringify(ctx));
      updateMonotonicClock(ctx.lastServerSyncAt || Date.now());
    } else {
      localStorage.removeItem(TENANT_STORAGE_KEY);
    }
  } catch {
    // Non-blocking storage safety
  }
}

export function updateMonotonicClock(nowMs: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = Number(localStorage.getItem(MAX_CLOCK_KEY) || 0);
    if (nowMs > prev) {
      localStorage.setItem(MAX_CLOCK_KEY, String(nowMs));
    }
  } catch {
    // ignore
  }
}

export function isClockTampered(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const maxSeen = Number(localStorage.getItem(MAX_CLOCK_KEY) || 0);
    // Allow 10 minutes drift tolerance; flag major backward clock manipulation
    return maxSeen > 0 && Date.now() + 10 * 60 * 1000 < maxSeen;
  } catch {
    return false;
  }
}

export function getActiveTenantId(): string | null {
  if (!IS_SAAS_ENABLED) return null;
  return getTenantContext()?.tenantId || null;
}

export function requireTenantId(): string {
  const id = getActiveTenantId();
  if (!id) {
    throw new Error('Missing active tenant context. Please sign in again.');
  }
  return id;
}

export function tenantStorageKey(baseKey: string): string {
  const tid = getActiveTenantId();
  return tid ? `${baseKey}::${tid}` : baseKey;
}

export function tenantCollectionPath(collectionName: string, overrideTenantId?: string): string {
  if (!IS_SAAS_ENABLED) return collectionName;
  const tid = overrideTenantId || requireTenantId();
  return `tenants/${tid}/${collectionName}`;
}

export function tenantDocPath(collectionName: string, docId: string, overrideTenantId?: string): string {
  return `${tenantCollectionPath(collectionName, overrideTenantId)}/${docId}`;
}
