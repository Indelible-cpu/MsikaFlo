import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Award,
  Bell,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  DollarSign,
  Download,
  Edit3,
  Eye,
  FileText,
  Filter,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  Megaphone,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  TrendingUp,
  Upload,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { toast } from 'sonner';
import { auth } from '../../lib/firebase';
import {
  SAAS_API_URL,
  type LicenceType,
  type LifetimeLicenceConfig,
  type PackageId,
  type PurchaseType,
  type SubscriptionStatus,
} from '../../lib/tenantContext';
import {
  getPackageEffectivePricing,
  DEFAULT_LIFETIME_LICENCE_CONFIG,
  normalizeLifetimeLicenceConfig,
  type PackagePromotion,
  type SubscriptionPackageItem,
} from '../../lib/packagePricing';
import type { LegalDocumentItem, LegalDocumentKey, LegalDocumentStatus } from '../../lib/legal';
import {
  setAdminNavCounts,
  setAdminNotifications,
  markAdminNotificationsRead,
  setCachedPlatformLogo,
  usePlatformLogo,
  type AdminNotificationItem,
} from '../../lib/platformBranding';
import { requestPushPermission, getPushPermissionState } from '../../utils/pushNotifications';
import { useAuthStore } from '../../store/authStore';
import { compressDataUrl } from '../../services/mediaService';
import type {
  SystemUpdateNoticeItem,
  SystemUpdateSeverity,
  SystemUpdateUsabilityMode,
} from '../../components/SystemUpdateNoticeModal';

interface OverviewResponse {
  kpis: {
    totalTenants: number;
    deletedTenants?: number;
    trial: number;
    active: number;
    grace: number;
    suspended: number;
    lifetimeTenants?: number;
    mrrMwk: number;
    arrMwk: number;
    verifiedRevenueMwk: number;
    lifetimeRevenueMwk?: number;
    pendingManualPayments: number;
    pendingLifetimePayments?: number;
    failedProvisions: number;
    openSupportTickets: number;
    unreadNotifications?: number;
  };
  notifications?: AdminNotificationItem[];
  tenants: Array<{
    id: string;
    businessName: string;
    slug: string;
    city: string;
    phone: string;
    ownerEmail: string;
    packageId: PackageId;
    billingCycle: 'monthly' | 'annual' | 'lifetime';
    licenceType?: LicenceType;
    isLifetime?: boolean;
    subscriptionStatus: SubscriptionStatus;
    suspensionReason?: string;
    trialEndsAt?: number;
    currentPeriodEnd: number;
    lifetimeActivatedAt?: number;
    lifetimePaymentRef?: string;
    lifetimeGatewayRef?: string;
    lifetimeAmountPaid?: number;
    lifetimeCurrency?: string;
    lifetimeChannel?: string;
    lifetimeVerifiedBy?: string;
    lifetimeVerifiedAt?: number;
    lifetimeManualReason?: string;
    userCount?: number;
    productCount?: number;
    createdAt: number;
  }>;
  deletedTenants?: Array<{
    id: string;
    businessName: string;
    slug: string;
    city: string;
    phone: string;
    ownerEmail: string;
    packageId: PackageId;
    billingCycle: 'monthly' | 'annual' | 'lifetime';
    licenceType?: LicenceType;
    isLifetime?: boolean;
    subscriptionStatus: SubscriptionStatus;
    previousSubscriptionStatus?: SubscriptionStatus | null;
    deletedAt?: number | null;
    deletedBy?: string;
    deleteReason?: string;
    currentPeriodEnd: number;
    userCount?: number;
    productCount?: number;
    createdAt: number;
  }>;
  payments: Array<{
    txRef: string;
    tenantId: string;
    businessName: string;
    packageId: PackageId;
    billingCycle: string;
    purchaseType?: PurchaseType;
    expectedAmountMwk: number;
    paidAmountMwk?: number;
    currency?: string;
    provider: string;
    channel?: string;
    gatewayReference?: string;
    senderName?: string;
    senderPhone?: string;
    notes?: string;
    proofImage?: string;
    hasProofImage?: boolean;
    reviewedBy?: string;
    reviewedAt?: number;
    reviewNote?: string;
    verifiedAt?: number;
    status: string;
    createdAt: number;
  }>;
  lifetimeConfig?: LifetimeLicenceConfig;
  billingAccountsConfig?: {
    airtelNumber: string;
    airtelName: string;
    mpambaNumber: string;
    mpambaName: string;
    nbsAccountNumber: string;
    nbsAccountName: string;
    nbmAccountNumber: string;
    nbmAccountName: string;
  };
  provisioningLogs: Array<{
    id: string;
    tenantId: string;
    businessName: string;
    status: string;
    error?: string;
    createdAt: number;
  }>;
  supportTickets: Array<{
    id: string;
    tenantId: string;
    businessName: string;
    userEmail: string;
    subject: string;
    message: string;
    priority: string;
    status: string;
    createdAt: number;
  }>;
  packages: Array<SubscriptionPackageItem & { isActive: boolean; promotion?: PackagePromotion }>;
  branding?: {
    logoUrl: string;
    updatedAt: number;
  };
  dailyBackupStatus?: {
    backupDateCat: string;
    lastSuccessAt: number;
    lastAttemptAt: number;
    tenantCount: number;
    totalDocs: number;
    status: string;
    source: string;
    error?: string;
  } | null;
  adminProfile?: {
    uid: string;
    email: string;
    name: string;
    profilePic?: string;
  };
}

interface AdminAnalyticsResponse {
  generatedAt: number;
  totalTenantsCount: number;
  provisioningSuccessRate: number;
  packageBreakdown: Array<{
    packageId: PackageId;
    label: string;
    total: number;
    active: number;
    trial: number;
    locked: number;
  }>;
  dailyTrend: Array<{
    date: string;
    label: string;
    signups: number;
    verifiedPaymentsMwk: number;
  }>;
}

type AdminTab = 'dashboard' | 'tenants' | 'payments' | 'packages' | 'legal' | 'updates' | 'security' | 'settings' | 'support' | 'logs';

interface SystemNoticeAckItem {
  id: string;
  noticeId: string;
  tenantId: string;
  businessName: string;
  userId: string;
  userName: string;
  userEmail: string;
  userRole: string;
  acknowledgedAt: number;
}

interface SecurityOverviewResponse {
  kpis: {
    totalIncidents: number;
    openIncidents: number;
    criticalOpen: number;
    highOpen: number;
    activeBlocks: number;
    failedAlertsPending: number;
  };
  incidents: Array<{
    id: string;
    utcTimestamp: string;
    malawiTimestamp: string;
    createdAt: number;
    sourceIp: string;
    geoEstimate: {
      country: string;
      city: string;
      region: string;
      isEstimated: true;
      note: string;
    };
    accountName: string;
    email: string;
    uid: string;
    device: {
      deviceType: string;
      browser: string;
      os: string;
      userAgent: string;
    };
    targetTenantId: string;
    targetEndpoint: string;
    httpMethod: string;
    attemptedOperation: string;
    attackCategory: string;
    severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
    detectionMechanism: string;
    securityResponse: string;
    outcome: string;
    details: string;
    resolved: boolean;
    resolvedBy?: string;
    resolutionNote?: string;
    alertSent?: boolean;
  }>;
  blocks: Array<{
    id: string;
    scope: 'IP' | 'ACCOUNT';
    value: string;
    reason: string;
    attackCategory: string;
    severity: string;
    strikeCount: number;
    createdAt: number;
    expiresAt: number;
    released: boolean;
    active: boolean;
    releasedBy?: string;
    releaseNote?: string;
  }>;
  alertQueue: Array<{
    id: string;
    incidentId: string;
    attempts: number;
    status: string;
    lastError: string;
    createdAt: number;
  }>;
  backupStatus?: {
    backupDateCat?: string;
    lastSuccessAt?: number;
    lastAttemptAt?: number;
    tenantCount?: number;
    totalDocs?: number;
    status?: string;
    source?: string;
    error?: string;
  } | null;
}

function resizeLogoPreserveTransparency(file: File, maxDim = 360): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new window.Image();
      img.onerror = () => resolve(rawUrl);
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const mime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        resolve(mime === 'image/jpeg' ? canvas.toDataURL('image/jpeg', 0.85) : canvas.toDataURL('image/png'));
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

const VALID_ADMIN_TABS: AdminTab[] = ['dashboard', 'tenants', 'payments', 'packages', 'legal', 'updates', 'security', 'settings', 'support', 'logs'];

const ADMIN_TAB_TITLES: Record<AdminTab, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Platform overview of recurring revenue, subscribed businesses, verified collections, and system health.',
  },
  tenants: {
    title: 'Businesses',
    subtitle: 'Manage subscribed shops, lock or unlock access, extend periods, review payment proofs, or remove inactive workspaces.',
  },
  payments: {
    title: 'Payments',
    subtitle: 'Verify external Airtel Money, TNM Mpamba, NBS Bank, and National Bank payment submissions.',
  },
  legal: {
    title: 'Legal & Compliance',
    subtitle: 'Manage MsikaFlo legal policies, publish versioned agreements for Malawi review, inspect customer acceptances, and trigger re-acceptance.',
  },
  updates: {
    title: 'System Update Broadcasts',
    subtitle: 'Alert all tenants immediately with scheduled update timing, duration, whether they can keep working normally, and read receipts.',
  },
  security: {
    title: 'Security Intelligence & Containment',
    subtitle: 'Monitor real-time threats, brute-force cooldowns, cross-tenant probes, backup heartbeats, alert delivery retries, and session revocations.',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Configure Indelible Technologies receiving accounts, the MsikaFlo system logo, and your Super Admin profile.',
  },
  packages: {
    title: 'Subscription Packages & Promotions',
    subtitle: 'Edit plan prices, workspace limits, features, and live promotions displayed on the Landing page and Billing.',
  },
  support: {
    title: 'Help Requests',
    subtitle: 'Review and respond to help messages sent by tenant businesses.',
  },
  logs: {
    title: 'Provisioning Logs',
    subtitle: 'Inspect automatic workspace creation status and any provisioning errors.',
  },
};

let cachedAdminOverview: OverviewResponse | null = null;
let inFlightOverview: Promise<void> | null = null;
let cachedAdminAnalytics: AdminAnalyticsResponse | null = null;
let inFlightAnalytics: Promise<void> | null = null;

export default function SuperAdminDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawQueryTab = searchParams.get('tab') || 'dashboard';
  const normalizedTab = (rawQueryTab === 'accounts' || rawQueryTab === 'branding' ? 'settings' : rawQueryTab) as AdminTab;
  const activeTab: AdminTab = VALID_ADMIN_TABS.includes(normalizedTab) ? normalizedTab : 'dashboard';
  const [data, setData] = useState<OverviewResponse | null>(() => cachedAdminOverview);
  const [analytics, setAnalytics] = useState<AdminAnalyticsResponse | null>(() => cachedAdminAnalytics);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [loading, setLoading] = useState(() => !cachedAdminOverview);
  const [editingPkg, setEditingPkg] = useState<{
    id: PackageId;
    name: string;
    tagline: string;
    monthlyPriceMwk: number;
    annualPriceMwk: number;
    trialDays: number;
    isActive: boolean;
    entitlements: SubscriptionPackageItem['entitlements'];
    promoEnabled: boolean;
    promoLabel: string;
    discountPercent: number;
    promoMonthlyPriceMwk: number;
    promoAnnualPriceMwk: number;
    promoEndsAtDate: string;
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [tenantPage, setTenantPage] = useState(1);
  const [loadingProofTxRef, setLoadingProofTxRef] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const platformLogoUrl = usePlatformLogo();
  const { user, authReady, updateProfile } = useAuthStore();
  const logoInputRef = useRef<HTMLInputElement>(null);
  const adminAvatarInputRef = useRef<HTMLInputElement>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const [logoDraft, setLogoDraft] = useState('');
  const [adminNameDraft, setAdminNameDraft] = useState(user?.name || 'Super Admin');
  const [adminPicDraft, setAdminPicDraft] = useState(user?.profilePic || '');
  const [deleteTarget, setDeleteTarget] = useState<OverviewResponse['tenants'][number] | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [tenantViewMode, setTenantViewMode] = useState<'active' | 'trash'>('active');
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<NonNullable<OverviewResponse['deletedTenants']>[number] | null>(null);
  const [permanentDeleteConfirmText, setPermanentDeleteConfirmText] = useState('');
  const [permanentDeleteAck, setPermanentDeleteAck] = useState(false);
  const [backupRestoreDraft, setBackupRestoreDraft] = useState<{
    fileName: string;
    payload: Record<string, any>;
    tenantId: string;
    businessName: string;
    ownerEmail: string;
    exportedAt: string;
    docCount: number;
    overwrite: boolean;
    requiresOverwrite: boolean;
    resultTempPasswords?: Array<{ email: string; tempPassword: string; role: string }>;
  } | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<OverviewResponse['tenants'][number] | null>(null);
  const [suspendReason, setSuspendReason] = useState('Your free trial or subscription period has ended. Please pay and upload payment proof to unlock your workspace.');
  const [lockConfirmed, setLockConfirmed] = useState(false);
  const [proofModal, setProofModal] = useState<{
    businessName: string;
    records: OverviewResponse['payments'];
    activeIndex: number;
  } | null>(null);
  const [accountsForm, setAccountsForm] = useState({
    airtelNumber: '',
    airtelName: 'Indelible Technologies',
    mpambaNumber: '',
    mpambaName: 'Indelible Technologies',
    nbsAccountNumber: '',
    nbsAccountName: 'Indelible Technologies',
    nbmAccountNumber: '',
    nbmAccountName: 'Indelible Technologies',
  });
  const [lifetimeForm, setLifetimeForm] = useState<LifetimeLicenceConfig>(DEFAULT_LIFETIME_LICENCE_CONFIG);
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'LIFETIME' | 'MONTHLY' | 'ANNUAL'>('ALL');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [legalOverview, setLegalOverview] = useState<{
    documents: Array<LegalDocumentItem & {
      draftVersion?: string;
      draftEffectiveDate?: string;
      draftContent?: string;
      draftUpdatedAt?: number;
      draftUpdatedBy?: string;
      createdBy?: string;
    }>;
    versionsByDoc: Record<string, Array<{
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
    }>>;
    acceptances: Array<{
      acceptanceId: string;
      tenantId: string;
      businessName?: string;
      userId: string;
      userEmail?: string;
      userRole: string;
      documentId: LegalDocumentKey;
      documentTitle: string;
      documentVersion: string;
      documentHash: string;
      acceptedAt: number;
      selectedPlan: string;
      purchaseRef?: string;
      scope: string;
    }>;
    tenantsRequiringReacceptance: Array<{
      tenantId: string;
      businessName: string;
      ownerEmail: string;
      pendingDocs: Array<{ id: string; title: string; version: string }>;
    }>;
  } | null>(null);
  const [legalLoading, setLegalLoading] = useState(false);
  const [selectedLegalKey, setSelectedLegalKey] = useState<LegalDocumentKey>('terms_of_service');
  const [legalDraftTitle, setLegalDraftTitle] = useState('');
  const [legalDraftVersion, setLegalDraftVersion] = useState('');
  const [legalDraftEffectiveDate, setLegalDraftEffectiveDate] = useState('');
  const [legalDraftContent, setLegalDraftContent] = useState('');
  const [legalRequiresReacc, setLegalRequiresReacc] = useState(false);
  const [legalNotifyCustomers, setLegalNotifyCustomers] = useState(false);
  const [legalSubTab, setLegalSubTab] = useState<'editor' | 'versions' | 'acceptances' | 'pending'>('editor');
  const [legalPreviewOpen, setLegalPreviewOpen] = useState(false);
  const [compareVerA, setCompareVerA] = useState('');
  const [compareVerB, setCompareVerB] = useState('');
  const [approveTarget, setApproveTarget] = useState<OverviewResponse['payments'][number] | null>(null);
  const [approveConfirmed, setApproveConfirmed] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<OverviewResponse['payments'][number] | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [tenantDetailsTarget, setTenantDetailsTarget] = useState<OverviewResponse['tenants'][number] | null>(null);
  const [grantLifetimeTarget, setGrantLifetimeTarget] = useState<OverviewResponse['tenants'][number] | null>(null);
  const [grantReason, setGrantReason] = useState('');
  const [grantPackageId, setGrantPackageId] = useState<PackageId>('enterprise');
  const [grantPaymentRef, setGrantPaymentRef] = useState('');
  const [grantAmountPaid, setGrantAmountPaid] = useState('');
  const [revokeLifetimeTarget, setRevokeLifetimeTarget] = useState<OverviewResponse['tenants'][number] | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeConfirmKeyword, setRevokeConfirmKeyword] = useState('');
  const [revokeNextStatus, setRevokeNextStatus] = useState<'suspended' | 'trial'>('suspended');
  const [securityOverview, setSecurityOverview] = useState<SecurityOverviewResponse | null>(null);
  const [securityLoading, setSecurityLoading] = useState(false);
  const [securitySeverityFilter, setSecuritySeverityFilter] = useState<'ALL' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');
  const [revokeUidInput, setRevokeUidInput] = useState('');
  const [revokeUidReason, setRevokeUidReason] = useState('');
  const [disableRevokedAccount, setDisableRevokedAccount] = useState(false);
  const [systemNoticesData, setSystemNoticesData] = useState<{
    activeNotice: SystemUpdateNoticeItem | null;
    notices: Array<SystemUpdateNoticeItem & { acknowledgedCount?: number; completedAt?: number | null }>;
    inspectNoticeId: string;
    acknowledgements: SystemNoticeAckItem[];
  } | null>(null);
  const [systemNoticesLoading, setSystemNoticesLoading] = useState(false);
  const [noticeTitleDraft, setNoticeTitleDraft] = useState('Scheduled System Upgrade & Performance Improvements');
  const [noticeMessageDraft, setNoticeMessageDraft] = useState(
    'Indelible Technologies is deploying security and performance improvements. No action is needed from your shop.',
  );
  const [noticeScheduleDraft, setNoticeScheduleDraft] = useState(() => {
    const dt = new Date(Date.now() + 15 * 60 * 1000 - new Date().getTimezoneOffset() * 60 * 1000);
    return dt.toISOString().slice(0, 16);
  });
  const [noticeDurationMinutes, setNoticeDurationMinutes] = useState(15);
  const [noticeUsabilityMode, setNoticeUsabilityMode] = useState<SystemUpdateUsabilityMode>('CONTINUE_NORMALLY');
  const [noticeSeverity, setNoticeSeverity] = useState<SystemUpdateSeverity>('INFO');

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchOverview = useCallback(async () => {
    if (inFlightOverview) return inFlightOverview;
    if (!cachedAdminOverview) {
      setLoading(true);
    }
    setLoadError(null);

    const run = (async () => {
      try {
        await Promise.race([
          auth.authStateReady(),
          new Promise<void>((resolve) => setTimeout(resolve, 5000)),
        ]);
        if (!SAAS_API_URL) {
          throw new Error('SaaS API URL is not configured for this build.');
        }
        let token = useAuthStore.getState().token || '';
        if (auth.currentUser) {
          try {
            token = await Promise.race([
              auth.currentUser.getIdToken(),
              new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Token refresh timed out')), 6000)),
            ]);
          } catch {
            if (!token) throw new Error('Authentication session timed out. Please refresh or sign in again.');
          }
        }
        if (!token) {
          throw new Error('Authentication session not found. Please sign in again.');
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        let res: Response;
        try {
          res = await fetch(`${SAAS_API_URL}/v1/admin/overview`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `Failed to load Admin Console (HTTP ${res.status}).`);
        cachedAdminOverview = json;
        if (!mountedRef.current) return;
        setData(json);
        setAdminNavCounts({
          tenants: Array.isArray(json.tenants) ? json.tenants.length : 0,
          payments: Array.isArray(json.payments) ? json.payments.length : 0,
          packages: Array.isArray(json.packages) ? json.packages.length : 0,
          support: Number(json.kpis?.openSupportTickets ?? 0),
          logs: Array.isArray(json.provisioningLogs) ? json.provisioningLogs.length : 0,
        });
        setAdminNotifications(Array.isArray(json.notifications) ? json.notifications : []);
        if (json.billingAccountsConfig) {
          setAccountsForm((prev) => ({ ...prev, ...json.billingAccountsConfig }));
        }
        if (json.lifetimeConfig) {
          setLifetimeForm(normalizeLifetimeLicenceConfig(json.lifetimeConfig));
        }
        if (json.branding && typeof json.branding.logoUrl === 'string') {
          setLogoDraft(json.branding.logoUrl);
          setCachedPlatformLogo(json.branding.logoUrl);
        }
        if (json.adminProfile) {
          const nextName = json.adminProfile.name || 'Super Admin';
          const nextPic = json.adminProfile.profilePic || '';
          setAdminNameDraft(nextName);
          setAdminPicDraft(nextPic);
          useAuthStore.setState((s) => ({
            user: s.user
              ? {
                  ...s.user,
                  name: nextName,
                  ...(nextPic ? { profilePic: nextPic } : {}),
                }
              : null,
          }));
        }
      } catch (err: any) {
        const msg =
          err?.name === 'AbortError'
            ? 'Request timed out while loading admin console. Check your network and retry.'
            : (err?.message || 'Admin overview unavailable.');
        if (mountedRef.current) {
          setLoadError(msg);
          if (!cachedAdminOverview) toast.error(msg);
        }
      } finally {
        inFlightOverview = null;
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    })();

    inFlightOverview = run;
    return run;
  }, []);

  const fetchAnalytics = useCallback(async (force = false) => {
    if (!force && cachedAdminAnalytics && !analytics) {
      setAnalytics(cachedAdminAnalytics);
    }
    if (inFlightAnalytics) return inFlightAnalytics;
    if (!cachedAdminAnalytics || force) setAnalyticsLoading(true);

    const run = (async () => {
      try {
        if (!SAAS_API_URL) return;
        let token = useAuthStore.getState().token || '';
        if (auth.currentUser) {
          token = await Promise.race([
            auth.currentUser.getIdToken(),
            new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Token timeout')), 5000)),
          ]).catch(() => token);
        }
        if (!token) return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const res = await fetch(`${SAAS_API_URL}/v1/admin/analytics`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          });
          if (!res.ok) return;
          const json = (await res.json()) as AdminAnalyticsResponse;
          cachedAdminAnalytics = json;
          if (mountedRef.current) setAnalytics(json);
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // non-blocking
      } finally {
        inFlightAnalytics = null;
        if (mountedRef.current) setAnalyticsLoading(false);
      }
    })();

    inFlightAnalytics = run;
    return run;
  }, [analytics]);

  useEffect(() => {
    if (authReady && activeTab === 'dashboard') {
      void fetchAnalytics();
    }
  }, [authReady, activeTab, fetchAnalytics]);

  const fetchLegalOverview = useCallback(async () => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setLegalLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/legal/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not load legal compliance overview.');
      setLegalOverview(json);
      const selectedDoc = (json.documents || []).find((d: any) => d.id === selectedLegalKey) || json.documents?.[0];
      if (selectedDoc) {
        setLegalDraftTitle(selectedDoc.title || '');
        setLegalDraftVersion(selectedDoc.draftVersion || selectedDoc.version || '');
        setLegalDraftEffectiveDate(selectedDoc.draftEffectiveDate || selectedDoc.effectiveDate || '');
        setLegalDraftContent(selectedDoc.draftContent || selectedDoc.content || '');
        setLegalRequiresReacc(Boolean(selectedDoc.requiresReacceptance));
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load legal documents.');
    } finally {
      setLegalLoading(false);
    }
  }, [selectedLegalKey]);

  useEffect(() => {
    if (authReady && activeTab === 'legal' && !legalOverview) {
      void fetchLegalOverview();
    }
  }, [authReady, activeTab, legalOverview, fetchLegalOverview]);

  const fetchSecurityOverview = useCallback(async () => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setSecurityLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/security/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not load security intelligence.');
      setSecurityOverview(json);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load Security Center.');
    } finally {
      setSecurityLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authReady && activeTab === 'security') {
      void fetchSecurityOverview();
    }
  }, [authReady, activeTab, fetchSecurityOverview]);

  const fetchSystemNotices = useCallback(async (noticeId?: string) => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setSystemNoticesLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const qs = noticeId ? `?noticeId=${encodeURIComponent(noticeId)}` : '';
      const res = await fetch(`${SAAS_API_URL}/v1/admin/system-notices${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not load system notices.');
      setSystemNoticesData(json);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load system notices.');
    } finally {
      setSystemNoticesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authReady && activeTab === 'updates') {
      void fetchSystemNotices();
    }
  }, [authReady, activeTab, fetchSystemNotices]);

  const publishSystemNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!SAAS_API_URL || !auth.currentUser) return;
    if (!noticeTitleDraft.trim() || !noticeMessageDraft.trim()) {
      toast.error('Enter an update title and activity details.');
      return;
    }
    setBusyKey('sys-notice:publish');
    try {
      const token = await auth.currentUser.getIdToken();
      const scheduledMs = noticeScheduleDraft ? Date.parse(noticeScheduleDraft) : Date.now();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/system-notices`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: noticeTitleDraft.trim(),
          message: noticeMessageDraft.trim(),
          scheduledStartAt: Number.isFinite(scheduledMs) ? scheduledMs : Date.now(),
          durationMinutes: Number(noticeDurationMinutes) || 15,
          usabilityMode: noticeUsabilityMode,
          severity: noticeSeverity,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not publish system notice.');
      toast.success(`Live popup sent to ${json.tenantsNotified ?? 0} active business(es).`);
      await fetchSystemNotices(json.notice?.id);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to publish notice.');
    } finally {
      setBusyKey(null);
    }
  };

  const completeSystemNotice = async (noticeId: string) => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setBusyKey(`sys-notice:complete:${noticeId}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/system-notices/${encodeURIComponent(noticeId)}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not mark update completed.');
      toast.success('Update marked completed and active popup cleared.');
      await fetchSystemNotices(noticeId);
    } catch (err: any) {
      toast.error(err?.message || 'Action failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const resolveSecurityIncident = async (incidentId: string) => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setBusyKey(`sec-res:${incidentId}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/security/incidents/${encodeURIComponent(incidentId)}/resolve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ note: 'Reviewed & resolved in Security Center' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not resolve incident.');
      toast.success('Security incident marked resolved.');
      await fetchSecurityOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Action failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const releaseSecurityBlock = async (blockId: string) => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setBusyKey(`sec-rel:${blockId}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/security/blocks/${encodeURIComponent(blockId)}/release`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ note: 'Manually released by Super Admin' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not release containment block.');
      toast.success('Containment block released.');
      await fetchSecurityOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Release failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const revokeAccountSession = async (uid: string, disableUser = false, reasonText?: string) => {
    const cleanUid = uid.trim();
    if (!cleanUid || !SAAS_API_URL || !auth.currentUser) return;
    setBusyKey(`sec-rev:${cleanUid}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/security/accounts/${encodeURIComponent(cleanUid)}/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          disableUser,
          reason: reasonText || 'Emergency Super Admin session revocation',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not revoke sessions.');
      toast.success(disableUser ? `Sessions revoked & account disabled (${cleanUid}).` : `Active tokens revoked for ${cleanUid}.`);
      setRevokeUidInput('');
      setRevokeUidReason('');
      await fetchSecurityOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Session revocation failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const selectLegalDocument = (key: LegalDocumentKey) => {
    setSelectedLegalKey(key);
    const doc = legalOverview?.documents.find((d) => d.id === key);
    if (doc) {
      setLegalDraftTitle(doc.title || '');
      setLegalDraftVersion(doc.draftVersion || doc.version || '');
      setLegalDraftEffectiveDate(doc.draftEffectiveDate || doc.effectiveDate || '');
      setLegalDraftContent(doc.draftContent || doc.content || '');
      setLegalRequiresReacc(Boolean(doc.requiresReacceptance));
      const vers = legalOverview?.versionsByDoc?.[key] || [];
      setCompareVerA(vers[0]?.versionId || '');
      setCompareVerB(vers[1]?.versionId || '');
    }
  };

  const saveLegalDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;
    setBusyKey(`legal-draft:${selectedLegalKey}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/legal/documents/${encodeURIComponent(selectedLegalKey)}/draft`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: legalDraftTitle,
          version: legalDraftVersion,
          effectiveDate: legalDraftEffectiveDate,
          content: legalDraftContent,
          requiresReacceptance: legalRequiresReacc,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save legal draft.');
      toast.success('Legal draft saved cleanly (published versions remain immutable).');
      await fetchLegalOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Save draft failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const publishLegalDocument = async () => {
    if (!auth.currentUser) return;
    setBusyKey(`legal-pub:${selectedLegalKey}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/legal/documents/${encodeURIComponent(selectedLegalKey)}/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          version: legalDraftVersion,
          effectiveDate: legalDraftEffectiveDate,
          content: legalDraftContent,
          requiresReacceptance: legalRequiresReacc,
          notifyCustomers: legalNotifyCustomers,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not publish legal version.');
      toast.success(
        `Published v${json.version}!${json.notifiedCount ? ` Notified ${json.notifiedCount} active tenant(s).` : ''}`,
      );
      await fetchLegalOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Publish failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const archiveLegalDocument = async (key: LegalDocumentKey) => {
    if (!auth.currentUser) return;
    setBusyKey(`legal-arch:${key}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/legal/documents/${encodeURIComponent(key)}/archive`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not archive document.');
      toast.success('Document status marked Archived (historical acceptance records preserved).');
      await fetchLegalOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Archive failed.');
    } finally {
      setBusyKey(null);
    }
  };

  useEffect(() => {
    if (authReady) {
      void fetchOverview();
      return;
    }
    const fallbackTimer = setTimeout(() => {
      void fetchOverview();
    }, 2500);
    return () => clearTimeout(fallbackTimer);
  }, [authReady, fetchOverview]);

  const mutateTenant = async (
    tenantId: string,
    payload: { subscriptionStatus?: SubscriptionStatus; suspensionReason?: string; packageId?: PackageId; extendDays?: number },
  ) => {
    if (!auth.currentUser) return;
    setBusyKey(tenantId);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/tenants/${encodeURIComponent(tenantId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to update tenant.');
      toast.success('Tenant updated.');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Update failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const confirmDeleteTenant = async () => {
    if (!auth.currentUser || !deleteTarget) return;
    if (deleteConfirmText.trim().toLowerCase() !== deleteTarget.businessName.trim().toLowerCase()) {
      toast.error(`Please type "${deleteTarget.businessName}" to confirm moving this business to Trash.`);
      return;
    }
    setBusyKey(`del:${deleteTarget.id}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/tenants/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          permanent: false,
          confirmBusinessName: deleteConfirmText.trim(),
          reason: deleteReason.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to move business to Trash.');
      toast.success(`Moved "${deleteTarget.businessName}" to Trash (restorable).`, {
        description: `${json.disabledAuthUsers ?? 0} login account(s) paused and all shop data preserved.`,
      });
      setDeleteTarget(null);
      setDeleteConfirmText('');
      setDeleteReason('');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Could not move business to Trash.');
    } finally {
      setBusyKey(null);
    }
  };

  const restoreTenant = async (tenantId: string, businessName: string) => {
    if (!auth.currentUser) return;
    setBusyKey(`restore:${tenantId}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/tenants/${encodeURIComponent(tenantId)}/restore`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to restore business.');
      toast.success(`Restored "${businessName}" from Trash.`, {
        description: `${json.restoredUsers ?? 0} login account(s) re-enabled and workspace reactivated.`,
      });
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Could not restore business.');
    } finally {
      setBusyKey(null);
    }
  };

  const exportTenantBackup = async (tenantId: string, slugOrName: string) => {
    if (!auth.currentUser) return;
    setBusyKey(`export:${tenantId}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/tenants/${encodeURIComponent(tenantId)}/export`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || 'Failed to export backup.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const safeName = slugOrName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || tenantId;
      const dateTag = new Date().toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = url;
      a.download = `msikaflo-backup-${safeName}-${dateTag}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded JSON backup for "${slugOrName}".`);
    } catch (err: any) {
      toast.error(err?.message || 'Backup export failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText);
      const tenantObj = parsed?.tenant && typeof parsed.tenant === 'object' ? parsed.tenant : {};
      const tenantId = String(parsed?.tenantId || tenantObj.id || '').trim();
      const businessName = String(
        tenantObj.businessName || parsed?.businessName || parsed?.collections?.settings?.[0]?.companyName || tenantId,
      ).trim();
      const ownerEmail = String(tenantObj.ownerEmail || parsed?.collections?.settings?.[0]?.email || '').trim();
      const colDocs: number = parsed?.collections
        ? Object.values(parsed.collections as Record<string, unknown[]>).reduce<number>(
            (s, arr) => s + (Array.isArray(arr) ? arr.length : 0),
            0,
          )
        : parsed?.records
          ? Object.values(parsed.records as Record<string, unknown>).reduce<number>(
              (s, val) => s + (Array.isArray(val) ? val.length : val ? 1 : 0),
              0,
            )
          : 0;
      if (!tenantId || colDocs === 0) {
        toast.error('Invalid or empty MsikaFlo backup JSON file.');
        return;
      }
      const alreadyActive = Boolean((data?.tenants || []).some((t) => t.id === tenantId));
      setBackupRestoreDraft({
        fileName: file.name,
        payload: parsed,
        tenantId,
        businessName: businessName || tenantId,
        ownerEmail,
        exportedAt: parsed?.exportedAt ? new Date(parsed.exportedAt).toLocaleString() : 'Unknown',
        docCount: colDocs,
        overwrite: false,
        requiresOverwrite: alreadyActive,
      });
    } catch {
      toast.error('Could not parse JSON backup file.');
    } finally {
      if (backupFileInputRef.current) backupFileInputRef.current.value = '';
    }
  };

  const confirmRestoreFromBackup = async () => {
    if (!auth.currentUser || !backupRestoreDraft) return;
    if (backupRestoreDraft.requiresOverwrite && !backupRestoreDraft.overwrite) {
      toast.error('Confirm overwriting the active shop first.');
      return;
    }
    setBusyKey('restore-backup');
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/tenants/restore-backup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          backup: backupRestoreDraft.payload,
          overwrite: backupRestoreDraft.overwrite,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409 && json.requiresOverwrite) {
        setBackupRestoreDraft((prev) => (prev ? { ...prev, requiresOverwrite: true } : prev));
        toast.error(json.error || 'Confirm overwrite to restore over active shop.');
        return;
      }
      if (!res.ok) throw new Error(json.error || 'Failed to restore from backup.');
      toast.success(`Restored "${json.businessName || backupRestoreDraft.businessName}" (${json.restoredDocs ?? 0} records).`);
      await fetchOverview();
      if (Array.isArray(json.tempPasswords) && json.tempPasswords.length > 0) {
        setBackupRestoreDraft((prev) => (prev ? { ...prev, resultTempPasswords: json.tempPasswords } : null));
      } else {
        setBackupRestoreDraft(null);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Backup restore failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const confirmPermanentDeleteTenant = async () => {
    if (!auth.currentUser || !permanentDeleteTarget) return;
    if (!permanentDeleteAck) {
      toast.error('Please check the acknowledgment box first.');
      return;
    }
    if (permanentDeleteConfirmText.trim().toLowerCase() !== permanentDeleteTarget.businessName.trim().toLowerCase()) {
      toast.error(`Please type "${permanentDeleteTarget.businessName}" to confirm permanent deletion.`);
      return;
    }
    setBusyKey(`perm:${permanentDeleteTarget.id}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/tenants/${encodeURIComponent(permanentDeleteTarget.id)}?permanent=true`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          permanent: true,
          confirmBusinessName: permanentDeleteConfirmText.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to permanently delete business.');
      toast.success(`Permanently deleted "${permanentDeleteTarget.businessName}".`, {
        description: `${json.deletedDocs ?? 0} records and ${json.deletedAuthUsers ?? 0} account(s) removed.`,
      });
      setPermanentDeleteTarget(null);
      setPermanentDeleteConfirmText('');
      setPermanentDeleteAck(false);
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Could not permanently delete business.');
    } finally {
      setBusyKey(null);
    }
  };

  const reviewPayment = async (txRef: string, approve: boolean, explicitReason?: string) => {
    if (!auth.currentUser) return;
    if (!approve && (!explicitReason || explicitReason.trim().length < 3)) {
      toast.error('Please enter a rejection reason (at least 3 characters).');
      return;
    }
    setBusyKey(txRef);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/payments/${encodeURIComponent(txRef)}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ approve, ...(approve ? {} : { reason: explicitReason?.trim() }) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Payment review failed.');
      toast.success(
        approve
          ? json.purchaseType === 'LIFETIME_LICENCE'
            ? 'Payment verified and Lifetime Licence permanently activated!'
            : 'Payment verified and subscription activated.'
          : 'Payment rejected and audit trail recorded.',
      );
      setProofModal(null);
      setApproveTarget(null);
      setApproveConfirmed(false);
      setRejectTarget(null);
      setRejectReason('');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Action failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const saveLifetimeConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;
    if (!Number.isFinite(Number(lifetimeForm.price)) || Number(lifetimeForm.price) <= 0) {
      toast.error('Lifetime Licence price must be greater than zero.');
      return;
    }
    setBusyKey('lifetime-config');
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/lifetime-config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          enabled: lifetimeForm.enabled,
          price: Number(lifetimeForm.price),
          currency: lifetimeForm.currency.trim().toUpperCase() || 'MWK',
          packageId: lifetimeForm.packageId,
          paymentInstructions: lifetimeForm.paymentInstructions.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to save Lifetime Licence settings.');
      if (json.lifetimeConfig) setLifetimeForm(normalizeLifetimeLicenceConfig(json.lifetimeConfig));
      toast.success('Lifetime Licence configuration saved.');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save configuration.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleGrantLifetime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !grantLifetimeTarget) return;
    if (grantReason.trim().length < 5) {
      toast.error('Please enter a valid administrative reason (at least 5 characters).');
      return;
    }
    setBusyKey(`grant-lt:${grantLifetimeTarget.id}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(
        `${SAAS_API_URL}/v1/admin/tenants/${encodeURIComponent(grantLifetimeTarget.id)}/lifetime/grant`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            reason: grantReason.trim(),
            packageId: grantPackageId,
            ...(grantPaymentRef.trim() ? { paymentRef: grantPaymentRef.trim() } : {}),
            ...(grantAmountPaid.trim() ? { amountPaid: Number(grantAmountPaid) || 0 } : {}),
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to grant Lifetime Licence.');
      toast.success(`Lifetime Licence granted to "${grantLifetimeTarget.businessName}".`);
      setGrantLifetimeTarget(null);
      setGrantReason('');
      setGrantPaymentRef('');
      setGrantAmountPaid('');
      setTenantDetailsTarget(null);
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Grant failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevokeLifetime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !revokeLifetimeTarget) return;
    if (revokeReason.trim().length < 5) {
      toast.error('Please enter a reason (at least 5 characters).');
      return;
    }
    if (revokeConfirmKeyword.trim().toUpperCase() !== 'REVOKE') {
      toast.error('Type REVOKE to confirm revoking this Lifetime Licence.');
      return;
    }
    setBusyKey(`revoke-lt:${revokeLifetimeTarget.id}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(
        `${SAAS_API_URL}/v1/admin/tenants/${encodeURIComponent(revokeLifetimeTarget.id)}/lifetime/revoke`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            reason: revokeReason.trim(),
            confirmKeyword: revokeConfirmKeyword.trim(),
            nextStatus: revokeNextStatus,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to revoke Lifetime Licence.');
      toast.success(`Lifetime Licence revoked for "${revokeLifetimeTarget.businessName}".`);
      setRevokeLifetimeTarget(null);
      setRevokeReason('');
      setRevokeConfirmKeyword('');
      setTenantDetailsTarget(null);
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Revoke failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const resolveTicket = async (ticketId: string) => {
    if (!auth.currentUser) return;
    setBusyKey(ticketId);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/support/${encodeURIComponent(ticketId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: 'RESOLVED' }),
      });
      if (!res.ok) throw new Error('Failed to mark help request resolved.');
      toast.success('Help request marked resolved.');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const openPackageEditor = (pkg: OverviewResponse['packages'][number]) => {
    const endsAtMs = pkg.promotion?.endsAt;
    const endsAtDate =
      typeof endsAtMs === 'number' && endsAtMs > 0
        ? new Date(endsAtMs).toISOString().slice(0, 10)
        : '';
    setEditingPkg({
      id: pkg.id,
      name: pkg.name,
      tagline: pkg.tagline,
      monthlyPriceMwk: Number(pkg.monthlyPriceMwk) || 0,
      annualPriceMwk: Number(pkg.annualPriceMwk) || 0,
      trialDays: Number(pkg.trialDays) || 14,
      isActive: pkg.isActive !== false,
      entitlements: { ...pkg.entitlements },
      promoEnabled: Boolean(pkg.promotion?.enabled),
      promoLabel: String(pkg.promotion?.label || 'Limited Promo'),
      discountPercent: Number(pkg.promotion?.discountPercent || 20),
      promoMonthlyPriceMwk:
        Number(pkg.promotion?.promoMonthlyPriceMwk || 0) ||
        Math.round((Number(pkg.monthlyPriceMwk) || 0) * 0.8),
      promoAnnualPriceMwk:
        Number(pkg.promotion?.promoAnnualPriceMwk || 0) ||
        Math.round((Number(pkg.annualPriceMwk) || 0) * 0.8),
      promoEndsAtDate: endsAtDate,
    });
  };

  const savePackageChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPkg || !auth.currentUser) return;
    setBusyKey(`pkg:${editingPkg.id}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const endsAt = editingPkg.promoEndsAtDate
        ? new Date(`${editingPkg.promoEndsAtDate}T23:59:59.999Z`).getTime()
        : null;
      const res = await fetch(`${SAAS_API_URL}/v1/admin/packages/${editingPkg.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: editingPkg.name.trim(),
          tagline: editingPkg.tagline.trim(),
          monthlyPriceMwk: Number(editingPkg.monthlyPriceMwk),
          annualPriceMwk: Number(editingPkg.annualPriceMwk),
          trialDays: Number(editingPkg.trialDays),
          isActive: editingPkg.isActive,
          entitlements: editingPkg.entitlements,
          promotion: {
            enabled: editingPkg.promoEnabled,
            label: editingPkg.promoLabel.trim(),
            discountPercent: Number(editingPkg.discountPercent) || 0,
            promoMonthlyPriceMwk: Number(editingPkg.promoMonthlyPriceMwk) || 0,
            promoAnnualPriceMwk: Number(editingPkg.promoAnnualPriceMwk) || 0,
            endsAt,
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save package changes.');
      toast.success(
        editingPkg.promoEnabled
          ? `${editingPkg.name} updated with live promotion!`
          : `${editingPkg.name} package updated.`,
      );
      setEditingPkg(null);
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Package save failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const togglePackagePromoQuick = async (pkg: OverviewResponse['packages'][number], enable: boolean) => {
    if (!auth.currentUser) return;
    setBusyKey(`pkg:${pkg.id}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/packages/${pkg.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...pkg,
          promotion: {
            enabled: enable,
            label: pkg.promotion?.label || '20% OFF',
            discountPercent: pkg.promotion?.discountPercent || 20,
            promoMonthlyPriceMwk: pkg.promotion?.promoMonthlyPriceMwk || Math.round(pkg.monthlyPriceMwk * 0.8),
            promoAnnualPriceMwk: pkg.promotion?.promoAnnualPriceMwk || Math.round(pkg.annualPriceMwk * 0.8),
            endsAt: pkg.promotion?.endsAt || null,
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not toggle promotion.');
      toast.success(enable ? `${pkg.name} promotion activated on Landing page.` : `${pkg.name} promotion ended.`);
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Could not update promotion.');
    } finally {
      setBusyKey(null);
    }
  };

  const saveAccountsConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;
    setBusyKey('accounts');
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/billing-accounts`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(accountsForm),
      });
      if (!res.ok) throw new Error('Failed to save payment receiving accounts.');
      toast.success('Receiving accounts updated across all tenant billing screens.');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Save failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleLogoFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select a PNG, JPEG, SVG, or WebP logo file.');
      return;
    }
    try {
      const resized = await resizeLogoPreserveTransparency(file, 360);
      setLogoDraft(resized);
    } catch (err: any) {
      toast.error(err?.message || 'Could not process logo image.');
    } finally {
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const saveBrandingLogo = async (nextUrl?: string) => {
    if (!auth.currentUser) return;
    const finalUrl = nextUrl !== undefined ? nextUrl : logoDraft;
    setBusyKey('branding');
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/branding`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ logoUrl: finalUrl }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save MsikaFlo logo.');
      setLogoDraft(finalUrl);
      setCachedPlatformLogo(finalUrl);
      toast.success(finalUrl ? 'MsikaFlo platform logo updated across the system.' : 'MsikaFlo logo reset to default.');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Logo update failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAdminAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const compressed = await compressDataUrl(String(reader.result || ''), 320, 0.72);
        setAdminPicDraft(compressed);
      };
      reader.readAsDataURL(file);
    } finally {
      if (adminAvatarInputRef.current) adminAvatarInputRef.current.value = '';
    }
  };

  const saveAdminProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('adminProfile');
    try {
      await updateProfile(adminNameDraft.trim() || 'Super Admin', adminPicDraft);
      toast.success('Super Admin profile saved.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not update profile.');
    } finally {
      setBusyKey(null);
    }
  };

  const TENANTS_PAGE_SIZE = 25;
  const trashedTenantsList = data?.deletedTenants || [];
  const filteredTenants = (data?.tenants || []).filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      t.businessName.toLowerCase().includes(q) ||
      t.slug.toLowerCase().includes(q) ||
      t.ownerEmail.toLowerCase().includes(q) ||
      t.city.toLowerCase().includes(q)
    );
  });
  const filteredTrashedTenants = trashedTenantsList.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      t.businessName.toLowerCase().includes(q) ||
      t.slug.toLowerCase().includes(q) ||
      t.ownerEmail.toLowerCase().includes(q) ||
      t.city.toLowerCase().includes(q)
    );
  });
  const totalTenantPages = Math.max(1, Math.ceil(filteredTenants.length / TENANTS_PAGE_SIZE));
  const safeTenantPage = Math.min(tenantPage, totalTenantPages);
  const paginatedTenants = filteredTenants.slice(
    (safeTenantPage - 1) * TENANTS_PAGE_SIZE,
    safeTenantPage * TENANTS_PAGE_SIZE,
  );

  useEffect(() => {
    setTenantPage(1);
  }, [search]);

  const loadPaymentProofImage = useCallback(async (txRef: string) => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setLoadingProofTxRef(txRef);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/payments/${encodeURIComponent(txRef)}/proof`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not load proof image.');
      const img = String(json.proofImage || '');
      setData((prev) =>
        prev
          ? {
              ...prev,
              payments: prev.payments.map((p) => (p.txRef === txRef ? { ...p, proofImage: img } : p)),
            }
          : prev,
      );
      setProofModal((prev) =>
        prev
          ? {
              ...prev,
              records: prev.records.map((r) => (r.txRef === txRef ? { ...r, proofImage: img } : r)),
            }
          : prev,
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load payment proof screenshot.');
    } finally {
      setLoadingProofTxRef((cur) => (cur === txRef ? null : cur));
    }
  }, []);

  const openPaymentProofModal = (
    businessName: string,
    records: OverviewResponse['payments'],
    activeIndex = 0,
  ) => {
    setProofModal({ businessName, records, activeIndex });
    const activeRec = records[activeIndex];
    if (activeRec && activeRec.hasProofImage && !activeRec.proofImage) {
      void loadPaymentProofImage(activeRec.txRef);
    }
  };

  const openBusinessProofs = (tenantId: string, businessName: string) => {
    const records = (data?.payments || []).filter((p) => p.tenantId === tenantId);
    const pendingIdx = records.findIndex((r) => r.status === 'PENDING_MANUAL');
    openPaymentProofModal(businessName, records, pendingIdx >= 0 ? pendingIdx : 0);
  };

  return (
    <div className="p-2 sm:p-4 md:p-6 w-full space-y-6 pb-24">

      {data && (
        <>
          {/* Active Section Header Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 px-4 sm:px-6 py-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                {activeTab === 'dashboard' && <LayoutDashboard size={19} />}
                {activeTab === 'tenants' && <Building2 size={19} />}
                {activeTab === 'payments' && <CreditCard size={19} />}
                {activeTab === 'packages' && <Tag size={19} />}
                {activeTab === 'legal' && <FileText size={19} />}
                {activeTab === 'updates' && <Megaphone size={19} />}
                {activeTab === 'security' && <ShieldAlert size={19} />}
                {activeTab === 'settings' && <SettingsIcon size={19} />}
                {activeTab === 'support' && <LifeBuoy size={19} />}
                {activeTab === 'logs' && <Activity size={19} />}
              </div>
              <div className="min-w-0">
                <h2 className="text-lg sm:text-xl font-black tracking-tight text-slate-900">
                  {ADMIN_TAB_TITLES[activeTab].title}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">{ADMIN_TAB_TITLES[activeTab].subtitle}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loading}
                onClick={() => void fetchOverview()}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
              {getPushPermissionState() === 'default' && user?.id && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await requestPushPermission(user.id, { isSuperAdmin: true });
                    if (res.success) toast.success('Push alerts enabled for locked tenants.');
                    else toast.error(res.error || 'Could not enable push alerts.');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Bell size={14} />
                  <span>Enable Lock Alerts</span>
                </button>
              )}
            </div>
          </div>

          {/* Dashboard Tab (KPI Summary + Lock Alerts + Quick Links) */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {/* Pre-Midnight Automatic Cloud Backup Status */}
              {(() => {
                const b = data.dailyBackupStatus;
                const isFresh = Boolean(b?.lastSuccessAt && Date.now() - b.lastSuccessAt < 26 * 60 * 60 * 1000);
                const isFailed = b?.status === 'FAILED';
                return (
                  <div
                    className={`p-3.5 rounded-2xl border flex flex-wrap items-center justify-between gap-2 text-xs shadow-xs ${
                      isFailed || (b && !isFresh)
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : isFresh
                          ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {isFresh && !isFailed ? (
                        <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle size={16} className={isFailed ? 'text-rose-600 shrink-0' : 'text-amber-600 shrink-0'} />
                      )}
                      <div>
                        <span className="font-black">Nightly Pre-Midnight Auto-Backup (23:35 CAT): </span>
                        {b?.lastSuccessAt ? (
                          <span>
                            Last snapshot <strong>{new Date(b.lastSuccessAt).toLocaleString()}</strong> ({b.tenantCount} shops, {b.totalDocs.toLocaleString()} records)
                            {isFailed && b.error ? ` — Latest attempt failed: ${b.error}` : ''}
                          </span>
                        ) : (
                          <span>Scheduled automatically via GitHub Actions at 23:35 CAT (with 23:52 CAT safety net).</span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSearchParams({ tab: 'tenants' })}
                      className="px-3 py-1 rounded-lg bg-white/90 hover:bg-white border border-slate-200 text-slate-700 font-bold text-[11px] cursor-pointer"
                    >
                      Manage Backups &amp; Trash
                    </button>
                  </div>
                );
              })()}
              {(data.notifications || []).some((n) => n.read !== true) && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-amber-900 font-black text-xs sm:text-sm">
                      <Bell size={16} className="text-amber-700 shrink-0" />
                      <span>
                        Workspace Lock Alerts ({(data.notifications || []).filter((n) => n.read !== true).length})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await markAdminNotificationsRead();
                        setData((prev) =>
                          prev
                            ? { ...prev, notifications: (prev.notifications || []).map((n) => ({ ...n, read: true })) }
                            : prev,
                        );
                      }}
                      className="px-3 py-1 rounded-lg bg-white hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-bold cursor-pointer"
                    >
                      Mark All Read
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {(data.notifications || [])
                      .filter((n) => n.read !== true)
                      .slice(0, 5)
                      .map((n) => (
                        <div
                          key={n.id}
                          className="p-2.5 rounded-xl bg-white border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <span className="font-black text-slate-900">{n.businessName}</span>{' '}
                            <span className="text-slate-500">({n.ownerEmail})</span>
                            <div className="text-slate-700 font-medium">{n.reason}</div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await markAdminNotificationsRead(n.id);
                              setData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      notifications: (prev.notifications || []).map((x) =>
                                        x.id === n.id ? { ...x, read: true } : x,
                                      ),
                                    }
                                  : prev,
                              );
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] shrink-0 cursor-pointer self-start sm:self-center"
                          >
                            Dismiss
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* KPI Cards (shown exclusively on Dashboard) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-gradient-to-br from-emerald-50/90 via-white to-white rounded-2xl border border-emerald-200/80 border-t-4 border-t-emerald-500 p-5 shadow-xs transition-all">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-emerald-900/75 font-bold uppercase tracking-wider">Monthly Recurring Revenue</span>
                    <span className="w-9 h-9 rounded-xl bg-emerald-100/90 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                      <DollarSign size={17} />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-slate-900 mt-2 tabular-nums">
                    MK {data.kpis.mrrMwk.toLocaleString()}
                  </p>
                  <div className="mt-2 pt-2 border-t border-emerald-100/80 flex items-center justify-between text-[11px] text-slate-600">
                    <span>Annualized (ARR)</span>
                    <span className="font-bold text-emerald-800 tabular-nums">MK {data.kpis.arrMwk.toLocaleString()}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSearchParams({ tab: 'tenants' })}
                  className="bg-gradient-to-br from-blue-50/90 via-white to-white hover:border-blue-300 hover:shadow-md hover:-translate-y-0.5 rounded-2xl border border-blue-200/80 border-t-4 border-t-blue-600 p-5 shadow-xs text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-blue-900/75 font-bold uppercase tracking-wider">Subscribed Businesses</span>
                    <span className="w-9 h-9 rounded-xl bg-blue-100/90 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                      <Building2 size={17} />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-slate-900 mt-2 tabular-nums">{data.kpis.totalTenants}</p>
                  <div className="mt-2 pt-2 border-t border-blue-100/80 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 font-medium">
                    <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> {data.kpis.active} Active</span>
                    <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-teal-600" /> {data.kpis.lifetimeTenants ?? 0} Lifetime</span>
                    <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-blue-500" /> {data.kpis.trial} Trial</span>
                    <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" /> {data.kpis.suspended} Locked</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSearchParams({ tab: 'payments' })}
                  className="bg-gradient-to-br from-indigo-50/90 via-white to-white hover:border-indigo-300 hover:shadow-md hover:-translate-y-0.5 rounded-2xl border border-indigo-200/80 border-t-4 border-t-indigo-600 p-5 shadow-xs text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-indigo-900/75 font-bold uppercase tracking-wider">Verified Collections</span>
                    <span className="w-9 h-9 rounded-xl bg-indigo-100/90 border border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                      <CreditCard size={17} />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-slate-900 mt-2 tabular-nums">
                    MK {data.kpis.verifiedRevenueMwk.toLocaleString()}
                  </p>
                  <div className="mt-2 pt-2 border-t border-indigo-100/80 flex items-center justify-between text-[11px]">
                    <span className={data.kpis.pendingManualPayments > 0 ? 'text-amber-700 font-bold' : 'text-indigo-800/75 font-medium'}>
                      {data.kpis.pendingManualPayments} manual proof(s) awaiting review
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSearchParams({ tab: 'support' })}
                  className="bg-gradient-to-br from-rose-50/85 via-white to-white hover:border-rose-300 hover:shadow-md hover:-translate-y-0.5 rounded-2xl border border-rose-200/80 border-t-4 border-t-rose-500 p-5 shadow-xs text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-rose-900/75 font-bold uppercase tracking-wider">Platform Health</span>
                    <span className="w-9 h-9 rounded-xl bg-rose-100/90 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0 group-hover:bg-rose-600 group-hover:text-white transition-colors">
                      <Activity size={17} />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-slate-900 mt-2 tabular-nums">
                    {data.kpis.openSupportTickets} Open Help Request{data.kpis.openSupportTickets === 1 ? '' : 's'}
                  </p>
                  <div className="mt-2 pt-2 border-t border-rose-100/80 text-[11px] text-slate-600 font-medium">
                    {data.kpis.failedProvisions} failed provision log(s)
                  </div>
                </button>
              </div>

              {/* Subscription & Platform Growth Analytics (privacy-safe: no private shop sales data) */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-black text-sm text-slate-900 flex items-center gap-2">
                      <TrendingUp size={16} className="text-blue-600" /> Subscription &amp; Platform Growth
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      7-day onboarding, plan distribution, and verified subscription collections across MsikaFlo.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {analytics && (
                      <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                        {analytics.provisioningSuccessRate}% Setup Reliability
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={analyticsLoading}
                      onClick={() => void fetchAnalytics(true)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw size={13} className={analyticsLoading ? 'animate-spin' : ''} />
                      <span>{analyticsLoading ? 'Updating...' : 'Refresh Growth'}</span>
                    </button>
                  </div>
                </div>

                {analytics ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-white rounded-2xl border border-emerald-200/80 border-t-4 border-t-emerald-500 p-5 shadow-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="font-black text-xs text-slate-800">Plan Mix &amp; 7-Day New Business Signups</h4>
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-100/80 text-[10px] font-bold text-emerald-800">Onboarding</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        {analytics.packageBreakdown.map((pkg) => {
                          const tone =
                            pkg.packageId === 'enterprise'
                              ? 'bg-indigo-50/90 border-indigo-200/90 text-indigo-700'
                              : pkg.packageId === 'professional'
                                ? 'bg-blue-50/90 border-blue-200/90 text-blue-700'
                                : 'bg-sky-50/90 border-sky-200/90 text-sky-700';
                          return (
                            <div key={pkg.packageId} className={`p-3 rounded-xl border text-xs ${tone}`}>
                              <div className="font-bold text-slate-700 text-[11px]">{pkg.label}</div>
                              <div className="text-lg font-black tabular-nums mt-0.5">{pkg.total}</div>
                              <div className="text-[10px] text-slate-600">
                                {pkg.active}A &bull; {pkg.trial}T &bull; {pkg.locked}L
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="h-44 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={analytics.dailyTrend} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} axisLine={false} tickLine={false} />
                            <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '12px', border: '1px solid #e2e8f0', boxShadow: '0 8px 20px -4px rgba(15,23,42,0.08)' }} />
                            <Bar dataKey="signups" name="New Signups" fill="#10b981" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-blue-200/80 border-t-4 border-t-blue-600 p-5 shadow-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="font-black text-xs text-slate-800">7-Day Verified Subscription Collections</h4>
                        <span className="px-2.5 py-0.5 rounded-full bg-indigo-100/80 text-[10px] font-bold text-indigo-800">MWK</span>
                      </div>
                      <div className="h-60 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={analytics.dailyTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} axisLine={false} tickLine={false} />
                            <Tooltip
                              formatter={(val: any) => [`MK ${Number(val || 0).toLocaleString()}`, 'Collections']}
                              contentStyle={{ fontSize: '12px', borderRadius: '12px', border: '1px solid #e2e8f0', boxShadow: '0 8px 20px -4px rgba(15,23,42,0.08)' }}
                            />
                            <Bar dataKey="verifiedPaymentsMwk" name="Verified Payments (MK)" fill="#2563eb" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white rounded-2xl border border-slate-200 p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 size={16} className="animate-spin text-blue-600" />
                    <span>Loading platform growth metrics...</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tenants Tab */}
          {activeTab === 'tenants' && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-black text-sm text-slate-800 mr-2">Registered Customer Businesses</span>
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setTenantViewMode('active')}
                      className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                        tenantViewMode === 'active'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Active ({(data.tenants || []).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTenantViewMode('trash')}
                      className={`px-3 py-1 rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer ${
                        tenantViewMode === 'trash'
                          ? 'bg-white text-rose-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Trash2 size={12} />
                      <span>Trash ({trashedTenantsList.length})</span>
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={backupFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={handleBackupFileSelected}
                  />
                  <button
                    type="button"
                    onClick={() => backupFileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Upload size={13} />
                    <span>Upload Backup (.json)</span>
                  </button>
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter by business name, slug, city, or email..."
                    className="px-3 py-1.5 border border-slate-200 rounded-xl text-xs w-full sm:w-72"
                  />
                </div>
              </div>

              {tenantViewMode === 'active' ? (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                        <tr>
                          <th className="p-3">Business</th>
                          <th className="p-3">Owner / City</th>
                          <th className="p-3">Plan</th>
                          <th className="p-3">Status</th>
                          <th className="p-3">Expiry</th>
                          <th className="p-3">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {paginatedTenants.map((t) => {
                          const tenantPayments = (data?.payments || []).filter((p) => p.tenantId === t.id);
                          const pendingCountForTenant = tenantPayments.filter((p) => p.status === 'PENDING_MANUAL').length;
                          const tenantIsLifetime = Boolean(t.isLifetime || t.licenceType === 'lifetime' || t.billingCycle === 'lifetime');
                          return (
                          <tr key={t.id} className="hover:bg-slate-50">
                            <td className="p-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-slate-900">{t.businessName}</span>
                                {tenantIsLifetime && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-black uppercase inline-flex items-center gap-0.5">
                                    <Award size={9} /> Lifetime
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-slate-400">
                                /s/{t.slug} &bull; {t.id}
                              </div>
                            </td>
                            <td className="p-3">
                              <div className="text-slate-800">{t.ownerEmail}</div>
                              <div className="text-[11px] text-slate-500">{t.city} &bull; {t.phone}</div>
                            </td>
                            <td className="p-3 capitalize font-semibold">
                              <div>{t.packageId} ({tenantIsLifetime ? 'lifetime' : t.billingCycle})</div>
                              <div className="text-[10px] text-slate-500 uppercase">
                                {tenantIsLifetime ? 'Permanent Licence' : (t.licenceType || t.subscriptionStatus)}
                              </div>
                            </td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                t.subscriptionStatus === 'active'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : t.subscriptionStatus === 'trial'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-amber-100 text-amber-800'
                              }`}>
                                {t.subscriptionStatus === 'suspended' ? 'suspended' : t.subscriptionStatus}
                              </span>
                              {t.subscriptionStatus === 'suspended' && t.suspensionReason && (
                                <div className="text-[10px] text-slate-600 mt-1 max-w-[180px] line-clamp-2" title={t.suspensionReason}>
                                  {t.suspensionReason}
                                </div>
                              )}
                            </td>
                            <td className="p-3 text-slate-600">
                              {tenantIsLifetime ? (
                                <span className="font-bold text-emerald-700">None (Lifetime)</span>
                              ) : (
                                new Date(t.currentPeriodEnd || t.trialEndsAt || 0).toLocaleDateString()
                              )}
                            </td>
                            <td className="p-3">
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setTenantDetailsTarget(t)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ShieldCheck size={12} />
                                  <span>Details</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openBusinessProofs(t.id, t.businessName)}
                                  className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 cursor-pointer ${
                                    pendingCountForTenant > 0
                                      ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                                      : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700'
                                  }`}
                                >
                                  <Eye size={12} />
                                  <span>Proofs</span>
                                  {pendingCountForTenant > 0 && (
                                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-600 text-white text-[9px]">
                                      {pendingCountForTenant}
                                    </span>
                                  )}
                                </button>
                                {!tenantIsLifetime && (
                                  <button
                                    type="button"
                                    disabled={busyKey === t.id}
                                    onClick={() => mutateTenant(t.id, { subscriptionStatus: 'active', extendDays: 30 })}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold cursor-pointer"
                                  >
                                    +30d Active
                                  </button>
                                )}
                                {t.subscriptionStatus !== 'suspended' ? (
                                  <button
                                    type="button"
                                    disabled={busyKey === t.id}
                                    onClick={() => {
                                      setSuspendTarget(t);
                                      setLockConfirmed(false);
                                      setSuspendReason('Your free trial or subscription period has ended. Please pay and upload payment proof to unlock your workspace.');
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold cursor-pointer"
                                  >
                                    Lock
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busyKey === t.id}
                                    onClick={() => mutateTenant(t.id, { subscriptionStatus: 'active' })}
                                    className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold cursor-pointer"
                                  >
                                    Unlock
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busyKey === `export:${t.id}`}
                                  onClick={() => void exportTenantBackup(t.id, t.slug || t.businessName)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
                                  title="Download full JSON backup of this business"
                                >
                                  {busyKey === `export:${t.id}` ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                                  <span>Backup</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === t.id || busyKey === `del:${t.id}`}
                                  onClick={() => {
                                    setDeleteTarget(t);
                                    setDeleteConfirmText('');
                                    setDeleteReason('');
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-rose-100 text-slate-600 hover:text-rose-700 font-bold inline-flex items-center gap-1 cursor-pointer transition"
                                  title="Move business to Trash (restorable)"
                                >
                                  <Trash2 size={12} />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {filteredTenants.length > TENANTS_PAGE_SIZE && (
                    <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50 text-xs">
                      <span className="text-slate-600">
                        Showing {(safeTenantPage - 1) * TENANTS_PAGE_SIZE + 1}–{Math.min(safeTenantPage * TENANTS_PAGE_SIZE, filteredTenants.length)} of {filteredTenants.length} businesses
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeTenantPage <= 1}
                          onClick={() => setTenantPage((p) => Math.max(1, p - 1))}
                          className="p-1.5 border border-slate-200 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <span className="px-2 font-bold text-slate-700">
                          Page {safeTenantPage} / {totalTenantPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeTenantPage >= totalTenantPages}
                          onClick={() => setTenantPage((p) => Math.min(totalTenantPages, p + 1))}
                          className="p-1.5 border border-slate-200 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="overflow-x-auto">
                  {filteredTrashedTenants.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-500 space-y-1">
                      <Trash2 size={24} className="mx-auto text-slate-300 mb-2" />
                      <div className="font-bold text-slate-700">Trash is empty</div>
                      <p>Businesses moved to Trash stay restorable here with all records and login credentials intact until permanently purged.</p>
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="bg-rose-50/70 text-rose-800 uppercase text-[10px]">
                        <tr>
                          <th className="p-3">Business</th>
                          <th className="p-3">Owner</th>
                          <th className="p-3">Deleted Details</th>
                          <th className="p-3">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredTrashedTenants.map((t) => (
                          <tr key={t.id} className="hover:bg-slate-50">
                            <td className="p-3">
                              <div className="font-bold text-slate-900">{t.businessName}</div>
                              <div className="text-[11px] font-mono text-slate-400">
                                ID: {t.id} &bull; /s/{t.slug}
                              </div>
                            </td>
                            <td className="p-3">
                              <div className="text-slate-800">{t.ownerEmail}</div>
                              <div className="text-[11px] text-slate-500">{t.city} &bull; {t.phone}</div>
                            </td>
                            <td className="p-3 text-slate-600">
                              <div className="font-semibold text-rose-700">
                                Deleted {t.deletedAt ? new Date(t.deletedAt).toLocaleString() : ''}
                              </div>
                              {t.deletedBy && <div className="text-[11px] text-slate-500">By: {t.deletedBy}</div>}
                              {t.deleteReason && <div className="text-[11px] text-slate-600 mt-0.5">{t.deleteReason}</div>}
                            </td>
                            <td className="p-3">
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyKey === `restore:${t.id}`}
                                  onClick={() => void restoreTenant(t.id, t.businessName)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {busyKey === `restore:${t.id}` ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                                  <span>Restore</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `export:${t.id}`}
                                  onClick={() => void exportTenantBackup(t.id, t.slug || t.businessName)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {busyKey === `export:${t.id}` ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                                  <span>Backup (.json)</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `perm:${t.id}`}
                                  onClick={() => {
                                    setPermanentDeleteTarget(t);
                                    setPermanentDeleteConfirmText('');
                                    setPermanentDeleteAck(false);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                  <span>Delete Forever</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Payments Tab */}
          {activeTab === 'payments' && (() => {
            const getPurchaseType = (p: OverviewResponse['payments'][number]): PurchaseType => {
              if (p.purchaseType === 'LIFETIME_LICENCE' || p.billingCycle === 'lifetime') return 'LIFETIME_LICENCE';
              if (p.purchaseType === 'ANNUAL' || p.billingCycle === 'annual') return 'ANNUAL';
              if (p.purchaseType === 'MONTHLY' || p.billingCycle === 'monthly') return 'MONTHLY';
              return 'OTHER';
            };
            const formatPurchaseLabel = (pt: PurchaseType) =>
              pt === 'LIFETIME_LICENCE'
                ? 'Lifetime Licence'
                : pt === 'ANNUAL'
                  ? 'Annual Subscription'
                  : pt === 'MONTHLY'
                    ? 'Monthly Subscription'
                    : 'Other';
            const q = paymentSearch.trim().toLowerCase();
            const filteredPayments = data.payments.filter((p) => {
              const pt = getPurchaseType(p);
              if (paymentFilter === 'PENDING' && p.status !== 'PENDING_MANUAL' && p.status !== 'PENDING') return false;
              if (paymentFilter === 'VERIFIED' && p.status !== 'VERIFIED') return false;
              if (paymentFilter === 'REJECTED' && p.status !== 'REJECTED') return false;
              if (paymentFilter === 'LIFETIME' && pt !== 'LIFETIME_LICENCE') return false;
              if (paymentFilter === 'MONTHLY' && pt !== 'MONTHLY') return false;
              if (paymentFilter === 'ANNUAL' && pt !== 'ANNUAL') return false;
              if (!q) return true;
              return (
                p.txRef.toLowerCase().includes(q) ||
                String(p.gatewayReference || '').toLowerCase().includes(q) ||
                String(p.businessName || '').toLowerCase().includes(q) ||
                String(p.tenantId || '').toLowerCase().includes(q) ||
                String(p.channel || '').toLowerCase().includes(q)
              );
            });
            const openTenantFromPayment = (tenantId: string) => {
              const matched = data.tenants.find((t) => t.id === tenantId);
              if (matched) {
                setTenantDetailsTarget(matched);
              } else {
                toast.info('Tenant not found in active businesses list (may be in Trash).');
              }
            };
            const lifetimeCount = data.payments.filter((p) => getPurchaseType(p) === 'LIFETIME_LICENCE').length;
            const monthlyCount = data.payments.filter((p) => getPurchaseType(p) === 'MONTHLY').length;
            const annualCount = data.payments.filter((p) => getPurchaseType(p) === 'ANNUAL').length;
            const pendingCount = data.payments.filter((p) => p.status === 'PENDING_MANUAL' || p.status === 'PENDING').length;
            const verifiedCount = data.payments.filter((p) => p.status === 'VERIFIED').length;
            const rejectedCount = data.payments.filter((p) => p.status === 'REJECTED').length;

            return (
              <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-xs">
                {/* Payments Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 p-4 border-b border-slate-100 bg-slate-50/40 text-xs">
                  <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Total</div>
                    <div className="text-base font-black text-slate-900">{data.payments.length}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-[10px] font-bold uppercase text-amber-800">Pending</div>
                    <div className="text-base font-black text-amber-950">{pendingCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-[10px] font-bold uppercase text-emerald-800">Verified</div>
                    <div className="text-base font-black text-emerald-950">{verifiedCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-[10px] font-bold uppercase text-rose-800">Rejected</div>
                    <div className="text-base font-black text-rose-950">{rejectedCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200">
                    <div className="text-[10px] font-bold uppercase text-teal-800">Lifetime</div>
                    <div className="text-base font-black text-teal-950">{lifetimeCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
                    <div className="text-[10px] font-bold uppercase text-blue-800">Monthly</div>
                    <div className="text-base font-black text-blue-950">{monthlyCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 col-span-2 sm:col-span-1">
                    <div className="text-[10px] font-bold uppercase text-indigo-800">Annual</div>
                    <div className="text-base font-black text-indigo-950">{annualCount}</div>
                  </div>
                </div>

                <div className="px-4 sm:px-5 py-4 border-b border-slate-100 bg-slate-50/70 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-black text-sm text-slate-900">
                        Payment Submissions ({filteredPayments.length} / {data.payments.length})
                      </span>
                      <div className="text-[11px] text-amber-700 font-semibold">
                        {pendingCount} pending verification
                        {(data.kpis.pendingLifetimePayments ?? 0) > 0 && ` • ${data.kpis.pendingLifetimePayments} Lifetime pending`}
                      </div>
                    </div>
                    <input
                      type="text"
                      value={paymentSearch}
                      onChange={(e) => setPaymentSearch(e.target.value)}
                      placeholder="Search ref, business, tenant ID..."
                      className="px-3 py-1.5 border border-slate-200 rounded-xl text-xs bg-white w-full sm:w-64"
                    />
                  </div>

                  {/* Filter Pills */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                    <span className="inline-flex items-center gap-1 text-slate-500 mr-1">
                      <Filter size={12} /> Filter:
                    </span>
                    {[
                      { id: 'ALL' as const, label: `All Payments (${data.payments.length})` },
                      { id: 'PENDING' as const, label: `Pending Verification (${pendingCount})` },
                      { id: 'VERIFIED' as const, label: `Verified (${verifiedCount})` },
                      { id: 'REJECTED' as const, label: `Rejected (${rejectedCount})` },
                      { id: 'LIFETIME' as const, label: `Lifetime (${lifetimeCount})` },
                      { id: 'MONTHLY' as const, label: `Monthly (${monthlyCount})` },
                      { id: 'ANNUAL' as const, label: `Annual (${annualCount})` },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setPaymentFilter(f.id)}
                        className={`px-3 py-1 rounded-full border transition cursor-pointer ${
                          paymentFilter === f.id
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mobile Cards */}
                <div className="lg:hidden divide-y divide-slate-100">
                  {filteredPayments.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">No payments match the selected filter.</div>
                  ) : (
                    filteredPayments.map((p) => {
                      const pt = getPurchaseType(p);
                      const isPending = p.status === 'PENDING_MANUAL' || p.status === 'PENDING';
                      return (
                        <div key={p.txRef} className="p-4 space-y-2.5 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-black text-slate-900 truncate">{p.businessName}</div>
                              <div className="font-mono text-[10px] text-slate-500 truncate">Tenant: {p.tenantId}</div>
                              <div className="font-mono text-[11px] font-bold text-slate-700 mt-0.5">
                                {p.gatewayReference || p.txRef}
                              </div>
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                              p.status === 'VERIFIED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : isPending
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                            }`}>
                              {p.status}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-[11px]">
                            <div>
                              <span className="text-slate-400 block">Purchase Type</span>
                              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                pt === 'LIFETIME_LICENCE' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'
                              }`}>
                                {formatPurchaseLabel(pt)}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-400 block">Amount</span>
                              <strong className="text-slate-900">{p.currency || 'MWK'} {Number(p.paidAmountMwk || p.expectedAmountMwk || 0).toLocaleString()}</strong>
                            </div>
                            <div>
                              <span className="text-slate-400 block">Channel &amp; Proof</span>
                              <span>{p.channel || p.provider} &bull; {p.hasProofImage ? 'Evidence Attached' : 'No Image'}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block">Submitted</span>
                              <span>{new Date(p.createdAt).toLocaleString()}</span>
                            </div>
                          </div>
                          {p.reviewNote && (
                            <div className="text-[11px] text-rose-700 bg-rose-50 px-2.5 py-1.5 rounded-lg">{p.reviewNote}</div>
                          )}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => openPaymentProofModal(p.businessName, [p], 0)}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye size={12} /> VIEW PROOF
                            </button>
                            <button
                              type="button"
                              onClick={() => openTenantFromPayment(p.tenantId)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Building2 size={12} /> VIEW TENANT
                            </button>
                            {isPending && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyKey === p.txRef}
                                  onClick={() => {
                                    setApproveTarget(p);
                                    setApproveConfirmed(false);
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <CheckCircle2 size={12} /> APPROVE PAYMENT
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === p.txRef}
                                  onClick={() => {
                                    setRejectTarget(p);
                                    setRejectReason('');
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <XCircle size={12} /> REJECT PAYMENT
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                      <tr>
                        <th className="p-3">Reference</th>
                        <th className="p-3">Business / Tenant ID</th>
                        <th className="p-3">Purchase Type</th>
                        <th className="p-3">Amount</th>
                        <th className="p-3">Channel &amp; Proof</th>
                        <th className="p-3">Submitted</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPayments.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="p-8 text-center text-slate-400">
                            No payments match the selected filter.
                          </td>
                        </tr>
                      ) : (
                        filteredPayments.map((p) => {
                          const pt = getPurchaseType(p);
                          const isPending = p.status === 'PENDING_MANUAL' || p.status === 'PENDING';
                          return (
                            <tr key={p.txRef} className="hover:bg-slate-50">
                              <td className="p-3">
                                <div className="font-mono font-bold text-slate-900">{p.gatewayReference || p.txRef}</div>
                                <div className="font-mono text-[10px] text-slate-400">{p.txRef}</div>
                              </td>
                              <td className="p-3">
                                <div className="font-bold text-slate-900">{p.businessName}</div>
                                <div className="font-mono text-[10px] text-slate-400">{p.tenantId}</div>
                              </td>
                              <td className="p-3">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  pt === 'LIFETIME_LICENCE'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : pt === 'ANNUAL'
                                      ? 'bg-indigo-100 text-indigo-800'
                                      : 'bg-blue-50 text-blue-800'
                                }`}>
                                  {formatPurchaseLabel(pt)}
                                </span>
                                <div className="text-[10px] text-slate-500 capitalize mt-0.5">{p.packageId}</div>
                              </td>
                              <td className="p-3 font-bold tabular-nums">
                                {p.currency || 'MWK'} {Number(p.paidAmountMwk || p.expectedAmountMwk || 0).toLocaleString()}
                              </td>
                              <td className="p-3">
                                <div className="font-medium text-slate-800">{p.channel || p.provider}</div>
                                <div className="text-[10px] text-slate-500">
                                  {p.hasProofImage ? 'Evidence Attached' : 'Ref ID Only'}
                                </div>
                                {(p.senderName || p.senderPhone) && (
                                  <div className="text-[10px] text-slate-400">
                                    {[p.senderName, p.senderPhone].filter(Boolean).join(' • ')}
                                  </div>
                                )}
                              </td>
                              <td className="p-3 text-slate-600 text-[11px]">
                                <div>{new Date(p.createdAt).toLocaleDateString()}</div>
                                <div className="text-[10px] text-slate-400">{new Date(p.createdAt).toLocaleTimeString()}</div>
                              </td>
                              <td className="p-3">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  p.status === 'VERIFIED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : isPending
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-rose-100 text-rose-800'
                                }`}>
                                  {p.status}
                                </span>
                                {p.reviewedBy && (
                                  <div className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[140px]">By: {p.reviewedBy}</div>
                                )}
                                {p.reviewNote && (
                                  <div className="text-[10px] text-rose-600 mt-0.5 max-w-[160px] line-clamp-2" title={p.reviewNote}>{p.reviewNote}</div>
                                )}
                              </td>
                              <td className="p-3">
                                <div className="flex flex-wrap gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openPaymentProofModal(p.businessName, [p], 0)}
                                    className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold flex items-center gap-1 cursor-pointer text-[11px]"
                                  >
                                    <Eye size={12} /> VIEW PROOF
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openTenantFromPayment(p.tenantId)}
                                    className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold flex items-center gap-1 cursor-pointer text-[11px]"
                                  >
                                    <Building2 size={12} /> VIEW TENANT
                                  </button>
                                  {isPending && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={busyKey === p.txRef}
                                        onClick={() => {
                                          setApproveTarget(p);
                                          setApproveConfirmed(false);
                                        }}
                                        className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 cursor-pointer text-[11px]"
                                      >
                                        <CheckCircle2 size={12} /> APPROVE PAYMENT
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyKey === p.txRef}
                                        onClick={() => {
                                          setRejectTarget(p);
                                          setRejectReason('');
                                        }}
                                        className="px-2 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold flex items-center gap-1 cursor-pointer text-[11px]"
                                      >
                                        <XCircle size={12} /> REJECT PAYMENT
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* Settings Tab (Lifetime Config + Receiving Accounts + MsikaFlo Logo & Super Admin Profile) */}
          {activeTab === 'settings' && (
            <div className="space-y-6">
              {/* Lifetime Licence Configuration */}
              <form onSubmit={saveLifetimeConfig} className="bg-white rounded-2xl border border-emerald-200 p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-black text-slate-900 text-sm flex items-center gap-2">
                      <Award size={17} className="text-emerald-600" /> Lifetime Licence Configuration
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Configure the one-time purchase price, currency, included plan tier, and payment instructions shown on Tenant Billing. Never hardcoded.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lifetimeForm.enabled}
                      onChange={(e) => setLifetimeForm((f) => ({ ...f, enabled: e.target.checked }))}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>Enable Lifetime Purchases</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Lifetime Purchase Price *</label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={lifetimeForm.price}
                      onChange={(e) => setLifetimeForm((f) => ({ ...f, price: Number(e.target.value) || 0 }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Currency *</label>
                    <input
                      type="text"
                      required
                      maxLength={8}
                      value={lifetimeForm.currency}
                      onChange={(e) => setLifetimeForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))}
                      placeholder="MWK"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Included Hosted Entitlement Tier</label>
                    <select
                      value={lifetimeForm.packageId}
                      onChange={(e) => setLifetimeForm((f) => ({ ...f, packageId: e.target.value as PackageId }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-semibold"
                    >
                      <option value="basic">Basic Tier</option>
                      <option value="professional">Professional Tier</option>
                      <option value="enterprise">Enterprise Tier (Full Features)</option>
                    </select>
                  </div>
                </div>

                <div className="text-xs">
                  <label className="block font-bold text-slate-700 mb-1">Lifetime Payment Instructions</label>
                  <textarea
                    rows={2}
                    value={lifetimeForm.paymentInstructions}
                    onChange={(e) => setLifetimeForm((f) => ({ ...f, paymentInstructions: e.target.value }))}
                    placeholder="Instructions displayed when a tenant clicks BUY LIFETIME LICENCE..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    {lifetimeForm.updatedAt ? `Last updated ${new Date(lifetimeForm.updatedAt).toLocaleString()} by ${lifetimeForm.updatedBy || 'Admin'}` : ''}
                  </span>
                  <button
                    type="submit"
                    disabled={busyKey === 'lifetime-config'}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    {busyKey === 'lifetime-config' ? 'Saving...' : 'Save Lifetime Licence Settings'}
                  </button>
                </div>
              </form>
              <form onSubmit={saveAccountsConfig} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                <div>
                  <h3 className="font-black text-slate-900 text-sm">Indelible Technologies Receiving Accounts</h3>
                  <p className="text-xs text-slate-500">
                    Customers pay externally to these Airtel Money, TNM Mpamba, NBS Bank, and National Bank (NBM) accounts before submitting their transaction reference.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Airtel Money Number / Merchant Code</label>
                    <input
                      type="text"
                      value={accountsForm.airtelNumber}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, airtelNumber: e.target.value }))}
                      placeholder="e.g. 0999 000 000"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Airtel Money Account Name</label>
                    <input
                      type="text"
                      value={accountsForm.airtelName}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, airtelName: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">TNM Mpamba Number / Merchant Code</label>
                    <input
                      type="text"
                      value={accountsForm.mpambaNumber}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, mpambaNumber: e.target.value }))}
                      placeholder="e.g. 0888 000 000"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">TNM Mpamba Account Name</label>
                    <input
                      type="text"
                      value={accountsForm.mpambaName}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, mpambaName: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">NBS Bank Account Number</label>
                    <input
                      type="text"
                      value={accountsForm.nbsAccountNumber}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, nbsAccountNumber: e.target.value }))}
                      placeholder="e.g. 1450001234567"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">NBS Bank Account Name</label>
                    <input
                      type="text"
                      value={accountsForm.nbsAccountName}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, nbsAccountName: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">National Bank (NBM / Mo626) Account Number</label>
                    <input
                      type="text"
                      value={accountsForm.nbmAccountNumber}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, nbmAccountNumber: e.target.value }))}
                      placeholder="e.g. 1005678901"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">National Bank Account Name</label>
                    <input
                      type="text"
                      value={accountsForm.nbmAccountName}
                      onChange={(e) => setAccountsForm((f) => ({ ...f, nbmAccountName: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busyKey === 'accounts'}
                  className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {busyKey === 'accounts' ? 'Saving...' : 'Save Receiving Accounts'}
                </button>
              </form>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <div>
                    <h3 className="font-black text-slate-900 text-sm flex items-center gap-2">
                      <ImageIcon size={16} className="text-blue-600" /> MsikaFlo System Logo
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Displayed across the landing page, login screen, registration, and Super Admin portal so tenants recognize MsikaFlo.
                    </p>
                  </div>

                  <div className="flex items-center gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                    <div className="w-20 h-20 rounded-2xl bg-white border border-slate-200 flex items-center justify-center p-2 shadow-2xs shrink-0 overflow-hidden">
                      <img
                        src={logoDraft || platformLogoUrl || '/pwa-512x512.png'}
                        alt="MsikaFlo Logo Preview"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="space-y-2">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleLogoFileSelect}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload size={14} /> Upload Logo Image
                      </button>
                      <p className="text-[11px] text-slate-500">
                        Recommended: square PNG or WebP (transparent or clean background).
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === 'branding'}
                      onClick={() => saveBrandingLogo()}
                      className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {busyKey === 'branding' ? 'Saving...' : 'Save MsikaFlo Logo'}
                    </button>
                    {(logoDraft || platformLogoUrl) && (
                      <button
                        type="button"
                        disabled={busyKey === 'branding'}
                        onClick={() => saveBrandingLogo('')}
                        className="px-3.5 py-2.5 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 size={14} /> Reset to Default
                      </button>
                    )}
                  </div>
                </div>

                <form onSubmit={saveAdminProfile} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <div>
                    <h3 className="font-black text-slate-900 text-sm flex items-center gap-2">
                      <User size={16} className="text-emerald-600" /> Super Admin Profile
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Manage your MsikaFlo Super Admin identity and avatar.
                    </p>
                  </div>

                  <div className="flex items-center gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                    <div className="w-16 h-16 rounded-full bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0 shadow-2xs">
                      {adminPicDraft ? (
                        <img src={adminPicDraft} alt="Super Admin Avatar" className="w-full h-full object-cover" />
                      ) : (
                        <User size={26} className="text-slate-400" />
                      )}
                    </div>
                    <div className="space-y-2">
                      <input
                        ref={adminAvatarInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleAdminAvatarSelect}
                        className="hidden"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => adminAvatarInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Upload size={13} /> Change Photo
                        </button>
                        {adminPicDraft && (
                          <button
                            type="button"
                            onClick={() => setAdminPicDraft('')}
                            className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-bold cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Display Name</label>
                      <input
                        type="text"
                        required
                        value={adminNameDraft}
                        onChange={(e) => setAdminNameDraft(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Super Admin Email</label>
                      <input
                        type="email"
                        readOnly
                        value={data.adminProfile?.email || user?.email || ''}
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 text-slate-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyKey === 'adminProfile'}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    {busyKey === 'adminProfile' ? 'Saving...' : 'Save Super Admin Profile'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* Packages Tab */}
          {activeTab === 'packages' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {data.packages.map((pkg) => {
                const pricing = getPackageEffectivePricing(pkg);
                const tierTheme =
                  pkg.id === 'enterprise'
                    ? {
                        card: 'bg-gradient-to-b from-indigo-50/70 via-white to-white border-indigo-200 border-t-4 border-t-indigo-600',
                        priceBox: 'bg-indigo-50/70 border-indigo-100',
                        priceText: 'text-indigo-700',
                      }
                    : pkg.id === 'professional'
                      ? {
                          card: 'bg-gradient-to-b from-blue-50/80 via-white to-white border-blue-300 border-t-4 border-t-blue-600 ring-1 ring-blue-100',
                          priceBox: 'bg-blue-50/80 border-blue-100',
                          priceText: 'text-blue-700',
                        }
                      : {
                          card: 'bg-gradient-to-b from-sky-50/60 via-white to-white border-sky-200 border-t-4 border-t-sky-500',
                          priceBox: 'bg-sky-50/70 border-sky-100',
                          priceText: 'text-sky-700',
                        };
                return (
                  <div
                    key={pkg.id}
                    className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 shadow-xs transition-all hover:shadow-md ${tierTheme.card}`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-black text-base text-slate-900">{pkg.name}</h3>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${pkg.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                              {pkg.isActive ? 'Visible' : 'Hidden'}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono text-slate-400">{pkg.id} &bull; {pkg.trialDays}-day trial</span>
                        </div>
                        {pricing.promoActive && (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-500 text-white inline-flex items-center gap-1 shadow-2xs">
                            <Tag size={10} /> {pricing.promoLabel}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-500 min-h-[32px]">{pkg.tagline}</p>

                      <div className={`p-3 rounded-xl border space-y-0.5 ${tierTheme.priceBox}`}>
                        {pricing.promoActive && (
                          <div className="text-[11px] text-slate-400 line-through tabular-nums">
                            Regular: MK {pricing.regularMonthly.toLocaleString()}/mo &bull; MK {pricing.regularAnnual.toLocaleString()}/yr
                          </div>
                        )}
                        <div className={`text-sm font-black tabular-nums ${tierTheme.priceText}`}>
                          MK {pricing.monthlyPriceMwk.toLocaleString()}/mo &bull; MK {pricing.annualPriceMwk.toLocaleString()}/yr
                        </div>
                        {pricing.promoActive && pricing.endsAt && (
                          <div className="text-[11px] font-bold text-amber-700">
                            Promo ends {new Date(pricing.endsAt).toLocaleDateString()}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="p-2 rounded-lg bg-slate-50/70 border border-slate-100">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Branches</div>
                          <div className="font-black text-slate-800 tabular-nums">{pkg.entitlements.maxBranches}</div>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-50/70 border border-slate-100">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Staff Users</div>
                          <div className="font-black text-slate-800 tabular-nums">{pkg.entitlements.maxUsers}</div>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-50/70 border border-slate-100">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Products</div>
                          <div className="font-black text-slate-800 tabular-nums">{pkg.entitlements.maxProducts.toLocaleString()}</div>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-50/70 border border-slate-100">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Employees</div>
                          <div className="font-black text-slate-800 tabular-nums">{pkg.entitlements.maxEmployees}</div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={busyKey === `pkg:${pkg.id}`}
                        onClick={() => openPackageEditor(pkg)}
                        className="flex-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Edit3 size={13} />
                        <span>Edit &amp; Promo</span>
                      </button>
                      {pkg.promotion?.enabled ? (
                        <button
                          type="button"
                          disabled={busyKey === `pkg:${pkg.id}`}
                          onClick={() => void togglePackagePromoQuick(pkg, false)}
                          className="px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          End Promo
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey === `pkg:${pkg.id}`}
                          onClick={() => openPackageEditor({ ...pkg, promotion: { enabled: true, label: pkg.promotion?.label || '20% OFF', discountPercent: pkg.promotion?.discountPercent || 20, promoMonthlyPriceMwk: pkg.promotion?.promoMonthlyPriceMwk || Math.round(pkg.monthlyPriceMwk * 0.8), promoAnnualPriceMwk: pkg.promotion?.promoAnnualPriceMwk || Math.round(pkg.annualPriceMwk * 0.8), endsAt: pkg.promotion?.endsAt || null } })}
                          className="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Sparkles size={13} className="text-amber-500" />
                          <span>Set Promo</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Help Requests Tab */}
          {activeTab === 'support' && (
            <div className="space-y-3">
              {data.supportTickets.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">
                  No help requests submitted yet.
                </div>
              ) : (
                data.supportTickets.map((tk) => (
                  <div key={tk.id} className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          tk.status === 'RESOLVED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {tk.status}
                        </span>
                        <span className="font-black text-sm text-slate-900">{tk.subject}</span>
                      </div>
                      <p className="text-xs text-slate-600">{tk.message}</p>
                      <p className="text-[11px] text-slate-400">
                        {tk.businessName} ({tk.userEmail}) &bull; {new Date(tk.createdAt).toLocaleString()}
                      </p>
                    </div>
                    {tk.status !== 'RESOLVED' && (
                      <button
                        type="button"
                        disabled={busyKey === tk.id}
                        onClick={() => resolveTicket(tk.id)}
                        className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold shrink-0 cursor-pointer"
                      >
                        Mark Resolved
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* Legal & Compliance Tab */}
          {activeTab === 'legal' && (() => {
            const activeDoc = legalOverview?.documents.find((d) => d.id === selectedLegalKey) || legalOverview?.documents[0] || null;
            const docVersions = activeDoc ? (legalOverview?.versionsByDoc?.[activeDoc.id] || []) : [];
            const vA = docVersions.find((v) => v.versionId === compareVerA) || docVersions[0] || null;
            const vB = docVersions.find((v) => v.versionId === compareVerB) || docVersions[1] || null;

            return (
              <div className="space-y-6">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5 text-xs font-bold">
                      {[
                        { id: 'editor' as const, label: 'Documents & Publishing' },
                        { id: 'versions' as const, label: `Historical Versions & Diff (${docVersions.length})` },
                        { id: 'acceptances' as const, label: `Acceptance Records (${legalOverview?.acceptances.length || 0})` },
                        { id: 'pending' as const, label: `Pending Re-Acceptance (${legalOverview?.tenantsRequiringReacceptance.length || 0})` },
                      ].map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setLegalSubTab(t.id)}
                          className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                            legalSubTab === t.id
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={legalLoading}
                      onClick={() => void fetchLegalOverview()}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={13} className={legalLoading ? 'animate-spin' : ''} /> Refresh Legal Data
                    </button>
                  </div>

                  {legalLoading && !legalOverview ? (
                    <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                      <Loader2 size={16} className="animate-spin text-blue-600" /> Loading Legal &amp; Compliance workspace...
                    </div>
                  ) : legalOverview && (
                    <>
                      {/* Sub-tab: Documents & Draft Editor */}
                      {legalSubTab === 'editor' && (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                          <div className="space-y-2">
                            <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                              7 Statutory &amp; Platform Agreements
                            </div>
                            <div className="space-y-1.5">
                              {legalOverview.documents.map((doc) => (
                                <button
                                  key={doc.id}
                                  type="button"
                                  onClick={() => selectLegalDocument(doc.id)}
                                  className={`w-full p-3 rounded-xl border text-left transition cursor-pointer text-xs ${
                                    selectedLegalKey === doc.id
                                      ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                                      : 'border-slate-200 hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-slate-900 truncate">{doc.title}</span>
                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase shrink-0 ${
                                      doc.status === 'PUBLISHED'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : doc.status === 'ARCHIVED'
                                          ? 'bg-slate-200 text-slate-700'
                                          : 'bg-amber-100 text-amber-800'
                                    }`}>
                                      {doc.status}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-slate-500 mt-1 flex items-center justify-between">
                                    <span>v{doc.version}</span>
                                    <span className="truncate ml-2">{doc.effectiveDate}</span>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>

                          <form onSubmit={saveLegalDraft} className="lg:col-span-2 space-y-3 text-xs border border-slate-200 rounded-2xl p-4 bg-slate-50/60">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="font-black text-sm text-slate-900">{legalDraftTitle || selectedLegalKey}</div>
                                <div className="text-[11px] text-slate-500">
                                  Published documents are immutable. Editing and publishing creates a new tracked version.
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setLegalPreviewOpen((v) => !v)}
                                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye size={12} /> {legalPreviewOpen ? 'Edit Content' : 'Preview Document'}
                              </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">Document Title</label>
                                <input
                                  type="text"
                                  required
                                  value={legalDraftTitle}
                                  onChange={(e) => setLegalDraftTitle(e.target.value)}
                                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                                />
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">Version Number *</label>
                                <input
                                  type="text"
                                  required
                                  value={legalDraftVersion}
                                  onChange={(e) => setLegalDraftVersion(e.target.value)}
                                  placeholder="e.g. 1.0 or 2.0"
                                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">Effective Date</label>
                                <input
                                  type="text"
                                  value={legalDraftEffectiveDate}
                                  onChange={(e) => setLegalDraftEffectiveDate(e.target.value)}
                                  placeholder="e.g. 2026-12-30"
                                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                                />
                              </div>
                            </div>

                            {legalPreviewOpen ? (
                              <div className="p-4 rounded-xl bg-white border border-slate-200 max-h-80 overflow-y-auto whitespace-pre-wrap text-xs text-slate-800 leading-relaxed">
                                {legalDraftContent}
                              </div>
                            ) : (
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">Complete Document Content (Draft Working Copy)</label>
                                <textarea
                                  rows={12}
                                  required
                                  value={legalDraftContent}
                                  onChange={(e) => setLegalDraftContent(e.target.value)}
                                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-[11px] leading-relaxed"
                                />
                              </div>
                            )}

                            <div className="flex flex-col sm:flex-row gap-3 pt-1">
                              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={legalRequiresReacc}
                                  onChange={(e) => setLegalRequiresReacc(e.target.checked)}
                                  className="rounded border-slate-300"
                                />
                                <span>Require customer re-acceptance on publish</span>
                              </label>
                              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={legalNotifyCustomers}
                                  onChange={(e) => setLegalNotifyCustomers(e.target.checked)}
                                  className="rounded border-slate-300"
                                />
                                <span>Notify active tenants of new version</span>
                              </label>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                              <button
                                type="button"
                                disabled={busyKey === `legal-arch:${selectedLegalKey}`}
                                onClick={() => void archiveLegalDocument(selectedLegalKey)}
                                className="px-3 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold cursor-pointer"
                              >
                                Archive Document
                              </button>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="submit"
                                  disabled={busyKey === `legal-draft:${selectedLegalKey}`}
                                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {busyKey === `legal-draft:${selectedLegalKey}` ? 'Saving Draft...' : 'Save Draft'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `legal-pub:${selectedLegalKey}`}
                                  onClick={() => void publishLegalDocument()}
                                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                                >
                                  <CheckCircle2 size={14} />
                                  <span>{busyKey === `legal-pub:${selectedLegalKey}` ? 'Publishing...' : 'Publish Immutable Version'}</span>
                                </button>
                              </div>
                            </div>
                          </form>
                        </div>
                      )}

                      {/* Sub-tab: Historical Versions & Comparison */}
                      {legalSubTab === 'versions' && (
                        <div className="space-y-4 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-700">Document:</span>
                            <select
                              value={selectedLegalKey}
                              onChange={(e) => selectLegalDocument(e.target.value as LegalDocumentKey)}
                              className="px-3 py-1.5 border border-slate-200 rounded-xl bg-white font-bold"
                            >
                              {legalOverview.documents.map((d) => (
                                <option key={d.id} value={d.id}>{d.title}</option>
                              ))}
                            </select>
                          </div>

                          {docVersions.length === 0 ? (
                            <div className="p-8 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">
                              No published immutable versions yet for {activeDoc?.title}. Publish a version from the Editor to create a historical record.
                            </div>
                          ) : (
                            <>
                              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                                <table className="w-full text-left text-[11px]">
                                  <thead className="bg-slate-50 text-slate-500 uppercase">
                                    <tr>
                                      <th className="p-2.5">Version</th>
                                      <th className="p-2.5">Effective Date</th>
                                      <th className="p-2.5">Status</th>
                                      <th className="p-2.5">Published By</th>
                                      <th className="p-2.5">SHA-256 Hash</th>
                                      <th className="p-2.5">Published At</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {docVersions.map((v) => (
                                      <tr key={v.versionId}>
                                        <td className="p-2.5 font-mono font-bold text-slate-900">v{v.version}</td>
                                        <td className="p-2.5">{v.effectiveDate}</td>
                                        <td className="p-2.5 font-bold uppercase">{v.status}</td>
                                        <td className="p-2.5">{v.createdBy}</td>
                                        <td className="p-2.5 font-mono text-[10px] text-slate-500">{v.documentHash.slice(0, 16)}...</td>
                                        <td className="p-2.5">{new Date(v.createdAt).toLocaleString()}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>

                              {docVersions.length >= 2 && (
                                <div className="space-y-2 pt-2">
                                  <div className="flex flex-wrap items-center gap-3">
                                    <span className="font-black text-slate-900 inline-flex items-center gap-1"><History size={14} /> Compare Versions:</span>
                                    <select
                                      value={vA?.versionId || ''}
                                      onChange={(e) => setCompareVerA(e.target.value)}
                                      className="px-2.5 py-1 border border-slate-200 rounded-lg bg-white"
                                    >
                                      {docVersions.map((v) => (
                                        <option key={v.versionId} value={v.versionId}>v{v.version} ({v.status})</option>
                                      ))}
                                    </select>
                                    <span>vs</span>
                                    <select
                                      value={vB?.versionId || ''}
                                      onChange={(e) => setCompareVerB(e.target.value)}
                                      className="px-2.5 py-1 border border-slate-200 rounded-lg bg-white"
                                    >
                                      {docVersions.map((v) => (
                                        <option key={v.versionId} value={v.versionId}>v{v.version} ({v.status})</option>
                                      ))}
                                    </select>
                                  </div>
                                  {vA && vB && (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                                        <div className="font-bold text-slate-900 mb-1">v{vA.version} ({vA.effectiveDate})</div>
                                        <pre className="whitespace-pre-wrap text-[11px] text-slate-700 max-h-64 overflow-y-auto font-sans">{vA.content}</pre>
                                      </div>
                                      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                                        <div className="font-bold text-slate-900 mb-1">v{vB.version} ({vB.effectiveDate})</div>
                                        <pre className="whitespace-pre-wrap text-[11px] text-slate-700 max-h-64 overflow-y-auto font-sans">{vB.content}</pre>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {/* Sub-tab: Customer Acceptance Records */}
                      {legalSubTab === 'acceptances' && (
                        <div className="overflow-x-auto border border-slate-200 rounded-xl">
                          <table className="w-full text-left text-[11px]">
                            <thead className="bg-slate-50 text-slate-500 uppercase">
                              <tr>
                                <th className="p-2.5">Business / Tenant ID</th>
                                <th className="p-2.5">User / Role</th>
                                <th className="p-2.5">Document &amp; Version</th>
                                <th className="p-2.5">Plan / Ref</th>
                                <th className="p-2.5">Hash</th>
                                <th className="p-2.5">Timestamp</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {legalOverview.acceptances.length === 0 ? (
                                <tr>
                                  <td colSpan={6} className="p-8 text-center text-slate-400">
                                    No legal acceptances recorded yet.
                                  </td>
                                </tr>
                              ) : (
                                legalOverview.acceptances.map((a) => (
                                  <tr key={a.acceptanceId} className="hover:bg-slate-50">
                                    <td className="p-2.5">
                                      <div className="font-bold text-slate-900">{a.businessName || a.tenantId}</div>
                                      <div className="font-mono text-[10px] text-slate-400">{a.tenantId}</div>
                                    </td>
                                    <td className="p-2.5">
                                      <div>{a.userEmail || a.userId}</div>
                                      <div className="text-[10px] text-slate-500 uppercase">{a.userRole}</div>
                                    </td>
                                    <td className="p-2.5">
                                      <div className="font-bold text-slate-800">{a.documentTitle}</div>
                                      <div className="text-[10px] font-mono text-slate-500">v{a.documentVersion} ({a.scope})</div>
                                    </td>
                                    <td className="p-2.5">
                                      <div className="font-semibold">{a.selectedPlan}</div>
                                      {a.purchaseRef && <div className="font-mono text-[10px] text-slate-500">{a.purchaseRef}</div>}
                                    </td>
                                    <td className="p-2.5 font-mono text-[10px] text-slate-500">{a.documentHash.slice(0, 12)}...</td>
                                    <td className="p-2.5 text-slate-600">{new Date(a.acceptedAt).toLocaleString()}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Sub-tab: Pending Re-Acceptance */}
                      {legalSubTab === 'pending' && (
                        <div className="space-y-2 text-xs">
                          {legalOverview.tenantsRequiringReacceptance.length === 0 ? (
                            <div className="p-8 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">
                              All active businesses are up to date with published legal terms.
                            </div>
                          ) : (
                            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                              {legalOverview.tenantsRequiringReacceptance.map((row) => (
                                <div key={row.tenantId} className="p-3.5 flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <div className="font-bold text-slate-900">{row.businessName}</div>
                                    <div className="text-[11px] text-slate-500 font-mono">{row.tenantId} &bull; {row.ownerEmail}</div>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {row.pendingDocs.map((pd) => (
                                      <span key={pd.id} className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                                        {pd.title} (v{pd.version})
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })()}

          {/* System Update & Maintenance Broadcasts Tab */}
          {activeTab === 'updates' && (
            <div className="space-y-6">
              {systemNoticesData?.activeNotice && (
                <div className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xs">
                  <div className="space-y-1 text-xs">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white font-black text-[10px] uppercase">
                      Live Auto-Popup Active
                    </div>
                    <h3 className="text-sm sm:text-base font-black text-slate-900">
                      {systemNoticesData.activeNotice.title}
                    </h3>
                    <p className="text-slate-700">
                      <strong>When:</strong> {systemNoticesData.activeNotice.scheduledTimeLabel} •{' '}
                      <strong>Duration:</strong> {systemNoticesData.activeNotice.durationLabel} •{' '}
                      <strong>Mode:</strong>{' '}
                      {systemNoticesData.activeNotice.canContinueUsing
                        ? 'Tenants continue working normally'
                        : systemNoticesData.activeNotice.usabilityMode}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === `sys-notice:complete:${systemNoticesData.activeNotice.id}`}
                    onClick={() => void completeSystemNotice(systemNoticesData.activeNotice!.id)}
                    className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    Mark Update Completed &amp; Clear Popup
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={publishSystemNotice}
                  className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="font-black text-sm text-slate-900 flex items-center gap-2">
                        <Megaphone size={16} className="text-blue-600" />
                        <span>Broadcast Scheduled Update Notice</span>
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Auto-pops immediately across active tenant devices with a Dismiss read receipt.
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Update Title *</label>
                    <input
                      type="text"
                      required
                      maxLength={140}
                      value={noticeTitleDraft}
                      onChange={(e) => setNoticeTitleDraft(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="e.g. Scheduled Security & Speed Update"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">Scheduled Date &amp; Time *</label>
                      <input
                        type="datetime-local"
                        required
                        value={noticeScheduleDraft}
                        onChange={(e) => setNoticeScheduleDraft(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">Estimated Duration (Minutes) *</label>
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        required
                        value={noticeDurationMinutes}
                        onChange={(e) => setNoticeDurationMinutes(Math.max(1, Number(e.target.value) || 15))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1.5">
                      Can Tenants Continue Using MsikaFlo During This Update? *
                    </label>
                    <div className="space-y-2">
                      {([
                        {
                          value: 'CONTINUE_NORMALLY',
                          title: 'YES — Keep Using MsikaFlo Normally (Zero Downtime)',
                          desc: 'Shows a reassuring green banner telling shops NOT to stop selling or recording data.',
                          tone: 'border-emerald-300 bg-emerald-50/70 text-emerald-950',
                        },
                        {
                          value: 'BRIEF_PAUSE',
                          title: 'Brief Reconnection Possible (Offline POS Keeps Working)',
                          desc: 'Advises shops that brief reconnection may occur while offline POS queuing remains active.',
                          tone: 'border-amber-300 bg-amber-50/70 text-amber-950',
                        },
                        {
                          value: 'MAINTENANCE_WINDOW',
                          title: 'Planned Maintenance Pause Required',
                          desc: 'Advises shops to wrap up active checkouts and pause heavy exports during this window.',
                          tone: 'border-rose-300 bg-rose-50/70 text-rose-950',
                        },
                      ] as const).map((opt) => (
                        <label
                          key={opt.value}
                          className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                            noticeUsabilityMode === opt.value
                              ? `${opt.tone} ring-2 ring-blue-500`
                              : 'border-slate-200 bg-slate-50/50 hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <input
                            type="radio"
                            name="usabilityMode"
                            checked={noticeUsabilityMode === opt.value}
                            onChange={() => setNoticeUsabilityMode(opt.value)}
                            className="mt-0.5"
                          />
                          <div>
                            <div className="text-xs font-black">{opt.title}</div>
                            <div className="text-[11px] opacity-80">{opt.desc}</div>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Severity Level</label>
                    <select
                      value={noticeSeverity}
                      onChange={(e) => setNoticeSeverity(e.target.value as SystemUpdateSeverity)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      <option value="INFO">Informational / Zero-Downtime Update</option>
                      <option value="MAINTENANCE">Scheduled Maintenance</option>
                      <option value="CRITICAL">Urgent System Notice</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Update Activities &amp; Details *</label>
                    <textarea
                      required
                      rows={4}
                      maxLength={2000}
                      value={noticeMessageDraft}
                      onChange={(e) => setNoticeMessageDraft(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Describe what is being updated and reassure customers..."
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busyKey === 'sys-notice:publish'}
                    className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <Megaphone size={15} />
                    <span>{busyKey === 'sys-notice:publish' ? 'Broadcasting to All Tenants...' : 'Send Live Popup Alert to All Tenants'}</span>
                  </button>
                </form>

                <div className="lg:col-span-6 space-y-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-black text-sm text-slate-900">
                        Notice History &amp; Tenant Read Receipts
                      </h3>
                      <button
                        type="button"
                        disabled={systemNoticesLoading}
                        onClick={() => void fetchSystemNotices(systemNoticesData?.inspectNoticeId)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw size={12} className={systemNoticesLoading ? 'animate-spin' : ''} />
                        <span>Refresh</span>
                      </button>
                    </div>

                    {(!systemNoticesData || systemNoticesData.notices.length === 0) ? (
                      <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                        No system update broadcasts sent yet.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {systemNoticesData.notices.map((n) => {
                          const selected = systemNoticesData.inspectNoticeId === n.id;
                          return (
                            <div
                              key={n.id}
                              onClick={() => void fetchSystemNotices(n.id)}
                              className={`p-3 rounded-xl border text-xs cursor-pointer transition ${
                                selected
                                  ? 'border-blue-400 bg-blue-50/70'
                                  : 'border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-black text-slate-900 truncate">{n.title}</span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
                                    n.status === 'ACTIVE'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {n.status}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-600 mt-1">
                                {n.scheduledTimeLabel} • {n.durationLabel} •{' '}
                                <strong>{n.acknowledgedCount || 0} read receipt(s)</strong>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                    <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
                      <span className="font-black text-xs text-slate-800">
                        Verified Read / Dismiss Receipts ({systemNoticesData?.acknowledgements?.length ?? 0})
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-72 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                          <tr>
                            <th className="p-3">Business</th>
                            <th className="p-3">User</th>
                            <th className="p-3">Role</th>
                            <th className="p-3">Dismissed At</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {(!systemNoticesData?.acknowledgements || systemNoticesData.acknowledgements.length === 0) ? (
                            <tr>
                              <td colSpan={4} className="p-5 text-center text-slate-400">
                                No staff members have clicked Dismiss on the selected notice yet.
                              </td>
                            </tr>
                          ) : (
                            systemNoticesData.acknowledgements.map((ack) => (
                              <tr key={ack.id} className="hover:bg-slate-50">
                                <td className="p-3 font-bold text-slate-800">{ack.businessName}</td>
                                <td className="p-3">
                                  <div className="font-semibold text-slate-900">{ack.userName}</div>
                                  <div className="text-[10px] text-slate-500">{ack.userEmail}</div>
                                </td>
                                <td className="p-3 text-[11px] font-bold text-slate-600">{ack.userRole}</td>
                                <td className="p-3 text-[11px] text-slate-600">
                                  {new Date(ack.acknowledgedAt).toLocaleString()}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Security Intelligence & Containment Tab */}
          {activeTab === 'security' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Total Logged', value: securityOverview?.kpis.totalIncidents ?? 0, tone: 'text-slate-900 bg-white border-slate-200' },
                  { label: 'Open Incidents', value: securityOverview?.kpis.openIncidents ?? 0, tone: 'text-amber-900 bg-amber-50 border-amber-200' },
                  { label: 'Critical Open', value: securityOverview?.kpis.criticalOpen ?? 0, tone: 'text-rose-900 bg-rose-50 border-rose-200' },
                  { label: 'High Open', value: securityOverview?.kpis.highOpen ?? 0, tone: 'text-orange-900 bg-orange-50 border-orange-200' },
                  { label: 'Active Blocks', value: securityOverview?.kpis.activeBlocks ?? 0, tone: 'text-blue-900 bg-blue-50 border-blue-200' },
                  { label: 'Alert Retries Pending', value: securityOverview?.kpis.failedAlertsPending ?? 0, tone: 'text-purple-900 bg-purple-50 border-purple-200' },
                ].map((card) => (
                  <div key={card.label} className={`rounded-2xl border p-4 shadow-xs ${card.tone}`}>
                    <div className="text-[11px] font-bold uppercase opacity-75">{card.label}</div>
                    <div className="text-2xl font-black mt-1">{card.value}</div>
                  </div>
                ))}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4 shadow-xs">
                <div className="text-xs text-slate-600 space-y-1">
                  <div className="font-black text-slate-900 flex items-center gap-2">
                    <ShieldCheck size={16} className="text-emerald-600" />
                    <span>Backup &amp; Notification Pipeline Health</span>
                  </div>
                  <p>
                    Last Cloud Backup:{' '}
                    <strong className="text-slate-900">
                      {securityOverview?.backupStatus?.lastSuccessAt
                        ? `${new Date(securityOverview.backupStatus.lastSuccessAt).toLocaleString()} (${securityOverview.backupStatus.backupDateCat || ''})`
                        : 'Pending first run'}
                    </strong>
                    {securityOverview?.backupStatus?.totalDocs ? ` • ${securityOverview.backupStatus.totalDocs} docs (${securityOverview.backupStatus.status})` : ''}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    IP location and User-Agent fields in incidents are edge-estimated evidence only (never presented as confirmed GPS or hardware identity).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={securityLoading}
                  onClick={() => void fetchSecurityOverview()}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={13} className={securityLoading ? 'animate-spin' : ''} />
                  <span>Refresh Intelligence</span>
                </button>
              </div>

              {/* Emergency Session Revocation Card */}
              <div className="bg-white rounded-2xl border border-rose-200/80 p-5 shadow-xs space-y-3">
                <div className="font-black text-sm text-slate-900 flex items-center gap-2">
                  <ShieldAlert size={17} className="text-rose-600" />
                  <span>Emergency Account Containment (Revoke Refresh Tokens / Disable Account)</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={revokeUidInput}
                    onChange={(e) => setRevokeUidInput(e.target.value)}
                    placeholder="Firebase User UID"
                    className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={revokeUidReason}
                    onChange={(e) => setRevokeUidReason(e.target.value)}
                    placeholder="Investigation reason"
                    className="px-3 py-2 border border-slate-200 rounded-xl text-xs md:col-span-2"
                  />
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={disableRevokedAccount}
                        onChange={(e) => setDisableRevokedAccount(e.target.checked)}
                      />
                      <span>Disable</span>
                    </label>
                    <button
                      type="button"
                      disabled={!revokeUidInput.trim() || busyKey === `sec-rev:${revokeUidInput.trim()}`}
                      onClick={() => void revokeAccountSession(revokeUidInput, disableRevokedAccount, revokeUidReason)}
                      className="flex-1 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      Revoke Sessions
                    </button>
                  </div>
                </div>
              </div>

              {/* Active & Historical Containment Blocks */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between">
                  <span className="font-black text-xs text-slate-800">
                    Automatic Threat Containment Blocks ({securityOverview?.blocks?.length ?? 0})
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                      <tr>
                        <th className="p-3">Scope &amp; Target</th>
                        <th className="p-3">Category</th>
                        <th className="p-3">Severity</th>
                        <th className="p-3">Reason</th>
                        <th className="p-3">Expires</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(securityOverview?.blocks || []).length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-slate-400">
                            No automatic containment blocks recorded.
                          </td>
                        </tr>
                      ) : (
                        (securityOverview?.blocks || []).map((b) => (
                          <tr key={b.id} className="hover:bg-slate-50">
                            <td className="p-3 font-mono font-bold text-slate-800">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] mr-1.5">{b.scope}</span>
                              {b.value}
                            </td>
                            <td className="p-3 text-slate-600">{b.attackCategory.replace(/_/g, ' ')}</td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                b.severity === 'CRITICAL' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                              }`}>
                                {b.severity}
                              </span>
                            </td>
                            <td className="p-3 text-slate-600 max-w-xs truncate">{b.reason}</td>
                            <td className="p-3 text-slate-500">{new Date(b.expiresAt).toLocaleString()}</td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                b.active ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                              }`}>
                                {b.released ? 'RELEASED' : b.active ? 'ACTIVE BLOCK' : 'EXPIRED'}
                              </span>
                            </td>
                            <td className="p-3">
                              {b.active && (
                                <button
                                  type="button"
                                  disabled={busyKey === `sec-rel:${b.id}`}
                                  onClick={() => void releaseSecurityBlock(b.id)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Release
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Security Incidents Timeline */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-black text-xs text-slate-800">
                    Centralized Security Incidents ({securityOverview?.incidents?.length ?? 0})
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((sev) => (
                      <button
                        key={sev}
                        type="button"
                        onClick={() => setSecuritySeverityFilter(sev)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                          securitySeverityFilter === sev ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-600'
                        }`}
                      >
                        {sev}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                      <tr>
                        <th className="p-3">Time (CAT / UTC)</th>
                        <th className="p-3">Severity &amp; Category</th>
                        <th className="p-3">Actor &amp; Tenant</th>
                        <th className="p-3">IP, Est. Geo &amp; Device</th>
                        <th className="p-3">Attempt &amp; Response</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(securityOverview?.incidents || [])
                        .filter((inc) => securitySeverityFilter === 'ALL' || inc.severity === securitySeverityFilter)
                        .map((inc) => (
                          <tr key={inc.id} className="hover:bg-slate-50 align-top">
                            <td className="p-3 whitespace-nowrap">
                              <div className="font-bold text-slate-800">{inc.malawiTimestamp}</div>
                              <div className="text-[10px] text-slate-400">{inc.utcTimestamp}</div>
                            </td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-block mb-1 ${
                                inc.severity === 'CRITICAL'
                                  ? 'bg-rose-100 text-rose-800'
                                  : inc.severity === 'HIGH'
                                    ? 'bg-orange-100 text-orange-800'
                                    : inc.severity === 'MEDIUM'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-700'
                              }`}>
                                {inc.severity}
                              </span>
                              <div className="font-bold text-slate-800">{inc.attackCategory.replace(/_/g, ' ')}</div>
                              <div className="text-[10px] text-slate-400">{inc.detectionMechanism}</div>
                            </td>
                            <td className="p-3">
                              <div className="font-bold text-slate-800">{inc.email || 'Unauthenticated'}</div>
                              {inc.uid && <div className="text-[10px] font-mono text-slate-500">{inc.uid}</div>}
                              <div className="text-[10px] text-blue-700 font-semibold">Tenant: {inc.targetTenantId || 'Platform'}</div>
                            </td>
                            <td className="p-3">
                              <div className="font-mono font-bold text-slate-800">{inc.sourceIp}</div>
                              <div className="text-[10px] text-slate-500">
                                {inc.geoEstimate?.city}, {inc.geoEstimate?.country} (IP est.)
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {inc.device?.deviceType} • {inc.device?.os} • {inc.device?.browser}
                              </div>
                            </td>
                            <td className="p-3 max-w-xs">
                              <div className="font-semibold text-slate-800">{inc.attemptedOperation}</div>
                              <div className="text-[10px] font-mono text-slate-500">{inc.httpMethod} {inc.targetEndpoint}</div>
                              <div className="text-[10px] text-slate-600 mt-0.5">{inc.details}</div>
                              <div className="text-[10px] font-bold text-indigo-700 mt-0.5">
                                {inc.securityResponse} ({inc.outcome})
                              </div>
                            </td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                inc.resolved ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                              }`}>
                                {inc.resolved ? 'RESOLVED' : 'OPEN'}
                              </span>
                              <div className="text-[10px] text-slate-400 mt-1">
                                Email alert: {inc.alertSent ? 'Sent' : 'Not triggered'}
                              </div>
                            </td>
                            <td className="p-3 space-y-1">
                              {!inc.resolved && (
                                <button
                                  type="button"
                                  disabled={busyKey === `sec-res:${inc.id}`}
                                  onClick={() => void resolveSecurityIncident(inc.id)}
                                  className="block w-full px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Resolve
                                </button>
                              )}
                              {inc.uid && (
                                <button
                                  type="button"
                                  disabled={busyKey === `sec-rev:${inc.uid}`}
                                  onClick={() => void revokeAccountSession(inc.uid, false, `Revoked from incident ${inc.id}`)}
                                  className="block w-full px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-bold cursor-pointer"
                                >
                                  Revoke Session
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Provisioning Logs Tab */}
          {activeTab === 'logs' && (
            <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between">
                <span className="font-black text-xs text-slate-800">Workspace Provisioning History ({data.provisioningLogs.length})</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="p-3">Time</th>
                      <th className="p-3">Business</th>
                      <th className="p-3">Tenant ID</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.provisioningLogs.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="p-3 text-slate-500">{new Date(l.createdAt).toLocaleString()}</td>
                        <td className="p-3 font-bold text-slate-900">{l.businessName}</td>
                        <td className="p-3 font-mono text-slate-600">{l.tenantId}</td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            l.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            {l.status}
                          </span>
                        </td>
                        <td className="p-3 text-slate-600">{l.error || 'Provisioned cleanly'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {!data && loading && (
        <div className="flex flex-col items-center justify-center py-24 gap-4">
          <div className="relative w-12 h-12">
            <div className="absolute inset-0 rounded-full border-4 border-slate-200 dark:border-slate-800" />
            <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-blue-600 border-r-emerald-500 animate-spin" />
          </div>
          <span className="text-xs font-semibold tracking-wide text-slate-400">
            Loading dashboard...
          </span>
        </div>
      )}

      {!data && !loading && loadError && (
        <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center space-y-3 max-w-lg mx-auto my-12 shadow-xs">
          <AlertTriangle size={32} className="mx-auto text-rose-500" />
          <h3 className="text-base font-black text-slate-900">Unable to load Admin Console</h3>
          <p className="text-xs text-slate-600 leading-relaxed">{loadError}</p>
          <button
            type="button"
            onClick={() => fetchOverview()}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Payment Proof Viewer Modal */}
      {proofModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setProofModal(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="font-black text-sm text-slate-900">
                  Payment Proof — {proofModal.businessName}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {proofModal.records.length === 0
                    ? 'No payment submissions yet'
                    : `${proofModal.records.length} payment submission(s)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProofModal(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {proofModal.records.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 space-y-1">
                <CreditCard size={28} className="mx-auto text-slate-300 mb-2" />
                <p className="font-bold text-slate-700">No payment proof uploaded yet</p>
                <p>When this business pays and submits a reference or receipt on Plan &amp; Billing, it will appear here.</p>
              </div>
            ) : (() => {
              const current = proofModal.records[proofModal.activeIndex] || proofModal.records[0];
              return (
                <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
                  {proofModal.records.length > 1 && (
                    <div className="flex flex-wrap gap-1.5 pb-2 border-b border-slate-100">
                      {proofModal.records.map((rec, idx) => (
                        <button
                          key={rec.txRef}
                          type="button"
                          onClick={() => {
                            setProofModal((m) => (m ? { ...m, activeIndex: idx } : null));
                            if (rec.hasProofImage && !rec.proofImage) {
                              void loadPaymentProofImage(rec.txRef);
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                            idx === proofModal.activeIndex
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {rec.channel || rec.provider} &bull; {new Date(rec.createdAt).toLocaleDateString()}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400">Reference ID</div>
                      <div className="font-mono font-bold text-slate-900 break-all">{current.gatewayReference || current.txRef}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400">Channel</div>
                      <div className="font-bold text-slate-800">{current.channel || current.provider}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400">Amount &amp; Plan</div>
                      <div className="font-bold text-slate-900">
                        MK {Number(current.paidAmountMwk || current.expectedAmountMwk || 0).toLocaleString()} ({current.packageId})
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400">Sender</div>
                      <div className="text-slate-700">{[current.senderName, current.senderPhone].filter(Boolean).join(' • ') || '-'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400">Submitted</div>
                      <div className="text-slate-700">{new Date(current.createdAt).toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400">Status</div>
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        current.status === 'VERIFIED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : current.status === 'PENDING_MANUAL' || current.status === 'PENDING'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                      }`}>
                        {current.status}
                      </span>
                    </div>
                    {current.notes && (
                      <div className="col-span-2 sm:col-span-3 pt-1 border-t border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-400 mr-1.5">Notes:</span>
                        <span className="text-slate-700">{current.notes}</span>
                      </div>
                    )}
                  </div>

                  {loadingProofTxRef === current.txRef ? (
                    <div className="p-8 rounded-xl border border-slate-200 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                      <Loader2 size={20} className="animate-spin text-blue-600" />
                      <span>Loading payment screenshot...</span>
                    </div>
                  ) : current.proofImage ? (
                    <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-950 flex items-center justify-center p-2">
                      <img
                        src={current.proofImage}
                        alt="Uploaded payment proof"
                        className="max-w-full max-h-[45vh] object-contain rounded-lg"
                      />
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
                      No image screenshot attached for this submission (reference ID only).
                    </div>
                  )}

                  {current.status === 'PENDING_MANUAL' && (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={busyKey === current.txRef}
                        onClick={() => {
                          setRejectTarget(current);
                          setRejectReason('');
                        }}
                        className="px-4 py-2 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle size={14} /> Reject Payment
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === current.txRef}
                        onClick={() => {
                          setApproveTarget(current);
                          setApproveConfirmed(false);
                        }}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 size={14} /> Approve &amp; Activate
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Lock Workspace Confirmation Modal (with Reason) */}
      {suspendTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setSuspendTarget(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-amber-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-amber-100 bg-amber-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-900">
                <AlertTriangle size={18} className="shrink-0" />
                <h3 className="font-black text-sm">Lock Business — {suspendTarget.businessName}</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setSuspendTarget(null)}
                className="p-1 rounded-lg text-amber-600 hover:bg-amber-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                This will immediately lock POS, Inventory, Sales, Reports, and Storefront for <strong>{suspendTarget.businessName}</strong> ({suspendTarget.ownerEmail}) until payment is verified or unlocked.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Your free trial or subscription period has ended. Please pay and upload payment proof to unlock your workspace.',
                  'Your subscription balance is overdue. Please pay and upload payment proof to continue.',
                  'Your workspace is temporarily locked for account verification.',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSuspendReason(preset)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold text-left cursor-pointer"
                  >
                    {preset.split('.')[0]}
                  </button>
                ))}
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  Message shown to customer *
                </label>
                <textarea
                  rows={3}
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder="Enter a polite reason for locking..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500 outline-none"
                />
              </div>
              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lockConfirmed}
                  onChange={(e) => setLockConfirmed(e.target.checked)}
                  className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                <span className="font-semibold text-amber-950">
                  I confirm I want to lock <strong>{suspendTarget.businessName}</strong> now.
                </span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => setSuspendTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!!busyKey || !suspendReason.trim() || !lockConfirmed}
                  onClick={async () => {
                    const target = suspendTarget;
                    const reason = suspendReason.trim();
                    await mutateTenant(target.id, {
                      subscriptionStatus: 'suspended',
                      suspensionReason: reason,
                    });
                    setSuspendTarget(null);
                    setLockConfirmed(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyKey === suspendTarget.id ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Locking...</span>
                    </>
                  ) : (
                    <span>Confirm Lock</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Subscription Package & Promotion Modal */}
      {editingPkg && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setEditingPkg(null);
          }}
        >
          <form
            onSubmit={savePackageChanges}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="font-black text-sm text-slate-900">
                  Edit {editingPkg.name} Package ({editingPkg.id})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Updates apply immediately across Landing Page pricing, Signup, and Plan &amp; Billing.
                </p>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setEditingPkg(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Package Name</label>
                  <input
                    type="text"
                    required
                    value={editingPkg.name}
                    onChange={(e) => setEditingPkg({ ...editingPkg, name: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Free Trial (Days)</label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    required
                    value={editingPkg.trialDays}
                    onChange={(e) => setEditingPkg({ ...editingPkg, trialDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>
                <div className="flex items-end pb-1">
                  <label className="inline-flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingPkg.isActive}
                      onChange={(e) => setEditingPkg({ ...editingPkg, isActive: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    <span>Show on Landing &amp; Billing</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Tagline</label>
                <input
                  type="text"
                  value={editingPkg.tagline}
                  onChange={(e) => setEditingPkg({ ...editingPkg, tagline: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Regular Monthly Price (MK)</label>
                  <input
                    type="number"
                    min={100}
                    required
                    value={editingPkg.monthlyPriceMwk}
                    onChange={(e) => setEditingPkg({ ...editingPkg, monthlyPriceMwk: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Regular Annual Price (MK)</label>
                  <input
                    type="number"
                    min={100}
                    required
                    value={editingPkg.annualPriceMwk}
                    onChange={(e) => setEditingPkg({ ...editingPkg, annualPriceMwk: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              {/* Promotion Section */}
              <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 font-black text-amber-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingPkg.promoEnabled}
                      onChange={(e) => setEditingPkg({ ...editingPkg, promoEnabled: e.target.checked })}
                      className="rounded border-amber-400"
                    />
                    <Sparkles size={14} className="text-amber-600" />
                    <span>Put Package on Promotion (Visible on Landing Page)</span>
                  </label>
                  {editingPkg.promoEnabled && (
                    <div className="flex items-center gap-1">
                      {[10, 20, 25, 30, 50].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() =>
                            setEditingPkg({
                              ...editingPkg,
                              discountPercent: pct,
                              promoLabel: `${pct}% OFF`,
                              promoMonthlyPriceMwk: Math.max(100, Math.round(editingPkg.monthlyPriceMwk * (1 - pct / 100))),
                              promoAnnualPriceMwk: Math.max(100, Math.round(editingPkg.annualPriceMwk * (1 - pct / 100))),
                            })
                          }
                          className="px-2 py-0.5 rounded-md bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-[10px] cursor-pointer"
                        >
                          -{pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {editingPkg.promoEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block font-bold text-amber-900 mb-1">Promotion Badge Text</label>
                      <input
                        type="text"
                        value={editingPkg.promoLabel}
                        onChange={(e) => setEditingPkg({ ...editingPkg, promoLabel: e.target.value })}
                        placeholder="e.g. 25% OFF or Launch Promo"
                        className="w-full px-3 py-2 border border-amber-200 bg-white rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-amber-900 mb-1">Promo End Date (Optional)</label>
                      <input
                        type="date"
                        value={editingPkg.promoEndsAtDate}
                        onChange={(e) => setEditingPkg({ ...editingPkg, promoEndsAtDate: e.target.value })}
                        className="w-full px-3 py-2 border border-amber-200 bg-white rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-amber-900 mb-1">Promo Monthly Price (MK)</label>
                      <input
                        type="number"
                        min={100}
                        value={editingPkg.promoMonthlyPriceMwk}
                        onChange={(e) => setEditingPkg({ ...editingPkg, promoMonthlyPriceMwk: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-amber-200 bg-white rounded-xl font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-amber-900 mb-1">Promo Annual Price (MK)</label>
                      <input
                        type="number"
                        min={100}
                        value={editingPkg.promoAnnualPriceMwk}
                        onChange={(e) => setEditingPkg({ ...editingPkg, promoAnnualPriceMwk: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-amber-200 bg-white rounded-xl font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Quotas */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Max Branches</label>
                  <input
                    type="number"
                    min={1}
                    value={editingPkg.entitlements.maxBranches}
                    onChange={(e) =>
                      setEditingPkg({
                        ...editingPkg,
                        entitlements: { ...editingPkg.entitlements, maxBranches: Number(e.target.value) },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Max Staff Users</label>
                  <input
                    type="number"
                    min={1}
                    value={editingPkg.entitlements.maxUsers}
                    onChange={(e) =>
                      setEditingPkg({
                        ...editingPkg,
                        entitlements: { ...editingPkg.entitlements, maxUsers: Number(e.target.value) },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Max Products</label>
                  <input
                    type="number"
                    min={10}
                    value={editingPkg.entitlements.maxProducts}
                    onChange={(e) =>
                      setEditingPkg({
                        ...editingPkg,
                        entitlements: { ...editingPkg.entitlements, maxProducts: Number(e.target.value) },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Max Employees</label>
                  <input
                    type="number"
                    min={1}
                    value={editingPkg.entitlements.maxEmployees}
                    onChange={(e) =>
                      setEditingPkg({
                        ...editingPkg,
                        entitlements: { ...editingPkg.entitlements, maxEmployees: Number(e.target.value) },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              {/* Feature Toggles */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                {([
                  ['storefrontEnabled', 'Storefront'],
                  ['creditsEnabled', 'Credit Book'],
                  ['payrollEnabled', 'HR & Payroll'],
                  ['stationeryEnabled', 'Stationery'],
                  ['pushNotificationsEnabled', 'Push Alerts'],
                  ['passkeysEnabled', 'Passkeys'],
                  ['aiFinderEnabled', 'AI Finder'],
                  ['fullReportsEnabled', 'Full Reports'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editingPkg.entitlements[key])}
                      onChange={(e) =>
                        setEditingPkg({
                          ...editingPkg,
                          entitlements: { ...editingPkg.entitlements, [key]: e.target.checked },
                        })
                      }
                      className="rounded border-slate-300"
                    />
                    <span className="font-semibold text-slate-700">{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setEditingPkg(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === `pkg:${editingPkg.id}`}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busyKey === `pkg:${editingPkg.id}` ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>Save Package</span>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stage 1: Move Business to Trash (Soft Delete - Restorable) */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setDeleteTarget(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-amber-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-amber-100 bg-amber-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-900">
                <AlertTriangle size={18} className="shrink-0" />
                <h3 className="font-black text-sm">Move Business to Trash (Restorable)</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setDeleteTarget(null)}
                className="p-1 rounded-lg text-amber-700 hover:bg-amber-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-black text-slate-900 text-sm">{deleteTarget.businessName}</div>
                <div className="text-slate-600">{deleteTarget.ownerEmail}</div>
                <div className="font-mono text-[11px] text-slate-400">
                  ID: {deleteTarget.id} &bull; /s/{deleteTarget.slug} &bull; {deleteTarget.subscriptionStatus.toUpperCase()}
                </div>
              </div>
              <p className="text-slate-700 leading-relaxed font-medium">
                This will suspend the shop, pause its storefront, and disable shop logins while keeping <strong>all Firestore data and login accounts preserved in Trash</strong> so you can restore it anytime.
              </p>
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">Reason (optional):</label>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="e.g. Shop closed or inactive account"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500 outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  Type exact business name <span className="font-mono text-amber-800">{deleteTarget.businessName}</span> to confirm:
                </label>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder={deleteTarget.businessName}
                  autoFocus
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500 outline-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    !!busyKey ||
                    deleteConfirmText.trim().toLowerCase() !== deleteTarget.businessName.trim().toLowerCase()
                  }
                  onClick={confirmDeleteTenant}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyKey === `del:${deleteTarget.id}` ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Moving to Trash...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={14} />
                      <span>Move to Trash</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Stage 2: Permanent Deletion Confirmation Modal (Trash Only) */}
      {permanentDeleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setPermanentDeleteTarget(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-rose-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-rose-100 bg-rose-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-800">
                <AlertTriangle size={18} className="shrink-0" />
                <h3 className="font-black text-sm">Permanently Purge Business</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setPermanentDeleteTarget(null)}
                className="p-1 rounded-lg text-rose-500 hover:bg-rose-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-black text-slate-900 text-sm">{permanentDeleteTarget.businessName}</div>
                <div className="text-slate-600">{permanentDeleteTarget.ownerEmail}</div>
                <div className="font-mono text-[11px] text-slate-400">
                  ID: {permanentDeleteTarget.id} &bull; /s/{permanentDeleteTarget.slug}
                </div>
              </div>
              <p className="text-rose-800 leading-relaxed font-medium">
                This will <strong>irreversibly erase</strong> all Firestore records (products, sales, expenses, staff, settings, storefront slug) and permanently delete all shop login accounts.
              </p>
              <button
                type="button"
                disabled={busyKey === `export:${permanentDeleteTarget.id}`}
                onClick={() => void exportTenantBackup(permanentDeleteTarget.id, permanentDeleteTarget.slug || permanentDeleteTarget.businessName)}
                className="w-full px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {busyKey === `export:${permanentDeleteTarget.id}` ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                <span>Download JSON Backup Before Deleting</span>
              </button>
              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-rose-200 bg-rose-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={permanentDeleteAck}
                  onChange={(e) => setPermanentDeleteAck(e.target.checked)}
                  className="mt-0.5 rounded border-rose-300"
                />
                <span className="text-rose-900 font-semibold">
                  I confirm I want to permanently purge this shop and cannot restore it from Trash afterward.
                </span>
              </label>
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  Type exact business name <span className="font-mono text-rose-700">{permanentDeleteTarget.businessName}</span> to purge:
                </label>
                <input
                  type="text"
                  value={permanentDeleteConfirmText}
                  onChange={(e) => setPermanentDeleteConfirmText(e.target.value)}
                  placeholder={permanentDeleteTarget.businessName}
                  autoFocus
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-rose-500 outline-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => setPermanentDeleteTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    !!busyKey ||
                    !permanentDeleteAck ||
                    permanentDeleteConfirmText.trim().toLowerCase() !== permanentDeleteTarget.businessName.trim().toLowerCase()
                  }
                  onClick={confirmPermanentDeleteTenant}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyKey === `perm:${permanentDeleteTarget.id}` ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Purging...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={14} />
                      <span>Delete Forever</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Restore Business From Uploaded JSON Backup Modal */}
      {backupRestoreDraft && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setBackupRestoreDraft(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-emerald-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-emerald-100 bg-emerald-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-900">
                <Upload size={18} className="shrink-0" />
                <h3 className="font-black text-sm">Restore Business From Backup</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setBackupRestoreDraft(null)}
                className="p-1 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              {backupRestoreDraft.resultTempPasswords ? (
                <>
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                    Business restored! Recreated Auth accounts were given temporary passwords (existing accounts kept their previous passwords):
                  </div>
                  <div className="space-y-1.5">
                    {backupRestoreDraft.resultTempPasswords.map((tp) => (
                      <div key={tp.email} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">{tp.email}</div>
                          <div className="text-[11px] text-slate-500">{tp.role}</div>
                        </div>
                        <code className="px-2 py-1 rounded bg-white border border-slate-200 font-mono font-bold text-emerald-800">
                          {tp.tempPassword}
                        </code>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setBackupRestoreDraft(null)}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-black text-slate-900 text-sm">{backupRestoreDraft.businessName}</div>
                    {backupRestoreDraft.ownerEmail && <div className="text-slate-600">{backupRestoreDraft.ownerEmail}</div>}
                    <div className="font-mono text-[11px] text-slate-500">
                      ID: {backupRestoreDraft.tenantId} &bull; {backupRestoreDraft.docCount} records
                    </div>
                    <div className="text-[11px] text-slate-500">
                      File: {backupRestoreDraft.fileName} &bull; Exported: {backupRestoreDraft.exportedAt}
                    </div>
                  </div>
                  {backupRestoreDraft.requiresOverwrite && (
                    <label className="flex items-start gap-2 p-2.5 rounded-xl border border-amber-200 bg-amber-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={backupRestoreDraft.overwrite}
                        onChange={(e) =>
                          setBackupRestoreDraft((prev) => (prev ? { ...prev, overwrite: e.target.checked } : prev))
                        }
                        className="mt-0.5 rounded border-amber-400"
                      />
                      <span className="text-amber-900 font-semibold">
                        This business is currently active. Overwrite / merge its workspace data with this backup snapshot.
                      </span>
                    </label>
                  )}
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={!!busyKey}
                      onClick={() => setBackupRestoreDraft(null)}
                      className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!!busyKey || (backupRestoreDraft.requiresOverwrite && !backupRestoreDraft.overwrite)}
                      onClick={confirmRestoreFromBackup}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {busyKey === 'restore-backup' ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          <span>Restoring...</span>
                        </>
                      ) : (
                        <>
                          <RotateCcw size={14} />
                          <span>Restore Business</span>
                        </>
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Explicit Approve Payment Confirmation Modal */}
      {approveTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setApproveTarget(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-emerald-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-emerald-100 bg-emerald-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-900">
                <CheckCircle2 size={18} />
                <h3 className="font-black text-sm">Approve Payment &amp; Activate</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setApproveTarget(null)}
                className="p-1 rounded-lg hover:bg-emerald-100 text-emerald-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div>Business: <strong>{approveTarget.businessName}</strong></div>
                <div>Purchase Type: <strong className="uppercase">{approveTarget.purchaseType || approveTarget.billingCycle}</strong></div>
                <div>Amount: <strong>{approveTarget.currency || 'MWK'} {Number(approveTarget.paidAmountMwk || approveTarget.expectedAmountMwk || 0).toLocaleString()}</strong></div>
                <div>Channel / Ref: <strong className="font-mono">{approveTarget.channel} / {approveTarget.gatewayReference || approveTarget.txRef}</strong></div>
              </div>
              {(approveTarget.purchaseType === 'LIFETIME_LICENCE' || approveTarget.billingCycle === 'lifetime') && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                  Approving this payment will atomically lock reference <code className="font-mono">{approveTarget.gatewayReference || approveTarget.txRef}</code> and permanently grant a <strong>Lifetime Licence</strong> (hosted MsikaFlo access, no expiry).
                </div>
              )}
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={approveConfirmed}
                  onChange={(e) => setApproveConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600"
                />
                <span className="text-slate-700 font-medium">
                  I have verified that the payment receipt and amount match our receiving statement for this business.
                </span>
              </label>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => setApproveTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!approveConfirmed || busyKey === approveTarget.txRef}
                  onClick={() => void reviewPayment(approveTarget.txRef, true)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyKey === approveTarget.txRef ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Confirm Approval</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject Payment Modal (Reason Required) */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setRejectTarget(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-rose-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-rose-100 bg-rose-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-900">
                <XCircle size={18} />
                <h3 className="font-black text-sm">Reject Payment — {rejectTarget.businessName}</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setRejectTarget(null)}
                className="p-1 rounded-lg hover:bg-rose-100 text-rose-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void reviewPayment(rejectTarget.txRef, false, rejectReason);
              }}
              className="p-5 space-y-4 text-xs"
            >
              <p className="text-slate-600">
                Provide a clear rejection reason for reference <strong className="font-mono">{rejectTarget.gatewayReference || rejectTarget.txRef}</strong>. This will be recorded in the audit log and shown to the tenant without activating any licence.
              </p>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Rejection Reason *</label>
                <textarea
                  rows={3}
                  required
                  minLength={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Transaction reference not found on Airtel Money statement / Underpayment..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => setRejectTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === rejectTarget.txRef || rejectReason.trim().length < 3}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyKey === rejectTarget.txRef ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                  <span>Reject Payment</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tenant Details & Licence Management Modal */}
      {tenantDetailsTarget && (() => {
        const t = data?.tenants.find((x) => x.id === tenantDetailsTarget.id) || tenantDetailsTarget;
        const tenantIsLifetime = Boolean(t.isLifetime || t.licenceType === 'lifetime' || t.billingCycle === 'lifetime');
        const history = (data?.payments || []).filter((p) => p.tenantId === t.id);
        return (
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
            onClick={() => setTenantDetailsTarget(null)}
          >
            <div
              className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-3xl w-full overflow-hidden my-auto max-h-[92vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-black text-base">{t.businessName}</h3>
                    {tenantIsLifetime && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black uppercase inline-flex items-center gap-1">
                        <Award size={11} /> Lifetime Licence
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-300 mt-0.5">
                    ID: {t.id} &bull; /s/{t.slug} &bull; {t.ownerEmail}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTenantDetailsTarget(null)}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="p-4 sm:p-6 overflow-y-auto space-y-5 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Current Plan</div>
                    <div className="font-black text-slate-900 capitalize mt-0.5">{t.packageId}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Licence Type</div>
                    <div className="font-black text-slate-900 uppercase mt-0.5">
                      {tenantIsLifetime ? 'Lifetime (Hosted SaaS)' : (t.licenceType || t.billingCycle)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Workspace Status</div>
                    <div className={`font-black uppercase mt-0.5 ${t.subscriptionStatus === 'suspended' ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {t.subscriptionStatus}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Purchase / Activation Date</div>
                    <div className="font-semibold text-slate-800 mt-0.5">
                      {t.lifetimeActivatedAt
                        ? new Date(t.lifetimeActivatedAt).toLocaleString()
                        : new Date(t.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Expiry Date</div>
                    <div className="font-bold text-slate-900 mt-0.5">
                      {tenantIsLifetime ? 'None (Permanent)' : new Date(t.currentPeriodEnd || t.trialEndsAt || 0).toLocaleDateString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">City / Phone</div>
                    <div className="font-semibold text-slate-800 mt-0.5">{t.city} &bull; {t.phone}</div>
                  </div>
                </div>

                {tenantIsLifetime && (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                    <div className="font-black text-emerald-950 flex items-center gap-1.5">
                      <ShieldCheck size={15} className="text-emerald-700" /> Verified Lifetime Entitlement Details
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-emerald-900">
                      <div>Payment Reference: <strong className="font-mono">{t.lifetimeGatewayRef || t.lifetimePaymentRef || '-'}</strong></div>
                      <div>Channel: <strong>{t.lifetimeChannel || '-'}</strong></div>
                      <div>Verified Amount: <strong>{t.lifetimeCurrency || 'MWK'} {Number(t.lifetimeAmountPaid || 0).toLocaleString()}</strong></div>
                      <div>Approved By: <strong>{t.lifetimeVerifiedBy || '-'}</strong></div>
                      {t.lifetimeManualReason && (
                        <div className="sm:col-span-2">Manual Reason: <strong>{t.lifetimeManualReason}</strong></div>
                      )}
                    </div>
                  </div>
                )}

                {/* Super Admin Licence Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  {!tenantIsLifetime ? (
                    <button
                      type="button"
                      onClick={() => {
                        setGrantLifetimeTarget(t);
                        setGrantPackageId(t.packageId || 'enterprise');
                        setGrantReason('');
                        setGrantPaymentRef('');
                        setGrantAmountPaid(String(lifetimeForm.price));
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Award size={14} /> Grant Lifetime Licence Manually
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setRevokeLifetimeTarget(t);
                        setRevokeReason('');
                        setRevokeConfirmKeyword('');
                        setRevokeNextStatus('suspended');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ShieldAlert size={14} /> Revoke Lifetime Licence
                    </button>
                  )}

                  {t.subscriptionStatus !== 'suspended' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSuspendTarget(t);
                        setLockConfirmed(false);
                        setSuspendReason(
                          tenantIsLifetime
                            ? 'Workspace suspended by administrator for security/compliance review.'
                            : 'Your free trial or subscription period has ended. Please pay and upload payment proof to unlock your workspace.',
                        );
                      }}
                      className="px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold cursor-pointer"
                    >
                      Suspend Workspace
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void mutateTenant(t.id, { subscriptionStatus: 'active' })}
                      className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
                    >
                      Restore / Unlock Workspace
                    </button>
                  )}
                </div>

                {/* Payment History */}
                <div className="space-y-2">
                  <h4 className="font-black text-slate-900">Tenant Payment History ({history.length})</h4>
                  {history.length === 0 ? (
                    <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-slate-400">
                      No payment submissions found for this business.
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-50 text-slate-500 uppercase">
                          <tr>
                            <th className="p-2.5">Ref</th>
                            <th className="p-2.5">Type</th>
                            <th className="p-2.5">Amount</th>
                            <th className="p-2.5">Status</th>
                            <th className="p-2.5">Date</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {history.map((h) => (
                            <tr key={h.txRef}>
                              <td className="p-2.5 font-mono font-semibold">{h.gatewayReference || h.txRef}</td>
                              <td className="p-2.5">{h.purchaseType || h.billingCycle}</td>
                              <td className="p-2.5 font-bold">{h.currency || 'MWK'} {Number(h.paidAmountMwk || h.expectedAmountMwk || 0).toLocaleString()}</td>
                              <td className="p-2.5 font-bold">{h.status}</td>
                              <td className="p-2.5 text-slate-500">{new Date(h.createdAt).toLocaleDateString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Manual Lifetime Licence Grant Modal */}
      {grantLifetimeTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setGrantLifetimeTarget(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-emerald-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-emerald-100 bg-emerald-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-900">
                <Award size={18} />
                <h3 className="font-black text-sm">Grant Lifetime Licence — {grantLifetimeTarget.businessName}</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setGrantLifetimeTarget(null)}
                className="p-1 rounded-lg hover:bg-emerald-100 text-emerald-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleGrantLifetime} className="p-5 space-y-3.5 text-xs">
              <p className="text-slate-600">
                Manual Lifetime Licence activation grants permanent hosted MsikaFlo SaaS access (no expiry). An audit entry with your Super Admin identity will be recorded.
              </p>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Entitlement Tier *</label>
                <select
                  value={grantPackageId}
                  onChange={(e) => setGrantPackageId(e.target.value as PackageId)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                >
                  <option value="basic">Basic</option>
                  <option value="professional">Professional</option>
                  <option value="enterprise">Enterprise</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Invoice / Payment Ref (Optional)</label>
                  <input
                    type="text"
                    value={grantPaymentRef}
                    onChange={(e) => setGrantPaymentRef(e.target.value)}
                    placeholder="e.g. INV-2026-009"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Amount Paid ({lifetimeForm.currency})</label>
                  <input
                    type="number"
                    min={0}
                    value={grantAmountPaid}
                    onChange={(e) => setGrantAmountPaid(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Mandatory Audit Reason *</label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={grantReason}
                  onChange={(e) => setGrantReason(e.target.value)}
                  placeholder="Explain why Lifetime Licence is being manually granted (recorded in permanent audit trail)..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => setGrantLifetimeTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === `grant-lt:${grantLifetimeTarget.id}` || grantReason.trim().length < 5}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyKey === `grant-lt:${grantLifetimeTarget.id}` ? <Loader2 size={14} className="animate-spin" /> : <Award size={14} />}
                  <span>Activate Lifetime Licence</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Revoke Lifetime Licence Modal */}
      {revokeLifetimeTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!busyKey) setRevokeLifetimeTarget(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-rose-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-rose-100 bg-rose-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-900">
                <ShieldAlert size={18} />
                <h3 className="font-black text-sm">Revoke Lifetime Licence — {revokeLifetimeTarget.businessName}</h3>
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => setRevokeLifetimeTarget(null)}
                className="p-1 rounded-lg hover:bg-rose-100 text-rose-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleRevokeLifetime} className="p-5 space-y-3.5 text-xs">
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 font-semibold">
                Warning: This removes the tenant&apos;s permanent Lifetime entitlement and records an irreversible audit entry.
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Resulting Account State</label>
                <select
                  value={revokeNextStatus}
                  onChange={(e) => setRevokeNextStatus(e.target.value as 'suspended' | 'trial')}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                >
                  <option value="suspended">Suspend Workspace Immediately</option>
                  <option value="trial">Convert to 7-Day Grace/Trial</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Legal / Operational Reason *</label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  placeholder="Enter mandatory reason for revoking Lifetime Licence..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Type <code className="font-mono">REVOKE</code> to confirm *</label>
                <input
                  type="text"
                  required
                  value={revokeConfirmKeyword}
                  onChange={(e) => setRevokeConfirmKeyword(e.target.value)}
                  placeholder="REVOKE"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono uppercase"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => setRevokeLifetimeTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    busyKey === `revoke-lt:${revokeLifetimeTarget.id}` ||
                    revokeReason.trim().length < 5 ||
                    revokeConfirmKeyword.trim().toUpperCase() !== 'REVOKE'
                  }
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyKey === `revoke-lt:${revokeLifetimeTarget.id}` ? <Loader2 size={14} className="animate-spin" /> : <ShieldAlert size={14} />}
                  <span>Revoke Lifetime Licence</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
