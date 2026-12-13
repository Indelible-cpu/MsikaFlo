import type { PackageId, SubscriptionPackage } from './types';

export const DEFAULT_PACKAGES: Record<PackageId, SubscriptionPackage> = {
  basic: {
    id: 'basic',
    name: 'Basic',
    tagline: 'Essential POS & stock control for single-shop retailers',
    monthlyPriceMwk: 10000,
    annualPriceMwk: 100000, // 2 months free
    trialDays: 14,
    isActive: true,
    entitlements: {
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
    },
  },
  professional: {
    id: 'professional',
    name: 'Professional',
    tagline: 'Complete SME suite with credit, HR payroll, storefront & alerts',
    monthlyPriceMwk: 20000,
    annualPriceMwk: 200000, // 2 months free
    trialDays: 14,
    isActive: true,
    entitlements: {
      maxBranches: 3,
      maxUsers: 10,
      maxProducts: 2000,
      maxEmployees: 15,
      creditsEnabled: true,
      payrollEnabled: true,
      stationeryEnabled: true,
      storefrontEnabled: true,
      pushNotificationsEnabled: true,
      passkeysEnabled: true,
      aiFinderEnabled: false,
      fullReportsEnabled: true,
    },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Multi-branch scale with AI visual finder, shop map & priority support',
    monthlyPriceMwk: 40000,
    annualPriceMwk: 400000, // 2 months free
    trialDays: 14,
    isActive: true,
    entitlements: {
      maxBranches: 10,
      maxUsers: 30,
      maxProducts: 25000,
      maxEmployees: 100,
      creditsEnabled: true,
      payrollEnabled: true,
      stationeryEnabled: true,
      storefrontEnabled: true,
      pushNotificationsEnabled: true,
      passkeysEnabled: true,
      aiFinderEnabled: true,
      fullReportsEnabled: true,
    },
  },
};

export function getTrialEntitlements(base: SubscriptionPackage['entitlements']) {
  return {
    ...base,
    // Cap trial volume to prevent abuse while letting prospects evaluate workflows
    maxProducts: Math.min(base.maxProducts, 50),
  };
}
