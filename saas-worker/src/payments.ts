import type {
  BillingAccountChannel,
  BillingCycle,
  Env,
  ExternalPaymentChannel,
  LicenceType,
  LifetimeLicenceConfig,
  PackageId,
  PurchaseType,
  SubscriptionPackage,
  TenantRecord,
} from './types';

export const EXTERNAL_PAYMENT_CHANNELS: ExternalPaymentChannel[] = [
  'AIRTEL_MONEY',
  'TNM_MPAMBA',
  'NBS_BANK',
  'NBM_BANK',
];

export const DEFAULT_LIFETIME_LICENCE_CONFIG: LifetimeLicenceConfig = {
  enabled: true,
  price: 500000,
  currency: 'MWK',
  packageId: 'enterprise',
  paymentInstructions:
    'Make a one-time payment of the exact Lifetime Licence amount via Airtel Money, TNM Mpamba, NBS Bank, or National Bank (NBM / Mo626), then submit your transaction reference and proof screenshot for verification.',
};

export function normalizeLifetimeLicenceConfig(
  doc?: Partial<LifetimeLicenceConfig> | null,
): LifetimeLicenceConfig {
  const pkgId: PackageId =
    doc?.packageId && (['basic', 'professional', 'enterprise'] as const).includes(doc.packageId)
      ? doc.packageId
      : DEFAULT_LIFETIME_LICENCE_CONFIG.packageId;
  const rawPrice = Number(doc?.price);
  const price = Number.isFinite(rawPrice) && rawPrice >= 100 ? Math.round(rawPrice) : DEFAULT_LIFETIME_LICENCE_CONFIG.price;
  const rawCurrency = String(doc?.currency || DEFAULT_LIFETIME_LICENCE_CONFIG.currency)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 6);
  return {
    enabled: doc?.enabled !== undefined ? Boolean(doc.enabled) : DEFAULT_LIFETIME_LICENCE_CONFIG.enabled,
    price,
    currency: rawCurrency || DEFAULT_LIFETIME_LICENCE_CONFIG.currency,
    packageId: pkgId,
    paymentInstructions: String(doc?.paymentInstructions ?? DEFAULT_LIFETIME_LICENCE_CONFIG.paymentInstructions).trim(),
    ...(doc?.updatedAt ? { updatedAt: Number(doc.updatedAt) } : {}),
    ...(doc?.updatedBy ? { updatedBy: String(doc.updatedBy) } : {}),
  };
}

export function isLifetimeTenant(
  tenant?: Partial<Pick<TenantRecord, 'isLifetime' | 'licenceType' | 'billingCycle'>> | null,
): boolean {
  if (!tenant) return false;
  return (
    tenant.isLifetime === true ||
    tenant.licenceType === 'lifetime' ||
    tenant.billingCycle === 'lifetime'
  );
}

export function resolveTenantLicenceType(
  tenant?: Partial<Pick<TenantRecord, 'isLifetime' | 'licenceType' | 'billingCycle' | 'subscriptionStatus'>> | null,
): LicenceType {
  if (isLifetimeTenant(tenant)) return 'lifetime';
  if (tenant?.subscriptionStatus === 'trial') return 'trial';
  if (tenant?.licenceType === 'annual' || tenant?.billingCycle === 'annual') return 'annual';
  return 'monthly';
}

export function resolvePaymentPurchaseType(
  payment?: Partial<{ purchaseType?: string; billingCycle?: string }> | null,
): PurchaseType {
  const raw = String(payment?.purchaseType || '').trim().toUpperCase();
  if (raw === 'LIFETIME_LICENCE' || raw === 'MONTHLY' || raw === 'ANNUAL' || raw === 'OTHER') {
    return raw;
  }
  const cycle = String(payment?.billingCycle || '').trim().toLowerCase();
  if (cycle === 'lifetime') return 'LIFETIME_LICENCE';
  if (cycle === 'annual') return 'ANNUAL';
  if (cycle === 'monthly') return 'MONTHLY';
  return 'OTHER';
}

export interface ExternalApprovalResult {
  verified: boolean;
  provider: 'external_manual';
  status: string;
  amount: number;
  currency: string;
  channel: string;
  gatewayReference: string;
}

export function buildBillingAccountsList(
  env: Env,
  configDoc?: Record<string, any> | null,
): BillingAccountChannel[] {
  return [
    {
      channel: 'AIRTEL_MONEY',
      label: 'Airtel Money',
      accountName: String(configDoc?.airtelName || env.AIRTEL_MONEY_NAME || 'Indelible Technologies'),
      accountNumber: String(configDoc?.airtelNumber || env.AIRTEL_MONEY_NUMBER || 'Configure in Super Admin'),
      instructions: 'Send exact MWK amount via Airtel Money, then enter the Airtel Money Transaction ID below.',
    },
    {
      channel: 'TNM_MPAMBA',
      label: 'TNM Mpamba',
      accountName: String(configDoc?.mpambaName || env.TNM_MPAMBA_NAME || 'Indelible Technologies'),
      accountNumber: String(configDoc?.mpambaNumber || env.TNM_MPAMBA_NUMBER || 'Configure in Super Admin'),
      instructions: 'Send exact MWK amount via TNM Mpamba, then enter the Mpamba Reference ID below.',
    },
    {
      channel: 'NBS_BANK',
      label: 'NBS Bank Transfer / BankApp',
      accountName: String(configDoc?.nbsAccountName || env.NBS_BANK_NAME || 'Indelible Technologies'),
      accountNumber: String(configDoc?.nbsAccountNumber || env.NBS_BANK_ACCOUNT || 'Configure in Super Admin'),
      instructions: 'Transfer via NBS BankApp or EFT using your Business Name as narration, then enter the reference.',
    },
    {
      channel: 'NBM_BANK',
      label: 'National Bank (NBM / Mo626)',
      accountName: String(configDoc?.nbmAccountName || env.NBM_BANK_NAME || 'Indelible Technologies'),
      accountNumber: String(configDoc?.nbmAccountNumber || env.NBM_BANK_ACCOUNT || 'Configure in Super Admin'),
      instructions: 'Transfer via Mo626 or NBM branch deposit, then enter the Mo626/bank reference below.',
    },
  ];
}

export function computeNewPeriodEnd(
  currentPeriodEnd: number,
  cycle: BillingCycle,
  nowMs: number,
): { startMs: number; endMs: number; graceEndsAt: number } {
  if (cycle === 'lifetime') {
    return { startMs: nowMs, endMs: 0, graceEndsAt: 0 };
  }
  const base = Math.max(nowMs, currentPeriodEnd || 0);
  const days = cycle === 'annual' ? 365 : 30;
  const endMs = base + days * 24 * 60 * 60 * 1000;
  const graceEndsAt = endMs + 5 * 24 * 60 * 60 * 1000;
  return { startMs: nowMs, endMs, graceEndsAt };
}

export function isPromotionActive(
  pkg: Pick<SubscriptionPackage, 'promotion'>,
  nowMs = Date.now(),
): boolean {
  const promo = pkg.promotion;
  if (!promo || promo.enabled !== true) return false;
  if (typeof promo.endsAt === 'number' && promo.endsAt > 0 && nowMs > promo.endsAt) {
    return false;
  }
  return true;
}

export function getEffectivePackagePrices(
  pkg: Pick<SubscriptionPackage, 'monthlyPriceMwk' | 'annualPriceMwk' | 'promotion'>,
  nowMs = Date.now(),
): {
  monthlyPriceMwk: number;
  annualPriceMwk: number;
  promoActive: boolean;
} {
  const baseMonthly = Number(pkg.monthlyPriceMwk) || 0;
  const baseAnnual = Number(pkg.annualPriceMwk) || 0;
  if (!isPromotionActive(pkg, nowMs)) {
    return { monthlyPriceMwk: baseMonthly, annualPriceMwk: baseAnnual, promoActive: false };
  }
  const promoMonthly = Number(pkg.promotion?.promoMonthlyPriceMwk || 0);
  const promoAnnual = Number(pkg.promotion?.promoAnnualPriceMwk || 0);
  return {
    monthlyPriceMwk: promoMonthly > 0 ? promoMonthly : baseMonthly,
    annualPriceMwk: promoAnnual > 0 ? promoAnnual : baseAnnual,
    promoActive: (promoMonthly > 0 && promoMonthly < baseMonthly) || (promoAnnual > 0 && promoAnnual < baseAnnual) || Boolean(pkg.promotion?.label),
  };
}

export function expectedPackageAmountMwk(
  pkg: Pick<SubscriptionPackage, 'monthlyPriceMwk' | 'annualPriceMwk' | 'promotion'>,
  cycle: BillingCycle,
  _packageId: PackageId,
  nowMs = Date.now(),
): number {
  const effective = getEffectivePackagePrices(pkg, nowMs);
  return cycle === 'annual' ? effective.annualPriceMwk : effective.monthlyPriceMwk;
}
