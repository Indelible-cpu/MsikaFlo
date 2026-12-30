import { useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, Megaphone, ShieldCheck } from 'lucide-react';

export type SystemUpdateUsabilityMode = 'CONTINUE_NORMALLY' | 'BRIEF_PAUSE' | 'MAINTENANCE_WINDOW';
export type SystemUpdateSeverity = 'INFO' | 'MAINTENANCE' | 'CRITICAL';

export interface SystemUpdateNoticeItem {
  id: string;
  title: string;
  message: string;
  scheduledStartAt: number;
  scheduledTimeLabel: string;
  durationMinutes: number;
  durationLabel: string;
  usabilityMode: SystemUpdateUsabilityMode;
  canContinueUsing: boolean;
  usabilityGuidance: string;
  severity: SystemUpdateSeverity;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  publishedBy?: string;
  createdAt: number;
}

interface SystemUpdateNoticeModalProps {
  notice: SystemUpdateNoticeItem;
  onAcknowledge: () => Promise<void> | void;
}

export default function SystemUpdateNoticeModal({
  notice,
  onAcknowledge,
}: SystemUpdateNoticeModalProps) {
  const [busy, setBusy] = useState(false);

  const isContinueNormally =
    notice.usabilityMode === 'CONTINUE_NORMALLY' || notice.canContinueUsing === true;
  const isBriefPause = notice.usabilityMode === 'BRIEF_PAUSE';

  const handleDismiss = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onAcknowledge();
    } finally {
      setBusy(false);
    }
  };

  // Prefer the publisher-provided label: it already includes the intended
  // timezone and avoids showing the same date/time twice.
  const scheduledTime =
    notice.scheduledTimeLabel ||
    (notice.scheduledStartAt ? new Date(notice.scheduledStartAt).toLocaleString() : '');

  const duration =
    notice.durationLabel || `${notice.durationMinutes || 15} minutes`;

  return (
    <div
      className="fixed inset-0 z-[9996] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sys-update-notice-title"
    >
      <div
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden my-auto max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`px-5 py-4 sm:px-6 sm:py-5 text-white relative shrink-0 ${
            notice.severity === 'CRITICAL'
              ? 'bg-gradient-to-br from-rose-800 via-red-700 to-slate-900'
              : isContinueNormally
                ? 'bg-gradient-to-br from-blue-800 via-indigo-700 to-slate-900'
                : 'bg-gradient-to-br from-amber-700 via-orange-700 to-slate-900'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Megaphone size={22} className="text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-white/80 mb-1">
                System update • Indelible Technologies
              </div>
              <h2 id="sys-update-notice-title" className="text-lg sm:text-xl font-bold leading-snug">
                {notice.title}
              </h2>
            </div>
          </div>
        </div>

        <div className="px-4 py-4 sm:px-5 sm:py-5 overflow-y-auto space-y-3">
          {isContinueNormally ? (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 flex items-start gap-2.5">
              <ShieldCheck size={21} className="text-emerald-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-bold text-sm text-emerald-900">
                  You can keep working
                </div>
                <p className="text-sm text-emerald-800 mt-0.5 leading-relaxed">
                  {notice.usabilityGuidance ||
                    'Continue using MsikaFlo normally during this update.'}
                </p>
              </div>
            </div>
          ) : isBriefPause ? (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 flex items-start gap-2.5">
              <AlertTriangle size={21} className="text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-bold text-sm text-amber-900">
                  A brief reconnection may be needed
                </div>
                <p className="text-sm text-amber-900 mt-0.5 leading-relaxed">
                  {notice.usabilityGuidance}
                </p>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 flex items-start gap-2.5">
              <AlertTriangle size={21} className="text-rose-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-bold text-sm text-rose-900">
                  Temporary service interruption expected
                </div>
                <p className="text-sm text-rose-900 mt-0.5 leading-relaxed">
                  {notice.usabilityGuidance}
                </p>
              </div>
            </div>
          )}

          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <CalendarClock size={13} className="text-blue-600" />
                <span>Scheduled for</span>
              </div>
              <div className="text-sm font-bold text-slate-900 mt-1">
                {scheduledTime || 'Time to be confirmed'}
              </div>
            </div>
            <div className="shrink-0">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <Clock size={13} className="text-blue-600" />
                <span>Duration</span>
              </div>
              <div className="text-sm font-bold text-slate-900 mt-1">{duration}</div>
            </div>
          </div>

          {notice.message?.trim() && (
            <p className="text-sm text-slate-700 leading-relaxed px-0.5">
              {notice.message}
            </p>
          )}

          <div className="pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDismiss()}
              className={`w-full px-5 py-3 rounded-xl font-bold text-sm text-white inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition disabled:opacity-60 ${
                isContinueNormally
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              <CheckCircle2 size={17} />
              <span>{busy ? 'Saving…' : 'Got it'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
