import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  fetchScopedLegalDocuments,
  getLegalConsentWordingForScope,
  type LegalAcceptanceScope,
  type LegalAcceptanceSubmission,
  type LegalDocumentItem,
  type LegalDocumentKey,
} from '../lib/legal';

interface LegalAcceptanceGateProps {
  scope: LegalAcceptanceScope;
  documentsOverride?: LegalDocumentItem[];
  onChange: (submission: LegalAcceptanceSubmission | null) => void;
  title?: string;
}

export default function LegalAcceptanceGate({
  scope,
  documentsOverride,
  onChange,
  title = 'Applicable Legal Agreements',
}: LegalAcceptanceGateProps) {
  const [docs, setDocs] = useState<LegalDocumentItem[]>(documentsOverride || []);
  const [privacyDoc, setPrivacyDoc] = useState<LegalDocumentItem | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [consentWording, setConsentWording] = useState(() => getLegalConsentWordingForScope(scope));
  const [activeDocId, setActiveDocId] = useState<LegalDocumentKey | null>(
    documentsOverride?.[0]?.id || null,
  );
  const [scrolledDocs, setScrolledDocs] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState(false);
  const [loading, setLoading] = useState(!documentsOverride);
  const [error, setError] = useState('');
  const readerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (documentsOverride && documentsOverride.length > 0) {
      setDocs(documentsOverride);
      setActiveDocId((prev) =>
        prev && documentsOverride.some((d) => d.id === prev) ? prev : documentsOverride[0].id,
      );
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setScrolledDocs({});
    setChecked(false);
    setPrivacyOpen(false);
    onChange(null);

    fetchScopedLegalDocuments(scope)
      .then((res) => {
        if (cancelled) return;
        setDocs(res.documents);
        setPrivacyDoc(res.privacyPolicy || null);
        setConsentWording(res.consentWording || getLegalConsentWordingForScope(scope));
        setActiveDocId(res.documents[0]?.id || null);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setError(err?.message || 'Failed to load required legal documents.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [scope, documentsOverride]);

  const activeDoc = docs.find((d) => d.id === activeDocId) || docs[0] || null;
  const allScrolled = docs.length > 0 && docs.every((d) => scrolledDocs[d.id] === true);
  const privacyIncludedAsRequired = docs.some((d) => d.id === 'privacy_policy');

  // If a document fits cleanly inside the reader viewport without overflow, mark it viewed on display
  useEffect(() => {
    if (!activeDoc) return;
    const el = readerRef.current;
    if (!el) return;
    el.scrollTop = 0;
    const timer = setTimeout(() => {
      if (el.scrollHeight <= el.clientHeight + 12) {
        setScrolledDocs((prev) => (prev[activeDoc.id] ? prev : { ...prev, [activeDoc.id]: true }));
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [activeDoc?.id, activeDoc?.version]);

  useEffect(() => {
    if (!allScrolled || !checked || docs.length === 0) {
      onChange(null);
      return;
    }
    onChange({
      consentWording,
      accepted: true,
      scope,
      privacyAcknowledged: Boolean(privacyDoc || privacyIncludedAsRequired),
      privacyVersion: privacyDoc?.version,
      privacyHash: privacyDoc?.documentHash,
      acceptedDocuments: docs.map((d) => ({
        documentId: d.id,
        version: d.version,
        documentHash: d.documentHash,
        scrolledToEnd: scrolledDocs[d.id] === true,
      })),
    });
  }, [allScrolled, checked, docs, scrolledDocs, consentWording, scope, privacyDoc, privacyIncludedAsRequired]);

  const handleReaderScroll = () => {
    if (!activeDoc || scrolledDocs[activeDoc.id]) return;
    const el = readerRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 16) {
      setScrolledDocs((prev) => ({ ...prev, [activeDoc.id]: true }));
    }
  };

  if (loading) {
    return (
      <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex items-center gap-2 text-xs text-slate-600">
        <Loader2 size={15} className="animate-spin text-blue-600 shrink-0" />
        <span>Loading applicable MsikaFlo legal agreements...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-center gap-2">
        <AlertCircle size={15} className="shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  const readCount = docs.filter((d) => scrolledDocs[d.id]).length;

  return (
    <div className="rounded-xl sm:rounded-2xl border border-slate-200 bg-slate-50/70 p-2.5 sm:p-4 space-y-2.5 sm:space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-black text-slate-900">
          <ShieldCheck size={16} className="text-blue-600 shrink-0" />
          <span>{title}</span>
        </div>
        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
          allScrolled ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
        }`}>
          {readCount} / {docs.length} Reviewed
        </span>
      </div>

      {/* Document Tabs (only shown when more than 1 contextual agreement applies, or keep clean single pill) */}
      <div className="flex flex-wrap gap-1.5">
        {docs.map((doc) => {
          const isRead = scrolledDocs[doc.id] === true;
          const isActive = activeDoc?.id === doc.id;
          return (
            <button
              key={doc.id}
              type="button"
              onClick={() => setActiveDocId(doc.id)}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                isActive
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : isRead
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {isRead ? <CheckCircle2 size={12} className={isActive ? 'text-emerald-300' : 'text-emerald-600'} /> : <FileText size={12} />}
              <span className="truncate max-w-[220px]">{doc.title}</span>
            </button>
          );
        })}
      </div>

      {/* Active Document Reader */}
      {activeDoc && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-3 py-2 sm:px-3.5 sm:py-2.5 bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
              <span>{activeDoc.title}</span>
              <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px] text-slate-700">
                v{activeDoc.version}
              </span>
              {activeDoc.isProvisionalDraft ? (
                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                  Review Draft
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  Published
                </span>
              )}
            </div>
            <span className="text-slate-500">Effective: {activeDoc.effectiveDate}</span>
          </div>

          <div
            ref={readerRef}
            onScroll={handleReaderScroll}
            className="p-3 sm:p-4 max-h-56 overflow-y-auto whitespace-pre-wrap text-[11px] sm:text-xs text-slate-700 leading-relaxed font-sans"
          >
            {activeDoc.content}
          </div>

          <div className="px-3 py-2 sm:px-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 text-[10px]">
            <span className={scrolledDocs[activeDoc.id] ? 'text-emerald-700 font-bold' : 'text-amber-700 font-semibold'}>
              {scrolledDocs[activeDoc.id]
                ? `✓ End of "${activeDoc.title}" reached.`
                : 'Scroll to the end of this document to unlock acceptance.'}
            </span>
            {!allScrolled && docs.findIndex((d) => d.id === activeDoc.id) < docs.length - 1 && (
              <button
                type="button"
                onClick={() => {
                  const idx = docs.findIndex((d) => d.id === activeDoc.id);
                  const nextDoc = docs[idx + 1] || docs[0];
                  if (nextDoc) setActiveDocId(nextDoc.id);
                }}
                className="text-blue-600 font-bold hover:underline cursor-pointer shrink-0"
              >
                Next Document →
              </button>
            )}
          </div>
        </div>
      )}

      {/* Explicit Mandatory Contractual Acceptance Checkbox (Never preselected) */}
      <label
        className={`flex items-start gap-2.5 p-3 rounded-xl border transition ${
          allScrolled
            ? 'bg-white border-slate-300 cursor-pointer'
            : 'bg-slate-100 border-slate-200 opacity-70 cursor-not-allowed'
        }`}
      >
        <input
          type="checkbox"
          disabled={!allScrolled}
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
        />
        <span className="text-[11px] sm:text-xs text-slate-800 font-medium leading-relaxed">
          {consentWording}
        </span>
      </label>

      {/* Accessible Privacy Policy & Privacy Acknowledgement (not bundled into contractual acceptance) */}
      {!privacyIncludedAsRequired && privacyDoc && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold text-slate-800">
              <Lock size={13} className="text-emerald-600 shrink-0" />
              <span>Privacy Notice &amp; Acknowledgement</span>
              <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10px] text-slate-600">
                v{privacyDoc.version}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPrivacyOpen((v) => !v)}
                className="text-blue-600 font-bold hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{privacyOpen ? 'Hide Privacy Policy' : 'Read Privacy Policy'}</span>
                {privacyOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
              <Link
                to="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-600 font-semibold hover:text-slate-900 inline-flex items-center gap-1"
              >
                <span>Full Page</span>
                <ExternalLink size={11} />
              </Link>
            </div>
          </div>

          <p className="text-slate-600 leading-relaxed">
            Personal and business data is processed as described in our{' '}
            <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="text-blue-600 font-semibold hover:underline">
              Privacy Policy
            </Link>
            . By continuing, you acknowledge notice of and access to the Privacy Policy (separate from contractual Terms).
          </p>

          {privacyOpen && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 max-h-44 overflow-y-auto whitespace-pre-wrap text-[11px] text-slate-700 leading-relaxed font-sans">
              {privacyDoc.content}
            </div>
          )}
        </div>
      )}

      {/* Contextual Links to All Maintained Legal Policies */}
      {scope !== 'reacceptance' && (
        <div className="pt-0.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
          <Link to="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-slate-800 hover:underline">
            Terms of Service
          </Link>
          <span>&bull;</span>
          <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-slate-800 hover:underline">
            Privacy Policy
          </Link>
          <span>&bull;</span>
          <Link to="/subscription-billing-policy" target="_blank" rel="noopener noreferrer" className="hover:text-slate-800 hover:underline">
            Billing Policy
          </Link>
          <span>&bull;</span>
          <Link to="/refund-cancellation-policy" target="_blank" rel="noopener noreferrer" className="hover:text-slate-800 hover:underline">
            Refund &amp; Cancellation
          </Link>
          <span>&bull;</span>
          <Link to="/lifetime-licence" target="_blank" rel="noopener noreferrer" className="hover:text-slate-800 hover:underline">
            Lifetime Licence
          </Link>
        </div>
      )}
    </div>
  );
}
