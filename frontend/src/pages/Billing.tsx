import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  Building,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  CreditCard,
  Eye,
  HelpCircle,
  Loader2,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { compressDataUrl } from '../services/mediaService';
import { toast } from 'sonner';
import { auth } from '../lib/firebase';
import {
  SAAS_API_URL,
  useTenantContext,
  type BillingCycle,
  type LifetimeLicenceConfig,
  type PackageId,
  type PurchaseType,
} from '../lib/tenantContext';
import { getSubscriptionBannerState } from '../lib/entitlements';
import {
  DEFAULT_LIFETIME_LICENCE_CONFIG,
  DEFAULT_PUBLIC_PACKAGES,
  getPackageEffectivePricing,
  normalizeLifetimeLicenceConfig,
  type SubscriptionPackageItem,
} from '../lib/packagePricing';
import { useAuthStore } from '../store/authStore';
import { useSyncEngine } from '../hooks/useSyncEngine';
import { useCustomerNotificationStore, type CustomerNotificationItem } from '../store/notificationStore';
import LegalAcceptanceGate from '../components/LegalAcceptanceGate';
import type { LegalAcceptanceSubmission } from '../lib/legal';

type ExternalChannel = 'AIRTEL_MONEY' | 'TNM_MPAMBA' | 'NBS_BANK' | 'NBM_BANK';

interface BillingAccountChannel {
  channel: ExternalChannel;
  label: string;
  accountName: string;
  accountNumber: string;
  instructions: string;
}

interface PaymentRecord {
  txRef: string;
  packageId: PackageId;
  billingCycle: BillingCycle;
  purchaseType?: PurchaseType;
  expectedAmountMwk: number;
  paidAmountMwk?: number;
  currency?: string;
  provider: string;
  channel?: string;
  gatewayReference?: string;
  proofImage?: string;
  reviewNote?: string;
  activationMessage?: string;
  verifiedAt?: number;
  status: string;
  createdAt: number;
}

function formatPurchaseTypeLabel(p: Pick<PaymentRecord, 'purchaseType' | 'billingCycle'>): string {
  if (p.purchaseType === 'LIFETIME_LICENCE' || p.billingCycle === 'lifetime') return 'Lifetime Licence';
  if (p.purchaseType === 'ANNUAL' || p.billingCycle === 'annual') return 'Annual Subscription';
  if (p.purchaseType === 'MONTHLY' || p.billingCycle === 'monthly') return 'Monthly Subscription';
  return 'Other Payment';
}

const FALLBACK_ACCOUNTS: BillingAccountChannel[] = [
  {
    channel: 'AIRTEL_MONEY',
    label: 'Airtel Money',
    accountName: 'Indelible Technologies',
    accountNumber: 'Contact Indelible Support',
    instructions: 'Send exact MWK amount via Airtel Money, then enter the Airtel Money Transaction ID below.',
  },
  {
    channel: 'TNM_MPAMBA',
    label: 'TNM Mpamba',
    accountName: 'Indelible Technologies',
    accountNumber: 'Contact Indelible Support',
    instructions: 'Send exact MWK amount via TNM Mpamba, then enter the Mpamba Reference ID below.',
  },
  {
    channel: 'NBS_BANK',
    label: 'NBS Bank Transfer / BankApp',
    accountName: 'Indelible Technologies',
    accountNumber: 'Contact Indelible Support',
    instructions: 'Transfer via NBS BankApp or EFT using your Business Name as narration, then enter the reference.',
  },
  {
    channel: 'NBM_BANK',
    label: 'National Bank (NBM / Mo626)',
    accountName: 'Indelible Technologies',
    accountNumber: 'Contact Indelible Support',
    instructions: 'Transfer via Mo626 or NBM branch deposit, then enter the Mo626/bank reference below.',
  },
];

const SUPPORT_WHATSAPP_URL = 'https://wa.me/265993732694';
const SUPPORT_PHONE_URI = 'tel:+265993732694';
const SUPPORT_EMAIL = 'indelibletechnologiesmw@gmail.com';

function WhatsAppIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.469 3.484 1.344 5l-1.406 5.156 5.281-1.375c1.469.797 3.109 1.219 4.75 1.219 5.516 0 9.969-4.453 9.969-9.969S17.547 2 12.031 2zm5.813 14.125c-.25.703-1.438 1.344-2 1.422-.516.078-1.172.109-1.891-.125-.438-.141-.984-.328-1.703-.641-2.984-1.297-4.938-4.313-5.094-4.516-.141-.203-1.219-1.625-1.219-3.094s.766-2.188 1.047-2.484c.266-.297.594-.375.797-.375.203 0 .391 0 .563.016.188.016.438-.078.672.5.25.609.859 2.094.938 2.25.078.156.125.328.016.531-.094.203-.156.328-.313.5-.156.188-.328.406-.469.547-.156.156-.313.328-.141.641.188.313.813 1.344 1.75 2.172 1.203 1.078 2.219 1.406 2.531 1.563.313.156.5.125.688-.078.188-.219.797-.938 1.016-1.25.219-.313.422-.266.719-.156.297.109 1.875.891 2.188 1.047.313.156.531.234.609.359.078.125.078.734-.172 1.438z" />
    </svg>
  );
}

export default function Billing() {
  const { refreshTenantSession, user, logout } = useAuthStore();
  const { pendingCount, isSyncing, syncAll } = useSyncEngine();

  const ctx = useTenantContext();
  const banner = getSubscriptionBannerState();

  const [packages, setPackages] = useState<SubscriptionPackageItem[]>(DEFAULT_PUBLIC_PACKAGES);
  const [lifetimeConfig, setLifetimeConfig] = useState<LifetimeLicenceConfig>(DEFAULT_LIFETIME_LICENCE_CONFIG);
  const [selectedPkg, setSelectedPkg] = useState<PackageId>(ctx?.packageId || 'professional');
  const [selectedCycle, setSelectedCycle] = useState<BillingCycle>(
    ctx?.billingCycle === 'annual' ? 'annual' : 'monthly',
  );
  const [accounts, setAccounts] = useState<BillingAccountChannel[]>(FALLBACK_ACCOUNTS);
  const [selectedChannel, setSelectedChannel] = useState<ExternalChannel>('AIRTEL_MONEY');
  const [senderName, setSenderName] = useState(user?.name || '');
  const [senderPhone, setSenderPhone] = useState('');
  const [referenceId, setReferenceId] = useState('');
  const [notes, setNotes] = useState('');
  const [proofImage, setProofImage] = useState('');
  const proofInputRef = useRef<HTMLInputElement>(null);
  const paymentProofSectionRef = useRef<HTMLFormElement>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const [highlightProofUpload, setHighlightProofUpload] = useState(false);
  const [showPaymentSection, setShowPaymentSection] = useState(false);
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);

  // Dedicated Lifetime Licence checkout state
  const [lifetimeModalOpen, setLifetimeModalOpen] = useState(false);
  const [ltChannel, setLtChannel] = useState<ExternalChannel>('AIRTEL_MONEY');
  const [ltReference, setLtReference] = useState('');
  const [ltSenderName, setLtSenderName] = useState(user?.name || '');
  const [ltSenderPhone, setLtSenderPhone] = useState('');
  const [ltNotes, setLtNotes] = useState('');
  const [ltProofImage, setLtProofImage] = useState('');
  const [ltConfirmed, setLtConfirmed] = useState(false);
  const [ltSubmitBusy, setLtSubmitBusy] = useState(false);
  const [ltSubmittedRef, setLtSubmittedRef] = useState<string | null>(null);
  const ltProofInputRef = useRef<HTMLInputElement>(null);

  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [refreshingLicense, setRefreshingLicense] = useState(false);
  const [recurringLegalAcceptance, setRecurringLegalAcceptance] = useState<LegalAcceptanceSubmission | null>(null);
  const [ltLegalAcceptance, setLtLegalAcceptance] = useState<LegalAcceptanceSubmission | null>(null);
  const [pendingConfirmationNotif, setPendingConfirmationNotif] = useState<CustomerNotificationItem | null>(null);
  const [selectedActivationMsg, setSelectedActivationMsg] = useState<string | null>(null);
  const upsertCustomerNotif = useCustomerNotificationStore((s) => s.upsertLocalNotification);

  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketPriority, setTicketPriority] = useState<'LOW' | 'NORMAL' | 'HIGH'>('NORMAL');
  const [ticketBusy, setTicketBusy] = useState(false);

  const getBearer = async () => {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) throw new Error('Please sign in online to manage billing.');
    return idToken;
  };

  const fetchBillingData = useCallback(async () => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setLoadingHistory(true);
    try {
      const token = await getBearer();
      const [histRes, accRes, pkgRes] = await Promise.all([
        fetch(`${SAAS_API_URL}/v1/billing/history`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`${SAAS_API_URL}/v1/billing/accounts`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`${SAAS_API_URL}/v1/packages`).catch(() => null),
      ]);
      if (histRes.ok) {
        const data = await histRes.json();
        setPayments(Array.isArray(data.payments) ? data.payments : []);
      }
      if (accRes.ok) {
        const data = await accRes.json();
        if (Array.isArray(data.accounts) && data.accounts.length > 0) {
          setAccounts(data.accounts);
        }
        if (data.lifetimeConfig) {
          setLifetimeConfig(normalizeLifetimeLicenceConfig(data.lifetimeConfig));
        }
      }
      if (pkgRes && pkgRes.ok) {
        const data = await pkgRes.json();
        if (Array.isArray(data.packages) && data.packages.length > 0) {
          setPackages(data.packages);
        }
        if (data.lifetimeConfig) {
          setLifetimeConfig(normalizeLifetimeLicenceConfig(data.lifetimeConfig));
        }
      }
    } catch {
      // ignore offline
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchBillingData();
  }, [fetchBillingData]);

  const isLifetimeActive = Boolean(
    ctx &&
      (ctx.isLifetime || ctx.licenceType === 'lifetime' || ctx.billingCycle === 'lifetime') &&
      ctx.subscriptionStatus !== 'suspended',
  );
  const hasPendingLifetime = payments.some(
    (p) =>
      (p.purchaseType === 'LIFETIME_LICENCE' || p.billingCycle === 'lifetime') &&
      (p.status === 'PENDING_MANUAL' || p.status === 'PENDING'),
  );
  const effectiveCycle: 'monthly' | 'annual' = selectedCycle === 'annual' ? 'annual' : 'monthly';
  const activePlan = packages.find((p) => p.id === selectedPkg) || packages[1] || DEFAULT_PUBLIC_PACKAGES[1];
  const activePricing = getPackageEffectivePricing(activePlan);
  const payableAmount = effectiveCycle === 'annual' ? activePricing.annualPriceMwk : activePricing.monthlyPriceMwk;
  const activeAccount = accounts.find((a) => a.channel === selectedChannel) || accounts[0];
  const ltActiveAccount = accounts.find((a) => a.channel === ltChannel) || accounts[0];

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitBusy) return;
    if (!SAAS_API_URL) {
      toast.error('SaaS API URL is not configured.');
      return;
    }
    if (referenceId.trim().length < 4) {
      toast.error('Please enter a valid mobile money or bank transaction reference.');
      return;
    }
    if (!recurringLegalAcceptance || !recurringLegalAcceptance.accepted) {
      toast.error('Please review to the end and accept the applicable MsikaFlo legal agreements before submitting.');
      return;
    }
    setSubmitBusy(true);
    try {
      const token = await getBearer();
      const res = await fetch(`${SAAS_API_URL}/v1/billing/manual-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          packageId: selectedPkg,
          billingCycle: effectiveCycle,
          purchaseType: effectiveCycle === 'annual' ? 'ANNUAL' : 'MONTHLY',
          channel: selectedChannel,
          reference: referenceId.trim(),
          senderName: senderName.trim(),
          senderPhone: senderPhone.trim(),
          notes: notes.trim(),
          legalAcceptance: recurringLegalAcceptance,
          ...(proofImage ? { proofImage } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to submit payment proof.');
      setReferenceId('');
      setNotes('');
      setProofImage('');
      if (data.pendingNotification) {
        upsertCustomerNotif(data.pendingNotification);
        setPendingConfirmationNotif(data.pendingNotification);
      }
      toast.success('Payment Submitted Successfully!', {
        description: `Ref ${data.txRef} is pending verification by Indelible Technologies.`,
      });
      await fetchBillingData();
    } catch (err: any) {
      toast.error(err?.message || 'Submission failed.');
    } finally {
      setSubmitBusy(false);
    }
  };

  const handleLifetimeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ltSubmitBusy) return;
    if (!SAAS_API_URL) {
      toast.error('SaaS API URL is not configured.');
      return;
    }
    if (isLifetimeActive) {
      toast.info('Your business already holds an active Lifetime Licence.');
      return;
    }
    if (hasPendingLifetime) {
      toast.info('You already have a Lifetime Licence purchase pending verification.');
      return;
    }
    if (ltReference.trim().length < 4) {
      toast.error('Please enter the exact mobile money or bank transaction reference.');
      return;
    }
    if (!ltProofImage) {
      toast.error('Please upload payment evidence (screenshot or receipt) before submitting.');
      return;
    }
    if (!ltConfirmed) {
      toast.error('Please confirm the submitted payment details before submitting.');
      return;
    }
    if (!ltLegalAcceptance || !ltLegalAcceptance.accepted) {
      toast.error('Please review to the end and accept the Terms of Service and Lifetime Licence Agreement.');
      return;
    }

    setLtSubmitBusy(true);
    try {
      const token = await getBearer();
      const res = await fetch(`${SAAS_API_URL}/v1/billing/manual-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          packageId: lifetimeConfig.packageId,
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: ltChannel,
          reference: ltReference.trim(),
          senderName: ltSenderName.trim(),
          senderPhone: ltSenderPhone.trim(),
          notes: ltNotes.trim(),
          proofImage: ltProofImage,
          confirmed: true,
          legalAcceptance: ltLegalAcceptance,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to submit Lifetime Licence purchase request.');
      setLtSubmittedRef(String(data.txRef || ltReference.trim()));
      if (data.pendingNotification) {
        upsertCustomerNotif(data.pendingNotification);
        setPendingConfirmationNotif(data.pendingNotification);
      }
      setLtReference('');
      setLtNotes('');
      setLtProofImage('');
      setLtConfirmed(false);
      toast.success('Payment Submitted Successfully — Pending Verification', {
        description: 'Indelible Technologies will verify your payment evidence before activating permanent access.',
      });
      await fetchBillingData();
    } catch (err: any) {
      toast.error(err?.message || 'Submission failed.');
    } finally {
      setLtSubmitBusy(false);
    }
  };

  const handleSupportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setTicketBusy(true);
    try {
      const token = await getBearer();
      const res = await fetch(`${SAAS_API_URL}/v1/support/tickets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subject: ticketSubject.trim(),
          message: ticketMessage.trim(),
          priority: ticketPriority,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to send help request.');
      setTicketSubject('');
      setTicketMessage('');
      toast.success('Help request sent to Indelible Technologies.', {
        description: `Reference ID: ${data.ticketId}`,
      });
    } catch (err: any) {
      toast.error(err?.message || 'Could not send help request.');
    } finally {
      setTicketBusy(false);
    }
  };

  const openPaymentUploadSection = () => {
    setShowPaymentSection(true);
    setHighlightProofUpload(true);
    setTimeout(() => {
      paymentProofSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      referenceInputRef.current?.focus();
    }, 120);
    setTimeout(() => setHighlightProofUpload(false), 3000);
  };

  const lockedReason =
    ctx?.subscriptionStatus === 'suspended'
      ? (ctx.suspensionReason?.trim() || 'Your subscription period has ended. Complete payment to continue using MsikaFlo.')
      : banner.reason;

  return (
    <div className="px-0 py-3 sm:p-4 md:p-6 w-full space-y-4 sm:space-y-6 pb-24">
      {(!banner.isBlocked || showPaymentSection) && (
        <div className="px-3 sm:px-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
              <CreditCard className="text-blue-600" /> Plan &amp; Subscription Billing
            </h1>
            <p className="text-xs sm:text-sm text-slate-500">
              Complete payment via Airtel Money, TNM Mpamba, NBS Bank, or National Bank (Mo626), then submit your reference below.
            </p>
          </div>

          <button
            type="button"
            disabled={refreshingLicense}
            onClick={async () => {
              setRefreshingLicense(true);
              try {
                await refreshTenantSession();
                await fetchBillingData();
                toast.success('Workspace status refreshed.');
              } finally {
                setRefreshingLicense(false);
              }
            }}
            className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-2 shadow-2xs cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw size={14} className={refreshingLicense ? 'animate-spin' : ''} />
            <span>Refresh Status</span>
          </button>
        </div>
      )}

      {/* Clean, Polite Workspace Locked Card */}
      {banner.isBlocked && (
        <div className="p-4 sm:p-7 rounded-none sm:rounded-2xl bg-white border-y sm:border border-slate-200 text-slate-900 space-y-5 shadow-sm max-w-2xl mx-auto">
          <div className="flex flex-col sm:flex-row sm:items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
              <Lock className="text-amber-700" size={22} />
            </div>
            <div className="flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold uppercase tracking-wide">
                  Workspace Locked
                </span>
                {ctx?.businessName && (
                  <span className="text-xs font-semibold text-slate-500">{ctx.businessName}</span>
                )}
              </div>
              <h2 className="font-bold text-lg text-slate-900">
                Your workspace is temporarily locked
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {lockedReason}
              </p>
              {user?.role !== 'ADMIN' && (
                <p className="text-xs text-slate-500">
                  Please contact your Business Administrator to complete renewal.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {user?.role === 'ADMIN' && (
              <>
                {!ctx?.isLifetime && lifetimeConfig.enabled && !hasPendingLifetime && (
                  <button
                    type="button"
                    onClick={() => {
                      setLtSubmittedRef(null);
                      setLifetimeModalOpen(true);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs cursor-pointer transition"
                  >
                    <Award size={14} />
                    <span>Upgrade to Lifetime Licence</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (showPaymentSection) {
                      setShowPaymentSection(false);
                    } else {
                      openPaymentUploadSection();
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs cursor-pointer transition"
                >
                  <Upload size={14} />
                  <span>{showPaymentSection ? 'Hide Payment Form' : 'Pay & Upload Payment Proof'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              disabled={refreshingLicense}
              onClick={async () => {
                setRefreshingLicense(true);
                try {
                  await refreshTenantSession();
                  await fetchBillingData();
                  toast.success('Workspace status refreshed.');
                } finally {
                  setRefreshingLicense(false);
                }
              }}
              className="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <RefreshCw size={13} className={refreshingLicense ? 'animate-spin' : ''} />
              <span>Refresh Status</span>
            </button>

            <button
              type="button"
              onClick={() => logout()}
              className="px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-semibold cursor-pointer transition"
            >
              Sign Out
            </button>
          </div>

          <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-500">Need help? Reach us directly:</span>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={SUPPORT_WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="WhatsApp Support"
                title="Chat on WhatsApp"
                className="w-9 h-9 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white inline-flex items-center justify-center shadow-2xs transition"
              >
                <WhatsAppIcon className="w-5 h-5" />
              </a>

              <a
                href={SUPPORT_PHONE_URI}
                aria-label="Call Support"
                title="Call Support"
                className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-900 text-white inline-flex items-center justify-center shadow-2xs transition"
              >
                <Phone size={15} />
              </a>

              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition"
              >
                <Mail size={14} className="text-blue-600 shrink-0" />
                <span>{SUPPORT_EMAIL}</span>
              </a>
            </div>
          </div>

          {pendingCount > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-900">
                <strong>{pendingCount} offline record(s)</strong> saved on this device. Sync them to cloud safely.
              </div>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => syncAll(true)}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <CloudUpload size={14} className={isSyncing ? 'animate-spin' : ''} />
                <span>{isSyncing ? 'Syncing...' : 'Sync Offline Records'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {(!banner.isBlocked || showPaymentSection) && (
      <>
      {/* Active Lifetime Licence Status Banner */}
      {isLifetimeActive && ctx && (
        <div className="rounded-none sm:rounded-2xl bg-gradient-to-br from-emerald-950 via-teal-900 to-slate-900 text-white px-3 py-4 sm:p-6 shadow-lg border-y sm:border border-emerald-500/40 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-400/20 border border-emerald-400/40 flex items-center justify-center shrink-0 text-emerald-300">
                <Award size={26} />
              </div>
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold uppercase tracking-wider">
                  <ShieldCheck size={12} /> Verified Permanent SaaS Licence
                </div>
                <h2 className="text-xl font-black tracking-tight text-white">Lifetime Licence Active</h2>
                <p className="text-xs sm:text-sm text-emerald-100/90 max-w-2xl leading-relaxed">
                  You have purchased MsikaFlo permanently. No recurring subscription payment is required for your licence.
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-[11px] uppercase tracking-wider text-emerald-300/80 font-bold">Business</div>
              <div className="font-bold text-sm text-white">{ctx.businessName}</div>
              <div className="text-[11px] font-mono text-emerald-200/75">/s/{ctx.slug}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-white/15 text-xs">
            <div className="bg-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase text-emerald-200/80 font-bold">Status</div>
              <div className="font-black text-emerald-300 mt-0.5">Active</div>
            </div>
            <div className="bg-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase text-emerald-200/80 font-bold">Licence Type</div>
              <div className="font-black text-white mt-0.5">Lifetime</div>
            </div>
            <div className="bg-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase text-emerald-200/80 font-bold">Expiry Date</div>
              <div className="font-black text-white mt-0.5">None</div>
            </div>
            <div className="bg-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase text-emerald-200/80 font-bold">Renewal Required</div>
              <div className="font-black text-white mt-0.5">No</div>
            </div>
            <div className="bg-white/10 rounded-xl p-3 col-span-2 sm:col-span-1">
              <div className="text-[10px] uppercase text-emerald-200/80 font-bold">Next Subscription Payment</div>
              <div className="font-black text-white mt-0.5">None</div>
            </div>
          </div>

          {(ctx.lifetimeActivatedAt || ctx.lifetimePaymentRef) && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-emerald-100/80">
              {ctx.lifetimeActivatedAt ? (
                <span>Purchased: <strong>{new Date(ctx.lifetimeActivatedAt).toLocaleDateString()}</strong></span>
              ) : null}
              {ctx.lifetimeGatewayRef || ctx.lifetimePaymentRef ? (
                <span>Reference: <strong className="font-mono">{ctx.lifetimeGatewayRef || ctx.lifetimePaymentRef}</strong></span>
              ) : null}
              {ctx.lifetimeAmountPaid ? (
                <span>Verified Amount: <strong>{ctx.lifetimeCurrency || 'MWK'} {Number(ctx.lifetimeAmountPaid).toLocaleString()}</strong></span>
              ) : null}
            </div>
          )}
        </div>
      )}

      {/* My Plan & Licence Section */}
      {ctx && (() => {
        const latestVerified = payments.find((p) => p.status === 'VERIFIED');
        const latestPending = payments.find((p) => p.status === 'PENDING_MANUAL' || p.status === 'PENDING');
        const paymentStatusLabel = latestPending
          ? 'Pending Verification'
          : latestVerified || isLifetimeActive
            ? 'Verified'
            : ctx.subscriptionStatus === 'trial'
              ? 'Free Trial'
              : 'Renewal Due';
        const displayAmount = isLifetimeActive && ctx.lifetimeAmountPaid
          ? `${ctx.lifetimeCurrency || 'MWK'} ${Number(ctx.lifetimeAmountPaid).toLocaleString()}`
          : latestVerified
            ? `${latestVerified.currency || 'MWK'} ${Number(latestVerified.paidAmountMwk || latestVerified.expectedAmountMwk || 0).toLocaleString()}`
            : '-';
        const displayRef = isLifetimeActive
          ? (ctx.lifetimeGatewayRef || ctx.lifetimePaymentRef || '-')
          : (latestVerified?.gatewayReference || latestVerified?.txRef || '-');
        const activationDateLabel = isLifetimeActive && ctx.lifetimeActivatedAt
          ? new Date(ctx.lifetimeActivatedAt).toLocaleDateString()
          : latestVerified?.verifiedAt
            ? new Date(latestVerified.verifiedAt).toLocaleDateString()
            : latestVerified?.createdAt
              ? new Date(latestVerified.createdAt).toLocaleDateString()
              : '-';

        return (
          <div className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 px-3 py-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-black text-slate-900">My Plan &amp; Licence</h2>
                <p className="text-xs text-slate-500">{ctx.businessName} (<span className="font-mono">/s/{ctx.slug}</span>)</p>
              </div>
              {isLifetimeActive ? (
                <span className="px-3 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-black uppercase tracking-wide inline-flex items-center gap-1.5">
                  <Award size={13} /> LIFETIME LICENCE ACTIVE
                </span>
              ) : (
                <span className={`px-3 py-1 rounded-full text-[11px] font-black uppercase ${
                  ctx.subscriptionStatus === 'active'
                    ? 'bg-emerald-100 text-emerald-800'
                    : ctx.subscriptionStatus === 'trial'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-amber-100 text-amber-800'
                }`}>
                  {ctx.subscriptionStatus === 'suspended' ? 'Suspended' : ctx.subscriptionStatus}
                </span>
              )}
            </div>

            {isLifetimeActive && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1">
                <div className="font-black text-emerald-900">LIFETIME LICENCE ACTIVE</div>
                <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] font-semibold text-emerald-800">
                  <li>• Permanent hosted licence</li>
                  <li>• No monthly renewal</li>
                  <li>• No annual renewal</li>
                  <li>• No automatic expiry</li>
                </ul>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">Current Plan</div>
                <div className="font-black text-slate-900 capitalize mt-0.5">{ctx.packageId}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">Licence Type</div>
                <div className="font-black text-blue-700 capitalize mt-0.5">
                  {isLifetimeActive ? 'Lifetime' : (ctx.licenceType || ctx.billingCycle)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">Payment Status</div>
                <div className="font-bold text-slate-800 mt-0.5">{paymentStatusLabel}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">
                  {isLifetimeActive ? 'Purchase / Activation Date' : 'Activation Date'}
                </div>
                <div className="font-bold text-slate-800 mt-0.5">{activationDateLabel}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">Amount Paid</div>
                <div className="font-bold text-slate-900 mt-0.5">{displayAmount}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">Transaction Reference</div>
                <div className="font-mono font-bold text-slate-800 mt-0.5 truncate" title={displayRef}>{displayRef}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">Next Renewal Date</div>
                <div className="font-bold text-slate-800 mt-0.5">
                  {isLifetimeActive
                    ? 'None'
                    : ctx.subscriptionStatus === 'trial'
                      ? `Trial ends ${new Date(ctx.trialEndsAt || ctx.currentPeriodEnd).toLocaleDateString()}`
                      : ctx.currentPeriodEnd
                        ? new Date(ctx.currentPeriodEnd).toLocaleDateString()
                        : 'Upon Trial End'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-[10px] font-bold uppercase text-slate-400">Expiry Date</div>
                <div className="font-bold text-slate-800 mt-0.5">
                  {isLifetimeActive
                    ? 'None'
                    : new Date(ctx.currentPeriodEnd || ctx.trialEndsAt).toLocaleDateString()}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 col-span-2">
                <div className="text-[10px] font-bold uppercase text-slate-400">Workspace Entitlements</div>
                <div className="font-semibold text-slate-700 mt-0.5">
                  {ctx.entitlements.maxBranches} Branches &bull; {ctx.entitlements.maxUsers} Staff &bull; {ctx.entitlements.maxProducts.toLocaleString()} Products
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pending Lifetime Verification Banner */}
      {!isLifetimeActive && hasPendingLifetime && (
        <div className="px-3 py-4 sm:p-5 rounded-none sm:rounded-2xl bg-amber-50 border-y sm:border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Loader2 size={20} className="text-amber-700 animate-spin shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-sm font-black text-amber-950">Lifetime Licence Purchase — Pending Verification</div>
              <p className="text-xs text-amber-900">
                Your Lifetime Licence payment evidence has been received and is awaiting Super Admin verification. Permanent activation will take effect immediately upon approval.
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-amber-200/80 text-amber-950 text-[11px] font-black uppercase self-start sm:self-center shrink-0">
            Pending Verification
          </span>
        </div>
      )}

      {/* Choose Your MsikaFlo Plan (3 Licensing Options) */}
      <div className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 px-3 py-4 sm:p-6 shadow-xs space-y-4 sm:space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg sm:text-xl font-black text-slate-900">Choose Your MsikaFlo Plan</h2>
            <p className="text-xs sm:text-sm text-slate-500">
              Subscribe flexibly with monthly or annual billing, or unlock permanent hosted access with a one-time Lifetime Licence.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Option A: Monthly Subscription */}
          <div className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition ${
            !isLifetimeActive && effectiveCycle === 'monthly'
              ? 'border-blue-500 bg-blue-50/40 ring-1 ring-blue-500/40'
              : 'border-slate-200 bg-white'
          }`}>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-blue-700">Recurring</span>
                {!isLifetimeActive && ctx?.billingCycle === 'monthly' && ctx.subscriptionStatus === 'active' && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-bold">Current</span>
                )}
              </div>
              <h3 className="text-lg font-black text-slate-900">Monthly Subscription</h3>
              <div className="text-2xl font-black text-slate-900">
                MK {activePricing.monthlyPriceMwk.toLocaleString()}
                <span className="text-xs font-semibold text-slate-500"> / month ({activePlan.name})</span>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 pt-1">
                <li className="flex items-center gap-2"><Check size={14} className="text-blue-600 shrink-0" /> Pay monthly as you grow</li>
                <li className="flex items-center gap-2"><Check size={14} className="text-blue-600 shrink-0" /> Renewable every 30 days</li>
                <li className="flex items-center gap-2"><Check size={14} className="text-blue-600 shrink-0" /> Hosted cloud backup &amp; sync</li>
              </ul>
            </div>
            {user?.role === 'ADMIN' && !isLifetimeActive && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCycle('monthly');
                  setShowPaymentSection(true);
                  setTimeout(() => {
                    paymentProofSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 100);
                }}
                className="w-full py-2.5 rounded-xl border border-blue-600 text-blue-700 hover:bg-blue-50 font-bold text-xs transition cursor-pointer"
              >
                Subscribe Monthly
              </button>
            )}
          </div>

          {/* Option B: Annual Subscription */}
          <div className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition ${
            !isLifetimeActive && effectiveCycle === 'annual'
              ? 'border-blue-500 bg-blue-50/40 ring-1 ring-blue-500/40'
              : 'border-slate-200 bg-white'
          }`}>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-indigo-700">Save 2 Months</span>
                {!isLifetimeActive && ctx?.billingCycle === 'annual' && ctx.subscriptionStatus === 'active' && (
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">Current</span>
                )}
              </div>
              <h3 className="text-lg font-black text-slate-900">Annual Subscription</h3>
              <div className="text-2xl font-black text-slate-900">
                MK {activePricing.annualPriceMwk.toLocaleString()}
                <span className="text-xs font-semibold text-slate-500"> / year ({activePlan.name})</span>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 pt-1">
                <li className="flex items-center gap-2"><Check size={14} className="text-indigo-600 shrink-0" /> 12 months continuous access</li>
                <li className="flex items-center gap-2"><Check size={14} className="text-indigo-600 shrink-0" /> Lower effective monthly cost</li>
                <li className="flex items-center gap-2"><Check size={14} className="text-indigo-600 shrink-0" /> Hosted cloud backup &amp; sync</li>
              </ul>
            </div>
            {user?.role === 'ADMIN' && !isLifetimeActive && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCycle('annual');
                  setShowPaymentSection(true);
                  setTimeout(() => {
                    paymentProofSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 100);
                }}
                className="w-full py-2.5 rounded-xl border border-indigo-600 text-indigo-700 hover:bg-indigo-50 font-bold text-xs transition cursor-pointer"
              >
                Subscribe Annually
              </button>
            )}
          </div>

          {/* Option C: Lifetime Licence */}
          <div className="rounded-2xl border-2 border-emerald-500 bg-gradient-to-b from-emerald-50/90 via-white to-white p-5 flex flex-col justify-between gap-4 shadow-sm relative">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wider">
                  <Sparkles size={11} /> One-time purchase
                </span>
                {isLifetimeActive && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase">Active</span>
                )}
              </div>
              <h3 className="text-lg font-black text-slate-900">Lifetime Licence</h3>
              <div className="text-2xl font-black text-emerald-700">
                {lifetimeConfig.currency} {lifetimeConfig.price.toLocaleString()}
                <span className="text-xs font-bold text-emerald-800/80"> once-off</span>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-700 font-medium pt-1">
                <li className="flex items-start gap-2"><Check size={14} className="text-emerald-600 shrink-0 mt-0.5" /> One-time payment.</li>
                <li className="flex items-start gap-2"><Check size={14} className="text-emerald-600 shrink-0 mt-0.5" /> No monthly subscription.</li>
                <li className="flex items-start gap-2"><Check size={14} className="text-emerald-600 shrink-0 mt-0.5" /> No annual renewal.</li>
                <li className="flex items-start gap-2"><Check size={14} className="text-emerald-600 shrink-0 mt-0.5" /> Permanent access to the purchased hosted software licence.</li>
              </ul>
              <p className="text-[11px] text-slate-500 leading-snug pt-1">
                Covers hosted MsikaFlo SaaS access on Indelible Technologies infrastructure (separate from source code / private deployment).
              </p>
            </div>

            {isLifetimeActive ? (
              <div className="w-full py-2.5 px-3 rounded-xl bg-emerald-100 text-emerald-900 font-black text-xs text-center flex items-center justify-center gap-1.5">
                <ShieldCheck size={15} /> Lifetime Licence Active
              </div>
            ) : user?.role === 'ADMIN' ? (
              <button
                type="button"
                disabled={!lifetimeConfig.enabled || hasPendingLifetime}
                onClick={() => {
                  setLtSubmittedRef(null);
                  setLifetimeModalOpen(true);
                }}
                className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-600 text-white font-black text-xs tracking-wide uppercase shadow-sm transition cursor-pointer flex items-center justify-center gap-2"
              >
                <Award size={15} />
                <span>
                  {hasPendingLifetime
                    ? 'Verification Pending'
                    : !lifetimeConfig.enabled
                      ? 'Unavailable'
                      : 'Buy Lifetime Licence'}
                </span>
              </button>
            ) : (
              <div className="text-[11px] text-slate-500 text-center font-medium py-2">
                Only your Business Administrator can purchase a Lifetime Licence.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* External Payment Submission (Admin Only — Monthly / Annual Recurring Plans) */}
      {!isLifetimeActive && (user?.role === 'ADMIN' ? (
        <div className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 overflow-hidden shadow-xs">
          <div className="px-3 py-3.5 sm:p-5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-black text-slate-800 text-base">Subscribe, Upgrade or Renew (Monthly / Annual)</h2>
            <div className="inline-flex p-1 rounded-xl bg-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setSelectedCycle('monthly')}
                className={`px-3 py-1 rounded-lg cursor-pointer ${effectiveCycle === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setSelectedCycle('annual')}
                className={`px-3 py-1 rounded-lg cursor-pointer ${effectiveCycle === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Annual (Save 2 Months)
              </button>
            </div>
          </div>

          <div className="px-3 py-4 sm:p-5 space-y-4 sm:space-y-5">
            {/* Step 1: Package Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {packages.map((p) => {
                const pricing = getPackageEffectivePricing(p);
                const amt = effectiveCycle === 'annual' ? pricing.annualPriceMwk : pricing.monthlyPriceMwk;
                const regularAmt = effectiveCycle === 'annual' ? pricing.regularAnnual : pricing.regularMonthly;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPkg(p.id)}
                    className={`p-4 rounded-2xl border text-left transition cursor-pointer ${
                      selectedPkg === p.id
                        ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-slate-900">{p.name}</span>
                      {pricing.promoActive && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500 text-white">
                          {pricing.promoLabel}
                        </span>
                      )}
                    </div>
                    <div className="mt-1">
                      {pricing.promoActive && amt < regularAmt && (
                        <div className="text-[11px] font-semibold text-slate-400 line-through">
                          MK {regularAmt.toLocaleString()}
                        </div>
                      )}
                      <div className="text-lg font-black text-blue-700">
                        MK {amt.toLocaleString()}
                        <span className="text-xs font-medium text-slate-500">
                          /{effectiveCycle === 'annual' ? 'yr' : 'mo'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Step 2: Payment Channel Selector + Receiving Details */}
            <div className="space-y-3">
              <label className="block text-xs font-black uppercase tracking-wider text-slate-500">
                1. Send MK {payableAmount.toLocaleString()} Externally Via
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {accounts.map((acc) => {
                  const isMobile = acc.channel === 'AIRTEL_MONEY' || acc.channel === 'TNM_MPAMBA';
                  return (
                    <button
                      key={acc.channel}
                      type="button"
                      onClick={() => setSelectedChannel(acc.channel)}
                      className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
                        selectedChannel === acc.channel
                          ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isMobile ? <Smartphone size={15} /> : <Building size={15} />}
                      <span className="truncate">{acc.label}</span>
                    </button>
                  );
                })}
              </div>

              {activeAccount && (
                <div className="p-4 rounded-2xl bg-blue-50/80 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold uppercase text-blue-700">
                      {activeAccount.label} Receiving Details
                    </div>
                    <div className="text-base font-black text-slate-900 font-mono">
                      {activeAccount.accountNumber}
                    </div>
                    <div className="text-xs font-semibold text-slate-700">
                      Account Name: <strong>{activeAccount.accountName}</strong> &bull; Amount: <strong>MK {payableAmount.toLocaleString()}</strong>
                    </div>
                    <p className="text-[11px] text-slate-600">{activeAccount.instructions}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(activeAccount.accountNumber);
                      toast.success(`${activeAccount.label} account copied!`);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-blue-200 text-blue-800 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer self-start sm:self-center"
                  >
                    <Copy size={13} />
                    <span>Copy Number</span>
                  </button>
                </div>
              )}
            </div>

            {/* Step 3: Submit Proof */}
            <form
              id="payment-proof-section"
              ref={paymentProofSectionRef}
              onSubmit={handleSubmitProof}
              className={`-mx-3 px-3 py-4 sm:mx-0 sm:p-4 rounded-none sm:rounded-2xl bg-slate-50 border-y sm:border space-y-3 transition ${
                highlightProofUpload ? 'border-blue-600 ring-2 ring-blue-500/40' : 'border-slate-200'
              }`}
            >
              <div className="text-xs font-black uppercase tracking-wider text-slate-500">
                2. Submit Transaction Reference For Activation
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Transaction Reference / ID *</label>
                  <input
                    ref={referenceInputRef}
                    type="text"
                    required
                    value={referenceId}
                    onChange={(e) => setReferenceId(e.target.value)}
                    placeholder="e.g. MP261213.0912.A12345"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Sender Name</label>
                  <input
                    type="text"
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="Account / phone holder name"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Sender Phone (Optional)</label>
                  <input
                    type="tel"
                    value={senderPhone}
                    onChange={(e) => setSenderPhone(e.target.value)}
                    placeholder="e.g. 0999 000 000"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
                  />
                </div>
              </div>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional payment note (e.g. Paid via Airtel Money or Mo626 at 10:15)"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
              />
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border border-dashed border-slate-300 bg-white">
                <div className="flex items-center gap-3">
                  {proofImage ? (
                    <img
                      src={proofImage}
                      alt="Payment proof"
                      className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
                      <Upload size={18} />
                    </div>
                  )}
                  <div className="text-xs">
                    <div className="font-bold text-slate-800">Upload Payment Proof Screenshot (Optional)</div>
                    <div className="text-[11px] text-slate-500">Attach Airtel Money, Mpamba, NBS, or Mo626 receipt screenshot for faster approval.</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    ref={proofInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file || !file.type.startsWith('image/')) return;
                      const reader = new FileReader();
                      reader.onload = async () => {
                        const compressed = await compressDataUrl(String(reader.result || ''), 1000, 0.72);
                        setProofImage(compressed);
                      };
                      reader.readAsDataURL(file);
                      if (proofInputRef.current) proofInputRef.current.value = '';
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => proofInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload size={13} /> {proofImage ? 'Change Image' : 'Attach Proof'}
                  </button>
                  {proofImage && (
                    <button
                      type="button"
                      onClick={() => setProofImage('')}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Remove screenshot"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              </div>
              <LegalAcceptanceGate
                scope={effectiveCycle === 'annual' ? 'annual' : 'monthly'}
                title="Subscription &amp; Billing Legal Agreements"
                onChange={setRecurringLegalAcceptance}
              />

              <button
                type="submit"
                disabled={submitBusy || !recurringLegalAcceptance}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitBusy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>Submit Payment Reference for Verification</span>
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="px-3 py-4 sm:p-4 rounded-none sm:rounded-2xl bg-amber-50 border-y sm:border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle size={16} />
          <span>Only your business Administrator can submit subscription payment proofs.</span>
        </div>
      ))}

      {/* Payment Ledger */}
      <div className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-3 py-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 font-black text-sm text-slate-800 flex items-center justify-between">
          <span>My Payment History</span>
          {loadingHistory && <Loader2 size={15} className="animate-spin text-slate-400" />}
        </div>

        {/* Mobile Cards View */}
        <div className="md:hidden divide-y divide-slate-100">
          {payments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">No subscription or licence payments recorded yet.</div>
          ) : (
            payments.map((p) => (
              <div key={p.txRef} className="p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-black text-slate-900">{formatPurchaseTypeLabel(p)}</div>
                    <div className="font-mono text-[11px] text-slate-500">{p.txRef}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                    p.status === 'VERIFIED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : p.status === 'PENDING_MANUAL' || p.status === 'PENDING'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-rose-100 text-rose-800'
                  }`}>
                    {p.status}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                  <div>
                    <span className="text-slate-400 block">Amount</span>
                    <strong className="text-slate-900">{p.currency || 'MWK'} {Number(p.paidAmountMwk || p.expectedAmountMwk || 0).toLocaleString()}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Channel</span>
                    <span>{p.channel || p.provider}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">External Ref</span>
                    <span className="font-mono">{p.gatewayReference || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Date</span>
                    <span>{new Date(p.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>
                {p.proofImage && (
                  <button
                    type="button"
                    onClick={() => setPreviewProofUrl(p.proofImage || null)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline cursor-pointer mr-3"
                  >
                    <Eye size={12} /> View Screenshot
                  </button>
                )}
                {p.activationMessage && (
                  <button
                    type="button"
                    onClick={() => setSelectedActivationMsg(p.activationMessage || null)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    <Award size={12} /> Activation Confirmation
                  </button>
                )}
                {p.reviewNote && (
                  <div className="text-[11px] text-rose-600 bg-rose-50 px-2.5 py-1.5 rounded-lg">{p.reviewNote}</div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 text-slate-500 uppercase text-[10px]">
              <tr>
                <th className="p-3">Submission ID</th>
                <th className="p-3">Purchase Type</th>
                <th className="p-3">Amount</th>
                <th className="p-3">Channel</th>
                <th className="p-3">External Ref</th>
                <th className="p-3">Status</th>
                <th className="p-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-400">
                    No subscription or licence payments recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.txRef} className="hover:bg-slate-50">
                    <td className="p-3 font-mono font-semibold text-slate-800">{p.txRef}</td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        p.purchaseType === 'LIFETIME_LICENCE' || p.billingCycle === 'lifetime'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}>
                        {formatPurchaseTypeLabel(p)}
                      </span>
                      <div className="text-[10px] text-slate-500 capitalize mt-0.5">{p.packageId}</div>
                    </td>
                    <td className="p-3 font-bold">{p.currency || 'MWK'} {Number(p.paidAmountMwk || p.expectedAmountMwk || 0).toLocaleString()}</td>
                    <td className="p-3">{p.channel || p.provider}</td>
                    <td className="p-3 font-mono text-slate-700">
                      <div>{p.gatewayReference || '-'}</div>
                      {p.proofImage && (
                        <button
                          type="button"
                          onClick={() => setPreviewProofUrl(p.proofImage || null)}
                          className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                        >
                          <Eye size={11} /> View Screenshot
                        </button>
                      )}
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        p.status === 'VERIFIED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : p.status === 'PENDING_MANUAL' || p.status === 'PENDING'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                      }`}>
                        {p.status}
                      </span>
                      {p.reviewNote && (
                        <div className="text-[10px] text-rose-600 mt-0.5">{p.reviewNote}</div>
                      )}
                      {p.activationMessage && (
                        <button
                          type="button"
                          onClick={() => setSelectedActivationMsg(p.activationMessage || null)}
                          className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                        >
                          <Award size={11} /> View Confirmation
                        </button>
                      )}
                    </td>
                    <td className="p-3 text-slate-500">{new Date(p.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Indelible Support Request */}
      <div className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 px-3 py-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
            <HelpCircle size={17} className="text-blue-600" /> Ask for Help (Indelible Support)
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={SUPPORT_WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="WhatsApp Support"
              title="Chat on WhatsApp"
              className="w-8 h-8 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-white inline-flex items-center justify-center transition"
            >
              <WhatsAppIcon className="w-4 h-4" />
            </a>
            <a
              href={SUPPORT_PHONE_URI}
              aria-label="Call Support"
              title="Call Support"
              className="w-8 h-8 rounded-lg bg-slate-900 hover:bg-slate-800 text-white inline-flex items-center justify-center transition"
            >
              <Phone size={15} />
            </a>
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Mail size={13} className="text-blue-600 shrink-0" />
              <span>{SUPPORT_EMAIL}</span>
            </a>
          </div>
        </div>
        <form onSubmit={handleSupportSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder="Subject (e.g. Receipt printer setup or upgrade help)"
              className="sm:col-span-2 px-3.5 py-2 border border-slate-200 rounded-xl text-xs"
            />
            <select
              value={ticketPriority}
              onChange={(e) => setTicketPriority(e.target.value as 'LOW' | 'NORMAL' | 'HIGH')}
              className="px-3.5 py-2 border border-slate-200 rounded-xl text-xs bg-white"
            >
              <option value="LOW">Low Priority</option>
              <option value="NORMAL">Normal Priority</option>
              <option value="HIGH">Urgent / Blocking</option>
            </select>
          </div>
          <textarea
            rows={3}
            required
            value={ticketMessage}
            onChange={(e) => setTicketMessage(e.target.value)}
            placeholder="Describe what assistance you need..."
            className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-xs"
          />
          <button
            type="submit"
            disabled={ticketBusy}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {ticketBusy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            <span>Send Help Request</span>
          </button>
        </form>
      </div>
      {/* Billing & Legal Policy Links */}
      <div className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 px-3 py-3.5 sm:px-5 shadow-xs flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span className="font-bold text-slate-800">MsikaFlo Legal &amp; Billing Policies:</span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
          <Link to="/subscription-billing-policy" className="text-blue-600 hover:underline">Subscription &amp; Billing</Link>
          <span className="text-slate-300">&bull;</span>
          <Link to="/refund-cancellation-policy" className="text-blue-600 hover:underline">Refund &amp; Cancellation</Link>
          <span className="text-slate-300">&bull;</span>
          <Link to="/lifetime-licence" className="text-blue-600 hover:underline">Lifetime Licence Agreement</Link>
          <span className="text-slate-300">&bull;</span>
          <Link to="/terms" className="text-blue-600 hover:underline">Terms of Service</Link>
          <span className="text-slate-300">&bull;</span>
          <Link to="/privacy" className="text-blue-600 hover:underline">Privacy Policy</Link>
        </div>
      </div>
      </>
      )}

      {previewProofUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewProofUrl(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3.5 border-b flex items-center justify-between bg-slate-50">
              <span className="font-bold text-xs text-slate-800">Submitted Payment Proof</span>
              <button
                type="button"
                onClick={() => setPreviewProofUrl(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img src={previewProofUrl} alt="Payment proof" className="max-w-full max-h-[68vh] rounded-lg object-contain" />
            </div>
          </div>
        </div>
      )}

      {/* Lifetime Licence Purchase & Payment Verification Modal */}
      {lifetimeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => {
            if (!ltSubmitBusy) setLifetimeModalOpen(false);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden my-auto max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-slate-200 bg-gradient-to-r from-emerald-950 to-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <Award size={20} className="text-emerald-300 shrink-0" />
                <div>
                  <h3 className="font-black text-sm sm:text-base">Buy MsikaFlo Lifetime Licence</h3>
                  <p className="text-[11px] text-emerald-200/90">
                    One-time payment &bull; Permanent hosted SaaS access
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={ltSubmitBusy}
                onClick={() => setLifetimeModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs">
              {ltSubmittedRef || hasPendingLifetime ? (
                <div className="p-5 rounded-2xl bg-amber-50 border border-amber-200 space-y-3 text-center">
                  <Loader2 size={28} className="mx-auto text-amber-600 animate-spin" />
                  <h4 className="text-base font-black text-amber-950">Pending Verification</h4>
                  <p className="text-xs text-amber-900 max-w-md mx-auto leading-relaxed">
                    Your Lifetime Licence purchase submission{ltSubmittedRef ? ` (${ltSubmittedRef})` : ''} has been recorded and is awaiting verification by Indelible Technologies.
                    Lifetime privileges activate automatically only after payment verification is completed.
                  </p>
                  <button
                    type="button"
                    onClick={() => setLifetimeModalOpen(false)}
                    className="px-5 py-2 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
                  >
                    Close Window
                  </button>
                </div>
              ) : (
                <form onSubmit={handleLifetimeSubmit} className="space-y-4">
                  {/* Exact Amount Payable + Instructions */}
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-emerald-800">
                        Exact One-Time Amount Payable
                      </span>
                      <span className="text-xl font-black text-emerald-900">
                        {lifetimeConfig.currency} {lifetimeConfig.price.toLocaleString()}
                      </span>
                    </div>
                    {lifetimeConfig.paymentInstructions && (
                      <p className="text-xs text-emerald-900/90 leading-relaxed">{lifetimeConfig.paymentInstructions}</p>
                    )}
                  </div>

                  {/* Payment Channels */}
                  <div className="space-y-2">
                    <label className="block font-black uppercase tracking-wider text-[11px] text-slate-600">
                      1. Choose Payment Channel
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {accounts.map((acc) => {
                        const isMobile = acc.channel === 'AIRTEL_MONEY' || acc.channel === 'TNM_MPAMBA';
                        return (
                          <button
                            key={acc.channel}
                            type="button"
                            onClick={() => setLtChannel(acc.channel)}
                            className={`p-2.5 rounded-xl border font-bold text-xs flex items-center gap-1.5 transition cursor-pointer ${
                              ltChannel === acc.channel
                                ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {isMobile ? <Smartphone size={14} className="shrink-0" /> : <Building size={14} className="shrink-0" />}
                            <span className="truncate">{acc.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {ltActiveAccount && (
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="text-[10px] font-black uppercase text-slate-500">{ltActiveAccount.label} Account</div>
                          <div className="font-mono font-black text-sm text-slate-900">{ltActiveAccount.accountNumber}</div>
                          <div className="text-[11px] text-slate-700">
                            Account Name: <strong>{ltActiveAccount.accountName}</strong> &bull; Pay <strong>{lifetimeConfig.currency} {lifetimeConfig.price.toLocaleString()}</strong>
                          </div>
                          <div className="text-[11px] text-slate-500">{ltActiveAccount.instructions}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(ltActiveAccount.accountNumber);
                            toast.success(`${ltActiveAccount.label} number copied!`);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold text-xs inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center cursor-pointer"
                        >
                          <Copy size={12} /> Copy
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Transaction Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Transaction Reference / ID *</label>
                      <input
                        type="text"
                        required
                        value={ltReference}
                        onChange={(e) => setLtReference(e.target.value)}
                        placeholder="e.g. MP261228.1400.B912"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Sender Name</label>
                      <input
                        type="text"
                        value={ltSenderName}
                        onChange={(e) => setLtSenderName(e.target.value)}
                        placeholder="Sender / business name"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Sender Phone</label>
                      <input
                        type="tel"
                        value={ltSenderPhone}
                        onChange={(e) => setLtSenderPhone(e.target.value)}
                        placeholder="e.g. 0999 000 000"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                      />
                    </div>
                  </div>

                  <input
                    type="text"
                    value={ltNotes}
                    onChange={(e) => setLtNotes(e.target.value)}
                    placeholder="Optional payment note (branch deposit time, narration, etc.)"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                  />

                  {/* Required Evidence Upload */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/40">
                    <div className="flex items-center gap-3">
                      {ltProofImage ? (
                        <img
                          src={ltProofImage}
                          alt="Lifetime proof preview"
                          className="w-12 h-12 rounded-lg object-cover border border-emerald-300 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                          <Upload size={18} />
                        </div>
                      )}
                      <div>
                        <div className="font-bold text-slate-900">Upload Payment Evidence (Required) *</div>
                        <div className="text-[11px] text-slate-600">
                          Attach a clear screenshot or receipt image from Airtel Money, TNM Mpamba, NBS, or Mo626.
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        ref={ltProofInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file || !file.type.startsWith('image/')) return;
                          const reader = new FileReader();
                          reader.onload = async () => {
                            const compressed = await compressDataUrl(String(reader.result || ''), 1000, 0.72);
                            setLtProofImage(compressed);
                          };
                          reader.readAsDataURL(file);
                          if (ltProofInputRef.current) ltProofInputRef.current.value = '';
                        }}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => ltProofInputRef.current?.click()}
                        className="px-3.5 py-2 rounded-xl bg-white border border-emerald-500 text-emerald-800 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload size={13} /> {ltProofImage ? 'Change Evidence' : 'Upload Evidence'}
                      </button>
                      {ltProofImage && (
                        <button
                          type="button"
                          onClick={() => setLtProofImage('')}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <X size={15} />
                        </button>
                      )}
                    </div>
                  </div>

                  <LegalAcceptanceGate
                    scope="lifetime"
                    title="Lifetime Licence, Billing &amp; Refund Agreements"
                    onChange={setLtLegalAcceptance}
                  />

                  {/* Mandatory Confirmation Checkbox */}
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ltConfirmed}
                      onChange={(e) => setLtConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="text-[11px] text-slate-700 leading-relaxed">
                      I confirm that I have sent <strong>{lifetimeConfig.currency} {lifetimeConfig.price.toLocaleString()}</strong> using the transaction reference above, and I understand permanent Lifetime Licence activation happens only after Indelible Technologies verifies the payment.
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      disabled={ltSubmitBusy}
                      onClick={() => setLifetimeModalOpen(false)}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={ltSubmitBusy || !ltLegalAcceptance || !ltConfirmed || !ltProofImage}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black text-xs inline-flex items-center gap-2 cursor-pointer"
                    >
                      {ltSubmitBusy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                      <span>Submit Lifetime Purchase Request</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Immediate Pending Verification Confirmation Message Modal */}
      {pendingConfirmationNotif && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPendingConfirmationNotif(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-amber-200 bg-amber-50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-950">
                <CheckCircle2 size={18} className="text-amber-700" />
                <h3 className="font-black text-sm">{pendingConfirmationNotif.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirmationNotif(null)}
                className="p-1 rounded-lg hover:bg-amber-100 text-amber-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 whitespace-pre-wrap text-slate-800 leading-relaxed">
                {pendingConfirmationNotif.message}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setPendingConfirmationNotif(null)}
                  className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Historical Activation / Congratulatory Message Modal */}
      {selectedActivationMsg && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedActivationMsg(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-emerald-200 max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-emerald-200 bg-emerald-50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-950">
                <Award size={18} className="text-emerald-700" />
                <h3 className="font-black text-sm">Official Licence Confirmation</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedActivationMsg(null)}
                className="p-1 rounded-lg hover:bg-emerald-100 text-emerald-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 whitespace-pre-wrap text-slate-800 leading-relaxed">
                {selectedActivationMsg}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedActivationMsg(null)}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
