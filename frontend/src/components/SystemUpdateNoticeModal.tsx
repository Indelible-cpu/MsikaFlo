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

  const localScheduledTime = notice.scheduledStartAt
    ? new Date(notice.scheduledStartAt).toLocaleString()
    : notice.scheduledTimeLabel;

  return (
    <div
      className="fixed inset-0 z-[9996] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sys-update-notice-title"
    >
      <div
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-xl w-full overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`p-5 sm:p-6 text-white relative shrink-0 ${
            notice.severity === 'CRITICAL'
              ? 'bg-gradient-to-br from-rose-800 via-red-700 to-slate-900'
              : isContinueNormally
                ? 'bg-gradient-to-br from-blue-800 via-indigo-700 to-slate-900'
                : 'bg-gradient-to-br from-amber-700 via-orange-700 to-slate-900'
          }`}
        >
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Megaphone size={24} className="text-white" />
            </div>
            <div className="min-w-0">
              <span className="inline-block px-2.5 py-0.5 rounded-full bg-white/15 text-[10px] font-black uppercase tracking-wider mb-1.5">
                Scheduled System Update • Indelible Technologies
              </span>
              <h2 id="sys-update-notice-title" className="text-lg sm:text-xl font-black leading-snug">
                {notice.title}
              </h2>
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
          {isContinueNormally ? (
            <div className="p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-300 text-emerald-950 flex items-start gap-3">
              <ShieldCheck size={22} className="text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-black text-xs sm:text-sm text-emerald-900">
                  Safe to Keep Working — Continue Using MsikaFlo Normally
                </div>
                <p className="text-xs text-emerald-800 mt-1 leading-relaxed">
                  {notice.usabilityGuidance ||
                    'You can continue recording sales, expenses, and inventory normally during this update. Do not stop serving customers — your records remain protected.'}
                </p>
              </div>
            </div>
          ) : isBriefPause ? (
            <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 flex items-start gap-3">
              <AlertTriangle size={22} className="text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-black text-xs sm:text-sm text-amber-900">
                  Brief Reconnection Possible — Offline POS Mode Remains Active
                </div>
                <p className="text-xs text-amber-900 mt-1 leading-relaxed">
                  {notice.usabilityGuidance}
                </p>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-950 flex items-start gap-3">
              <AlertTriangle size={22} className="text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-black text-xs sm:text-sm text-rose-900">
                  Scheduled Maintenance Pause Advisory
                </div>
                <p className="text-xs text-rose-900 mt-1 leading-relaxed">
                  {notice.usabilityGuidance}
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <CalendarClock size={13} className="text-blue-600" />
                <span>Scheduled Start Time</span>
              </div>
              <div className="text-xs sm:text-sm font-black text-slate-900 mt-1">
                {localScheduledTime}
              </div>
              {notice.scheduledTimeLabel && (
                <div className="text-[11px] text-slate-500 mt-0.5">{notice.scheduledTimeLabel}</div>
              )}
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <Clock size={13} className="text-blue-600" />
                <span>Estimated Duration</span>
              </div>
              <div className="text-xs sm:text-sm font-black text-slate-900 mt-1">
                {notice.durationLabel || `${notice.durationMinutes || 15} minutes`}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {isContinueNormally ? 'Zero customer downtime expected' : 'Temporary activity window'}
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
            {notice.message}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <span className="text-[11px] text-slate-500">
              Clicking dismiss records that you have read this update notice.
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDismiss()}
              className={`px-6 py-3 rounded-xl font-black text-xs sm:text-sm text-white inline-flex items-center justify-center gap-2 shadow-md cursor-pointer transition disabled:opacity-60 ${
                isContinueNormally
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              <CheckCircle2 size={16} />
              <span>{busy ? 'Recording...' : "Dismiss (I've Read This)"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
