import { create } from 'zustand';
import {
  setDoc,
  updateDoc,
  getDocFromServer,
  increment,
  arrayUnion,
} from 'firebase/firestore';
import { auth, firebaseConfig, nudgeFirestoreNetwork, tenantDoc } from '../lib/firebase';
import { IS_SAAS_ENABLED, SAAS_API_URL, getActiveTenantId, registerTenantResetHandler, tenantDocPath, tenantStorageKey } from '../lib/tenantContext';
import { isRetryableHttpStatus } from '../lib/retryBackoff';
import { getAdaptiveBatchSize } from '../lib/syncScheduler';
import { toast } from 'sonner';

const OFFLINE_SALES_STORAGE_KEY = 'msikaflo_offline_sales_backup';
const OFFLINE_OPS_STORAGE_KEY = 'msikaflo_offline_ops_queue';
const STOCK_CONFLICTS_STORAGE_KEY = 'msikaflo_offline_stock_conflicts';

function getScopedQueueKey(baseKey: string): string | null {
  if (IS_SAAS_ENABLED && !getActiveTenantId()) return null;
  return tenantStorageKey(baseKey);
}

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

export const getOfflineSalesBackup = (): EmergencySaleBackup[] => {
  try {
    const key = getScopedQueueKey(OFFLINE_SALES_STORAGE_KEY);
    if (!key) return [];
    const data = localStorage.getItem(key);
    const parsed = data ? JSON.parse(data) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('Failed to read offline sales backup:', e);
    return [];
  }
};

export const saveSaleToOfflineBackup = (saleId: string, saleData: any) => {
  try {
    const key = getScopedQueueKey(OFFLINE_SALES_STORAGE_KEY);
    if (!key) return;
    const list = getOfflineSalesBackup().filter((s) => s.id !== saleId);
    list.push({ ...saleData, id: saleId, backupAt: Date.now() });
    localStorage.setItem(key, JSON.stringify(list));
    useSyncQueueStore.getState().recalculatePending();
  } catch (e) {
    console.error('Failed to save offline sale backup:', e);
  }
};

export const removeSalesFromOfflineBackup = (saleIds: string[]) => {
  try {
    if (!saleIds || saleIds.length === 0) return;
    const key = getScopedQueueKey(OFFLINE_SALES_STORAGE_KEY);
    if (!key) return;
    const removeSet = new Set(saleIds);
    const list = getOfflineSalesBackup().filter((s) => !removeSet.has(s.id));
    localStorage.setItem(key, JSON.stringify(list));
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
    const key = getScopedQueueKey(OFFLINE_OPS_STORAGE_KEY);
    if (!key) return [];
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const enqueueOfflineOp = (op: OfflineOp) => {
  try {
    const key = getScopedQueueKey(OFFLINE_OPS_STORAGE_KEY);
    if (!key) return;
    const list = getOfflineOps().filter((item) => item.id !== op.id);
    list.push(op);
    localStorage.setItem(key, JSON.stringify(list));
    useSyncQueueStore.getState().recalculatePending();
  } catch (e) {
    console.error('Failed to enqueue offline operation:', e);
  }
};

export const removeOfflineOps = (opIds: string[]) => {
  try {
    if (!opIds || opIds.length === 0) return;
    const key = getScopedQueueKey(OFFLINE_OPS_STORAGE_KEY);
    if (!key) return;
    const removeSet = new Set(opIds);
    const list = getOfflineOps().filter((op) => !removeSet.has(op.id));
    localStorage.setItem(key, JSON.stringify(list));
    useSyncQueueStore.getState().recalculatePending();
  } catch (e) {
    console.error('Failed to remove offline operations:', e);
  }
};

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
  options: { keepalive?: boolean; timeoutMs?: number } = {},
): Promise<boolean> {
  if (IS_SAAS_ENABLED && !auth.currentUser) {
    return false;
  }

  const { keepalive = false, timeoutMs = 8000 } = options;
  const projectId = firebaseConfig.projectId;
  const fullPath = tenantDocPath(collectionName, encodeURIComponent(docId));
  const fields = toFirestoreDocumentFields(data);
  const fieldPaths = Object.keys(fields);
  if (fieldPaths.length === 0) return true;
  const maskQuery = fieldPaths
    .map((fp) => `updateMask.fieldPaths=${encodeURIComponent(fp)}`)
    .join('&');
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${fullPath}?${maskQuery}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  try {
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
  } catch {
    // Proceed cleanly
  }

  const body = JSON.stringify({
    fields,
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

async function saasSaleKeepalive(sale: any): Promise<boolean> {
  if (!auth.currentUser || !SAAS_API_URL) return false;
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`${SAAS_API_URL}/v1/tenant/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ saleId: sale.id, sale: cleanSalePayload(sale) }),
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

let inFlightConnectivityCheck: Promise<boolean> | null = null;
let lastConnectivityCheck: { ok: boolean; at: number } | null = null;
const CONNECTIVITY_CACHE_TTL_MS = 10000;
const SYNC_BUS_CHANNEL_NAME = 'msikaflo_sync_bus';

let syncBusChannel: BroadcastChannel | null = null;
function getSyncBus(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!syncBusChannel) {
    try {
      syncBusChannel = new BroadcastChannel(SYNC_BUS_CHANNEL_NAME);
      syncBusChannel.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'CONNECTIVITY' && typeof msg.at === 'number') {
          lastConnectivityCheck = { ok: Boolean(msg.ok), at: msg.at };
          useSyncQueueStore.getState().setOnline(Boolean(msg.ok));
        } else if (msg.type === 'SYNC_DONE' && typeof msg.lastSyncedAt === 'number') {
          const activeTenant = getActiveTenantId() || 'legacy';
          if (msg.tenantId === activeTenant) {
            useSyncQueueStore.setState({
              lastSyncedAt: msg.lastSyncedAt,
              syncError: null,
              consecutiveFailures: 0,
              isRateLimited: false,
            });
            useSyncQueueStore.getState().recalculatePending();
          }
        }
      };
    } catch {
      syncBusChannel = null;
    }
  }
  return syncBusChannel;
}

function broadcastSyncBus(payload: Record<string, any>): void {
  try {
    getSyncBus()?.postMessage(payload);
  } catch {
    // Ignore channel errors
  }
}

export function getLastConnectivityCheckAt(): number {
  return lastConnectivityCheck?.at ?? 0;
}

export function invalidateConnectivityCache(): void {
  lastConnectivityCheck = null;
}

function probeUrl(
  url: string,
  timeoutMs: number,
  options?: { method?: 'GET' | 'HEAD'; mode?: RequestMode; requireOk?: boolean },
): Promise<boolean> {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);

    fetch(url, {
      method: options?.method ?? 'HEAD',
      cache: 'no-store',
      mode: options?.mode ?? 'no-cors',
      signal: controller.signal,
    })
      .then((res) => {
        clearTimeout(timer);
        if (options?.requireOk) {
          resolve(res.ok);
        } else {
          resolve(true);
        }
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(false);
      });
  });
}

export const checkRealConnectivity = async (bypassCache = false): Promise<boolean> => {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    lastConnectivityCheck = null;
    return false;
  }

  const now = Date.now();
  if (!bypassCache && lastConnectivityCheck && now - lastConnectivityCheck.at < CONNECTIVITY_CACHE_TTL_MS) {
    return lastConnectivityCheck.ok;
  }

  if (inFlightConnectivityCheck) {
    return inFlightConnectivityCheck;
  }

  inFlightConnectivityCheck = (async () => {
    const ts = Date.now();
    if (SAAS_API_URL) {
      const apiOk = await probeUrl(`${SAAS_API_URL}/health?t=${ts}`, 3500, {
        method: 'GET',
        mode: 'cors',
        requireOk: true,
      });
      if (apiOk) {
        const checkedAt = Date.now();
        lastConnectivityCheck = { ok: true, at: checkedAt };
        broadcastSyncBus({ type: 'CONNECTIVITY', ok: true, at: checkedAt });
        return true;
      }
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      lastConnectivityCheck = null;
      return false;
    }

    const fallbackOk = await probeUrl(`https://connectivitycheck.gstatic.com/generate_204?t=${ts}`, 2500);
    const checkedAt = Date.now();
    lastConnectivityCheck = { ok: fallbackOk, at: checkedAt };
    broadcastSyncBus({ type: 'CONNECTIVITY', ok: fallbackOk, at: checkedAt });
    return fallbackOk;
  })().finally(() => {
    inFlightConnectivityCheck = null;
  });

  return inFlightConnectivityCheck;
};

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
  cloudReadError: string | null;
  consecutiveFailures: number;
  isRateLimited: boolean;

  setOnline: (online: boolean) => void;
  setCloudReadError: (error: string | null) => void;
  setPendingSales: (sales: any[]) => void;
  recalculatePending: () => void;
  syncSaleNow: (saleId: string) => Promise<boolean>;
  syncSaleNowWithResult: (
    saleId: string,
    options?: { archiveOnReject?: boolean },
  ) => Promise<{ success: boolean; conflict?: boolean; rejected?: boolean; error?: string }>;
  syncAll: (force?: boolean, reconnected?: boolean) => Promise<SyncResult>;
  flushOnPageHide: (forceAll?: boolean) => void;

  enqueue: (request: any) => void;
  dequeue: (id: string) => void;
  clearQueue: () => void;
}

const inFlightSaleUploads = new Map<string, number>();
let activeSyncPromise: Promise<SyncResult> | null = null;
let pendingFollowUpForce = false;

function cleanSalePayload(sale: any): Record<string, any> {
  const { backupAt, syncStatus, ...cleanData } = sale;
  return cleanData;
}

export interface OfflineStockConflict {
  id: string;
  invoiceNumber?: string;
  total?: number;
  date?: string;
  time?: string;
  conflictReason: string;
  flaggedAt: number;
}

export function getOfflineStockConflicts(): OfflineStockConflict[] {
  try {
    const key = getScopedQueueKey(STOCK_CONFLICTS_STORAGE_KEY);
    if (!key) return [];
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function dismissOfflineStockConflict(id: string): void {
  try {
    const key = getScopedQueueKey(STOCK_CONFLICTS_STORAGE_KEY);
    if (!key) return;
    const filtered = getOfflineStockConflicts().filter((item) => item?.id !== id);
    localStorage.setItem(key, JSON.stringify(filtered));
  } catch {
    // Ignore storage errors
  }
}

function saveStockConflictRecord(sale: any, reason: string) {
  try {
    const key = getScopedQueueKey(STOCK_CONFLICTS_STORAGE_KEY);
    if (!key) return;
    const raw = localStorage.getItem(key);
    const list = raw ? JSON.parse(raw) : [];
    const filtered = Array.isArray(list) ? list.filter((x: any) => x?.id !== sale?.id) : [];
    filtered.push({ ...cleanSalePayload(sale), conflictReason: reason, flaggedAt: Date.now() });
    localStorage.setItem(key, JSON.stringify(filtered.slice(-50)));
  } catch {
    // Ignore storage errors
  }
}

async function uploadSaleWithFallback(
  sale: any,
): Promise<{ id: string; success: boolean; conflict?: boolean; rejected?: boolean; rateLimited?: boolean; error?: string }> {
  const cleanData = cleanSalePayload(sale);
  const saleRef = tenantDoc('sales', sale.id);

  inFlightSaleUploads.set(sale.id, Date.now());
  try {
    if (IS_SAAS_ENABLED && SAAS_API_URL) {
      if (!auth.currentUser) {
        return { id: sale.id, success: false, error: 'Authentication required' };
      }
      let token = await auth.currentUser.getIdToken();
      const postSale = async (authToken: string) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        try {
          return await fetch(`${SAAS_API_URL}/v1/tenant/sales`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({ saleId: sale.id, sale: cleanData }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      };

      let res = await postSale(token);
      if (res.status === 401) {
        try {
          token = await auth.currentUser.getIdToken(true);
          res = await postSale(token);
        } catch {
          // Keep original 401 response if forced token refresh fails
        }
      }
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        return { id: sale.id, success: true };
      }
      if (res.status === 409 && body?.error === 'INSUFFICIENT_STOCK') {
        return {
          id: sale.id,
          success: false,
          conflict: true,
          rejected: true,
          error: body?.message || 'Insufficient stock to complete sale.',
        };
      }
      if (body?.retryable === true || res.status === 401 || res.status === 408 || res.status === 429 || res.status >= 500) {
        return {
          id: sale.id,
          success: false,
          rateLimited: res.status === 429,
          error: body?.message || body?.error || `Temporary server error (${res.status})`,
        };
      }
      if (res.status >= 400 && res.status < 500) {
        return {
          id: sale.id,
          success: false,
          rejected: true,
          error: body?.message || body?.error || 'Sale rejected by server.',
        };
      }
      return { id: sale.id, success: false, error: body?.message || body?.error || `Server error (${res.status})` };
    }

    await withTimeout(setDoc(saleRef, cleanData, { merge: true }), 7000, 'setDoc');
    return { id: sale.id, success: true };
  } catch (sdkErr: any) {
    const msg = sdkErr?.message || '';
    const isPermissionError = sdkErr?.code === 'permission-denied';
    if (isPermissionError) {
      console.error(`Permission denied syncing sale ${sale.id}:`, sdkErr);
      return { id: sale.id, success: false, rejected: true, error: msg };
    }

    if (IS_SAAS_ENABLED && SAAS_API_URL) {
      return { id: sale.id, success: false, error: msg || 'Network unreachable' };
    }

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

async function flushOfflineOp(
  op: OfflineOp,
): Promise<{ ok: boolean; drop?: boolean; rateLimited?: boolean; reason?: string }> {
  try {
    if (op.type === 'EXPENSE_CREATE') {
      const expRef = tenantDoc('expenses', op.docId);
      try {
        await withTimeout(setDoc(expRef, op.payload, { merge: true }), 7000, 'expense');
        return { ok: true };
      } catch (err: any) {
        if (err?.code === 'permission-denied') {
          return { ok: false, drop: true, reason: err?.message || 'Permission denied saving expense.' };
        }
        const restOk = await firestoreRestUpsert('expenses', op.docId, op.payload, { timeoutMs: 8000 });
        return { ok: restOk };
      }
    }

    if (op.type === 'CREDIT_REPAYMENT') {
      if (IS_SAAS_ENABLED && SAAS_API_URL) {
        if (!auth.currentUser) return { ok: false };
        try {
          const postRepay = async (authToken: string) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 9000);
            try {
              return await fetch(`${SAAS_API_URL}/v1/tenant/credits/${encodeURIComponent(op.saleId)}/repay`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${authToken}`,
                },
                body: JSON.stringify({
                  amount: op.amount,
                  repaymentId: op.repaymentId,
                  method: op.repaymentPayload?.method || 'CASH',
                  cashierName: op.repaymentPayload?.cashier || 'Staff',
                }),
                signal: controller.signal,
              });
            } finally {
              clearTimeout(timer);
            }
          };

          let token = await auth.currentUser.getIdToken();
          let res = await postRepay(token);
          if (res.status === 401 && auth.currentUser) {
            try {
              token = await auth.currentUser.getIdToken(true);
              res = await postRepay(token);
            } catch {
              return { ok: false };
            }
          }
          if (res.ok) return { ok: true };
          const errBody = await res.json().catch(() => ({}));
          if (res.status >= 400 && res.status < 500 && !isRetryableHttpStatus(res.status) && !errBody?.retryable) {
            return { ok: false, drop: true, reason: errBody?.error || 'Repayment rejected by server.' };
          }
          return { ok: false, rateLimited: res.status === 429 };
        } catch {
          // Network or timeout glitch — preserve in offline queue for retry
          return { ok: false };
        }
      }

      const saleRef = tenantDoc('sales', op.saleId);
      try {
        const snap = await withTimeout(getDocFromServer(saleRef), 6000, 'repay-check');
        if (snap.exists()) {
          const reps = snap.data()?.repayments;
          if (Array.isArray(reps) && reps.some((r: any) => r?.id === op.repaymentId)) {
            return { ok: true };
          }
        }
      } catch {
        // Proceed with updateDoc
      }

      try {
        await withTimeout(
          updateDoc(saleRef, {
            creditPaid: increment(op.amount),
            repayments: arrayUnion(op.repaymentPayload),
          }),
          7000,
          'repay-update',
        );
        return { ok: true };
      } catch (err: any) {
        if (err?.code === 'permission-denied') {
          return { ok: false, drop: true, reason: err?.message || 'Permission denied recording repayment.' };
        }
        return { ok: false };
      }
    }

    if (op.type === 'SALE_STATUS_UPDATE') {
      if (IS_SAAS_ENABLED && SAAS_API_URL) {
        if (!auth.currentUser) return { ok: false };
        try {
          const postStatus = async (authToken: string) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 9000);
            try {
              return await fetch(`${SAAS_API_URL}/v1/tenant/sales/${encodeURIComponent(op.saleId)}/status`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${authToken}`,
                },
                body: JSON.stringify({ status: op.status }),
                signal: controller.signal,
              });
            } finally {
              clearTimeout(timer);
            }
          };

          let token = await auth.currentUser.getIdToken();
          let res = await postStatus(token);
          if (res.status === 401 && auth.currentUser) {
            try {
              token = await auth.currentUser.getIdToken(true);
              res = await postStatus(token);
            } catch {
              return { ok: false };
            }
          }
          if (res.ok || res.status === 404) return { ok: true };
          if (res.status === 409) {
            const errBody = await res.json().catch(() => ({}));
            return {
              ok: false,
              drop: true,
              reason: errBody?.message || 'Cannot update sale status due to stock conflict.',
            };
          }
          const errBody = await res.json().catch(() => ({}));
          if (res.status >= 400 && res.status < 500 && !isRetryableHttpStatus(res.status) && !errBody?.retryable) {
            return {
              ok: false,
              drop: true,
              reason: errBody?.error || errBody?.message || 'Status update rejected.',
            };
          }
          return { ok: false, rateLimited: res.status === 429 };
        } catch {
          return { ok: false };
        }
      }

      const saleRef = tenantDoc('sales', op.saleId);
      const serverSnap = await withTimeout(getDocFromServer(saleRef), 6000, 'sale-status-check').catch(() => null);
      const currentServerStatus = serverSnap?.exists() ? String(serverSnap.data()?.status || 'completed').toLowerCase() : null;
      if (currentServerStatus === op.status) {
        return { ok: true }; // Already transitioned — never replay stock adjustments twice
      }
      await withTimeout(updateDoc(saleRef, { status: op.status }), 7000, 'sale-status');
      if (Array.isArray(op.stockAdjustments)) {
        for (const adj of op.stockAdjustments) {
          if (adj.productId && adj.delta !== 0) {
            await withTimeout(
              updateDoc(tenantDoc('products', adj.productId), { stock: increment(adj.delta) }),
              5000,
              'status-stock',
            ).catch(() => {});
          }
        }
      }
      return { ok: true };
    }

    return { ok: false, drop: true, reason: 'Unsupported offline operation type.' };
  } catch (e: any) {
    if (e?.code === 'permission-denied') {
      return { ok: false, drop: true, reason: e?.message || 'Permission denied.' };
    }
    console.warn(`Offline op ${op.id} (${op.type}) deferred:`, e);
    return { ok: false };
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
  cloudReadError: null,
  consecutiveFailures: 0,
  isRateLimited: false,

  setOnline: (isOnline: boolean) => set({ isOnline }),
  setCloudReadError: (cloudReadError: string | null) => set({ cloudReadError }),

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

  syncSaleNowWithResult: async (saleId: string, options?: { archiveOnReject?: boolean }) => {
    const backup = getOfflineSalesBackup().find((s) => s.id === saleId);
    if (!backup) return { success: true };

    const result = await uploadSaleWithFallback(backup);
    if (result.success) {
      removeSalesFromOfflineBackup([saleId]);
      const { useSaleStore } = await import('./dataStore');
      useSaleStore.setState((prev) => ({
        sales: prev.sales.map((s) =>
          s.id === saleId ? { ...s, syncStatus: 'synced' as const } : s,
        ),
      }));
      set({ isOnline: true, lastSyncedAt: Date.now(), syncError: null, consecutiveFailures: 0, isRateLimited: false });
      return { success: true };
    }

    if (!result.conflict && !result.rejected && result.rateLimited) {
      set({ isRateLimited: true });
    }

    if (options?.archiveOnReject && (result.conflict || result.rejected)) {
      saveStockConflictRecord(backup, result.error || 'Rejected during cloud sync.');
      removeSalesFromOfflineBackup([saleId]);
      const { useSaleStore } = await import('./dataStore');
      useSaleStore.setState((prev) => ({
        sales: prev.sales.map((s) =>
          s.id === saleId ? { ...s, syncStatus: 'conflict' as any } : s,
        ),
      }));
      toast.error(result.conflict ? 'Sale Stock Conflict' : 'Sale Rejected', {
        description: result.error || `Sale ${backup?.invoiceNumber || saleId} could not sync cleanly and was archived for review.`,
        duration: 10000,
      });
    }

    return {
      success: false,
      conflict: result.conflict,
      rejected: result.rejected,
      error: result.error,
    };
  },

  syncSaleNow: async (saleId: string) => {
    const res = await get().syncSaleNowWithResult(saleId);
    return res.success;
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

    for (const sale of candidates.slice(-8)) {
      if (IS_SAAS_ENABLED && SAAS_API_URL) {
        saasSaleKeepalive(sale);
      } else {
        firestoreRestUpsert('sales', sale.id, cleanSalePayload(sale), { keepalive: true });
      }
    }
  },

  syncAll: async (force = false, reconnected = false): Promise<SyncResult> => {
    if (activeSyncPromise) {
      if (force) pendingFollowUpForce = true;
      return activeSyncPromise;
    }

    const runSync = async (): Promise<SyncResult> => {
      const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : null;
      const lockName = `msikaflo_sync_${getActiveTenantId() || 'legacy'}`;

      const executeSync = async (): Promise<SyncResult> => {
        const wasOffline = !get().isOnline || reconnected;
        set({ isSyncing: true, syncError: null });

        const watchdog = setTimeout(() => {
          if (get().isSyncing) {
            console.warn('Sync watchdog reset stalled isSyncing flag.');
            set({ isSyncing: false });
          }
        }, 20000);

        try {
          const online = await checkRealConnectivity(force);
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

          if (IS_SAAS_ENABLED && !auth.currentUser) {
            clearTimeout(watchdog);
            set({ isSyncing: false });
            if (force) {
              toast.warning('Sign-in required to sync', {
                description: 'Please re-authenticate to synchronize queued offline records with cloud.',
              });
            }
            return { success: false, syncedCount: 0, error: 'Authentication required' };
          }

          if (wasOffline || force) {
            nudgeFirestoreNetwork(false).catch(() => {});
          }

          let syncedCount = 0;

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

          const now = Date.now();
          const pendingList = Array.from(allPendingMap.values()).filter((s) => {
            const startedAt = inFlightSaleUploads.get(s.id);
            return !startedAt || now - startedAt > 10000;
          });

          let hadFailures = false;
          let hitRateLimit = false;

          if (pendingList.length > 0) {
            const confirmedIds: string[] = [];
            const conflictIds: string[] = [];
            const batchSize = getAdaptiveBatchSize(
              typeof navigator !== 'undefined' ? ((navigator as any).connection ?? null) : null,
            );
            for (let i = 0; i < pendingList.length; i += batchSize) {
              const chunk = pendingList.slice(i, i + batchSize);
              const results = await Promise.all(chunk.map(uploadSaleWithFallback));
              for (const r of results) {
                if (r.success) {
                  confirmedIds.push(r.id);
                } else if (r.conflict || r.rejected) {
                  conflictIds.push(r.id);
                  const flaggedSale = pendingList.find((s) => s.id === r.id);
                  if (flaggedSale) {
                    saveStockConflictRecord(flaggedSale, r.error || 'Rejected during cloud sync.');
                  }
                  toast.error(r.conflict ? 'Offline Sale Stock Conflict' : 'Offline Sale Rejected', {
                    description: r.error || `Sale ${flaggedSale?.invoiceNumber || r.id} could not sync cleanly and was archived for review.`,
                    duration: 10000,
                  });
                } else {
                  hadFailures = true;
                  if (r.rateLimited) hitRateLimit = true;
                }
              }
            }

            if (conflictIds.length > 0) {
              removeSalesFromOfflineBackup(conflictIds);
              const conflictSet = new Set(conflictIds);
              useSaleStore.setState((prev) => ({
                sales: prev.sales.map((s) =>
                  conflictSet.has(s.id) ? { ...s, syncStatus: 'conflict' as any } : s,
                ),
              }));
            }

            if (confirmedIds.length > 0) {
              removeSalesFromOfflineBackup(confirmedIds);
              syncedCount += confirmedIds.length;
              const flushedSet = new Set(confirmedIds);
              useSaleStore.setState((prev) => ({
                sales: prev.sales.map((s) =>
                  flushedSet.has(s.id) ? { ...s, syncStatus: 'synced' as const } : s,
                ),
              }));
            }
          }

          const pendingOps = getOfflineOps().sort((a, b) => a.createdAt - b.createdAt);
          if (pendingOps.length > 0) {
            const completedOpIds: string[] = [];
            const droppedOpIds: string[] = [];
            for (const op of pendingOps) {
              const res = await flushOfflineOp(op);
              if (res.ok) {
                completedOpIds.push(op.id);
                syncedCount += 1;
              } else if (res.drop) {
                droppedOpIds.push(op.id);
                saveStockConflictRecord(op, res.reason || 'Offline operation rejected by server.');
                toast.error('Offline Update Rejected', {
                  description: res.reason || 'A queued offline change was rejected and archived.',
                });
              } else {
                hadFailures = true;
                if (res.rateLimited) hitRateLimit = true;
              }
            }
            if (completedOpIds.length > 0 || droppedOpIds.length > 0) {
              removeOfflineOps([...completedOpIds, ...droppedOpIds]);
            }
          }

          if (force) {
            useSaleStore.getState().refreshFromServer().catch(() => {});
          }

          clearTimeout(watchdog);
          const finalBackup = getOfflineSalesBackup();
          const finalOps = getOfflineOps();
          const stillPendingSales = useSaleStore
            .getState()
            .sales.filter((s) => finalBackup.some((b) => b.id === s.id));

          const nextFailures = hadFailures ? get().consecutiveFailures + 1 : 0;
          const syncedAt = Date.now();

          set({
            isSyncing: false,
            lastSyncedAt: syncedAt,
            syncError: hadFailures
              ? hitRateLimit
                ? 'Server database is temporarily busy. Retrying automatically with backoff.'
                : 'Some records could not be uploaded yet. Will retry automatically.'
              : null,
            consecutiveFailures: nextFailures,
            isRateLimited: hitRateLimit,
            pendingSales: stillPendingSales,
            queue: finalBackup,
            pendingOpsCount: finalOps.length,
            pendingCount: finalBackup.length + finalOps.length,
          });

          if (!hadFailures) {
            broadcastSyncBus({
              type: 'SYNC_DONE',
              tenantId: getActiveTenantId() || 'legacy',
              lastSyncedAt: syncedAt,
            });
          }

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

      if (locks && typeof locks.request === 'function' && !force) {
        return await locks.request(lockName, { ifAvailable: true }, async (lock: any) => {
          if (!lock) {
            // Another open browser tab holds the sync lock and is already draining the queue
            return { success: true, syncedCount: 0 };
          }
          return await executeSync();
        });
      }

      return await executeSync();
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
      const salesKey = getScopedQueueKey(OFFLINE_SALES_STORAGE_KEY);
      const opsKey = getScopedQueueKey(OFFLINE_OPS_STORAGE_KEY);
      if (salesKey) localStorage.removeItem(salesKey);
      if (opsKey) localStorage.removeItem(opsKey);
    } catch {
      // Ignore
    }
    set({ queue: [], pendingCount: 0, pendingOpsCount: 0 });
  },
}));

registerTenantResetHandler((nextTenantId) => {
  inFlightSaleUploads.clear();
  pendingFollowUpForce = false;
  if (!nextTenantId) {
    useSyncQueueStore.setState({
      queue: [],
      pendingSales: [],
      pendingCount: 0,
      pendingOpsCount: 0,
      syncError: null,
      cloudReadError: null,
      consecutiveFailures: 0,
      isRateLimited: false,
    });
  } else {
    useSyncQueueStore.setState({ cloudReadError: null });
    useSyncQueueStore.getState().recalculatePending();
  }
});
