import { ShieldCheck, ArrowLeft } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

export default function PrivacyPolicy() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <div className="bg-[#004bb4] text-white p-4 flex items-center gap-3 shadow">
        <button onClick={() => navigate(-1)} className="hover:bg-white/20 p-1.5 rounded-lg transition" aria-label="Go back">
          <ArrowLeft size={20} />
        </button>
        <div>
          <h1 className="font-bold text-lg leading-tight">Privacy Policy</h1>
          <p className="text-blue-200 text-xs">MsikaFlo — Indelible Technologies</p>
        </div>
      </div>
      <div className="max-w-2xl mx-auto p-6 flex-1 w-full">
        <div className="bg-white rounded-2xl shadow-sm border p-8 space-y-6 text-gray-700 text-sm leading-relaxed">
          <div className="flex items-center gap-3 mb-2">
            <ShieldCheck className="text-[#004bb4]" size={28} />
            <div>
              <h2 className="font-bold text-gray-900 text-base">Privacy &amp; Data Protection Policy</h2>
              <p className="text-gray-400 text-xs">Last updated: December 2026 • Jurisdiction: Republic of Malawi</p>
            </div>
          </div>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">1. Scope &amp; Commitment</h3>
            <p>
              Indelible Technologies is committed to safeguarding the privacy and tenant isolation of all operational records managed through the MsikaFlo SaaS platform. This Privacy Policy explains how business workspace data and storefront customer order details are processed, stored, and protected.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">2. Information We Collect &amp; Process</h3>
            <p>MsikaFlo collects only data necessary for multi-tenant POS, inventory, billing, and storefront services:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1 text-gray-600">
              <li><strong>User Identity &amp; Credentials:</strong> Email addresses, display names, roles, branch assignments, Firebase Authentication tokens, and optional WebAuthn passkey credentials.</li>
              <li><strong>Commercial &amp; Tax Records:</strong> Sales receipts, credit ledgers, payment channels (Cash, Airtel Money, Mpamba, NBS, NBM), MRA tax payment logs, and subscription payment proofs.</li>
              <li><strong>Public Storefront Customer Data:</strong> When customers submit orders on a merchant&apos;s public WhatsApp storefront, customer name, phone number, delivery address, and order notes are collected on behalf of that merchant.</li>
              <li><strong>Human Resource &amp; Payroll Records:</strong> Employee profiles, compensation history, salary advances, and payslips restricted to authorized tenant administrators.</li>
              <li><strong>Device &amp; Offline Caches:</strong> Tenant-scoped local caches, offline sales queues, and Firebase Cloud Messaging (FCM) push tokens.</li>
            </ul>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">3. Multi-Tenant Isolation &amp; Security Architecture</h3>
            <p>
              Every business workspace operates in a logically isolated tenant namespace in Google Cloud Firestore, Firebase Storage, and Cloudflare R2 media storage with strict role and tenant claim enforcement. All network traffic uses TLS encryption, and offline terminal credential caches use salted SHA-256 verification alongside signed offline subscription leases.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">4. Third-Party Infrastructure &amp; Non-Disclosure</h3>
            <p>
              Indelible Technologies never sells or rents business or customer records to advertisers or data brokers. Data processing is strictly limited to cloud infrastructure providers (Google Cloud / Firebase and Cloudflare) required to operate the MsikaFlo service.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">5. Backups, Retention &amp; Administrative Control</h3>
            <p>
              Authorized tenant administrators may export complete JSON workspace backups, update product catalogs, manage staff access, or request workspace archival at any time. Soft-deleted workspaces held in Trash can be restored or permanently purged by authorized administration.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">6. Contact & Data Protection Officer</h3>
            <p>
              If you have inquiries, audit requests, or concerns regarding the processing of data within MsikaFlo, contact our team at{' '}
              <a href="mailto:indelibletechnologiesmw@gmail.com" className="text-[#004bb4] font-semibold hover:underline">
                indelibletechnologiesmw@gmail.com
              </a>.
            </p>
          </section>
        </div>
      </div>
      <footer className="text-center text-xs text-gray-500 py-5 px-4 space-y-1.5">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 font-medium text-gray-600">
          <Link to="/terms" className="hover:text-gray-900 hover:underline">Terms of Service</Link>
          <span>&bull;</span>
          <Link to="/privacy" className="text-[#004bb4] font-semibold hover:underline">Privacy Policy</Link>
          <span>&bull;</span>
          <Link to="/subscription-billing-policy" className="hover:text-gray-900 hover:underline">Subscription &amp; Billing</Link>
          <span>&bull;</span>
          <Link to="/refund-cancellation-policy" className="hover:text-gray-900 hover:underline">Refund &amp; Cancellation</Link>
          <span>&bull;</span>
          <Link to="/lifetime-licence" className="hover:text-gray-900 hover:underline">Lifetime Licence</Link>
        </div>
        <div className="text-gray-400">MsikaFlo · Powered by Indelible Technologies</div>
      </footer>
    </div>
  );
}
