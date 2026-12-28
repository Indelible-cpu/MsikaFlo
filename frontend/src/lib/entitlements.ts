import {
  IS_SAAS_ENABLED,
  getTenantContext,
  isClockTampered,
  type LicenceType,
  type PackageEntitlements,
  type TenantSessionContext,
} from './tenantContext';

export const DEFAULT_FULL_ENTITLEMENTS: PackageEntitlements = {
  maxBranches: 999,
  maxUsers: 999,
  maxProducts: 999999,
  maxEmployees: 999,
  creditsEnabled: true,
  payrollEnabled: true,
  stationeryEnabled: true,
  storefrontEnabled: true,
  pushNotificationsEnabled: true,
  passkeysEnabled: true,
  aiFinderEnabled: true,
  fullReportsEnabled: true,
};

export type BooleanFeatureKey = {
  [K in keyof PackageEntitlements]: PackageEntitlements[K] extends boolean ? K : never;
}[keyof PackageEntitlements];

export type NumericLimitKey = {
  [K in keyof PackageEntitlements]: PackageEntitlements[K] extends number ? K : never;
}[keyof PackageEntitlements];

export function getActiveEntitlements(): PackageEntitlements {
  if (!IS_SAAS_ENABLED) return DEFAULT_FULL_ENTITLEMENTS;
  return getTenantContext()?.entitlements || {
    maxBranches: 1,
    maxUsers: 3,
    maxProducts: 300,
    maxEmployees: 3,
    creditsEnabled: false,
    payrollEnabled: false,
    stationeryEnabled: false,
    storefrontEnabled: false,
    pushNotificationsEnabled: false,
    passkeysEnabled: false,
    aiFinderEnabled: false,
    fullReportsEnabled: false,
  };
}

export function hasFeature(feature: BooleanFeatureKey): boolean {
  if (!IS_SAAS_ENABLED) return true;
  const ctx = getTenantContext();
  if (!ctx) return false;
  if (ctx.isSuperAdmin) return true;
  return ctx.entitlements?.[feature] === true;
}

export function getLimit(key: NumericLimitKey): number {
  if (!IS_SAAS_ENABLED) return 999999;
  const ctx = getTenantContext();
  if (!ctx) return 0;
  return Number(ctx.entitlements?.[key] ?? 0);
}

export function isWithinLimit(key: NumericLimitKey, currentCount: number): boolean {
  if (!IS_SAAS_ENABLED) return true;
  return currentCount < getLimit(key);
}

export function isLifetimeSession(ctx: Partial<TenantSessionContext> | null | undefined): boolean {
  if (!ctx) return false;
  return (
    ctx.isLifetime === true ||
    ctx.licenceType === 'lifetime' ||
    ctx.billingCycle === 'lifetime'
  );
}

export function resolveSessionLicenceType(ctx: Partial<TenantSessionContext> | null | undefined): LicenceType | 'suspended' {
  if (!ctx) return 'trial';
  if (ctx.subscriptionStatus === 'suspended') return 'suspended';
  if (isLifetimeSession(ctx)) return 'lifetime';
  if (ctx.subscriptionStatus === 'trial') return 'trial';
  if (ctx.billingCycle === 'annual' || ctx.licenceType === 'annual') return 'annual';
  return 'monthly';
}

export function getSubscriptionBannerState(ctxOverride?: TenantSessionContext | null): {
  isBlocked: boolean;
  isGrace: boolean;
  isTrial: boolean;
  isLifetime: boolean;
  licenceType: LicenceType | 'suspended';
  daysRemaining: number;
  reason?: string;
} {
  if (!IS_SAAS_ENABLED) {
    return { isBlocked: false, isGrace: false, isTrial: false, isLifetime: false, licenceType: 'trial', daysRemaining: 999 };
  }
  const ctx = ctxOverride !== undefined ? ctxOverride : getTenantContext();
  if (!ctx) {
    return { isBlocked: false, isGrace: false, isTrial: false, isLifetime: false, licenceType: 'trial', daysRemaining: 0 };
  }
  const hasLifetime = isLifetimeSession(ctx);
  if (ctx.isSuperAdmin) {
    return {
      isBlocked: false,
      isGrace: false,
      isTrial: false,
      isLifetime: hasLifetime,
      licenceType: hasLifetime ? 'lifetime' : 'trial',
      daysRemaining: 999,
    };
  }

  // Retain legitimate administrative/security suspension controls even for lifetime tenants
  if (ctx.subscriptionStatus === 'suspended') {
    return {
      isBlocked: true,
      isGrace: false,
      isTrial: false,
      isLifetime: hasLifetime,
      licenceType: 'suspended',
      daysRemaining: 0,
      reason: ctx.suspensionReason?.trim() || 'Your workspace access has been suspended. Please contact Indelible Technologies.',
    };
  }

  // Active verified lifetime tenants never expire and must never lose access due to recurring billing or offline lease checks
  if (hasLifetime) {
    return {
      isBlocked: false,
      isGrace: false,
      isTrial: false,
      isLifetime: true,
      licenceType: 'lifetime',
      daysRemaining: 999999,
    };
  }

  const resolvedType: LicenceType = resolveSessionLicenceType(ctx) as LicenceType;
  const now = Date.now();
  if (isClockTampered()) {
    return {
      isBlocked: true,
      isGrace: false,
      isTrial: false,
      isLifetime: false,
      licenceType: resolvedType,
      daysRemaining: 0,
      reason: 'Device clock mismatch detected. Connect to the internet to verify your license.',
    };
  }

  if (ctx.leaseExpiresAt && now > ctx.leaseExpiresAt && typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      isBlocked: true,
      isGrace: false,
      isTrial: false,
      isLifetime: false,
      licenceType: resolvedType,
      daysRemaining: 0,
      reason: 'Offline license lease expired (7-day max). Connect to the internet to refresh.',
    };
  }

  if (ctx.subscriptionStatus === 'grace') {
    const daysLeft = Math.max(0, Math.ceil((ctx.graceEndsAt - now) / (24 * 60 * 60 * 1000)));
    return {
      isBlocked: now > ctx.graceEndsAt,
      isGrace: true,
      isTrial: false,
      isLifetime: false,
      licenceType: resolvedType,
      daysRemaining: daysLeft,
      reason: `Grace period active (${daysLeft} day${daysLeft === 1 ? '' : 's'} remaining).`,
    };
  }

  if (ctx.subscriptionStatus === 'trial') {
    const trialEnd = Number(ctx.trialEndsAt || 0);
    if (trialEnd > 0 && now >= trialEnd) {
      return {
        isBlocked: true,
        isGrace: false,
        isTrial: true,
        isLifetime: false,
        licenceType: 'trial',
        daysRemaining: 0,
        reason: 'Your 14-day free trial has ended. Please renew to continue using MsikaFlo.',
      };
    }
    const daysLeft = trialEnd > 0 ? Math.max(1, Math.ceil((trialEnd - now) / (24 * 60 * 60 * 1000))) : 14;
    return {
      isBlocked: false,
      isGrace: false,
      isTrial: true,
      isLifetime: false,
      licenceType: 'trial',
      daysRemaining: daysLeft,
    };
  }

  const targetEnd = ctx.currentPeriodEnd;
  const daysLeft = Math.max(0, Math.ceil((targetEnd - now) / (24 * 60 * 60 * 1000)));
  return {
    isBlocked: false,
    isGrace: false,
    isTrial: false,
    isLifetime: false,
    licenceType: resolvedType,
    daysRemaining: daysLeft,
  };
}
