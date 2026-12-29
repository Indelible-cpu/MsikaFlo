import { ShoppingCart, TrendingUp, Package, CreditCard, AlertTriangle, Printer, Wrench, Search, Download, Grip, Users, Gem, Store, PiggyBank, Share2, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { safeOnSnapshot, tenantDoc } from '../lib/firebase';
import { IS_SAAS_ENABLED, getActiveTenantId, useTenantContext } from '../lib/tenantContext';
import { getSubscriptionBannerState } from '../lib/entitlements';
import { useSaleStore, useCreditStore, useEmployeeStore, useExpenseStore, getLocalDateString } from '../store/dataStore';
import { useProductStore } from '../store/cartStore';
import { useSettingsStore } from '../store/settingsStore';
import { useAuthStore } from '../store/authStore';
import { useCustomerNotificationStore } from '../store/notificationStore';
import { useState, useEffect, useMemo } from 'react';
import { calcDailyRealizedProfit, getRemittanceAppreciation } from '../utils/profitUtils';

const ALL_ACTIONS = [
  { id: 'new-sale', label: 'New Sale (POS)', icon: ShoppingCart, link: '/pos', color: 'text-blue-500' },
  { id: 'add-item', label: 'Add Item (Stock)', icon: Package, link: '/inventory', color: 'text-green-500' },
  { id: 'new-expense', label: 'New Expense', icon: CreditCard, link: '/expenses', color: 'text-orange-500' },
  { id: 'print-service', label: 'Print Service', icon: Printer, link: '/pos?category=Services&search=Photocopy', color: 'text-purple-500' },
  { id: 'tech-service', label: 'Tech Service', icon: Wrench, link: '/pos?category=Services&search=Software', color: 'text-teal-500' },
  { id: 'find-receipt', label: 'Find Receipt', icon: Search, link: '/sales', color: 'text-red-500' },
  { id: 'stock-in', label: 'Stock In', icon: Download, link: '/inventory', color: 'text-blue-600' },
];

function LiveClockBadge() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const intervalId = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(intervalId);
  }, []);

  const dateStr = now.toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  
  const h = now.getHours().toString().padStart(2, '0');
  const m = now.getMinutes().toString().padStart(2, '0');
  const s = now.getSeconds().toString().padStart(2, '0');

  return (
    <div className="absolute -top-4 right-0 bg-indigo-50 border border-indigo-100 shadow-sm rounded-xl px-4 py-2 flex flex-col items-end transition-all">
      <div className="text-sm font-bold text-indigo-900">{dateStr}</div>
      <div className="text-xs font-mono font-bold text-indigo-700 mt-0.5 flex items-baseline">
        <span className="w-5 text-right">{h}</span>
        <span className="opacity-60 mx-0.5">:</span>
        <span className="w-5 text-center">{m}</span>
        <span className="opacity-60 mx-0.5">:</span>
        <span className="w-5 text-left">{s}</span>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const now = new Date();
  const greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening';

  const { getTodayTotal, sales } = useSaleStore();
  
  // By accessing the raw arrays, we force the Dashboard to re-render when they update
  const outstandingCredit = useCreditStore(s => {
    // depend on credits array to trigger re-renders
    if (s.credits) { /* explicit dependency */ }
    return s.getTotalOutstanding();
  });
  
  const activeStaff = useEmployeeStore(s => {
    // depend on employees array to trigger re-renders
    if (s.employees) { /* explicit dependency */ }
    return s.getActiveCount();
  });
  
  const { products } = useProductStore();
  const settings = useSettingsStore();
  const { user } = useAuthStore();
  const tenantCtx = useTenantContext();
  const subBanner = getSubscriptionBannerState(tenantCtx);
  const customerNotifs = useCustomerNotificationStore((s) => s.notifications);
  const recentActivationNotif = useMemo(
    () =>
      customerNotifs.find(
        (n) =>
          (n.type === 'LIFETIME_LICENCE_ACTIVATED' || n.type === 'SUBSCRIPTION_ACTIVATED') &&
          !n.read,
      ) || null,
    [customerNotifs],
  );
  const systemUserCount = useAuthStore(s => Math.max(1, (s.users || []).length));
  const [showCustomize, setShowCustomize] = useState(false);
  const [tempActions, setTempActions] = useState<string[]>(settings.quickActions);
  const [storefrontTodayVisitors, setStorefrontTodayVisitors] = useState<number | null>(null);

  const firstName = user?.name?.split(' ').at(-1) || 'there';

  // Live storefront visitor count for today
  useEffect(() => {
    if (IS_SAAS_ENABLED && !getActiveTenantId()) return;
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const todayKey = `${y}-${m}-${d}`;

    try {
      const unsub = safeOnSnapshot(
        tenantDoc('storefrontAnalytics', todayKey),
        (snap) => {
          if (snap.exists()) {
            setStorefrontTodayVisitors(snap.data()?.uniqueVisitors || 0);
          } else {
            setStorefrontTodayVisitors(0);
          }
        },
        () => setStorefrontTodayVisitors(0)
      );

      return () => unsub();
    } catch {
      setStorefrontTodayVisitors(0);
    }
  }, []);

  const todayTotal = getTodayTotal();
  const lowStockCount = products.filter(p => !p.isService && !p.isEquipment && p.stock <= p.reorderLevel).length;

  const today = getLocalDateString();
  const todaysSales = sales.filter(s => (s.date === today || (typeof s.date === 'string' && s.date.startsWith(today))) && (s.status || 'completed').toLowerCase() === 'completed');
  
  let serviceIncome = 0;
  let productsIncome = 0;
  
  // 1. Direct cash/transfer sales and initial credit deposits received today
  todaysSales.forEach(sale => {
    const isCredit = sale.paymentMethod === 'CREDIT' || !!sale.isCredit;
    const collectedRatio = isCredit 
      ? (sale.total > 0 ? Math.min(1, (sale.amountPaid || 0) / sale.total) : 0)
      : 1;

    sale.items?.forEach((item: any) => {
      const itemTotal = (item.quantity * item.unitPrice) * collectedRatio;
      const product = products.find(p => p.name === item.name || p.id === item.productId);
      if (item.isService || product?.isService) {
        serviceIncome += itemTotal;
      } else {
        productsIncome += itemTotal;
      }
    });
  });

  // 2. Credit repayments collected today (recovering product and service revenue from credit sales)
  sales.forEach(sale => {
    if ((sale.paymentMethod === 'CREDIT' || sale.isCredit) && Array.isArray((sale as any).repayments)) {
      (sale as any).repayments.forEach((rep: any) => {
        if (rep.date && rep.date.startsWith(today)) {
          const repAmount = Number(rep.amount) || 0;
          if (repAmount > 0) {
            const saleTotal = sale.total || 0;
            if (saleTotal > 0 && Array.isArray(sale.items) && sale.items.length > 0) {
              const repRatio = repAmount / saleTotal;
              sale.items.forEach((item: any) => {
                const itemTotal = (item.quantity * item.unitPrice) * repRatio;
                const product = products.find(p => p.name === item.name || p.id === item.productId);
                if (item.isService || product?.isService) {
                  serviceIncome += itemTotal;
                } else {
                  productsIncome += itemTotal;
                }
              });
            } else {
              productsIncome += repAmount;
            }
          }
        }
      });
    }
  });

  const { expenses } = useExpenseStore();
  const isAdmin = user?.role === 'ADMIN';
  const servicesEnabled = settings.servicesEnabled !== false;
  const availableQuickActions = useMemo(
    () => ALL_ACTIONS.filter(a => servicesEnabled || (a.id !== 'print-service' && a.id !== 'tech-service')),
    [servicesEnabled],
  );

  const todayFinancials = useMemo(() => {
    return calcDailyRealizedProfit(
      today,
      sales,
      expenses,
      settings.dailySavingsPercentage ?? 10,
      settings.dailySavingsEnabled ?? true
    );
  }, [today, sales, expenses, settings.dailySavingsPercentage, settings.dailySavingsEnabled]);

  // Manual savings target modal state (for offline / poor-network scenarios)
  const [showManualTarget, setShowManualTarget] = useState(false);

  // Identify cashier on duty today (default for remittance congratulations)
  const todayCashiers = useMemo(() => {
    return Array.from(new Set(todaysSales.map(s => s.cashier).filter(Boolean))) as string[];
  }, [todaysSales]);

  const defaultCashierName = todayCashiers[0] || (user?.role === 'CASHIER' ? user.name : '') || '';

  // Direct share: opens native system share drawer so user can select any app (WhatsApp, Business, etc.)
  const handleShareRemittance = async () => {
    const amount = todayFinancials.dailySavingsTarget;
    const cur = settings.currency || 'MWK';
    const compName = settings.companyName || 'MsikaFlo';
    const dateStr = new Date().toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const targetCashier = defaultCashierName || (user?.role === 'CASHIER' ? user.name : '') || 'Team';
    const appreciation = getRemittanceAppreciation(amount, targetCashier, cur);

    const divider = '━━━━━━━━━━━━━━━━━━━━';
    const msg = [
      divider,
      `  DAILY SAVINGS REMITTANCE`,
      `  ${compName}`,
      divider,
      `📅 ${dateStr}`,
      targetCashier ? `👤 Cashier: ${targetCashier}` : '',
      ``,
      `💰 REMITTANCE TARGET`,
      `👉 ${cur} ${amount.toLocaleString()}`,
      ``,
      `${appreciation.badge}`,
      divider,
      `Please remit before closing.  Ref: ${appreciation.refCode}`,
    ].filter(Boolean).join('\n');

    if (navigator.share) {
      try {
        await navigator.share({
          title: `Daily Savings Remittance — ${compName}`,
          text: msg,
        });
        return;
      } catch (err: any) {
        if (err.name === 'AbortError') return;
      }
    }

    // Fallback if native Web Share is unavailable (e.g. desktop)
    try {
      await navigator.clipboard.writeText(msg);
      toast.success('Remittance message copied to clipboard!');
    } catch {
      window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
    }
  };

  const stats = [
    { label: "Today's Sales", value: `${settings.currency} ${todayTotal.toLocaleString()}`, icon: TrendingUp, color: 'text-green-600', bg: 'bg-green-50', border: 'border-green-200', link: '/reports', adminOnly: false },
    { label: 'Outstanding Credit', value: `${settings.currency} ${outstandingCredit.toLocaleString()}`, icon: CreditCard, color: 'text-amber-600', bg: 'bg-amber-50', border: 'border-amber-200', link: '/credits', adminOnly: true },
    { label: 'Low Stock Items', value: `${lowStockCount} items`, icon: AlertTriangle, color: 'text-red-600', bg: 'bg-red-50', border: 'border-red-200', link: '/inventory', adminOnly: false },
    { label: 'Active Employees', value: `${activeStaff} staff`, icon: Users, color: 'text-blue-600', bg: 'bg-blue-50', border: 'border-blue-200', link: '/employees', adminOnly: true },
  ].filter(stat => isAdmin || !stat.adminOnly);

  const recentSales = sales
    .filter(s => (s.status || 'completed').toLowerCase() === 'completed')
    .sort((a, b) => {
      const timeA = new Date(`${a.date}T${a.time || '00:00'}`).getTime() || (a.createdAt || 0);
      const timeB = new Date(`${b.date}T${b.time || '00:00'}`).getTime() || (b.createdAt || 0);
      return timeB - timeA;
    })
    .slice(0, 5);

  return (
    <div className="p-2 sm:p-3 md:p-6 relative">

      {/* Greeting (Desktop Only) */}
      <div className="hidden md:block mb-4 md:mb-6 relative h-12">
        <div className="absolute inset-0 flex items-center justify-center">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-800 animate-float-lr">{greeting}, {firstName}! 👋</h1>
        </div>
        <LiveClockBadge />
      </div>

      {/* Permanent Lifetime Licence Active Indicator */}
      {IS_SAAS_ENABLED && subBanner.isLifetime && !subBanner.isBlocked && (
        <div className="mb-4 rounded-2xl bg-gradient-to-r from-emerald-900 via-teal-800 to-emerald-900 text-white px-4 py-3 sm:px-5 sm:py-3.5 shadow-sm border border-emerald-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-400/20 border border-emerald-400/40 flex items-center justify-center shrink-0 text-emerald-300">
              <ShieldCheck size={19} />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-extrabold tracking-tight text-white">Lifetime Licence Active</div>
              <div className="text-[11px] sm:text-xs text-emerald-100/90 leading-snug">
                You have purchased MsikaFlo permanently. No recurring subscription payment is required for your licence.
              </div>
            </div>
          </div>
          {isAdmin && (
            <Link
              to="/billing"
              className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold self-start sm:self-center shrink-0 transition"
            >
              My Plan &amp; Licence
            </Link>
          )}
        </div>
      )}

      {/* Newly Verified Monthly / Annual Subscription Activation Confirmation */}
      {IS_SAAS_ENABLED && isAdmin && !subBanner.isLifetime && !subBanner.isBlocked && recentActivationNotif && (
        <div className="mb-4 rounded-2xl bg-gradient-to-r from-blue-900 via-indigo-800 to-blue-900 text-white px-4 py-3 sm:px-5 sm:py-3.5 shadow-sm border border-blue-400/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-400/20 border border-blue-300/40 flex items-center justify-center shrink-0 text-blue-200">
              <ShieldCheck size={19} />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-extrabold tracking-tight text-white">{recentActivationNotif.title}</div>
              <div className="text-[11px] sm:text-xs text-blue-100/90 leading-snug">
                {recentActivationNotif.headline} &bull; Ref: {recentActivationNotif.paymentReference} &bull; Amount: {recentActivationNotif.amountFormatted}
              </div>
            </div>
          </div>
          <Link
            to="/billing"
            className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold self-start sm:self-center shrink-0 transition"
          >
            View Licence
          </Link>
        </div>
      )}


      {/* Executive Daily Savings & Realized Profit Banner (Admin Only) */}
      {isAdmin && settings.dailySavingsEnabled !== false && (
        <div className="mb-4 bg-gradient-to-r from-violet-950 via-indigo-950 to-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-lg border border-violet-700/50 relative overflow-hidden">
          <div className="absolute right-0 top-0 translate-x-4 -translate-y-4 w-44 h-44 bg-amber-400/10 rounded-full blur-2xl pointer-events-none" />
          <div className="absolute left-1/2 bottom-0 translate-y-6 w-64 h-24 bg-violet-600/10 rounded-full blur-3xl pointer-events-none" />
          <div className="relative z-10">
            {/* Header: Title, Wealth Icon Emblem & Subtitle */}
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-400/20 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0 shadow-inner">
                  <Gem size={18} className="text-amber-300" />
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wider font-bold text-amber-300 leading-tight">
                    Daily Savings Target
                  </div>
                  <div className="text-[11px] text-slate-300 font-medium leading-tight mt-0.5">
                    {todayFinancials.savingsPercentage}% of Total Profit
                  </div>
                </div>
              </div>
            </div>

            {/* Subtle Divider */}
            <div className="border-t border-violet-800/60 my-3 sm:my-3.5" />

            {/* Unified Row: Total Profit, Target to Save, and Share */}
            <div className={`grid ${todayFinancials.dailySavingsTarget > 0 ? 'grid-cols-[1fr_1fr_auto]' : 'grid-cols-2'} gap-2 sm:gap-4 divide-x divide-violet-800/40 items-center`}>
              <div className="pr-2 sm:pr-4 min-w-0">
                <div className="text-[10px] sm:text-xs text-slate-400 font-medium">Total Profit</div>
                <div className="text-sm sm:text-xl font-bold text-slate-100 mt-0.5 tracking-tight truncate">
                  {settings.currency} {todayFinancials.realizedNetProfit.toLocaleString()}
                </div>
              </div>

              <div className="px-2 sm:px-4 min-w-0">
                <div className="text-[10px] sm:text-xs text-amber-300 font-medium truncate">
                  Target to Save ({todayFinancials.savingsPercentage}%)
                </div>
                <div className="text-sm sm:text-xl font-extrabold text-amber-400 mt-0.5 tracking-tight truncate">
                  {settings.currency} {todayFinancials.dailySavingsTarget.toLocaleString()}
                </div>
              </div>

              {todayFinancials.dailySavingsTarget > 0 && (
                <div className="pl-2 sm:pl-4 flex items-center justify-end shrink-0">
                  <button
                    type="button"
                    onClick={handleShareRemittance}
                    className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-xl font-bold text-xs transition shadow-md cursor-pointer shrink-0"
                    title="Share remittance"
                  >
                    <Share2 size={14} className="shrink-0" />
                    <span>Share</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Manual Savings Target Button — visible to cashiers & non-admin when savings is enabled */}
      {/* Allows user to manually check today's remittance amount without relying on push notifications */}
      {settings.dailySavingsEnabled !== false && !isAdmin && (
        <div className="mb-3">
          <button
            type="button"
            onClick={() => setShowManualTarget(true)}
            className="w-full flex items-center justify-between gap-2 px-4 py-3 bg-emerald-50 hover:bg-emerald-100 active:scale-[0.99] border border-emerald-200 rounded-2xl transition shadow-xs cursor-pointer group"
            title="Tap to see today's savings remittance target"
          >
            <div className="flex items-center gap-2.5">
              <span className="p-1.5 bg-emerald-500/15 text-emerald-600 rounded-lg group-hover:bg-emerald-500/25 transition">
                <PiggyBank size={18} />
              </span>
              <div className="text-left">
                <div className="text-xs font-bold text-emerald-800 leading-tight">Today's Savings Target</div>
                <div className="text-[10px] text-emerald-600 font-medium leading-tight mt-0.5">Tap to view remittance amount</div>
              </div>
            </div>
            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-full group-hover:bg-emerald-200 transition">
              View
            </span>
          </button>
        </div>
      )}

      {/* Manual Savings Target Modal — shown when cashier taps the button above */}
      {showManualTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={() => setShowManualTarget(false)}
        >
          <div
            className="bg-slate-900 text-white border-2 border-emerald-500/80 rounded-2xl p-5 shadow-2xl w-full max-w-sm flex flex-col gap-3 animate-in fade-in slide-in-from-bottom-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="p-1.5 bg-emerald-500/20 text-emerald-400 rounded-lg">
                  <PiggyBank size={18} />
                </span>
                <span className="font-bold text-xs uppercase tracking-wider text-slate-200">
                  Daily Savings Target
                </span>
              </div>
              <span className="text-[10px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded-full">
                {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
              </span>
            </div>

            <div className="bg-slate-950/90 rounded-xl p-4 border border-emerald-500/40 text-center shadow-inner">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                Exact Remittance Amount
              </span>
              {todayFinancials.dailySavingsTarget > 0 ? (
                <div className="text-3xl font-black font-mono text-emerald-400 tracking-tight">
                  {settings.currency} {todayFinancials.dailySavingsTarget.toLocaleString()}
                </div>
              ) : (
                <div className="text-sm font-semibold text-slate-400 py-2">
                  No savings target for today yet.
                </div>
              )}
              {todayFinancials.dailySavingsTarget > 0 && (
                <div className="text-[10px] text-slate-500 mt-1">
                  Daily remittance target for today
                </div>
              )}
            </div>

            {/* Executive Appreciation Token */}
            {todayFinancials.dailySavingsTarget > 0 && (() => {
              const appr = getRemittanceAppreciation(todayFinancials.dailySavingsTarget, user?.name, settings.currency);
              return (
                <div className="flex flex-col items-center gap-1.5 py-1">
                  <span className="text-xs font-bold bg-amber-400/15 text-amber-300 border border-amber-400/30 px-3 py-1 rounded-full">
                    {appr.badge}
                  </span>
                  <span className="text-sm font-bold text-slate-100 text-center">{appr.headline}</span>
                  <span className="text-[10px] text-slate-500 font-mono">{appr.refCode}</span>
                </div>
              );
            })()}

            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[11px] text-slate-400">
                Please remit this exact amount.
              </span>
              <button
                type="button"
                onClick={() => setShowManualTarget(false)}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs transition cursor-pointer shadow-xs active:scale-95"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className={`grid grid-cols-2 lg:grid-cols-${stats.length === 2 ? '2' : '4'} gap-2 sm:gap-3 md:gap-4 mb-3 sm:mb-4`}>
        {stats.map(stat => (
          <Link to={stat.link} key={stat.label} className={`bg-white border rounded-xl p-2.5 sm:p-3 md:p-5 shadow-xs sm:shadow-sm hover:shadow-md transition flex flex-col items-center text-center relative z-10`}>
            <div className={`p-1.5 sm:p-2 rounded-lg ${stat.bg} ${stat.color} mb-1.5 sm:mb-2`}>
              <stat.icon size={18} className="sm:w-5 sm:h-5" />
            </div>
            <div className="text-[10.5px] sm:text-xs md:text-sm text-gray-500 font-medium mb-0.5 sm:mb-1">{stat.label}</div>
            <div className={`text-sm md:text-2xl font-bold ${stat.color} mb-0.5 sm:mb-1`}>{stat.value}</div>
            <div className="text-[9px] sm:text-[10px] md:text-xs text-gray-400 mt-1.5">View details &gt;</div>
          </Link>
        ))}
      </div>

      {/* Secondary Stats Row */}
      <div className="bg-white rounded-xl border shadow-xs sm:shadow-sm p-2.5 sm:p-4 mb-4 sm:mb-6 flex justify-between divide-x divide-gray-100 relative z-10">
        {(servicesEnabled || serviceIncome > 0) && (
          <div className="flex flex-col items-center flex-1">
            <div className="bg-green-50 text-green-500 p-2 rounded-lg mb-1"><Printer size={18} /></div>
            <div className="font-bold text-lg leading-tight">
              {serviceIncome > 0 ? (serviceIncome >= 1000 ? `${(serviceIncome / 1000).toFixed(1)}k` : serviceIncome) : '0'}
            </div>
            <div className="text-[10px] text-gray-500 text-center leading-tight">Service<br/>Income</div>
          </div>
        )}
        <div className="flex flex-col items-center flex-1">
          <div className="bg-purple-50 text-purple-500 p-2 rounded-lg mb-1"><Package size={18} /></div>
          <div className="font-bold text-lg leading-tight">
            {productsIncome > 0 ? (productsIncome >= 1000 ? `${(productsIncome / 1000).toFixed(1)}k` : productsIncome) : '0'}
          </div>
          <div className="text-[10px] text-gray-500 text-center leading-tight">Products<br/>Income</div>
        </div>
        <div className="flex flex-col items-center flex-1">
          <div className="bg-blue-50 text-blue-500 p-2 rounded-lg mb-1"><Users size={18} /></div>
          <div className="font-bold text-lg leading-tight">
            {systemUserCount}
          </div>
          <div className="text-[10px] text-gray-500 text-center leading-tight">System<br/>Users</div>
        </div>

        <Link to="/online-orders" className="flex flex-col items-center flex-1 hover:opacity-80 transition cursor-pointer" title="View live storefront visitor traffic & analytics">
          <div className="bg-indigo-50 text-indigo-600 p-2 rounded-lg mb-1"><Store size={18} /></div>
          <div className="font-bold text-lg leading-tight text-indigo-950">
            {storefrontTodayVisitors !== null ? storefrontTodayVisitors.toLocaleString() : '0'}
          </div>
          <div className="text-[10px] text-indigo-600 font-semibold text-center leading-tight">Storefront<br/>Visitors</div>
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Quick Actions */}
        <div className="col-span-1 lg:col-span-3">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-bold text-gray-800">Quick Actions</h2>
            <button onClick={() => { setTempActions(settings.quickActions); setShowCustomize(true); }} className="text-xs text-blue-600 font-medium flex items-center gap-1">⚙️ Customize</button>
          </div>
          <div className="grid grid-cols-4 gap-2 md:gap-4">
            {availableQuickActions.filter(a => settings.quickActions.includes(a.id)).map(action => (
              <Link key={action.id} to={action.link} className="bg-white border rounded-xl p-3 md:p-5 shadow-sm hover:shadow-md transition flex flex-col items-center justify-center text-center">
                <action.icon size={28} className={`${action.color} mb-2`} />
                <span className="text-[10px] md:text-sm font-medium text-gray-700 leading-tight">{action.label.split(' (')[0]}<br/><span className="text-gray-400 font-normal">{action.label.includes('(') ? `(${action.label.split('(')[1]}` : ''}</span></span>
              </Link>
            ))}
            <button onClick={() => { setTempActions(settings.quickActions); setShowCustomize(true); }} className="bg-white border rounded-xl p-3 md:p-5 shadow-sm hover:shadow-md transition flex flex-col items-center justify-center text-center">
              <Grip size={28} className="text-gray-400 mb-2" />
              <span className="text-[10px] md:text-sm font-medium text-gray-500 leading-tight">More Actions</span>
            </button>
          </div>
        </div>

        {/* Recent Sales */}
        <div className="bg-white rounded-xl border shadow-sm p-4 col-span-1 lg:col-span-3 mb-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="font-bold text-gray-800">Recent Transactions</h2>
            <Link to="/reports" className="text-sm font-bold text-blue-600 hover:underline">View All</Link>
          </div>
          <div className="space-y-0">
            {recentSales.map((tx, idx) => (
              <div key={tx.invoiceNumber || tx.id || idx} className="flex items-center justify-between border-b pb-3 last:border-0">
                <div className="flex flex-col">
                  <span className="font-semibold text-sm">{Array.isArray(tx.items) && tx.items.length > 0 ? tx.items[0].name + (tx.items.length > 1 ? ` +${tx.items.length - 1} more` : '') : 'Empty Sale'}</span>
                  <span className="text-xs text-gray-400">{tx.invoiceNumber} · {tx.time}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                    tx.paymentMethod === 'CASH' ? 'bg-green-100 text-green-700' :
                    tx.paymentMethod === 'CREDIT' ? 'bg-amber-100 text-amber-700' :
                    'bg-purple-100 text-purple-700'
                  }`}>{(tx.paymentMethod || 'CASH').replace('_', ' ')}</span>
                  <span className="font-bold text-gray-800">{settings.currency} {Number(tx.total || 0).toLocaleString()}</span>
                </div>
              </div>
            ))}
            {recentSales.length === 0 && (
              <div className="text-center text-gray-500 py-4">No recent sales.</div>
            )}
          </div>
        </div>
      </div>

      {showCustomize && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6">
            <h3 className="font-bold text-lg mb-4">Customize Quick Actions</h3>
            <p className="text-sm text-gray-500 mb-4">Select up to 7 actions to display on your dashboard.</p>
            <div className="space-y-2 mb-6 max-h-[60vh] overflow-y-auto">
              {availableQuickActions.map(action => (
                <label key={action.id} className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded cursor-pointer border">
                  <input 
                    type="checkbox" 
                    checked={tempActions.includes(action.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        if (tempActions.length >= 7) return;
                        setTempActions([...tempActions, action.id]);
                      } else {
                        setTempActions(tempActions.filter(id => id !== action.id));
                      }
                    }}
                    className="w-4 h-4 text-primary rounded"
                  />
                  <div className={`p-1.5 rounded-md bg-gray-100 ${action.color}`}>
                    <action.icon size={16} />
                  </div>
                  <span className="text-sm font-medium">{action.label}</span>
                </label>
              ))}
            </div>
            <div className="flex gap-3">
              <button onClick={() => setShowCustomize(false)} className="flex-1 py-2 border rounded-lg font-medium text-gray-600 hover:bg-gray-50">Cancel</button>
              <button onClick={() => { settings.updateSettings({ quickActions: tempActions }); setShowCustomize(false); }} className="flex-1 py-2 bg-primary text-white font-bold rounded-lg hover:bg-blue-700 transition">Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
