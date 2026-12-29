import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  ShieldCheck,
  WifiOff,
  Store,
  BarChart3,
  Users,
  CreditCard,
  GitBranch,
  ArrowRight,
  Smartphone,
  Landmark,
  Printer,
  Fingerprint,
  Sparkles,
  Tag,
  HelpCircle,
  Mail,
  MessageCircle,
} from 'lucide-react';
import { SAAS_API_URL } from '../lib/tenantContext';
import { setCachedPlatformLogo, usePlatformLogo } from '../lib/platformBranding';
import {
  DEFAULT_PUBLIC_PACKAGES,
  getPackageEffectivePricing,
  type SubscriptionPackageItem,
} from '../lib/packagePricing';

export default function Landing() {
  const [packages, setPackages] = useState<SubscriptionPackageItem[]>(DEFAULT_PUBLIC_PACKAGES);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const platformLogoUrl = usePlatformLogo();
  const activePromos = packages
    .map((pkg) => ({ pkg, pricing: getPackageEffectivePricing(pkg) }))
    .filter((entry) => entry.pricing.promoActive);

  useEffect(() => {
    if (!SAAS_API_URL) return;
    fetch(`${SAAS_API_URL}/v1/packages`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.packages) && data.packages.length > 0) {
          setPackages(data.packages);
        }
        if (data && typeof data.platformLogoUrl === 'string') {
          setCachedPlatformLogo(data.platformLogoUrl);
        }
      })
      .catch(() => {});
  }, []);

  const features = [
    {
      icon: WifiOff,
      title: 'Offline-First POS & Receipts',
      desc: 'Barcode scanning, camera OCR, held carts, receipts, and queued offline sales that auto-sync once internet returns.',
    },
    {
      icon: BarChart3,
      title: 'Inventory, Reorder & Profit Reports',
      desc: 'Track stock levels, low-stock alerts, smart reorder lists, daily expenses, and real realized net profit analytics.',
    },
    {
      icon: Store,
      title: 'WhatsApp Online Storefront',
      desc: 'Publish your own branded catalog (/s/your-shop) with live order alerts, WhatsApp checkout, and order conversion.',
    },
    {
      icon: CreditCard,
      title: 'Credit Book & Multi-Channel Sales',
      desc: 'Record Cash, Airtel Money, TNM Mpamba, Bank Transfer, and customer credit sales with partial repayments and due dates.',
    },
    {
      icon: Users,
      title: 'Staff HR, Attendance & Payroll',
      desc: 'Manage employee records, attendance logs, salary advances, formal warnings, and automated payslip generation.',
    },
    {
      icon: Printer,
      title: 'Stationery & Print Shop Costing',
      desc: 'Optional module calculating paper, ink, electricity, and labor unit costs with automatic raw stock deduction.',
    },
    {
      icon: GitBranch,
      title: 'Multi-Branch & AI Product Finder',
      desc: 'Operate multiple branches under one isolated workspace, map product locations, and search inventory by photo.',
    },
    {
      icon: Landmark,
      title: 'MRA Tax Payment Tracker',
      desc: 'Optional compliance tracker to log monthly MRA remittances (VAT, PAYE, Provisional, WHT) with annual CSV statements.',
    },
    {
      icon: Fingerprint,
      title: 'Biometric Passkeys & Audit Security',
      desc: 'Sign in with Fingerprint, Windows Hello, or Face ID, enforce Cashier/Manager/Admin permissions, and log every action.',
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src={platformLogoUrl || '/pwa-512x512.png'}
              alt="MsikaFlo"
              className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-200 p-0.5 shadow-xs"
            />
            <span className="font-black text-lg tracking-tight text-slate-900">MsikaFlo</span>
          </div>

          <div className="flex items-center">
            <Link
              to="/login"
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold shadow-sm transition"
            >
              Sign In
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden py-16 sm:py-24 px-4 sm:px-6">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(37,99,235,0.10),_transparent_60%)] pointer-events-none" />
        <div className="max-w-5xl mx-auto text-center space-y-6 relative z-10">
          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-slate-900 leading-tight">
            Run Your Entire Business From One{' '}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-emerald-600">
              Offline-First POS
            </span>
          </h1>

          <p className="text-sm sm:text-lg text-slate-600 max-w-3xl mx-auto leading-relaxed">
            Offline-first POS checkout, barcode &amp; OCR scanning, inventory &amp; smart reorder alerts,
            Airtel Money, TNM Mpamba &amp; bank sales tracking, expenses &amp; net profit
            reports, customer credit book, staff HR &amp; payroll, multi-branch control, biometric passkeys,
            MRA tax tracking, AI product finder, and a WhatsApp online storefront — isolated securely for
            your business with a 14-day free trial.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link
              to="/register?package=professional"
              className="w-full sm:w-auto px-7 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm sm:text-base shadow-lg shadow-blue-600/20 transition flex items-center justify-center gap-2"
            >
              <span>Start 14-Day Free Trial</span>
              <ArrowRight size={18} />
            </Link>
            <Link
              to="/login"
              className="w-full sm:w-auto px-7 py-3.5 rounded-2xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold text-sm sm:text-base transition shadow-2xs"
            >
              Existing Business Sign In
            </Link>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-4 text-xs text-slate-600 font-medium">
            <span className="flex items-center gap-1.5"><ShieldCheck size={14} className="text-emerald-600" /> Isolated Business Workspace</span>
            <span className="flex items-center gap-1.5"><Smartphone size={14} className="text-blue-600" /> Airtel Money, TNM Mpamba, NBS &amp; National Bank</span>
            <span className="flex items-center gap-1.5"><WifiOff size={14} className="text-amber-600" /> Works Offline</span>
          </div>
        </div>
      </section>

      {/* Capabilities */}
      <section className="py-14 px-4 sm:px-6 border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-10">
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900">Everything Already Built &amp; Proven in Production</h2>
            <p className="text-sm text-slate-500 mt-2">Every business receives its own dedicated data environment with role-based permissions.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {features.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="p-6 rounded-2xl bg-slate-50/70 border border-slate-200 hover:border-blue-400 hover:bg-white shadow-2xs transition">
                  <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mb-4">
                    <Icon size={22} />
                  </div>
                  <h3 className="font-bold text-base text-slate-900 mb-1.5">{f.title}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="py-16 px-4 sm:px-6 border-t border-slate-200 bg-slate-50">
        <div className="max-w-7xl mx-auto">
          <div className="text-center space-y-4 mb-10">
            <h2 className="text-2xl sm:text-4xl font-black text-slate-900">Simple Malawi Kwacha Pricing</h2>
            <p className="text-sm text-slate-600">Start with a 14-day free trial. No credit card needed upfront.</p>

            {activePromos.length > 0 && (
              <div className="inline-flex flex-wrap items-center justify-center gap-2 px-4 py-2 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold shadow-2xs">
                <Sparkles size={15} className="text-amber-600 shrink-0" />
                <span>
                  Limited-Time Promotion Live on{' '}
                  {activePromos.map((a) => `${a.pkg.name} (${a.pricing.promoLabel})`).join(' • ')}
                </span>
              </div>
            )}

            {/* Billing Cycle Switch */}
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/80 border border-slate-300/70">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  billingCycle === 'monthly' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('annual')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  billingCycle === 'annual' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Annual (2 Months Free)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {packages.map((pkg) => {
              const isPopular = pkg.id === 'professional';
              const pricing = getPackageEffectivePricing(pkg);
              const price = billingCycle === 'annual' ? pricing.annualPriceMwk : pricing.monthlyPriceMwk;
              const regularPrice = billingCycle === 'annual' ? pricing.regularAnnual : pricing.regularMonthly;
              const periodLabel = billingCycle === 'annual' ? '/year' : '/month';
              const e = pkg.entitlements;

              const bullets = [
                `Up to ${e.maxBranches} branch${e.maxBranches > 1 ? 'es' : ''}`,
                `Up to ${e.maxUsers} staff login account${e.maxUsers > 1 ? 's' : ''}`,
                `Up to ${e.maxProducts.toLocaleString()} inventory items`,
                `Up to ${e.maxEmployees} employee HR records`,
                e.storefrontEnabled ? 'WhatsApp Storefront & Online Orders' : 'In-Store POS & Offline Sync',
                e.creditsEnabled ? 'Credit Book & Debt Tracking' : 'Cash, Airtel Money & Mpamba POS',
                e.payrollEnabled ? 'HR Salaries, Advances & Payslips' : 'Basic Sales & Expense Tracking',
                ...(e.aiFinderEnabled ? ['AI Photo Product Finder & Shop Map'] : []),
              ];

              return (
                <div
                  key={pkg.id}
                  className={`rounded-3xl p-6 sm:p-7 flex flex-col justify-between border transition ${
                    isPopular
                      ? 'bg-gradient-to-b from-blue-50 to-white border-blue-500 shadow-xl shadow-blue-600/10'
                      : 'bg-white border-slate-200 shadow-sm'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h3 className="text-xl font-black text-slate-900">{pkg.name}</h3>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {pricing.promoActive && (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-500 text-white inline-flex items-center gap-1 shadow-2xs">
                            <Tag size={10} /> {pricing.promoLabel}
                          </span>
                        )}
                        {isPopular && (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-blue-600 text-white">
                            Most Popular
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 min-h-[34px]">{pkg.tagline}</p>

                    <div className="my-5 pb-5 border-b border-slate-200">
                      {pricing.promoActive && price < regularPrice && (
                        <div className="text-xs font-semibold text-slate-400 line-through mb-0.5">
                          MK {regularPrice.toLocaleString()} {periodLabel}
                        </div>
                      )}
                      <div>
                        <span className="text-3xl font-black text-slate-900">MK {price.toLocaleString()}</span>
                        <span className="text-xs text-slate-500 ml-1">{periodLabel}</span>
                      </div>
                      {pricing.promoActive && pricing.endsAt && (
                        <div className="text-[11px] font-bold text-amber-700 mt-1">
                          Promo ends {new Date(pricing.endsAt).toLocaleDateString()}
                        </div>
                      )}
                    </div>

                    <ul className="space-y-2.5 text-xs text-slate-700">
                      {bullets.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    to={`/register?package=${pkg.id}&cycle=${billingCycle}`}
                    className={`mt-7 w-full py-3 rounded-xl font-bold text-xs sm:text-sm text-center transition ${
                      isPopular
                        ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-600/20'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    Start {pkg.trialDays}-Day Free Trial
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* FAQ & Onboarding Support */}
      <section className="py-14 px-4 sm:px-6 border-t border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto space-y-10">
          <div className="text-center">
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 flex items-center justify-center gap-2">
              <HelpCircle size={24} className="text-blue-600" />
              <span>Frequently Asked Questions</span>
            </h2>
            <p className="text-sm text-slate-500 mt-2">
              Answers on offline operations, Malawi payment channels, and multi-branch security.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200">
              <h3 className="font-bold text-sm text-slate-900 mb-1.5">Does MsikaFlo keep selling if the internet drops?</h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Yes. MsikaFlo caches your catalog locally and signs a 7-day offline lease per terminal. Cashiers can continue ringing sales offline and the sync engine reconciles stock automatically once back online.
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200">
              <h3 className="font-bold text-sm text-slate-900 mb-1.5">How do I pay after the 14-day free trial?</h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Pay monthly or annually in Malawi Kwacha via Airtel Money, TNM Mpamba, NBS Bank, or National Bank of Malawi (NBM) directly inside your Billing page and upload your transaction reference for fast verification.
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200">
              <h3 className="font-bold text-sm text-slate-900 mb-1.5">Is my shop data separated from other businesses?</h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Completely. Each business gets its own isolated workspace ID, custom access claims, role permissions (Admin, Manager, Cashier), branch isolation, and full JSON backup export/restore.
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200">
              <h3 className="font-bold text-sm text-slate-900 mb-1.5">Can customers browse my products online without logging in?</h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Yes. Professional and Enterprise plans include a shareable <span className="font-mono font-semibold">/s/your-shop</span> WhatsApp storefront showing live retail stock while keeping supplier costs strictly private.
              </p>
            </div>
          </div>

          <div className="rounded-3xl bg-gradient-to-r from-[#0f3ea3] to-[#1d64ec] text-white p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-5 shadow-lg shadow-blue-600/15">
            <div>
              <h3 className="text-lg sm:text-xl font-black">Need help migrating products or setting up multiple branches?</h3>
              <p className="text-xs sm:text-sm text-blue-100 mt-1">
                Talk directly with Indelible Technologies for onboarding guidance, custom setups, or enterprise demos.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href="mailto:indelibletechnologiesmw@gmail.com?subject=MsikaFlo%20Onboarding%20Inquiry"
                className="px-4 py-2.5 rounded-xl bg-white text-blue-900 font-bold text-xs sm:text-sm inline-flex items-center gap-2 hover:bg-blue-50 transition"
              >
                <Mail size={15} />
                <span>Email Support</span>
              </a>
              <Link
                to="/register?package=professional"
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs sm:text-sm inline-flex items-center gap-2 transition"
              >
                <MessageCircle size={15} />
                <span>Start Free Trial</span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-200 bg-white py-8 px-4 text-center text-xs text-slate-500 space-y-2">
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-slate-600 font-semibold">
          <Link to="/terms" className="hover:text-slate-900 transition">Terms of Service</Link>
          <span>&bull;</span>
          <Link to="/privacy" className="hover:text-slate-900 transition">Privacy Policy</Link>
          <span>&bull;</span>
          <Link to="/subscription-billing-policy" className="hover:text-slate-900 transition">Billing Policy</Link>
          <span>&bull;</span>
          <Link to="/refund-cancellation-policy" className="hover:text-slate-900 transition">Refund Policy</Link>
          <span>&bull;</span>
          <Link to="/lifetime-licence" className="hover:text-slate-900 transition">Lifetime Licence</Link>
          <span>&bull;</span>
          <Link to="/login" className="hover:text-slate-900 transition">Sign In</Link>
        </div>
        <p>&copy; 2026 MsikaFlo. All rights reserved. Powered by Indelible Technologies</p>
      </footer>
    </div>
  );
}
