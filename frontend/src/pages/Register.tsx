import { useState, useMemo, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, ShieldCheck, Store } from 'lucide-react';
import { toast } from 'sonner';
import { SAAS_API_URL } from '../lib/tenantContext';
import { usePlatformLogo } from '../lib/platformBranding';
import { useAuthStore } from '../store/authStore';
import { executeRecaptcha, isRecaptchaConfigured } from '../utils/recaptcha';
import {
  DEFAULT_PUBLIC_PACKAGES,
  getPackageEffectivePricing,
  type SubscriptionPackageItem,
} from '../lib/packagePricing';

export default function Register() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { completeRegistrationLogin, refreshOfflineCachePassword } = useAuthStore();
  const platformLogoUrl = usePlatformLogo();

  useEffect(() => {
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    const prevTheme = metaTheme?.getAttribute('content') || '#004bb4';
    if (metaTheme) metaTheme.setAttribute('content', '#0f3ea3');
    return () => {
      if (metaTheme) metaTheme.setAttribute('content', prevTheme);
    };
  }, []);

  const initialPkg = (['basic', 'professional', 'enterprise'].includes(searchParams.get('package') || '')
    ? searchParams.get('package')
    : 'professional') as 'basic' | 'professional' | 'enterprise';
  const initialCycle = (searchParams.get('cycle') === 'annual' ? 'annual' : 'monthly') as 'monthly' | 'annual';

  const [businessName, setBusinessName] = useState('');
  const [customSlug, setCustomSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [businessCategory, setBusinessCategory] = useState('Retail & General');
  const [city, setCity] = useState('Blantyre');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [packageId, setPackageId] = useState<'basic' | 'professional' | 'enterprise'>(initialPkg);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>(initialCycle);
  const [agreed, setAgreed] = useState(false);
  const [websiteTrap, setWebsiteTrap] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [packages, setPackages] = useState<SubscriptionPackageItem[]>(DEFAULT_PUBLIC_PACKAGES);

  useEffect(() => {
    if (!SAAS_API_URL) return;
    fetch(`${SAAS_API_URL}/v1/packages`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.packages) && data.packages.length > 0) {
          setPackages(data.packages);
        }
      })
      .catch(() => {});
  }, []);

  const previewSlug = useMemo(() => {
    const raw = slugEdited ? customSlug : businessName;
    return (raw || 'your-business')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'your-business';
  }, [businessName, customSlug, slugEdited]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!SAAS_API_URL) {
      setError('SaaS registration endpoint (VITE_SAAS_API_URL) is not configured yet.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!agreed) {
      setError('Please accept the Terms of Service and Privacy Policy.');
      return;
    }

    setSubmitting(true);
    try {
      let captchaToken = '';
      if (isRecaptchaConfigured()) {
        const captchaRes = await executeRecaptcha('register_tenant');
        captchaToken = captchaRes.token;
      }

      const res = await fetch(`${SAAS_API_URL}/v1/auth/register-tenant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: businessName.trim(),
          slug: slugEdited ? previewSlug : undefined,
          businessCategory,
          city: city.trim(),
          country: 'Malawi',
          ownerName: ownerName.trim(),
          ownerEmail: ownerEmail.trim().toLowerCase(),
          phone: phone.trim(),
          password,
          packageId,
          billingCycle,
          ...(captchaToken ? { captchaToken } : {}),
          ...(websiteTrap ? { website: websiteTrap } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.customToken) {
        throw new Error(data.error || 'Could not provision business workspace.');
      }

      const loginRes = await completeRegistrationLogin(data.customToken);
      if (!loginRes.success) {
        throw new Error(loginRes.error || 'Workspace created, but automatic login failed. Please sign in.');
      }

      // Seed encrypted offline cache so owner can immediately work even offline
      await refreshOfflineCachePassword(ownerEmail.trim().toLowerCase(), password).catch(() => {});

      toast.success(`Welcome to MsikaFlo, ${businessName.trim()}!`, {
        description: 'Your 14-day free trial workspace is ready.',
      });
      navigate('/', { replace: true });
    } catch (err: any) {
      setError(err?.message || 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="force-light min-h-[100dvh] w-full overflow-x-hidden bg-slate-50 text-slate-900 flex flex-col">
      {/* Full-bleed Edge-to-Edge Header */}
      <header className="w-full bg-gradient-to-r from-[#0f3ea3] to-[#1d64ec] text-white px-4 sm:px-8 pt-[calc(env(safe-area-inset-top,0px)+1rem)] pb-6 shadow-md">
        <div className="max-w-4xl mx-auto">
          <div className="flex items-center justify-between gap-3 mb-4">
            <Link to="/welcome" className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-100 hover:text-white transition">
              <ArrowLeft size={14} /> Back to Overview
            </Link>
          </div>
          <div className="flex items-center gap-3">
            <img
              src={platformLogoUrl || '/pwa-512x512.png'}
              alt="MsikaFlo"
              className="w-11 h-11 rounded-2xl object-contain bg-white p-1 shadow-sm shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-black tracking-tight truncate">Register Your Business</h1>
              <p className="text-xs sm:text-sm text-blue-100">Launch your isolated MsikaFlo workspace with a 14-day free trial.</p>
            </div>
          </div>
        </div>
      </header>

      {/* Edge-to-Edge Responsive Form Container */}
      <main className="w-full flex-1 px-0 sm:px-6 sm:py-8">
        <div className="force-light w-full max-w-4xl mx-auto bg-white text-slate-900 rounded-none sm:rounded-3xl sm:shadow-xl sm:border sm:border-slate-200 overflow-hidden">
          <form onSubmit={handleSubmit} className="p-4 sm:p-8 space-y-5 pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)]">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
              {error}
            </div>
          )}

          {/* Plan & Cycle Selector */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-slate-500">Selected Trial Package</span>
              <div className="inline-flex rounded-lg bg-slate-200 p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={`px-3 py-1 rounded-md cursor-pointer ${billingCycle === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('annual')}
                  className={`px-3 py-1 rounded-md cursor-pointer ${billingCycle === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
                >
                  Annual (2 mo free)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {packages.map((pkg) => {
                const pricing = getPackageEffectivePricing(pkg);
                const price = billingCycle === 'annual' ? pricing.annualPriceMwk : pricing.monthlyPriceMwk;
                const regularPrice = billingCycle === 'annual' ? pricing.regularAnnual : pricing.regularMonthly;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    onClick={() => setPackageId(pkg.id)}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      packageId === pkg.id
                        ? 'border-blue-600 bg-blue-50 text-blue-900 ring-1 ring-blue-600'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-black">{pkg.name}</span>
                      {pricing.promoActive && (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500 text-white">
                          {pricing.promoLabel}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 font-semibold mt-0.5">
                      {pricing.promoActive && price < regularPrice && (
                        <span className="line-through text-slate-400 mr-1">
                          MK {regularPrice.toLocaleString()}
                        </span>
                      )}
                      <span>
                        MK {price.toLocaleString()}/{billingCycle === 'annual' ? 'yr' : 'mo'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Business Name *</label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g. Lilongwe Mega Mart"
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Business Category</label>
              <select
                value={businessCategory}
                onChange={(e) => setBusinessCategory(e.target.value)}
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm bg-white focus:ring-2 focus:ring-blue-600 outline-none"
              >
                <option value="Retail & General">Retail &amp; General Shop</option>
                <option value="Accessories">Accessories</option>
                <option value="Electronics">Electronics</option>
                <option value="Stationery & Printing">Stationery &amp; Printing</option>
                <option value="Phones & Tech Repairs">Phones &amp; Tech Repairs</option>
                <option value="Hardware & Auto">Hardware &amp; Auto Spares</option>
                <option value="Pharmacy & Agrovet">Pharmacy &amp; Agrovet</option>
                <option value="Boutique & Cosmetics">Boutique &amp; Cosmetics</option>
                <option value="Other">Other Business</option>
              </select>
            </div>
          </div>

          <div className="px-3.5 py-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-emerald-900">
            <div className="flex items-center gap-2 min-w-0">
              <Store size={15} className="text-emerald-600 shrink-0" />
              <span className="font-semibold shrink-0">Storefront Link:</span>
              <span className="font-mono text-emerald-700 truncate">/s/{previewSlug}</span>
            </div>
            <div className="flex items-center gap-1.5 w-full sm:w-auto">
              <input
                type="text"
                aria-label="Custom storefront slug"
                value={slugEdited ? customSlug : previewSlug === 'your-business' ? '' : previewSlug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setCustomSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'));
                }}
                placeholder="customize-store-slug"
                className="w-full sm:w-48 px-2.5 py-1 bg-white border border-emerald-300 rounded-lg text-xs font-mono text-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Owner Full Name *</label>
              <input
                type="text"
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="e.g. Chimwemwe Banda"
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">City / District *</label>
              <input
                type="text"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Blantyre / Lilongwe / Mzuzu"
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Owner Email (Sign-in) *</label>
              <input
                type="email"
                required
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                placeholder="owner@business.mw"
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">WhatsApp / Phone Number *</label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+265 999 123 456"
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Password (min 8 chars) *</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 pr-10 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-600 transition cursor-pointer"
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Confirm Password *</label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 pr-10 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-600 transition cursor-pointer"
                >
                  {showConfirmPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
          </div>

          <div aria-hidden="true" className="sr-only">
            <label htmlFor="company-website-field">Company Website</label>
            <input
              id="company-website-field"
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={websiteTrap}
              onChange={(e) => setWebsiteTrap(e.target.value)}
            />
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-0.5 rounded accent-blue-600"
              required
            />
            <span>
              I agree to the MsikaFlo{' '}
              <Link to="/terms" target="_blank" className="text-blue-600 underline font-semibold">Terms of Service</Link>
              {' '}and{' '}
              <Link to="/privacy" target="_blank" className="text-blue-600 underline font-semibold">Privacy Policy</Link>.
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-lg shadow-blue-600/25 transition flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                <span>Provisioning Your Isolated Workspace...</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={18} />
                <span>Create Business Account &amp; Start Trial</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-slate-400 text-center flex items-center justify-center gap-1.5">
            <ShieldCheck size={13} className="text-emerald-600 shrink-0" />
            <span>
              Protected by automated bot defense &amp; isolated tenant provisioning.
            </span>
          </p>

          <div className="text-center text-xs text-slate-500 pt-2 flex items-center justify-between flex-wrap gap-2">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck size={14} className="text-emerald-600" /> Powered by Indelible Technologies
            </span>
            <span>
              Already registered?{' '}
              <Link to="/login" className="text-blue-600 font-bold hover:underline">Sign In</Link>
            </span>
          </div>
        </form>
        </div>
      </main>
    </div>
  );
}
