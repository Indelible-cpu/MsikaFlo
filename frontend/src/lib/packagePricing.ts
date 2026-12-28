import type { LifetimeLicenceConfig, PackageId } from './tenantContext';

export const DEFAULT_LIFETIME_LICENCE_CONFIG: LifetimeLicenceConfig = {
  enabled: true,
  price: 1500000,
  currency: 'MWK',
  packageId: 'enterprise',
  paymentInstructions:
    'Send the exact one-time Lifetime Licence payment to any Indelible Technologies channel below, enter the transaction reference, and upload clear proof of payment for verification.',
};

export function normalizeLifetimeLicenceConfig(raw?: Partial<LifetimeLicenceConfig> | null): LifetimeLicenceConfig {
  const pkgId = raw?.packageId && ['basic', 'professional', 'enterprise'].includes(raw.packageId)
    ? raw.packageId
    : DEFAULT_LIFETIME_LICENCE_CONFIG.packageId;
  const price = Number(raw?.price);
  return {
    enabled: raw?.enabled !== false,
    price: Number.isFinite(price) && price > 0 ? price : DEFAULT_LIFETIME_LICENCE_CONFIG.price,
    currency: String(raw?.currency || DEFAULT_LIFETIME_LICENCE_CONFIG.currency).trim().toUpperCase() || 'MWK',
    packageId: pkgId,
    paymentInstructions: String(raw?.paymentInstructions ?? DEFAULT_LIFETIME_LICENCE_CONFIG.paymentInstructions).trim(),
    updatedAt: Number(raw?.updatedAt || 0) || undefined,
    updatedBy: typeof raw?.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

export interface PackagePromotion {
  enabled: boolean;
  label: string;
  discountPercent?: number;
  promoMonthlyPriceMwk?: number;
  promoAnnualPriceMwk?: number;
  endsAt?: number | null;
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

export interface SubscriptionPackageItem {
  id: PackageId;
  name: string;
  tagline: string;
  monthlyPriceMwk: number;
  annualPriceMwk: number;
  trialDays: number;
  isActive?: boolean;
  entitlements: PackageEntitlements;
  promotion?: PackagePromotion;
}

export const DEFAULT_PUBLIC_PACKAGES: SubscriptionPackageItem[] = [
  {
    id: 'basic',
    name: 'Basic',
    tagline: 'Essential POS & stock control for single-shop retailers',
    monthlyPriceMwk: 10000,
    annualPriceMwk: 100000,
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
  {
    id: 'professional',
    name: 'Professional',
    tagline: 'Complete SME suite with credit, HR payroll, storefront & alerts',
    monthlyPriceMwk: 20000,
    annualPriceMwk: 200000,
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
  {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Multi-branch scale with AI visual finder & priority support',
    monthlyPriceMwk: 40000,
    annualPriceMwk: 400000,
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
];

export function isPackagePromoActive(
  pkg: Pick<SubscriptionPackageItem, 'promotion'>,
  nowMs = Date.now(),
): boolean {
  const promo = pkg.promotion;
  if (!promo || promo.enabled !== true) return false;
  if (typeof promo.endsAt === 'number' && promo.endsAt > 0 && nowMs > promo.endsAt) {
    return false;
  }
  return true;
}

export function getPackageEffectivePricing(
  pkg: Pick<SubscriptionPackageItem, 'monthlyPriceMwk' | 'annualPriceMwk' | 'promotion'>,
  nowMs = Date.now(),
): {
  regularMonthly: number;
  regularAnnual: number;
  monthlyPriceMwk: number;
  annualPriceMwk: number;
  promoActive: boolean;
  promoLabel: string;
  discountPercent: number;
  endsAt: number | null;
} {
  const regularMonthly = Number(pkg.monthlyPriceMwk) || 0;
  const regularAnnual = Number(pkg.annualPriceMwk) || 0;
  const active = isPackagePromoActive(pkg, nowMs);
  const promoMonthly = active && Number(pkg.promotion?.promoMonthlyPriceMwk || 0) > 0
    ? Number(pkg.promotion?.promoMonthlyPriceMwk)
    : regularMonthly;
  const promoAnnual = active && Number(pkg.promotion?.promoAnnualPriceMwk || 0) > 0
    ? Number(pkg.promotion?.promoAnnualPriceMwk)
    : regularAnnual;
  const hasLowerPrice = promoMonthly < regularMonthly || promoAnnual < regularAnnual;
  const computedDiscount = regularMonthly > 0 && promoMonthly < regularMonthly
    ? Math.round(((regularMonthly - promoMonthly) / regularMonthly) * 100)
    : Number(pkg.promotion?.discountPercent || 0);

  return {
    regularMonthly,
    regularAnnual,
    monthlyPriceMwk: promoMonthly,
    annualPriceMwk: promoAnnual,
    promoActive: active && (hasLowerPrice || Boolean(pkg.promotion?.label)),
    promoLabel: String(pkg.promotion?.label || '').trim() || (computedDiscount > 0 ? `${computedDiscount}% OFF` : 'Special Promo'),
    discountPercent: computedDiscount,
    endsAt: typeof pkg.promotion?.endsAt === 'number' && pkg.promotion.endsAt > 0 ? pkg.promotion.endsAt : null,
  };
}
