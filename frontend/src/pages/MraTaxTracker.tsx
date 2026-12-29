import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Calendar,
  CheckCircle2,
  Download,
  Edit2,
  FileText,
  Landmark,
  Loader2,
  Plus,
  Printer,
  Search,
  Settings as SettingsIcon,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '../store/authStore';
import { useAuditStore } from '../store/auditStore';
import { useSettingsStore } from '../store/settingsStore';
import { getLocalDateString } from '../store/dataStore';
import {
  MRA_TAX_TYPE_LABELS,
  useMraPaymentStore,
  type MraPaymentRecord,
  type MraTaxType,
} from '../store/mraStore';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const PAYMENT_CHANNELS = [
  'National Bank (NBM / Mo626)',
  'NBS Bank',
  'Standard Bank',
  'FDH Bank',
  'Airtel Money',
  'TNM Mpamba',
  'EFT / Cheque',
  'Cash / Bank Branch',
  'Other',
];

const TAX_TYPE_BADGE: Record<MraTaxType, string> = {
  VAT: 'bg-blue-100 text-blue-800 border-blue-200',
  PAYE: 'bg-violet-100 text-violet-800 border-violet-200',
  TURNOVER_TAX: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  PROVISIONAL_TAX: 'bg-amber-100 text-amber-800 border-amber-200',
  WITHHOLDING_TAX: 'bg-sky-100 text-sky-800 border-sky-200',
  EXCISE: 'bg-rose-100 text-rose-800 border-rose-200',
  OTHER: 'bg-gray-100 text-gray-800 border-gray-200',
};

interface FormState {
  year: number;
  month: number;
  paymentDate: string;
  taxType: MraTaxType;
  amount: string;
  paymentMethod: string;
  prnNumber: string;
  receiptNumber: string;
  notes: string;
}

function buildInitialForm(year: number, month: number): FormState {
  return {
    year,
    month,
    paymentDate: getLocalDateString(),
    taxType: 'VAT',
    amount: '',
    paymentMethod: 'National Bank (NBM / Mo626)',
    prnNumber: '',
    receiptNumber: '',
    notes: '',
  };
}

export default function MraTaxTracker() {
  const { user } = useAuthStore();
  const { addLog } = useAuditStore();
  const settings = useSettingsStore();
  const { payments, isLoading, loadPayments, addPayment, updatePayment, deletePayment } = useMraPaymentStore();

  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;
  const currency = settings.currency || 'MWK';
  const mraEnabled = settings.mraTaxEnabled === true;

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedMonthFilter, setSelectedMonthFilter] = useState<number | 'ALL'>('ALL');
  const [taxTypeFilter, setTaxTypeFilter] = useState<MraTaxType | 'ALL'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<MraPaymentRecord | null>(null);
  const [form, setForm] = useState<FormState>(() => buildInitialForm(currentYear, currentMonth));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (mraEnabled) {
      loadPayments();
    }
  }, [mraEnabled, loadPayments]);

  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear, currentYear - 1]);
    payments.forEach((p) => {
      if (Number.isFinite(p.year)) years.add(p.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [payments, currentYear]);

  const yearPayments = useMemo(
    () => payments.filter((p) => p.year === selectedYear),
    [payments, selectedYear],
  );

  const monthlySummary = useMemo(() => {
    return MONTH_NAMES.map((name, idx) => {
      const monthNum = idx + 1;
      const items = yearPayments.filter((p) => p.month === monthNum);
      const total = items.reduce((sum, p) => sum + p.amount, 0);
      const taxTypes = Array.from(new Set(items.map((p) => p.taxType)));
      return {
        month: monthNum,
        name,
        shortName: SHORT_MONTHS[idx],
        items,
        count: items.length,
        total,
        taxTypes,
      };
    });
  }, [yearPayments]);

  const annualTotal = useMemo(
    () => yearPayments.reduce((sum, p) => sum + p.amount, 0),
    [yearPayments],
  );

  const monthsCoveredCount = useMemo(
    () => monthlySummary.filter((m) => m.count > 0).length,
    [monthlySummary],
  );

  const taxTypeTotals = useMemo(() => {
    const map = new Map<MraTaxType, number>();
    yearPayments.forEach((p) => {
      map.set(p.taxType, (map.get(p.taxType) || 0) + p.amount);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [yearPayments]);

  const filteredPayments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return yearPayments
      .filter((p) => (selectedMonthFilter === 'ALL' ? true : p.month === selectedMonthFilter))
      .filter((p) => (taxTypeFilter === 'ALL' ? true : p.taxType === taxTypeFilter))
      .filter((p) => {
        if (!q) return true;
        return (
          (p.prnNumber || '').toLowerCase().includes(q) ||
          (p.receiptNumber || '').toLowerCase().includes(q) ||
          (p.paymentMethod || '').toLowerCase().includes(q) ||
          (p.notes || '').toLowerCase().includes(q) ||
          MRA_TAX_TYPE_LABELS[p.taxType].toLowerCase().includes(q)
        );
      });
  }, [yearPayments, selectedMonthFilter, taxTypeFilter, searchTerm]);

  const openCreateModal = (monthOverride?: number) => {
    setEditingRecord(null);
    setForm(buildInitialForm(selectedYear, monthOverride || (selectedMonthFilter === 'ALL' ? currentMonth : selectedMonthFilter)));
    setShowModal(true);
  };

  const openEditModal = (record: MraPaymentRecord) => {
    setEditingRecord(record);
    setForm({
      year: record.year,
      month: record.month,
      paymentDate: record.paymentDate,
      taxType: record.taxType,
      amount: String(record.amount),
      paymentMethod: record.paymentMethod || 'National Bank (NBM / Mo626)',
      prnNumber: record.prnNumber || '',
      receiptNumber: record.receiptNumber || '',
      notes: record.notes || '',
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(form.amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error('Please enter a valid payment amount greater than 0.');
      return;
    }
    if (!form.paymentDate) {
      toast.error('Please select the payment date.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        year: Number(form.year),
        month: Number(form.month),
        paymentDate: form.paymentDate,
        taxType: form.taxType,
        amount: numericAmount,
        paymentMethod: form.paymentMethod,
        prnNumber: form.prnNumber.trim(),
        receiptNumber: form.receiptNumber.trim(),
        notes: form.notes.trim(),
        loggedBy: user?.name || user?.email || 'Admin',
      };

      if (editingRecord) {
        await updatePayment(editingRecord.id, payload);
        await addLog(
          'UPDATE_MRA_PAYMENT',
          `Updated ${payload.taxType} MRA payment for ${MONTH_NAMES[payload.month - 1]} ${payload.year} (${currency} ${numericAmount.toLocaleString()})`,
        );
        toast.success('MRA payment updated.');
      } else {
        await addPayment(payload);
        await addLog(
          'ADD_MRA_PAYMENT',
          `Logged ${payload.taxType} MRA payment for ${MONTH_NAMES[payload.month - 1]} ${payload.year}: ${currency} ${numericAmount.toLocaleString()}${payload.prnNumber ? ` (PRN: ${payload.prnNumber})` : ''}`,
        );
        toast.success(`MRA payment logged for ${MONTH_NAMES[payload.month - 1]} ${payload.year}.`);
      }

      setSelectedYear(payload.year);
      setShowModal(false);
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || 'Failed to save MRA payment.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (record: MraPaymentRecord) => {
    const label = `${MRA_TAX_TYPE_LABELS[record.taxType]} (${MONTH_NAMES[record.month - 1]} ${record.year}) — ${currency} ${record.amount.toLocaleString()}`;
    if (!window.confirm(`Delete MRA payment record?\n\n${label}`)) return;
    try {
      await deletePayment(record.id);
      await addLog('DELETE_MRA_PAYMENT', `Deleted MRA payment record: ${label}`);
      toast.success('MRA payment record removed.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not delete MRA payment.');
    }
  };

  const handleExportCsv = () => {
    const rows = [
      ['Year', 'Tax Period Month', 'Payment Date', 'Tax Type', `Amount (${currency})`, 'Payment Channel', 'MRA PRN', 'Receipt No', 'Logged By', 'Notes'],
      ...filteredPayments.map((p) => [
        String(p.year),
        MONTH_NAMES[p.month - 1] || String(p.month),
        p.paymentDate,
        MRA_TAX_TYPE_LABELS[p.taxType] || p.taxType,
        String(p.amount),
        p.paymentMethod || '',
        p.prnNumber || '',
        p.receiptNumber || '',
        p.loggedBy || '',
        (p.notes || '').replace(/"/g, '""'),
      ]),
    ];

    const csv = rows.map((r) => r.map((cell) => `"${cell}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MRA-Payments-${selectedYear}${selectedMonthFilter !== 'ALL' ? `-${String(selectedMonthFilter).padStart(2, '0')}` : ''}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredPayments.length} MRA record(s) to CSV.`);
  };

  if (!mraEnabled) {
    return (
      <div className="w-full py-6 px-2 sm:px-4 md:px-6">
        <div className="bg-white rounded-2xl border shadow-sm p-8 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
            <Landmark size={28} />
          </div>
          <h1 className="text-2xl font-bold text-gray-900">MRA Tax Tracker is Disabled</h1>
          <p className="text-sm text-gray-600 leading-relaxed max-w-md mx-auto">
            Malawi Revenue Authority (MRA) annual and monthly tax payment tracking is optional per business. Enable it if your business submits monthly or annual MRA returns (VAT, PAYE, Turnover Tax, Provisional Tax, or Withholding Tax).
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={async () => {
                await settings.updateSettings({ mraTaxEnabled: true });
                toast.success('MRA Tax Tracker enabled for your business.');
              }}
              className="px-5 py-2.5 bg-primary text-white font-bold rounded-xl hover:bg-blue-700 transition cursor-pointer shadow-sm"
            >
              Enable MRA Tax Tracker
            </button>
            <Link
              to="/settings?section=mraTax"
              className="px-4 py-2.5 border border-gray-300 text-gray-700 font-semibold rounded-xl hover:bg-gray-50 transition inline-flex items-center gap-2 text-sm"
            >
              <SettingsIcon size={16} /> Manage in Settings
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-white p-5 rounded-2xl border shadow-xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="p-2 rounded-xl bg-amber-50 text-amber-700 border border-amber-200">
              <Landmark size={22} />
            </div>
            <h1 className="text-2xl font-extrabold text-gray-900 tracking-tight">MRA Tax Payment Tracker</h1>
            {settings.taxNumber ? (
              <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200">
                TPIN: {settings.taxNumber}
              </span>
            ) : (
              <Link
                to="/settings?section=branding"
                className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition"
              >
                + Add Business TPIN
              </Link>
            )}
          </div>
          <p className="text-sm text-gray-500">
            Track monthly Malawi Revenue Authority remittances and maintain a complete annual compliance statement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-gray-50 border rounded-xl px-3 py-2">
            <Calendar size={16} className="text-gray-500" />
            <label htmlFor="mra-year-select" className="text-xs font-bold text-gray-500 uppercase">
              Year
            </label>
            <select
              id="mra-year-select"
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(Number(e.target.value));
                setSelectedMonthFilter('ALL');
              }}
              className="bg-transparent font-bold text-sm text-gray-900 outline-none cursor-pointer"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredPayments.length === 0}
            className="px-3.5 py-2 border border-gray-300 text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 rounded-xl text-sm font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <Download size={16} /> Export CSV
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 border border-gray-300 text-gray-700 bg-white hover:bg-gray-50 rounded-xl text-sm font-semibold inline-flex items-center gap-1.5 transition cursor-pointer print:hidden"
          >
            <Printer size={16} /> Print
          </button>

          <button
            type="button"
            onClick={() => openCreateModal()}
            className="px-4 py-2 bg-primary hover:bg-blue-700 text-white font-bold rounded-xl text-sm inline-flex items-center gap-2 shadow-sm transition cursor-pointer"
          >
            <Plus size={18} /> Log MRA Payment
          </button>
        </div>
      </div>

      {/* Annual Summary KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-gradient-to-br from-slate-900 to-blue-950 text-white p-5 rounded-2xl shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-blue-200">
            Total Paid to MRA ({selectedYear})
          </div>
          <div className="text-3xl font-extrabold mt-2 tracking-tight">
            {currency} {annualTotal.toLocaleString()}
          </div>
          <div className="text-xs text-blue-200/90 mt-2">
            Across {yearPayments.length} payment submission{yearPayments.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border shadow-xs flex flex-col justify-between">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-gray-500">
              Monthly Coverage ({selectedYear})
            </div>
            <div className="text-3xl font-extrabold text-gray-900 mt-2">
              {monthsCoveredCount} <span className="text-base font-semibold text-gray-400">/ 12 months</span>
            </div>
          </div>
          <div className="mt-3">
            <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all"
                style={{ width: `${Math.round((monthsCoveredCount / 12) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border shadow-xs">
          <div className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
            Annual Breakdown by Tax Type
          </div>
          {taxTypeTotals.length === 0 ? (
            <p className="text-xs text-gray-400 pt-2">No MRA payments logged yet for {selectedYear}.</p>
          ) : (
            <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
              {taxTypeTotals.map(([type, total]) => (
                <div key={type} className="flex items-center justify-between text-xs">
                  <span className={`px-2 py-0.5 rounded-full border font-semibold ${TAX_TYPE_BADGE[type]}`}>
                    {type.replace('_', ' ')}
                  </span>
                  <span className="font-bold text-gray-800">
                    {currency} {total.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 12-Month Compliance Grid */}
      <div className="bg-white rounded-2xl border shadow-xs p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <div>
            <h2 className="font-bold text-gray-900 text-base">Monthly History Overview — {selectedYear}</h2>
            <p className="text-xs text-gray-500">Click any month card to filter the payment ledger below, or use + to log a return for that month.</p>
          </div>
          {selectedMonthFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedMonthFilter('ALL')}
              className="text-xs font-bold text-primary hover:underline self-start sm:self-auto cursor-pointer"
            >
              Show All 12 Months
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
          {monthlySummary.map((m) => {
            const isSelected = selectedMonthFilter === m.month;
            const hasPayments = m.count > 0;
            return (
              <div
                key={m.month}
                onClick={() => setSelectedMonthFilter(isSelected ? 'ALL' : m.month)}
                className={`rounded-xl border p-3.5 transition cursor-pointer flex flex-col justify-between min-h-[112px] ${
                  isSelected
                    ? 'border-primary bg-blue-50/70 ring-2 ring-primary/20'
                    : hasPayments
                      ? 'border-emerald-200 bg-emerald-50/30 hover:border-emerald-300'
                      : 'border-gray-200 bg-gray-50/40 hover:border-gray-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-bold text-sm text-gray-900">{m.shortName}</span>
                  <div className="flex items-center gap-1">
                    {hasPayments && <CheckCircle2 size={14} className="text-emerald-600" />}
                    <button
                      type="button"
                      title={`Log MRA payment for ${m.name} ${selectedYear}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openCreateModal(m.month);
                      }}
                      className="p-1 rounded-md hover:bg-white text-gray-500 hover:text-primary transition"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>

                <div className="mt-2">
                  <div className={`text-sm font-extrabold ${hasPayments ? 'text-gray-900' : 'text-gray-400'}`}>
                    {hasPayments ? `${currency} ${m.total.toLocaleString()}` : 'No payment'}
                  </div>
                  <div className="text-[11px] text-gray-500 mt-0.5">
                    {hasPayments ? `${m.count} record${m.count === 1 ? '' : 's'}` : 'Click + to record'}
                  </div>
                </div>

                {m.taxTypes.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {m.taxTypes.slice(0, 2).map((t) => (
                      <span key={t} className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border text-gray-700">
                        {t.replace('_', ' ')}
                      </span>
                    ))}
                    {m.taxTypes.length > 2 && (
                      <span className="text-[10px] font-bold text-gray-500">+{m.taxTypes.length - 2}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Detailed Payment History Ledger */}
      <div className="bg-white rounded-2xl border shadow-xs overflow-hidden">
        <div className="p-4 border-b flex flex-col md:flex-row md:items-center justify-between gap-3 bg-gray-50/70">
          <div className="flex items-center gap-2">
            <FileText size={18} className="text-gray-600" />
            <h2 className="font-bold text-gray-900">
              {selectedMonthFilter === 'ALL'
                ? `All ${selectedYear} MRA Payments`
                : `${MONTH_NAMES[selectedMonthFilter - 1]} ${selectedYear} Payments`}
            </h2>
            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-gray-200 text-gray-700">
              {filteredPayments.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search PRN, receipt, notes..."
                className="pl-8 pr-3 py-1.5 text-sm border rounded-lg bg-white outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <select
              value={taxTypeFilter}
              onChange={(e) => setTaxTypeFilter(e.target.value as MraTaxType | 'ALL')}
              className="px-3 py-1.5 text-sm border rounded-lg bg-white outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="ALL">All Tax Types</option>
              {Object.entries(MRA_TAX_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isLoading ? (
          <div className="p-10 text-center text-gray-500 flex items-center justify-center gap-2">
            <Loader2 size={18} className="animate-spin" /> Loading MRA payment history...
          </div>
        ) : filteredPayments.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm text-gray-500">No MRA payments found for the selected period/filter.</p>
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="px-4 py-2 bg-primary text-white text-sm font-bold rounded-xl hover:bg-blue-700 transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={16} /> Record First Payment
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 border-b">
                <tr>
                  <th className="p-3.5">Tax Period</th>
                  <th className="p-3.5">Paid Date</th>
                  <th className="p-3.5">Tax Type</th>
                  <th className="p-3.5">PRN / Receipt Ref</th>
                  <th className="p-3.5">Channel</th>
                  <th className="p-3.5 text-right">Amount</th>
                  <th className="p-3.5 text-right print:hidden">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredPayments.map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50/70 transition">
                    <td className="p-3.5 font-semibold text-gray-900">
                      {MONTH_NAMES[p.month - 1]} {p.year}
                    </td>
                    <td className="p-3.5 text-gray-600 font-mono text-xs">{p.paymentDate}</td>
                    <td className="p-3.5">
                      <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${TAX_TYPE_BADGE[p.taxType]}`}>
                        {MRA_TAX_TYPE_LABELS[p.taxType]}
                      </span>
                    </td>
                    <td className="p-3.5 text-xs">
                      {p.prnNumber && (
                        <div className="font-mono font-semibold text-gray-800">PRN: {p.prnNumber}</div>
                      )}
                      {p.receiptNumber && (
                        <div className="font-mono text-gray-500">Rec: {p.receiptNumber}</div>
                      )}
                      {p.notes && <div className="text-gray-500 mt-0.5 line-clamp-1">{p.notes}</div>}
                      {!p.prnNumber && !p.receiptNumber && !p.notes && (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="p-3.5 text-xs text-gray-700">{p.paymentMethod}</td>
                    <td className="p-3.5 text-right font-extrabold text-gray-900">
                      {currency} {p.amount.toLocaleString()}
                    </td>
                    <td className="p-3.5 text-right print:hidden">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="p-1.5 rounded-lg text-gray-500 hover:text-primary hover:bg-blue-50 transition cursor-pointer"
                          title="Edit payment"
                        >
                          <Edit2 size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(p)}
                          className="p-1.5 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                          title="Delete payment"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Log / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b flex items-center justify-between bg-gray-50">
              <div className="flex items-center gap-2 font-bold text-gray-900">
                <Landmark size={18} className="text-amber-600" />
                <span>{editingRecord ? 'Edit MRA Payment' : 'Log MRA Tax Payment'}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 rounded-lg text-gray-500 hover:bg-gray-200 transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Tax Period Month *</label>
                  <select
                    value={form.month}
                    onChange={(e) => setForm((f) => ({ ...f, month: Number(e.target.value) }))}
                    className="w-full p-2.5 border rounded-xl text-sm bg-white outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {MONTH_NAMES.map((m, idx) => (
                      <option key={m} value={idx + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Tax Year *</label>
                  <input
                    type="number"
                    min={2020}
                    max={2100}
                    required
                    value={form.year}
                    onChange={(e) => setForm((f) => ({ ...f, year: Number(e.target.value) }))}
                    className="w-full p-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Tax Type *</label>
                  <select
                    value={form.taxType}
                    onChange={(e) => setForm((f) => ({ ...f, taxType: e.target.value as MraTaxType }))}
                    className="w-full p-2.5 border rounded-xl text-sm bg-white outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {Object.entries(MRA_TAX_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Actual Date Paid *</label>
                  <input
                    type="date"
                    required
                    value={form.paymentDate}
                    onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))}
                    className="w-full p-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Amount Paid ({currency}) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    placeholder="e.g. 150000"
                    value={form.amount}
                    onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                    className="w-full p-2.5 border rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Payment Channel</label>
                  <select
                    value={form.paymentMethod}
                    onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))}
                    className="w-full p-2.5 border rounded-xl text-sm bg-white outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {PAYMENT_CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Msonkho PRN Number</label>
                  <input
                    type="text"
                    placeholder="e.g. PRN-2026-..."
                    value={form.prnNumber}
                    onChange={(e) => setForm((f) => ({ ...f, prnNumber: e.target.value }))}
                    className="w-full p-2.5 border rounded-xl text-sm font-mono outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">Bank / MRA Receipt No.</label>
                  <input
                    type="text"
                    placeholder="e.g. E-REC-..."
                    value={form.receiptNumber}
                    onChange={(e) => setForm((f) => ({ ...f, receiptNumber: e.target.value }))}
                    className="w-full p-2.5 border rounded-xl text-sm font-mono outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Notes (Optional)</label>
                <textarea
                  rows={2}
                  placeholder="Return filing details, period reference, or remarks..."
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full p-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/30 resize-y"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-primary hover:bg-blue-700 disabled:opacity-60 text-white font-bold rounded-xl text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  {saving && <Loader2 size={16} className="animate-spin" />}
                  {editingRecord ? 'Save Changes' : 'Save MRA Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
