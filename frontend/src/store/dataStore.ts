import { create } from 'zustand';
import { 
  collection, 
  doc, 
  addDoc, 
  deleteDoc, 
  updateDoc, 
  setDoc,
  query, 
  orderBy, 
  where, 
  increment, 
  getDoc, 
  getDocs, 
  getDocsFromServer,
  writeBatch, 
  arrayUnion,
  type Query,
  type QuerySnapshot
} from 'firebase/firestore';
import { auth, db, safeOnSnapshot, tenantCollection, tenantDoc } from '../lib/firebase';
import {
  IS_SAAS_ENABLED,
  SAAS_API_URL,
  getActiveTenantId,
  registerTenantResetHandler,
  tenantDocPath,
  tenantStorageKey,
} from '../lib/tenantContext';
import { getLimit, isWithinLimit } from '../lib/entitlements';
import { registerListener, useAuthStore } from './authStore';
import { 
  saveSaleToOfflineBackup, 
  removeSalesFromOfflineBackup,
  getOfflineSalesBackup,
  enqueueOfflineOp,
  removeOfflineOps,
  getOfflineOps,
  useSyncQueueStore 
} from './syncQueueStore';
import { validateCartStock } from '../utils/stockValidation';
import { normalizeSellingMode, validateCartForSellingMode } from '../utils/wholesaleUtils';
import { useProductStore } from './cartStore';
import { useSettingsStore } from './settingsStore';

// ─── Local Date Utility ───────────────────────────────────────────────────────
export const getLocalDateString = (d: Date = new Date()): string => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// ─── Expense Store ─────────────────────────────────────────────────────────────
export interface Expense {
  id: string;
  date: string;
  category: string;
  title?: string;
  description: string;
  loggedBy: string;
  amount: number;
  employeeId?: string;
  createdAt?: number;
  /**
   * When true, this expense is a recoverable salary advance principal payment.
   * It must NOT be deducted from gross profit — it is funded from accumulated
   * business cash (a balance-sheet movement, not an income-statement expense).
   * It is tracked here only for cash-flow and audit purposes.
   */
  isSalaryAdvance?: boolean;
  /** When true, this entry has been soft-deleted and can be restored. */
  isDeleted?: boolean;
  deletedAt?: number;
  deletedBy?: string;
}

interface ExpenseState {
  expenses: Expense[];
  isLoading: boolean;
  loadExpenses: () => Promise<void>;
  addExpense: (expense: Omit<Expense, 'id' | 'date'> & { date?: string }) => Promise<string | void>;
  deleteExpense: (id: string, permanent?: boolean, skipAdvanceBalanceAdjust?: boolean) => Promise<void>;
  restoreExpense: (id: string, skipAdvanceBalanceAdjust?: boolean) => Promise<void>;
  getTodayTotal: () => number;
}

let currentExpensesUnsub: (() => void) | null = null;
let currentExpensesKey: string | null = null;
let expensesRetryTimer: ReturnType<typeof setTimeout> | null = null;

export const useExpenseStore = create<ExpenseState>()(
  (set, get) => ({
    expenses: [],
    isLoading: false,
    loadExpenses: async () => {
      if (expensesRetryTimer) {
        clearTimeout(expensesRetryTimer);
        expensesRetryTimer = null;
      }
      const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
      if (!tenantKey) return;
      const user = useAuthStore.getState().user;
      const branchId = user?.branchId || 'main';
      const subKey = `${tenantKey}:${user?.role || ''}:${branchId}`;
      if (currentExpensesUnsub && currentExpensesKey === subKey) return;
      if (currentExpensesUnsub) {
        try { currentExpensesUnsub(); } catch {}
        currentExpensesUnsub = null;
      }
      currentExpensesKey = subKey;
      set({ isLoading: get().expenses.length === 0 });
      // Limit to last 90 days for performance
      const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
      
      let q: Query;
      // Admins can see all branches by default for now unless we add an active branch toggle.
      if (user?.role === 'ADMIN') {
        q = query(tenantCollection('expenses'), where('createdAt', '>=', cutoff), orderBy('createdAt', 'desc'));
      } else {
        q = query(tenantCollection('expenses'), where('branchId', '==', branchId), where('createdAt', '>=', cutoff), orderBy('createdAt', 'desc'));
      }
      const rawUnsub = safeOnSnapshot(q, (snapshot) => {
        const mapped = snapshot.docs.map(doc => {
          const data = doc.data();
          const rawTitle = data.title || '';
          const rawDesc = data.description || '';
          const rawCat = data.category || 'General';

          // Backward-compatible advance detection:
          // Detects advances created both after AND before the upgrade so historical recordings never cause -profit
          const titleLower = rawTitle.toLowerCase();
          const descLower = rawDesc.toLowerCase();
          const catLower = rawCat.toLowerCase();
          const isSalaryPayment =
            titleLower.includes('salary payment') ||
            descLower.includes('net salary payment') ||
            descLower.includes('salary payment') ||
            (titleLower.includes('salary') && !titleLower.includes('advance') && !descLower.includes('advance'));

          const isAdvance = data.isSalaryAdvance === true || (
            !isSalaryPayment && (
              titleLower.includes('salary advance') ||
              titleLower.includes('advance pay') ||
              descLower.includes('salary advance') ||
              descLower.includes('advance payment') ||
              (catLower.includes('advance') && !isSalaryPayment)
            )
          );

          const expDate = data.date || getLocalDateString();

          return {
            id: doc.id,
            date: expDate,
            category: rawCat,
            title: rawTitle,
            description: rawDesc,
            loggedBy: data.loggedBy || 'Admin',
            amount: Number(data.amount) || 0,
            employeeId: data.employeeId || '',
            createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
            isSalaryAdvance: isAdvance,
            isDeleted: data.isDeleted === true,
            deletedAt: data.deletedAt || undefined,
            deletedBy: data.deletedBy || undefined,
          };
        });
        set({ expenses: mapped, isLoading: false });
      }, (err) => {
        console.error('Failed to load expenses from Firestore', err);
        currentExpensesUnsub = null;
        currentExpensesKey = null;
        useSyncQueueStore.getState().setCloudReadError(err?.message || 'Unable to load expenses from Firestore.');
        set({ isLoading: false });
        if (!expensesRetryTimer && (!IS_SAAS_ENABLED || getActiveTenantId() === tenantKey)) {
          expensesRetryTimer = setTimeout(() => {
            expensesRetryTimer = null;
            get().loadExpenses().catch(() => {});
          }, 8000);
        }
      });
      const wrappedUnsub = () => {
        if (currentExpensesUnsub === wrappedUnsub) {
          currentExpensesUnsub = null;
          currentExpensesKey = null;
        }
        rawUnsub();
      };
      currentExpensesUnsub = wrappedUnsub;
      registerListener(wrappedUnsub);
    },
    addExpense: async (expense) => {
      const branchId = useAuthStore.getState().user?.branchId || 'main';
      const expRef = doc(tenantCollection('expenses'));
      const expId = expRef.id;
      const newExpense = {
        ...expense,
        id: expId,
        amount: Number(expense.amount) || 0,
        description: typeof expense.description === 'string' ? expense.description : String(expense.description || ''),
        branchId,
        date: expense.date || getLocalDateString(),
        createdAt: Date.now(),
        isDeleted: false,
      };

      // Durable queue + optimistic UI update so expenses are never lost offline
      const opId = `exp_${expId}`;
      enqueueOfflineOp({
        id: opId,
        type: 'EXPENSE_CREATE',
        docId: expId,
        payload: newExpense,
        createdAt: newExpense.createdAt,
      });

      set((state) => ({
        expenses: [newExpense as Expense, ...state.expenses.filter((e) => e.id !== expId)],
      }));

      setDoc(expRef, newExpense)
        .then(() => removeOfflineOps([opId]))
        .catch((e) => {
          console.warn('Offline expense write queued for sync:', e);
        });

      return expId;
    },
    deleteExpense: async (id, permanent = false, skipAdvanceBalanceAdjust = false) => {
      const target = get().expenses.find(e => e.id === id);
      const currentUser = useAuthStore.getState().user?.name || 'Admin';

      if (permanent) {
        removeOfflineOps([`exp_${id}`]);
        await deleteDoc(tenantDoc('expenses', id)).catch(e => console.warn('Offline write deferred or failed:', e));
        if (!skipAdvanceBalanceAdjust && target && target.isSalaryAdvance && target.employeeId) {
          if (!target.isDeleted && target.amount > 0) {
            updateDoc(tenantDoc('employees', target.employeeId), {
              advancePay: increment(-target.amount)
            }).catch(e => console.warn('Failed to adjust employee advancePay on permanent delete:', e));
          }
          try {
            const advSnap = await getDocs(query(collection(db, tenantDocPath('employees', target.employeeId), 'advanceHistory'), where('expenseId', '==', id)));
            await Promise.all(advSnap.docs.map(d => deleteDoc(d.ref)));
            await useEmployeeStore.getState().loadAdvanceHistory(target.employeeId);
          } catch {}
        }
        set(state => ({ expenses: state.expenses.filter(e => e.id !== id) }));
        return;
      }

      // Soft delete: marks record as deleted so it can be restored at any time
      const now = Date.now();
      await updateDoc(tenantDoc('expenses', id), {
        isDeleted: true,
        deletedAt: now,
        deletedBy: currentUser,
      }).catch(e => console.warn('Offline soft-delete deferred:', e));

      // If this was an employee salary advance deleted directly from Expenses, sync employee advancePay & advanceHistory
      if (!skipAdvanceBalanceAdjust && target && target.isSalaryAdvance && target.employeeId) {
        if (target.amount > 0) {
          updateDoc(tenantDoc('employees', target.employeeId), {
            advancePay: increment(-target.amount)
          }).catch(e => console.warn('Failed to adjust employee advancePay on delete:', e));
        }
        try {
          const advSnap = await getDocs(query(collection(db, tenantDocPath('employees', target.employeeId), 'advanceHistory'), where('expenseId', '==', id)));
          await Promise.all(advSnap.docs.map(d => updateDoc(d.ref, { isDeleted: true, deletedAt: now, deletedBy: currentUser })));
          await useEmployeeStore.getState().loadAdvanceHistory(target.employeeId);
        } catch {}
      }

      set(state => ({
        expenses: state.expenses.map(e => e.id === id ? { ...e, isDeleted: true, deletedAt: now, deletedBy: currentUser } : e)
      }));
    },
    restoreExpense: async (id, skipAdvanceBalanceAdjust = false) => {
      const target = get().expenses.find(e => e.id === id);

      // Restore: remove deleted flag
      await updateDoc(tenantDoc('expenses', id), {
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
      }).catch(e => console.warn('Offline restore deferred:', e));

      // If this was an employee salary advance restored directly from Expenses, sync employee advancePay & advanceHistory
      if (!skipAdvanceBalanceAdjust && target && target.isSalaryAdvance && target.employeeId) {
        if (target.amount > 0) {
          updateDoc(tenantDoc('employees', target.employeeId), {
            advancePay: increment(target.amount)
          }).catch(e => console.warn('Failed to restore employee advancePay:', e));
        }
        try {
          const advSnap = await getDocs(query(collection(db, tenantDocPath('employees', target.employeeId), 'advanceHistory'), where('expenseId', '==', id)));
          await Promise.all(advSnap.docs.map(d => updateDoc(d.ref, { isDeleted: false, deletedAt: null, deletedBy: null })));
          await useEmployeeStore.getState().loadAdvanceHistory(target.employeeId);
        } catch {}
      }

      set(state => ({
        expenses: state.expenses.map(e => e.id === id ? { ...e, isDeleted: false, deletedAt: undefined, deletedBy: undefined } : e)
      }));
    },
    getTodayTotal: () => {
      const today = getLocalDateString();
      return get().expenses.filter(e => e.date === today && !e.isDeleted).reduce((sum, e) => sum + e.amount, 0);
    }
  })
);

// ─── Sales Store ───────────────────────────────────────────────────────────────
export interface SaleRecord {
  id: string;
  invoiceNumber: string;
  date: string;
  time: string;
  createdAt?: number;
  cashier: string;
  sellingMode?: 'RETAIL' | 'WHOLESALE';
  items: Array<{ name: string; quantity: number; unitPrice: number; costPrice?: number; productId?: string; id?: string; isService?: boolean; isOther?: boolean; category?: string; pricingMode?: 'RETAIL' | 'WHOLESALE' }>;
  subtotal: number;
  discount: number;
  taxAmount: number;
  taxName?: string;
  taxType?: string;
  total: number;
  paymentMethod: string;
  amountPaid: number;
  customerName?: string;
  customerPhone?: string;
  customerId?: string;
  status: 'completed' | 'refunded' | 'voided';
  syncStatus: 'synced' | 'pending' | 'conflict';
  branch?: string;
  dueDate?: string;
  isCredit?: boolean;
  creditPaid?: number;
  repayments?: Array<{ amount: number; method: string; date: string; cashier?: string }>;
  // Stationery service fields
  isStationeryService?: boolean;
  stationeryServiceId?: string;
  stationeryServiceName?: string;
  quantitySold?: number;
  materialCost?: number;
  laborCostTotal?: number;
  electricityCostTotal?: number;
  overheadCostTotal?: number;
  totalCost?: number;
  profit?: number;
  materialsConsumed?: Array<{ productId: string; name: string; quantityUsed: number; costPrice: number }>;
}

interface SaleState {
  sales: SaleRecord[];
  isLoading: boolean;
  lastServerSyncAt: number | null;
  isFromCache: boolean;
  addSale: (sale: Omit<SaleRecord, 'id' | 'date' | 'time' | 'status' | 'syncStatus'>) => Promise<void>;
  restoreStationeryMaterials: (saleId: string) => Promise<void>;
  updateSaleStatus: (id: string, status: 'completed' | 'refunded' | 'voided') => Promise<void>;
  deleteSale: (id: string) => Promise<void>;
  clearOldSales: (cutoffDateStr: string) => Promise<void>;
  getTodaySales: () => SaleRecord[];
  getTodayCashTotal: () => number;
  getTodayCreditTotal: () => number;
  getTodayTransferTotal: () => number;
  getTodayTotal: () => number;
  loadSales: () => Promise<void>;
  refreshFromServer: () => Promise<void>;
  syncPendingSales: () => Promise<void>;
}

const CACHED_SALES_STORAGE_KEY = 'msikaflo_cached_sales';

const getInitialSales = (): SaleRecord[] => {
  try {
    const tid = getActiveTenantId();
    if (IS_SAAS_ENABLED && !tid) return [];
    const raw = localStorage.getItem(tenantStorageKey(CACHED_SALES_STORAGE_KEY));
    const cachedList: SaleRecord[] = raw ? JSON.parse(raw) : [];
    const backups = getOfflineSalesBackup();
    const cachedIds = new Set(cachedList.map(s => s.id));
    const missingBackups = backups.filter(b => !cachedIds.has(b.id)).map(b => ({
      ...b,
      syncStatus: 'pending' as const
    }));
    return [...missingBackups as any, ...cachedList];
  } catch {
    return [];
  }
};

export function clearLocalSalesCache(): void {
  if (salesCacheTimer) {
    clearTimeout(salesCacheTimer);
    salesCacheTimer = null;
  }
  try {
    const cacheKey = tenantStorageKey(CACHED_SALES_STORAGE_KEY);
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(CACHED_SALES_STORAGE_KEY);
    localStorage.removeItem('msikaflo-cached-sales');
  } catch {
    // Non-blocking storage safety
  }
  useSaleStore.setState({ sales: [], isLoading: false, isFromCache: false });
}

let salesCacheTimer: ReturnType<typeof setTimeout> | null = null;
const saveSalesToCache = (sales: SaleRecord[], immediate = false) => {
  const tid = getActiveTenantId();
  if (IS_SAAS_ENABLED && !tid) return;
  const cacheKey = tenantStorageKey(CACHED_SALES_STORAGE_KEY);
  const snapshotSlice = sales.slice(0, 150);
  const write = () => {
    if (IS_SAAS_ENABLED && getActiveTenantId() !== tid) return;
    try {
      localStorage.setItem(cacheKey, JSON.stringify(snapshotSlice));
    } catch {
      // Non-blocking quota safe
    }
  };
  if (immediate) {
    if (salesCacheTimer) clearTimeout(salesCacheTimer);
    write();
    return;
  }
  if (salesCacheTimer) clearTimeout(salesCacheTimer);
  salesCacheTimer = setTimeout(() => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as any).requestIdleCallback(write, { timeout: 1000 });
    } else {
      write();
    }
  }, 200);
};

function sortSalesDescending(list: SaleRecord[]): void {
  list.sort((a, b) => {
    const timeA = typeof a.createdAt === 'number' && a.createdAt > 0
      ? a.createdAt
      : (new Date(`${a.date}T${a.time || '00:00'}`).getTime() || 0);
    const timeB = typeof b.createdAt === 'number' && b.createdAt > 0
      ? b.createdAt
      : (new Date(`${b.date}T${b.time || '00:00'}`).getTime() || 0);
    return timeB - timeA;
  });
}

function buildSalesQuery(user: ReturnType<typeof useAuthStore.getState>['user'], cutoff: number, useOrderBy = true): Query {
  const branchId = user?.branchId || 'main';
  if (user?.role === 'ADMIN') {
    return useOrderBy
      ? query(tenantCollection('sales'), where('createdAt', '>=', cutoff), orderBy('createdAt', 'desc'))
      : query(tenantCollection('sales'), where('createdAt', '>=', cutoff));
  }
  return useOrderBy
    ? query(tenantCollection('sales'), where('branchId', '==', branchId), where('createdAt', '>=', cutoff), orderBy('createdAt', 'desc'))
    : query(tenantCollection('sales'), where('branchId', '==', branchId), where('createdAt', '>=', cutoff));
}

function reconcileSalesSnapshot(snapshot: QuerySnapshot, branchId: string): {
  consolidatedSales: SaleRecord[];
  pendingSalesList: SaleRecord[];
  isFromCache: boolean;
} {
  const snapshotFromCache = snapshot.metadata.fromCache;
  const pendingSalesList: SaleRecord[] = [];
  const backupSales = getOfflineSalesBackup();
  const backupIdSet = new Set(backupSales.map(b => b.id));

  // Index pending offline repayments & status updates so optimistic UI stays consistent across snapshots
  const pendingOps = getOfflineOps();
  const pendingRepaymentsBySale = new Map<string, any[]>();
  const pendingStatusBySale = new Map<string, SaleRecord['status']>();
  for (const op of pendingOps) {
    if (op.type === 'CREDIT_REPAYMENT') {
      const list = pendingRepaymentsBySale.get(op.saleId) || [];
      list.push(op.repaymentPayload);
      pendingRepaymentsBySale.set(op.saleId, list);
    } else if (op.type === 'SALE_STATUS_UPDATE') {
      pendingStatusBySale.set(op.saleId, op.status);
    }
  }

  const mappedSales = snapshot.docs.map(docSnap => {
    const s = docSnap.data();
    const d = new Date(s.createdAt || Date.now());
    const serverStatus = (s.status || 'completed').toLowerCase() as SaleRecord['status'];
    const rawStatus = pendingStatusBySale.get(docSnap.id) || serverStatus;
    const isPending = docSnap.metadata.hasPendingWrites || backupIdSet.has(docSnap.id);

    const baseReps = Array.isArray(s.repayments) ? [...s.repayments] : [];
    const queuedReps = pendingRepaymentsBySale.get(docSnap.id) || [];
    for (const qr of queuedReps) {
      if (!baseReps.some((r: any) => r?.id && r.id === qr.id)) {
        baseReps.push(qr);
      }
    }

    const rec: SaleRecord = {
      id: docSnap.id,
      invoiceNumber: s.invoiceNumber || docSnap.id,
      date: s.date || getLocalDateString(d),
      time: s.time || d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      createdAt: typeof s.createdAt === 'number' ? s.createdAt : (d ? d.getTime() : undefined),
      cashier: s.cashier || 'Unknown',
      sellingMode: String(s.sellingMode || '').toUpperCase() === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
      items: s.items || [],
      subtotal: Number(s.subtotal),
      discount: Number(s.discount),
      taxAmount: Number(s.taxAmount || 0),
      taxName: s.taxName,
      taxType: s.taxType,
      total: Number(s.total),
      paymentMethod: s.paymentMethod || 'CASH',
      amountPaid: (s.amountPaid !== undefined && s.amountPaid !== null)
        ? Number(s.amountPaid)
        : (s.paymentMethod === 'CREDIT' || s.isCredit ? 0 : Number(s.total)),
      customerName: s.customerName,
      customerPhone: s.customerPhone,
      customerId: s.customerId,
      isCredit: s.isCredit || false,
      dueDate: s.dueDate,
      creditPaid: s.creditPaid !== undefined && s.creditPaid !== null ? Number(s.creditPaid) : undefined,
      repayments: baseReps.length > 0 ? baseReps : undefined,
      status: rawStatus,
      syncStatus: isPending ? 'pending' : 'synced',
      branch: s.branch || s.branchId,
    };
    if (isPending) {
      pendingSalesList.push(rec);
    }
    return rec;
  });

  // Merge any uncommitted local emergency backup sales so offline sales NEVER vanish
  const serverDocIds = new Set(mappedSales.map(d => d.id));
  const uncommittedBackups: SaleRecord[] = [];

  for (const b of backupSales) {
    if (!serverDocIds.has(b.id)) {
      const bSale: SaleRecord = {
        id: b.id,
        invoiceNumber: b.invoiceNumber || 'INV-OFFLINE',
        date: b.date || getLocalDateString(new Date(b.createdAt || b.backupAt || Date.now())),
        time: b.time || new Date(b.createdAt || b.backupAt || Date.now()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
        createdAt: typeof b.createdAt === 'number' ? b.createdAt : (b.backupAt || Date.now()),
        cashier: b.cashier || 'Staff',
        sellingMode: String(b.sellingMode || '').toUpperCase() === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
        items: b.items || [],
        subtotal: Number(b.subtotal) || Number(b.total) || 0,
        discount: Number(b.discount) || 0,
        taxAmount: Number(b.taxAmount) || 0,
        taxName: b.taxName,
        taxType: b.taxType,
        total: Number(b.total) || 0,
        paymentMethod: b.paymentMethod || 'CASH',
        amountPaid: (b.amountPaid !== undefined && b.amountPaid !== null) ? Number(b.amountPaid) : Number(b.total),
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        customerId: b.customerId,
        isCredit: b.isCredit || false,
        dueDate: b.dueDate,
        creditPaid: b.creditPaid !== undefined ? Number(b.creditPaid) : undefined,
        repayments: Array.isArray(b.repayments) ? b.repayments : undefined,
        status: (pendingStatusBySale.get(b.id) || b.status || 'completed').toLowerCase() as SaleRecord['status'],
        syncStatus: 'pending',
        branch: b.branch || b.branchId || branchId,
      };
      uncommittedBackups.push(bSale);
      pendingSalesList.push(bSale);
    }
  }

  const consolidatedSales = [...uncommittedBackups, ...mappedSales];
  sortSalesDescending(consolidatedSales);

  // Purge local emergency backup ONLY when the SERVER itself confirms the document
  // (!snapshotFromCache && !doc.metadata.fromCache && !doc.metadata.hasPendingWrites).
  try {
    if (backupSales.length > 0 && !snapshotFromCache) {
      const serverConfirmedIds = new Set(
        snapshot.docs
          .filter(d => !d.metadata.fromCache && !d.metadata.hasPendingWrites)
          .map(d => d.id)
      );
      const toPurge = backupSales.filter(b => serverConfirmedIds.has(b.id)).map(b => b.id);
      if (toPurge.length > 0) {
        removeSalesFromOfflineBackup(toPurge);
        const purgedSet = new Set(toPurge);
        for (const s of consolidatedSales) {
          if (purgedSet.has(s.id)) s.syncStatus = 'synced';
        }
      }
    }
  } catch (purgeErr) {
    console.warn('Snapshot backup purge notice:', purgeErr);
  }

  return { consolidatedSales, pendingSalesList, isFromCache: snapshotFromCache };
}

let currentSalesUnsub: (() => void) | null = null;
let currentSalesKey: string | null = null;
let salesRetryTimer: ReturnType<typeof setTimeout> | null = null;

export const useSaleStore = create<SaleState>()(
  (set, get) => ({
    sales: getInitialSales(),
    isLoading: false,
    lastServerSyncAt: null,
    isFromCache: false,
    loadSales: async () => {
      if (salesRetryTimer) {
        clearTimeout(salesRetryTimer);
        salesRetryTimer = null;
      }
      // Clean up any existing sales listener to prevent duplicate subscriptions
      const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
      if (!tenantKey) return;
      const user = useAuthStore.getState().user;
      const branchId = user?.branchId || 'main';
      const nextSalesKey = `${tenantKey}:${user?.role || ''}:${branchId}`;
      if (currentSalesUnsub && currentSalesKey === nextSalesKey) return;
      if (currentSalesUnsub) {
        try { currentSalesUnsub(); } catch {}
        currentSalesUnsub = null;
      }
      currentSalesKey = nextSalesKey;
      set({ sales: getInitialSales() });

      set({ isLoading: true });
      // Limit to last 90 days for performance — Reports page can query further back if needed
      const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
      const handleSnapshot = (snapshot: QuerySnapshot) => {
        const { consolidatedSales, pendingSalesList, isFromCache } = reconcileSalesSnapshot(snapshot, branchId);
        if (!isFromCache) {
          useSyncQueueStore.getState().setCloudReadError(null);
        }
        saveSalesToCache(consolidatedSales);
        set({
          sales: consolidatedSales,
          isLoading: false,
          isFromCache,
          ...(isFromCache ? {} : { lastServerSyncAt: Date.now() }),
        });
        useSyncQueueStore.getState().setPendingSales(pendingSalesList);
      };

      try {
        const q = buildSalesQuery(user, cutoff, true);
        const unsub_sales = safeOnSnapshot(q, { includeMetadataChanges: true }, handleSnapshot, (error) => {
          console.warn('Primary sales query failed (likely missing index), falling back to unindexed query:', error);
          try {
            const fallbackQ = buildSalesQuery(user, cutoff, false);
            const fallbackUnsub = safeOnSnapshot(fallbackQ, { includeMetadataChanges: true }, handleSnapshot, (err2) => {
              console.warn('Fallback sales query also encountered error, attempting raw collection query:', err2);
              const rawQ = query(tenantCollection('sales'));
              const rawUnsub = safeOnSnapshot(rawQ, { includeMetadataChanges: true }, handleSnapshot, (rawErr) => {
                console.error('All sales queries failed:', rawErr);
                currentSalesUnsub = null;
                currentSalesKey = null;
                useSyncQueueStore.getState().setCloudReadError(rawErr?.message || 'Unable to reach Firestore.');
                set({ isLoading: false });
                // Auto-recover listener after 8s so stale sessions heal automatically
                if (!salesRetryTimer && (!IS_SAAS_ENABLED || getActiveTenantId() === tenantKey)) {
                  salesRetryTimer = setTimeout(() => {
                    salesRetryTimer = null;
                    get().loadSales().catch(() => {});
                  }, 8000);
                }
              });
              currentSalesUnsub = rawUnsub;
              registerListener(rawUnsub);
            });
            currentSalesUnsub = fallbackUnsub;
            registerListener(fallbackUnsub);
          } catch (e) {
            console.error('Error attaching fallback sales listener:', e);
            set({ isLoading: false });
          }
        });
        currentSalesUnsub = unsub_sales;
        registerListener(unsub_sales);
        // Automatically trigger sync for any queued or locally held sales
        useSyncQueueStore.getState().syncAll(false).catch(() => {});
      } catch (err) {
        console.error('Failed to initialize loadSales query:', err);
        set({ isLoading: false });
      }
    },
    refreshFromServer: async () => {
      const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
      const user = useAuthStore.getState().user;
      const branchId = user?.branchId || 'main';
      if (!user) return;

      try {
        let snap: QuerySnapshot;
        try {
          snap = await getDocsFromServer(buildSalesQuery(user, cutoff, true));
        } catch {
          try {
            snap = await getDocsFromServer(buildSalesQuery(user, cutoff, false));
          } catch {
            snap = await getDocsFromServer(query(tenantCollection('sales')));
          }
        }
        const { consolidatedSales, pendingSalesList } = reconcileSalesSnapshot(snap, branchId);
        saveSalesToCache(consolidatedSales);
        set({
          sales: consolidatedSales,
          isLoading: false,
          isFromCache: false,
          lastServerSyncAt: Date.now(),
        });
        useSyncQueueStore.getState().setPendingSales(pendingSalesList);
      } catch (err) {
        console.warn('refreshFromServer skipped (network unavailable):', err);
      }
    },
    addSale: async (sale) => {
      // Enforce strict stock limits before persisting or queuing any sale (online or offline)
      const liveProducts = useProductStore.getState().products;
      if (Array.isArray(sale.items) && liveProducts.length > 0) {
        const cartItemsForValidation = sale.items.map((item: any) => ({
          id: String(item.productId || item.id || ''),
          name: item.name || 'Item',
          sku: item.sku || '',
          unitPrice: Number(item.unitPrice) || 0,
          quantity: Number(item.quantity) || 0,
          discount: 0,
          isService: !!item.isService,
          isOther: !!item.isOther,
          materialsConsumed: Array.isArray(item.materialsConsumed)
            ? item.materialsConsumed.map((mat: any) => ({
                inventoryItemId: String(mat.inventoryItemId || mat.productId || ''),
                quantityPerUnit: Number(mat.quantityPerUnit ?? mat.quantityUsed ?? 1),
                name: mat.name || '',
              }))
            : undefined,
        }));
        const stockCheck = validateCartStock(cartItemsForValidation, liveProducts);
        if (!stockCheck.ok) {
          throw new Error(stockCheck.error || 'Insufficient stock to complete this sale.');
        }
        const requestedMode = normalizeSellingMode(sale.sellingMode);
        const wholesaleEnabled = useSettingsStore.getState().wholesaleEnabled === true;
        const modeCheck = validateCartForSellingMode(cartItemsForValidation, liveProducts, requestedMode, wholesaleEnabled);
        if (!modeCheck.ok) {
          throw new Error(modeCheck.error || 'One or more items do not qualify for the selected selling mode.');
        }
      }

      // Recursively remove any undefined values from payload (Firestore strictly throws on undefined fields)
      const sanitizeFirestoreData = (data: any): any => {
        if (data === null || data === undefined) return null;
        if (Array.isArray(data)) {
          return data.map(sanitizeFirestoreData).filter(item => item !== undefined);
        }
        if (typeof data === 'object' && !(data instanceof Date)) {
          const cleanObj: Record<string, any> = {};
          Object.entries(data).forEach(([key, val]) => {
            if (val !== undefined) {
              cleanObj[key] = sanitizeFirestoreData(val);
            }
          });
          return cleanObj;
        }
        return data;
      };

      const cleanedSale = sanitizeFirestoreData(sale);
      const branchId = useAuthStore.getState().user?.branchId || 'main';
      const saleRef = doc(tenantCollection('sales'));
      const saleId = saleRef.id;

      // Build explicit date + time strings so Dashboard and Sales page can find this sale
      // immediately offline — using accurate local date (YYYY-MM-DD)
      const txCreatedAt =
        typeof cleanedSale.createdAt === 'number' && Number.isFinite(cleanedSale.createdAt) && cleanedSale.createdAt > 0
          ? cleanedSale.createdAt
          : Date.now();
      const now = new Date(txCreatedAt);
      const saleDate = getLocalDateString(now);
      const saleTime = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); // "HH:MM"

      const newSale: Record<string, any> = {
        ...cleanedSale,
        id: saleId,
        branchId,
        sellingMode: String(cleanedSale.sellingMode || '').toUpperCase() === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
        date: saleDate,
        time: saleTime,
        createdAt: txCreatedAt,
        status: 'completed',
      };

      if (cleanedSale.isCredit) {
        // creditPaid tracks ONLY subsequent repayments recorded via recordRepayment().
        // The initial deposit is already stored in amountPaid and counted as initialDeposit.
        // Do NOT seed creditPaid with amountPaid — that would double-count the initial deposit.
        newSale.creditPaid = 0;
      }

      const applyOptimisticStockDeduction = (queueFirestoreFallback: boolean) => {
        if (Array.isArray(sale.items)) {
          const productStore = useProductStore.getState();
          sale.items.forEach((item: any) => {
            if (!item.isService && !item.isOther && item.productId && !item.productId.startsWith('other_') && !item.productId.startsWith('stationery_')) {
              productStore.decrementStockOptimistic(item.productId, item.quantity);
              if (queueFirestoreFallback) {
                const invRef = tenantDoc('products', item.productId);
                updateDoc(invRef, { stock: increment(-item.quantity) }).catch(e => {
                  console.warn(`Stock decrement deferred for ${item.productId}:`, e);
                });
              }
            } else if (item.materialsConsumed && Array.isArray(item.materialsConsumed)) {
              item.materialsConsumed.forEach((mat: any) => {
                const matId = mat.inventoryItemId || mat.productId;
                const matQty = (mat.quantityPerUnit || mat.quantityUsed || 1) * item.quantity;
                productStore.decrementStockOptimistic(matId, matQty);
                if (queueFirestoreFallback) {
                  const invRef = tenantDoc('products', matId);
                  updateDoc(invRef, { stock: increment(-matQty) }).catch(e => {
                    console.warn(`Material decrement deferred for ${matId}:`, e);
                  });
                }
              });
            }
          });
        }
      };

      const isSaaSTransactional = IS_SAAS_ENABLED && Boolean(SAAS_API_URL);
      const canSubmitOnline =
        isSaaSTransactional &&
        Boolean(auth.currentUser) &&
        useSyncQueueStore.getState().isOnline &&
        (typeof navigator === 'undefined' || navigator.onLine);

      // Step 1: Persist durably to local emergency backup before returning so POS checkout is instant
      saveSaleToOfflineBackup(saleId, newSale);

      // Step 2: Update local sales store & product stock optimistically right away
      const optimisticRecord = {
        ...newSale,
        syncStatus: 'pending' as const,
        branch: branchId,
      };
      set((state) => {
        const nextSales = [optimisticRecord as any, ...state.sales.filter(s => s.id !== saleId)];
        saveSalesToCache(nextSales);
        return { sales: nextSales };
      });
      applyOptimisticStockDeduction(!isSaaSTransactional);

      // Step 3: Upload to cloud in the background without blocking the cashier
      if (canSubmitOnline) {
        useSyncQueueStore.getState().syncSaleNowWithResult(saleId, { archiveOnReject: true }).catch(() => {});
      } else if (!isSaaSTransactional) {
        useSyncQueueStore.getState().syncSaleNow(saleId).catch(() => {});
      }
    },
    restoreStationeryMaterials: async (saleId) => {
      try {
        const saleSnap = await getDoc(tenantDoc('sales', saleId));
        if (!saleSnap.exists()) return;
        const saleData = saleSnap.data();

        const batch = writeBatch(db);
        let hasRestores = false;

        // Method 1: item-level materialsConsumed (new format)
        if (Array.isArray(saleData.items)) {
          for (const item of saleData.items) {
            if (item.materialsConsumed && Array.isArray(item.materialsConsumed)) {
              for (const mat of item.materialsConsumed) {
                const invRef = tenantDoc('products', mat.inventoryItemId || mat.productId);
                const qty = (mat.quantityPerUnit || mat.quantityUsed || 1) * (item.quantity || 1);
                batch.update(invRef, { stock: increment(qty) });
                hasRestores = true;
              }
            }
          }
        }

        // Method 2: top-level materialsConsumed (legacy format)
        if (!hasRestores && saleData.isStationeryService && Array.isArray(saleData.materialsConsumed)) {
          for (const mat of saleData.materialsConsumed) {
            batch.update(tenantDoc('products', mat.productId), { stock: increment(mat.quantityUsed) });
            hasRestores = true;
          }
        }

        if (hasRestores) await batch.commit();
      } catch (e) {
        console.error('Failed to restore stationery materials', e);
      }
    },

    syncPendingSales: async () => {
      await useSyncQueueStore.getState().syncAll(true);
    },
    updateSaleStatus: async (id, status) => {
      try {
        const newStatus = status.toLowerCase() as SaleRecord['status'];
        const localSale = get().sales.find(s => s.id === id);
        let saleData: any = localSale || null;

        if (!saleData) {
          try {
            const saleDoc = await getDoc(tenantDoc('sales', id));
            if (saleDoc.exists()) saleData = saleDoc.data();
          } catch {
            // Offline fallback already handled via localSale
          }
        }

        const oldStatus = (saleData?.status || 'completed').toLowerCase();
        const stockAdjustments: Array<{ productId: string; delta: number }> = [];

        if (saleData && Array.isArray(saleData.items)) {
          const multiplier =
            (newStatus === 'refunded' || newStatus === 'voided') && oldStatus === 'completed'
              ? 1
              : newStatus === 'completed' && (oldStatus === 'refunded' || oldStatus === 'voided')
                ? -1
                : 0;

          if (multiplier !== 0) {
            for (const item of saleData.items) {
              if (item.materialsConsumed && Array.isArray(item.materialsConsumed)) {
                for (const mat of item.materialsConsumed) {
                  const pid = mat.inventoryItemId || mat.productId;
                  if (pid) {
                    stockAdjustments.push({
                      productId: pid,
                      delta: multiplier * (mat.quantityPerUnit || mat.quantityUsed || 1) * (item.quantity || 1),
                    });
                  }
                }
              } else if (
                !item.isService &&
                !item.isOther &&
                !item.isStationeryService &&
                item.productId &&
                !item.productId.startsWith('other_') &&
                !item.productId.startsWith('stationery_')
              ) {
                const pid = item.id || item.productId;
                if (pid) {
                  stockAdjustments.push({
                    productId: pid,
                    delta: multiplier * (item.quantity || 1),
                  });
                }
              }
            }
          }

          if (multiplier !== 0 && saleData.isStationeryService && Array.isArray(saleData.materialsConsumed)) {
            for (const mat of saleData.materialsConsumed) {
              if (mat.productId) {
                stockAdjustments.push({
                  productId: mat.productId,
                  delta: multiplier * (mat.quantityUsed || 0),
                });
              }
            }
          }
        }

        // SaaS authoritative path when online
        if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser && (typeof navigator === 'undefined' || navigator.onLine)) {
          try {
            const token = await auth.currentUser.getIdToken();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);
            try {
              const res = await fetch(`${SAAS_API_URL}/v1/tenant/sales/${encodeURIComponent(id)}/status`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ status: newStatus }),
                signal: controller.signal,
              });
              const body = await res.json().catch(() => ({}));
              if (res.ok) {
                set((state) => {
                  const nextSales = state.sales.map((s) =>
                    s.id === id ? { ...s, status: newStatus } : s
                  );
                  saveSalesToCache(nextSales, true);
                  return { sales: nextSales };
                });
                if (stockAdjustments.length > 0) {
                  const { useProductStore } = await import('./cartStore');
                  for (const adj of stockAdjustments) {
                    useProductStore.getState().decrementStockOptimistic(adj.productId, -adj.delta);
                  }
                }
                return;
              }
              if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
                throw new Error(body?.message || body?.error || 'Could not update sale status.');
              }
            } finally {
              clearTimeout(timer);
            }
          } catch (netErr: any) {
            if (netErr?.message && !netErr.name?.includes('Abort') && !String(netErr.message).toLowerCase().includes('fetch') && !String(netErr.message).toLowerCase().includes('network')) {
              throw netErr;
            }
            // Fall through cleanly to offline queue on network failure/timeout
          }
        }

        // Optimistic UI update + SINGLE durable queue (no parallel Firestore stock double-write)
        set((state) => {
          const nextSales = state.sales.map((s) =>
            s.id === id ? { ...s, status: newStatus } : s
          );
          saveSalesToCache(nextSales, true);
          return { sales: nextSales };
        });

        if (stockAdjustments.length > 0) {
          const { useProductStore } = await import('./cartStore');
          for (const adj of stockAdjustments) {
            useProductStore.getState().decrementStockOptimistic(adj.productId, -adj.delta);
          }
        }

        const opId = `status_${id}_${Date.now()}`;
        enqueueOfflineOp({
          id: opId,
          type: 'SALE_STATUS_UPDATE',
          saleId: id,
          status: newStatus,
          stockAdjustments,
          createdAt: Date.now(),
        });

        if (!IS_SAAS_ENABLED && typeof navigator !== 'undefined' && navigator.onLine) {
          await useSyncQueueStore.getState().syncAll(false).catch(() => {});
        }
      } catch (e) {
        console.error('Failed to update sale status', e);
        throw e;
      }
    },

    deleteSale: async (id) => {
      try {
        deleteDoc(tenantDoc('sales', id)).catch(e => console.warn('Offline write deferred or failed:', e));
      } catch (e) {
        console.error('Failed to delete sale', e);
      }
    },

    clearOldSales: async (cutoffDateStr) => {
      try {
        const q = query(tenantCollection('sales'), where('date', '<', cutoffDateStr));
        const snapshot = await getDocs(q);
        if (snapshot.empty) return;
        
        // Filter out unpaid credit sales so they are not deleted
        const docsToDelete = snapshot.docs.filter(doc => {
          const data = doc.data();
          // If it's a credit sale, only delete it if it's fully settled
          if (data.isCredit) {
            const total = Number(data.total) || 0;
            const paid = (Number(data.creditPaid) || 0) + (Number(data.amountPaid) || 0);
            return total > 0 && paid >= total; // Delete only if fully settled
          }
          return true; // Not a credit sale, safe to delete
        });

        if (docsToDelete.length === 0) return;

        // Firestore batch can hold max 500 operations, chunk if needed
        const batchSize = 400;
        for (let i = 0; i < docsToDelete.length; i += batchSize) {
          const batch = writeBatch(db);
          docsToDelete.slice(i, i + batchSize).forEach(d => batch.delete(d.ref));
          await batch.commit();
        }
      } catch (e) {
        console.error('Failed to clear old sales', e);
        throw e;
      }
    },

    getTodaySales: () => {
      const today = getLocalDateString();
      return get().sales.filter(s => (s.date === today || (typeof s.date === 'string' && s.date.startsWith(today))) && (s.status || 'completed').toLowerCase() === 'completed');
    },
    getTodayCashTotal: () => {
      const today = getLocalDateString();
      const daySales = get().getTodaySales();
      const directCash = daySales.filter(s => s.paymentMethod === 'CASH' && !s.isCredit).reduce((sum, s) => sum + s.total, 0);
      const creditInitialCash = daySales.filter(s => s.paymentMethod === 'CREDIT' || s.isCredit).reduce((sum, s) => sum + (s.amountPaid || 0), 0);
      let repaymentCash = 0;
      get().sales.forEach(s => {
        if ((s.paymentMethod === 'CREDIT' || s.isCredit) && Array.isArray((s as any).repayments)) {
          (s as any).repayments.forEach((r: any) => {
            if (r.date && r.date.startsWith(today) && (r.method === 'CASH' || !r.method)) {
              repaymentCash += Number(r.amount) || 0;
            }
          });
        }
      });
      return directCash + creditInitialCash + repaymentCash;
    },
    getTodayCreditTotal: () => {
      // Uncollected credit debt issued today (Accounts Receivable created today)
      return get().getTodaySales()
        .filter(s => s.paymentMethod === 'CREDIT' || s.isCredit)
        .reduce((sum, s) => sum + Math.max(0, s.total - (s.amountPaid || 0)), 0);
    },
    getTodayTransferTotal: () => {
      const today = getLocalDateString();
      const daySales = get().getTodaySales();
      const directTransfers = daySales
        .filter(s => s.paymentMethod !== 'CASH' && s.paymentMethod !== 'CREDIT' && !s.isCredit)
        .reduce((sum, s) => sum + s.total, 0);
      let repaymentTransfers = 0;
      get().sales.forEach(s => {
        if ((s.paymentMethod === 'CREDIT' || s.isCredit) && Array.isArray((s as any).repayments)) {
          (s as any).repayments.forEach((r: any) => {
            if (r.date && r.date.startsWith(today) && r.method && r.method !== 'CASH') {
              repaymentTransfers += Number(r.amount) || 0;
            }
          });
        }
      });
      return directTransfers + repaymentTransfers;
    },
    getTodayTotal: () => {
      const today = getLocalDateString();
      const daySales = get().getTodaySales();
      // Cash basis total collections: direct non-credit + credit initial deposits + credit repayments collected today
      let total = daySales.reduce((sum, s) => {
        if (s.paymentMethod === 'CREDIT' || s.isCredit) {
          return sum + (s.amountPaid || 0);
        }
        return sum + s.total;
      }, 0);
      get().sales.forEach(s => {
        if ((s.paymentMethod === 'CREDIT' || s.isCredit) && Array.isArray((s as any).repayments)) {
          (s as any).repayments.forEach((r: any) => {
            if (r.date && r.date.startsWith(today)) {
              total += Number(r.amount) || 0;
            }
          });
        }
      });
      return total;
    },
  })
);

// ─── Credit Store ──────────────────────────────────────────────────────────────
export interface CreditRepaymentEntry {
  id?: string;
  amount: number;
  method: string;
  date: string;
  cashier?: string;
}

export interface CreditRecord {
  id: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone: string;
  customerId?: string;
  totalAmount: number;
  paidAmount: number;
  initialDeposit: number;
  repayments: CreditRepaymentEntry[];
  dueDate: string;
  date: string;
  time?: string;
  createdAt?: number;
  status: 'PENDING' | 'PARTIALLY_PAID' | 'OVERDUE' | 'FULLY_PAID';
  items?: any[];
  subtotal?: number;
  discount?: number;
  taxAmount?: number;
  taxName?: string;
  taxType?: string;
  sellingMode?: 'RETAIL' | 'WHOLESALE';
}

interface CreditState {
  credits: CreditRecord[];
  isLoading: boolean;
  loadCredits: () => Promise<void>;
  addCredit: (credit: Omit<CreditRecord, 'id' | 'status' | 'paidAmount' | 'date' | 'initialDeposit' | 'repayments'>) => void;
  recordRepayment: (id: string, amount: number, method: string, cashierName?: string) => Promise<void>;
  getTotalOutstanding: () => number;
}

let currentCreditsUnsub: (() => void) | null = null;
let currentCreditsKey: string | null = null;
let creditsRetryTimer: ReturnType<typeof setTimeout> | null = null;

export const useCreditStore = create<CreditState>()(
  (set, get) => ({
    credits: [],
    isLoading: false,
    loadCredits: async () => {
      if (creditsRetryTimer) {
        clearTimeout(creditsRetryTimer);
        creditsRetryTimer = null;
      }
      const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
      if (!tenantKey) return;
      const user = useAuthStore.getState().user;
      const branchId = user?.branchId || 'main';
      const subKey = `${tenantKey}:${user?.role || ''}:${branchId}`;
      if (currentCreditsUnsub && currentCreditsKey === subKey) return;
      if (currentCreditsUnsub) {
        try { currentCreditsUnsub(); } catch {}
        currentCreditsUnsub = null;
      }
      currentCreditsKey = subKey;
      set({ isLoading: get().credits.length === 0 });
      
      let q: Query;
      if (user?.role === 'ADMIN') {
        q = query(tenantCollection('sales'), where('isCredit', '==', true));
      } else {
        q = query(tenantCollection('sales'), where('branchId', '==', branchId), where('isCredit', '==', true));
      }
      const rawUnsub = safeOnSnapshot(q, { includeMetadataChanges: true }, (snapshot: QuerySnapshot) => {
        const today = getLocalDateString();
        const pendingRepOps = getOfflineOps().filter(op => op.type === 'CREDIT_REPAYMENT');
        const active: CreditRecord[] = [];

        for (const docSnap of snapshot.docs) {
          const c = docSnap.data();
          const rawStatus = (c.status || 'completed').toLowerCase();
          if (rawStatus === 'voided' || rawStatus === 'refunded') continue;

          const totalAmount = Number(c.total) || 0;
          const baseReps: CreditRepaymentEntry[] = Array.isArray(c.repayments) ? [...c.repayments] : [];
          for (const op of pendingRepOps) {
            if (op.type === 'CREDIT_REPAYMENT' && op.saleId === docSnap.id) {
              if (!baseReps.some(r => r.id && r.id === op.repaymentId)) {
                baseReps.push(op.repaymentPayload);
              }
            }
          }
          const repaymentsList = baseReps;
          const repaymentsSum = repaymentsList.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
          const hasRepaymentsArray = Array.isArray(c.repayments) || repaymentsList.length > 0;

          // Initial deposit collected when the credit invoice was created at POS
          const initialDeposit = Number(c.amountPaid) || 0;

          let subsequentPaid: number;
          if (hasRepaymentsArray) {
            subsequentPaid = repaymentsSum;
          } else {
            const creditPaidField = Number(c.creditPaid) || 0;
            subsequentPaid = Math.max(0, creditPaidField - initialDeposit);
          }

          const paidAmount = Math.min(totalAmount, initialDeposit + subsequentPaid);
          const dueDate = c.dueDate || '';
          
          let status: CreditRecord['status'] = 'PENDING';
          if (paidAmount >= totalAmount && totalAmount > 0) {
            status = 'FULLY_PAID';
          } else if (dueDate && dueDate < today) {
            status = 'OVERDUE';
          } else if (paidAmount > 0) {
            status = 'PARTIALLY_PAID';
          }
          
          active.push({
            id: docSnap.id,
            invoiceNumber: c.invoiceNumber,
            customerName: c.customerName || 'Customer',
            customerPhone: c.customerPhone || '',
            totalAmount,
            paidAmount,
            initialDeposit,
            repayments: repaymentsList,
            dueDate,
            date: c.date || getLocalDateString(new Date(c.createdAt || Date.now())),
            time: c.time || '',
            createdAt: typeof c.createdAt === 'number' ? c.createdAt : undefined,
            status,
            items: c.items || [],
            subtotal: Number(c.subtotal) || totalAmount,
            discount: Number(c.discount) || 0,
            taxAmount: Number(c.taxAmount) || 0,
            taxName: c.taxName || 'VAT',
            taxType: c.taxType || 'INCLUSIVE',
            customerId: c.customerId || '',
            sellingMode: normalizeSellingMode(c.sellingMode),
          });
        }

        active.sort((a, b) => b.date.localeCompare(a.date));
        set({ credits: active, isLoading: false });
      }, (err) => {
        console.warn('Failed to load credits from Firestore', err);
        currentCreditsUnsub = null;
        currentCreditsKey = null;
        set({ isLoading: false });
        if (!creditsRetryTimer && (!IS_SAAS_ENABLED || getActiveTenantId() === tenantKey)) {
          creditsRetryTimer = setTimeout(() => {
            creditsRetryTimer = null;
            get().loadCredits().catch(() => {});
          }, 8000);
        }
      });
      const wrappedUnsub = () => {
        if (currentCreditsUnsub === wrappedUnsub) {
          currentCreditsUnsub = null;
          currentCreditsKey = null;
        }
        rawUnsub();
      };
      currentCreditsUnsub = wrappedUnsub;
      registerListener(wrappedUnsub);
    },
    addCredit: async (credit) => {
      const newCredit = {
        ...credit,
        isCredit: true,
        creditPaid: 0,
        createdAt: Date.now(),
      };
      addDoc(tenantCollection('sales'), newCredit).catch(e => console.warn('Offline write deferred or failed:', e));
    },
    recordRepayment: async (id, amount, method = 'CASH', cashierName?: string) => {
      const creditRecord = get().credits.find(c => c.id === id);
      if (creditRecord) {
        const remaining = Math.max(0, creditRecord.totalAmount - creditRecord.paidAmount);
        if (remaining <= 0) {
          throw new Error('This credit is already fully paid.');
        }
        if (amount > remaining) {
          throw new Error(`Amount exceeds remaining balance. Max payable is ${remaining.toLocaleString()}.`);
        }
      }

      const activeCashier = cashierName || useAuthStore.getState().user?.name || 'Staff';
      const repaymentId = crypto.randomUUID();
      const repaymentPayload = {
        id: repaymentId,
        amount,
        method,
        date: new Date().toISOString(),
        cashier: activeCashier,
      };
      const opId = `repay_${repaymentId}`;

      // 1. Save durably to offline queue BEFORE attempting network write
      enqueueOfflineOp({
        id: opId,
        type: 'CREDIT_REPAYMENT',
        saleId: id,
        repaymentId,
        amount,
        repaymentPayload,
        createdAt: Date.now(),
      });

      // 2. Optimistically update both CreditStore and SaleStore so UI updates instantly
      set((state) => ({
        credits: state.credits.map((c) => {
          if (c.id !== id) return c;
          const nextReps = [...(c.repayments || []), repaymentPayload];
          const nextPaid = Math.min(c.totalAmount, c.paidAmount + amount);
          const nextStatus: CreditRecord['status'] =
            nextPaid >= c.totalAmount && c.totalAmount > 0
              ? 'FULLY_PAID'
              : c.dueDate && c.dueDate < getLocalDateString()
                ? 'OVERDUE'
                : 'PARTIALLY_PAID';
          return { ...c, repayments: nextReps, paidAmount: nextPaid, status: nextStatus };
        }),
      }));

      useSaleStore.setState((state) => ({
        sales: state.sales.map((s) =>
          s.id === id
            ? {
                ...s,
                creditPaid: (s.creditPaid || 0) + amount,
                repayments: [...(s.repayments || []), repaymentPayload],
              }
            : s
        ),
      }));

      // 3. Race cloud write against 6s timeout so UI never freezes on poor networks
      try {
        if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser) {
          const idToken = await Promise.race([
            auth.currentUser.getIdToken(),
            new Promise<string>((_, reject) => setTimeout(() => reject(new Error('OFFLINE_QUEUED')), 5000)),
          ]);
          const res = await Promise.race([
            fetch(`${SAAS_API_URL}/v1/tenant/credits/${encodeURIComponent(id)}/repay`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                amount,
                repaymentId,
                method,
                cashierName: activeCashier,
              }),
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('OFFLINE_QUEUED')), 6000)),
          ]);
          if (res.ok) {
            removeOfflineOps([opId]);
            return;
          }
          if (res.status >= 400 && res.status < 500 && res.status !== 429) {
            const errJson = await res.json().catch(() => ({}));
            removeOfflineOps([opId]);
            throw new Error(errJson?.error || 'Repayment rejected by server.');
          }
        }
        await Promise.race([
          updateDoc(tenantDoc('sales', id), {
            creditPaid: increment(amount),
            repayments: arrayUnion(repaymentPayload),
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('OFFLINE_QUEUED')), 6000)
          ),
        ]);
        removeOfflineOps([opId]);
      } catch (err: any) {
        if (err?.message && err.message !== 'OFFLINE_QUEUED' && !err.message.toLowerCase().includes('fetch') && !err.message.toLowerCase().includes('network')) {
          throw err;
        }
        // Keep in offline queue for automatic retry even on transient network errors
        throw new Error('OFFLINE_QUEUED');
      }
    },
    getTotalOutstanding: () =>
      get().credits.filter(c => c.status !== 'FULLY_PAID').reduce((sum, c) => sum + Math.max(0, c.totalAmount - c.paidAmount), 0),
  })
);

// ─── Employee Store ─────────────────────────────────────────────────────────────

export interface AdvancePayRecord {
  id: string;
  amount: number;
  date: string;         // ISO date string YYYY-MM-DD
  notes?: string;
  loggedBy: string;
  createdAt: number;    // epoch ms for sorting
  isDeleted?: boolean;  // Soft-deleted advance that can be restored
  deletedAt?: number;
  deletedBy?: string;
  expenseId?: string;
}

export interface SalaryPayRecord {
  id: string;
  grossSalary: number;
  advanceDeducted: number;
  netPaid: number;
  date: string;         // ISO date string YYYY-MM-DD
  salaryMonth?: string; // e.g. "2026-09" (September 2026)
  notes?: string;
  loggedBy: string;
  createdAt: number;    // epoch ms for sorting
  paymentMethod?: string;
}

export interface Employee {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  role: string;
  salary: number;
  status: 'PRESENT' | 'ABSENT' | 'LEAVE';
  advancePay?: number;
  previousAdvancePay?: number; // Allows undo/restore when advance is reset
  branchId?: string;
  department?: string;
  photoUrl?: string;
  idCardUrl?: string;
  idNumber?: string;
  nextOfKinName?: string;
  nextOfKinRelationship?: string;
  nextOfKinPhone?: string;
  nextOfKinAddress?: string;
  address?: string;
  dateOfBirth?: string;
  dateJoined?: string;
  createdAt?: number;
  // In-memory history caches — loaded on demand
  advanceHistory?: AdvancePayRecord[];
  salaryHistory?: SalaryPayRecord[];
}

interface EmployeeState {
  employees: Employee[];
  isLoading: boolean;
  loadEmployees: () => Promise<void>;
  addEmployee: (emp: Omit<Employee, 'id'>) => Promise<string | void>;
  updateStatus: (id: string, status: Employee['status']) => void;
  updateEmployee: (id: string, emp: Partial<Employee>) => Promise<void>;
  deleteEmployee: (id: string) => void;
  recordAdvancePay: (id: string, amount: number, notes?: string) => Promise<void>;
  recordSalaryPay: (
    id: string,
    netAmount: number,
    notes?: string,
    paymentMethod?: string,
    salaryMonth?: string,
    grossSalary?: number,
    advanceDeducted?: number
  ) => Promise<void>;
  clearAdvancePay: (id: string) => Promise<void>;
  restoreClearedAdvancePay: (id: string) => Promise<void>;
  deleteAdvancePay: (employeeId: string, advanceRecordId: string, amount: number, expenseId?: string, permanent?: boolean) => Promise<void>;
  restoreAdvancePay: (employeeId: string, advanceRecordId: string, amount: number, expenseId?: string) => Promise<void>;
  loadAdvanceHistory: (id: string) => Promise<void>;
  loadSalaryHistory: (id: string) => Promise<void>;
  getActiveCount: () => number;
  getTotalAdvancePay: () => number;
}

let currentEmployeesUnsub: (() => void) | null = null;
let currentEmployeesKey: string | null = null;
let employeesRetryTimer: ReturnType<typeof setTimeout> | null = null;
const employeeHistoryCache = new Map<
  string,
  { advanceHistory?: AdvancePayRecord[]; salaryHistory?: SalaryPayRecord[] }
>();

export const useEmployeeStore = create<EmployeeState>()(
  (set, get) => ({
    employees: [],
    isLoading: false,
    loadEmployees: async () => {
      if (employeesRetryTimer) {
        clearTimeout(employeesRetryTimer);
        employeesRetryTimer = null;
      }
      const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
      if (!tenantKey) return;
      const user = useAuthStore.getState().user;
      const branchId = user?.branchId || 'main';
      const subKey = `${tenantKey}:${user?.role || ''}:${branchId}`;
      if (currentEmployeesUnsub && currentEmployeesKey === subKey) return;
      if (currentEmployeesUnsub) {
        try { currentEmployeesUnsub(); } catch {}
        currentEmployeesUnsub = null;
      }
      currentEmployeesKey = subKey;
      set({ isLoading: get().employees.length === 0 });
      
      let q: Query;
      if (user?.role === 'ADMIN') {
        q = tenantCollection('employees');
      } else {
        q = query(tenantCollection('employees'), where('branchId', '==', branchId));
      }
      
      const rawUnsub = safeOnSnapshot(q, (snapshot) => {
        const prevById = new Map(get().employees.map(emp => [emp.id, emp]));
        const mapped: Employee[] = snapshot.docs.map(doc => {
          const e = doc.data();
          const rawAdv = Number(e.advancePay) || 0;
          const cleanAdv = Math.max(0, Math.abs(rawAdv));
          if (rawAdv < 0) {
            updateDoc(doc.ref, { advancePay: cleanAdv }).catch(() => {});
          }
          const prev = prevById.get(doc.id);
          const cached = employeeHistoryCache.get(doc.id);
          return {
            id: doc.id,
            firstName: e.firstName || '',
            lastName: e.lastName || '',
            phone: e.phone || '',
            email: e.email || '',
            role: e.role || 'Staff',
            salary: Number(e.salary) || 0,
            status: e.status || 'PRESENT',
            advancePay: cleanAdv,
            previousAdvancePay: Number(e.previousAdvancePay) || 0,
            branchId: e.branchId || 'main',
            department: e.department || '',
            photoUrl: e.photoUrl || '',
            idCardUrl: e.idCardUrl || '',
            idNumber: e.idNumber || '',
            nextOfKinName: e.nextOfKinName || '',
            nextOfKinRelationship: e.nextOfKinRelationship || '',
            nextOfKinPhone: e.nextOfKinPhone || '',
            nextOfKinAddress: e.nextOfKinAddress || '',
            address: e.address || '',
            dateOfBirth: e.dateOfBirth || '',
            dateJoined: e.dateJoined || '',
            createdAt: e.createdAt || Date.now(),
            advanceHistory: prev?.advanceHistory ?? cached?.advanceHistory,
            salaryHistory: prev?.salaryHistory ?? cached?.salaryHistory,
          };
        });
        set({ employees: mapped, isLoading: false });
      }, (err) => {
        console.warn('Failed to load employees from Firestore', err);
        currentEmployeesUnsub = null;
        currentEmployeesKey = null;
        set({ isLoading: false });
        if (!employeesRetryTimer && (!IS_SAAS_ENABLED || getActiveTenantId() === tenantKey)) {
          employeesRetryTimer = setTimeout(() => {
            employeesRetryTimer = null;
            get().loadEmployees().catch(() => {});
          }, 8000);
        }
      });
      const wrappedUnsub = () => {
        if (currentEmployeesUnsub === wrappedUnsub) {
          currentEmployeesUnsub = null;
          currentEmployeesKey = null;
        }
        rawUnsub();
      };
      currentEmployeesUnsub = wrappedUnsub;
      registerListener(wrappedUnsub);
    },
    addEmployee: async (emp) => {
      if (!isWithinLimit('maxEmployees', get().employees.length)) {
        throw new Error(`Employee limit reached (${getLimit('maxEmployees')}) for your current plan.`);
      }
      const branchId = useAuthStore.getState().user?.branchId || 'main';
      const docRef = await addDoc(tenantCollection('employees'), {
        ...emp,
        branchId,
        advancePay: emp.advancePay || 0,
        createdAt: Date.now()
      }).catch(e => {
        console.warn('Offline write deferred or failed:', e);
        return null;
      });
      return docRef ? docRef.id : undefined;
    },
    updateStatus: async (id, status) => {
      updateDoc(tenantDoc('employees', id), { status }).catch(e => console.warn('Offline write deferred or failed:', e));
    },
    updateEmployee: async (id, emp) => {
      updateDoc(tenantDoc('employees', id), emp).catch(e => console.warn('Offline write deferred or failed:', e));
    },
    deleteEmployee: async (id) => {
      deleteDoc(tenantDoc('employees', id)).catch(e => console.warn('Offline write deferred or failed:', e));
    },
    recordAdvancePay: async (id, amount, notes) => {
      const emp = get().employees.find(e => e.id === id);
      if (!emp) return;

      const numAmount = Number(amount) || 0;
      if (numAmount <= 0) return;

      const branchId = emp.branchId || useAuthStore.getState().user?.branchId || 'main';
      const currentUser = useAuthStore.getState().user?.name || 'System';
      const now = Date.now();
      const dateStr = getLocalDateString();
      const trimmedNotes = (notes || '').trim();

      const expDocRef = doc(tenantCollection('expenses'));
      const expId = expDocRef.id;
      const advDocRef = doc(collection(db, tenantDocPath('employees', id), 'advanceHistory'));
      const advId = advDocRef.id;

      // 1. Build expense & advance history records with deterministic IDs upfront
      // isSalaryAdvance: true marks this as a RECOVERABLE ADVANCE (balance-sheet movement),
      // NOT an operating expense. Profit calculations exclude it from gross profit deductions.
      const newExpense = {
        id: expId,
        title: `Salary Advance: ${emp.firstName} ${emp.lastName}`,
        amount: numAmount,
        category: 'Salary / Advance Pay',
        description: trimmedNotes ? `Notes: ${trimmedNotes}` : `Advance payment to ${emp.firstName} ${emp.lastName}`,
        paymentMethod: 'CASH',
        date: dateStr,
        loggedBy: currentUser,
        branchId,
        employeeId: id,
        createdAt: now,
        isSalaryAdvance: true,
        isDeleted: false,
      };

      const historyRecord: AdvancePayRecord = {
        id: advId,
        amount: numAmount,
        date: dateStr,
        notes: trimmedNotes,
        loggedBy: currentUser,
        createdAt: now,
        expenseId: expId,
        isDeleted: false,
      };

      // 2. Durable offline queue for the expense + immediate optimistic updates
      const opId = `exp_${expId}`;
      enqueueOfflineOp({
        id: opId,
        type: 'EXPENSE_CREATE',
        docId: expId,
        payload: newExpense,
        createdAt: now,
      });

      useExpenseStore.setState((state) => ({
        expenses: [newExpense as Expense, ...state.expenses.filter((e) => e.id !== expId)],
      }));

      const prevCached = employeeHistoryCache.get(id) || {};
      const baseHistory = emp.advanceHistory ?? prevCached.advanceHistory ?? [];
      const nextHistory = [...baseHistory.filter((r) => r.id !== advId), historyRecord];
      employeeHistoryCache.set(id, { ...prevCached, advanceHistory: nextHistory });

      set((state) => ({
        employees: state.employees.map((e) =>
          e.id === id
            ? {
                ...e,
                advancePay: Math.max(0, (e.advancePay || 0) + numAmount),
                advanceHistory: nextHistory,
              }
            : e
        ),
      }));

      // 3. Persist to Firestore concurrently with a bounded timeout so offline/slow mobile never hangs
      const expWrite = setDoc(expDocRef, newExpense)
        .then(() => removeOfflineOps([opId]))
        .catch((e) => console.warn('Offline expense write queued for sync:', e));

      const advWrite = setDoc(advDocRef, {
        amount: numAmount,
        date: dateStr,
        notes: trimmedNotes,
        loggedBy: currentUser,
        createdAt: now,
        expenseId: expId,
        isDeleted: false,
      }).catch((e) => console.warn('Offline write deferred or failed (advance history):', e));

      const empWrite = updateDoc(tenantDoc('employees', id), {
        advancePay: increment(numAmount),
      }).catch((e) => console.warn('Offline write deferred or failed (advance balance):', e));

      await Promise.race([
        Promise.all([expWrite, advWrite, empWrite]),
        new Promise<void>((resolve) => setTimeout(resolve, 6000)),
      ]);
    },
    clearAdvancePay: async (id) => {
      const emp = get().employees.find(e => e.id === id);
      // Save previous balance in previousAdvancePay to allow instant restore/undo
      updateDoc(tenantDoc('employees', id), {
        previousAdvancePay: emp?.advancePay || 0,
        advancePay: 0
      }).catch(e => console.warn('Offline write deferred or failed:', e));
    },
    restoreClearedAdvancePay: async (id) => {
      const emp = get().employees.find(e => e.id === id);
      if (!emp || !emp.previousAdvancePay) return;
      await updateDoc(tenantDoc('employees', id), {
        advancePay: emp.previousAdvancePay,
        previousAdvancePay: 0,
      }).catch(e => console.warn('Offline write deferred or failed:', e));
    },
    deleteAdvancePay: async (employeeId: string, advanceRecordId: string, amount: number, expenseId?: string, permanent = false) => {
      const currentUser = useAuthStore.getState().user?.name || 'Admin';
      const now = Date.now();
      const emp = get().employees.find(e => e.id === employeeId);
      const prevCached = employeeHistoryCache.get(employeeId) || {};
      const currentHist = emp?.advanceHistory ?? prevCached.advanceHistory ?? [];
      const existingRec = currentHist.find(r => r.id === advanceRecordId);
      const resolvedExpenseId = expenseId || existingRec?.expenseId;
      const shouldAdjustBalance = !(permanent && existingRec?.isDeleted === true);

      // Optimistic local update for responsive UI
      const nextHist = permanent
        ? currentHist.filter((r) => r.id !== advanceRecordId)
        : currentHist.map((r) =>
            r.id === advanceRecordId ? { ...r, isDeleted: true, deletedAt: now, deletedBy: currentUser } : r
          );
      employeeHistoryCache.set(employeeId, { ...prevCached, advanceHistory: nextHist });
      set((state) => ({
        employees: state.employees.map((e) =>
          e.id === employeeId
            ? {
                ...e,
                advancePay: shouldAdjustBalance ? Math.max(0, (e.advancePay || 0) - amount) : e.advancePay,
                advanceHistory: nextHist,
              }
            : e
        ),
      }));

      if (permanent) {
        if (advanceRecordId.startsWith('exp_')) {
          const rawExpId = advanceRecordId.replace('exp_', '');
          removeOfflineOps([`exp_${rawExpId}`]);
          await useExpenseStore.getState().deleteExpense(rawExpId, true, true);
        } else {
          await deleteDoc(doc(db, tenantDocPath('employees', employeeId), 'advanceHistory', advanceRecordId))
            .catch(e => console.warn('Failed to permanently delete advanceHistory doc:', e));

          const expensesList = useExpenseStore.getState().expenses;
          const matchingExp = resolvedExpenseId
            ? expensesList.find(e => e.id === resolvedExpenseId)
            : expensesList.find(e => e.employeeId === employeeId && e.amount === amount && e.isSalaryAdvance);
          const targetExpId = matchingExp?.id || resolvedExpenseId;
          if (targetExpId) {
            removeOfflineOps([`exp_${targetExpId}`]);
            if (matchingExp) {
              await useExpenseStore.getState().deleteExpense(targetExpId, true, true);
            } else {
              await deleteDoc(tenantDoc('expenses', targetExpId)).catch(() => {});
            }
          }
        }

        if (shouldAdjustBalance && amount > 0) {
          await updateDoc(tenantDoc('employees', employeeId), {
            advancePay: increment(-amount)
          }).catch(e => console.warn('Failed to reduce employee advancePay balance:', e));
        }

        await get().loadAdvanceHistory(employeeId);
        return;
      }

      // Soft delete
      if (advanceRecordId.startsWith('exp_')) {
        const rawExpId = advanceRecordId.replace('exp_', '');
        await useExpenseStore.getState().deleteExpense(rawExpId, false, true);
        await updateDoc(tenantDoc('employees', employeeId), {
          advancePay: increment(-amount)
        }).catch(e => console.warn('Failed to reduce employee advancePay balance:', e));
      } else {
        // Mark subcollection record as soft-deleted
        await updateDoc(doc(db, tenantDocPath('employees', employeeId), 'advanceHistory', advanceRecordId), {
          isDeleted: true,
          deletedAt: now,
          deletedBy: currentUser,
        }).catch(e => console.warn('Failed to delete advanceHistory doc:', e));

        // Decrement the employee's running advancePay balance
        await updateDoc(tenantDoc('employees', employeeId), {
          advancePay: increment(-amount)
        }).catch(e => console.warn('Failed to reduce employee advancePay balance:', e));
      }

      // Soft-delete exact linked expense by expenseId first, with guarded fallback (skip double advancePay decrement)
      const expensesList = useExpenseStore.getState().expenses;
      const matchingExp = resolvedExpenseId
        ? expensesList.find(e => e.id === resolvedExpenseId && !e.isDeleted)
        : expensesList.find(e => e.employeeId === employeeId && e.amount === amount && e.isSalaryAdvance && !e.isDeleted);
      if (matchingExp && !advanceRecordId.startsWith('exp_')) {
        await useExpenseStore.getState().deleteExpense(matchingExp.id, false, true);
      }

      await get().loadAdvanceHistory(employeeId);
    },
    restoreAdvancePay: async (employeeId: string, advanceRecordId: string, amount: number, expenseId?: string) => {
      const emp = get().employees.find(e => e.id === employeeId);
      const resolvedExpenseId = expenseId || emp?.advanceHistory?.find(r => r.id === advanceRecordId)?.expenseId;

      // Optimistic local update
      const prevCached = employeeHistoryCache.get(employeeId) || {};
      const currentHist = emp?.advanceHistory ?? prevCached.advanceHistory ?? [];
      const nextHist = currentHist.map((r) =>
        r.id === advanceRecordId ? { ...r, isDeleted: false, deletedAt: undefined, deletedBy: undefined } : r
      );
      employeeHistoryCache.set(employeeId, { ...prevCached, advanceHistory: nextHist });
      set((state) => ({
        employees: state.employees.map((e) =>
          e.id === employeeId
            ? { ...e, advancePay: Math.max(0, (e.advancePay || 0) + amount), advanceHistory: nextHist }
            : e
        ),
      }));

      // 1. If it was linked from legacy expenses
      if (advanceRecordId.startsWith('exp_')) {
        const rawExpId = advanceRecordId.replace('exp_', '');
        await useExpenseStore.getState().restoreExpense(rawExpId, true);
        await updateDoc(tenantDoc('employees', employeeId), {
          advancePay: increment(amount)
        }).catch(e => console.warn('Failed to restore employee advancePay balance:', e));
      } else {
        // Restore subcollection record
        await updateDoc(doc(db, tenantDocPath('employees', employeeId), 'advanceHistory', advanceRecordId), {
          isDeleted: false,
          deletedAt: null,
          deletedBy: null,
        }).catch(e => console.warn('Failed to restore advanceHistory doc:', e));

        // Re-increment the employee's running advancePay balance
        await updateDoc(tenantDoc('employees', employeeId), {
          advancePay: increment(amount)
        }).catch(e => console.warn('Failed to restore employee advancePay balance:', e));
      }

      // Restore exact linked deleted expense by expenseId first, with guarded fallback (skip double advancePay increment)
      const expensesList = useExpenseStore.getState().expenses;
      const matchingDeletedExp = resolvedExpenseId
        ? expensesList.find(e => e.id === resolvedExpenseId && e.isDeleted)
        : expensesList.find(e => e.employeeId === employeeId && e.amount === amount && e.isSalaryAdvance && e.isDeleted);
      if (matchingDeletedExp && !advanceRecordId.startsWith('exp_')) {
        await useExpenseStore.getState().restoreExpense(matchingDeletedExp.id, true);
      }

      await get().loadAdvanceHistory(employeeId);
    },
    recordSalaryPay: async (
      id,
      netAmount,
      notes,
      paymentMethod = 'CASH',
      salaryMonth,
      grossSalary,
      advanceDeducted
    ) => {
      const emp = get().employees.find(e => e.id === id);
      if (!emp) return;

      const branchId = useAuthStore.getState().user?.branchId || 'main';
      const currentUser = useAuthStore.getState().user?.name || 'System';
      const now = Date.now();
      const dateStr = getLocalDateString();

      // Determine default salaryMonth if omitted
      let finalSalaryMonth = salaryMonth;
      if (!finalSalaryMonth) {
        const today = new Date();
        if (today.getDate() <= 15) {
          const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
          finalSalaryMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
        } else {
          finalSalaryMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
        }
      }

      // ── Duplicate Month Payment Prevention ──
      // An employee must NEVER be paid twice for the same payroll month
      const existingSal = emp.salaryHistory || [];
      const isAlreadyPaid = existingSal.some(r => {
        if (r.salaryMonth && r.salaryMonth === finalSalaryMonth) return true;
        return false;
      });
      if (isAlreadyPaid) {
        throw new Error(`Salary for ${finalSalaryMonth} has already been paid for ${emp.firstName} ${emp.lastName}. An employee cannot be paid twice for the same month.`);
      }

      // Accurate Math:
      // Gross = explicitly passed or emp.salary
      // Advance Deducted = explicitly passed or current outstanding advance
      // Net Payout = gross - advanceDeducted
      const finalGross = typeof grossSalary === 'number' && grossSalary > 0 ? grossSalary : (Number(netAmount) + (advanceDeducted || 0));
      const actualDeduction = typeof advanceDeducted === 'number'
        ? Math.max(0, advanceDeducted)
        : Math.min(Math.max(0, emp.advancePay || 0), Math.max(0, finalGross - Number(netAmount)));
      const newAdvanceBalance = Math.max(0, (emp.advancePay || 0) - actualDeduction);

      const salDocRef = doc(collection(db, tenantDocPath('employees', id), 'salaryHistory'));
      const salId = salDocRef.id;
      const expDocRef = doc(tenantCollection('expenses'));
      const expId = expDocRef.id;

      const salaryRecordPayload = {
        grossSalary: finalGross,
        advanceDeducted: actualDeduction,
        netPaid: Number(netAmount),
        salaryMonth: finalSalaryMonth,
        date: dateStr,
        notes: notes || '',
        loggedBy: currentUser,
        createdAt: now,
        paymentMethod: paymentMethod || 'CASH',
      };

      const newExpense = {
        id: expId,
        title: `Salary Payment: ${emp.firstName} ${emp.lastName}`,
        amount: Number(netAmount),
        category: 'Salary / Advance Pay',
        description: notes ? `Notes: ${notes} (Period: ${finalSalaryMonth})` : `Net salary payment to ${emp.firstName} ${emp.lastName} for ${finalSalaryMonth}`,
        paymentMethod: paymentMethod || 'CASH',
        date: dateStr,
        loggedBy: currentUser,
        branchId: emp.branchId || branchId,
        employeeId: id,
        createdAt: now,
        grossSalary: finalGross,
        advanceDeducted: actualDeduction,
        salaryMonth: finalSalaryMonth,
        isDeleted: false,
      };

      const opId = `exp_${expId}`;
      enqueueOfflineOp({
        id: opId,
        type: 'EXPENSE_CREATE',
        docId: expId,
        payload: newExpense,
        createdAt: now,
      });
      useExpenseStore.setState((state) => ({
        expenses: [newExpense as Expense, ...state.expenses.filter((e) => e.id !== expId)],
      }));

      const prevCached = employeeHistoryCache.get(id) || {};
      const baseSalHist = emp.salaryHistory ?? prevCached.salaryHistory ?? [];
      const nextSalHist: SalaryPayRecord[] = [
        ...baseSalHist.filter((r) => r.id !== salId),
        { id: salId, ...salaryRecordPayload },
      ];
      employeeHistoryCache.set(id, { ...prevCached, salaryHistory: nextSalHist });

      set((state) => ({
        employees: state.employees.map((e) =>
          e.id === id
            ? { ...e, advancePay: newAdvanceBalance, salaryHistory: nextSalHist }
            : e
        ),
      }));

      const empWrite = updateDoc(tenantDoc('employees', id), {
        advancePay: newAdvanceBalance,
      }).catch(e => console.warn('Offline write deferred or failed:', e));

      const salWrite = setDoc(salDocRef, salaryRecordPayload)
        .catch(e => console.warn('Offline write deferred or failed (salary history):', e));

      const expWrite = setDoc(expDocRef, newExpense)
        .then(() => removeOfflineOps([opId]))
        .catch(e => console.warn('Offline write deferred or failed:', e));

      await Promise.race([
        Promise.all([empWrite, salWrite, expWrite]),
        new Promise<void>((resolve) => setTimeout(resolve, 6000)),
      ]);
    },
    getActiveCount: () => get().employees.filter(e => e.status === 'PRESENT').length,
    getTotalAdvancePay: () => get().employees.reduce((sum, e) => sum + (e.advancePay || 0), 0),
    loadAdvanceHistory: async (id) => {
      try {
        const emp = get().employees.find(e => e.id === id);
        const snapshot = await getDocs(collection(db, tenantDocPath('employees', id), 'advanceHistory'));
        const subRecords: AdvancePayRecord[] = snapshot.docs.map(d => {
          const data = d.data();
          let created = 0;
          if (typeof data.createdAt === 'number') created = data.createdAt;
          else if (data.createdAt?.seconds) created = data.createdAt.seconds * 1000;
          else if (data.createdAt?.toDate) created = data.createdAt.toDate().getTime();

          let dateStr = data.date || '';
          if (!dateStr && created > 0) {
            const cd = new Date(created);
            dateStr = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
          }
          return {
            id: d.id,
            amount: Number(data.amount) || 0,
            date: dateStr,
            notes: data.notes || '',
            loggedBy: data.loggedBy || 'System',
            createdAt: created || Date.now(),
            isDeleted: data.isDeleted === true,
            deletedAt: data.deletedAt || undefined,
            deletedBy: data.deletedBy || undefined,
            expenseId: data.expenseId || '',
          };
        });

        // 2. Fetch targeted expenses for this employee (works even before `employees` store finishes hydrating)
        const legacyRecords: AdvancePayRecord[] = [];
        const fullName = emp ? `${emp.firstName} ${emp.lastName}`.trim().toLowerCase() : '';
        const seenExpenseIds = new Set<string>();

        const processExpenseCandidate = (expId: string, data: Record<string, any>) => {
          if (seenExpenseIds.has(expId)) return;
          seenExpenseIds.add(expId);

          const title = (data.title || '').toLowerCase();
          const desc = (data.description || '').toLowerCase();
          const cat = (data.category || '').toLowerCase();
          const combined = `${title} ${desc} ${cat}`;

          const matchesEmp = data.employeeId
            ? data.employeeId === id
            : (fullName.length > 0 && combined.includes(fullName));

          if (!matchesEmp) return;

          // Ensure salary payments are NEVER classified as advances
          const isSalaryPayment = title.includes('salary payment') ||
            desc.includes('net salary payment') ||
            (
              (title.includes('salary') || desc.includes('salary')) &&
              !title.includes('advance') && !desc.includes('advance') && data.isSalaryAdvance !== true
            );
          if (isSalaryPayment) return;

          const isAdvance =
            data.isSalaryAdvance === true ||
            title.includes('advance') ||
            desc.includes('advance') ||
            (cat.includes('advance') && !title.includes('salary'));

          if (!isAdvance) return;

          let expCreated = 0;
          if (typeof data.createdAt === 'number') expCreated = data.createdAt;
          else if (data.createdAt?.seconds) expCreated = data.createdAt.seconds * 1000;
          else if (data.createdAt?.toDate) expCreated = data.createdAt.toDate().getTime();

          let expDate = data.date || '';
          if (!expDate && expCreated > 0) {
            const cd = new Date(expCreated);
            expDate = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
          }

          const amount = Number(data.amount) || 0;
          const alreadyHas = subRecords.some((r) => {
            if (r.expenseId && r.expenseId === expId) return true;
            // Legacy records without expenseId: match same date, amount, and ~15s timestamp window
            // so two separate advances of the same amount on the same day are never merged away
            if (!r.expenseId && r.date === expDate && r.amount === amount) {
              if (!expCreated || !r.createdAt) return true;
              return Math.abs(r.createdAt - expCreated) < 15000;
            }
            return false;
          });
          if (!alreadyHas) {
            legacyRecords.push({
              id: `exp_${expId}`,
              amount,
              date: expDate,
              notes: data.description || data.title || 'Salary Advance',
              loggedBy: data.loggedBy || 'System',
              createdAt: expCreated || (expDate ? new Date(expDate).getTime() : Date.now()),
              isDeleted: data.isDeleted === true,
              deletedAt: data.deletedAt || undefined,
              deletedBy: data.deletedBy || undefined,
              expenseId: expId,
            });
          }
        };

        try {
          const expQuery = query(tenantCollection('expenses'), where('employeeId', '==', id));
          const expSnapshot = await getDocs(expQuery);
          expSnapshot.docs.forEach((ed) => processExpenseCandidate(ed.id, ed.data()));
        } catch (expErr) {
          console.warn('Could not query expenses for legacy advance history:', expErr);
        }

        // Also check in-memory expenses and offline ops queue (covers offline-created advances and manual name-matched entries)
        for (const exp of useExpenseStore.getState().expenses) {
          processExpenseCandidate(exp.id, exp as any);
        }
        for (const op of getOfflineOps()) {
          if (op.type === 'EXPENSE_CREATE' && op.payload) {
            processExpenseCandidate(op.docId, op.payload);
          }
        }

        // Preserve any freshly-created local optimistic records not yet reflected by getDocs
        const cachedBeforeLoad = employeeHistoryCache.get(id)?.advanceHistory ?? emp?.advanceHistory ?? [];
        const loadedIds = new Set(subRecords.map(r => r.id));
        const loadedExpenseIds = new Set([
          ...subRecords.map(r => r.expenseId).filter(Boolean),
          ...legacyRecords.map(r => r.expenseId).filter(Boolean),
        ]);
        const recentLocalOnly = cachedBeforeLoad.filter((r) => {
          if (r.id.startsWith('exp_') || loadedIds.has(r.id)) return false;
          if (r.expenseId && loadedExpenseIds.has(r.expenseId)) return false;
          return Date.now() - (r.createdAt || 0) < 120000;
        });

        const merged = [...subRecords, ...legacyRecords, ...recentLocalOnly].sort((a, b) => a.createdAt - b.createdAt);
        const prevCached = employeeHistoryCache.get(id) || {};
        employeeHistoryCache.set(id, { ...prevCached, advanceHistory: merged });

        set(state => ({
          employees: state.employees.map(e =>
            e.id === id ? { ...e, advanceHistory: merged } : e
          )
        }));
      } catch (err) {
        console.warn('Failed to load advance history:', err);
        const prevCached = employeeHistoryCache.get(id) || {};
        const fallback = prevCached.advanceHistory ?? [];
        if (!prevCached.advanceHistory) {
          employeeHistoryCache.set(id, { ...prevCached, advanceHistory: fallback });
        }
        // Set to empty array so spinner doesn't show indefinitely
        set(state => ({
          employees: state.employees.map(e =>
            e.id === id ? { ...e, advanceHistory: e.advanceHistory ?? fallback } : e
          )
        }));
      }
    },
    loadSalaryHistory: async (id) => {
      try {
        const emp = get().employees.find(e => e.id === id);
        const snapshot = await getDocs(collection(db, tenantDocPath('employees', id), 'salaryHistory'));
        const subRecords: SalaryPayRecord[] = snapshot.docs.map(d => {
          const data = d.data();
          let created = 0;
          if (typeof data.createdAt === 'number') created = data.createdAt;
          else if (data.createdAt?.seconds) created = data.createdAt.seconds * 1000;
          else if (data.createdAt?.toDate) created = data.createdAt.toDate().getTime();

          let dateStr = data.date || '';
          if (!dateStr && created > 0) {
            const cd = new Date(created);
            dateStr = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
          }
          const netPaid = Number(data.netPaid) || 0;
          const rawAdv = data.advanceDeducted ?? data.advanceDeduction ?? data.advancesDeducted ?? data.advancePayDeducted;
          let advanceDeducted = rawAdv !== undefined && rawAdv !== null ? Number(rawAdv) || 0 : 0;
          let grossSalary = Number(data.grossSalary) || (netPaid + advanceDeducted) || (emp?.salary || 0);

          if (advanceDeducted === 0 && grossSalary > netPaid) {
            advanceDeducted = grossSalary - netPaid;
          }

          // Resolve salaryMonth: explicit field -> notes parsing -> early month heuristic (day <= 15 is prev month)
          let salaryMonth = data.salaryMonth || '';
          if (!salaryMonth) {
            const notesText = `${data.notes || ''} ${data.description || ''}`;
            const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
            for (let mIdx = 0; mIdx < months.length; mIdx++) {
              const mName = months[mIdx];
              if (new RegExp(`\\b${mName}\\b`, 'i').test(notesText)) {
                const yearMatch = notesText.match(/\b(20\d{2})\b/);
                const yr = yearMatch ? yearMatch[1] : (dateStr ? new Date(dateStr).getFullYear() : new Date().getFullYear());
                salaryMonth = `${yr}-${String(mIdx + 1).padStart(2, '0')}`;
                break;
              }
            }
            if (!salaryMonth && dateStr) {
              const dt = new Date(dateStr);
              if (!isNaN(dt.getTime())) {
                if (dt.getDate() <= 15) {
                  const prev = new Date(dt.getFullYear(), dt.getMonth() - 1, 1);
                  salaryMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
                } else {
                  salaryMonth = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
                }
              }
            }
          }

          return {
            id: d.id,
            grossSalary,
            advanceDeducted,
            netPaid,
            salaryMonth,
            date: dateStr,
            notes: data.notes || '',
            loggedBy: data.loggedBy || 'System',
            createdAt: created || Date.now(),
            paymentMethod: data.paymentMethod || 'CASH',
          };
        });

        // 2. Fetch targeted expenses for this employee (works even before `employees` store finishes hydrating)
        const legacyRecords: SalaryPayRecord[] = [];
        const fullName = emp ? `${emp.firstName} ${emp.lastName}`.trim().toLowerCase() : '';
        try {
          const expQuery = query(tenantCollection('expenses'), where('employeeId', '==', id));
          const expSnapshot = await getDocs(expQuery);
          expSnapshot.docs.forEach(ed => {
            const data = ed.data();
            const title = (data.title || '').toLowerCase();
            const desc = (data.description || '').toLowerCase();
            const cat = (data.category || '').toLowerCase();
            const combined = `${title} ${desc} ${cat}`;

            const matchesEmp = data.employeeId ? data.employeeId === id : (fullName.length > 0 && combined.includes(fullName));

            if (!matchesEmp) return;

            // Use title as the primary discriminator:
            // "Salary Payment: ..." → salary
            // "Salary Advance: ..."  → advance
            // Category "Salary / Advance Pay" contains both words so DON'T use it to exclude
            const isSalary = title.includes('salary payment') ||
              desc.includes('net salary payment') ||
              (
                (title.includes('salary') || desc.includes('salary')) &&
                !title.includes('advance') && !desc.includes('advance') && data.isSalaryAdvance !== true
              );

            if (!isSalary) return;

            let expCreated = 0;
            if (typeof data.createdAt === 'number') expCreated = data.createdAt;
            else if (data.createdAt?.seconds) expCreated = data.createdAt.seconds * 1000;
            else if (data.createdAt?.toDate) expCreated = data.createdAt.toDate().getTime();

            let expDate = data.date || '';
            if (!expDate && expCreated > 0) {
              const cd = new Date(expCreated);
              expDate = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
            }

            const netPaid = Number(data.amount) || 0;
            let salaryMonth = '';
            const combinedText = `${data.title || ''} ${data.description || ''}`;
            const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
            for (let mIdx = 0; mIdx < months.length; mIdx++) {
              const mName = months[mIdx];
              if (new RegExp(`\\b${mName}\\b`, 'i').test(combinedText)) {
                const yearMatch = combinedText.match(/\b(20\d{2})\b/);
                const yr = yearMatch ? yearMatch[1] : (expDate ? new Date(expDate).getFullYear() : new Date().getFullYear());
                salaryMonth = `${yr}-${String(mIdx + 1).padStart(2, '0')}`;
                break;
              }
            }
            if (!salaryMonth && expDate) {
              const dt = new Date(expDate);
              if (!isNaN(dt.getTime())) {
                if (dt.getDate() <= 15) {
                  const prev = new Date(dt.getFullYear(), dt.getMonth() - 1, 1);
                  salaryMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
                } else {
                  salaryMonth = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
                }
              }
            }

            const alreadyHas = subRecords.some(r => (r.date === expDate || r.salaryMonth === salaryMonth) && r.netPaid === netPaid);
            if (!alreadyHas) {
              const rawExpAdv = data.advanceDeducted ?? data.advanceDeduction ?? data.advancesDeducted;
              let advanceDeducted = rawExpAdv !== undefined && rawExpAdv !== null ? Number(rawExpAdv) || 0 : 0;
              let grossSalary = Number(data.grossSalary) || (netPaid + advanceDeducted) || (emp?.salary || 0);
              if (advanceDeducted === 0 && grossSalary > netPaid) {
                advanceDeducted = grossSalary - netPaid;
              }

              legacyRecords.push({
                id: `exp_${ed.id}`,
                grossSalary,
                advanceDeducted,
                netPaid,
                salaryMonth,
                date: expDate,
                notes: data.description || data.title || 'Salary Payment',
                loggedBy: data.loggedBy || 'System',
                createdAt: expCreated || (expDate ? new Date(expDate).getTime() : Date.now()),
                paymentMethod: data.paymentMethod || 'CASH',
              });
            }
          });
        } catch (expErr) {
          console.warn('Could not query expenses for legacy salary history:', expErr);
        }

        const merged = [...subRecords, ...legacyRecords].sort((a, b) => a.createdAt - b.createdAt);
        const prevCached = employeeHistoryCache.get(id) || {};
        employeeHistoryCache.set(id, { ...prevCached, salaryHistory: merged });

        set(state => ({
          employees: state.employees.map(e =>
            e.id === id ? { ...e, salaryHistory: merged } : e
          )
        }));
      } catch (err) {
        console.warn('Failed to load salary history:', err);
        const prevCached = employeeHistoryCache.get(id) || {};
        const fallback = prevCached.salaryHistory ?? [];
        if (!prevCached.salaryHistory) {
          employeeHistoryCache.set(id, { ...prevCached, salaryHistory: fallback });
        }
        // Set to empty array so spinner doesn't show indefinitely
        set(state => ({
          employees: state.employees.map(e =>
            e.id === id ? { ...e, salaryHistory: e.salaryHistory ?? fallback } : e
          )
        }));
      }
    },
  })
);

registerTenantResetHandler((nextTenantId) => {
  [salesRetryTimer, expensesRetryTimer, creditsRetryTimer, employeesRetryTimer].forEach((timer) => {
    if (timer) clearTimeout(timer);
  });
  salesRetryTimer = null;
  expensesRetryTimer = null;
  creditsRetryTimer = null;
  employeesRetryTimer = null;
  if (salesCacheTimer) {
    clearTimeout(salesCacheTimer);
    salesCacheTimer = null;
  }
  [
    currentExpensesUnsub,
    currentSalesUnsub,
    currentCreditsUnsub,
    currentEmployeesUnsub,
  ].forEach((unsub) => {
    if (unsub) {
      try { unsub(); } catch {}
    }
  });
  currentExpensesUnsub = null;
  currentExpensesKey = null;
  currentSalesUnsub = null;
  currentSalesKey = null;
  currentCreditsUnsub = null;
  currentCreditsKey = null;
  currentEmployeesUnsub = null;
  currentEmployeesKey = null;
  employeeHistoryCache.clear();

  useExpenseStore.setState({ expenses: [], isLoading: false });
  useCreditStore.setState({ credits: [], isLoading: false });
  useEmployeeStore.setState({ employees: [], isLoading: false });
  useSaleStore.setState({
    sales: nextTenantId ? getInitialSales() : [],
    isLoading: false,
    lastServerSyncAt: null,
    isFromCache: false,
  });
});
