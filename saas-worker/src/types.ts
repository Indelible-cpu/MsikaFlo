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
  SECURITY_ALERT_EMAILS?: string;
}

export type LegalDocumentKey =
  | 'terms_of_service'
  | 'privacy_policy'
  | 'subscription_and_billing_policy'
  | 'refund_and_cancellation_policy'
  | 'lifetime_licence_agreement'
  | 'acceptable_use_policy'
  | 'data_processing_and_protection_policy';

export type LegalDocumentStatus = 'DRAFT' | 'PUBLISHED' | 'SUPERSEDED' | 'ARCHIVED';
export type LegalAcceptanceScope = 'signup' | 'monthly' | 'annual' | 'lifetime' | 'reacceptance';

export interface LegalDocumentRecord {
  id: LegalDocumentKey;
  title: string;
  version: string;
  effectiveDate: string;
  publishedAt: number | null;
  status: LegalDocumentStatus;
  content: string;
  documentHash: string;
  createdBy: string;
  updatedAt: number;
  requiresReacceptance: boolean;
  isProvisionalDraft?: boolean;
  draftVersion?: string;
  draftContent?: string;
  draftEffectiveDate?: string;
  draftUpdatedAt?: number;
  draftUpdatedBy?: string;
  publishedVersionId?: string | null;
}

export interface LegalDocumentVersionRecord {
  versionId: string;
  documentId: LegalDocumentKey;
  title: string;
  version: string;
  effectiveDate: string;
  publishedAt: number | null;
  content: string;
  documentHash: string;
  status: LegalDocumentStatus;
  createdBy: string;
  createdAt: number;
  requiresReacceptance: boolean;
}

export interface LegalAcceptanceSubmission {
  consentWording: string;
  accepted: boolean;
  scope?: LegalAcceptanceScope;
  privacyAcknowledged?: boolean;
  privacyVersion?: string;
  privacyHash?: string;
  acceptedDocuments: Array<{
    documentId: LegalDocumentKey;
    version: string;
    documentHash: string;
    scrolledToEnd: boolean;
  }>;
}

export interface LegalAcceptanceRecord {
  acceptanceId: string;
  tenantId: string;
  businessName?: string;
  userId: string;
  userEmail?: string;
  userRole: UserRole;
  documentId: LegalDocumentKey;
  documentTitle: string;
  documentVersion: string;
  documentHash: string;
  documentStatus: LegalDocumentStatus;
  acceptedAt: number;
  status: 'ACCEPTED';
  selectedPlan: string;
  purchaseRef?: string;
  consentWording: string;
  scope: LegalAcceptanceScope;
}

export type CustomerNotificationType =
  | 'PAYMENT_SUBMITTED'
  | 'PAYMENT_PENDING_VERIFICATION'
  | 'PAYMENT_APPROVED'
  | 'SUBSCRIPTION_ACTIVATED'
  | 'LIFETIME_LICENCE_ACTIVATED'
  | 'PAYMENT_REJECTED'
  | 'SUBSCRIPTION_REMINDER'
  | 'SUBSCRIPTION_EXPIRED'
  | 'LEGAL_DOCUMENT_PUBLISHED'
  | 'LEGAL_REACCEPTANCE_REQUIRED'
  | 'SYSTEM_UPDATE_NOTICE';

export interface CustomerNotificationRecord {
  id: string;
  tenantId: string;
  type: CustomerNotificationType;
  category: 'BILLING' | 'LEGAL' | 'LIFETIME' | 'SUBSCRIPTION' | 'SYSTEM';
  title: string;
  headline: string;
  message: string;
  planType?: 'MONTHLY' | 'ANNUAL' | 'LIFETIME_LICENCE';
  txRef?: string;
  paymentReference?: string;
  amountFormatted?: string;
  activationDate?: string;
  nextRenewalDate?: string;
  rejectionReason?: string;
  documentId?: string;
  documentVersion?: string;
  celebratory?: boolean;
  celebrationDismissed?: boolean;
  actionUrl?: string;
  actionLabel?: string;
  read: boolean;
  readAt?: number | null;
  emailSent?: boolean;
  createdAt: number;
  expiresAt?: number;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  tenantId?: string;
  role?: UserRole;
  isSuperAdmin: boolean;
  authTime?: number;
  signInProvider?: string;
  signInSecondFactor?: string;
  amr?: string[];
}

export type SecuritySeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type SecurityAttackCategory =
  | 'BRUTE_FORCE_ATTACK'
  | 'AUTH_BYPASS_ATTEMPT'
  | 'SESSION_HIJACKING'
  | 'CROSS_TENANT_ACCESS'
  | 'SUPERADMIN_COMPROMISE'
  | 'PRIVILEGE_ESCALATION'
  | 'UNAUTHORIZED_DB_ACCESS'
  | 'MASS_DELETION'
  | 'LARGE_DATA_EXPORT'
  | 'SECURITY_CONFIG_CHANGE'
  | 'SUSPECTED_RANSOMWARE'
  | 'BACKUP_FAILURE'
  | 'API_ABUSE'
  | 'PAYMENT_TAMPERING'
  | 'INVALID_ORIGIN';

export type SecurityOutcome = 'BLOCKED' | 'FAILED' | 'POTENTIALLY_SUCCESSFUL' | 'CONTAINED' | 'DETECTED' | 'ALLOWED';

export interface SecurityIncidentRecord {
  id: string;
  utcTimestamp: string;
  malawiTimestamp: string;
  createdAt: number;
  sourceIp: string;
  geoEstimate: {
    country: string;
    city: string;
    region: string;
    asn?: number;
    asOrganization?: string;
    isEstimated: true;
    note: string;
  };
  accountName: string;
  email: string;
  uid: string;
  phone: string;
  device: {
    deviceType: 'mobile' | 'tablet' | 'desktop' | 'bot' | 'unknown';
    browser: string;
    os: string;
    deviceModelNote: string;
    userAgent: string;
  };
  targetTenantId: string;
  targetEndpoint: string;
  httpMethod: string;
  attemptedOperation: string;
  attackCategory: SecurityAttackCategory;
  severity: SecuritySeverity;
  detectionMechanism: string;
  securityResponse: string;
  outcome: SecurityOutcome;
  details: string;
  resolved: boolean;
  resolvedAt?: number | null;
  resolvedBy?: string;
  resolutionNote?: string;
  alertSent?: boolean;
  alertQueueId?: string;
}

export interface SecurityBlockRecord {
  id: string;
  scope: 'IP' | 'ACCOUNT';
  value: string;
  reason: string;
  attackCategory: SecurityAttackCategory;
  severity: SecuritySeverity;
  strikeCount: number;
  createdAt: number;
  expiresAt: number;
  released: boolean;
  releasedAt?: number | null;
  releasedBy?: string;
  releaseNote?: string;
}

export type SystemUpdateUsabilityMode = 'CONTINUE_NORMALLY' | 'BRIEF_PAUSE' | 'MAINTENANCE_WINDOW';
export type SystemUpdateSeverity = 'INFO' | 'MAINTENANCE' | 'CRITICAL';

export interface SystemUpdateNoticeRecord {
  id: string;
  title: string;
  message: string;
  scheduledStartAt: number;
  scheduledTimeLabel: string;
  durationMinutes: number;
  durationLabel: string;
  usabilityMode: SystemUpdateUsabilityMode;
  canContinueUsing: boolean;
  usabilityGuidance: string;
  severity: SystemUpdateSeverity;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  publishedBy: string;
  createdAt: number;
  expiresAt?: number;
  updatedAt: number;
  completedAt?: number | null;
  completedBy?: string;
  acknowledgedCount?: number;
}

export interface SystemNoticeAcknowledgementRecord {
  id: string;
  noticeId: string;
  tenantId: string;
  businessName: string;
  userId: string;
  userName: string;
  userEmail: string;
  userRole: UserRole;
  acknowledgedAt: number;
}
