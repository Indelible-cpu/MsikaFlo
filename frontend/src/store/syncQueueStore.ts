import { create } from 'zustand';
import {
  doc,
  setDoc,
  updateDoc,
  getDocFromServer,
  increment,
  arrayUnion,
} from 'firebase/firestore';
import { auth, db, firebaseConfig, nudgeFirestoreNetwork } from '../lib/firebase';
import { toast } from 'sonner';

// ─── Storage Keys ─────────────────────────────────────────────────────────────
const OFFLINE_SALES_STORAGE_KEY = 'msikaflo_offline_sales_backup';
const OFFLINE_OPS_STORAGE_KEY = 'msikaflo_offline_ops_queue';

export interface EmergencySaleBackup {
  id: string;
  invoiceNumber: string;
  date: string;
  time: string;
  total: number;
  backupAt: number;
  [key: string]: any;
}

export type OfflineOp =
  | {
      id: string;
      type: 'EXPENSE_CREATE';
      docId: string;
      payload: Record<string, any>;
      createdAt: number;
    }
  | {
      id: string;
      type: 'CREDIT_REPAYMENT';
      saleId: string;
      repaymentId: string;
      amount: number;
      repaymentPayload: {
        id: string;
        amount: number;
        method: string;
        date: string;
        cashier?: string;
      };
      createdAt: number;
    }
  | {
      id: string;
      type: 'SALE_STATUS_UPDATE';
      saleId: string;
      status: 'completed' | 'refunded' | 'voided';
      stockAdjustments?: Array<{ productId: string; delta: number }>;
      createdAt: number;
    };

// ─── Backup Readers & Writers (Synchronous, Crash-Safe) ──────────────────────
export const getOfflineSalesBackup = (): EmergencySaleBackup[] => {
  try {
    const data = localStorage.getItem(OFFLINE_SALES_STORAGE_KEY);
    const parsed = data ? JSON.parse(data) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('Failed to read offline sales backup:', e);
    return [];
  }
};

export const saveSaleToOfflineBackup = (saleId: string, saleData: any) => {
  try {
    const list = getOfflineSalesBackup().filter((s) => s.id !== saleId);
    list.push({ ...saleData, id: saleId, backupAt: Date.now() });
    localStorage.setItem(OFFLINE_SALES_STORAGE_KEY, JSON.stringify(list));
    useSyncQueueStore.getState().recalculatePending();
  } catch (e) {
    console.error('Failed to save offline sale backup:', e);
  }
};

export const removeSalesFromOfflineBackup = (saleIds: string[]) => {
  try {
    if (!saleIds || saleIds.length === 0) return;
    const removeSet = new Set(saleIds);
    const list = getOfflineSalesBackup().filter((s) => !removeSet.has(s.id));
    localStorage.setItem(OFFLINE_SALES_STORAGE_KEY, JSON.stringify(list));
    useSyncQueueStore.getState().recalculatePending();
  } catch (e) {
    console.error('Failed to remove offline sales backup:', e);
  }
};

export const removeSaleFromOfflineBackup = (saleId: string) => {
  removeSalesFromOfflineBackup([saleId]);
};

export const getOfflineOps = (): OfflineOp[] => {
  try {
    const raw = localStorage.getItem(OFFLINE_OPS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const enqueueOfflineOp = (op: OfflineOp) => {
  try {
    const list = getOfflineOps().filter((item) => item.id !== op.id);
    list.push(op);
    localStorage.setItem(OFFLINE_OPS_STORAGE_KEY, JSON.stringify(list));
    useSyncQueueStore.getState().recalculatePending();
  } catch (e) {
    console.error('Failed to enqueue offline operation:', e);
  }
};

export const removeOfflineOps = (opIds: string[]) => {
  try {
    if (!opIds || opIds.length === 0) return;
    const removeSet = new Set(opIds);
    const list = getOfflineOps().filter((op) => !removeSet.has(op.id));
    localStorage.setItem(OFFLINE_OPS_STORAGE_KEY, JSON.stringify(list));
    useSyncQueueStore.getState().recalculatePending();
  } catch (e) {
    console.error('Failed to remove offline operations:', e);
  }
};

// ─── Firestore REST API Fallback (Bypasses Stalled WebChannel Streams) ────────
function toFirestoreValue(val: any): Record<string, any> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((item) => item !== undefined).map(toFirestoreValue),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreDocumentFields(data: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

async function firestoreRestUpsert(
  collectionName: string,
  docId: string,
  data: Record<string, any>,
  options: { keepalive?: boolean; timeoutMs?: number } = {}
): Promise<boolean> {
  const { keepalive = false, timeoutMs = 8000 } = options;
  const projectId = firebaseConfig.projectId;
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${collectionName}/${encodeURIComponent(docId)}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  try {
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
  } catch {
    // Proceed without auth header if token fetch fails (sales rules allow unauthenticated create/update)
  }

  const body = JSON.stringify({
    fields: toFirestoreDocumentFields(data),
  });

  if (keepalive) {
    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers,
        body,
        keepalive: true,
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'PATCH',
      headers,
      body,
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Real Network Reachability Probe ──────────────────────────────────────────
function probeUrl(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);

    fetch(url, {
      method: 'HEAD',
      cache: 'no-store',
      mode: 'no-cors',
      signal: controller.signal,
    })
      .then(() => {
        clearTimeout(timer);
        resolve(true);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(false);
      });
  });
}

export const checkRealConnectivity = async (): Promise<boolean> => {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }

  // Race two independent endpoints so if one is slow/blocked the other succeeds,
  // but NEVER lie and return navigator.onLine when BOTH fail.
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let remaining = 2;

    const finish = (ok: boolean) => {
      if (settled) return;
      if (ok) {
        settled = true;
        resolve(true);
      } else {
        remaining -= 1;
        if (remaining <= 0) {
          settled = true;
          resolve(false);
        }
      }
    };

    const ts = Date.now();
    probeUrl(`https://www.gstatic.com/generate_204?t=${ts}`, 3500).then(finish);
    probeUrl(`https://firestore.googleapis.com/favicon.ico?t=${ts}`, 3500).then(finish);
  });
};

// ─── Timeout Helper ───────────────────────────────────────────────────────────
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`TIMEOUT:${label}`)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

// ─── Sync Store ───────────────────────────────────────────────────────────────
export interface SyncResult {
  success: boolean;
  syncedCount: number;
  error?: string;
}

interface SyncQueueState {
  queue: any[];
  pendingCount: number;
  pendingSales: any[];
  pendingOpsCount: number;
  isOnline: boolean;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;
  consecutiveFailures: number;

  setOnline: (online: boolean) => void;
  setPendingSales: (sales: any[]) => void;
  recalculatePending: () => void;
  syncSaleNow: (saleId: string) => Promise<boolean>;
  syncAll: (force?: boolean) => Promise<SyncResult>;
  flushOnPageHide: (forceAll?: boolean) => void;

  // Backward compatibility
  enqueue: (request: any) => void;
  dequeue: (id: string) => void;
  clearQueue: () => void;
}

// Track sales currently being uploaded by syncSaleNow so syncAll doesn't double-write
const inFlightSaleUploads = new Map<string, number>();
let activeSyncPromise: Promise<SyncResult> | null = null;
let pendingFollowUpForce = false;

function cleanSalePayload(sale: any): Record<string, any> {
  const { backupAt, syncStatus, ...cleanData } = sale;
  return cleanData;
}

async function uploadSaleWithFallback(sale: any): Promise<{ id: string; success: boolean; error?: string }> {
  const cleanData = cleanSalePayload(sale);
  const saleRef = doc(db, 'sales', sale.id);

  inFlightSaleUploads.set(sale.id, Date.now());
  try {
    // Path A: Firestore SDK write with strict 7s timeout so stalled WebChannel never hangs forever
    await withTimeout(setDoc(saleRef, cleanData, { merge: true }), 7000, 'setDoc');
    return { id: sale.id, success: true };
  } catch (sdkErr: any) {
    const msg = sdkErr?.message || '';
    const isPermissionError = sdkErr?.code === 'permission-denied';
    if (isPermissionError) {
      console.error(`Permission denied syncing sale ${sale.id}:`, sdkErr);
      return { id: sale.id, success: false, error: msg };
    }

    // Path B: Direct Firestore REST API fallback (works on flaky mobile data / stalled WebChannel)
    console.warn(`Firestore SDK write stalled/failed for sale ${sale.id} (${msg}); trying REST fallback...`);
    const restOk = await firestoreRestUpsert('sales', sale.id, cleanData, { timeoutMs: 8000 });
    if (restOk) {
      return { id: sale.id, success: true };
    }
    return { id: sale.id, success: false, error: msg || 'Network unreachable' };
  } finally {
    inFlightSaleUploads.delete(sale.id);
  }
}

async function flushOfflineOp(op: OfflineOp): Promise<boolean> {
  try {
    if (op.type === 'EXPENSE_CREATE') {
      const expRef = doc(db, 'expenses', op.docId);
      try {
        await withTimeout(setDoc(expRef, op.payload, { merge: true }), 7000, 'expense');
        return true;
      } catch (err: any) {
        if (err?.code === 'permission-denied') return false;
        return await firestoreRestUpsert('expenses', op.docId, op.payload, { timeoutMs: 8000 });
      }
    }

    if (op.type === 'CREDIT_REPAYMENT') {
      const saleRef = doc(db, 'sales', op.saleId);
      // Idempotency check: verify whether this repaymentId was already committed
      try {
        const snap = await withTimeout(getDocFromServer(saleRef), 6000, 'repay-check');
        if (snap.exists()) {
          const reps = snap.data()?.repayments;
          if (Array.isArray(reps) && reps.some((r: any) => r?.id === op.repaymentId)) {
            return true; // Already applied on server!
          }
        }
      } catch {
        // Proceed with updateDoc if server check timed out
      }

      await withTimeout(
        updateDoc(saleRef, {
          creditPaid: increment(op.amount),
          repayments: arrayUnion(op.repaymentPayload),
        }),
        7000,
        'repay-update'
      );
      return true;
    }

    if (op.type === 'SALE_STATUS_UPDATE') {
      const saleRef = doc(db, 'sales', op.saleId);
      await withTimeout(updateDoc(saleRef, { status: op.status }), 7000, 'sale-status');
      if (Array.isArray(op.stockAdjustments)) {
        for (const adj of op.stockAdjustments) {
          if (adj.productId && adj.delta !== 0) {
            await withTimeout(
              updateDoc(doc(db, 'products', adj.productId), { stock: increment(adj.delta) }),
              5000,
              'status-stock'
            ).catch(() => {});
          }
        }
      }
      return true;
    }

    return false;
  } catch (e) {
    console.warn(`Offline op ${op.id} (${op.type}) deferred:`, e);
    return false;
  }
}

export const useSyncQueueStore = create<SyncQueueState>()((set, get) => ({
  queue: getOfflineSalesBackup(),
  pendingCount: getOfflineSalesBackup().length + getOfflineOps().length,
  pendingSales: [],
  pendingOpsCount: getOfflineOps().length,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isSyncing: false,
  lastSyncedAt: null,
  syncError: null,
  consecutiveFailures: 0,

  setOnline: (isOnline: boolean) => set({ isOnline }),

  setPendingSales: (pendingSales: any[]) => {
    const backupSales = getOfflineSalesBackup();
    const ops = getOfflineOps();
    const allPendingIds = new Set([
      ...pendingSales.map((s) => s.id),
      ...backupSales.map((s) => s.id),
    ]);
    set({
      pendingSales,
      queue: pendingSales.length > 0 ? pendingSales : backupSales,
      pendingOpsCount: ops.length,
      pendingCount: allPendingIds.size + ops.length,
    });
  },

  recalculatePending: () => {
    const { pendingSales } = get();
    const backupSales = getOfflineSalesBackup();
    const ops = getOfflineOps();
    const backupIds = new Set(backupSales.map((s) => s.id));
    const stillPendingSales = pendingSales.filter((s) => backupIds.has(s.id));

    const allPendingIds = new Set([
      ...stillPendingSales.map((s) => s.id),
      ...backupSales.map((s) => s.id),
    ]);
    set({
      pendingSales: stillPendingSales,
      queue: stillPendingSales.length > 0 ? stillPendingSales : backupSales,
      pendingOpsCount: ops.length,
      pendingCount: allPendingIds.size + ops.length,
    });
  },

  // Fast single-sale upload fired immediately after checkout (no 3.5s ping delay!)
  syncSaleNow: async (saleId: string) => {
    const backup = getOfflineSalesBackup().find((s) => s.id === saleId);
    if (!backup) return true;

    const result = await uploadSaleWithFallback(backup);
    if (result.success) {
      removeSalesFromOfflineBackup([saleId]);
      const { useSaleStore } = await import('./dataStore');
      useSaleStore.setState((prev) => ({
        sales: prev.sales.map((s) =>
          s.id === saleId ? { ...s, syncStatus: 'synced' as const } : s
        ),
      }));
      set({ isOnline: true, lastSyncedAt: Date.now(), syncError: null, consecutiveFailures: 0 });
      return true;
    }
    return false;
  },

  flushOnPageHide: (forceAll = false) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const backups = getOfflineSalesBackup();
    if (backups.length === 0) return;

    const now = Date.now();
    const candidates = forceAll
      ? backups
      : backups.filter((s) => {
          const startedAt = inFlightSaleUploads.get(s.id);
          return !startedAt || now - startedAt > 5000;
        });

    // Browser keepalive fetch payload limit is 64KB per request; send up to 8 newest pending sales
    for (const sale of candidates.slice(-8)) {
      firestoreRestUpsert('sales', sale.id, cleanSalePayload(sale), { keepalive: true });
    }
  },

  syncAll: async (force = false): Promise<SyncResult> => {
    // Single-flight lock: never allow concurrent overlapping syncAll runs
    if (activeSyncPromise) {
      if (force) pendingFollowUpForce = true;
      return activeSyncPromise;
    }

    const runSync = async (): Promise<SyncResult> => {
      const wasOffline = !get().isOnline;
      set({ isSyncing: true, syncError: null });

      const watchdog = setTimeout(() => {
        if (get().isSyncing) {
          console.warn('Sync watchdog reset stalled isSyncing flag.');
          set({ isSyncing: false });
        }
      }, 20000);

      try {
        const online = await checkRealConnectivity();
        set({ isOnline: online });

        if (!online) {
          clearTimeout(watchdog);
          set({ isSyncing: false });
          if (force) {
            toast.error('Offline', {
              description: 'Cannot sync. No active internet connection detected.',
            });
          }
          return { success: false, syncedCount: 0, error: 'No internet connection' };
        }

        // Nudge Firestore transport if we just recovered from offline or manual sync was clicked
        if (wasOffline || force) {
          nudgeFirestoreNetwork(false).catch(() => {});
        }

        let syncedCount = 0;

        // Step 1: Collect pending sales from localStorage backup & in-memory pending state
        const { useSaleStore } = await import('./dataStore');
        const inMemorySales = useSaleStore.getState().sales;
        const localBackup = getOfflineSalesBackup();

        const allPendingMap = new Map<string, any>();
        for (const s of localBackup) {
          if (s?.id) allPendingMap.set(s.id, s);
        }
        for (const s of inMemorySales) {
          if (s?.id && s.syncStatus === 'pending' && !allPendingMap.has(s.id)) {
            allPendingMap.set(s.id, s);
            saveSaleToOfflineBackup(s.id, s);
          }
        }

        // Skip sales currently mid-upload (<10s old) to avoid duplicate concurrent writes
        const now = Date.now();
        const pendingList = Array.from(allPendingMap.values()).filter((s) => {
          const startedAt = inFlightSaleUploads.get(s.id);
          return !startedAt || now - startedAt > 10000;
        });

        let hadFailures = false;

        if (pendingList.length > 0) {
          // Process in bounded batches of 5 to avoid saturating weak 2G/3G links
          const confirmedIds: string[] = [];
          const batchSize = 5;
          for (let i = 0; i < pendingList.length; i += batchSize) {
            const chunk = pendingList.slice(i, i + batchSize);
            const results = await Promise.all(chunk.map(uploadSaleWithFallback));
            for (const r of results) {
              if (r.success) {
                confirmedIds.push(r.id);
              } else {
                hadFailures = true;
              }
            }
          }

          if (confirmedIds.length > 0) {
            removeSalesFromOfflineBackup(confirmedIds);
            syncedCount += confirmedIds.length;
            const flushedSet = new Set(confirmedIds);
            useSaleStore.setState((prev) => ({
              sales: prev.sales.map((s) =>
                flushedSet.has(s.id) ? { ...s, syncStatus: 'synced' as const } : s
              ),
            }));
          }
        }

        // Step 2: Flush queued offline operations (expenses, credit repayments, sale status updates)
        const pendingOps = getOfflineOps().sort((a, b) => a.createdAt - b.createdAt);
        if (pendingOps.length > 0) {
          const completedOpIds: string[] = [];
          for (const op of pendingOps) {
            const ok = await flushOfflineOp(op);
            if (ok) {
              completedOpIds.push(op.id);
              syncedCount += 1;
            } else {
              hadFailures = true;
            }
          }
          if (completedOpIds.length > 0) {
            removeOfflineOps(completedOpIds);
          }
        }

        // Step 3: Pull fresh server state on manual sync or offline->online recovery
        if (force || wasOffline) {
          useSaleStore.getState().refreshFromServer().catch(() => {});
        }

        clearTimeout(watchdog);
        const finalBackup = getOfflineSalesBackup();
        const finalOps = getOfflineOps();
        const stillPendingSales = useSaleStore
          .getState()
          .sales.filter((s) => finalBackup.some((b) => b.id === s.id));

        const nextFailures = hadFailures ? get().consecutiveFailures + 1 : 0;

        set({
          isSyncing: false,
          lastSyncedAt: Date.now(),
          syncError: hadFailures ? 'Some records could not be uploaded yet. Will retry automatically.' : null,
          consecutiveFailures: nextFailures,
          pendingSales: stillPendingSales,
          queue: finalBackup,
          pendingOpsCount: finalOps.length,
          pendingCount: finalBackup.length + finalOps.length,
        });

        if (force) {
          if (hadFailures) {
            toast.warning('Partial Sync', {
              description: `${syncedCount} synced, ${finalBackup.length + finalOps.length} still pending retry.`,
            });
          } else {
            toast.success('Synced with Cloud', {
              description:
                syncedCount > 0
                  ? `${syncedCount} queued record(s) uploaded and cloud data refreshed.`
                  : 'All data is fully synchronized with cloud storage.',
            });
          }
        }

        return { success: !hadFailures, syncedCount };
      } catch (error: any) {
        clearTimeout(watchdog);
        const errMsg = error?.message || 'Sync encountered an error';
        console.error('syncAll error:', error);
        set((prev) => ({
          isSyncing: false,
          syncError: errMsg,
          consecutiveFailures: prev.consecutiveFailures + 1,
        }));
        if (force) {
          toast.error('Sync Error', { description: errMsg });
        }
        return { success: false, syncedCount: 0, error: errMsg };
      }
    };

    activeSyncPromise = runSync().finally(() => {
      activeSyncPromise = null;
      if (pendingFollowUpForce) {
        pendingFollowUpForce = false;
        setTimeout(() => {
          useSyncQueueStore.getState().syncAll(true).catch(() => {});
        }, 100);
      }
    });

    return activeSyncPromise;
  },

  enqueue: (_req: any) => {},

  dequeue: (id: string) => {
    removeSaleFromOfflineBackup(id);
  },

  clearQueue: () => {
    try {
      localStorage.removeItem(OFFLINE_SALES_STORAGE_KEY);
      localStorage.removeItem(OFFLINE_OPS_STORAGE_KEY);
    } catch {
      // Ignore
    }
    set({ queue: [], pendingCount: 0, pendingOpsCount: 0 });
  },
}));
