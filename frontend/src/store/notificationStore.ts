import { create } from 'zustand';
import { query, orderBy, limit } from 'firebase/firestore';
import { auth, safeOnSnapshot, tenantCollection } from '../lib/firebase';
import { IS_SAAS_ENABLED, SAAS_API_URL, getActiveTenantId } from '../lib/tenantContext';

export type CustomerNotificationType =
  | 'PAYMENT_SUBMITTED'
  | 'PAYMENT_PENDING_VERIFICATION'
  | 'PAYMENT_APPROVED'
  | 'SUBSCRIPTION_ACTIVATED'
  | 'LIFETIME_LICENCE_ACTIVATED'
  | 'PAYMENT_REJECTED'
  | 'SUBSCRIPTION_REMINDER'
  | 'SUBSCRIPTION_EXPIRED'
  | 'LEGAL_DOCUMENT_PUBLISHED'
  | 'LEGAL_REACCEPTANCE_REQUIRED'
  | 'SYSTEM_UPDATE_NOTICE';

export interface CustomerNotificationItem {
  id: string;
  tenantId: string;
  type: CustomerNotificationType;
  category: 'BILLING' | 'LEGAL' | 'LIFETIME' | 'SUBSCRIPTION' | 'SYSTEM';
  title: string;
  headline: string;
  message: string;
  planType?: 'MONTHLY' | 'ANNUAL' | 'LIFETIME_LICENCE';
  txRef?: string;
  paymentReference?: string;
  amountFormatted?: string;
  activationDate?: string;
  nextRenewalDate?: string;
  rejectionReason?: string;
  documentId?: string;
  documentVersion?: string;
  celebratory?: boolean;
  celebrationDismissed?: boolean;
  actionUrl?: string;
  actionLabel?: string;
  read: boolean;
  readAt?: number | null;
  emailSent?: boolean;
  createdAt: number;
  expiresAt?: number;
}

interface CustomerNotificationState {
  notifications: CustomerNotificationItem[];
  loading: boolean;
  unsubscribeFn: (() => void) | null;
  activeTenantId: string | null;
  startListening: (tenantId: string) => void;
  stopListening: () => void;
  refreshFromWorker: () => Promise<void>;
  markAsRead: (notifId: string, dismissCelebration?: boolean) => Promise<void>;
  markAllRead: () => Promise<void>;
  upsertLocalNotification: (notif: CustomerNotificationItem) => void;
}

export const useCustomerNotificationStore = create<CustomerNotificationState>((set, get) => ({
  notifications: [],
  loading: false,
  unsubscribeFn: null,
  activeTenantId: null,

  upsertLocalNotification: (notif) => {
    set((state) => {
      const existing = state.notifications.some((n) => n.id === notif.id);
      const next = existing
        ? state.notifications.map((n) => (n.id === notif.id ? notif : n))
        : [notif, ...state.notifications];
      return {
        notifications: next.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)),
      };
    });
  },

  refreshFromWorker: async () => {
    if (!IS_SAAS_ENABLED || !SAAS_API_URL || !auth.currentUser) return;
    set({ loading: true });
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/tenant/notifications`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.notifications)) {
          set({
            notifications: (json.notifications as CustomerNotificationItem[]).sort(
              (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0),
            ),
          });
        }
      }
    } catch {
      // Offline / network fallback relies on Firestore cache
    } finally {
      set({ loading: false });
    }
  },

  startListening: (tenantId: string) => {
    if (!IS_SAAS_ENABLED || !tenantId || tenantId === 'legacy') return;
    const prev = get();
    if (prev.activeTenantId === tenantId && prev.unsubscribeFn) return;
    if (prev.unsubscribeFn) prev.unsubscribeFn();

    const q = query(
      tenantCollection('notifications', tenantId),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const unsub = safeOnSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<CustomerNotificationItem, 'id'>),
          id: d.id,
        }));
        set({
          notifications: items.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)),
        });
      },
      () => {
        void get().refreshFromWorker();
      },
    );

    set({ unsubscribeFn: unsub, activeTenantId: tenantId });
  },

  stopListening: () => {
    const prev = get().unsubscribeFn;
    if (prev) prev();
    set({ unsubscribeFn: null, activeTenantId: null, notifications: [] });
  },

  markAsRead: async (notifId: string, dismissCelebration = false) => {
    const nowMs = Date.now();
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.id === notifId
          ? {
              ...n,
              read: true,
              readAt: n.readAt || nowMs,
              ...(dismissCelebration ? { celebrationDismissed: true } : {}),
            }
          : n,
      ),
    }));

    const tenantId = getActiveTenantId();
    if (!SAAS_API_URL || !auth.currentUser || !tenantId || tenantId === 'legacy') return;
    try {
      const token = await auth.currentUser.getIdToken();
      await fetch(`${SAAS_API_URL}/v1/tenant/notifications/read`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: notifId, dismissCelebration }),
      });
    } catch {
      // Ignore offline errors; next snapshot/refresh reconciles
    }
  },

  markAllRead: async () => {
    const nowMs = Date.now();
    set((state) => ({
      notifications: state.notifications.map((n) => ({
        ...n,
        read: true,
        readAt: n.readAt || nowMs,
      })),
    }));

    if (!SAAS_API_URL || !auth.currentUser) return;
    try {
      const token = await auth.currentUser.getIdToken();
      await fetch(`${SAAS_API_URL}/v1/tenant/notifications/read`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ all: true }),
      });
    } catch {
      // Ignore offline errors
    }
  },
}));
