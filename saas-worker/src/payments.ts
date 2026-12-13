import type {
  BillingAccountChannel,
  BillingCycle,
  Env,
  ExternalPaymentChannel,
  PackageId,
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

export function expectedPackageAmountMwk(
  pkg: { monthlyPriceMwk: number; annualPriceMwk: number },
  cycle: BillingCycle,
  _packageId: PackageId,
): number {
  return cycle === 'annual' ? Number(pkg.annualPriceMwk) : Number(pkg.monthlyPriceMwk);
}
