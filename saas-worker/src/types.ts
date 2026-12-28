export type PackageId = 'basic' | 'professional' | 'enterprise';
export type BillingCycle = 'monthly' | 'annual' | 'lifetime';
export type LicenceType = 'trial' | 'monthly' | 'annual' | 'lifetime';
export type PurchaseType = 'MONTHLY' | 'ANNUAL' | 'LIFETIME_LICENCE' | 'OTHER';
export type SubscriptionStatus = 'trial' | 'active' | 'grace' | 'suspended';
export type UserRole = 'ADMIN' | 'MANAGER' | 'CASHIER';
export type ExternalPaymentChannel = 'AIRTEL_MONEY' | 'TNM_MPAMBA' | 'NBS_BANK' | 'NBM_BANK';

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

export interface PackagePromotion {
  enabled: boolean;
  label: string;
  discountPercent?: number;
  promoMonthlyPriceMwk?: number;
  promoAnnualPriceMwk?: number;
  endsAt?: number | null;
}

export interface SubscriptionPackage {
  id: PackageId;
  name: string;
  tagline: string;
  monthlyPriceMwk: number;
  annualPriceMwk: number;
  trialDays: number;
  isActive: boolean;
  entitlements: PackageEntitlements;
  promotion?: PackagePromotion;
}

export interface BillingAccountChannel {
  channel: ExternalPaymentChannel;
  label: string;
  accountName: string;
  accountNumber: string;
  instructions: string;
}

export interface TenantRecord {
  id: string;
  businessName: string;
  slug: string;
  businessCategory: string;
  country: string;
  city: string;
  phone: string;
  ownerUid: string;
  ownerName: string;
  ownerEmail: string;
  packageId: PackageId;
  billingCycle: BillingCycle;
  licenceType?: LicenceType;
  isLifetime?: boolean;
  subscriptionStatus: SubscriptionStatus;
  suspensionReason?: string;
  suspendedAt?: number | null;
  trialEndsAt: number;
  currentPeriodStart: number;
  currentPeriodEnd: number;
  graceEndsAt: number;
  entitlements: PackageEntitlements;
  lifetimeActivatedAt?: number | null;
  lifetimePaymentRef?: string;
  lifetimeGatewayRef?: string;
  lifetimeAmountPaid?: number;
  lifetimeCurrency?: string;
  lifetimeChannel?: string;
  lifetimeVerifiedBy?: string;
  lifetimeVerifiedAt?: number | null;
  lifetimeManualReason?: string;
  lifetimeRevokedAt?: number | null;
  lifetimeRevokedBy?: string;
  lifetimeRevokeReason?: string;
  userCount: number;
  branchCount: number;
  productCount: number;
  createdAt: number;
  updatedAt: number;
  lastReminderDays?: number | null;
  deletedAt?: number | null;
  deletedBy?: string;
  deleteReason?: string;
  previousSubscriptionStatus?: SubscriptionStatus | null;
}

export interface Env {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_SERVICE_ACCOUNT_JSON: string;
  FIREBASE_WEB_API_KEY?: string;
  ALLOWED_ORIGINS?: string;
  SUPER_ADMIN_EMAILS?: string;
  OFFLINE_LEASE_SECRET: string;
  DEFAULT_TRIAL_DAYS?: string;
  TRIAL_GRACE_DAYS?: string;
  PAID_GRACE_DAYS?: string;
  AIRTEL_MONEY_NUMBER?: string;
  AIRTEL_MONEY_NAME?: string;
  TNM_MPAMBA_NUMBER?: string;
  TNM_MPAMBA_NAME?: string;
  NBS_BANK_ACCOUNT?: string;
  NBS_BANK_NAME?: string;
  NBM_BANK_ACCOUNT?: string;
  NBM_BANK_NAME?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  RECAPTCHA_SECRET_KEY?: string;
  // Optional Cloudflare R2 binding if enabled (10GB free, zero egress)
  MEDIA_BUCKET?: R2Bucket;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  tenantId?: string;
  role?: UserRole;
  isSuperAdmin: boolean;
}
