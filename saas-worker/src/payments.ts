import type {
  BillingAccountChannel,
  BillingCycle,
  Env,
  ExternalPaymentChannel,
  PackageId,
  SubscriptionPackage,
} from './types';

export const EXTERNAL_PAYMENT_CHANNELS: ExternalPaymentChannel[] = [
  'AIRTEL_MONEY',
  'TNM_MPAMBA',
  'NBS_BANK',
  'NBM_BANK',
];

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
