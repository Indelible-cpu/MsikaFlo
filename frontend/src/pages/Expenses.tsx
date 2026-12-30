import { useState, useEffect, useMemo } from 'react';
import { Plus, Receipt, X, Trash2, Share2, Printer, Filter, Search, Loader2, RotateCcw, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import html2canvas from 'html2canvas-pro';
import { useSettingsStore } from '../store/settingsStore';
import { useExpenseStore, getLocalDateString } from '../store/dataStore';
import { useAuditStore } from '../store/auditStore';
import { useAuthStore } from '../store/authStore';
import { escapeHtml } from '../utils/htmlEscape';

const BASE_CATEGORIES = [
  'Store Supplies', 'Transport', 'Electricity', 'Printing', 'Maintenance',
  'Staff Meal', 'Internet', 'Airtime', 'Rent', 'Salary / Advance Pay', 'Other'
];

const today = getLocalDateString();

type DatePreset = 'today' | 'yesterday' | 'this_week' | 'this_month' | 'last_month' | 'all' | 'custom';

export default function Expenses() {
  const { expenses, isLoading, addExpense, deleteExpense, restoreExpense, loadExpenses } = useExpenseStore();
  const { addLog } = useAuditStore();
  const settings = useSettingsStore();
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';

  const emptyForm = () => ({ category: 'Store Supplies', description: '', amount: 0, loggedBy: user?.name || 'Unknown' });

  useEffect(() => {
    loadExpenses();
  }, []);
  
  // Sync loggedBy whenever user loads (auth may not be ready on first render)
  useEffect(() => {
    if (user?.name) {
      setForm(f => ({ ...f, loggedBy: user.name! }));
    }
  }, [user?.name]);

  // Filtering State
  const [datePreset, setDatePreset] = useState<DatePreset>('today');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [viewTrash, setViewTrash] = useState(false); // Toggle to view deleted expenses / advances

  const [showModal, setShowModal] = useState(false);
  const [isSharingExpenses, setIsSharingExpenses] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Dynamic categories including any existing categories from expenses
  const allCategories = useMemo(() => {
    const set = new Set<string>(BASE_CATEGORIES);
    expenses.forEach(e => {
      if (e.category) set.add(e.category);
    });
    return Array.from(set);
  }, [expenses]);

  // Handle Preset Changes
  const applyPreset = (preset: DatePreset) => {
    setDatePreset(preset);
    const now = new Date();
    const toLocalDateStr = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    
    if (preset === 'today') {
      const d = toLocalDateStr(now);
      setStartDate(d);
      setEndDate(d);
    } else if (preset === 'yesterday') {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      const d = toLocalDateStr(y);
      setStartDate(d);
      setEndDate(d);
    } else if (preset === 'this_week') {
      const d = new Date();
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Monday
      const monday = new Date(d.setDate(diff));
      setStartDate(toLocalDateStr(monday));
      setEndDate(toLocalDateStr(new Date()));
    } else if (preset === 'this_month') {
      const start = toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
      const end = toLocalDateStr(now);
      setStartDate(start);
      setEndDate(end);
    } else if (preset === 'last_month') {
      const start = toLocalDateStr(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      const end = toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 0));
      setStartDate(start);
      setEndDate(end);
    } else if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    }
  };

  // Count of deleted records
  const deletedCount = useMemo(() => expenses.filter(e => e.isDeleted).length, [expenses]);

  // Filtered expenses (separates active from trash)
  const filtered = useMemo(() => {
    return expenses.filter(e => {
      // Trash toggle filter:
      // In active mode, hide deleted records.
      // In trash mode, show ONLY deleted records.
      if (viewTrash ? !e.isDeleted : e.isDeleted) {
        return false;
      }

      // Date filter
      if (datePreset === 'all') {
        // all time
      } else if (datePreset === 'today' || datePreset === 'yesterday') {
        if (startDate && e.date !== startDate) return false;
      } else {
        if (startDate && e.date < startDate) return false;
        if (endDate && e.date > endDate) return false;
      }

      // Category filter
      if (categoryFilter !== 'ALL' && e.category !== categoryFilter) {
        return false;
      }

      // Search term
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const descMatch = (e.description || '').toLowerCase().includes(term);
        const catMatch = (e.category || '').toLowerCase().includes(term);
        const loggedByMatch = (e.loggedBy || '').toLowerCase().includes(term);
        if (!descMatch && !catMatch && !loggedByMatch) return false;
      }

      return true;
    });
  }, [expenses, viewTrash, datePreset, startDate, endDate, categoryFilter, searchTerm]);

  const totalFiltered = useMemo(() => {
    return filtered.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  }, [filtered]);

  // Breakdown by Category for summaries
  const categoryTotals = useMemo(() => {
    const map: Record<string, number> = {};
    filtered.forEach(e => {
      const cat = e.category || 'Other';
      map[cat] = (map[cat] || 0) + (Number(e.amount) || 0);
    });
    return map;
  }, [filtered]);

  // Active filter range description for reports / share
  const activeRangeDescription = useMemo(() => {
    if (datePreset === 'all') return 'All Time';
    if (datePreset === 'today') return `Today (${startDate})`;
    if (datePreset === 'yesterday') return `Yesterday (${startDate})`;
    if (datePreset === 'this_week') return `This Week (${startDate} to ${endDate})`;
    if (datePreset === 'this_month') return `This Month (${startDate} to ${endDate})`;
    if (datePreset === 'last_month') return `Last Month (${startDate} to ${endDate})`;
    return `Date Range: ${startDate || 'Start'} to ${endDate || 'Now'}`;
  }, [datePreset, startDate, endDate]);

  // WhatsApp Share handler: generates a visual image card and shares via navigator.share or download
  const handleWhatsAppShare = async () => {
    setIsSharingExpenses(true);
    const toastId = toast.loading('Generating expense report image...');
    try {
      const cur = settings.currency;
      const catSummaryRows = Object.entries(categoryTotals).map(([cat, amt]) => `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:6px 8px;font-size:12px;font-weight:600;color:#334155;">${escapeHtml(cat)}</td>
          <td style="padding:6px 8px;font-size:12px;font-weight:700;text-align:right;color:#0f172a;">${escapeHtml(cur)} ${amt.toLocaleString()}</td>
          <td style="padding:6px 8px;font-size:11px;color:#64748b;text-align:right;">${totalFiltered > 0 ? ((amt / totalFiltered) * 100).toFixed(1) : '0'}%</td>
        </tr>
      `).join('');

      const topEntries = filtered.slice(0, 18).map((e, idx) => `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:6px 4px;font-size:11px;color:#64748b;text-align:center;">#${idx + 1}</td>
          <td style="padding:6px 8px;font-size:11px;font-weight:600;color:#334155;">${escapeHtml(e.date)}</td>
          <td style="padding:6px 8px;font-size:11px;color:#2563eb;font-weight:600;">${escapeHtml(e.category)}</td>
          <td style="padding:6px 8px;font-size:11px;color:#0f172a;">${escapeHtml(e.description)}</td>
          <td style="padding:6px 8px;font-size:11px;color:#64748b;">${escapeHtml(e.loggedBy)}</td>
          <td style="padding:6px 8px;font-size:12px;font-weight:700;color:#dc2626;text-align:right;">${escapeHtml(cur)} ${e.amount.toLocaleString()}</td>
        </tr>
      `).join('');

      const moreText = filtered.length > 18 ? `<div style="text-align:center;padding:8px;font-size:11px;color:#64748b;">...and ${filtered.length - 18} more records.</div>` : '';

      const container = document.createElement('div');
      container.style.position = 'fixed';
      container.style.left = '-9999px';
      container.style.top = '0';
      container.style.width = '680px';
      container.style.background = '#ffffff';
      container.style.color = '#0f172a';
      container.style.fontFamily = 'system-ui, -apple-system, sans-serif';
      container.style.padding = '28px';
      container.style.borderRadius = '16px';
      container.style.boxShadow = '0 10px 25px rgba(0,0,0,0.1)';

      container.innerHTML = `
        <div style="border-bottom:2px solid #dc2626;padding-bottom:16px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:flex-start;">
          <div>
            <h2 style="margin:0;font-size:22px;font-weight:800;color:#1e3a8a;">${escapeHtml(settings.companyName || 'My Business')}</h2>
            <div style="font-size:13px;color:#64748b;margin-top:2px;">Business Expense &amp; Petty Cash Audit Statement</div>
          </div>
          <div style="text-align:right;">
            <span style="display:inline-block;padding:4px 12px;background:#fee2e2;color:#991b1b;font-weight:700;font-size:11px;border-radius:12px;">EXPENSE REPORT</span>
            <div style="font-size:11px;color:#64748b;margin-top:4px;">Period: ${escapeHtml(activeRangeDescription)}</div>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:18px;">
          <div style="background:#fef2f2;border:1px solid #fecaca;padding:12px;border-radius:10px;">
            <span style="font-size:10px;font-weight:700;text-transform:uppercase;color:#991b1b;display:block;">TOTAL EXPENDITURE</span>
            <strong style="font-size:18px;color:#dc2626;">${escapeHtml(cur)} ${totalFiltered.toLocaleString()}</strong>
          </div>
          <div style="background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:10px;">
            <span style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;display:block;">NUMBER OF ENTRIES</span>
            <strong style="font-size:18px;color:#0f172a;">${filtered.length} records</strong>
          </div>
          <div style="background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:10px;">
            <span style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;display:block;">CATEGORY FILTER</span>
            <strong style="font-size:13px;color:#0f172a;">${escapeHtml(categoryFilter === 'ALL' ? 'All Categories' : categoryFilter)}</strong>
          </div>
        </div>

        <div style="margin-bottom:16px;">
          <div style="font-size:12px;font-weight:800;color:#334155;text-transform:uppercase;margin-bottom:6px;border-bottom:1px solid #e2e8f0;padding-bottom:4px;">
            📊 Category Breakdown
          </div>
          <table style="width:100%;border-collapse:collapse;margin-bottom:8px;">
            <thead>
              <tr style="background:#f1f5f9;color:#475569;font-size:10px;text-transform:uppercase;">
                <th style="padding:6px 8px;text-align:left;">Category</th>
                <th style="padding:6px 8px;text-align:right;">Total</th>
                <th style="padding:6px 8px;text-align:right;">Share</th>
              </tr>
            </thead>
            <tbody>${catSummaryRows || '<tr><td colspan="3" style="padding:8px;text-align:center;">No records.</td></tr>'}</tbody>
          </table>
        </div>

        <div style="margin-bottom:16px;">
          <div style="font-size:12px;font-weight:800;color:#334155;text-transform:uppercase;margin-bottom:6px;border-bottom:1px solid #e2e8f0;padding-bottom:4px;">
            📝 Itemized Expense Records
          </div>
          <table style="width:100%;border-collapse:collapse;">
            <thead>
              <tr style="background:#f8fafc;color:#475569;font-size:10px;text-transform:uppercase;">
                <th style="padding:6px 4px;text-align:center;">#</th>
                <th style="padding:6px 8px;text-align:left;">Date</th>
                <th style="padding:6px 8px;text-align:left;">Category</th>
                <th style="padding:6px 8px;text-align:left;">Description</th>
                <th style="padding:6px 8px;text-align:left;">Logged By</th>
                <th style="padding:6px 8px;text-align:right;">Amount</th>
              </tr>
            </thead>
            <tbody>${topEntries || '<tr><td colspan="6" style="padding:10px;text-align:center;color:#888;">No expenses recorded.</td></tr>'}</tbody>
            <tfoot>
              <tr style="background:#fef2f2;font-weight:bold;border-top:2px solid #fecaca;">
                <td colspan="5" style="padding:8px;text-align:right;font-size:12px;color:#991b1b;">GRAND TOTAL</td>
                <td style="padding:8px;text-align:right;font-size:13px;color:#dc2626;">${cur} ${totalFiltered.toLocaleString()}</td>
              </tr>
            </tfoot>
          </table>
          ${moreText}
        </div>

        <div style="border-top:1px solid #e2e8f0;padding-top:10px;font-size:10px;color:#94a3b8;display:flex;justify-content:space-between;">
          <span>Generated on ${new Date().toLocaleString()} by ${user?.name || 'Staff'}</span>
          <span>${settings.companyName || 'MsikaFlo'} Accounting</span>
        </div>
      `;

      document.body.appendChild(container);
      const canvas = await html2canvas(container, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
      document.body.removeChild(container);

      canvas.toBlob(async (blob) => {
        if (!blob) {
          toast.error('Could not generate image.', { id: toastId });
          setIsSharingExpenses(false);
          return;
        }

        const fileName = `Expense_Report_${startDate || 'all'}_${endDate || 'all'}.png`;
        const file = new File([blob], fileName, { type: 'image/png' });

        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: `Expense Report — ${settings.companyName || 'MsikaFlo'}`,
              text: `Expense audit statement (${activeRangeDescription}): Total ${cur} ${totalFiltered.toLocaleString()}`,
            });
            toast.success('Shared successfully!', { id: toastId });
          } catch (err: any) {
            if (err.name !== 'AbortError') {
              toast.error('Sharing failed', { id: toastId });
            } else {
              toast.dismiss(toastId);
            }
          }
        } else {
          // Download visual card & open WhatsApp
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fileName;
          a.click();
          URL.revokeObjectURL(url);

          const summaryMsg = encodeURIComponent(
`*${settings.companyName || 'MsikaFlo'} — EXPENSE REPORT*
Period: ${activeRangeDescription}
Category: ${categoryFilter === 'ALL' ? 'All Categories' : categoryFilter}
Total Entries: ${filtered.length}
*Total Expenses: ${cur} ${totalFiltered.toLocaleString()}*

📸 *Visual Statement:* The full styled graphic expense report has been downloaded to your device (${fileName}). You can attach it directly to this chat!`
          );
          window.open(`https://wa.me/?text=${summaryMsg}`, '_blank');
          toast.success('Expense report image downloaded! Attach it to your WhatsApp chat.', { id: toastId });
        }
        setIsSharingExpenses(false);
      }, 'image/png');
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to generate image: ' + err.message, { id: toastId });
      setIsSharingExpenses(false);
    }
  };

  // Print Report handler
  const handlePrint = () => {
    const cur = settings.currency;
    const rows = filtered.length ? filtered.map((e, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td>
        <td>${escapeHtml(e.date)}</td>
        <td><strong>${escapeHtml(e.category)}</strong></td>
        <td>${escapeHtml(e.description)}</td>
        <td>${escapeHtml(e.loggedBy)}</td>
        <td style="text-align:right;font-weight:bold">${escapeHtml(cur)} ${e.amount.toLocaleString()}</td>
      </tr>
    `).join('') : '<tr><td colspan="6" style="text-align:center;padding:20px;color:#888;">No expenses found for this filter.</td></tr>';

    const catSummaryRows = Object.entries(categoryTotals).map(([cat, amt]) => `
      <tr>
        <td><strong>${escapeHtml(cat)}</strong></td>
        <td style="text-align:right">${escapeHtml(cur)} ${amt.toLocaleString()}</td>
        <td style="text-align:right">${totalFiltered > 0 ? ((amt / totalFiltered) * 100).toFixed(1) : '0'}%</td>
      </tr>
    `).join('');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>Expense Report — ${escapeHtml(settings.companyName || 'MsikaFlo')}</title>
  <style>
    body { font-family: Arial, sans-serif; font-size: 13px; color: #111; padding: 24px; line-height: 1.4; }
    h1 { font-size: 22px; margin: 0 0 4px 0; color: #1e3a8a; }
    .subtitle { color: #555; font-size: 13px; margin-bottom: 20px; }
    .meta-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; margin-bottom: 20px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
    .meta-item { font-size: 12px; }
    .meta-item strong { display: block; font-size: 11px; text-transform: uppercase; color: #64748b; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
    th { background: #f1f5f9; text-align: left; padding: 8px 10px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 2px solid #cbd5e1; }
    td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-size: 12px; }
    .total-row { font-weight: bold; background: #f8fafc; font-size: 14px; }
    .section-title { font-size: 15px; font-weight: bold; color: #334155; margin: 24px 0 8px 0; border-bottom: 2px solid #e2e8f0; padding-bottom: 4px; }
    .footer { margin-top: 30px; font-size: 11px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 8px; display: flex; justify-content: space-between; }
    @media print { body { padding: 0; } .no-print { display: none; } }
  </style>
</head>
<body>
  <h1>${escapeHtml(settings.companyName || 'MsikaFlo')}</h1>
  <div class="subtitle">Expense &amp; Petty Cash Audit Report</div>

  <div class="meta-box">
    <div class="meta-item">
      <strong>Period</strong>
      <span>${escapeHtml(activeRangeDescription)}</span>
    </div>
    <div class="meta-item">
      <strong>Category Filter</strong>
      <span>${escapeHtml(categoryFilter === 'ALL' ? 'All Categories' : categoryFilter)}</span>
    </div>
    <div class="meta-item">
      <strong>Total Records</strong>
      <span>${filtered.length} entries</span>
    </div>
    <div class="meta-item">
      <strong>Total Expense Amount</strong>
      <span style="font-size:16px;color:#dc2626;font-weight:bold">${escapeHtml(cur)} ${totalFiltered.toLocaleString()}</span>
    </div>
  </div>

  <div class="section-title">📊 Category Breakdown</div>
  <table style="width: auto; min-width: 380px;">
    <thead>
      <tr>
        <th>Category</th>
        <th style="text-align:right">Total</th>
        <th style="text-align:right">Share</th>
      </tr>
    </thead>
    <tbody>
      ${catSummaryRows || '<tr><td colspan="3">None</td></tr>'}
    </tbody>
  </table>

  <div class="section-title">📝 Itemized Expenses</div>
  <table>
    <thead>
      <tr>
        <th style="width:30px;text-align:center">#</th>
        <th style="width:90px">Date</th>
        <th style="width:140px">Category</th>
        <th>Description</th>
        <th style="width:110px">Logged By</th>
        <th style="width:120px;text-align:right">Amount (${cur})</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
    <tfoot>
      <tr class="total-row">
        <td colspan="5" style="text-align:right">GRAND TOTAL</td>
        <td style="text-align:right;color:#dc2626">${cur} ${totalFiltered.toLocaleString()}</td>
      </tr>
    </tfoot>
  </table>

  <div class="footer">
    <span>Printed on ${escapeHtml(new Date().toLocaleString())} by ${escapeHtml(user?.name || 'Authorized Staff')}</span>
    <span>MsikaFlo Financial Accounting</span>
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

  const handleSave = async () => {
    setError('');
    if (!form.description.trim()) { setError('Description is required.'); return; }
    if (form.amount <= 0) { setError('Amount must be greater than zero.'); return; }
    
    setIsSubmitting(true);
    try {
      await addExpense({ ...form });
      toast.success('Expense logged successfully');
      setForm(emptyForm());
      setShowModal(false);
    } catch (err: any) {
      if (err.message === 'OFFLINE_QUEUED') {
        toast.warning('Offline', { description: 'Expense saved locally and will sync when online.' });
        setForm(emptyForm());
        setShowModal(false);
      } else {
        setError(err.message || 'Failed to save expense');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = (id: string, description: string, isAdvance = false) => {
    toast(isAdvance ? 'Delete salary advance payment?' : 'Remove this expense entry?', {
      description: isAdvance
        ? 'The advance will be moved to Trash and can be restored at any time. Employee advance balance will be adjusted.'
        : 'Entry will be moved to Trash and can be restored.',
      action: {
        label: 'Delete',
        onClick: async () => {
          try {
            await deleteExpense(id, false);
            addLog('DELETE_EXPENSE', `Deleted ${isAdvance ? 'salary advance' : 'expense'}: ${description}`);
            toast.success(isAdvance ? 'Salary advance deleted' : 'Expense removed', {
              description: 'You can restore it anytime from Trash.',
              action: {
                label: 'Undo',
                onClick: async () => {
                  await restoreExpense(id);
                  addLog('RESTORE_EXPENSE', `Restored ${isAdvance ? 'salary advance' : 'expense'}: ${description}`);
                  toast.success('Restored successfully');
                }
              }
            });
          } catch (err: any) {
            toast.error('Failed to delete', { description: err.message });
          }
        }
      },
      cancel: { label: 'Cancel', onClick: () => {} }
    });
  };

  const handleRestore = async (id: string, description: string, isAdvance = false) => {
    try {
      await restoreExpense(id);
      addLog('RESTORE_EXPENSE', `Restored ${isAdvance ? 'salary advance' : 'expense'}: ${description}`);
      toast.success(isAdvance ? 'Salary advance restored to active records!' : 'Expense restored successfully!');
    } catch (err: any) {
      toast.error('Failed to restore', { description: err.message });
    }
  };

  const handlePermanentDelete = (id: string, description: string) => {
    toast('Permanently delete this entry?', {
      description: 'This action cannot be undone.',
      action: {
        label: 'Delete Forever',
        onClick: async () => {
          try {
            await deleteExpense(id, true);
            addLog('PERMANENT_DELETE_EXPENSE', `Permanently deleted: ${description}`);
            toast.success('Entry permanently deleted');
          } catch (err: any) {
            toast.error('Failed to delete permanently', { description: err.message });
          }
        }
      },
      cancel: { label: 'Cancel', onClick: () => {} }
    });
  };

  return (
    <div className="p-1.5 sm:p-3 md:p-6 min-h-full pb-24">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3 mb-4 sm:mb-6">
        <div>
          <h1 className="text-xl md:text-3xl font-bold text-primary flex items-center gap-2">
            <Receipt size={26} className="sm:w-7 sm:h-7" /> Expense Management
          </h1>
          <p className="text-gray-500 mt-0.5 sm:mt-1 text-xs sm:text-sm">
            Track, filter, export, and analyze all petty cash and business operational expenses.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap self-start">
          <button
            onClick={handleWhatsAppShare}
            disabled={isSharingExpenses}
            className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white px-3 py-2 rounded-xl font-medium flex items-center gap-1.5 text-xs sm:text-sm transition shadow-sm"
            title="Share current filtered expenses via WhatsApp"
          >
            {isSharingExpenses ? <Loader2 size={16} className="animate-spin" /> : <Share2 size={16} />}
            {isSharingExpenses ? 'Generating...' : 'WhatsApp'}
          </button>
          <button
            onClick={handlePrint}
            className="bg-card hover:bg-muted border text-foreground px-3 py-2 rounded-xl font-medium flex items-center gap-1.5 text-xs sm:text-sm transition shadow-xs"
            title="Print or save as PDF"
          >
            <Printer size={16} /> Print Report
          </button>
          <button
            onClick={() => setShowModal(true)}
            className="bg-primary text-white px-3.5 py-2 rounded-xl font-semibold hover:bg-blue-700 flex items-center gap-1.5 transition shadow-sm text-xs sm:text-sm"
          >
            <Plus size={18} /> Log Expense
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4 mb-4 sm:mb-6">
        <div className="bg-card p-3.5 sm:p-5 rounded-2xl border shadow-xs sm:shadow-sm">
          <div className="text-xs sm:text-sm text-gray-500 mb-0.5 sm:mb-1">
            Total for Period ({activeRangeDescription})
          </div>
          <div className="text-2xl sm:text-3xl font-bold text-red-600 font-mono">
            {settings.currency} {totalFiltered.toLocaleString()}
          </div>
        </div>
        <div className="bg-card p-3.5 sm:p-5 rounded-2xl border shadow-xs sm:shadow-sm">
          <div className="text-xs sm:text-sm text-gray-500 mb-0.5 sm:mb-1">Number of Entries</div>
          <div className="text-2xl sm:text-3xl font-bold">{filtered.length}</div>
        </div>
        <div className="bg-card p-3.5 sm:p-5 rounded-2xl border shadow-xs sm:shadow-sm">
          <div className="text-xs sm:text-sm text-gray-500 mb-0.5 sm:mb-1">Largest Single Expense</div>
          <div className="text-2xl sm:text-3xl font-bold font-mono">
            {settings.currency} {filtered.length > 0 ? Math.max(...filtered.map(e => e.amount || 0)).toLocaleString() : '0'}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-card rounded-2xl border p-3.5 sm:p-4 mb-5 shadow-xs space-y-3">
        {/* Preset Buttons */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-bold uppercase tracking-wider text-gray-400 mr-1 flex items-center gap-1">
            <Filter size={13} /> Timeframe:
          </span>
          {([
            { id: 'today', label: 'Today' },
            { id: 'yesterday', label: 'Yesterday' },
            { id: 'this_week', label: 'This Week' },
            { id: 'this_month', label: 'This Month' },
            { id: 'last_month', label: 'Last Month' },
            { id: 'all', label: 'All Time' },
            { id: 'custom', label: 'Custom Range' },
          ] as const).map(p => (
            <button
              key={p.id}
              onClick={() => applyPreset(p.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                datePreset === p.id
                  ? 'bg-primary text-white shadow-xs'
                  : 'bg-muted/50 hover:bg-muted text-gray-700'
              }`}
            >
              {p.label}
            </button>
          ))}

          {/* Trash Toggle */}
          <button
            onClick={() => setViewTrash(!viewTrash)}
            className={`ml-auto px-3 py-1.5 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
              viewTrash
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-muted/50 hover:bg-muted text-gray-600 border'
            }`}
            title="View deleted expenses and salary advances"
          >
            <Trash2 size={13} />
            <span>{viewTrash ? 'Viewing Trash' : 'Trash'}</span>
            {deletedCount > 0 && (
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                viewTrash ? 'bg-white text-amber-800' : 'bg-red-100 text-red-700'
              }`}>
                {deletedCount}
              </span>
            )}
          </button>
        </div>

        {/* Date Inputs & Category Select & Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t">
          {/* Category Dropdown */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Filter by Category</label>
            <select
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="w-full border rounded-xl px-3 py-2 text-xs sm:text-sm bg-background focus:ring-2 focus:ring-primary outline-none"
            >
              <option value="ALL">All Categories ({expenses.length})</option>
              {allCategories.map(cat => {
                const count = expenses.filter(e => e.category === cat).length;
                return (
                  <option key={cat} value={cat}>
                    {cat} ({count})
                  </option>
                );
              })}
            </select>
          </div>

          {/* Start Date */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">From Date</label>
            <input
              type="date"
              value={startDate}
              onChange={e => {
                setDatePreset('custom');
                setStartDate(e.target.value);
              }}
              disabled={datePreset === 'all'}
              className="w-full border rounded-xl px-3 py-2 text-xs sm:text-sm bg-background focus:ring-2 focus:ring-primary outline-none disabled:opacity-50"
            />
          </div>

          {/* End Date */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">To Date</label>
            <input
              type="date"
              value={endDate}
              onChange={e => {
                setDatePreset('custom');
                setEndDate(e.target.value);
              }}
              disabled={datePreset === 'all'}
              className="w-full border rounded-xl px-3 py-2 text-xs sm:text-sm bg-background focus:ring-2 focus:ring-primary outline-none disabled:opacity-50"
            />
          </div>

          {/* Search Input */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Search Description / Staff</label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Search description..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full border rounded-xl pl-8 pr-3 py-2 text-xs sm:text-sm bg-background focus:ring-2 focus:ring-primary outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Trash Mode Banner */}
      {viewTrash && (
        <div className="mb-4 p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-3 text-amber-900 text-xs sm:text-sm">
          <div className="flex items-center gap-2">
            <AlertCircle size={18} className="text-amber-600 shrink-0" />
            <span>
              <strong>Trash Bin:</strong> Showing {filtered.length} deleted records. You can restore them to active records at any time.
            </span>
          </div>
          <button
            onClick={() => setViewTrash(false)}
            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold text-xs transition cursor-pointer"
          >
            Back to Active Records
          </button>
        </div>
      )}

      {/* Table - wrapped for horizontal scroll on mobile */}
      <div className="bg-card rounded-2xl border shadow-xs overflow-x-auto">
        <table className="w-full text-left min-w-[700px]">
          <thead>
            <tr className="bg-muted/40 border-b">
              <th className="p-4 font-semibold text-gray-600 text-xs">Date</th>
              <th className="p-4 font-semibold text-gray-600 text-xs">Category</th>
              <th className="p-4 font-semibold text-gray-600 text-xs">Description</th>
              <th className="p-4 font-semibold text-gray-600 text-xs">Logged By</th>
              <th className="p-4 font-semibold text-gray-600 text-xs text-right">Amount ({settings.currency})</th>
              <th className="p-4 text-right"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={6} className="p-12 text-center text-gray-500">
                  <div className="flex flex-col items-center justify-center">
                    <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-4" />
                    <p className="text-lg font-medium text-gray-600">Loading expenses...</p>
                    <p className="text-sm">Please wait while we fetch the records.</p>
                  </div>
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-12 text-center text-gray-400">
                  <Receipt size={36} className="mx-auto mb-2 opacity-40" />
                  <p className="font-semibold text-gray-600">
                    {viewTrash ? 'Trash bin is empty.' : 'No expenses found for this criteria.'}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {viewTrash ? 'Deleted items will appear here and can be restored.' : 'Try switching to "All Time" or adjusting the category/search.'}
                  </p>
                </td>
              </tr>
            ) : filtered.map(e => {
              const isAdv = e.isSalaryAdvance || e.category === 'Salary / Advance Pay';
              return (
                <tr key={e.id} className={`border-b transition text-sm ${e.isDeleted ? 'bg-amber-50/20 hover:bg-amber-50/40 text-gray-500' : 'hover:bg-muted/30'}`}>
                  <td className="p-4 text-gray-600 font-mono text-xs">{e.date}</td>
                  <td className="p-4">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                        e.category === 'Salary / Advance Pay'
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-blue-50 text-blue-700 border-blue-200'
                      }`}>
                        {e.category}
                      </span>
                      {e.isDeleted && (
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200">
                          Deleted
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-4 font-medium">
                    <div className={e.isDeleted ? 'line-through text-gray-400' : 'text-gray-900'}>
                      {e.description}
                    </div>
                    {e.isDeleted && (
                      <div className="text-[11px] text-amber-600 font-normal mt-0.5">
                        Deleted {e.deletedAt ? new Date(e.deletedAt).toLocaleDateString() : ''} by {e.deletedBy || 'Admin'}
                      </div>
                    )}
                  </td>
                  <td className="p-4 text-gray-500 text-xs">{e.loggedBy}</td>
                  <td className={`p-4 text-right font-bold font-mono text-sm ${e.isDeleted ? 'text-gray-400 line-through' : 'text-red-600'}`}>
                    {e.amount.toLocaleString()}
                  </td>
                  <td className="p-4 text-right">
                    {isAdmin && (
                      <div className="flex items-center justify-end gap-1.5">
                        {e.isDeleted ? (
                          <>
                            <button
                              onClick={() => handleRestore(e.id, e.description, isAdv)}
                              className="inline-flex items-center gap-1 text-green-700 hover:text-green-800 bg-green-50 hover:bg-green-100 border border-green-200 px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer"
                              title="Restore record"
                            >
                              <RotateCcw size={13} /> Restore
                            </button>
                            <button
                              onClick={() => handlePermanentDelete(e.id, e.description)}
                              className="text-red-400 hover:text-red-600 p-1.5 hover:bg-red-50 rounded-lg transition cursor-pointer"
                              title="Delete permanently"
                            >
                              <Trash2 size={15} />
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => handleDelete(e.id, e.description, isAdv)}
                            className="text-red-400 hover:text-red-600 p-1.5 hover:bg-red-50 rounded-lg transition cursor-pointer"
                            title={isAdv ? 'Delete salary advance' : 'Delete expense'}
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {filtered.length > 0 && (
              <tr className="bg-muted/20 font-bold border-t-2">
                <td colSpan={4} className="p-4 text-right text-gray-700 text-xs sm:text-sm">
                  Total ({filtered.length} entries)
                </td>
                <td className="p-4 text-right text-red-600 text-base sm:text-lg font-mono">
                  {settings.currency} {totalFiltered.toLocaleString()}
                </td>
                <td></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>


      {/* Log Expense Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowModal(false)}>
          <form className="bg-white rounded-xl shadow-2xl w-full max-w-md" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); handleSave(); }}>
            <div className="flex justify-between items-center p-6 border-b">
              <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                <Receipt size={22} /> Log Expense
              </h2>
              <button onClick={() => setShowModal(false)} className="text-gray-400 hover:bg-gray-100 p-1.5 rounded-full"><X size={20} /></button>
            </div>
            <div className="p-6 space-y-4">
              {error && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">{error}</div>}

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Category</label>
                <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none">
                  {allCategories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Description *</label>
                <input
                  type="text"
                  value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                  className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none"
                  placeholder="e.g. Bought printer ink"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Amount ({settings.currency}) *</label>
                <input
                  type="number"
                  value={form.amount || ''}
                  onChange={e => setForm(f => ({ ...f, amount: parseFloat(e.target.value) || 0 }))}
                  onFocus={(e) => e.target.select()}
                  className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none"
                  placeholder="0"
                  min={1}
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Logged By</label>
                <input
                  type="text"
                  value={form.loggedBy}
                  disabled
                  className="w-full p-2.5 border rounded-lg bg-gray-100 text-gray-500 outline-none cursor-not-allowed"
                />
              </div>
            </div>
            <div className="p-6 border-t bg-gray-50 flex gap-3 justify-end rounded-b-xl">
              <button type="button" onClick={() => setShowModal(false)} className="px-5 py-2 border rounded-lg text-gray-700 hover:bg-gray-100 font-medium">Cancel</button>
              <button 
                type="submit" 
                disabled={isSubmitting}
                className="px-5 py-2 bg-primary text-white rounded-lg font-bold hover:bg-blue-700 transition shadow-md disabled:opacity-50"
              >
                {isSubmitting ? 'Saving...' : 'Save Expense'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
