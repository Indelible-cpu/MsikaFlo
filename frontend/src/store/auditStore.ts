import { create } from 'zustand';
import { query, orderBy, addDoc, limit, where, getDocs, writeBatch } from 'firebase/firestore';
import { db, safeOnSnapshot, tenantCollection } from '../lib/firebase';
import { IS_SAAS_ENABLED, getActiveTenantId, registerTenantResetHandler } from '../lib/tenantContext';
import { useAuthStore, registerListener } from './authStore';

export interface AuditLog {
  id: string;
  action: string;
  details: string;
  user: string;
  timestamp: number;
}

interface AuditState {
  logs: AuditLog[];
  loadLogs: () => void;
  addLog: (action: string, details: string) => Promise<void>;
  clearOldLogs: (cutoffTimestamp: number) => Promise<void>;
}

let currentAuditUnsub: (() => void) | null = null;
let currentAuditTenant: string | null = null;

export const useAuditStore = create<AuditState>()((set) => ({
  logs: [],
  loadLogs: () => {
    const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
    if (!tenantKey) return;
    if (currentAuditUnsub && currentAuditTenant === tenantKey) return;
    if (currentAuditUnsub) {
      try { currentAuditUnsub(); } catch {}
      currentAuditUnsub = null;
    }
    currentAuditTenant = tenantKey;
    const q = query(tenantCollection('auditLogs'), orderBy('timestamp', 'desc'), limit(100));
    const rawUnsub = safeOnSnapshot(q, (snapshot) => {
      const mapped = snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          action: data.action,
          details: data.details,
          user: data.user,
          timestamp: data.timestamp,
        } as AuditLog;
      });
      set({ logs: mapped });
    }, (err) => {
      console.warn('Failed to load audit logs', err);
    });
    const wrappedUnsub = () => {
      if (currentAuditUnsub === wrappedUnsub) {
        currentAuditUnsub = null;
        currentAuditTenant = null;
      }
      rawUnsub();
    };
    currentAuditUnsub = wrappedUnsub;
    registerListener(wrappedUnsub);
  },
  addLog: async (action: string, details: string) => {
    if (IS_SAAS_ENABLED && !getActiveTenantId()) return;
    const user = useAuthStore.getState().user?.name || 'System';
    try {
      addDoc(tenantCollection('auditLogs'), {
        action,
        details,
        user,
        timestamp: Date.now(),
      }).catch((e) => console.warn('Offline write deferred or failed:', e));
    } catch (err) {
      console.warn('Failed to save audit log', err);
    }
  },
  clearOldLogs: async (cutoffTimestamp: number) => {
    try {
      const q = query(tenantCollection('auditLogs'), where('timestamp', '<', cutoffTimestamp));
      const snapshot = await getDocs(q);
      if (snapshot.empty) return;
      const batchSize = 400;
      const docs = snapshot.docs;
      for (let i = 0; i < docs.length; i += batchSize) {
        const batch = writeBatch(db);
        docs.slice(i, i + batchSize).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch (err) {
      console.error('Failed to clear old audit logs', err);
      throw err;
    }
  },
}));

registerTenantResetHandler(() => {
  if (currentAuditUnsub) {
    try { currentAuditUnsub(); } catch {}
    currentAuditUnsub = null;
    currentAuditTenant = null;
  }
  useAuditStore.setState({ logs: [] });
});
