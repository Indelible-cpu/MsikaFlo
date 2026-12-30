import { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, History, Share2, Printer, Banknote, CheckCircle,
  Filter, Search, User, Loader2, FileText, RotateCcw, Trash2, AlertCircle
} from 'lucide-react';
import html2canvas from 'html2canvas-pro';
import { toast } from 'sonner';
import { useEmployeeStore, useExpenseStore, type Employee, type SalaryPayRecord, type AdvancePayRecord } from '../store/dataStore';
import { useSettingsStore } from '../store/settingsStore';
import { useAuthStore } from '../store/authStore';
import { escapeHtml, safeMediaSrc } from '../utils/htmlEscape';

export default function EmployeeHistory() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';
  const {
    employees,
    isLoading,
    loadEmployees,
    loadAdvanceHistory,
    loadSalaryHistory,
    deleteAdvancePay,
    restoreAdvancePay,
  } = useEmployeeStore();
  const { loadExpenses } = useExpenseStore();
  const expensesCount = useExpenseStore((s) => s.expenses.length);
  const settings = useSettingsStore();

  const initialTab = searchParams.get('tab');
  const [historyTab, setHistoryTab] = useState<'advances' | 'salaries' | 'statement'>(
    initialTab === 'salaries' || initialTab === 'statement' ? initialTab : 'advances'
  );
  const [showDeletedAdv, setShowDeletedAdv] = useState(false);
  const [isSharingPayroll, setIsSharingPayroll] = useState(false);
  const [historyPreset, setHistoryPreset] = useState<'ALL' | 'THIS_MONTH' | 'LAST_MONTH' | 'MONTH' | 'CUSTOM'>('ALL');
  const [historySelectedMonth, setHistorySelectedMonth] = useState('');
  const [historyStartDate, setHistoryStartDate] = useState('');
  const [historyEndDate, setHistoryEndDate] = useState('');
  const [historySearch, setHistorySearch] = useState('');

  useEffect(() => {
    if (employees.length === 0) {
      loadEmployees();
    }
    loadExpenses();
  }, [employees.length, loadEmployees, loadExpenses]);

  const emp = employees.find(e => e.id === id);

  useEffect(() => {
    if (id) {
      loadAdvanceHistory(id);
      loadSalaryHistory(id);
    }
  }, [id, emp?.id, expensesCount, loadAdvanceHistory, loadSalaryHistory]);

  const pastMonths = useMemo(() => {
    const list: Array<{ value: string; label: string }> = [];
    const n = new Date();
    for (let i = 2; i <= 14; i++) {
      const d = new Date(n.getFullYear(), n.getMonth() - i, 1);
      const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
      list.push({ value: val, label });
    }
    return list;
  }, []);

  if (isLoading && !emp) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-amber-600 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-gray-500 font-medium">Loading payroll &amp; payment history...</span>
        </div>
      </div>
    );
  }

  if (!emp) {
    return (
      <div className="p-6 max-w-xl mx-auto text-center mt-12">
        <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4">
          <User size={32} />
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-2">Employee Not Found</h2>
        <p className="text-sm text-gray-500 mb-6">The employee record could not be found.</p>
        <button
          type="button"
          onClick={() => navigate('/employees')}
          className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-white text-sm font-semibold rounded-xl hover:bg-blue-700 transition"
        >
          <ArrowLeft size={16} /> Back to Employees
        </button>
      </div>
    );
  }

  const cur = settings.currency || 'MWK';
  const companyName = settings.companyName || 'My Business';

  const now = new Date();
  const thisMonthName = now.toLocaleString('default', { month: 'short' });
  const thisMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthName = lastMonthDate.toLocaleString('default', { month: 'short' });
  const lastMonthPrefix = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

  const normalizeDate = (dStr: string, createdAt?: number) => {
    if (!dStr && createdAt) {
      const cd = new Date(createdAt);
      if (!isNaN(cd.getTime())) {
        return `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
      }
    }
    if (!dStr) return '';
    const trimmed = String(dStr).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    if (/^\d{1,2}[\/\-](\d{1,2})[\/\-](\d{4})/.test(trimmed)) {
      const parts = trimmed.split(/[\/\-]/);
      if (parts[2]?.length === 4) {
        return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
      }
    }
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return '';
  };

  // Helper to accurately format salary month / period
  const formatSalaryMonth = (r: SalaryPayRecord) => {
    if (r.salaryMonth) {
      const parts = r.salaryMonth.split('-');
      if (parts.length === 2) {
        const d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
        if (!isNaN(d.getTime())) {
          return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        }
      }
      return r.salaryMonth;
    }
    const notesStr = `${r.notes || ''}`;
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    for (const m of months) {
      if (new RegExp(`\\b${m}\\b`, 'i').test(notesStr)) {
        const yearMatch = notesStr.match(/\b(20\d{2})\b/);
        const yr = yearMatch ? yearMatch[1] : (r.date ? new Date(r.date).getFullYear() : new Date().getFullYear());
        return `${m} ${yr}`;
      }
    }
    if (r.date) {
      const d = new Date(r.date);
      if (!isNaN(d.getTime())) {
        // In payroll practice, salary paid on day 1 to 15 is for previous month
        if (d.getDate() <= 15) {
          const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
          return prev.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        }
        return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
      }
    }
    return 'Current Period';
  };

  const isMatchPeriod = (dateStr: string, createdAt?: number, salaryMonth?: string) => {
    if (historyPreset === 'ALL') return true;
    const norm = normalizeDate(dateStr, createdAt);

    // If salary record has an explicit salary month attribution (e.g. "2026-09"),
    // period matching strictly follows that salary month
    if (salaryMonth) {
      if (historyPreset === 'THIS_MONTH') return salaryMonth === thisMonthPrefix;
      if (historyPreset === 'LAST_MONTH') return salaryMonth === lastMonthPrefix;
      if (historyPreset === 'MONTH') {
        if (!historySelectedMonth) return true;
        return salaryMonth === historySelectedMonth;
      }
      if (historyPreset === 'CUSTOM') {
        if (historyStartDate && norm && norm < historyStartDate) return false;
        if (historyEndDate && norm && norm > historyEndDate) return false;
        return true;
      }
      return true;
    }

    if (historyPreset === 'THIS_MONTH') {
      return norm.startsWith(thisMonthPrefix);
    }
    if (historyPreset === 'LAST_MONTH') {
      return norm.startsWith(lastMonthPrefix);
    }
    if (historyPreset === 'MONTH') {
      if (!historySelectedMonth) return true;
      return norm.startsWith(historySelectedMonth);
    }
    if (historyPreset === 'CUSTOM') {
      if (historyStartDate && norm && norm < historyStartDate) return false;
      if (historyEndDate && norm && norm > historyEndDate) return false;
      return true;
    }
    return true;
  };

  const isMatchSearch = (notes: string, loggedBy: string, amount: number) => {
    if (!historySearch.trim()) return true;
    const q = historySearch.toLowerCase().trim();
    return (
      (notes || '').toLowerCase().includes(q) ||
      (loggedBy || '').toLowerCase().includes(q) ||
      String(amount).includes(q)
    );
  };

  // ── Calculation helpers (Total Earned − Advances Deducted = Net Payout) ──
  const getSalaryDeduction = (r: SalaryPayRecord) => {
    if (typeof r.advanceDeducted === 'number' && r.advanceDeducted >= 0) {
      return r.advanceDeducted;
    }
    return 0;
  };

  const getSalaryGross = (r: SalaryPayRecord) => {
    const deduction = getSalaryDeduction(r);
    return r.grossSalary || (r.netPaid + deduction) || emp.salary;
  };

  // Advance records
  const isAdvLoading = emp.advanceHistory === undefined;
  const allAdv: AdvancePayRecord[] = emp.advanceHistory || [];
  const activeAdv = allAdv.filter(r => !r.isDeleted);
  const deletedAdv = allAdv.filter(r => r.isDeleted);
  const displayAdv = showDeletedAdv ? deletedAdv : activeAdv;

  const filteredAdv = displayAdv.length > 0
    ? [...displayAdv].reverse().filter(r => isMatchPeriod(r.date, r.createdAt) && isMatchSearch(r.notes || '', r.loggedBy, r.amount))
    : [];
  const totalAdvances = activeAdv.reduce((s, r) => s + r.amount, 0);
  const filteredAdvTotal = filteredAdv.reduce((s, r) => s + r.amount, 0);

  // Salary records
  const isSalLoading = emp.salaryHistory === undefined;
  const allSal: SalaryPayRecord[] = emp.salaryHistory || [];
  const filteredSal = allSal.length > 0
    ? [...allSal].reverse().filter(r => isMatchPeriod(r.date, r.createdAt, r.salaryMonth) && isMatchSearch(r.notes || '', r.loggedBy, r.netPaid))
    : [];
  const totalSalariesPaid = allSal.reduce((s, r) => s + r.netPaid, 0);
  const filteredSalTotal = filteredSal.reduce((s, r) => s + r.netPaid, 0);

  // Overall summary metrics
  const totalAdvancesRecovered = allSal.reduce((sum, r) => sum + getSalaryDeduction(r), 0);
  const filteredAdvancesRecovered = filteredSal.reduce((sum, r) => sum + getSalaryDeduction(r), 0);
  // Keep Current Advance Balance consistent with Employees directory & Profile
  const currentAdvanceBalance = typeof emp.advancePay === 'number'
    ? Math.max(0, emp.advancePay)
    : Math.max(0, totalAdvances - totalAdvancesRecovered);
  // Salary After Advances = Monthly Salary minus current advance balance
  const salaryAfterAdvances = Math.max(0, (emp.salary || 0) - currentAdvanceBalance);
  // Net salary paid specifically for this calendar month
  const salariesThisMonth = allSal.filter(r => (r.salaryMonth ? r.salaryMonth === thisMonthPrefix : (r.date && r.date.startsWith(thisMonthPrefix))));
  const netSalaryThisMonth = salariesThisMonth.reduce((s, r) => s + r.netPaid, 0);

  const hasActiveFilter = historyPreset !== 'ALL' || !!historyStartDate || !!historyEndDate || !!historySearch.trim();

  const handleDeleteAdvance = (rec: AdvancePayRecord) => {
    toast(`Delete advance payment of ${cur} ${rec.amount.toLocaleString()}?`, {
      description: 'The advance will be moved to Trash and the employee advance balance will be adjusted. You can restore it anytime.',
      action: {
        label: 'Delete',
        onClick: async () => {
          try {
            await deleteAdvancePay(emp.id, rec.id, rec.amount, rec.expenseId);
            toast.success('Advance payment moved to Trash', {
              description: 'You can restore it anytime.',
              action: {
                label: 'Undo',
                onClick: async () => {
                  await restoreAdvancePay(emp.id, rec.id, rec.amount, rec.expenseId);
                  toast.success('Advance payment restored!');
                }
              }
            });
          } catch (e: any) {
            toast.error('Failed to delete advance', { description: e.message });
          }
        }
      },
      cancel: { label: 'Cancel', onClick: () => {} }
    });
  };

  const handleRestoreAdvance = async (rec: AdvancePayRecord) => {
    try {
      await restoreAdvancePay(emp.id, rec.id, rec.amount, rec.expenseId);
      toast.success(`Advance payment of ${cur} ${rec.amount.toLocaleString()} restored to active records!`);
    } catch (e: any) {
      toast.error('Failed to restore advance', { description: e.message });
    }
  };

  const handlePermanentDeleteAdvance = (rec: AdvancePayRecord) => {
    toast(`Permanently delete advance payment of ${cur} ${rec.amount.toLocaleString()}?`, {
      description: 'This cannot be undone. Both the advance history entry and its linked expense record will be removed forever.',
      action: {
        label: 'Delete Forever',
        onClick: async () => {
          try {
            await deleteAdvancePay(emp.id, rec.id, rec.amount, rec.expenseId, true);
            toast.success('Advance payment permanently deleted');
          } catch (e: any) {
            toast.error('Failed to permanently delete advance', { description: e.message });
          }
        }
      },
      cancel: { label: 'Cancel', onClick: () => {} }
    });
  };

  const handleEmptyAdvanceTrash = () => {
    if (deletedAdv.length === 0) return;
    toast(`Permanently delete all ${deletedAdv.length} trashed advance record${deletedAdv.length === 1 ? '' : 's'}?`, {
      description: 'This cannot be undone.',
      action: {
        label: 'Empty Trash',
        onClick: async () => {
          try {
            for (const rec of deletedAdv) {
              await deleteAdvancePay(emp.id, rec.id, rec.amount, rec.expenseId, true);
            }
            toast.success('Advance trash emptied permanently');
          } catch (e: any) {
            toast.error('Failed to empty trash', { description: e.message });
          }
        }
      },
      cancel: { label: 'Cancel', onClick: () => {} }
    });
  };

  // Print Full Payroll History (optimized for 1-page A4 printing)
  const handlePrintPayrollHistory = (targetEmp: Employee) => {
    // If a filter is active, print the filtered records! If ALL, print all.
    const isFiltered = hasActiveFilter;
    const advList = isFiltered ? filteredAdv : (targetEmp.advanceHistory || []).filter(r => !r.isDeleted);
    const salList = isFiltered ? filteredSal : (targetEmp.salaryHistory || []);

    const advTotal = advList.reduce((s, r) => s + r.amount, 0);
    const salTotal = salList.reduce((s, r) => s + r.netPaid, 0);
    const advRecovered = salList.reduce((s, r) => s + getSalaryDeduction(r), 0);
    const latestNet = salList.length > 0 ? [...salList].sort((a, b) => b.createdAt - a.createdAt)[0].netPaid : 0;
    
    // Overall running metrics (for header balance)
    const allActiveAdv = (targetEmp.advanceHistory || []).filter(r => !r.isDeleted);
    const allTotalAdvances = allActiveAdv.reduce((s, r) => s + r.amount, 0);
    const allTotalRecovered = (targetEmp.salaryHistory || []).reduce((s, r) => s + getSalaryDeduction(r), 0);
    const currentAdvBalance = Math.max(0, allTotalAdvances - allTotalRecovered);
    const salBal = Math.max(0, targetEmp.salary - currentAdvBalance);

    let periodTitle = 'ALL TIME';
    if (historyPreset === 'THIS_MONTH') periodTitle = `THIS MONTH (${thisMonthName.toUpperCase()} ${now.getFullYear()})`;
    else if (historyPreset === 'LAST_MONTH') periodTitle = `LAST MONTH (${lastMonthName.toUpperCase()} ${lastMonthDate.getFullYear()})`;
    else if (historyPreset === 'MONTH' && historySelectedMonth) {
      const parts = historySelectedMonth.split('-');
      if (parts.length === 2) {
        const d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
        periodTitle = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }).toUpperCase();
      } else {
        periodTitle = historySelectedMonth;
      }
    } else if (historyPreset === 'CUSTOM') {
      periodTitle = `${historyStartDate || 'START'} TO ${historyEndDate || 'TODAY'}`;
    }

    // Authority Details based on logged in user and role access
    const preparedByName = user?.name || 'Administrator';
    const preparedByRole = user?.role === 'ADMIN' ? 'Administrator' : user?.role === 'MANAGER' ? 'Manager' : 'Accountant / Cashier';
    const employeeFullName = `${targetEmp.firstName} ${targetEmp.lastName}`;
    const authorizedByName = (user?.role === 'ADMIN' || user?.role === 'MANAGER')
      ? (user?.name || 'Managing Director')
      : 'Managing Director / Management';
    const authorizedByRole = (user?.role === 'ADMIN' || user?.role === 'MANAGER')
      ? (user?.role === 'ADMIN' ? 'Managing Director (Authorized)' : 'General Manager (Authorized)')
      : 'Authorized Authority';
    const currentDateFormatted = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });

    const advRowsHtml = advList.length
      ? advList.map((r, i) => `
        <tr>
          <td style="padding:4px 6px;text-align:center;font-size:11px;">#${i + 1}</td>
          <td style="padding:4px 6px;font-size:11px;font-weight:600;">${escapeHtml(r.date)}</td>
          <td style="padding:4px 6px;font-size:11px;font-weight:700;color:#b45309;text-align:right;font-family:monospace;">${escapeHtml(cur)} ${r.amount.toLocaleString()}</td>
          <td style="padding:4px 6px;font-size:11px;color:#334155;">${escapeHtml(r.notes || '—')}</td>
          <td style="padding:4px 6px;font-size:10px;color:#64748b;">${escapeHtml(r.loggedBy)}</td>
        </tr>`).join('')
      : '<tr><td colspan="5" style="padding:8px;text-align:center;color:#94a3b8;font-size:11px;">No advance records on file.</td></tr>';

    const salRowsHtml = salList.length
      ? salList.map((r, i) => {
          const gross = getSalaryGross(r);
          const deduction = getSalaryDeduction(r);
          const period = formatSalaryMonth(r);
          return `
          <tr>
            <td style="padding:4px 6px;text-align:center;font-size:11px;">#${i + 1}</td>
            <td style="padding:4px 6px;font-size:11px;font-weight:700;color:#1e3a8a;">${escapeHtml(period)}</td>
            <td style="padding:4px 6px;font-size:10.5px;color:#334155;">${escapeHtml(r.date)}</td>
            <td style="padding:4px 6px;font-size:11px;text-align:right;font-family:monospace;">${escapeHtml(cur)} ${gross.toLocaleString()}</td>
            <td style="padding:4px 6px;font-size:11px;color:${deduction > 0 ? '#b45309' : '#64748b'};text-align:right;font-family:monospace;">${deduction > 0 ? `-${escapeHtml(cur)} ${deduction.toLocaleString()}` : '—'}</td>
            <td style="padding:4px 6px;font-size:11px;font-weight:700;color:#166534;text-align:right;font-family:monospace;">${escapeHtml(cur)} ${r.netPaid.toLocaleString()}</td>
            <td style="padding:4px 6px;font-size:11px;color:#334155;">${escapeHtml(r.notes || '—')}</td>
            <td style="padding:4px 6px;font-size:10px;color:#64748b;">${escapeHtml(r.loggedBy)}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="8" style="padding:8px;text-align:center;color:#94a3b8;font-size:11px;">No salary payment records on file.</td></tr>';

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>Payroll History — ${escapeHtml(targetEmp.firstName)} ${escapeHtml(targetEmp.lastName)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 11px;
      color: #0f172a;
      line-height: 1.35;
      margin: 0;
      padding: 0;
      background: #ffffff;
    }
    .sheet {
      max-width: 800px;
      margin: 0 auto;
      border: 1px solid #cbd5e1;
      padding: 16px 20px;
      border-radius: 6px;
    }
    .header-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 12px;
    }
    .company-title {
      font-size: 16px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin: 0;
      color: #0f172a;
    }
    .doc-subtitle {
      font-size: 13px;
      font-weight: 700;
      color: #1e3a8a;
      letter-spacing: 1px;
      margin-top: 1px;
    }
    .emp-info-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px 12px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 12px;
      font-size: 11px;
    }
    .info-cell {
      display: flex;
      flex-direction: column;
    }
    .info-lbl {
      font-size: 9px;
      font-weight: 600;
      text-transform: uppercase;
      color: #64748b;
    }
    .info-val {
      font-weight: 700;
      color: #0f172a;
    }
    .section-title {
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin: 10px 0 4px 0;
      padding-bottom: 2px;
      border-bottom: 1.5px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 8px;
    }
    th {
      background: #f1f5f9;
      color: #334155;
      font-size: 9.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      padding: 4px 6px;
      border: 1px solid #cbd5e1;
      text-align: left;
    }
    td {
      border: 1px solid #e2e8f0;
      padding: 4px 6px;
      font-size: 10.5px;
      vertical-align: middle;
    }
    .total-row {
      background: #f8fafc;
      font-weight: 700;
      border-top: 1.5px solid #0f172a;
    }
    .summary-card {
      background: #f8fafc;
      border: 1.5px solid #0f172a;
      border-radius: 6px;
      padding: 8px 12px;
      margin-top: 10px;
      margin-bottom: 10px;
    }
    .summary-title {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 1px;
      text-transform: uppercase;
      color: #0f172a;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
      margin-bottom: 6px;
    }
    .summary-grid {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 6px;
      text-align: center;
    }
    .summary-item {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 4px 6px;
    }
    .summary-item-label {
      font-size: 8.5px;
      font-weight: 700;
      color: #64748b;
      text-transform: uppercase;
      display: block;
    }
    .summary-item-value {
      font-size: 11.5px;
      font-weight: 800;
      font-family: monospace;
      color: #0f172a;
      margin-top: 1px;
    }
    .summary-item-highlight {
      background: #f0fdf4;
      border-color: #16a34a;
    }
    .summary-item-highlight .summary-item-value {
      color: #15803d;
      font-size: 12px;
    }
    .signatures-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-top: 12px;
      padding-top: 8px;
      border-top: 1.5px solid #cbd5e1;
    }
    .sig-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 5px 7px;
      background: #f8fafc;
    }
    .sig-title {
      font-size: 8px;
      font-weight: 700;
      color: #64748b;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 2px;
      margin-bottom: 3px;
    }
    .sig-name {
      font-size: 10.5px;
      font-weight: 800;
      color: #0f172a;
    }
    .sig-sub {
      font-size: 8.5px;
      color: #64748b;
      margin-top: 1px;
    }
    .footer {
      margin-top: 10px;
      padding-top: 4px;
      border-top: 1px solid #e2e8f0;
      font-size: 9px;
      color: #94a3b8;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header-bar">
      <div style="display:flex;align-items:center;gap:12px;">
        ${safeMediaSrc(settings.companyLogo) ? `<img src="${safeMediaSrc(settings.companyLogo)}" style="max-height:46px;max-width:130px;object-fit:contain;background:#fff;padding:2px;border-radius:4px;" />` : ''}
        <div>
          <h1 class="company-title">${escapeHtml(companyName)}</h1>
          <div class="doc-subtitle">EMPLOYEE PAYROLL HISTORY &middot; <span style="font-size:11px;color:#047857;">${escapeHtml(periodTitle)}</span></div>
        </div>
      </div>
      <div style="text-align:right;">
        <span style="display:inline-block;padding:3px 10px;background:#e0e7ff;color:#1e3a8a;font-weight:700;font-size:10px;border-radius:10px;">OFFICIAL STATEMENT</span>
        <div style="font-size:9.5px;color:#64748b;margin-top:2px;">Employee: ${escapeHtml(targetEmp.firstName)} ${escapeHtml(targetEmp.lastName)}</div>
      </div>
    </div>

    <!-- Section 1: Employee Header Information -->
    <div class="emp-info-grid">
      <div class="info-cell">
        <span class="info-lbl">Employee Name</span>
        <span class="info-val">${escapeHtml(targetEmp.firstName)} ${escapeHtml(targetEmp.lastName)}</span>
      </div>
      <div class="info-cell">
        <span class="info-lbl">Employee ID</span>
        <span class="info-val font-mono">${escapeHtml(targetEmp.id)}</span>
      </div>
      <div class="info-cell">
        <span class="info-lbl">Position</span>
        <span class="info-val">${escapeHtml(targetEmp.role)}</span>
      </div>
      <div class="info-cell">
        <span class="info-lbl">Monthly Salary</span>
        <span class="info-val font-mono">${escapeHtml(cur)} ${targetEmp.salary.toLocaleString()}</span>
      </div>
      <div class="info-cell">
        <span class="info-lbl">Total Advances</span>
        <span class="info-val font-mono" style="color:#b45309;">${escapeHtml(cur)} ${advTotal.toLocaleString()}</span>
      </div>
      <div class="info-cell">
        <span class="info-lbl">Current Advance Balance</span>
        <span class="info-val font-mono" style="color:${currentAdvBalance > 0 ? '#b45309' : '#0f172a'};">${escapeHtml(cur)} ${currentAdvBalance.toLocaleString()}</span>
      </div>
      <div class="info-cell">
        <span class="info-lbl">Latest Net Salary Paid</span>
        <span class="info-val font-mono" style="color:#15803d;">${escapeHtml(cur)} ${latestNet.toLocaleString()}</span>
      </div>
      <div class="info-cell">
        <span class="info-lbl">Statement Period</span>
        <span class="info-val" style="color:#1e3a8a;font-size:10px;">${escapeHtml(periodTitle)}</span>
      </div>
    </div>

    <!-- Section 2: Advance Pay Records -->
    <div class="section-title">
      <span>Advance Pay Records (${advList.length})</span>
      <span style="font-weight:700;color:#b45309;">Total: ${cur} ${advTotal.toLocaleString()}</span>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:30px;text-align:center;">#</th>
          <th style="width:90px;">Date</th>
          <th style="width:110px;text-align:right;">Amount</th>
          <th>Reason / Notes</th>
          <th style="width:110px;">Logged By</th>
        </tr>
      </thead>
      <tbody>${advRowsHtml}</tbody>
      <tfoot>
        <tr class="total-row">
          <td colspan="2" style="text-align:right;text-transform:uppercase;font-size:10px;">Total Advances</td>
          <td style="text-align:right;color:#b45309;font-weight:700;font-family:monospace;">${cur} ${advTotal.toLocaleString()}</td>
          <td colspan="2"></td>
        </tr>
      </tfoot>
    </table>

    <!-- Section 3 & 4: Salary Pay Records with Clear Calculation Display -->
    <div class="section-title">
      <span>Salary Pay Records (${salList.length})</span>
      <span style="font-weight:700;color:#166534;">Total Net Paid: ${cur} ${salTotal.toLocaleString()}</span>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:25px;text-align:center;">#</th>
          <th style="width:110px;">Salary Period</th>
          <th style="width:80px;">Paid Date</th>
          <th style="width:95px;text-align:right;">Gross Salary</th>
          <th style="width:95px;text-align:right;">Advances Deducted</th>
          <th style="width:95px;text-align:right;">Net Paid</th>
          <th>Notes</th>
          <th style="width:90px;">Logged By</th>
        </tr>
      </thead>
      <tbody>${salRowsHtml}</tbody>
      <tfoot>
        <tr class="total-row">
          <td colspan="5" style="text-align:right;text-transform:uppercase;font-size:10px;">Total Net Salaries Paid</td>
          <td style="text-align:right;color:#166534;font-weight:700;font-family:monospace;">${cur} ${salTotal.toLocaleString()}</td>
          <td colspan="2"></td>
        </tr>
      </tfoot>
    </table>

    <!-- Section 5: Payroll Summary Box -->
    <div class="summary-card">
      <div class="summary-title">Payroll Summary</div>
      <div class="summary-grid">
        <div class="summary-item">
          <span class="summary-item-label">Monthly Salary</span>
          <div class="summary-item-value">${cur} ${targetEmp.salary.toLocaleString()}</div>
        </div>
        <div class="summary-item">
          <span class="summary-item-label">Total Advances</span>
          <div class="summary-item-value" style="color:#b45309;">${cur} ${advTotal.toLocaleString()}</div>
        </div>
        <div class="summary-item">
          <span class="summary-item-label">Advances Recovered</span>
          <div class="summary-item-value" style="color:#b45309;">${cur} ${advRecovered.toLocaleString()}</div>
        </div>
        <div class="summary-item">
          <span class="summary-item-label">Salary After Advances</span>
          <div class="summary-item-value">${cur} ${salBal.toLocaleString()}</div>
        </div>
        <div class="summary-item summary-item-highlight">
          <span class="summary-item-label" style="color:#166534;">NET SALARY PAID</span>
          <div class="summary-item-value">${cur} ${salTotal.toLocaleString()}</div>
        </div>
      </div>
    </div>

    <!-- Section 6: Official Authority Verification Details -->
    <div class="signatures-row">
      <div class="sig-box">
        <div class="sig-title">Prepared By</div>
        <div class="sig-name">${escapeHtml(preparedByName)}</div>
        <div class="sig-sub">${escapeHtml(preparedByRole)}</div>
      </div>
      <div class="sig-box">
        <div class="sig-title">Employee Name</div>
        <div class="sig-name">${escapeHtml(employeeFullName)}</div>
        <div class="sig-sub">Position: ${escapeHtml(targetEmp.role)}</div>
      </div>
      <div class="sig-box">
        <div class="sig-title">Authorized By</div>
        <div class="sig-name">${escapeHtml(authorizedByName)}</div>
        <div class="sig-sub">${escapeHtml(authorizedByRole)}</div>
      </div>
      <div class="sig-box">
        <div class="sig-title">Date</div>
        <div class="sig-name">${escapeHtml(currentDateFormatted)}</div>
        <div class="sig-sub">Official System Timestamp</div>
      </div>
    </div>

    <!-- Footer -->
    <div class="footer">
      <span>&copy; ${new Date().getFullYear()} ${escapeHtml(companyName)}. All rights reserved. Powered by MsikaFlo &middot; Indelible Technologies &middot; Generated on: ${escapeHtml(new Date().toLocaleString())} &middot; Official Employee Payroll Record</span>
    </div>
  </div>
  <script>window.onload = function(){ window.print(); }</script>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  // WhatsApp share: capture styled payroll document as image and share or fallback to download
  const handleWhatsAppShare = async (targetEmp: Employee) => {
    setIsSharingPayroll(true);
    const toastId = toast.loading('Generating payroll statement card...');
    try {
      const isFiltered = hasActiveFilter;
      const advList = isFiltered ? filteredAdv : (targetEmp.advanceHistory || []).filter(r => !r.isDeleted);
      const salList = isFiltered ? filteredSal : (targetEmp.salaryHistory || []);
      const advTotal = advList.reduce((s, r) => s + r.amount, 0);
      const salTotal = salList.reduce((s, r) => s + r.netPaid, 0);
      const advRecovered = salList.reduce((s, r) => s + getSalaryDeduction(r), 0);
      const latestNet = salList.length > 0 ? [...salList].sort((a, b) => b.createdAt - a.createdAt)[0].netPaid : 0;
      
      const allActiveAdv = (targetEmp.advanceHistory || []).filter(r => !r.isDeleted);
      const allTotalAdvances = allActiveAdv.reduce((s, r) => s + r.amount, 0);
      const allTotalRecovered = (targetEmp.salaryHistory || []).reduce((s, r) => s + getSalaryDeduction(r), 0);
      const currentAdvBalance = Math.max(0, allTotalAdvances - allTotalRecovered);
      const salBal = Math.max(0, targetEmp.salary - currentAdvBalance);

      let periodTitle = 'ALL TIME';
      if (historyPreset === 'THIS_MONTH') periodTitle = `THIS MONTH (${thisMonthName.toUpperCase()} ${now.getFullYear()})`;
      else if (historyPreset === 'LAST_MONTH') periodTitle = `LAST MONTH (${lastMonthName.toUpperCase()} ${lastMonthDate.getFullYear()})`;
      else if (historyPreset === 'MONTH' && historySelectedMonth) {
        const parts = historySelectedMonth.split('-');
        if (parts.length === 2) {
          const d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
          periodTitle = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }).toUpperCase();
        } else {
          periodTitle = historySelectedMonth;
        }
      } else if (historyPreset === 'CUSTOM') {
        periodTitle = `${historyStartDate || 'START'} TO ${historyEndDate || 'TODAY'}`;
      }

      const preparedByName = user?.name || 'Administrator';
      const preparedByRole = user?.role === 'ADMIN' ? 'Administrator' : user?.role === 'MANAGER' ? 'Manager' : 'Accountant / Cashier';
      const employeeFullName = `${targetEmp.firstName} ${targetEmp.lastName}`;
      const authorizedByName = (user?.role === 'ADMIN' || user?.role === 'MANAGER')
        ? (user?.name || 'Managing Director')
        : 'Managing Director / Management';
      const authorizedByRole = (user?.role === 'ADMIN' || user?.role === 'MANAGER')
        ? (user?.role === 'ADMIN' ? 'Managing Director' : 'General Manager')
        : 'Authorized Authority';
      const currentDateFormatted = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });

      const container = document.createElement('div');
      container.style.position = 'fixed';
      container.style.left = '-9999px';
      container.style.top = '0';
      container.style.width = '700px';
      container.style.background = '#ffffff';
      container.style.color = '#0f172a';
      container.style.fontFamily = 'system-ui, -apple-system, sans-serif';
      container.style.padding = '24px';
      container.style.borderRadius = '14px';
      container.style.boxShadow = '0 10px 25px rgba(0,0,0,0.1)';

      const advRowsHtml = advList.length
        ? advList.map((r, i) => `
          <tr style="border-bottom:1px solid #f1f5f9;">
            <td style="padding:6px;color:#64748b;font-size:11px;">#${i + 1}</td>
            <td style="padding:6px;font-size:11px;font-weight:600;">${escapeHtml(r.date)}</td>
            <td style="padding:6px;font-size:11px;color:#b45309;font-weight:700;text-align:right;">${escapeHtml(cur)} ${r.amount.toLocaleString()}</td>
            <td style="padding:6px;font-size:11px;color:#475569;">${escapeHtml(r.notes || '—')}</td>
            <td style="padding:6px;font-size:10px;color:#94a3b8;">${escapeHtml(r.loggedBy)}</td>
          </tr>
        `).join('')
        : '<tr><td colspan="5" style="padding:10px;text-align:center;color:#94a3b8;font-size:11px;">No advance payments recorded.</td></tr>';

      const salRowsHtml = salList.length
        ? salList.map((r, i) => {
            const gross = getSalaryGross(r);
            const deduction = getSalaryDeduction(r);
            const period = formatSalaryMonth(r);
            return `
            <tr style="border-bottom:1px solid #f1f5f9;">
              <td style="padding:6px;color:#64748b;font-size:11px;">#${i + 1}</td>
              <td style="padding:6px;font-size:11px;font-weight:700;color:#1e3a8a;">${escapeHtml(period)}</td>
              <td style="padding:6px;font-size:10.5px;color:#475569;">${escapeHtml(r.date)}</td>
              <td style="padding:6px;font-size:11px;text-align:right;">${escapeHtml(cur)} ${gross.toLocaleString()}</td>
              <td style="padding:6px;font-size:11px;color:${deduction > 0 ? '#b45309' : '#64748b'};text-align:right;">${deduction > 0 ? `-${escapeHtml(cur)} ${deduction.toLocaleString()}` : '—'}</td>
              <td style="padding:6px;font-size:11px;font-weight:700;color:#15803d;text-align:right;">${escapeHtml(cur)} ${r.netPaid.toLocaleString()}</td>
              <td style="padding:6px;font-size:11px;color:#475569;">${escapeHtml(r.notes || '—')}</td>
            </tr>`;
          }).join('')
        : '<tr><td colspan="7" style="padding:10px;text-align:center;color:#94a3b8;font-size:11px;">No salary payments recorded.</td></tr>';

      container.innerHTML = `
        <div style="border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;">
          <div style="display:flex;align-items:center;gap:10px;">
            ${safeMediaSrc(settings.companyLogo) ? `<img src="${safeMediaSrc(settings.companyLogo)}" style="max-height:42px;max-width:110px;object-fit:contain;background:#fff;padding:2px;border-radius:4px;" />` : ''}
            <div>
              <h2 style="margin:0;font-size:18px;font-weight:800;color:#0f172a;">${escapeHtml(companyName)}</h2>
              <div style="font-size:12px;font-weight:700;color:#1e3a8a;margin-top:2px;">EMPLOYEE PAYROLL HISTORY &middot; <span style="font-size:11px;color:#047857;">${escapeHtml(periodTitle)}</span></div>
            </div>
          </div>
          <div style="text-align:right;">
            <span style="display:inline-block;padding:2px 8px;background:#dbeafe;color:#1e40af;font-weight:700;font-size:11px;border-radius:10px;">${escapeHtml(targetEmp.role)}</span>
            <div style="font-size:10px;color:#94a3b8;margin-top:2px;">ID: ${escapeHtml(targetEmp.id)}</div>
          </div>
        </div>

        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;margin-bottom:14px;">
          <div style="font-size:16px;font-weight:800;color:#0f172a;margin-bottom:8px;">${escapeHtml(targetEmp.firstName)} ${escapeHtml(targetEmp.lastName)}</div>
          <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:8px;font-size:11px;">
            <div style="background:#fff;padding:6px 8px;border-radius:6px;border:1px solid #e2e8f0;">
              <span style="font-size:9px;color:#64748b;font-weight:600;display:block;">MONTHLY SALARY</span>
              <strong style="color:#0f172a;">${cur} ${targetEmp.salary.toLocaleString()}</strong>
            </div>
            <div style="background:#fff;padding:6px 8px;border-radius:6px;border:1px solid #e2e8f0;">
              <span style="font-size:9px;color:#64748b;font-weight:600;display:block;">TOTAL ADVANCES</span>
              <strong style="color:#b45309;">${cur} ${advTotal.toLocaleString()}</strong>
            </div>
            <div style="background:#fff;padding:6px 8px;border-radius:6px;border:1px solid #e2e8f0;">
              <span style="font-size:9px;color:#64748b;font-weight:600;display:block;">ADVANCE BALANCE</span>
              <strong style="color:${currentAdvBalance > 0 ? '#b45309' : '#0f172a'};">${cur} ${currentAdvBalance.toLocaleString()}</strong>
            </div>
            <div style="background:#fff;padding:6px 8px;border-radius:6px;border:1px solid #e2e8f0;">
              <span style="font-size:9px;color:#64748b;font-weight:600;display:block;">LATEST NET PAID</span>
              <strong style="color:#15803d;">${cur} ${latestNet.toLocaleString()}</strong>
            </div>
          </div>
        </div>

        <div style="margin-bottom:14px;">
          <div style="font-size:12px;font-weight:800;color:#92400e;margin-bottom:4px;display:flex;justify-content:space-between;">
            <span>Advance Pay Records (${advList.length})</span>
            <span>Total: ${cur} ${advTotal.toLocaleString()}</span>
          </div>
          <table style="width:100%;border-collapse:collapse;text-align:left;">
            <thead>
              <tr style="background:#fef3c7;color:#92400e;font-size:9.5px;text-transform:uppercase;">
                <th style="padding:5px;">#</th>
                <th style="padding:5px;">Date</th>
                <th style="padding:5px;text-align:right;">Amount</th>
                <th style="padding:5px;">Notes</th>
                <th style="padding:5px;">Logged By</th>
              </tr>
            </thead>
            <tbody>${advRowsHtml}</tbody>
          </table>
        </div>

        <div style="margin-bottom:14px;">
          <div style="font-size:12px;font-weight:800;color:#166534;margin-bottom:4px;display:flex;justify-content:space-between;">
            <span>Salary Pay Records (${salList.length})</span>
            <span>Total Net Paid: ${cur} ${salTotal.toLocaleString()}</span>
          </div>
          <table style="width:100%;border-collapse:collapse;text-align:left;">
            <thead>
              <tr style="background:#dcfce7;color:#166534;font-size:9.5px;text-transform:uppercase;">
                <th style="padding:5px;">#</th>
                <th style="padding:5px;">Period</th>
                <th style="padding:5px;">Paid Date</th>
                <th style="padding:5px;text-align:right;">Gross</th>
                <th style="padding:5px;text-align:right;">Deduction</th>
                <th style="padding:5px;text-align:right;">Net Paid</th>
                <th style="padding:5px;">Notes</th>
              </tr>
            </thead>
            <tbody>${salRowsHtml}</tbody>
          </table>
        </div>

        <!-- Payroll Summary Box -->
        <div style="background:#f8fafc;border:1.5px solid #0f172a;border-radius:8px;padding:10px;margin-bottom:12px;">
          <div style="font-size:11px;font-weight:800;color:#0f172a;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px;">Payroll Summary</div>
          <div style="display:grid;grid-template-columns:repeat(5, 1fr);gap:6px;text-align:center;font-size:10px;">
            <div style="background:#fff;border:1px solid #cbd5e1;padding:4px;border-radius:4px;">
              <span style="color:#64748b;font-weight:600;display:block;">MONTHLY SALARY</span>
              <strong style="font-size:11px;color:#0f172a;">${cur} ${targetEmp.salary.toLocaleString()}</strong>
            </div>
            <div style="background:#fff;border:1px solid #cbd5e1;padding:4px;border-radius:4px;">
              <span style="color:#64748b;font-weight:600;display:block;">TOTAL ADVANCES</span>
              <strong style="font-size:11px;color:#b45309;">${cur} ${advTotal.toLocaleString()}</strong>
            </div>
            <div style="background:#fff;border:1px solid #cbd5e1;padding:4px;border-radius:4px;">
              <span style="color:#64748b;font-weight:600;display:block;">ADVANCES RECOVERED</span>
              <strong style="font-size:11px;color:#b45309;">${cur} ${advRecovered.toLocaleString()}</strong>
            </div>
            <div style="background:#fff;border:1px solid #cbd5e1;padding:4px;border-radius:4px;">
              <span style="color:#64748b;font-weight:600;display:block;">SALARY AFTER ADVANCES</span>
              <strong style="font-size:11px;color:#0f172a;">${cur} ${salBal.toLocaleString()}</strong>
            </div>
            <div style="background:#f0fdf4;border:1px solid #16a34a;padding:4px;border-radius:4px;">
              <span style="color:#166534;font-weight:700;display:block;">NET SALARY PAID</span>
              <strong style="font-size:12px;color:#15803d;">${cur} ${salTotal.toLocaleString()}</strong>
            </div>
          </div>
        </div>

        <!-- Authority Verification Cards -->
        <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:8px;margin-bottom:12px;border-top:1px solid #cbd5e1;padding-top:10px;">
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:6px 8px;">
            <div style="font-size:8px;font-weight:700;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;padding-bottom:2px;margin-bottom:3px;">Prepared By</div>
            <div style="font-size:10.5px;font-weight:800;color:#0f172a;">${escapeHtml(preparedByName)}</div>
            <div style="font-size:8.5px;color:#64748b;">${escapeHtml(preparedByRole)}</div>
          </div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:6px 8px;">
            <div style="font-size:8px;font-weight:700;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;padding-bottom:2px;margin-bottom:3px;">Employee Name</div>
            <div style="font-size:10.5px;font-weight:800;color:#0f172a;">${escapeHtml(employeeFullName)}</div>
            <div style="font-size:8.5px;color:#64748b;">Position: ${escapeHtml(targetEmp.role)}</div>
          </div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:6px 8px;">
            <div style="font-size:8px;font-weight:700;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;padding-bottom:2px;margin-bottom:3px;">Authorized By</div>
            <div style="font-size:10.5px;font-weight:800;color:#0f172a;">${escapeHtml(authorizedByName)}</div>
            <div style="font-size:8.5px;color:#64748b;">${escapeHtml(authorizedByRole)}</div>
          </div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:6px 8px;">
            <div style="font-size:8px;font-weight:700;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;padding-bottom:2px;margin-bottom:3px;">Date</div>
            <div style="font-size:10.5px;font-weight:800;color:#0f172a;">${escapeHtml(currentDateFormatted)}</div>
            <div style="font-size:8.5px;color:#64748b;">Official Timestamp</div>
          </div>
        </div>

        <div style="border-top:1px solid #e2e8f0;padding-top:7px;font-size:9px;color:#94a3b8;text-align:center;">
          &copy; ${new Date().getFullYear()} ${escapeHtml(companyName)}. All rights reserved. Powered by MsikaFlo &middot; Indelible Technologies &middot; Generated on ${escapeHtml(new Date().toLocaleString())} &middot; Official Employee Payroll Record
        </div>
      `;

      document.body.appendChild(container);
      const canvas = await html2canvas(container, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
      document.body.removeChild(container);

      canvas.toBlob(async (blob) => {
        if (!blob) {
          toast.error('Could not generate image.', { id: toastId });
          setIsSharingPayroll(false);
          return;
        }

        const fileName = `Payroll_History_${targetEmp.firstName}_${targetEmp.lastName}_${new Date().toISOString().slice(0, 10)}.png`;
        const file = new File([blob], fileName, { type: 'image/png' });

        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: `Payroll History — ${targetEmp.firstName} ${targetEmp.lastName}`,
              text: `Payroll History statement for ${targetEmp.firstName} ${targetEmp.lastName} (${companyName})`,
            });
            toast.success('Shared successfully!', { id: toastId });
          } catch (err: any) {
            if (err.name !== 'AbortError') toast.error('Sharing failed', { id: toastId });
            else toast.dismiss(toastId);
          }
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fileName;
          a.click();
          URL.revokeObjectURL(url);
          toast.success('Payroll History image downloaded!', { id: toastId });
        }
        setIsSharingPayroll(false);
      }, 'image/png');
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to generate statement image: ' + err.message, { id: toastId });
      setIsSharingPayroll(false);
    }
  };

  return (
    <div className="p-1.5 sm:p-3 md:p-8 bg-background min-h-full pb-24 space-y-6 w-full">
      {/* Top Navigation Bar */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/employees')}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-card border rounded-xl text-xs sm:text-sm font-semibold text-gray-700 hover:bg-muted transition cursor-pointer shadow-xs"
          >
            <ArrowLeft size={16} />
            <span>Staff Directory</span>
          </button>
          <button
            type="button"
            onClick={() => navigate(`/employees/${emp.id}`)}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-card border rounded-xl text-xs sm:text-sm font-semibold text-gray-700 hover:bg-muted transition cursor-pointer shadow-xs"
          >
            <span>View Profile</span>
          </button>
        </div>

        {/* Action Buttons: Generate Payslip, WhatsApp & Print */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate(`/employees/${emp.id}/payslip`)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-semibold transition shadow-xs cursor-pointer"
            title="View Monthly Payslip document"
          >
            <FileText size={16} />
            <span>Generate Payslip</span>
          </button>
          <button
            type="button"
            onClick={() => handleWhatsAppShare(emp)}
            disabled={isSharingPayroll}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-semibold transition shadow-xs cursor-pointer"
            title="Share full statement image"
          >
            {isSharingPayroll ? <Loader2 size={16} className="animate-spin" /> : <Share2 size={16} />}
            <span>{isSharingPayroll ? 'Creating...' : 'WhatsApp'}</span>
          </button>
          <button
            type="button"
            onClick={() => handlePrintPayrollHistory(emp)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-card hover:bg-muted text-gray-700 border rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer shadow-xs"
            title="Print full statement or save as PDF"
          >
            <Printer size={16} />
            <span>Print Statement</span>
          </button>
        </div>
      </div>

      {/* Main Container */}
      <div className="bg-card rounded-2xl shadow-sm border overflow-hidden">
        {/* Section 1: Improved Employee Payroll History Header */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-950 text-white p-5 sm:p-7">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              {settings.companyLogo ? (
                <img
                  src={settings.companyLogo}
                  alt={companyName}
                  className="h-12 w-auto max-w-[120px] object-contain rounded-xl bg-white p-1 shadow-sm shrink-0"
                />
              ) : (
                <span className="p-2.5 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 shrink-0">
                  <History size={22} />
                </span>
              )}
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-widest text-amber-400 block">
                    EMPLOYEE PAYROLL HISTORY
                  </span>
                  <span className="text-white/40 text-xs">&bull;</span>
                  <span className="text-[11px] font-bold text-blue-200 uppercase tracking-wider">
                    {companyName}
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold leading-tight text-white mt-0.5">
                  {emp.firstName} {emp.lastName}
                </h1>
                <p className="text-xs text-blue-200 mt-0.5">
                  Position: <strong className="text-white font-medium">{emp.role}</strong> &bull; ID: <strong className="font-mono text-white">{emp.id}</strong>
                  {emp.department ? <> &bull; Dept: <strong className="text-white font-medium">{emp.department}</strong></> : null}
                </p>
              </div>
            </div>

            <div className="text-right">
              <span className="text-xs text-blue-200 block">Monthly Base Salary</span>
              <span className="text-xl sm:text-2xl font-bold font-mono text-white">
                {cur} {emp.salary.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Dynamic Header Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/10 backdrop-blur-xs">
              <span className="text-blue-200 text-[10px] font-semibold uppercase tracking-wider block">Monthly Salary</span>
              <span className="font-bold font-mono text-sm sm:text-base text-white">{cur} {emp.salary.toLocaleString()}</span>
            </div>
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/10 backdrop-blur-xs">
              <span className="text-blue-200 text-[10px] font-semibold uppercase tracking-wider block">Total Advances</span>
              <span className="font-bold font-mono text-sm sm:text-base text-amber-300">
                {cur} {totalAdvances.toLocaleString()}
              </span>
            </div>
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/10 backdrop-blur-xs">
              <span className="text-blue-200 text-[10px] font-semibold uppercase tracking-wider block">Current Advance Balance</span>
              <span className={`font-bold font-mono text-sm sm:text-base ${currentAdvanceBalance > 0 ? 'text-amber-300' : 'text-slate-300'}`}>
                {cur} {currentAdvanceBalance.toLocaleString()}
              </span>
            </div>
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/10 backdrop-blur-xs">
              <span className="text-blue-200 text-[10px] font-semibold uppercase tracking-wider block">Net Paid (This Month)</span>
              <span className={`font-bold font-mono text-sm sm:text-base ${netSalaryThisMonth > 0 ? 'text-emerald-300' : 'text-slate-300'}`}>
                {cur} {netSalaryThisMonth.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Sub-tabs: Advances vs Salaries vs Complete Statement */}
        <div className="flex border-b bg-muted/30 px-5 sm:px-7 gap-2 pt-2 flex-wrap">
          <button
            type="button"
            onClick={() => setHistoryTab('advances')}
            className={`py-3 px-4 font-bold text-xs sm:text-sm border-b-2 transition flex items-center gap-2 cursor-pointer ${
              historyTab === 'advances'
                ? 'border-amber-600 text-amber-700 bg-card rounded-t-xl'
                : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            <Banknote size={16} className={historyTab === 'advances' ? 'text-amber-600' : ''} />
            <span>Advance Pay Records</span>
            <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
              historyTab === 'advances' ? 'bg-amber-100 text-amber-900' : 'bg-muted text-gray-600'
            }`}>
              {activeAdv.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setHistoryTab('salaries')}
            className={`py-3 px-4 font-bold text-xs sm:text-sm border-b-2 transition flex items-center gap-2 cursor-pointer ${
              historyTab === 'salaries'
                ? 'border-green-600 text-green-700 bg-card rounded-t-xl'
                : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            <CheckCircle size={16} className={historyTab === 'salaries' ? 'text-green-600' : ''} />
            <span>Salary Pay Records</span>
            <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
              historyTab === 'salaries' ? 'bg-green-100 text-green-900' : 'bg-muted text-gray-600'
            }`}>
              {allSal.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setHistoryTab('statement')}
            className={`py-3 px-4 font-bold text-xs sm:text-sm border-b-2 transition flex items-center gap-2 cursor-pointer ${
              historyTab === 'statement'
                ? 'border-blue-600 text-blue-700 bg-card rounded-t-xl'
                : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            <History size={16} className={historyTab === 'statement' ? 'text-blue-600' : ''} />
            <span>Full History &amp; Summary</span>
          </button>
        </div>

        {/* Filter Bar */}
        <div className="p-4 sm:p-5 bg-muted/15 border-b space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* Filter Controls: Month Dropdown defaulting to This Month + All Time & Custom */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-gray-500 mr-1 flex items-center gap-1">
                <Filter size={13} /> Month:
              </span>

              {/* Month Dropdown List (defaults to This Month) */}
              <select
                value={
                  historyPreset === 'THIS_MONTH'
                    ? 'THIS_MONTH'
                    : historyPreset === 'LAST_MONTH'
                    ? 'LAST_MONTH'
                    : historyPreset === 'MONTH'
                    ? historySelectedMonth
                    : 'ALL'
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'THIS_MONTH') {
                    setHistoryPreset('THIS_MONTH');
                    setHistoryStartDate('');
                    setHistoryEndDate('');
                  } else if (val === 'LAST_MONTH') {
                    setHistoryPreset('LAST_MONTH');
                    setHistoryStartDate('');
                    setHistoryEndDate('');
                  } else if (val === 'ALL') {
                    setHistoryPreset('ALL');
                    setHistoryStartDate('');
                    setHistoryEndDate('');
                  } else if (val === 'CUSTOM') {
                    setHistoryPreset('CUSTOM');
                  } else {
                    setHistoryPreset('MONTH');
                    setHistorySelectedMonth(val);
                    setHistoryStartDate('');
                    setHistoryEndDate('');
                  }
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer shadow-xs ${
                  historyPreset === 'THIS_MONTH' || historyPreset === 'LAST_MONTH' || historyPreset === 'MONTH'
                    ? 'bg-primary text-white border-primary'
                    : 'bg-card text-gray-700 border hover:bg-muted'
                }`}
              >
                <option value="ALL" className="bg-card text-foreground font-semibold">
                  All Time (All Months)
                </option>
                <option value="THIS_MONTH" className="bg-card text-foreground font-semibold">
                  This Month ({thisMonthName})
                </option>
                <option value="LAST_MONTH" className="bg-card text-foreground font-semibold">
                  Last Month ({lastMonthName})
                </option>
                {pastMonths.map(m => (
                  <option key={m.value} value={m.value} className="bg-card text-foreground font-semibold">
                    {m.label}
                  </option>
                ))}
              </select>

              {/* Quick pill for All Time */}
              <button
                type="button"
                onClick={() => { setHistoryPreset('ALL'); setHistoryStartDate(''); setHistoryEndDate(''); }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  historyPreset === 'ALL'
                    ? 'bg-primary text-white shadow-xs'
                    : 'bg-card hover:bg-muted text-gray-700 border'
                }`}
              >
                All Time
              </button>

              {/* Quick pill for Custom Range */}
              <button
                type="button"
                onClick={() => setHistoryPreset('CUSTOM')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  historyPreset === 'CUSTOM'
                    ? 'bg-primary text-white shadow-xs'
                    : 'bg-card hover:bg-muted text-gray-700 border'
                }`}
              >
                Custom Range
              </button>
            </div>

            {/* Search Input */}
            <div className="relative w-full md:w-64">
              <Search size={14} className="absolute left-3 top-2.5 text-gray-400" />
              <input
                type="text"
                placeholder="Search notes or staff..."
                value={historySearch}
                onChange={e => setHistorySearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-card border rounded-xl focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
              />
            </div>
          </div>

          {/* Custom Date Range Inputs */}
          {historyPreset === 'CUSTOM' && (
            <div className="flex items-center gap-3 p-3 bg-muted/40 border rounded-xl flex-wrap">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-gray-500 font-medium">From:</span>
                <input
                  type="date"
                  value={historyStartDate}
                  onChange={e => setHistoryStartDate(e.target.value)}
                  className="px-2.5 py-1 text-xs border rounded-lg bg-card focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-gray-500 font-medium">To:</span>
                <input
                  type="date"
                  value={historyEndDate}
                  onChange={e => setHistoryEndDate(e.target.value)}
                  className="px-2.5 py-1 text-xs border rounded-lg bg-card focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            </div>
          )}

          {/* Active Filter Summary Bar */}
          <div className="flex items-center justify-between text-xs text-gray-500 pt-2 border-t">
            <div>
              {historyTab === 'advances' && (
                <span>
                  Showing <strong className="text-gray-900">{filteredAdv.length}</strong> of {showDeletedAdv ? deletedAdv.length : activeAdv.length} {showDeletedAdv ? 'deleted' : 'active'} advance records
                  &bull; Filtered Total: <strong className="font-mono text-amber-700">{cur} {filteredAdvTotal.toLocaleString()}</strong>
                  {!showDeletedAdv && hasActiveFilter && filteredAdv.length > 0 && filteredAdv.length < activeAdv.length && (
                    <span className="ml-2 text-amber-700 font-semibold">
                      ({activeAdv.length - filteredAdv.length} more in other periods)
                    </span>
                  )}
                </span>
              )}
              {historyTab === 'salaries' && (
                <span>
                  Showing <strong className="text-gray-900">{filteredSal.length}</strong> of {allSal.length} salary records
                  &bull; Filtered Total: <strong className="font-mono text-green-700">{cur} {filteredSalTotal.toLocaleString()}</strong>
                </span>
              )}
              {historyTab === 'statement' && (
                <span>
                  All-Time Advances: <strong className="font-mono text-amber-700">{cur} {totalAdvances.toLocaleString()}</strong>
                  &nbsp;&bull;&nbsp;
                  All-Time Salaries Paid: <strong className="font-mono text-green-700">{cur} {totalSalariesPaid.toLocaleString()}</strong>
                </span>
              )}
            </div>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setHistoryPreset('ALL');
                  setHistoryStartDate('');
                  setHistoryEndDate('');
                  setHistorySearch('');
                }}
                className="text-primary hover:underline font-semibold cursor-pointer text-xs"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>

        {/* Records List Body */}
        <div className="p-5 sm:p-7 space-y-6">
          {/* ── ADVANCES TAB BODY (Section 2: Clean Table) ── */}
          {(historyTab === 'advances' || historyTab === 'statement') && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-3">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-amber-900 flex items-center gap-2">
                    <Banknote size={16} className="text-amber-700" />
                    <span>Advance Pay Records ({filteredAdv.length})</span>
                  </h3>
                  {/* Deleted Advances Toggle Button */}
                  <button
                    type="button"
                    onClick={() => setShowDeletedAdv(!showDeletedAdv)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                      showDeletedAdv
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                    }`}
                    title="View deleted advance payments that can be restored"
                  >
                    <Trash2 size={12} />
                    <span>{showDeletedAdv ? 'Viewing Deleted' : 'Trash'}</span>
                    {deletedAdv.length > 0 && (
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        showDeletedAdv ? 'bg-white text-amber-800' : 'bg-red-100 text-red-700'
                      }`}>
                        {deletedAdv.length}
                      </span>
                    )}
                  </button>
                </div>
                <span className="text-xs font-mono font-bold text-amber-800">
                  Total: {cur} {filteredAdvTotal.toLocaleString()}
                </span>
              </div>

              {/* Deleted Advances Banner */}
              {showDeletedAdv && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-3 flex-wrap text-xs text-amber-900">
                  <div className="flex items-center gap-1.5">
                    <AlertCircle size={15} className="text-amber-600 shrink-0" />
                    <span>Showing deleted advances. You can restore any record or permanently delete it.</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {isAdmin && deletedAdv.length > 0 && (
                      <button
                        type="button"
                        onClick={handleEmptyAdvanceTrash}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer"
                      >
                        <Trash2 size={12} /> Empty Trash
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowDeletedAdv(false)}
                      className="text-amber-800 hover:underline font-semibold cursor-pointer"
                    >
                      Back to Active
                    </button>
                  </div>
                </div>
              )}

              {isAdvLoading ? (
                <div className="text-center py-10 text-gray-500 border border-dashed rounded-2xl bg-muted/20">
                  <Loader2 size={28} className="mx-auto mb-2 animate-spin text-amber-600" />
                  <p className="text-sm font-semibold text-gray-700">Loading advance payment history...</p>
                </div>
              ) : filteredAdv.length === 0 ? (
                <div className="text-center py-10 text-gray-400 border border-dashed rounded-2xl bg-muted/20 px-4">
                  <History size={36} className="mx-auto mb-2 opacity-30 text-amber-600" />
                  <p className="text-sm font-semibold text-gray-700">
                    {showDeletedAdv
                      ? 'No deleted advance records on file'
                      : activeAdv.length > 0
                        ? `No advance records in this selected period (${activeAdv.length} recorded in other periods)`
                        : 'No advance payment records on file'}
                  </p>
                  <p className="text-xs text-gray-400 mt-1 max-w-sm mx-auto">
                    {showDeletedAdv
                      ? 'Deleted advance payments will appear here and can be restored.'
                      : activeAdv.length > 0
                        ? 'Switch to All Time to view every advance payment recorded for this employee.'
                        : 'Only authentic employee advances appear here. Normal salary payments are never mixed into this section.'}
                  </p>
                  {!showDeletedAdv && activeAdv.length > 0 && hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryPreset('ALL');
                        setHistoryStartDate('');
                        setHistoryEndDate('');
                        setHistorySearch('');
                      }}
                      className="mt-3 px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl transition cursor-pointer shadow-xs"
                    >
                      Show All {activeAdv.length} Advance Record{activeAdv.length === 1 ? '' : 's'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="border rounded-xl overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-amber-50/80 text-amber-950 font-bold uppercase tracking-wider border-b border-amber-200">
                          <th className="py-2.5 px-3 w-12 text-center">#</th>
                          <th className="py-2.5 px-3 w-28">Date</th>
                          <th className="py-2.5 px-3 w-32 text-right">Amount</th>
                          <th className="py-2.5 px-3">Reason / Notes</th>
                          <th className="py-2.5 px-3 w-32">Logged By</th>
                          <th className="py-2.5 px-3 w-40 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {filteredAdv.map((rec, i) => (
                          <tr key={rec.id} className={`transition ${rec.isDeleted ? 'bg-amber-50/30 hover:bg-amber-50/50 text-gray-500' : 'hover:bg-amber-50/40'}`}>
                            <td className="py-2.5 px-3 text-center font-bold text-gray-400">
                              #{filteredAdv.length - i}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-gray-800 font-mono">
                              {rec.date}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-mono font-bold ${rec.isDeleted ? 'text-gray-400 line-through' : 'text-amber-800'}`}>
                              {cur} {rec.amount.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-gray-600">
                              <div className={rec.isDeleted ? 'line-through text-gray-400' : ''}>
                                {rec.notes || <span className="text-gray-400 italic">—</span>}
                              </div>
                              {rec.isDeleted && (
                                <span className="inline-block mt-0.5 text-[10px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-red-100 text-red-700 border border-red-200">
                                  Deleted
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-gray-500 text-[11px]">
                              {rec.loggedBy}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {isAdmin && (
                                <div className="flex items-center justify-end gap-1.5">
                                  {rec.isDeleted ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleRestoreAdvance(rec)}
                                        className="inline-flex items-center gap-1 text-green-700 hover:text-green-800 bg-green-50 hover:bg-green-100 border border-green-200 px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer"
                                        title="Restore advance"
                                      >
                                        <RotateCcw size={12} /> Restore
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handlePermanentDeleteAdvance(rec)}
                                        className="inline-flex items-center gap-1 text-red-700 hover:text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer"
                                        title="Permanently delete advance"
                                      >
                                        <Trash2 size={12} /> Delete
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteAdvance(rec)}
                                      className="text-red-400 hover:text-red-600 p-1 hover:bg-red-50 rounded-lg transition cursor-pointer"
                                      title="Delete advance"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-amber-50 border-t-2 border-amber-300 font-bold text-amber-950">
                          <td colSpan={2} className="py-2.5 px-3 text-right uppercase text-[11px]">
                            Total Advances:
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-sm text-amber-900">
                            {cur} {filteredAdvTotal.toLocaleString()}
                          </td>
                          <td colSpan={3}></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── SALARIES TAB BODY (Section 3 & 4: Clear Calculation Display) ── */}
          {(historyTab === 'salaries' || historyTab === 'statement') && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold uppercase tracking-wider text-green-900 flex items-center gap-2">
                  <CheckCircle size={16} className="text-green-700" />
                  <span>Salary Pay Records ({filteredSal.length})</span>
                </h3>
                <span className="text-xs font-mono font-bold text-green-800">
                  Total Net Paid: {cur} {filteredSalTotal.toLocaleString()}
                </span>
              </div>

              {isSalLoading ? (
                <div className="text-center py-10 text-gray-500 border border-dashed rounded-2xl bg-muted/20">
                  <Loader2 size={28} className="mx-auto mb-2 animate-spin text-green-600" />
                  <p className="text-sm font-semibold text-gray-700">Loading salary payment history...</p>
                </div>
              ) : filteredSal.length === 0 ? (
                <div className="text-center py-10 text-gray-400 border border-dashed rounded-2xl bg-muted/20 px-4">
                  <CheckCircle size={36} className="mx-auto mb-2 opacity-30 text-green-600" />
                  <p className="text-sm font-semibold text-gray-700">
                    {allSal.length > 0
                      ? `No salary records in this selected period (${allSal.length} recorded in other periods)`
                      : 'No salary payment records for this selection'}
                  </p>
                  <p className="text-xs text-gray-400 mt-1 max-w-sm mx-auto">
                    {allSal.length > 0
                      ? 'Switch to All Time to view every salary payment recorded for this employee.'
                      : 'Settled salaries recorded via "Pay Salary" appear here with full gross, advance deductions, and net payouts.'}
                  </p>
                  {allSal.length > 0 && hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryPreset('ALL');
                        setHistoryStartDate('');
                        setHistoryEndDate('');
                        setHistorySearch('');
                      }}
                      className="mt-3 px-4 py-1.5 bg-green-600 hover:bg-green-700 text-white text-xs font-bold rounded-xl transition cursor-pointer shadow-xs"
                    >
                      Show All {allSal.length} Salary Record{allSal.length === 1 ? '' : 's'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="border rounded-xl overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-green-50/80 text-green-950 font-bold uppercase tracking-wider border-b border-green-200">
                          <th className="py-2.5 px-3 w-12 text-center">#</th>
                          <th className="py-2.5 px-3 w-28">Date Paid</th>
                          <th className="py-2.5 px-3 w-32">Salary Period</th>
                          <th className="py-2.5 px-3 w-32 text-right">Gross Salary</th>
                          <th className="py-2.5 px-3 w-36 text-right">Advances Deducted</th>
                          <th className="py-2.5 px-3 w-32 text-right">Net Paid</th>
                          <th className="py-2.5 px-3">Notes</th>
                          <th className="py-2.5 px-3 w-28">Logged By</th>
                          <th className="py-2.5 px-3 w-24 text-center">Payslip</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {filteredSal.map((rec, i) => {
                          const gross = getSalaryGross(rec);
                          const deduction = getSalaryDeduction(rec);
                          return (
                            <tr key={rec.id} className="hover:bg-green-50/40 transition">
                              <td className="py-2.5 px-3 text-center font-bold text-gray-400">
                                #{filteredSal.length - i}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-gray-800 font-mono">
                                {rec.date}
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="inline-block px-2 py-0.5 bg-blue-50 text-blue-800 rounded-md border border-blue-200 text-[11px] font-bold">
                                  {formatSalaryMonth(rec)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-semibold text-gray-700">
                                {cur} {gross.toLocaleString()}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-800">
                                -{cur} {deduction.toLocaleString()}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-green-800 text-sm">
                                {cur} {rec.netPaid.toLocaleString()}
                              </td>
                              <td className="py-2.5 px-3 text-gray-600">
                                {rec.notes || <span className="text-gray-400 italic">—</span>}
                              </td>
                              <td className="py-2.5 px-3 text-gray-500 text-[11px]">
                                {rec.loggedBy}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <button
                                  type="button"
                                  onClick={() => navigate(`/employees/${emp.id}/payslip?record=${rec.id}`)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-semibold transition cursor-pointer"
                                  title="View Monthly Payslip document for this salary payment"
                                >
                                  <FileText size={12} />
                                  <span>Payslip</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-green-50 border-t-2 border-green-300 font-bold text-green-950">
                          <td colSpan={5} className="py-2.5 px-3 text-right uppercase text-[11px]">
                            Total Net Salaries Paid:
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-sm text-green-900">
                            {cur} {filteredSalTotal.toLocaleString()}
                          </td>
                          <td colSpan={3}></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── Section 5: PAYROLL SUMMARY BOX ── */}
          <div className="bg-card border-2 border-slate-800 rounded-2xl p-5 shadow-xs">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <span className="p-1.5 bg-slate-900 text-white rounded-lg">
                  <Banknote size={16} />
                </span>
                <h3 className="font-extrabold uppercase tracking-wider text-slate-900 text-sm">
                  PAYROLL SUMMARY
                </h3>
              </div>
              <span className="text-xs text-muted-foreground">
                Dynamic calculations from payroll records
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-muted/30 border rounded-xl p-3.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Monthly Salary
                </span>
                <div className="text-base font-extrabold font-mono text-slate-900 mt-1">
                  {cur} {emp.salary.toLocaleString()}
                </div>
              </div>

              <div className="bg-muted/30 border rounded-xl p-3.5">
                <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">
                  Total Advances
                </span>
                <div className="text-base font-extrabold font-mono text-amber-800 mt-1">
                  {cur} {totalAdvances.toLocaleString()}
                </div>
              </div>

              <div className="bg-muted/30 border rounded-xl p-3.5">
                <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">
                  {hasActiveFilter ? 'Advances Recovered (Period)' : 'Advances Recovered'}
                </span>
                <div className="text-base font-extrabold font-mono text-amber-800 mt-1">
                  {cur} {(hasActiveFilter ? filteredAdvancesRecovered : totalAdvancesRecovered).toLocaleString()}
                </div>
              </div>

              <div className="bg-muted/30 border rounded-xl p-3.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Salary After Advances
                </span>
                <div className="text-base font-extrabold font-mono text-slate-900 mt-1">
                  {cur} {salaryAfterAdvances.toLocaleString()}
                </div>
              </div>

              <div className="bg-emerald-50 border-2 border-emerald-500 rounded-xl p-3.5 col-span-2 sm:col-span-1">
                <span className="text-[10px] font-extrabold text-emerald-800 uppercase tracking-wider block">
                  {hasActiveFilter ? 'NET PAID (PERIOD)' : 'NET SALARY PAID'}
                </span>
                <div className="text-base sm:text-lg font-black font-mono text-emerald-700 mt-1">
                  {cur} {(hasActiveFilter ? filteredSalTotal : totalSalariesPaid).toLocaleString()}
                </div>
              </div>
            </div>

            {/* Official Authority Verification Section */}
            <div className="mt-6 pt-5 border-t border-slate-200">
              <div className="text-[11px] font-extrabold uppercase tracking-widest text-slate-500 mb-3">
                Official Authorization &amp; Verification
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Prepared By</span>
                  <div className="text-xs font-bold text-slate-900 mt-1 truncate">{user?.name || user?.email || 'Authorized Cashier'}</div>
                  <div className="text-[10px] text-slate-500 uppercase">{user?.role || 'STAFF'}</div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Employee Name</span>
                  <div className="text-xs font-bold text-slate-900 mt-1 truncate">{emp.firstName} {emp.lastName}</div>
                  <div className="text-[10px] text-slate-500">ID: {emp.id}</div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Authorized By</span>
                  <div className="text-xs font-bold text-slate-900 mt-1 truncate">{isAdmin ? (user?.name || 'Administrator') : 'Finance / Admin Directorate'}</div>
                  <div className="text-[10px] text-slate-500">{isAdmin ? 'ADMINISTRATOR' : 'HEAD OFFICE'}</div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Date / Timestamp</span>
                  <div className="text-xs font-bold font-mono text-slate-900 mt-1">{new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
                  <div className="text-[10px] text-slate-500">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                </div>
              </div>
            </div>

            {/* Official footer — lighter and cleaner, matching system standard */}
            <div className="mt-6 pt-3 border-t border-slate-100 text-center space-y-0.5">
              <p className="text-[11px] text-slate-500 font-medium">
                &copy; {new Date().getFullYear()} {companyName}. All rights reserved. Powered by MsikaFlo &middot; Indelible Technologies
              </p>
              <p className="text-[10px] text-slate-400">
                Generated on {new Date().toLocaleString()} &middot; Official Employee Payroll Record
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
