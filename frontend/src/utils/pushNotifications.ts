import { getToken, onMessage } from 'firebase/messaging';
import { updateDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { auth, getFirebaseMessaging, tenantDoc } from '../lib/firebase';
import { IS_SAAS_ENABLED, SAAS_API_URL, getTenantContext, tenantStorageKey } from '../lib/tenantContext';

const LOCAL_FCM_TOKEN_KEY = 'msikaflo_fcm_token';

export interface NotificationPreferences {
  notifyCashierSales: boolean;
  notifyOnlineOrders: boolean;
  notifyCreditPayments: boolean;
  notifyLowStock: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  notifyCashierSales: true,
  notifyOnlineOrders: true,
  notifyCreditPayments: true,
  notifyLowStock: true,
};

export function isPushNotificationSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'serviceWorker' in navigator &&
    'Notification' in window &&
    'PushManager' in window
  );
}

export function getPushPermissionState(): NotificationPermission | 'unsupported' {
  if (!isPushNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestPushPermission(
  userId: string,
  options?: { isSuperAdmin?: boolean },
): Promise<{ success: boolean; token?: string; error?: string }> {
  if (!isPushNotificationSupported()) {
    return {
      success: false,
      error: 'Push notifications are not supported on this browser or device.',
    };
  }

  if (Notification.permission === 'denied') {
    return {
      success: false,
      error:
        'Notification permission was previously blocked. Please enable notifications in your browser or phone site settings.',
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        success: false,
        error: 'Notification permission was not granted.',
      };
    }

    // Unregister any historical FCM worker registered on root scope '/' so VitePWA's SW owns '/'
    const existingRegs = await navigator.serviceWorker.getRegistrations().catch(() => []);
    for (const reg of existingRegs) {
      const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
      if (scriptUrl.includes('firebase-messaging-sw.js') && reg.scope === `${window.location.origin}/`) {
        await reg.unregister().catch(() => {});
      }
    }

    const registration = await navigator.serviceWorker.register(
      '/firebase-messaging-sw.js',
      { scope: '/firebase-cloud-messaging-push-scope' },
    );

    if (!registration.active) {
      await new Promise<void>((resolve) => {
        const sw = registration.installing || registration.waiting;
        if (!sw) {
          resolve();
          return;
        }
        const onStateChange = () => {
          if (sw.state === 'activated' || sw.state === 'redundant') {
            sw.removeEventListener('statechange', onStateChange);
            resolve();
          }
        };
        sw.addEventListener('statechange', onStateChange);
        setTimeout(resolve, 4000);
      });
    }

    const messaging = await getFirebaseMessaging();
    if (!messaging) {
      return {
        success: false,
        error: 'Firebase Cloud Messaging is unavailable.',
      };
    }

    const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim() || undefined;
    const token = await getToken(messaging, {
      serviceWorkerRegistration: registration,
      vapidKey: vapidKey || undefined,
    });

    if (!token) {
      return {
        success: false,
        error: 'Unable to generate device push token from Firebase.',
      };
    }

    if (!userId || userId.startsWith('local-')) {
      localStorage.setItem(tenantStorageKey(LOCAL_FCM_TOKEN_KEY), token);
      return { success: true, token };
    }

    if (IS_SAAS_ENABLED) {
      if (!auth.currentUser) {
        await Promise.race([
          auth.authStateReady(),
          new Promise<void>((resolve) => setTimeout(resolve, 4000)),
        ]).catch(() => {});
      }

      const ctx = getTenantContext();
      let resolvedTenantId = ctx?.tenantId || '';
      let isSuperAdmin = Boolean(options?.isSuperAdmin || ctx?.isSuperAdmin);

      if ((!resolvedTenantId && !isSuperAdmin) || !ctx) {
        const claims = await auth.currentUser?.getIdTokenResult().then((r) => r.claims).catch(() => null);
        if (claims) {
          if (claims.isSuperAdmin === true) isSuperAdmin = true;
          if (typeof claims.tenantId === 'string' && claims.tenantId) {
            resolvedTenantId = claims.tenantId;
          }
        }
      }

      const storageScope = isSuperAdmin && !resolvedTenantId ? '__superadmin__' : (resolvedTenantId || null);
      localStorage.setItem(tenantStorageKey(LOCAL_FCM_TOKEN_KEY, storageScope), token);

      if (isSuperAdmin && !resolvedTenantId) {
        if (SAAS_API_URL && auth.currentUser) {
          try {
            const idToken = await auth.currentUser.getIdToken();
            await fetch(`${SAAS_API_URL}/v1/admin/push-token`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({ token }),
            });
          } catch (adminErr) {
            console.warn('Could not persist Super Admin FCM token:', adminErr);
          }
        }
        return { success: true, token };
      }

      if (!resolvedTenantId) {
        return { success: true, token };
      }

      try {
        await updateDoc(tenantDoc('users', userId, resolvedTenantId), {
          fcmTokens: arrayUnion(token),
          lastTokenUpdate: Date.now(),
        });
      } catch (dbErr) {
        console.warn('Could not persist FCM token to user document:', dbErr);
      }
      return { success: true, token };
    }

    localStorage.setItem(tenantStorageKey(LOCAL_FCM_TOKEN_KEY), token);
    try {
      await updateDoc(tenantDoc('users', userId), {
        fcmTokens: arrayUnion(token),
        lastTokenUpdate: Date.now(),
      });
    } catch (dbErr) {
      console.warn('Could not persist FCM token to user document:', dbErr);
    }

    return { success: true, token };
  } catch (err: any) {
    console.error('Failed to request push notification permission:', err);
    return {
      success: false,
      error: err?.message || 'An error occurred while enabling notifications.',
    };
  }
}

export async function removePushToken(userId: string): Promise<void> {
  const ctx = getTenantContext();
  if (IS_SAAS_ENABLED && (!ctx?.tenantId || ctx?.isSuperAdmin)) {
    localStorage.removeItem(tenantStorageKey(LOCAL_FCM_TOKEN_KEY, ctx?.isSuperAdmin && !ctx?.tenantId ? '__superadmin__' : null));
    return;
  }
  const storageKey = tenantStorageKey(LOCAL_FCM_TOKEN_KEY);
  const token = localStorage.getItem(storageKey);
  if (!token || !userId || userId.startsWith('local-')) return;

  try {
    await updateDoc(tenantDoc('users', userId), {
      fcmTokens: arrayRemove(token),
    });
  } catch (err) {
    console.warn('Could not remove FCM token from Firestore:', err);
  } finally {
    localStorage.removeItem(storageKey);
  }
}

export function getUserNotificationPrefs(user: any): NotificationPreferences {
  if (!user || !user.notificationPrefs) {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
  return {
    notifyCashierSales: user.notificationPrefs.notifyCashierSales ?? true,
    notifyOnlineOrders: user.notificationPrefs.notifyOnlineOrders ?? true,
    notifyCreditPayments: user.notificationPrefs.notifyCreditPayments ?? true,
    notifyLowStock: user.notificationPrefs.notifyLowStock ?? true,
  };
}

export async function updateUserNotificationPrefs(
  userId: string,
  prefs: Partial<NotificationPreferences>,
): Promise<void> {
  if (!userId || userId.startsWith('local-')) return;
  const ctx = getTenantContext();
  if (IS_SAAS_ENABLED && !ctx?.tenantId) return;
  await updateDoc(tenantDoc('users', userId), {
    notificationPrefs: prefs,
  });
}

export function initForegroundNotificationListener(
  onNotification: (payload: any) => void,
): () => void {
  let unsubscribe: (() => void) | null = null;

  getFirebaseMessaging().then((messaging) => {
    if (!messaging) return;
    try {
      unsubscribe = onMessage(messaging, (payload) => {
        onNotification(payload);
      });
    } catch (e) {
      console.warn('Failed to attach FCM foreground listener:', e);
    }
  });

  return () => {
    if (unsubscribe) unsubscribe();
  };
}

export interface SaleNotificationPayload {
  type: 'SALE' | 'ONLINE_ORDER' | 'SERVING_DUE';
  saleId?: string;
  invoiceNumber?: string;
  orderNumber?: string;
  cashierName?: string;
  cashierUid?: string;
  amount: number;
  paymentMethod?: string;
  currency?: string;
  itemCount?: number;
}

export async function dispatchSalePushNotification(
  payload: SaleNotificationPayload,
): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }

    const endpoint = IS_SAAS_ENABLED && SAAS_API_URL ? `${SAAS_API_URL}/v1/notify` : '/api/notify';
    let token: string | null = null;
    try {
      if (auth.currentUser) {
        token = await auth.currentUser.getIdToken();
      }
    } catch {
      // ignore
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    }).catch((err) => {
      console.warn('Push notification dispatch network notice:', err);
    });
  } catch (err) {
    console.warn('Push notification dispatch skipped or failed:', err);
  }
}
