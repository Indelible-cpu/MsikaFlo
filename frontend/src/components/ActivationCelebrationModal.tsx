import { Award, CheckCircle2, Sparkles, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { CustomerNotificationItem } from '../store/notificationStore';

interface ActivationCelebrationModalProps {
  notification: CustomerNotificationItem;
  onContinue: () => Promise<void> | void;
}

export default function ActivationCelebrationModal({
  notification,
  onContinue,
}: ActivationCelebrationModalProps) {
  const navigate = useNavigate();
  const isLifetime =
    notification.type === 'LIFETIME_LICENCE_ACTIVATED' ||
    notification.planType === 'LIFETIME_LICENCE';

  const handleContinue = async () => {
    await onContinue();
    navigate('/', { replace: false });
  };

  return (
    <div
      className="fixed inset-0 z-[9995] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-xl w-full overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div
          className={`p-5 sm:p-6 text-white relative shrink-0 ${
            isLifetime
              ? 'bg-gradient-to-br from-emerald-900 via-teal-800 to-slate-900'
              : 'bg-gradient-to-br from-blue-800 via-indigo-700 to-slate-900'
          }`}
        >
          <button
            type="button"
            onClick={handleContinue}
            aria-label="Close"
            className="absolute top-4 right-4 p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X size={18} />
          </button>

          <div className="flex items-start gap-3.5 pr-8">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
                isLifetime
                  ? 'bg-emerald-400/20 border-emerald-300/40 text-emerald-200'
                  : 'bg-blue-400/20 border-blue-300/40 text-blue-100'
              }`}
            >
              {isLifetime ? <Award size={26} /> : <Sparkles size={25} />}
            </div>
            <div>
              <span className="inline-block px-2.5 py-0.5 rounded-full bg-white/15 text-[10px] font-black uppercase tracking-wider mb-1.5">
                {isLifetime ? 'Verified Permanent Licence' : 'Payment Verified & Active'}
              </span>
              <h2 className="text-lg sm:text-xl font-black leading-snug">{notification.title}</h2>
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed font-sans">
            {notification.message}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-1">
            <button
              type="button"
              onClick={async () => {
                await onContinue();
                navigate('/billing');
              }}
              className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
            >
              View My Plan &amp; Licence
            </button>
            <button
              type="button"
              onClick={handleContinue}
              className={`px-6 py-3 rounded-xl font-black text-xs sm:text-sm text-white inline-flex items-center justify-center gap-2 shadow-md cursor-pointer transition ${
                isLifetime
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              <CheckCircle2 size={16} />
              <span>Continue to MsikaFlo</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
