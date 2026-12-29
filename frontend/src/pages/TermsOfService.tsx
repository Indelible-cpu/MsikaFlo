import { ShieldCheck, ArrowLeft } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

export default function TermsOfService() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <div className="bg-[#004bb4] text-white p-4 flex items-center gap-3 shadow">
        <button onClick={() => navigate(-1)} className="hover:bg-white/20 p-1.5 rounded-lg transition" aria-label="Go back">
          <ArrowLeft size={20} />
        </button>
        <div>
          <h1 className="font-bold text-lg leading-tight">Terms of Service</h1>
          <p className="text-blue-200 text-xs">MsikaFlo — Indelible Technologies</p>
        </div>
      </div>
      <div className="max-w-2xl mx-auto p-6 flex-1 w-full">
        <div className="bg-white rounded-2xl shadow-sm border p-8 space-y-6 text-gray-700 text-sm leading-relaxed">
          <div className="flex items-center gap-3 mb-2">
            <ShieldCheck className="text-[#004bb4]" size={28} />
            <div>
              <h2 className="font-bold text-gray-900 text-base">Terms of Service &amp; Usage Agreement</h2>
              <p className="text-gray-400 text-xs">Last updated: December 2026 • Jurisdiction: Republic of Malawi</p>
            </div>
          </div>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">1. Acceptance of Terms</h3>
            <p>
              By registering a workspace, accessing, installing, or using the MsikaFlo multi-tenant Point of Sale (POS), inventory, and storefront platform operated by Indelible Technologies, you agree to be bound by these Terms of Service. If you do not agree with any part of these terms, you must not use or access this platform.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">2. Subscriptions, 14-Day Trial &amp; Grace Period</h3>
            <p>
              New business workspaces receive a 14-day free trial upon registration with no upfront payment required. Upon trial expiration, workspaces enter locked status until a paid monthly or annual subscription plan (Basic, Professional, or Enterprise) is activated. Active paid subscriptions include a 5-day grace period after renewal due dates before workspace access is suspended.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">3. Billing Verification, Refunds &amp; Cancellation</h3>
            <p>
              Subscription payments submitted through Airtel Money, TNM Mpamba, NBS Bank, National Bank of Malawi (NBM), or supported payment gateways are verified against submitted transaction references before renewal credits are applied. Duplicate or fraudulent payment references are rejected. Subscription fees paid for activated billing periods are non-refundable except where duplicate charges are verified by Indelible Technologies support. Administrators may cancel renewal or export a full JSON business backup at any time.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">4. Authorized Business Use &amp; Role-Based Access</h3>
            <p>
              MsikaFlo is provided exclusively for lawful business operations, including POS sales, stock control, expense tracking, payroll, credit ledgers, and public WhatsApp storefront commerce. Access is partitioned per business tenant and role level (Admin, Manager, Cashier). Subscribers are responsible for managing staff accounts and maintaining credential confidentiality.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">5. Offline-First Operations &amp; Data Synchronization</h3>
            <p>
              MsikaFlo supports offline-first POS sales queued locally until connectivity returns. Users must reconnect within lease windows to synchronize queued transactions and must verify terminal clock accuracy. Indelible Technologies is not responsible for unreconciled offline records resulting from clearing browser storage before cloud sync completes.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">6. Data Ownership, Backups &amp; Trash Retention</h3>
            <p>
              All proprietary business records recorded within your MsikaFlo workspace remain the exclusive property of the subscribing business organization. Workspaces moved to Trash by platform administration remain recoverable for a limited retention period before permanent purge, after which records cannot be recovered unless restored from an exported JSON backup. Indelible Technologies retains all intellectual property rights over the MsikaFlo software, architecture, and branding.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-gray-800 mb-2">7. System Availability &amp; Support</h3>
            <p>
              For billing assistance, data restoration, or technical support regarding MsikaFlo, contact Indelible Technologies at{' '}
              <a href="mailto:indelibletechnologiesmw@gmail.com" className="text-[#004bb4] font-semibold hover:underline">
                indelibletechnologiesmw@gmail.com
              </a>.
            </p>
          </section>
        </div>
      </div>
      <footer className="text-center text-xs text-gray-500 py-5 px-4 space-y-1.5">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 font-medium text-gray-600">
          <Link to="/terms" className="text-[#004bb4] font-semibold hover:underline">Terms of Service</Link>
          <span>&bull;</span>
          <Link to="/privacy" className="hover:text-gray-900 hover:underline">Privacy Policy</Link>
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
