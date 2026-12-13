import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  DollarSign,
  LifeBuoy,
  Package,
  RefreshCw,
  Shield,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { auth } from '../../lib/firebase';
import { SAAS_API_URL, type PackageId, type SubscriptionStatus } from '../../lib/tenantContext';

interface OverviewResponse {
  kpis: {
    totalTenants: number;
    trial: number;
    active: number;
    grace: number;
    suspended: number;
    mrrMwk: number;
    arrMwk: number;
    verifiedRevenueMwk: number;
    pendingManualPayments: number;
    failedProvisions: number;
    openSupportTickets: number;
  };
  tenants: Array<{
    id: string;
    businessName: string;
    slug: string;
    city: string;
    phone: string;
    ownerEmail: string;
    packageId: PackageId;
    billingCycle: 'monthly' | 'annual';
    subscriptionStatus: SubscriptionStatus;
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
    expectedAmountMwk: number;
    paidAmountMwk?: number;
    provider: string;
    channel?: string;
    gatewayReference?: string;
    senderName?: string;
    senderPhone?: string;
    status: string;
    createdAt: number;
  }>;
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
  packages: Array<{
    id: PackageId;
    name: string;
    tagline: string;
    monthlyPriceMwk: number;
    annualPriceMwk: number;
    trialDays: number;
    isActive: boolean;
    entitlements: Record<string, any>;
  }>;
}

type AdminTab = 'tenants' | 'payments' | 'packages' | 'accounts' | 'support' | 'logs';

export default function SuperAdminDashboard() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('tenants');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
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

  const fetchOverview = useCallback(async () => {
    if (!SAAS_API_URL || !auth.currentUser) return;
    setLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Indelible Admin Console.');
      setData(json);
      if (json.billingAccountsConfig) {
        setAccountsForm((prev) => ({ ...prev, ...json.billingAccountsConfig }));
      }
    } catch (err: any) {
      toast.error(err?.message || 'Admin overview unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const mutateTenant = async (
    tenantId: string,
    payload: { subscriptionStatus?: SubscriptionStatus; packageId?: PackageId; extendDays?: number },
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

  const reviewPayment = async (txRef: string, approve: boolean) => {
    if (!auth.currentUser) return;
    setBusyKey(txRef);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/admin/payments/${encodeURIComponent(txRef)}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ approve, reason: approve ? undefined : 'Reference could not be matched.' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Payment review failed.');
      toast.success(approve ? 'Manual payment approved and subscription activated.' : 'Payment rejected.');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Action failed.');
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
      if (!res.ok) throw new Error('Failed to close ticket.');
      toast.success('Support ticket marked resolved.');
      await fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Failed.');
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

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-6 pb-24">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Shield className="text-emerald-600" /> Indelible Technologies Super Admin
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Platform tenant management, billing oversight, MRR analytics, and support queue.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchOverview}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-2 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span>Refresh Console</span>
        </button>
      </div>

      {data && (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate-500 font-bold uppercase">
                <span>Monthly Recurring Revenue</span>
                <DollarSign size={16} className="text-emerald-600" />
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">
                MK {data.kpis.mrrMwk.toLocaleString()}
              </p>
              <span className="text-[11px] text-slate-500">ARR: MK {data.kpis.arrMwk.toLocaleString()}</span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate-500 font-bold uppercase">
                <span>Subscribed Businesses</span>
                <Building2 size={16} className="text-blue-600" />
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">{data.kpis.totalTenants}</p>
              <span className="text-[11px] text-slate-500">
                {data.kpis.active} Active &bull; {data.kpis.trial} Trial &bull; {data.kpis.suspended} Suspended
              </span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate-500 font-bold uppercase">
                <span>Verified Collections</span>
                <CreditCard size={16} className="text-indigo-600" />
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">
                MK {data.kpis.verifiedRevenueMwk.toLocaleString()}
              </p>
              <span className="text-[11px] text-amber-700 font-bold">
                {data.kpis.pendingManualPayments} manual proof(s) awaiting review
              </span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate-500 font-bold uppercase">
                <span>Platform Health</span>
                <Activity size={16} className="text-rose-600" />
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">
                {data.kpis.openSupportTickets} Open Tickets
              </p>
              <span className="text-[11px] text-slate-500">
                {data.kpis.failedProvisions} failed provision log(s)
              </span>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex flex-wrap gap-2">
            {([
              { id: 'tenants', label: `Businesses (${data.tenants.length})`, icon: Building2 },
              { id: 'payments', label: `Payments (${data.payments.length})`, icon: CreditCard },
              { id: 'accounts', label: 'Receiving Accounts', icon: DollarSign },
              { id: 'packages', label: `Packages (${data.packages.length})`, icon: Package },
              { id: 'support', label: `Support (${data.kpis.openSupportTickets})`, icon: LifeBuoy },
              { id: 'logs', label: `Provisioning (${data.provisioningLogs.length})`, icon: AlertTriangle },
            ] as const).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition ${
                    activeTab === t.id
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Icon size={14} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Tenants Tab */}
          {activeTab === 'tenants' && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="font-black text-sm text-slate-800">Registered Customer Businesses</span>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by business name, slug, city, or email..."
                  className="px-3 py-1.5 border border-slate-200 rounded-xl text-xs w-full sm:w-72"
                />
              </div>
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
                    {filteredTenants.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="p-3">
                          <div className="font-bold text-slate-900">{t.businessName}</div>
                          <div className="text-[11px] font-mono text-slate-400">/s/{t.slug}</div>
                        </td>
                        <td className="p-3">
                          <div className="text-slate-800">{t.ownerEmail}</div>
                          <div className="text-[11px] text-slate-500">{t.city} &bull; {t.phone}</div>
                        </td>
                        <td className="p-3 capitalize font-semibold">
                          {t.packageId} ({t.billingCycle})
                        </td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                            t.subscriptionStatus === 'active'
                              ? 'bg-emerald-100 text-emerald-800'
                              : t.subscriptionStatus === 'trial'
                                ? 'bg-blue-100 text-blue-800'
                                : t.subscriptionStatus === 'grace'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                          }`}>
                            {t.subscriptionStatus}
                          </span>
                        </td>
                        <td className="p-3 text-slate-600">
                          {new Date(t.currentPeriodEnd).toLocaleDateString()}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              disabled={busyKey === t.id}
                              onClick={() => mutateTenant(t.id, { subscriptionStatus: 'active', extendDays: 30 })}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold cursor-pointer"
                            >
                              +30d Active
                            </button>
                            {t.subscriptionStatus !== 'suspended' ? (
                              <button
                                type="button"
                                disabled={busyKey === t.id}
                                onClick={() => mutateTenant(t.id, { subscriptionStatus: 'suspended' })}
                                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer"
                              >
                                Suspend
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyKey === t.id}
                                onClick={() => mutateTenant(t.id, { subscriptionStatus: 'active' })}
                                className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold cursor-pointer"
                              >
                                Reactivate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Payments Tab */}
          {activeTab === 'payments' && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="p-3">Ref</th>
                      <th className="p-3">Business</th>
                      <th className="p-3">Plan</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Channel / Proof</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.payments.map((p) => (
                      <tr key={p.txRef} className="hover:bg-slate-50">
                        <td className="p-3 font-mono font-bold">{p.txRef}</td>
                        <td className="p-3">{p.businessName}</td>
                        <td className="p-3 capitalize">{p.packageId} ({p.billingCycle})</td>
                        <td className="p-3 font-bold">MK {Number(p.paidAmountMwk || p.expectedAmountMwk || 0).toLocaleString()}</td>
                        <td className="p-3">
                          <div>{p.channel || p.provider}</div>
                          {p.gatewayReference && <div className="text-[11px] font-mono text-slate-600">{p.gatewayReference}</div>}
                          {(p.senderName || p.senderPhone) && (
                            <div className="text-[10px] text-slate-400">
                              {[p.senderName, p.senderPhone].filter(Boolean).join(' • ')}
                            </div>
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
                        </td>
                        <td className="p-3">
                          {p.status === 'PENDING_MANUAL' && (
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                disabled={busyKey === p.txRef}
                                onClick={() => reviewPayment(p.txRef, true)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle2 size={12} /> Approve
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === p.txRef}
                                onClick={() => reviewPayment(p.txRef, false)}
                                className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <XCircle size={12} /> Reject
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Receiving Accounts Tab */}
          {activeTab === 'accounts' && (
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
          )}

          {/* Packages Tab */}
          {activeTab === 'packages' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {data.packages.map((pkg) => (
                <div key={pkg.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2 shadow-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-slate-900">{pkg.name}</h3>
                    <span className="text-xs font-mono text-slate-400">{pkg.id}</span>
                  </div>
                  <p className="text-xs text-slate-500">{pkg.tagline}</p>
                  <div className="pt-2 text-sm font-black text-blue-700">
                    MK {pkg.monthlyPriceMwk.toLocaleString()}/mo &bull; MK {pkg.annualPriceMwk.toLocaleString()}/yr
                  </div>
                  <div className="text-xs text-slate-600 pt-2 border-t border-slate-100 space-y-1">
                    <div>Branches: {pkg.entitlements.maxBranches} &bull; Users: {pkg.entitlements.maxUsers}</div>
                    <div>Products: {pkg.entitlements.maxProducts} &bull; Employees: {pkg.entitlements.maxEmployees}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Support Tab */}
          {activeTab === 'support' && (
            <div className="space-y-3">
              {data.supportTickets.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">
                  No support tickets submitted yet.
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

          {/* Provisioning Logs Tab */}
          {activeTab === 'logs' && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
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
                      <tr key={l.id}>
                        <td className="p-3 text-slate-500">{new Date(l.createdAt).toLocaleString()}</td>
                        <td className="p-3 font-bold">{l.businessName}</td>
                        <td className="p-3 font-mono">{l.tenantId}</td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            l.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            {l.status}
                          </span>
                        </td>
                        <td className="p-3 text-rose-700">{l.error || 'Provisioned cleanly'}</td>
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
    </div>
  );
}
