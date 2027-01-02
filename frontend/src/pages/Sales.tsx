import { useState, useMemo } from 'react';
import {
  Search, Filter, ChevronLeft, ChevronRight, Eye, MoreVertical,
  Ban, RefreshCcw, Download, CheckCircle2, Clock, X, FileText, Undo2,
  ShoppingBag, Banknote, WifiOff, Wifi, ArrowUpDown, CalendarRange, Trash2,
  CloudUpload, AlertTriangle,
} from 'lucide-react';
import { useSaleStore, type SaleRecord } from '../store/dataStore';
import { useAuthStore } from '../store/authStore';
import { useAuditStore } from '../store/auditStore';
import { useSyncEngine } from '../hooks/useSyncEngine';
import {
  getOfflineStockConflicts,
  dismissOfflineStockConflict,
  type OfflineStockConflict,
} from '../store/syncQueueStore';
import ReceiptPreviewModal from '../components/ReceiptPreviewModal';
import { toast } from 'sonner';
import { useSettingsStore } from '../store/settingsStore';
import { normalizeSellingMode } from '../utils/wholesaleUtils';

const PAGE_SIZE = 15;

// Labels used to DISPLAY payment method names — covers current keys and legacy keys
const PAYMENT_LABELS: Record<string, string> = {
  CASH:          'Cash',
  CREDIT:        'Credit',
  MOMO_AIRTEL:   'Airtel Money',
  MOMO_MPAMBA:   'TNM Mpamba',
  BANK_NBS:      'Bank (NBS)',
  BANK_NBM:      'Bank (NBM)',
  // legacy keys — kept so older records still display correctly
  BANK_TRANSFER: 'Bank Transfer',
  POS_TERMINAL:  'Card / POS',
  SPLIT:         'Split',
};

// Options shown in the payment filter dropdown (current keys only — no duplicates)
const PAYMENT_FILTER_OPTIONS = [
  { value: 'CASH',        label: 'Cash' },
  { value: 'MOMO_AIRTEL', label: 'Airtel Money' },
  { value: 'MOMO_MPAMBA', label: 'TNM Mpamba' },
  { value: 'BANK_NBS',    label: 'Bank (NBS)' },
  { value: 'BANK_NBM',    label: 'Bank (NBM)' },
  { value: 'CREDIT',      label: 'Credit' },
];

const PAYMENT_COLORS: Record<string, string> = {
  CASH:          'bg-green-100 text-green-700 border border-green-200',
  CREDIT:        'bg-amber-100 text-amber-800 border border-amber-300',
  MOMO_AIRTEL:   'bg-red-100 text-red-700 border border-red-200',
  MOMO_MPAMBA:   'bg-emerald-100 text-emerald-700 border border-emerald-200',
  BANK_NBS:      'bg-blue-100 text-blue-700 border border-blue-200',
  BANK_NBM:      'bg-indigo-100 text-indigo-700 border border-indigo-200',
  // legacy keys
  BANK_TRANSFER: 'bg-blue-100 text-blue-700 border border-blue-200',
  POS_TERMINAL:  'bg-purple-100 text-purple-700 border border-purple-200',
  SPLIT:         'bg-purple-100 text-purple-700 border border-purple-200',
};

const STATUS_CONFIG = {
  completed: { label: 'Completed', icon: CheckCircle2, cls: 'bg-green-50 text-green-700 border border-green-200' },
  refunded: { label: 'Refunded', icon: RefreshCcw, cls: 'bg-amber-50 text-amber-700 border border-amber-200' },
  voided: { label: 'Voided', icon: Ban, cls: 'bg-red-50 text-red-600 border border-red-200' },
};

// ─── Sale Detail Modal ─────────────────────────────────────────────────────────
function SaleDetailModal({ sale, onClose, isAdmin, onUpdateStatus, onViewReceipt }: {
  sale: SaleRecord;
  onClose: () => void;
  isAdmin: boolean;
  onUpdateStatus: (id: string, status: 'completed' | 'refunded' | 'voided') => void;
  onViewReceipt: () => void;
}) {
  const settings = useSettingsStore();
  const [confirmAction, setConfirmAction] = useState<'refunded' | 'voided' | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);

  const handleRetrySync = async () => {
    if (retryingSync) return;
    setRetryingSync(true);
    try {
      const { saveSaleToOfflineBackup, useSyncQueueStore } = await import('../store/syncQueueStore');
      saveSaleToOfflineBackup(sale.id, sale);
      const res = await useSyncQueueStore.getState().syncSaleNowWithResult(sale.id, { archiveOnReject: true });
      if (res.success) {
        toast.success(`Sale ${sale.invoiceNumber} synced to cloud.`);
        onClose();
      } else {
        toast.error(res.error || 'Could not sync sale yet. It remains saved locally.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Retry failed.');
    } finally {
      setRetryingSync(false);
    }
  };

  const profit = (sale as any).profit !== undefined
    ? (sale as any).profit
    : sale.items.reduce((sum, item) => {
        const itemRevenue = item.quantity * item.unitPrice;
        const itemCost = (item.costPrice || 0) * item.quantity;
        return sum + (itemRevenue - itemCost);
      }, 0) - (sale.discount || 0);

  const handleConfirm = () => {
    if (!confirmAction) return;
    onUpdateStatus(sale.id, confirmAction);
    toast.success(`Sale ${sale.invoiceNumber} has been ${confirmAction}.`);
    setConfirmAction(null);
    onClose();
  };

  const saleStatus = ((sale.status || 'completed').toLowerCase() as keyof typeof STATUS_CONFIG);
  const StatusCfg = STATUS_CONFIG[saleStatus] || STATUS_CONFIG.completed;

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-white dark:bg-zinc-900 text-gray-900 dark:text-gray-100 w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden border border-gray-200 dark:border-zinc-800" onMouseDown={e => e.stopPropagation()}>
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-600 to-blue-800 text-white p-5 flex justify-between items-start">
          <div>
            <div className="text-xs text-blue-200 mb-1">Invoice Number</div>
            <h2 className="text-2xl font-bold font-mono">{sale.invoiceNumber}</h2>
            <div className="text-blue-200 text-sm mt-1">{sale.date} at {sale.time} &bull; {sale.cashier}</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onViewReceipt}
              className="flex items-center gap-1.5 px-3 py-1 bg-white/15 hover:bg-white/25 text-white rounded-full text-xs font-semibold transition border border-white/20"
            >
              <FileText size={13} /> View Receipt / Invoice
            </button>
            <span className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 ${StatusCfg.cls} bg-white dark:bg-zinc-800`}>
              <StatusCfg.icon size={12} /> {StatusCfg.label}
            </span>
            <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${normalizeSellingMode(sale.sellingMode) === 'WHOLESALE' ? 'bg-indigo-100 text-indigo-800' : 'bg-blue-100 text-blue-800'}`}>
              {normalizeSellingMode(sale.sellingMode) === 'WHOLESALE' ? 'Wholesale' : 'Retail'}
            </span>
            <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/20 transition"><X size={18} /></button>
          </div>
        </div>

        <div className="p-4 sm:p-6 max-h-[70vh] overflow-y-auto space-y-5">
          {/* Items Table */}
          <div>
            <h3 className="font-bold text-gray-700 dark:text-gray-200 mb-3 flex items-center gap-2"><ShoppingBag size={16} /> Items Sold</h3>
            <div className="border border-gray-200 dark:border-zinc-800 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-zinc-800 border-b border-gray-200 dark:border-zinc-700">
                  <tr>
                    <th className="text-left p-3 text-gray-600 dark:text-gray-300 font-semibold">Item</th>
                    <th className="text-center p-3 text-gray-600 dark:text-gray-300 font-semibold">Qty</th>
                    <th className="text-right p-3 text-gray-600 dark:text-gray-300 font-semibold">Unit Price</th>
                    <th className="text-right p-3 text-gray-600 dark:text-gray-300 font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                  {sale.items.map((item, i) => (
                    <tr key={i} className="hover:bg-gray-50 dark:hover:bg-zinc-800/50">
                      <td className="p-3 font-medium text-gray-900 dark:text-gray-100">{item.name}</td>
                      <td className="p-3 text-center text-gray-700 dark:text-gray-300">{item.quantity}</td>
                      <td className="p-3 text-right text-gray-700 dark:text-gray-300">{settings.currency} {item.unitPrice.toLocaleString()}</td>
                      <td className="p-3 text-right font-semibold text-gray-900 dark:text-gray-100">{settings.currency} {(item.quantity * item.unitPrice).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Payment Breakdown & Profit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-gray-50 dark:bg-zinc-800/60 border border-gray-200 dark:border-zinc-700 rounded-xl p-4 space-y-2 text-sm">
              <h3 className="font-bold text-gray-800 dark:text-gray-200 mb-3">Payment Breakdown</h3>
              <div className="flex justify-between text-gray-600 dark:text-gray-300"><span>Subtotal</span><span>{settings.currency} {sale.subtotal.toLocaleString()}</span></div>
              {sale.discount > 0 && <div className="flex justify-between text-red-500 font-semibold"><span>Discount</span><span>-{settings.currency} {sale.discount.toLocaleString()}</span></div>}
              {sale.taxAmount > 0 && <div className="flex justify-between text-gray-600 dark:text-gray-300"><span>{sale.taxName || 'Tax'} ({sale.taxType === 'INCLUSIVE' ? 'incl.' : 'excl.'})</span><span>{settings.currency} {sale.taxAmount.toFixed(2)}</span></div>}
              <div className="flex justify-between font-bold text-gray-900 dark:text-gray-100 pt-2 border-t border-gray-200 dark:border-zinc-700 text-base"><span>Total</span><span>{settings.currency} {sale.total.toLocaleString()}</span></div>
              <div className="flex justify-between text-green-600 dark:text-green-400 font-semibold pt-1"><span>Amount Paid</span><span>{settings.currency} {sale.amountPaid.toLocaleString()}</span></div>
              {sale.paymentMethod === 'CASH' && sale.amountPaid > sale.total && (
                <div className="flex justify-between text-blue-600 dark:text-blue-400 font-semibold"><span>Change</span><span>{settings.currency} {(sale.amountPaid - sale.total).toLocaleString()}</span></div>
              )}
            </div>
            {isAdmin && (
              <div className="bg-gradient-to-br from-emerald-50 to-green-50 dark:from-emerald-950/40 dark:to-green-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 flex flex-col justify-center">
                <div className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold uppercase tracking-wider mb-1">Estimated Profit</div>
                <div className={`text-3xl font-extrabold ${profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-500'}`}>
                  {settings.currency} {profit.toLocaleString()}
                </div>
                {profit <= 0 && <div className="text-xs text-red-500 mt-1">Cost prices not set — profit may be inaccurate.</div>}
              </div>
            )}
          </div>

          {/* Customer info if credit */}
          {(sale.isCredit || sale.paymentMethod === 'CREDIT' || sale.customerName) && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-gray-900 dark:text-gray-100 rounded-xl p-4 text-sm space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-bold text-amber-800 dark:text-amber-400">Credit Customer Account</div>
                  <div className="text-gray-700 dark:text-gray-300 font-medium">
                    {sale.customerName || 'Customer'} {sale.customerPhone ? `• ${sale.customerPhone}` : ''}
                  </div>
                  {sale.dueDate && (
                    <div className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">Due Date: {sale.dueDate}</div>
                  )}
                </div>
                {(() => {
                  const repList = Array.isArray(sale.repayments) ? sale.repayments : [];
                  const repSum = repList.reduce((acc: number, r: any) => acc + (Number(r.amount) || 0), 0);
                  const initialDeposit = Number(sale.amountPaid) || 0;
                  // Use repayments array as authoritative source; fallback creditPaid minus initialDeposit for legacy records
                  const subsequentPaid = Array.isArray(sale.repayments)
                    ? repSum
                    : Math.max(0, (Number(sale.creditPaid) || 0) - initialDeposit);
                  const totalPaid = Math.min(sale.total, initialDeposit + subsequentPaid);
                  const balance = Math.max(0, sale.total - totalPaid);
                  const isSettled = balance === 0 && sale.total > 0;
                  return (
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      isSettled ? 'bg-green-100 text-green-800 border border-green-200' :
                      totalPaid > 0 ? 'bg-blue-100 text-blue-800 border border-blue-200' :
                      'bg-amber-100 text-amber-800 border border-amber-200'
                    }`}>
                      {isSettled ? 'CREDIT: FULLY PAID' : totalPaid > 0 ? 'CREDIT: PARTIALLY PAID' : 'CREDIT: UNPAID'}
                    </span>
                  );
                })()}
              </div>

              {/* Settlement summary */}
              {(() => {
                const repList = Array.isArray(sale.repayments) ? sale.repayments : [];
                const repSum = repList.reduce((acc: number, r: any) => acc + (Number(r.amount) || 0), 0);
                const initialDeposit = Number(sale.amountPaid) || 0;
                const subsequentPaid = Array.isArray(sale.repayments)
                  ? repSum
                  : Math.max(0, (Number(sale.creditPaid) || 0) - initialDeposit);
                const totalPaid = Math.min(sale.total, initialDeposit + subsequentPaid);
                const balance = Math.max(0, sale.total - totalPaid);

                return (
                  <div className="border-t border-amber-200/70 dark:border-amber-800/70 pt-2 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-gray-500">Original Credit</div>
                      <div className="font-mono font-bold">{settings.currency} {sale.total.toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-gray-500">Total Settled</div>
                      <div className="font-mono font-bold text-green-600 dark:text-green-400">{settings.currency} {totalPaid.toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-gray-500">Remaining Due</div>
                      <div className={`font-mono font-bold ${balance > 0 ? 'text-red-600' : 'text-green-600'}`}>
                        {settings.currency} {balance.toLocaleString()}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Repayments History Breakdown */}
              {Array.isArray(sale.repayments) && sale.repayments.length > 0 && (
                <div className="border-t border-amber-200/70 dark:border-amber-800/70 pt-2">
                  <div className="font-semibold text-xs text-amber-900 dark:text-amber-300 mb-1.5">Recorded Payments:</div>
                  <div className="space-y-1 bg-white/70 dark:bg-zinc-800/70 rounded-lg p-2 text-xs">
                    {sale.amountPaid > 0 && (
                      <div className="flex justify-between items-center text-gray-600 dark:text-gray-300 py-0.5 border-b border-gray-100 dark:border-zinc-700">
                        <span>Initial deposit ({sale.date})</span>
                        <span className="font-mono font-bold text-green-600">{settings.currency} {sale.amountPaid.toLocaleString()}</span>
                      </div>
                    )}
                    {sale.repayments.map((rep, idx) => (
                      <div key={idx} className="flex justify-between items-center text-gray-600 dark:text-gray-300 py-0.5">
                        <span className="flex items-center gap-1.5">
                          <span className="font-medium">Repayment #{idx + 1}</span>
                          <span className="text-[10px] text-gray-400">({rep.method || 'CASH'}{rep.cashier ? ` by ${rep.cashier}` : ''})</span>
                          <span className="text-[10px] text-gray-400">&bull; {rep.date ? new Date(rep.date).toLocaleDateString('en-GB') : ''}</span>
                        </span>
                        <span className="font-mono font-bold text-green-600">{settings.currency} {Number(rep.amount).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Sync status */}
          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
            {sale.syncStatus === 'synced' ? (
              <span className="text-green-600 dark:text-green-400 flex items-center gap-1.5"><Wifi size={14} className="text-green-500 shrink-0" /> Confirmed synced to cloud database</span>
            ) : sale.syncStatus === 'conflict' ? (
              <>
                <span className="text-red-600 dark:text-red-400 flex items-center gap-1.5"><WifiOff size={14} className="text-red-500 shrink-0" /> Cloud sync rejected or conflicted — saved locally only</span>
                <button
                  type="button"
                  onClick={handleRetrySync}
                  disabled={retryingSync}
                  className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <CloudUpload size={12} /> {retryingSync ? 'Syncing...' : 'Retry Sync'}
                </button>
              </>
            ) : (
              <>
                <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1.5 animate-pulse"><WifiOff size={14} className="text-amber-500 shrink-0" /> Saved locally on this device — awaiting cloud sync</span>
                <button
                  type="button"
                  onClick={handleRetrySync}
                  disabled={retryingSync}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <CloudUpload size={12} /> {retryingSync ? 'Syncing...' : 'Retry Sync'}
                </button>
              </>
            )}
          </div>

          {/* Actions for completed sales */}
          {isAdmin && (sale.status ?? 'completed') === 'completed' && !(sale as any).isRepaymentRecord && (
            <div>
              {confirmAction ? (
                <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-4">
                  <p className="font-semibold text-red-700 dark:text-red-300 mb-3">Are you sure you want to <strong className="capitalize">{confirmAction}</strong> this sale? This action will restore items back to inventory.</p>
                  <div className="flex gap-3">
                    <button onClick={handleConfirm} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-semibold text-sm transition shadow-sm">Yes, {confirmAction}</button>
                    <button onClick={() => setConfirmAction(null)} className="px-4 py-2 border border-gray-300 dark:border-zinc-700 rounded-lg font-semibold text-sm hover:bg-gray-100 dark:hover:bg-zinc-800 transition">Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-3">
                  <button onClick={() => setConfirmAction('refunded')} className="flex items-center gap-2 px-4 py-2 border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 rounded-xl text-sm font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/70 transition shadow-xs">
                    <RefreshCcw size={15} /> Process Refund
                  </button>
                  <button onClick={() => setConfirmAction('voided')} className="flex items-center gap-2 px-4 py-2 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-xl text-sm font-semibold hover:bg-red-100 dark:hover:bg-red-950/70 transition shadow-xs">
                    <Ban size={15} /> Void Sale
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Actions for voided or refunded sales — UNDO / RESTORE */}
          {isAdmin && (sale.status === 'voided' || sale.status === 'refunded') && !(sale as any).isRepaymentRecord && (
            <div>
              {confirmAction ? (
                <div className="bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-900 rounded-xl p-4">
                  <p className="font-semibold text-green-800 dark:text-green-300 mb-3">Restore this sale back to <strong>Completed</strong>? Stock will be re-deducted from inventory.</p>
                  <div className="flex gap-3">
                    <button onClick={() => { onUpdateStatus(sale.id, 'completed'); toast.success(`Sale ${sale.invoiceNumber} restored to completed.`); setConfirmAction(null); onClose(); }} className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg font-semibold text-sm transition shadow-sm">Yes, Restore Sale</button>
                    <button onClick={() => setConfirmAction(null)} className="px-4 py-2 border border-gray-300 dark:border-zinc-700 rounded-lg font-semibold text-sm hover:bg-gray-100 dark:hover:bg-zinc-800 transition">Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-3">
                  <button onClick={() => setConfirmAction('completed' as any)} className="flex items-center gap-2 px-4 py-2 border border-green-300 dark:border-green-800 text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/40 rounded-xl text-sm font-semibold hover:bg-green-100 dark:hover:bg-green-950/70 transition shadow-xs">
                    <Undo2 size={15} /> Restore Sale (Undo {sale.status === 'voided' ? 'Void' : 'Refund'})
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Main Sales Page ───────────────────────────────────────────────────────────
export default function Sales() {
  const { sales, isLoading, updateSaleStatus, deleteSale } = useSaleStore();
  const { pendingCount, isSyncing, syncAll } = useSyncEngine();
  const { addLog } = useAuditStore();
  const settings = useSettingsStore();
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';

  // Filters
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'RETAIL' | 'WHOLESALE'>('ALL');
  const [cashierFilter, setCashierFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);

  // Modals
  const [detailSale, setDetailSale] = useState<SaleRecord | null>(null);
  const [reprintSale, setReprintSale] = useState<SaleRecord | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [stockConflicts, setStockConflicts] = useState<OfflineStockConflict[]>(() => getOfflineStockConflicts());

  // Visible sales based on role, expanding credit repayments into pseudo-transactions
  const visibleSales = useMemo(() => {
    const base = isAdmin ? sales : sales.filter(s => s.cashier === user?.name);
    const expanded: any[] = [];

    base.forEach(s => {
      expanded.push(s);
      if ((s.paymentMethod === 'CREDIT' || s.isCredit) && (s as any).repayments) {
        (s as any).repayments.forEach((rep: any, idx: number) => {
           const [rDate, rTimeStr] = (rep.date || '').split('T');
           const rTime = rTimeStr ? rTimeStr.substring(0, 5) : s.time;
           expanded.push({
             ...s,
             id: `${s.id}-rep-${idx}`,
             invoiceNumber: `${s.invoiceNumber}-REP${idx+1}`,
             date: rDate || s.date,
             time: rTime,
             total: Number(rep.amount) || 0,
             amountPaid: Number(rep.amount) || 0,
             paymentMethod: rep.method || 'CASH',
             cashier: rep.cashier || s.cashier,
             items: [{
               name: `Credit Repayment (Inv: ${s.invoiceNumber})`,
               quantity: 1,
               unitPrice: Number(rep.amount) || 0,
               productId: 'REPAYMENT',
               isService: true
             }],
             isRepaymentRecord: true,
             status: 'completed',
           });
        });
      }
    });
    return expanded;
  }, [sales, isAdmin, user?.name]);

  const cashiers = useMemo(() => ['ALL', ...Array.from(new Set(visibleSales.map(s => s.cashier).filter(Boolean)))], [visibleSales]);
  const hasWholesaleActivity = useMemo(
    () => settings.wholesaleEnabled === true || visibleSales.some((s) => normalizeSellingMode(s.sellingMode) === 'WHOLESALE'),
    [settings.wholesaleEnabled, visibleSales],
  );

  const filtered = useMemo(() => {
    let result = [...visibleSales];

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(s =>
        s.invoiceNumber.toLowerCase().includes(q) ||
        (s.customerName?.toLowerCase().includes(q)) ||
        (s.cashier?.toLowerCase().includes(q))
      );
    }
    if (dateFrom) result = result.filter(s => s.date >= dateFrom);
    if (dateTo) result = result.filter(s => s.date <= dateTo);
    if (paymentFilter !== 'ALL') result = result.filter(s => s.paymentMethod === paymentFilter);
    if (modeFilter !== 'ALL') result = result.filter(s => normalizeSellingMode(s.sellingMode) === modeFilter);
    if (cashierFilter !== 'ALL') result = result.filter(s => s.cashier === cashierFilter);
    if (statusFilter !== 'ALL') result = result.filter(s => (s.status || 'completed').toLowerCase() === statusFilter.toLowerCase());

    result.sort((a, b) => {
      const da = (typeof a.createdAt === 'number' && a.createdAt > 0)
        ? a.createdAt
        : (new Date(`${a.date}T${a.time || '00:00'}`).getTime() || 0);
      const db = (typeof b.createdAt === 'number' && b.createdAt > 0)
        ? b.createdAt
        : (new Date(`${b.date}T${b.time || '00:00'}`).getTime() || 0);
      return sortOrder === 'newest' ? db - da : da - db;
    });

    return result;
  }, [visibleSales, search, dateFrom, dateTo, paymentFilter, modeFilter, cashierFilter, statusFilter, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const totalRevenue = filtered.reduce((s, r) => {
    if ((r.status || 'completed').toLowerCase() !== 'completed') return s;
    if (r.paymentMethod === 'CREDIT' || r.isCredit) return s + (r.amountPaid || 0);
    return s + r.total;
  }, 0);
  const totalVoided = filtered.filter(s => (s.status || 'completed').toLowerCase() === 'voided').length;
  const totalRefunded = filtered.filter(s => (s.status || 'completed').toLowerCase() === 'refunded').length;

  const handleSort = () => {
    setSortOrder(o => o === 'newest' ? 'oldest' : 'newest');
    setPage(1);
  };

  const handleExportCSV = () => {
    const csvCell = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Invoice No.', 'Date', 'Time', 'Mode', 'Cashier', 'Payment Method', 'Items', 'Total', 'Status'],
      ...filtered.map(s => [
        s.invoiceNumber, s.date, s.time, normalizeSellingMode(s.sellingMode), s.cashier,
        PAYMENT_LABELS[s.paymentMethod] || s.paymentMethod,
        s.items.length, s.total, s.status
      ])
    ];
    const csv = rows.map(r => r.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sales-export-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('Sales exported to CSV.');
  };

  return (
    <div className="min-h-screen bg-gray-50 p-1.5 sm:p-3 md:p-6 pb-24">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3 mb-4 sm:mb-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900">Sales Transactions</h1>
          <p className="text-gray-500 text-xs sm:text-sm mt-0.5">{isAdmin ? 'All sales across the system' : 'Your personal sales history'}</p>
        </div>
        <div className="flex items-center gap-2 self-start flex-wrap">
          <button
            onClick={async () => {
              toast.info('Synchronizing with cloud...');
              await syncAll(true);
            }}
            disabled={isSyncing}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-xl text-xs sm:text-sm font-semibold shadow-xs sm:shadow-sm transition cursor-pointer disabled:opacity-50"
            title="Force refresh and synchronize with cloud"
          >
            <CloudUpload size={15} className={isSyncing ? 'animate-spin' : ''} />
            {isSyncing ? 'Syncing...' : 'Sync Cloud'}
          </button>
          {isAdmin && (
            <button
              onClick={handleExportCSV}
              className="flex items-center gap-2 px-3.5 py-2 bg-white border rounded-xl text-xs sm:text-sm font-semibold text-gray-700 hover:bg-gray-50 shadow-xs sm:shadow-sm transition"
            >
              <Download size={15} /> Export CSV
            </button>
          )}
        </div>
      </div>

      {/* Pending Offline Sales Sync Alert Banner */}
      {pendingCount > 0 && (
        <div className="mb-4 sm:mb-6 bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-950 dark:text-amber-200 shadow-sm animate-in fade-in">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
              <CloudUpload size={22} className={isSyncing ? 'animate-spin' : 'animate-bounce'} />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm sm:text-base flex items-center gap-2">
                <span>{pendingCount} Offline Sale{pendingCount > 1 ? 's' : ''} Stored Locally</span>
                <span className="inline-block w-2 h-2 rounded-full bg-amber-500 animate-ping shrink-0" />
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-300/80 mt-0.5">
                These records are safely saved on this device. When internet is detected, they will auto-sync to the cloud, or you can force sync now.
              </p>
            </div>
          </div>
          <button
            onClick={() => syncAll(true)}
            disabled={isSyncing}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 active:scale-95 text-blue-950 font-black text-xs rounded-xl transition shadow-sm flex items-center gap-2 shrink-0 cursor-pointer disabled:opacity-50"
          >
            <CloudUpload size={14} className={isSyncing ? 'animate-spin' : ''} />
            {isSyncing ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>
      )}

      {/* Archived Offline Stock / Sync Conflicts Notice */}
      {stockConflicts.length > 0 && (
        <div className="mb-4 sm:mb-6 bg-rose-50 border border-rose-200 rounded-2xl p-4 space-y-2 text-rose-950 shadow-sm">
          <div className="flex items-center gap-2 font-bold text-sm text-rose-800">
            <AlertTriangle size={18} className="shrink-0 text-rose-600" />
            <span>{stockConflicts.length} Offline Record{stockConflicts.length > 1 ? 's' : ''} Needed Attention</span>
          </div>
          <div className="space-y-1.5">
            {stockConflicts.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-3 bg-white/90 border border-rose-100 rounded-xl px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-bold text-gray-900">
                    {c.invoiceNumber ? `Invoice ${c.invoiceNumber}` : `Record ${c.id}`}
                  </span>
                  {typeof c.total === 'number' && (
                    <span className="text-gray-600 ml-1.5">({settings.currency} {Number(c.total).toLocaleString()})</span>
                  )}
                  <p className="text-rose-700 mt-0.5 break-words">{c.conflictReason}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    dismissOfflineStockConflict(c.id);
                    setStockConflicts(getOfflineStockConflicts());
                  }}
                  className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-semibold shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4 mb-4 sm:mb-6">
        {[
          { label: 'Transactions', value: filtered.length.toLocaleString(), icon: ShoppingBag, color: 'bg-blue-500' },
          { label: 'Revenue', value: `${settings.currency} ${totalRevenue.toLocaleString()}`, icon: Banknote, color: 'bg-emerald-500' },
          { label: 'Voided', value: totalVoided.toString(), icon: Ban, color: 'bg-red-500' },
          { label: 'Refunded', value: totalRefunded.toString(), icon: RefreshCcw, color: 'bg-amber-500' },
        ].map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="bg-white rounded-xl border shadow-xs sm:shadow-sm p-2.5 sm:p-4 flex items-center gap-2.5 sm:gap-3">
            <div className={`${color} rounded-lg sm:rounded-xl p-2 sm:p-2.5 text-white shrink-0`}><Icon size={18} /></div>
            <div className="min-w-0">
              <div className="text-[10px] sm:text-xs text-gray-500 font-medium truncate">{label}</div>
              <div className="text-sm sm:text-lg font-extrabold text-gray-900 truncate">{value}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Search + Filter Bar */}
      <div className="bg-white rounded-xl border shadow-xs sm:shadow-sm p-3 sm:p-4 mb-4">
        <div className="flex gap-2 sm:gap-3 flex-wrap items-center">
          <div className="relative flex-1 min-w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input
              type="text"
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search invoice, customer, cashier..."
              className="w-full pl-9 pr-4 py-2.5 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <select
            value={paymentFilter}
            onChange={e => { setPaymentFilter(e.target.value); setPage(1); }}
            className="border rounded-lg px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
          >
            <option value="ALL">All Methods</option>
            {PAYMENT_FILTER_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>

          {hasWholesaleActivity && (
            <select
              value={modeFilter}
              onChange={e => { setModeFilter(e.target.value as 'ALL' | 'RETAIL' | 'WHOLESALE'); setPage(1); }}
              className="border rounded-lg px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
            >
              <option value="ALL">All Modes</option>
              <option value="RETAIL">Retail Only</option>
              <option value="WHOLESALE">Wholesale Only</option>
            </select>
          )}

          <select
            value={statusFilter}
            onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
            className="border rounded-lg px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="refunded">Refunded</option>
            <option value="voided">Voided</option>
          </select>

          <button
            onClick={() => setShowFilters(f => !f)}
            className={`flex items-center gap-2 px-4 py-2.5 border rounded-lg text-sm font-semibold transition ${showFilters ? 'bg-blue-50 text-blue-700 border-blue-300' : 'text-gray-600 hover:bg-gray-50'}`}
          >
            <Filter size={15} /> Advanced
          </button>

          <button
            onClick={handleSort}
            className="flex items-center gap-2 px-4 py-2.5 border rounded-lg text-sm font-semibold text-gray-600 hover:bg-gray-50 transition"
          >
            <ArrowUpDown size={15} /> {sortOrder === 'newest' ? 'Newest First' : 'Oldest First'}
          </button>
        </div>

        {/* Advanced Filters Panel */}
        {showFilters && (
          <div className="mt-4 pt-4 border-t grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1"><CalendarRange size={12} className="inline mr-1" />Date From</label>
              <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPage(1); }}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1"><CalendarRange size={12} className="inline mr-1" />Date To</label>
              <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPage(1); }}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none" />
            </div>
            {isAdmin && (
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Cashier</label>
                <select value={cashierFilter} onChange={e => { setCashierFilter(e.target.value); setPage(1); }}
                  className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none">
                  {cashiers.map(c => <option key={c} value={c}>{c === 'ALL' ? 'All Cashiers' : c}</option>)}
                </select>
              </div>
            )}
            <div className="flex items-end">
              <button onClick={() => { setSearch(''); setDateFrom(''); setDateTo(''); setPaymentFilter('ALL'); setModeFilter('ALL'); setCashierFilter('ALL'); setStatusFilter('ALL'); setPage(1); }}
                className="w-full px-3 py-2 text-sm border rounded-lg text-gray-500 hover:bg-gray-100 transition font-medium">
                Clear Filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Sales Table */}
      <div className="bg-white rounded-xl border shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-20 text-gray-400">
            <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-4" />
            <h3 className="text-lg font-bold text-gray-600">Loading data...</h3>
            <p className="text-sm mt-1">Please wait while we fetch your sales.</p>
          </div>
        ) : paginated.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-gray-400">
            <ShoppingBag size={48} className="mb-3 opacity-40" />
            <div className="font-semibold text-lg">No sales found</div>
            <div className="text-sm">Try adjusting your filters or make a sale in the POS.</div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="text-left p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Invoice No.</th>
                  <th className="text-left p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Date & Time</th>
                  <th className="text-left p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Cashier</th>
                  <th className="text-left p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Payment</th>
                  <th className="text-center p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Items</th>
                  <th className="text-right p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Total</th>
                  <th className="text-center p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Status</th>
                  <th className="text-center p-4 text-xs font-bold text-gray-500 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginated.map((sale) => {
                  const saleStatus = ((sale.status || 'completed').toLowerCase() as keyof typeof STATUS_CONFIG);
                  const StatusCfg = STATUS_CONFIG[saleStatus] || STATUS_CONFIG.completed;
                  const isVoidedOrRefunded = saleStatus !== 'completed';
                  return (
                    <tr
                      key={sale.id}
                      className={`border-b last:border-0 hover:bg-blue-50/30 transition-colors ${isVoidedOrRefunded ? 'opacity-60' : ''}`}
                    >
                      <td className="p-4">
                        <span className={`font-mono font-bold text-blue-700 text-xs ${isVoidedOrRefunded ? 'line-through' : ''}`}>
                          {sale.invoiceNumber}
                        </span>
                        {hasWholesaleActivity && (
                          <span className={`ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                            normalizeSellingMode(sale.sellingMode) === 'WHOLESALE'
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}>
                            {normalizeSellingMode(sale.sellingMode) === 'WHOLESALE' ? 'WS' : 'RT'}
                          </span>
                        )}
                        {sale.syncStatus === 'pending' ? (
                          <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800 animate-pulse" title="Recorded offline, pending cloud sync">
                            <WifiOff size={10} /> Pending Sync
                          </span>
                        ) : sale.syncStatus === 'conflict' ? (
                          <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700 border border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800" title="Cloud sync failed or rejected — click to inspect and retry">
                            <WifiOff size={10} /> Sync Failed
                          </span>
                        ) : (
                          <span className="ml-2 inline-flex items-center gap-0.5 text-[10px] text-green-600 dark:text-green-400 opacity-60 hover:opacity-100 transition" title="Confirmed synced to cloud">
                            <Wifi size={10} />
                          </span>
                        )}
                      </td>
                      <td className="p-4">
                        <div className="font-medium text-gray-800">{sale.date}</div>
                        <div className="text-xs text-gray-400 flex items-center gap-1"><Clock size={10} /> {sale.time}</div>
                      </td>
                      <td className="p-4">
                        <div className="font-medium text-gray-700">{sale.cashier || '—'}</div>
                        {sale.customerName && <div className="text-xs text-gray-400">{sale.customerName}</div>}
                      </td>
                      <td className="p-4">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${PAYMENT_COLORS[sale.paymentMethod] || 'bg-gray-100 text-gray-600'}`}>
                          {PAYMENT_LABELS[sale.paymentMethod] || sale.paymentMethod}
                        </span>
                      </td>
                      <td className="p-4 text-center">
                        <span className="font-semibold">{sale.items.length}</span>
                        <span className="text-gray-400 text-xs ml-1">item{sale.items.length !== 1 ? 's' : ''}</span>
                      </td>
                      <td className="p-4 text-right">
                        <span className="font-bold text-gray-900">{settings.currency} {sale.total.toLocaleString()}</span>
                        {isAdmin && sale.discount > 0 && (
                          <div className="text-xs text-red-400">-{settings.currency} {sale.discount.toLocaleString()} disc.</div>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        {sale.paymentMethod === 'CREDIT' || sale.isCredit ? (
                          (() => {
                            const repList = Array.isArray(sale.repayments) ? sale.repayments : [];
                            const repSum = repList.reduce((acc: number, r: any) => acc + (Number(r.amount) || 0), 0);
                            const initialDeposit = Number(sale.amountPaid) || 0;
                            const subsequentPaid = Array.isArray(sale.repayments)
                              ? repSum
                              : Math.max(0, (Number(sale.creditPaid) || 0) - initialDeposit);
                            const totalPaid = Math.min(sale.total, initialDeposit + subsequentPaid);
                            const balance = Math.max(0, sale.total - totalPaid);
                            const isSettled = balance === 0 && sale.total > 0;

                            if (saleStatus !== 'completed') {
                              return (
                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${StatusCfg.cls}`}>
                                  <StatusCfg.icon size={11} /> {StatusCfg.label}
                                </span>
                              );
                            }

                            if (isSettled) {
                              return (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-green-100 text-green-800 border border-green-200">
                                  <CheckCircle2 size={11} /> Credit: Paid
                                </span>
                              );
                            }

                            if (totalPaid > 0) {
                              return (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                                  <Clock size={11} /> Partial Paid
                                </span>
                              );
                            }

                            return (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                <Clock size={11} /> Credit: Due
                              </span>
                            );
                          })()
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${StatusCfg.cls}`}>
                            <StatusCfg.icon size={11} /> {StatusCfg.label}
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <div className="relative inline-block">
                          <button
                            onClick={() => setOpenMenuId(openMenuId === sale.id ? null : sale.id)}
                            className="p-2 hover:bg-gray-100 rounded-lg transition"
                          >
                            <MoreVertical size={16} />
                          </button>
                          {openMenuId === sale.id && (
                            <div
                              className="absolute right-0 mt-1 w-48 bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 rounded-xl shadow-xl z-20 py-1"
                              onMouseLeave={() => setOpenMenuId(null)}
                            >
                              <button
                                onClick={() => { setDetailSale(sale); setOpenMenuId(null); }}
                                className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-zinc-700/50 transition"
                              >
                                <Eye size={15} /> View Details
                              </button>
                              {isAdmin && (sale.status ?? 'completed') === 'completed' && !(sale as any).isRepaymentRecord && (
                                <>
                                  <div className="border-t my-1" />
                                  <button
                                    onClick={() => { setDetailSale(sale); setOpenMenuId(null); }}
                                    className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-amber-600 hover:bg-amber-50 transition"
                                  >
                                    <RefreshCcw size={15} /> Refund
                                  </button>
                                  <button
                                    onClick={() => { setDetailSale(sale); setOpenMenuId(null); }}
                                    className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 transition"
                                  >
                                    <Ban size={15} /> Void Sale
                                  </button>
                                </>
                              )}
                              {isAdmin && (sale.status === 'voided' || sale.status === 'refunded') && !(sale as any).isRepaymentRecord && (
                                <>
                                  <div className="border-t border-gray-100 dark:border-zinc-700 my-1" />
                                  <button
                                    onClick={async () => {
                                      setOpenMenuId(null);
                                      try {
                                        await updateSaleStatus(sale.id, 'completed');
                                        addLog('RESTORE_SALE', `Restored sale invoice ${sale.invoiceNumber} to completed`);
                                        toast.success(`Sale ${sale.invoiceNumber} restored to completed.`);
                                      } catch (err: any) {
                                        toast.error('Failed to restore sale: ' + (err.message || 'Error'));
                                      }
                                    }}
                                    className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-green-600 dark:text-green-400 hover:bg-green-50 dark:hover:bg-zinc-700/50 font-medium transition"
                                  >
                                    <Undo2 size={15} /> Restore / Undo Sale
                                  </button>
                                  <button
                                    onClick={() => { setDeleteConfirmId(sale.id); setOpenMenuId(null); }}
                                    className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-zinc-700/50 font-medium transition"
                                  >
                                    <Trash2 size={15} /> Delete Record
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {filtered.length > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t bg-gray-50">
            <div className="text-sm text-gray-500">
              Showing <span className="font-semibold text-gray-800">{Math.min((page - 1) * PAGE_SIZE + 1, filtered.length)}</span>–<span className="font-semibold text-gray-800">{Math.min(page * PAGE_SIZE, filtered.length)}</span> of <span className="font-semibold text-gray-800">{filtered.length}</span> transactions
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="p-2 border rounded-lg hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="text-sm font-semibold text-gray-700 px-2">
                Page {page} of {totalPages}
              </span>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="p-2 border rounded-lg hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Delete Confirm Dialog */}
      {deleteConfirmId && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 transition-all"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setDeleteConfirmId(null); }}
        >
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-xl w-full max-w-sm p-6 text-gray-900 dark:text-gray-100 relative z-10 transition-all" onMouseDown={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-950/60 border border-red-200 dark:border-red-900/80 flex items-center justify-center shrink-0">
                <Trash2 size={22} className="text-red-600 dark:text-red-400" />
              </div>
              <div>
                <div className="font-bold text-lg text-gray-900 dark:text-gray-100">Delete Sale Record?</div>
                <div className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-0.5">This permanently removes the record. Cannot be undone.</div>
              </div>
            </div>
            <div className="flex gap-3 mt-4">
              <button
                onClick={async () => {
                  await deleteSale(deleteConfirmId);
                  addLog('DELETE_SALE', `Permanently deleted sale record ID: ${deleteConfirmId}`);
                  toast.success('Sale record deleted.');
                  setDeleteConfirmId(null);
                }}
                className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-sm shadow-sm transition active:scale-95"
              >
                Yes, Delete
              </button>
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="flex-1 px-4 py-2.5 border border-gray-300 dark:border-zinc-700 rounded-xl font-semibold text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-zinc-800 transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {detailSale && (
        <SaleDetailModal
          sale={detailSale}
          onClose={() => setDetailSale(null)}
          isAdmin={isAdmin}
          onViewReceipt={() => {
            const s = detailSale;
            setDetailSale(null);
            setReprintSale(s);
          }}
          onUpdateStatus={async (id, status) => {
            try {
              await updateSaleStatus(id, status);
              addLog(status.toUpperCase() + '_SALE', `Changed status of invoice ${detailSale.invoiceNumber} to ${status}`);
              setDetailSale(null);
            } catch (err: any) {
              toast.error('Failed to change status: ' + (err.message || 'Permission denied or network error.'));
            }
          }}
        />
      )}

      {/* Reprint Modal */}
      {reprintSale && (
        <ReceiptPreviewModal
          items={reprintSale.items.map(i => ({ ...i, id: i.name, sku: '', discount: 0, isService: false }))}
          subtotal={reprintSale.subtotal}
          discount={reprintSale.discount}
          taxAmount={reprintSale.taxAmount}
          taxName={reprintSale.taxName || 'Tax'}
          taxType={reprintSale.taxType || 'EXCLUSIVE'}
          total={reprintSale.total}
          paymentMethod={reprintSale.paymentMethod}
          amountPaid={reprintSale.amountPaid}
          customerName={reprintSale.customerName}
          customerPhone={reprintSale.customerPhone}
          invoiceNumber={reprintSale.invoiceNumber}
          createdAt={reprintSale.createdAt}
          transactionDate={reprintSale.date}
          transactionTime={reprintSale.time}
          sellingMode={normalizeSellingMode(reprintSale.sellingMode)}
          onClose={() => setReprintSale(null)}
        />
      )}
    </div>
  );
}
