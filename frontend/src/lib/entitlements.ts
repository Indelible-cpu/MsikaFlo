import {
  IS_SAAS_ENABLED,
  getTenantContext,
  isClockTampered,
  type PackageEntitlements,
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

export function getSubscriptionBannerState(): {
  isBlocked: boolean;
  isGrace: boolean;
  isTrial: boolean;
  daysRemaining: number;
  reason?: string;
} {
  if (!IS_SAAS_ENABLED) {
    return { isBlocked: false, isGrace: false, isTrial: false, daysRemaining: 999 };
  }
  const ctx = getTenantContext();
  if (!ctx) {
    return { isBlocked: false, isGrace: false, isTrial: false, daysRemaining: 0 };
  }
  if (ctx.isSuperAdmin) {
    return { isBlocked: false, isGrace: false, isTrial: false, daysRemaining: 999 };
  }

  if (ctx.subscriptionStatus === 'suspended') {
    return {
      isBlocked: true,
      isGrace: false,
      isTrial: false,
      daysRemaining: 0,
      reason: ctx.suspensionReason?.trim() || 'Your subscription has ended. Please renew to continue using MsikaFlo.',
    };
  }

  const now = Date.now();
  if (isClockTampered()) {
    return {
      isBlocked: true,
      isGrace: false,
      isTrial: false,
      daysRemaining: 0,
      reason: 'Device clock mismatch detected. Connect to the internet to verify your license.',
    };
  }

  if (ctx.leaseExpiresAt && now > ctx.leaseExpiresAt && typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      isBlocked: true,
      isGrace: false,
      isTrial: false,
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
        daysRemaining: 0,
        reason: 'Your 14-day free trial has ended. Please renew to continue using MsikaFlo.',
      };
    }
    const daysLeft = trialEnd > 0 ? Math.max(1, Math.ceil((trialEnd - now) / (24 * 60 * 60 * 1000))) : 14;
    return {
      isBlocked: false,
      isGrace: false,
      isTrial: true,
      daysRemaining: daysLeft,
    };
  }

  const targetEnd = ctx.currentPeriodEnd;
  const daysLeft = Math.max(0, Math.ceil((targetEnd - now) / (24 * 60 * 60 * 1000)));
  return {
    isBlocked: false,
    isGrace: false,
    isTrial: false,
    daysRemaining: daysLeft,
  };
}
