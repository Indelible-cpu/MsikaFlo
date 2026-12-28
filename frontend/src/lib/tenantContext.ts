import { useSyncExternalStore } from 'react';
import type { StateStorage } from 'zustand/middleware';

export type SubscriptionStatus = 'trial' | 'active' | 'grace' | 'suspended';
export type PackageId = 'basic' | 'professional' | 'enterprise';
export type BillingCycle = 'monthly' | 'annual' | 'lifetime';
export type LicenceType = 'trial' | 'monthly' | 'annual' | 'lifetime';
export type PurchaseType = 'MONTHLY' | 'ANNUAL' | 'LIFETIME_LICENCE' | 'OTHER';

export interface LifetimeLicenceConfig {
  enabled: boolean;
  price: number;
  currency: string;
  packageId: PackageId;
  paymentInstructions: string;
  updatedAt?: number;
  updatedBy?: string;
}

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
  licenceType?: LicenceType;
  isLifetime?: boolean;
  subscriptionStatus: SubscriptionStatus;
  suspensionReason?: string;
  trialEndsAt: number;
  currentPeriodEnd: number;
  graceEndsAt: number;
  lifetimeActivatedAt?: number;
  lifetimePaymentRef?: string;
  lifetimeGatewayRef?: string;
  lifetimeAmountPaid?: number;
  lifetimeCurrency?: string;
  lifetimeChannel?: string;
  lifetimeVerifiedBy?: string;
  lifetimeVerifiedAt?: number;
  entitlements: PackageEntitlements;
  isSuperAdmin: boolean;
  offlineLeaseToken?: string;
  leaseExpiresAt?: number;
  lastServerSyncAt?: number;
}

export const IS_SAAS_ENABLED = import.meta.env?.VITE_SAAS_ENABLED === 'true';
export const SAAS_API_URL = (import.meta.env?.VITE_SAAS_API_URL || '').replace(/\/$/, '');

const TENANT_STORAGE_KEY = 'msikaflo_tenant_context';
const MAX_CLOCK_KEY = 'msikaflo_monotonic_clock';

let memoryContext: TenantSessionContext | null = null;
let isResettingTenantStores = false;
const tenantResetListeners = new Set<(nextTenantId: string | null) => void>();
const tenantContextListeners = new Set<() => void>();

export function subscribeTenantContext(fn: () => void): () => void {
  tenantContextListeners.add(fn);
  return () => {
    tenantContextListeners.delete(fn);
  };
}

export function useTenantContext(): TenantSessionContext | null {
  return useSyncExternalStore(subscribeTenantContext, getTenantContext, getTenantContext);
}

export function registerTenantResetHandler(fn: (nextTenantId: string | null) => void): () => void {
  tenantResetListeners.add(fn);
  return () => {
    tenantResetListeners.delete(fn);
  };
}

export function notifyTenantReset(nextTenantId: string | null): void {
  isResettingTenantStores = true;
  try {
    tenantResetListeners.forEach((fn) => {
      try {
        fn(nextTenantId);
      } catch (err) {
        console.warn('Tenant reset handler notice:', err);
      }
    });
  } finally {
    isResettingTenantStores = false;
  }
}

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
  const prevCtx = memoryContext ?? loadFromStorage();
  const prevScope = prevCtx?.tenantId || (prevCtx?.isSuperAdmin ? '__superadmin__' : null);
  const nextScope = ctx?.tenantId || (ctx?.isSuperAdmin ? '__superadmin__' : null);

  memoryContext = ctx;
  if (typeof window !== 'undefined') {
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

  if (prevScope !== nextScope || ctx === null) {
    notifyTenantReset(ctx?.tenantId || null);
  }
  tenantContextListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  });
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

export function getSessionScopeId(): string | null {
  if (!IS_SAAS_ENABLED) return 'legacy';
  const ctx = getTenantContext();
  if (ctx?.tenantId) return ctx.tenantId;
  if (ctx?.isSuperAdmin) return '__superadmin__';
  return null;
}

export function tenantStorageKey(baseKey: string, overrideScope?: string | null): string {
  const tid = overrideScope !== undefined ? overrideScope : getActiveTenantId();
  return tid ? `${baseKey}::${tid}` : baseKey;
}

/**
 * Dynamic Zustand StateStorage that resolves the active tenant key on every
 * read/write (never frozen at JS import time). In SaaS mode without an active
 * tenant scope, reads return null and writes are ignored so cross-tenant
 * fallback leakage is impossible.
 */
export function createTenantStorage(options?: {
  debouncedMs?: number;
  includeSuperAdminScope?: boolean;
}): StateStorage {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const resolveScope = (): string | null => {
    if (!IS_SAAS_ENABLED) return 'legacy';
    return options?.includeSuperAdminScope ? getSessionScopeId() : getActiveTenantId();
  };

  const resolveKey = (baseKey: string, scope: string | null): string | null => {
    if (!IS_SAAS_ENABLED) return baseKey;
    if (!scope) return null;
    return `${baseKey}::${scope}`;
  };

  return {
    getItem: (name) => {
      try {
        const key = resolveKey(name, resolveScope());
        if (!key) return null;
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (isResettingTenantStores) return;
      const scope = resolveScope();
      const key = resolveKey(name, scope);
      if (!key) return;

      const write = () => {
        if (isResettingTenantStores || resolveScope() !== scope) return;
        try {
          localStorage.setItem(key, value);
        } catch {
          // Non-blocking quota safety
        }
      };

      const debouncedMs = options?.debouncedMs || 0;
      if (debouncedMs > 0) {
        const existing = timers.get(name);
        if (existing) clearTimeout(existing);
        timers.set(
          name,
          setTimeout(() => {
            timers.delete(name);
            if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
              (window as any).requestIdleCallback(write, { timeout: 1000 });
            } else {
              write();
            }
          }, debouncedMs),
        );
      } else {
        write();
      }
    },
    removeItem: (name) => {
      const existing = timers.get(name);
      if (existing) {
        clearTimeout(existing);
        timers.delete(name);
      }
      try {
        const key = resolveKey(name, resolveScope());
        if (key) {
          localStorage.removeItem(key);
        }
      } catch {
        // Ignore
      }
    },
  };
}

export function tenantCollectionPath(collectionName: string, overrideTenantId?: string): string {
  if (!IS_SAAS_ENABLED) return collectionName;
  const tid = overrideTenantId || requireTenantId();
  return `tenants/${tid}/${collectionName}`;
}

export function tenantDocPath(collectionName: string, docId: string, overrideTenantId?: string): string {
  return `${tenantCollectionPath(collectionName, overrideTenantId)}/${docId}`;
}
