import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building,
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
  Smartphone,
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
  type PackageId,
} from '../lib/tenantContext';
import { getSubscriptionBannerState } from '../lib/entitlements';
import {
  DEFAULT_PUBLIC_PACKAGES,
  getPackageEffectivePricing,
  type SubscriptionPackageItem,
} from '../lib/packagePricing';
import { useAuthStore } from '../store/authStore';
import { useSyncEngine } from '../hooks/useSyncEngine';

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
  expectedAmountMwk: number;
  paidAmountMwk?: number;
  provider: string;
  channel?: string;
  gatewayReference?: string;
  proofImage?: string;
  reviewNote?: string;
  status: string;
  createdAt: number;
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
  const [selectedPkg, setSelectedPkg] = useState<PackageId>(ctx?.packageId || 'professional');
  const [selectedCycle, setSelectedCycle] = useState<BillingCycle>(ctx?.billingCycle || 'monthly');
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

  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [refreshingLicense, setRefreshingLicense] = useState(false);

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
      }
      if (pkgRes && pkgRes.ok) {
        const data = await pkgRes.json();
        if (Array.isArray(data.packages) && data.packages.length > 0) {
          setPackages(data.packages);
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

  const activePlan = packages.find((p) => p.id === selectedPkg) || packages[1] || DEFAULT_PUBLIC_PACKAGES[1];
  const activePricing = getPackageEffectivePricing(activePlan);
  const payableAmount = selectedCycle === 'annual' ? activePricing.annualPriceMwk : activePricing.monthlyPriceMwk;
  const activeAccount = accounts.find((a) => a.channel === selectedChannel) || accounts[0];

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!SAAS_API_URL) {
      toast.error('SaaS API URL is not configured.');
      return;
    }
    if (referenceId.trim().length < 4) {
      toast.error('Please enter a valid mobile money or bank transaction reference.');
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
          billingCycle: selectedCycle,
          channel: selectedChannel,
          reference: referenceId.trim(),
          senderName: senderName.trim(),
          senderPhone: senderPhone.trim(),
          notes: notes.trim(),
          ...(proofImage ? { proofImage } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to submit payment proof.');
      setReferenceId('');
      setNotes('');
      setProofImage('');
      toast.success('Payment reference submitted for verification!', {
        description: `Ref ${data.txRef} queued. Your plan activates once Indelible Technologies confirms receipt.`,
      });
      await fetchBillingData();
    } catch (err: any) {
      toast.error(err?.message || 'Submission failed.');
    } finally {
      setSubmitBusy(false);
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
    <div className="p-3 sm:p-6 max-w-5xl mx-auto space-y-6 pb-24">
      {(!banner.isBlocked || showPaymentSection) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
        <div className="p-5 sm:p-7 rounded-2xl bg-white border border-slate-200 text-slate-900 space-y-5 shadow-sm max-w-2xl mx-auto">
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
      {/* Current Subscription Summary */}
      {ctx && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <span className="text-[11px] font-bold uppercase text-slate-400">Business</span>
            <p className="font-black text-slate-900 truncate">{ctx.businessName}</p>
            <span className="text-xs text-slate-500 font-mono">/s/{ctx.slug}</span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-slate-400">Current Plan</span>
            <p className="font-black text-blue-700 capitalize">{ctx.packageId} ({ctx.billingCycle})</p>
            <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
              ctx.subscriptionStatus === 'active'
                ? 'bg-emerald-100 text-emerald-800'
                : ctx.subscriptionStatus === 'trial'
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-amber-100 text-amber-800'
            }`}>
              {ctx.subscriptionStatus === 'suspended' ? 'locked' : ctx.subscriptionStatus}
            </span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-slate-400">Period Ends</span>
            <p className="font-bold text-slate-800 text-sm">
              {new Date(ctx.currentPeriodEnd || ctx.trialEndsAt).toLocaleDateString()}
            </p>
            <span className="text-xs text-slate-500">
              {banner.daysRemaining > 0 ? `${banner.daysRemaining} day(s) left` : 'Expired'}
            </span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-slate-400">Workspace Quotas</span>
            <p className="text-xs font-semibold text-slate-700 mt-1">
              {ctx.entitlements.maxBranches} Branches &bull; {ctx.entitlements.maxUsers} Staff
            </p>
            <p className="text-xs font-semibold text-slate-700">
              {ctx.entitlements.maxProducts.toLocaleString()} Products &bull; {ctx.entitlements.maxEmployees} HR
            </p>
          </div>
        </div>
      )}

      {/* External Payment Submission (Admin Only) */}
      {user?.role === 'ADMIN' ? (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-black text-slate-800 text-base">Subscribe, Upgrade or Renew (External Payment)</h2>
            <div className="inline-flex p-1 rounded-xl bg-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setSelectedCycle('monthly')}
                className={`px-3 py-1 rounded-lg cursor-pointer ${selectedCycle === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setSelectedCycle('annual')}
                className={`px-3 py-1 rounded-lg cursor-pointer ${selectedCycle === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Annual (Save 2 Months)
              </button>
            </div>
          </div>

          <div className="p-5 space-y-5">
            {/* Step 1: Package Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {packages.map((p) => {
                const pricing = getPackageEffectivePricing(p);
                const amt = selectedCycle === 'annual' ? pricing.annualPriceMwk : pricing.monthlyPriceMwk;
                const regularAmt = selectedCycle === 'annual' ? pricing.regularAnnual : pricing.regularMonthly;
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
                          /{selectedCycle === 'annual' ? 'yr' : 'mo'}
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
              className={`space-y-3 p-4 rounded-2xl bg-slate-50 border transition ${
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
              <button
                type="submit"
                disabled={submitBusy}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {submitBusy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>Submit Payment Reference for Verification</span>
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle size={16} />
          <span>Only your business Administrator can submit subscription payment proofs.</span>
        </div>
      )}

      {/* Payment Ledger */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="p-4 bg-slate-50 border-b border-slate-200 font-black text-sm text-slate-800 flex items-center justify-between">
          <span>Payment History</span>
          {loadingHistory && <Loader2 size={15} className="animate-spin text-slate-400" />}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 text-slate-500 uppercase text-[10px]">
              <tr>
                <th className="p-3">Submission ID</th>
                <th className="p-3">Plan</th>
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
                    No subscription payments recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.txRef} className="hover:bg-slate-50">
                    <td className="p-3 font-mono font-semibold text-slate-800">{p.txRef}</td>
                    <td className="p-3 capitalize">{p.packageId} ({p.billingCycle})</td>
                    <td className="p-3 font-bold">MK {Number(p.paidAmountMwk || p.expectedAmountMwk || 0).toLocaleString()}</td>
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
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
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
    </div>
  );
}
