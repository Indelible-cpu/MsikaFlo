import { useEffect, useState } from 'react';
import { ArrowLeft, FileText, Loader2, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CORE_FIVE_LEGAL_KEYS,
  LEGAL_ROUTE_MAP,
  fetchScopedLegalDocuments,
  type LegalDocumentItem,
  type LegalDocumentKey,
} from '../lib/legal';

interface LegalDocumentPageProps {
  defaultDocId?: LegalDocumentKey;
}

export default function LegalDocumentPage({ defaultDocId }: LegalDocumentPageProps) {
  const { docId } = useParams<{ docId?: string }>();
  const navigate = useNavigate();
  const requestedKey = ((docId || defaultDocId || 'subscription_and_billing_policy') as LegalDocumentKey);
  const CACHE_KEY = 'msikaflo_cached_legal_docs_v1';
  const [docs, setDocs] = useState<LegalDocumentItem[]>(() => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [activeKey, setActiveKey] = useState<LegalDocumentKey>(requestedKey);
  const [loading, setLoading] = useState(() => docs.length === 0);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    setActiveKey(requestedKey);
  }, [requestedKey]);

  useEffect(() => {
    let cancelled = false;
    if (docs.length === 0) setLoading(true);
    setError('');
    fetchScopedLegalDocuments('all')
      .then((res) => {
        if (cancelled) return;
        const list = res.allDocuments.length > 0 ? res.allDocuments : res.documents;
        setDocs(list);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(list));
        } catch {
          // ignore storage quota errors
        }
      })
      .catch((err: any) => {
        if (!cancelled && docs.length === 0) {
          setError(err?.message || 'Could not load legal documents from server.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const coreDocs = CORE_FIVE_LEGAL_KEYS.map((key) => docs.find((d) => d.id === key)).filter(Boolean) as LegalDocumentItem[];
  const extraDocs = docs.filter((d) => !CORE_FIVE_LEGAL_KEYS.includes(d.id));
  const activeDoc = docs.find((d) => d.id === activeKey) || coreDocs[0] || docs[0] || null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="w-full bg-[#004bb4] text-white px-3 sm:px-6 pt-[calc(env(safe-area-inset-top,0px)+0.875rem)] pb-3.5 flex items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="hover:bg-white/20 p-1.5 rounded-lg transition cursor-pointer shrink-0"
            aria-label="Go back"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0">
            <h1 className="font-bold text-base sm:text-lg leading-tight truncate">
              {activeDoc?.title || 'MsikaFlo Legal & Policy Center'}
            </h1>
            <p className="text-blue-100 text-xs truncate">MsikaFlo — Indelible Technologies (Republic of Malawi)</p>
          </div>
        </div>
        <Link
          to="/welcome"
          className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold shrink-0 transition"
        >
          Home
        </Link>
      </header>

      <main className="w-full flex-1 px-0 sm:px-4 md:px-6 py-2 sm:py-5 space-y-3 sm:space-y-4">
        {/* Core 5 Legal Documents Navigation */}
        <div className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 p-3.5 sm:p-4 shadow-xs space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-black text-slate-800">
            <ShieldCheck size={16} className="text-[#004bb4]" />
            <span>MsikaFlo Legal Documents</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CORE_FIVE_LEGAL_KEYS.map((key) => {
              const found = docs.find((d) => d.id === key);
              const label =
                found?.title ||
                (key === 'terms_of_service'
                  ? 'Terms of Service'
                  : key === 'privacy_policy'
                    ? 'Privacy Policy'
                    : key === 'subscription_and_billing_policy'
                      ? 'Subscription and Billing Policy'
                      : key === 'refund_and_cancellation_policy'
                        ? 'Refund and Cancellation Policy'
                        : 'Lifetime Licence Agreement');
              const isSelected = activeDoc?.id === key || activeKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setActiveKey(key);
                    navigate(LEGAL_ROUTE_MAP[key], { replace: true });
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                    isSelected
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <FileText size={13} />
                  <span>{label}</span>
                </button>
              );
            })}
            {extraDocs.map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => {
                  setActiveKey(doc.id);
                  navigate(LEGAL_ROUTE_MAP[doc.id] || `/legal/${doc.id}`, { replace: true });
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                  activeDoc?.id === doc.id
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <FileText size={13} />
                <span>{doc.title}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Document Body */}
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 size={18} className="animate-spin text-[#004bb4]" />
            <span>Loading legal document...</span>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-rose-200 p-6 text-sm text-rose-700 space-y-3">
            <p className="font-bold">Unable to load live legal document</p>
            <p className="text-xs text-slate-600">{error} Please check your internet connection or contact indelibletechnologiesmw@gmail.com.</p>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              className="px-4 py-2 rounded-xl bg-[#004bb4] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : activeDoc ? (
          <article className="bg-white rounded-none sm:rounded-2xl border-y sm:border border-slate-200 shadow-xs overflow-hidden w-full">
            <div className="px-4 sm:px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900">{activeDoc.title}</h2>
                <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] font-bold text-slate-700">
                  v{activeDoc.version}
                </span>
                {activeDoc.isProvisionalDraft ? (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">
                    Review Draft
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                    Published
                  </span>
                )}
              </div>
              <span className="text-xs text-slate-500">Effective: {activeDoc.effectiveDate}</span>
            </div>
            <div className="p-4 sm:p-6 md:p-8 whitespace-pre-wrap text-xs sm:text-sm text-slate-700 leading-relaxed font-sans w-full">
              {activeDoc.content}
            </div>
          </article>
        ) : null}
      </main>

      <footer className="text-center text-xs text-slate-500 py-5 px-4 border-t border-slate-200 bg-white space-y-1.5">
        <div className="flex flex-wrap items-center justify-center gap-3 font-semibold text-slate-600">
          <Link to="/terms" className="hover:text-slate-900">Terms of Service</Link>
          <span>&bull;</span>
          <Link to="/privacy" className="hover:text-slate-900">Privacy Policy</Link>
          <span>&bull;</span>
          <Link to="/subscription-billing-policy" className="hover:text-slate-900">Subscription &amp; Billing</Link>
          <span>&bull;</span>
          <Link to="/refund-cancellation-policy" className="hover:text-slate-900">Refund &amp; Cancellation</Link>
          <span>&bull;</span>
          <Link to="/lifetime-licence" className="hover:text-slate-900">Lifetime Licence</Link>
        </div>
        <p>MsikaFlo &middot; Powered by Indelible Technologies &middot; indelibletechnologiesmw@gmail.com</p>
      </footer>
    </div>
  );
}
