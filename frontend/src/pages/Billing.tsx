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
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { compressDataUrl } from '../services/mediaService';
import { toast } from 'sonner';
import { auth } from '../lib/firebase';
import {
  SAAS_API_URL,
  getTenantContext,
  type BillingCycle,
  type PackageId,
} from '../lib/tenantContext';
import { getSubscriptionBannerState } from '../lib/entitlements';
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

const PLAN_OPTIONS: Array<{ id: PackageId; name: string; monthly: number; annual: number }> = [
  { id: 'basic', name: 'Basic', monthly: 10000, annual: 100000 },
  { id: 'professional', name: 'Professional', monthly: 20000, annual: 200000 },
  { id: 'enterprise', name: 'Enterprise', monthly: 40000, annual: 400000 },
];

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

export default function Billing() {
  const { refreshTenantSession, user, logout } = useAuthStore();
  const { pendingCount, isSyncing, syncAll } = useSyncEngine();

  const ctx = getTenantContext();
  const banner = getSubscriptionBannerState();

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
      const [histRes, accRes] = await Promise.all([
        fetch(`${SAAS_API_URL}/v1/billing/history`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`${SAAS_API_URL}/v1/billing/accounts`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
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
    } catch {
      // ignore offline
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchBillingData();
  }, [fetchBillingData]);

  const activePlan = PLAN_OPTIONS.find((p) => p.id === selectedPkg) || PLAN_OPTIONS[1];
  const payableAmount = selectedCycle === 'annual' ? activePlan.annual : activePlan.monthly;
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
      if (!res.ok) throw new Error(data.error || 'Failed to submit support ticket.');
      setTicketSubject('');
      setTicketMessage('');
      toast.success('Support ticket sent to Indelible Technologies.', {
        description: `Ticket ID: ${data.ticketId}`,
      });
    } catch (err: any) {
      toast.error(err?.message || 'Could not send support ticket.');
    } finally {
      setTicketBusy(false);
    }
  };

  return (
    <div className="p-3 sm:p-6 max-w-5xl mx-auto space-y-6 pb-24">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <CreditCard className="text-blue-600" /> Plan &amp; Subscription Billing
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Pay externally via Airtel Money, TNM Mpamba, NBS Bank, or National Bank (Mo626), then submit your reference below.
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
              toast.success('Subscription lease synchronized.');
            } finally {
              setRefreshingLicense(false);
            }
          }}
          className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-2 shadow-2xs cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw size={14} className={refreshingLicense ? 'animate-spin' : ''} />
          <span>Sync License Status</span>
        </button>
      </div>

      {/* Suspended / Clock Lock Notice with Offline Queue Rescue */}
      {banner.isBlocked && (
        <div className="p-5 sm:p-6 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-950 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-100 border border-rose-200 flex items-center justify-center shrink-0">
              <ShieldAlert className="text-rose-600" size={24} />
            </div>
            <div className="flex-1 space-y-1.5">
              <h2 className="font-black text-base sm:text-lg text-rose-900">
                {ctx?.subscriptionStatus === 'suspended'
                  ? `Account Suspended — ${ctx.businessName}`
                  : 'Workspace Access Restricted'}
              </h2>
              <p className="text-xs sm:text-sm text-rose-800 leading-relaxed">
                {ctx?.subscriptionStatus === 'suspended'
                  ? `Your business subscription is currently suspended. POS checkout, Inventory, Sales, Reports, and Storefront cannot be used until your subscription is renewed and activated by Indelible Technologies.`
                  : banner.reason}
              </p>
              <p className="text-xs text-rose-700 font-semibold">
                {user?.role === 'ADMIN'
                  ? 'Pay for your plan below and submit your payment proof to restore full access, or click Sync License Status if you have already been reactivated.'
                  : 'Please ask your Business Administrator to renew the subscription, or sign out below.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => logout()}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-rose-100 border border-rose-200 text-rose-800 text-xs font-bold shrink-0 self-start cursor-pointer"
            >
              Sign Out
            </button>
          </div>
          {pendingCount > 0 && (
            <div className="p-3 rounded-xl bg-white border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                <strong>{pendingCount} offline record(s)</strong> are waiting safely on this device. Sync them to cloud before renewing or signing out.
              </div>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => syncAll(true)}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <CloudUpload size={14} className={isSyncing ? 'animate-spin' : ''} />
                <span>{isSyncing ? 'Syncing...' : 'Sync Offline Records Now'}</span>
              </button>
            </div>
          )}
        </div>
      )}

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
                  : ctx.subscriptionStatus === 'grace'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-rose-100 text-rose-800'
            }`}>
              {ctx.subscriptionStatus}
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
              {PLAN_OPTIONS.map((p) => {
                const amt = selectedCycle === 'annual' ? p.annual : p.monthly;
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
                    <div className="font-black text-slate-900">{p.name}</div>
                    <div className="text-lg font-black text-blue-700 mt-1">
                      MK {amt.toLocaleString()}
                      <span className="text-xs font-medium text-slate-500">
                        /{selectedCycle === 'annual' ? 'yr' : 'mo'}
                      </span>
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
            <form onSubmit={handleSubmitProof} className="space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="text-xs font-black uppercase tracking-wider text-slate-500">
                2. Submit Transaction Reference For Activation
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Transaction Reference / ID *</label>
                  <input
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
        <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
          <HelpCircle size={17} className="text-blue-600" /> Contact Indelible Technologies Support
        </h3>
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
            <span>Send Support Ticket</span>
          </button>
        </form>
      </div>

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
