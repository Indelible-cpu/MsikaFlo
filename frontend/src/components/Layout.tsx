import React, { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { ShoppingCart, LayoutDashboard, Users, CreditCard, Package, Receipt, BarChart3, Settings as SettingsIcon, LogOut, ClipboardList, Menu, Bell, User, CloudOff, CloudUpload, Cloud, Lock, Search, TrendingUp, GitBranch, Sun, Moon, AlertTriangle, CheckCircle2, Trash2, ShoppingBag, Store, ExternalLink, PiggyBank, Sparkles, Landmark, Building2, LifeBuoy, ShieldAlert, Megaphone } from 'lucide-react';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { doc, query, where } from 'firebase/firestore';
import { auth, db, nudgeFirestoreNetwork, safeOnSnapshot, tenantCollection } from '../lib/firebase';
import { IS_SAAS_ENABLED, SAAS_API_URL, getTenantContext, useTenantContext } from '../lib/tenantContext';
import { hasFeature, getSubscriptionBannerState } from '../lib/entitlements';
import {
  useAdminNavCounts,
  setAdminNavCounts,
  useAdminNotifications,
  setAdminNotifications,
  markAdminNotificationsRead,
  usePlatformLogo,
} from '../lib/platformBranding';
import MediaImage from './MediaImage';
import { useAuthStore } from '../store/authStore';
import { useSettingsStore } from '../store/settingsStore';
import { useSaleStore, useCreditStore, useExpenseStore, useEmployeeStore } from '../store/dataStore';
import { useProductStore, useCartStore } from '../store/cartStore';
import { useCustomerNotificationStore, type CustomerNotificationItem } from '../store/notificationStore';
import { useSyncEngine } from '../hooks/useSyncEngine';
import { useThemeStore } from '../store/themeStore';
import { toast } from 'sonner';
import {
  initForegroundNotificationListener,
  dispatchSalePushNotification,
  requestPushPermission,
} from '../utils/pushNotifications';
import { calcDailyRealizedProfit, getRemittanceAppreciation } from '../utils/profitUtils';
import { APP_VERSION } from '../utils/version';
import ProfilePhotoModal from './ProfilePhotoModal';
import ActivationCelebrationModal from './ActivationCelebrationModal';
import SystemUpdateNoticeModal, { type SystemUpdateNoticeItem } from './SystemUpdateNoticeModal';
import LegalAcceptanceGate from './LegalAcceptanceGate';
import type { LegalAcceptanceSubmission, LegalDocumentItem } from '../lib/legal';
import { ErrorBoundary } from './ErrorBoundary';

export default function Layout() {

  const { user, logout, loadProfile, loadTenantStatus, unlockTemporarily, passwordRequests, loadPasswordRequests, authReady, needsOnlineReauth, token } = useAuthStore();
  const { companyName, companyLogo, loadSettings, autoLockEnabled, workTimeStart, workTimeEnd, idleLockMinutes, currency, mraTaxEnabled } = useSettingsStore();

  // Use fine-grained selectors — subscribes only to what Layout needs,
  // so a sale or stock change doesn't re-render the entire sidebar
  const products = useProductStore(s => s.products);
  const loadProducts = useProductStore(s => s.loadProducts);
  const { loadHeldCarts } = useCartStore();
  const { loadSales } = useSaleStore();
  const credits = useCreditStore(s => s.credits);
  const loadCredits = useCreditStore(s => s.loadCredits);
  const { loadExpenses } = useExpenseStore();
  const { loadEmployees } = useEmployeeStore();
  const { isOnline, isSyncing, pendingCount, cloudReadError, syncAll } = useSyncEngine();
  const { resolvedTheme, toggleTheme } = useThemeStore();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfilePhotoModal, setShowProfilePhotoModal] = useState(false);
  const [isSystemLocked, setIsSystemLocked] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const [pendingOnlineOrdersCount, setPendingOnlineOrdersCount] = useState(0);
  const [selectedNotifDetail, setSelectedNotifDetail] = useState<CustomerNotificationItem | null>(null);
  const [pendingReacceptanceDocs, setPendingReacceptanceDocs] = useState<LegalDocumentItem[]>([]);
  const [showReacceptanceModal, setShowReacceptanceModal] = useState(false);
  const [reacceptanceSub, setReacceptanceSub] = useState<LegalAcceptanceSubmission | null>(null);
  const [reacceptanceBusy, setReacceptanceBusy] = useState(false);
  const [liveSystemNotice, setLiveSystemNotice] = useState<SystemUpdateNoticeItem | null>(null);
  const [popupSystemNotice, setPopupSystemNotice] = useState<SystemUpdateNoticeItem | null>(null);
  const [notificationExpiryTick, setNotificationExpiryTick] = useState(0);
  const systemNotifPushedRef = useRef<string>('');
  const customerNotifications = useCustomerNotificationStore((s) => s.notifications);
  const startCustomerNotifs = useCustomerNotificationStore((s) => s.startListening);
  const stopCustomerNotifs = useCustomerNotificationStore((s) => s.stopListening);
  const refreshCustomerNotifs = useCustomerNotificationStore((s) => s.refreshFromWorker);
  const markCustomerNotifRead = useCustomerNotificationStore((s) => s.markAsRead);
  const markAllCustomerNotifsRead = useCustomerNotificationStore((s) => s.markAllRead);
  const location = useLocation();
  const navigate = useNavigate();
  const tenantCtx = useTenantContext();
  const [, setTenantRecoveryTick] = useState(0);
  useEffect(() => {
    if (IS_SAAS_ENABLED && user && !user.isSuperAdmin && !tenantCtx?.tenantId) {
      useAuthStore.getState().refreshTenantSession()
        .then(() => setTenantRecoveryTick((n) => n + 1))
        .catch(() => {});
    }
  }, [user?.id, user?.isSuperAdmin, tenantCtx?.tenantId]);
  const isSuperAdminUser = IS_SAAS_ENABLED && (user?.isSuperAdmin === true || tenantCtx?.isSuperAdmin === true);
  const isPlatformAdminOnly = isSuperAdminUser && !tenantCtx?.tenantId;
  const subBanner = getSubscriptionBannerState();
  const isSuspendedTenant = IS_SAAS_ENABLED && subBanner.isBlocked && !isPlatformAdminOnly;
  const hideShopBottomNav = isSuperAdminUser || isSuspendedTenant || location.pathname.startsWith('/admin');
  const rawAdminTab = new URLSearchParams(location.search).get('tab') || 'dashboard';
  const activeAdminTab = (rawAdminTab === 'accounts' || rawAdminTab === 'branding') ? 'settings' : rawAdminTab;
  const adminCounts = useAdminNavCounts();
  const adminNotifications = useAdminNotifications();
  const unreadAdminNotifications = useMemo(
    () => adminNotifications.filter((n) => n.read !== true),
    [adminNotifications],
  );
  const [, setTrialTick] = useState(0);
  const storefrontPath = IS_SAAS_ENABLED
    ? (tenantCtx?.slug ? `/s/${tenantCtx.slug}` : '')
    : '/store';
  const platformLogoUrl = usePlatformLogo();

  // Listen to pending online orders count in real time
  useEffect(() => {
    if (!authReady || !IS_SAAS_ENABLED || !tenantCtx?.tenantId || isPlatformAdminOnly) return;
    if (token === 'offline-cached-token' && !auth.currentUser) return;
    loadTenantStatus();
  }, [authReady, tenantCtx?.tenantId, isPlatformAdminOnly, token, loadTenantStatus]);

  // Customer Notification Centre real-time subscription + legal re-acceptance check (Tenant Admin)
  useEffect(() => {
    if (!authReady || !IS_SAAS_ENABLED || isPlatformAdminOnly || !tenantCtx?.tenantId || user?.role !== 'ADMIN') {
      stopCustomerNotifs();
      return;
    }
    startCustomerNotifs(tenantCtx.tenantId);
    if (auth.currentUser && typeof navigator !== 'undefined' && navigator.onLine) {
      void refreshCustomerNotifs();
      if (SAAS_API_URL) {
        auth.currentUser
          .getIdToken()
          .then((idToken) =>
            fetch(`${SAAS_API_URL}/v1/legal/acceptances`, {
              headers: { Authorization: `Bearer ${idToken}` },
            }),
          )
          .then((res) => (res.ok ? res.json() : null))
          .then((json) => {
            if (json && Array.isArray(json.pendingReacceptance) && json.pendingReacceptance.length > 0) {
              setPendingReacceptanceDocs(json.pendingReacceptance);
            } else {
              setPendingReacceptanceDocs([]);
            }
          })
          .catch(() => {});
      }
    }
    return () => {
      stopCustomerNotifs();
    };
  }, [authReady, isPlatformAdminOnly, tenantCtx?.tenantId, user?.role, startCustomerNotifs, stopCustomerNotifs, refreshCustomerNotifs]);

  // Real-time Scheduled System Update / Maintenance Broadcast listener across all tenant staff
  useEffect(() => {
    if (!authReady || !IS_SAAS_ENABLED || isPlatformAdminOnly || !user?.id || !tenantCtx?.tenantId) {
      setLiveSystemNotice(null);
      setPopupSystemNotice(null);
      return;
    }

    const ackKeyFor = (noticeId: string) => `msikaflo_ack_sys_notice_${user.id}_${noticeId}`;
    const isLocallyAcked = (noticeId: string) => {
      try {
        return localStorage.getItem(ackKeyFor(noticeId)) != null;
      } catch {
        return false;
      }
    };

    const handleIncomingNotice = async (notice: SystemUpdateNoticeItem | null) => {
      if (!notice || notice.status !== 'ACTIVE' || !notice.id) {
        setLiveSystemNotice(null);
        setPopupSystemNotice(null);
        return;
      }
      const expiresAt = Number(notice.scheduledStartAt || 0) + Math.max(1, Number(notice.durationMinutes) || 15) * 60 * 1000;
      if (Date.now() >= expiresAt) {
        setLiveSystemNotice(null);
        setPopupSystemNotice(null);
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
          void navigator.serviceWorker.ready.then(async (registration) => {
            const notifications = await registration.getNotifications({ tag: `msikaflo-sys-${notice.id}` });
            notifications.forEach((notification) => notification.close());
          }).catch(() => {});
        }
        return;
      }
      setLiveSystemNotice(notice);
      if (isLocallyAcked(notice.id)) return;

      // Cross-device check: confirm server hasn't already recorded dismissal for this user
      let ackedRemotely = false;
      if (SAAS_API_URL && auth.currentUser && typeof navigator !== 'undefined' && navigator.onLine) {
        try {
          const idToken = await auth.currentUser.getIdToken();
          const res = await fetch(`${SAAS_API_URL}/v1/tenant/system-notice`, {
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (res.ok) {
            const json = await res.json();
            if (json?.acknowledged) {
              ackedRemotely = true;
              try {
                localStorage.setItem(ackKeyFor(notice.id), String(json.acknowledgedAt || Date.now()));
              } catch {
                // ignore quota errors
              }
            }
          }
        } catch {
          // Offline fallback shows notice cleanly
        }
      }

      if (ackedRemotely) return;
      setPopupSystemNotice(notice);

      const pushSig = `${user.id}:${notice.id}`;
      if (
        systemNotifPushedRef.current !== pushSig &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        'serviceWorker' in navigator
      ) {
        systemNotifPushedRef.current = pushSig;
        navigator.serviceWorker.ready
          .then((reg) => {
            reg.showNotification(`MsikaFlo Update: ${notice.title}`, {
              body: `${notice.scheduledTimeLabel} (${notice.durationLabel}) — ${
                notice.canContinueUsing ? 'You can continue using MsikaFlo normally.' : notice.usabilityGuidance
              }`,
              icon: '/pwa-192x192.png',
              badge: '/pwa-192x192.png',
              tag: `msikaflo-sys-${notice.id}`,
              data: { url: '/pos' },
            } as any);
          })
          .catch(() => {});
      }
    };

    const noticeDocRef = doc(db, 'platformConfig', 'activeSystemNotice');
    const unsub = safeOnSnapshot(
      noticeDocRef,
      (snap) => {
        const data = snap.exists() ? (snap.data() as SystemUpdateNoticeItem) : null;
        void handleIncomingNotice(data);
      },
      () => {
        // Fallback via Worker if Firestore listener errors offline
        if (SAAS_API_URL && auth.currentUser) {
          auth.currentUser
            .getIdToken()
            .then((tok) => fetch(`${SAAS_API_URL}/v1/tenant/system-notice`, { headers: { Authorization: `Bearer ${tok}` } }))
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => {
              if (j?.activeNotice) {
                void handleIncomingNotice(j.activeNotice);
              }
            })
            .catch(() => {});
        }
      },
    );

    return () => {
      unsub();
    };
  }, [authReady, isPlatformAdminOnly, user?.id, tenantCtx?.tenantId]);

  // Automatically close the active notice and its tagged OS notification at expiry.
  useEffect(() => {
    if (!liveSystemNotice?.id) return;
    const noticeId = liveSystemNotice.id;
    const expiresAt = Number(liveSystemNotice.scheduledStartAt || 0) +
      Math.max(1, Number(liveSystemNotice.durationMinutes) || 15) * 60 * 1000;
    const expire = () => {
      setLiveSystemNotice((current) => current?.id === noticeId ? null : current);
      setPopupSystemNotice((current) => current?.id === noticeId ? null : current);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        void navigator.serviceWorker.ready.then(async (registration) => {
          const notifications = await registration.getNotifications({ tag: `msikaflo-sys-${noticeId}` });
          notifications.forEach((notification) => notification.close());
        }).catch(() => {});
      }
      setNotificationExpiryTick((tick) => tick + 1);
    };
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) { expire(); return; }
    const timer = window.setTimeout(expire, Math.min(remaining + 25, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [liveSystemNotice]);

  // Re-render the notification centre exactly when its next update notice expires.
  useEffect(() => {
    const now = Date.now();
    const expiries = customerNotifications
      .filter((item) => item.type === 'SYSTEM_UPDATE_NOTICE')
      .map((item) => Number(item.expiresAt || (Number(item.createdAt || 0) + 15 * 60 * 1000)))
      .filter((expiresAt) => expiresAt > now);
    if (!expiries.length) return;
    const nextExpiry = Math.min(...expiries);
    const timer = window.setTimeout(
      () => setNotificationExpiryTick((tick) => tick + 1),
      Math.min(nextExpiry - now + 25, 2_147_000_000),
    );
    return () => window.clearTimeout(timer);
  }, [customerNotifications, notificationExpiryTick]);

  const handleAcknowledgeSystemNotice = async () => {
    const notice = popupSystemNotice || liveSystemNotice;
    if (!notice?.id || !user?.id) return;
    try {
      localStorage.setItem(`msikaflo_ack_sys_notice_${user.id}_${notice.id}`, String(Date.now()));
    } catch {
      // ignore storage quota
    }
    setPopupSystemNotice(null);

    if (SAAS_API_URL && auth.currentUser) {
      try {
        const idToken = await auth.currentUser.getIdToken();
        await fetch(`${SAAS_API_URL}/v1/tenant/system-notices/${encodeURIComponent(notice.id)}/acknowledge`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
        });
      } catch {
        // Best-effort offline tolerance; local dismissal already prevents re-popup
      }
    }
  };

  // Tenant 14-day free trial daily countdown notifications & auto-lock at exact expiry
  useEffect(() => {
    if (!IS_SAAS_ENABLED || isPlatformAdminOnly || !tenantCtx?.tenantId || !subBanner.isTrial) return;

    if (!subBanner.isBlocked && subBanner.daysRemaining > 0) {
      const todayKey = new Date().toISOString().slice(0, 10);
      const storageKey = `msikaflo_trial_rem_${tenantCtx.tenantId}_${todayKey}_${subBanner.daysRemaining}`;
      if (typeof window !== 'undefined' && !localStorage.getItem(storageKey)) {
        try {
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }
        const remTitle =
          subBanner.daysRemaining <= 1
            ? 'Final Day of Free Trial!'
            : `Free Trial: ${subBanner.daysRemaining} Day(s) Left`;
        const remBody =
          subBanner.daysRemaining <= 1
            ? 'Your 14-day free trial ends today. Pay and upload proof of payment to avoid auto-lock.'
            : `${subBanner.daysRemaining} day(s) remaining in your 14-day free trial. Subscribe under Plan & Billing to avoid interruption.`;

        toast.warning(remTitle, {
          description: remBody,
          duration: 9000,
          action: {
            label: 'Pay / Renew',
            onClick: () => navigate('/billing'),
          },
        });

        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
          navigator.serviceWorker.ready
            .then((reg) => {
              reg.showNotification(remTitle, {
                body: remBody,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: `msikaflo-trial-${tenantCtx.tenantId}-${subBanner.daysRemaining}`,
                data: { url: '/billing' },
              } as any);
            })
            .catch(() => {});
        }
      }
    }

    const trialEnd = Number(tenantCtx.trialEndsAt || 0);
    if (!trialEnd) return;
    const msLeft = trialEnd - Date.now();
    const delayMs = msLeft <= 0 ? 1500 : Math.min(msLeft + 1000, 60 * 60 * 1000);
    const timer = setTimeout(() => {
      setTrialTick((n) => n + 1);
      if (Date.now() >= trialEnd && auth.currentUser) {
        void useAuthStore.getState().refreshTenantSession();
      }
    }, delayMs);
    return () => clearTimeout(timer);
  }, [isPlatformAdminOnly, tenantCtx?.tenantId, tenantCtx?.trialEndsAt, subBanner.isTrial, subBanner.isBlocked, subBanner.daysRemaining, navigate]);

  // Super Admin real-time / periodic alert polling & foreground push for locked/suspended tenants
  useEffect(() => {
    if (!authReady || !IS_SAAS_ENABLED || !isPlatformAdminOnly || !user?.id || !SAAS_API_URL) return;

    const seenIds = new Set<string>();
    let initialized = false;

    const pollAdminAlerts = async () => {
      if (!auth.currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      try {
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch(`${SAAS_API_URL}/v1/admin/overview`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!res.ok) return;
        const json = (await res.json()) as any;
        const notifs = Array.isArray(json.notifications) ? json.notifications : [];
        setAdminNotifications(notifs);
        setAdminNavCounts({
          tenants: Array.isArray(json.tenants) ? json.tenants.length : 0,
          payments: Array.isArray(json.payments) ? json.payments.length : 0,
          packages: Array.isArray(json.packages) ? json.packages.length : 0,
          support: Number(json.kpis?.openSupportTickets ?? 0),
          logs: Array.isArray(json.provisioningLogs) ? json.provisioningLogs.length : 0,
        });

        for (const n of notifs) {
          if (!n?.id || seenIds.has(n.id)) continue;
          seenIds.add(n.id);
          if (initialized && n.read !== true) {
            toast.warning(`Tenant Locked: ${n.businessName}`, {
              description: n.reason,
              duration: 9000,
              action: {
                label: 'View',
                onClick: () => navigate('/admin?tab=tenants'),
              },
            });
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
              navigator.serviceWorker.ready
                .then((reg) => {
                  reg.showNotification(`Tenant Locked: ${n.businessName}`, {
                    body: n.reason,
                    icon: '/pwa-192x192.png',
                    badge: '/pwa-192x192.png',
                    tag: `msikaflo-admin-${n.id}`,
                    data: { url: '/admin?tab=tenants' },
                  } as any);
                })
                .catch(() => {});
            }
          }
        }
        initialized = true;
      } catch {
        // non-blocking
      }
    };

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted' && auth.currentUser) {
      void requestPushPermission(user.id, { isSuperAdmin: true });
    }

    void pollAdminAlerts();
    const interval = setInterval(() => {
      void pollAdminAlerts();
    }, 60000);

    const unsubFCM = initForegroundNotificationListener((payload) => {
      const title = payload.notification?.title || payload.data?.title;
      const body = payload.notification?.body || payload.data?.body;
      const targetUrl = payload.data?.url || '/admin?tab=tenants';
      if (title && body) {
        toast.warning(title, {
          description: body,
          duration: 9000,
          action: {
            label: 'View',
            onClick: () => navigate(targetUrl),
          },
        });
        void pollAdminAlerts();
      }
    });

    return () => {
      clearInterval(interval);
      unsubFCM();
    };
  }, [authReady, isPlatformAdminOnly, user?.id, navigate]);

  const isOfflineCachedSession = IS_SAAS_ENABLED && token === 'offline-cached-token' && !auth.currentUser;
  const companyNameRef = useRef(companyName);
  const currencyRef = useRef(currency);
  const userNameRef = useRef(user?.name);
  const notificationPrefsRef = useRef((user as any)?.notificationPrefs);
  const navigateRef = useRef(navigate);

  useEffect(() => {
    companyNameRef.current = companyName;
    currencyRef.current = currency;
    userNameRef.current = user?.name;
    notificationPrefsRef.current = (user as any)?.notificationPrefs;
    navigateRef.current = navigate;
  });

  useEffect(() => {
    if (authReady && isOfflineCachedSession && isOnline) {
      useAuthStore.setState({ needsOnlineReauth: true });
    }
  }, [authReady, isOfflineCachedSession, isOnline]);

  useEffect(() => {
    if (!authReady) return;
    if (IS_SAAS_ENABLED && (!tenantCtx?.tenantId || subBanner.isBlocked)) return;
    if (isOfflineCachedSession) return;
    if (!hasFeature('storefrontEnabled')) return;
    try {
      const q = query(tenantCollection('onlineOrders'), where('status', '==', 'PENDING'));
      const unsub = safeOnSnapshot(q, (snap) => {
        setPendingOnlineOrdersCount(snap.docs.length);
      }, (err) => {
        console.warn('Unable to subscribe to pending online orders count', err);
      });
      return () => unsub();
    } catch (e) {
      console.warn('Error setting up online orders count', e);
    }
  }, [authReady, tenantCtx?.tenantId, subBanner.isBlocked, isOfflineCachedSession]);

  // Real-time in-app notifications for authorized managers & admins (when Staff Portal is open)
  useEffect(() => {
    if (!user || user.role === 'CASHIER') return;
    if (IS_SAAS_ENABLED && (!tenantCtx?.tenantId || subBanner.isBlocked)) return;

    const sessionStart = Date.now();
    const seenSaleIds = new Set<string>();
    const seenOrderIds = new Set<string>();

    // 1. Sales listener
    const salesQ = query(
      tenantCollection('sales'),
      where('createdAt', '>=', sessionStart)
    );

    const unsubSales = safeOnSnapshot(salesQ, (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const docId = change.doc.id;
          if (seenSaleIds.has(docId)) return;
          seenSaleIds.add(docId);

          const sale = change.doc.data();
          const currentUserName = userNameRef.current;
          // Cashier self-exclusion: do not notify cashier about their own sale
          if (sale.cashier && currentUserName && sale.cashier.trim().toLowerCase() === currentUserName.trim().toLowerCase()) {
            return;
          }

          // Check user preference
          const prefs = notificationPrefsRef.current;
          if (prefs && prefs.notifyCashierSales === false) return;

          const amountFormatted = Number(sale.total || 0).toLocaleString();
          const notifTitle = `🔔 New Sale — ${companyNameRef.current || 'MsikaFlo'}`;
          const notifBody = `Cashier: ${sale.cashier || 'Staff'}\nSale #: ${sale.invoiceNumber || 'INV'}\nAmount: ${currencyRef.current || 'MWK'} ${amountFormatted}\nPayment: ${sale.paymentMethod || 'Cash'}`;

          // 1. In-app toast for when user is looking at the screen
          toast.success(notifTitle, {
            description: notifBody,
            duration: 8000,
            action: {
              label: 'View Sale',
              onClick: () => navigateRef.current('/sales'),
            },
          });

          // 2. Native OS / Android system notification (status bar & lock screen when app is minimized/backgrounded)
          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            if ('serviceWorker' in navigator) {
              navigator.serviceWorker.ready.then((reg) => {
                reg.showNotification(notifTitle, {
                  body: notifBody,
                  icon: '/pwa-192x192.png',
                  badge: '/pwa-192x192.png',
                  tag: 'msikaflo-sale-' + docId,
                  vibrate: [200, 100, 200],
                  data: { url: '/sales' },
                } as any);
              }).catch(() => {});
            }
          }
        }
      });
    }, (err) => {
      console.warn('Real-time sale notification listener notice:', err);
    });

    // 2. Online orders listener
    const ordersQ = query(
      tenantCollection('onlineOrders'),
      where('createdAt', '>=', sessionStart)
    );

    const unsubOrders = safeOnSnapshot(ordersQ, (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const docId = change.doc.id;
          if (seenOrderIds.has(docId)) return;
          seenOrderIds.add(docId);

          const order = change.doc.data();
          const prefs = notificationPrefsRef.current;
          if (prefs && prefs.notifyOnlineOrders === false) return;

          const amountFormatted = Number(order.total || 0).toLocaleString();
          const orderTitle = '🔔 New Online Purchase';
          const orderBody = `Purchase #: #${order.orderId || docId.slice(-5)}\nAmount: ${currencyRef.current || 'MWK'} ${amountFormatted}`;

          // 1. In-app toast
          toast.info(orderTitle, {
            description: orderBody,
            duration: 8000,
            action: {
              label: 'View Purchase',
              onClick: () => navigateRef.current('/online-orders'),
            },
          });

          // 2. Native OS / Android system notification
          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            if ('serviceWorker' in navigator) {
              navigator.serviceWorker.ready.then((reg) => {
                reg.showNotification(orderTitle, {
                  body: orderBody,
                  icon: '/pwa-192x192.png',
                  badge: '/pwa-192x192.png',
                  tag: 'msikaflo-order-' + docId,
                  vibrate: [200, 100, 200],
                  data: { url: '/online-orders' },
                } as any);
              }).catch(() => {});
            }
          }
        }
      });
    }, (err) => {
      console.warn('Real-time online order notification listener notice:', err);
    });

    // 3. Foreground FCM push listener
    const unsubFCM = initForegroundNotificationListener((payload) => {
      const title = payload.notification?.title || payload.data?.title;
      const body = payload.notification?.body || payload.data?.body;
      const targetUrl = payload.data?.url || '/sales';
      if (title && body) {
        toast(title, {
          description: body,
          duration: 8000,
          action: {
            label: 'View',
            onClick: () => navigateRef.current(targetUrl),
          },
        });
      }
    });

    return () => {
      unsubSales();
      unsubOrders();
      unsubFCM();
    };
  }, [user?.id, user?.role, tenantCtx?.tenantId, subBanner.isBlocked]);

  // References for the notifications dropdown to detect outside clicks
  const mobileNotifRef = useRef<HTMLDivElement>(null);
  const desktopNotifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const clickedMobile = mobileNotifRef.current?.contains(target);
      const clickedDesktop = desktopNotifRef.current?.contains(target);
      
      if (!clickedMobile && !clickedDesktop) {
        setShowNotifications(false);
      }
    };

    if (showNotifications) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showNotifications]);

  // Swipe detection state
  const [touchStart, setTouchStart] = useState<number | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    const x = e.targetTouches?.[0]?.clientX;
    if (typeof x === 'number') setTouchStart(x);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStart === null) return;
    const currentTouch = e.targetTouches?.[0]?.clientX;
    if (typeof currentTouch !== 'number') return;
    const diff = currentTouch - touchStart;
    // Open if starting from the left edge (< 40px) and swiping right (> 50px)
    if (diff > 50 && touchStart < 40) {
      setMobileMenuOpen(true);
      setTouchStart(null);
    }
    // Close if swiping left (> 50px) while open
    if (diff < -50 && mobileMenuOpen) {
      setMobileMenuOpen(false);
      setTouchStart(null);
    }
  };

  const handleTouchEnd = () => {
    setTouchStart(null);
  };

  const handleLogout = async () => {
    const name = useAuthStore.getState().user?.name || 'User';
    await logout();
    toast.success(`Goodbye, ${name}!`, { description: 'You have been signed out successfully.' });
    navigate('/login', { replace: true });
  };

  // Computed once per render cycle — stable reference
  const greeting = useMemo(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }, []);

  const reattachTenantListeners = () => {
    if (IS_SAAS_ENABLED && (!getTenantContext()?.tenantId || getSubscriptionBannerState().isBlocked)) return;
    loadSettings();
    loadProducts();
    loadSales();
    loadProfile();
    if (user?.id) loadHeldCarts(user.id);
    loadExpenses();
    loadCredits();
    loadEmployees();
    if (user?.id && user.role === 'ADMIN') {
      loadPasswordRequests();
      useAuthStore.getState().loadUsers();
    }
  };

  const handleManualSync = async () => {
    if (auth.currentUser) {
      await auth.currentUser.getIdToken(true).catch(() => {});
      await useAuthStore.getState().refreshTenantSession().catch(() => {});
    }
    await nudgeFirestoreNetwork(false);
    reattachTenantListeners();
    await syncAll(true);
  };

  useEffect(() => {
    if (!authReady) return;
    if (IS_SAAS_ENABLED && (!tenantCtx?.tenantId || subBanner.isBlocked)) return;
    if (isOfflineCachedSession) return;

    // Critical data — loads on mount
    loadSettings();
    loadProducts();
    loadSales();
    loadProfile();

    // Stagger secondary listeners across separate frames so IndexedDB cache reads
    // never pile up into a single long main-thread task on startup
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    if (user?.id) {
      timers.push(setTimeout(() => loadHeldCarts(user.id), 500));
    }
    timers.push(setTimeout(() => loadExpenses(), 900));
    timers.push(setTimeout(() => loadCredits(), 1300));
    timers.push(setTimeout(() => loadEmployees(), 1700));
    if (user?.id && user.role === 'ADMIN') {
      timers.push(setTimeout(() => loadPasswordRequests(), 2100));
      timers.push(setTimeout(() => useAuthStore.getState().loadUsers(), 2400));
    }

    const onBrowserOnline = () => {
      if (IS_SAAS_ENABLED && useAuthStore.getState().token === 'offline-cached-token' && !auth.currentUser) {
        useAuthStore.setState({ needsOnlineReauth: true });
        return;
      }
      nudgeFirestoreNetwork(false).catch(() => {});
    };
    window.addEventListener('online', onBrowserOnline);

    return () => {
      timers.forEach((t) => clearTimeout(t));
      window.removeEventListener('online', onBrowserOnline);
    };
  }, [authReady, user?.id, user?.role, user?.branchId, tenantCtx?.tenantId, subBanner.isBlocked, isOfflineCachedSession]);

  // System Lock Logic
  useEffect(() => {
    const checkLockStatus = () => {
      if (!autoLockEnabled) {
        setIsSystemLocked(false);
        return;
      }
      
      const now = new Date();
      const currentTimeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
      
      let isOutsideWorkingHours = false;
      const start = workTimeStart || '08:00';
      const end = workTimeEnd || '20:00';
      
      if (start <= end) {
        isOutsideWorkingHours = currentTimeStr < start || currentTimeStr >= end;
      } else {
        isOutsideWorkingHours = currentTimeStr < start && currentTimeStr >= end;
      }

      const { isTemporarilyUnlocked, lastActiveTime, lockSystem } = useAuthStore.getState();

      if (isOutsideWorkingHours) {
        if (isTemporarilyUnlocked) {
          const idleMinutes = (Date.now() - lastActiveTime) / (1000 * 60);
          if (idleMinutes >= (idleLockMinutes || 10)) {
            lockSystem();
            setIsSystemLocked(true);
          } else {
            setIsSystemLocked(false);
          }
        } else {
          setIsSystemLocked(true);
        }
      } else {
        setIsSystemLocked(false);
        if (isTemporarilyUnlocked) lockSystem();
      }
    };

    // Automated Serving notification: configurable minutes before closing, retrieves the
    // existing automated calculation as the single source of truth and notifies cashier
    const checkServingReminder = () => {
      const end = workTimeEnd || '20:00';
      const [endH, endM] = end.split(':').map(Number);
      if (isNaN(endH) || isNaN(endM)) return;

      const now = new Date();
      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const endMinutes = endH * 60 + endM;
      const nowMinutes = now.getHours() * 60 + now.getMinutes();

      // Check if within configured minutes before closing (default: 10 min)
      const reminderMinutes = useSettingsStore.getState().servingReminderMinutes ?? 10;
      const isWithinReminderWindow = nowMinutes >= (endMinutes - reminderMinutes) && nowMinutes < endMinutes;
      if (!isWithinReminderWindow) return;

      const storageKey = `msikaflo_serving_alert_${todayStr}`;
      if (localStorage.getItem(storageKey)) return;

      // Single source of truth: retrieve the existing automated calculation directly
      const allSales = useSaleStore.getState().sales;
      const allExpenses = useExpenseStore.getState().expenses;
      const savingsPct = useSettingsStore.getState().dailySavingsPercentage ?? 10;
      const savingsOn = useSettingsStore.getState().dailySavingsEnabled ?? true;

      const metrics = calcDailyRealizedProfit(
        todayStr,
        allSales,
        allExpenses,
        savingsPct,
        savingsOn
      );

      const servingAmount = metrics.dailySavingsTarget;
      if (servingAmount <= 0) return;

      localStorage.setItem(storageKey, 'true');

      const appreciation = getRemittanceAppreciation(servingAmount, user?.name, currency);

      // Simplified, high-visibility reminder card with highlighted distinct amount color and personal congratulations
      const servingTitle = appreciation.headline;
      const servingBody = `${appreciation.shortAppreciation} Remit: ${currency || 'MWK'} ${servingAmount.toLocaleString()} • Closing in ${reminderMinutes}m`;

      toast.custom((t) => (
        <div className="bg-slate-900 text-white border-2 border-emerald-500/80 rounded-2xl p-4 shadow-2xl w-full max-w-sm flex flex-col gap-2.5 animate-in fade-in slide-in-from-top-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="p-1.5 bg-emerald-500/20 text-emerald-400 rounded-lg">
                <PiggyBank size={18} />
              </span>
              <span className="font-bold text-xs uppercase tracking-wider text-slate-200">
                Daily Savings Target
              </span>
            </div>
            <span className="text-[10px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded-full">
              Closing in {reminderMinutes}m
            </span>
          </div>

          <div className="bg-slate-950/90 rounded-xl p-3 border border-emerald-500/40 text-center shadow-inner">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
              Exact Serving Amount
            </span>
            <div className="text-2xl font-black font-mono text-emerald-400 tracking-tight">
              {currency || 'MWK'} {servingAmount.toLocaleString()}
            </div>
          </div>

          <div className="flex items-center justify-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold bg-amber-400/15 text-amber-300 border border-amber-400/30 px-2.5 py-0.5 rounded-full">
              {appreciation.badge}
            </span>
            <span className="text-xs font-semibold text-slate-200">{appreciation.headline}</span>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <span className="text-[11px] text-slate-400">
              Please remit this exact amount.
            </span>
            <button
              type="button"
              onClick={() => toast.dismiss(t)}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs transition cursor-pointer shadow-xs active:scale-95"
            >
              Got It
            </button>
          </div>
        </div>
      ), { duration: 30000 });

      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.ready.then((reg) => {
            reg.showNotification(servingTitle, {
              body: servingBody,
              icon: '/pwa-192x192.png',
              badge: '/pwa-192x192.png',
              tag: 'msikaflo-serving-' + todayStr,
              vibrate: [200, 100, 200, 100, 200],
              data: { url: '/pos' },
            } as any);
          }).catch(() => {});
        }
      }

      // Also dispatch push notification
      dispatchSalePushNotification({
        type: 'SERVING_DUE',
        amount: servingAmount,
        currency: currency || 'MWK',
      }).catch((e) => console.warn('Serving notification dispatch notice:', e));
    };

    checkLockStatus(); // Check immediately
    checkServingReminder();
    const interval = setInterval(() => {
      checkLockStatus();
      checkServingReminder();
    }, 60000); // Check every minute

    // Activity listeners
    const handleActivity = () => {
      useAuthStore.getState().updateActivity();
    };

    window.addEventListener('mousemove', handleActivity);
    window.addEventListener('keydown', handleActivity);
    window.addEventListener('click', handleActivity);

    return () => {
      clearInterval(interval);
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('click', handleActivity);
    };
  }, [autoLockEnabled, workTimeStart, workTimeEnd, idleLockMinutes]);

  const lowStockItems = useMemo(() => products.filter(p => !p.isService && !p.isEquipment && p.stock <= p.reorderLevel), [products]);
  const lowStockCount = lowStockItems.length;
  const overdueCreditCount = useMemo(() => credits?.filter(c => c.status === 'OVERDUE').length || 0, [credits]);
  const pendingPasswordRequests = useMemo(() => (passwordRequests || []).filter(r => r.status === 'PENDING'), [passwordRequests]);
  const passwordRequestCount = user?.role === 'ADMIN' ? pendingPasswordRequests.length : 0;
  
  // Official Warnings logic
  const rawWarnings = useMemo(() => (Array.isArray(user?.warnings) ? user.warnings : []), [user?.warnings]);
  const [dismissedWarnings, setDismissedWarnings] = useState<string[]>(() => {
    const uid = user?.id;
    if (!uid) return [];
    try {
      return JSON.parse(localStorage.getItem(`msikaflo_dismissed_warnings_${uid}`) || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!user?.id) {
      setDismissedWarnings([]);
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(`msikaflo_dismissed_warnings_${user.id}`) || '[]');
      setDismissedWarnings(saved);
    } catch {
      setDismissedWarnings([]);
    }
  }, [user?.id]);

  // Only display warnings that have not been removed/deleted by the user
  const warnings = useMemo(() => {
    return rawWarnings.filter(w => !dismissedWarnings.includes(w));
  }, [rawWarnings, dismissedWarnings]);

  const [unacknowledgedWarnings, setUnacknowledgedWarnings] = useState<string[]>([]);
  const [activeWarningModal, setActiveWarningModal] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.id || !warnings.length) {
      setUnacknowledgedWarnings([]);
      setActiveWarningModal(null);
      return;
    }
    const ackKey = `msikaflo_ack_warnings_${user.id}`;
    let acknowledged: string[] = [];
    try {
      acknowledged = JSON.parse(localStorage.getItem(ackKey) || '[]');
    } catch {
      acknowledged = [];
    }
    const unacked = warnings.filter(w => !acknowledged.includes(w));
    setUnacknowledgedWarnings(unacked);
    if (unacked.length > 0) {
      setActiveWarningModal(unacked[unacked.length - 1]);
    }
  }, [user?.id, warnings]);

  const handleAcknowledgeWarning = (warnText: string) => {
    if (!user?.id) return;
    const ackKey = `msikaflo_ack_warnings_${user.id}`;
    let acknowledged: string[] = [];
    try {
      acknowledged = JSON.parse(localStorage.getItem(ackKey) || '[]');
    } catch {
      acknowledged = [];
    }
    if (!acknowledged.includes(warnText)) {
      acknowledged.push(warnText);
      localStorage.setItem(ackKey, JSON.stringify(acknowledged));
    }
    const remaining = unacknowledgedWarnings.filter(w => w !== warnText);
    setUnacknowledgedWarnings(remaining);
    setActiveWarningModal(remaining.length > 0 ? remaining[remaining.length - 1] : null);
    toast.info('Warning acknowledged.');
  };

  const handleDeleteWarning = async (warnText: string) => {
    if (!user?.id) return;
    // 1. Immediately record in local storage so it vanishes from the UI
    const key = `msikaflo_dismissed_warnings_${user.id}`;
    const nextDismissed = Array.from(new Set([...dismissedWarnings, warnText]));
    localStorage.setItem(key, JSON.stringify(nextDismissed));
    setDismissedWarnings(nextDismissed);

    // 2. Also acknowledge so modal doesn't pop up
    const ackKey = `msikaflo_ack_warnings_${user.id}`;
    try {
      const acked = JSON.parse(localStorage.getItem(ackKey) || '[]');
      if (!acked.includes(warnText)) {
        acked.push(warnText);
        localStorage.setItem(ackKey, JSON.stringify(acked));
      }
    } catch {
      // Ignore
    }
    const remaining = unacknowledgedWarnings.filter(w => w !== warnText);
    setUnacknowledgedWarnings(remaining);
    if (activeWarningModal === warnText) {
      setActiveWarningModal(remaining.length > 0 ? remaining[remaining.length - 1] : null);
    }

    // 3. Remove from Firestore user document in the cloud
    try {
      await useAuthStore.getState().dismissWarning(user.id, warnText);
    } catch (e) {
      console.warn("Failed to remove warning from Firestore:", e);
    }

    toast.success('Warning removed from notifications');
  };

  const handleClearAllWarnings = async () => {
    if (!user?.id || warnings.length === 0) return;
    const key = `msikaflo_dismissed_warnings_${user.id}`;
    const nextDismissed = Array.from(new Set([...dismissedWarnings, ...warnings]));
    localStorage.setItem(key, JSON.stringify(nextDismissed));
    setDismissedWarnings(nextDismissed);

    setUnacknowledgedWarnings([]);
    setActiveWarningModal(null);

    // Remove all from Firestore user document
    try {
      await useAuthStore.getState().clearAllWarnings(user.id);
    } catch (e) {
      console.warn("Failed to clear all warnings from Firestore:", e);
    }

    toast.success('All warnings removed from notifications');
  };

  const trialReminderCount = !isPlatformAdminOnly && IS_SAAS_ENABLED && subBanner.isTrial && !subBanner.isBlocked ? 1 : 0;
  const isAdmin = user?.role === 'ADMIN';
  const tenantCustomerNotifs = useMemo(
    () =>
      !isPlatformAdminOnly && IS_SAAS_ENABLED && isAdmin && tenantCtx?.tenantId
        ? customerNotifications.filter((n) => {
            if (n.tenantId && n.tenantId !== tenantCtx.tenantId) return false;
            if (n.type !== 'SYSTEM_UPDATE_NOTICE') return true;
            const expiresAt = Number(n.expiresAt || (Number(n.createdAt || 0) + 15 * 60 * 1000));
            return expiresAt > Date.now();
          })
        : [],
    [customerNotifications, isPlatformAdminOnly, isAdmin, tenantCtx?.tenantId, notificationExpiryTick],
  );
  const unreadCustomerNotifCount = useMemo(
    () => tenantCustomerNotifs.filter((n) => !n.read).length,
    [tenantCustomerNotifs],
  );
  const pendingCelebration = useMemo(
    () =>
      tenantCustomerNotifs.find(
        (n) =>
          n.celebratory === true &&
          !n.celebrationDismissed &&
          (n.type === 'LIFETIME_LICENCE_ACTIVATED' || n.type === 'SUBSCRIPTION_ACTIVATED'),
      ) || null,
    [tenantCustomerNotifs],
  );
  const renderActiveSystemNoticeBellBanner = () => {
    if (!liveSystemNotice || liveSystemNotice.status !== 'ACTIVE') return null;
    const isOkToUse = liveSystemNotice.usabilityMode === 'CONTINUE_NORMALLY' || liveSystemNotice.canContinueUsing;
    return (
      <div
        onClick={() => {
          setPopupSystemNotice(liveSystemNotice);
          setShowNotifications(false);
        }}
        className={`p-2.5 mb-2 rounded-lg border text-xs cursor-pointer transition ${
          isOkToUse
            ? 'bg-emerald-50 border-emerald-200 text-emerald-950 hover:bg-emerald-100'
            : 'bg-amber-50 border-amber-200 text-amber-950 hover:bg-amber-100'
        }`}
      >
        <div className="font-bold flex items-center justify-between gap-2">
          <span className="truncate flex items-center gap-1.5">
            <Megaphone size={13} className="shrink-0" />
            <span>{liveSystemNotice.title}</span>
          </span>
          <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-white/80 font-black shrink-0">
            {liveSystemNotice.durationLabel}
          </span>
        </div>
        <div className="text-[11px] mt-0.5 opacity-90">
          {liveSystemNotice.scheduledTimeLabel} • {isOkToUse ? 'Keep using normally' : 'Tap to view'}
        </div>
      </div>
    );
  };

  const notificationCount = isPlatformAdminOnly
    ? unreadAdminNotifications.length
    : (lowStockCount + overdueCreditCount + passwordRequestCount + unacknowledgedWarnings.length + pendingOnlineOrdersCount + trialReminderCount + unreadCustomerNotifCount + (pendingReacceptanceDocs.length > 0 ? 1 : 0) + (liveSystemNotice?.status === 'ACTIVE' ? 1 : 0));

  // Close mobile menu on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const navRef = useRef<HTMLElement>(null);

  const handleNavKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const links = Array.from(navRef.current?.querySelectorAll('a') || []);
      const currentIndex = links.indexOf(document.activeElement as HTMLAnchorElement);
      
      if (currentIndex !== -1) {
        e.preventDefault();
        let nextIndex = currentIndex;
        
        if (e.key === 'ArrowDown') {
          nextIndex = (currentIndex + 1) % links.length;
        } else if (e.key === 'ArrowUp') {
          nextIndex = (currentIndex - 1 + links.length) % links.length;
        }
        
        links[nextIndex].focus();
      } else if (links.length > 0) {
        e.preventDefault();
        links[0].focus();
      }
    }
  };

  const navLinkClass = (path: string, hideOnMobile = false) => `${hideOnMobile ? 'hidden md:flex' : 'flex'} items-center gap-3 p-3 rounded-lg transition font-medium ${
    location.pathname === path ? 'bg-blue-700 text-white' : 'hover:bg-blue-800 text-blue-100 hover:text-white'
  }`;

  if (isSystemLocked) {
    return (
      <div className="min-h-screen min-h-[100dvh] bg-slate-900 flex flex-col items-center justify-center p-4 pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
        <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-8 text-center border-t-8 border-primary relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-32 bg-primary/10 -mt-16 rounded-[100%] scale-150 pointer-events-none"></div>
          
          <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6 relative z-10">
            <Lock size={40} className="text-primary" />
          </div>
          
          <h1 className="text-2xl font-black text-gray-900 mb-2 tracking-tight">System Locked</h1>
          <p className="text-gray-500 mb-8 font-medium">
            Operating hours are from <span className="font-bold text-gray-800">{workTimeStart}</span> to <span className="font-bold text-gray-800">{workTimeEnd}</span>. Access is currently restricted.
          </p>

          {isAdmin ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setUnlockError('');
                if (!unlockPassword) {
                  setUnlockError('Enter your account password to unlock.');
                  return;
                }
                setUnlockBusy(true);
                try {
                  if (auth.currentUser && user?.email) {
                    const cred = EmailAuthProvider.credential(user.email, unlockPassword);
                    await reauthenticateWithCredential(auth.currentUser, cred);
                  } else if (user?.email) {
                    const check = await useAuthStore.getState().login(user.email, unlockPassword);
                    if (!check || (typeof check === 'object' && !check.success)) {
                      throw new Error('Incorrect password.');
                    }
                  }
                  setUnlockPassword('');
                  unlockTemporarily();
                  setIsSystemLocked(false);
                  toast.success('Identity verified. System unlocked temporarily.');
                } catch (err: any) {
                  setUnlockError(err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential'
                    ? 'Incorrect password.'
                    : (err?.message || 'Verification failed.'));
                } finally {
                  setUnlockBusy(false);
                }
              }}
              className="space-y-3 text-left"
            >
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Confirm Admin Password to Unlock</label>
                <input
                  type="password"
                  value={unlockPassword}
                  onChange={(e) => setUnlockPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary outline-none"
                  autoFocus
                />
                {unlockError && <p className="text-xs font-semibold text-red-600 mt-1">{unlockError}</p>}
              </div>
              <button
                type="submit"
                disabled={unlockBusy}
                className="w-full py-3.5 bg-primary text-white rounded-xl font-bold shadow-lg shadow-primary/20 hover:bg-blue-700 disabled:opacity-60 active:scale-95 transition"
              >
                {unlockBusy ? 'Verifying...' : 'Verify & Unlock Temporarily'}
              </button>
              <p className="text-xs text-gray-400 text-center">
                System will auto-lock again after {idleLockMinutes} minutes of inactivity.
              </p>
            </form>
          ) : (
            <div className="p-4 bg-gray-50 border rounded-xl text-sm text-gray-600 font-medium">
              Only Administrators can bypass this lock. Please contact an admin if you require immediate access.
            </div>
          )}
          
          <div className="mt-8 pt-6 border-t flex justify-center">
             <button onClick={handleLogout} className="text-sm font-semibold text-gray-500 hover:text-red-500 transition flex items-center gap-1.5">
               <LogOut size={16} /> Sign out completely
             </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div 
      className="flex flex-col md:flex-row h-screen h-[100dvh] bg-background overflow-hidden relative"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      <header className={`md:hidden shrink-0 w-full bg-[#004bb4] text-white flex items-center justify-between gap-2 px-3 sm:px-4 pt-[calc(env(safe-area-inset-top,0px)+0.65rem)] pb-3 shadow-sm ${showNotifications ? 'relative z-[70]' : 'relative z-30'}`}>
        <div className="flex items-center min-w-0 flex-1 overflow-hidden">
          <div className="flex flex-col min-w-0 w-full">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="font-bold text-xl leading-tight truncate">MsikaFlo</h1>
              {isOnline ? (
                <div className="w-2.5 h-2.5 bg-green-400 rounded-full shadow-[0_0_0_2px_rgba(74,222,128,0.2)] animate-pulse mt-1 shrink-0" title="Online"></div>
              ) : (
                <div className="w-2.5 h-2.5 bg-red-400 rounded-full mt-1 shrink-0" title="Offline"></div>
              )}
            </div>
            <div className="animate-float-lr mt-0.5 max-w-full overflow-hidden">
              <p className="text-sm text-blue-100 truncate">{greeting}, {user?.name?.split(' ').at(-1) || 'Team'} 👋</p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
           {/* Super Admin mobile menu button (replaces shop bottom bar More button) */}
           {hideShopBottomNav && (
             <button
               type="button"
               onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
               className="p-1.5 sm:p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white transition cursor-pointer shrink-0"
               title="Open Super Admin menu"
               aria-label="Open Super Admin menu"
             >
               <Menu size={20} />
             </button>
           )}
           {/* Sync Status Badge & Action (hidden on standalone Super Admin) */}
           {!isPlatformAdminOnly && (
             <button
               onClick={() => handleManualSync()}
               disabled={isSyncing}
               className={`!min-h-[32px] flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold backdrop-blur-sm transition active:scale-95 cursor-pointer ${
                 pendingCount > 0 || (isOnline && cloudReadError)
                   ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40 hover:bg-amber-500/35 animate-pulse'
                   : isOnline
                     ? 'bg-black/20 text-green-200 border border-green-400/30'
                     : 'bg-red-500/25 text-red-200 border border-red-400/40'
               }`}
               title={pendingCount > 0 ? `${pendingCount} offline record(s) pending. Tap to sync now.` : (cloudReadError ? 'Cloud connection interrupted. Tap to reconnect.' : (isOnline ? 'All synced to cloud. Tap to force sync.' : 'Offline mode'))}
             >
               {isSyncing ? (
                 <>
                   <CloudUpload size={14} className="animate-spin text-amber-300 shrink-0" />
                   <span className="text-amber-100 text-[11px] font-bold">Syncing...</span>
                 </>
               ) : pendingCount > 0 ? (
                 <>
                   <CloudUpload size={14} className="text-amber-300 shrink-0" />
                   <span className="text-amber-100 text-[11px] font-bold">{pendingCount} Pending</span>
                 </>
               ) : isOnline && cloudReadError ? (
                 <>
                   <CloudOff size={14} className="text-amber-300 shrink-0" />
                   <span className="text-amber-100 text-[11px] font-bold">Reconnecting</span>
                 </>
               ) : isOnline ? (
                 <>
                   <Cloud size={14} className="text-green-300 shrink-0" />
                   <span className="text-green-50 text-[11px]">Synced</span>
                 </>
               ) : (
                 <>
                   <CloudOff size={14} className="text-red-300 shrink-0" />
                   <span className="text-red-100 text-[11px]">Offline</span>
                 </>
               )}
             </button>
           )}

           <div className="relative shrink-0" ref={mobileNotifRef}>
             <button onClick={() => setShowNotifications(!showNotifications)} className="relative cursor-pointer p-1.5 !min-h-[36px] flex items-center justify-center">
               <Bell size={22} />
               {notificationCount > 0 && (
                 <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[10px] font-bold w-[18px] h-[18px] rounded-full flex items-center justify-center border-2 border-[#004bb4]">{notificationCount}</span>
               )}
             </button>
             {showNotifications && (
               <div className="absolute top-11 -right-11 sm:right-0 w-[min(92vw,320px)] sm:w-80 bg-white text-black shadow-xl rounded-lg border p-2 z-[100] text-sm max-h-80 overflow-y-auto">
                 <h3 className="font-bold border-b pb-2 mb-2 px-2">Notifications</h3>
                 {isPlatformAdminOnly ? (
                   <>
                     {unreadAdminNotifications.length > 0 && (
                       <div className="flex justify-end px-2 mb-1">
                         <button
                           type="button"
                           onClick={() => void markAdminNotificationsRead()}
                           className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                         >
                           Mark all read
                         </button>
                       </div>
                     )}
                     {adminNotifications.length === 0 ? (
                       <div className="p-2 text-gray-400 text-center">No new notifications</div>
                     ) : (
                       adminNotifications.slice(0, 15).map((n) => (
                         <div
                           key={n.id}
                           onClick={() => {
                             void markAdminNotificationsRead(n.id);
                             navigate('/admin?tab=tenants');
                             setShowNotifications(false);
                           }}
                           className={`p-2 mb-1 rounded-lg border cursor-pointer text-xs ${
                             n.read ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-rose-50 border-rose-200 text-rose-950'
                           }`}
                         >
                           <div className="font-bold flex items-center justify-between gap-2">
                             <span className="truncate">{n.businessName}</span>
                             {!n.read && <span className="text-[9px] bg-rose-600 text-white px-1.5 py-0.5 rounded-full">Locked</span>}
                           </div>
                           <p className="text-[11px] mt-0.5 line-clamp-2">{n.reason}</p>
                           <span className="text-[10px] text-slate-400">{new Date(n.createdAt).toLocaleString()}</span>
                         </div>
                       ))
                     )}
                   </>
                 ) : (
                 <>
                 {renderActiveSystemNoticeBellBanner()}
                 {pendingReacceptanceDocs.length > 0 && (
                   <div
                     onClick={() => { setShowReacceptanceModal(true); setShowNotifications(false); }}
                     className="p-2.5 mb-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-950 text-xs cursor-pointer hover:bg-indigo-100 transition"
                   >
                     <div className="font-bold">Updated Legal Terms Require Review</div>
                     <div className="text-[11px] text-indigo-800 mt-0.5">
                       {pendingReacceptanceDocs.length} document(s) updated. Tap to review and confirm acceptance.
                     </div>
                   </div>
                 )}
                 {tenantCustomerNotifs.length > 0 && (
                   <div className="mb-2.5 pb-2 border-b space-y-1.5">
                     <div className="px-2 py-1 text-[10px] font-bold text-blue-700 uppercase tracking-wider flex items-center justify-between">
                       <span>Billing &amp; Licence Updates ({tenantCustomerNotifs.length})</span>
                       {unreadCustomerNotifCount > 0 && (
                         <button
                           type="button"
                           onClick={() => void markAllCustomerNotifsRead()}
                           className="text-[10px] text-blue-600 hover:underline font-bold cursor-pointer normal-case"
                         >
                           Mark all read
                         </button>
                       )}
                     </div>
                     {tenantCustomerNotifs.slice(0, 12).map((n) => (
                       <div
                         key={n.id}
                         onClick={() => {
                           if (!n.read) void markCustomerNotifRead(n.id, false);
                           setSelectedNotifDetail(n);
                           setShowNotifications(false);
                         }}
                         className={`p-2 rounded-lg border text-xs cursor-pointer transition ${
                           !n.read
                             ? n.type === 'PAYMENT_REJECTED'
                               ? 'bg-rose-50 border-rose-200 text-rose-950'
                               : n.category === 'LIFETIME'
                                 ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                 : 'bg-blue-50 border-blue-200 text-slate-900'
                             : 'bg-slate-50 border-slate-200 text-slate-600'
                         }`}
                       >
                         <div className="flex items-center justify-between gap-1.5 font-bold text-[11px]">
                           <span className="truncate">{n.title}</span>
                           {!n.read && <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[9px] shrink-0">New</span>}
                         </div>
                         <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{n.headline}</p>
                         <div className="text-[10px] text-slate-400 mt-0.5">{new Date(n.createdAt).toLocaleString()}</div>
                       </div>
                     ))}
                   </div>
                 )}
                 {trialReminderCount > 0 && (
                   <div
                     onClick={() => { navigate('/billing'); setShowNotifications(false); }}
                     className="p-2.5 mb-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-xs cursor-pointer hover:bg-amber-100 transition"
                   >
                     <div className="font-bold">
                       Free Trial Countdown: {subBanner.daysRemaining} day(s) left
                     </div>
                     <div className="text-[11px] text-amber-800 mt-0.5">
                       Auto-locks on Day 14. Tap to subscribe &amp; upload proof of payment.
                     </div>
                   </div>
                 )}
                 {warnings.length > 0 && (
                   <div className="mb-2.5 pb-2 border-b">
                     <div className="px-2 py-1 text-[10px] font-bold text-red-600 uppercase tracking-wider flex items-center justify-between">
                       <span className="flex items-center gap-1">
                         <AlertTriangle size={12} className="text-red-600 shrink-0" /> Official Warnings ({warnings.length})
                       </span>
                       <button
                         onClick={handleClearAllWarnings}
                         className="text-[9px] text-red-600 hover:text-red-800 font-semibold hover:underline cursor-pointer"
                       >
                         Clear all
                       </button>
                     </div>
                     {warnings.map((w, idx) => (
                       <div key={idx} className="p-2 my-1 bg-red-50 border border-red-200 rounded text-xs text-red-950">
                         <div className="flex items-center justify-between font-bold text-[11px] mb-1">
                           <span className="text-red-700">Management Warning</span>
                           <div className="flex items-center gap-1.5">
                             {unacknowledgedWarnings.includes(w) ? (
                               <span className="text-[9px] bg-red-200 text-red-800 px-1 py-0.5 rounded font-bold animate-pulse">New</span>
                             ) : (
                               <span className="text-[9px] bg-green-100 text-green-700 px-1 py-0.5 rounded font-medium">Seen</span>
                             )}
                             <button
                               onClick={(e) => { e.stopPropagation(); handleDeleteWarning(w); }}
                               className="text-gray-400 hover:text-red-600 p-0.5 rounded hover:bg-red-100 transition cursor-pointer"
                               title="Remove warning"
                             >
                               <Trash2 size={12} />
                             </button>
                           </div>
                         </div>
                         <p className="whitespace-pre-wrap text-gray-800 leading-snug">{w}</p>
                         <div className="mt-1.5 flex items-center gap-1.5">
                           {unacknowledgedWarnings.includes(w) && (
                             <button
                               onClick={() => handleAcknowledgeWarning(w)}
                               className="flex-1 py-1 text-[10px] bg-red-600 hover:bg-red-700 text-white font-bold rounded transition active:scale-95 cursor-pointer"
                             >
                               Acknowledge Warning
                             </button>
                           )}
                           <button
                             onClick={() => handleDeleteWarning(w)}
                             className="py-1 px-2 text-[10px] text-red-700 hover:text-red-900 hover:bg-red-100 font-semibold rounded border border-red-200 transition flex items-center gap-1 cursor-pointer"
                             title="Delete warning"
                           >
                             <Trash2 size={11} /> Delete
                           </button>
                         </div>
                       </div>
                     ))}
                   </div>
                 )}
                 {lowStockItems.length > 0 && (
                   <>
                     <div className="px-2 py-1 text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Low Stock — tap to locate</div>
                     {lowStockItems.map(p => (
                       <div
                         key={p.id}
                         className="px-2 py-2 hover:bg-red-50 rounded cursor-pointer flex items-center justify-between gap-2 group"
                         onClick={() => { navigate(`/inventory?highlight=${p.id}`); setShowNotifications(false); }}
                       >
                         <div className="flex items-center gap-2 min-w-0">
                           <span className="w-2 h-2 rounded-full bg-red-500 shrink-0"></span>
                           <span className="text-red-700 font-medium truncate">{p.name}</span>
                         </div>
                         <span className="text-xs text-red-400 shrink-0 font-semibold">{p.stock} {p.unit || ''} left</span>
                       </div>
                     ))}
                   </>
                 )}
                 {overdueCreditCount > 0 && (
                   <div className="p-2 hover:bg-amber-50 rounded cursor-pointer text-amber-600 flex items-center gap-2" onClick={() => { navigate('/credits'); setShowNotifications(false); }}>
                     <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0"></span>
                     {overdueCreditCount} overdue credit{overdueCreditCount > 1 ? 's' : ''} — tap to review
                   </div>
                 )}
                 {notificationCount === 0 && (
                   <div className="p-2 text-gray-400 text-center">No new notifications</div>
                 )}
                 </>
                 )}
               </div>
             )}
           </div>
           <button
              type="button"
              onClick={() => setShowProfilePhotoModal(true)}
              className="w-9 h-9 !min-h-[36px] bg-white rounded-full flex items-center justify-center text-[#004bb4] overflow-hidden shadow-sm hover:ring-2 hover:ring-white/80 active:scale-95 transition cursor-pointer shrink-0"
              title="Click to view or change profile photo"
            >
             {user?.profilePic ? (
               <MediaImage src={user.profilePic} alt="Profile" className="w-full h-full object-cover" />
             ) : (
               <User size={22} />
             )}
           </button>
        </div>
      </header>

      {/* Backdrop overlay for mobile menu */}
      {mobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`w-64 bg-primary text-primary-foreground flex flex-col shadow-xl ${showNotifications ? 'z-[70]' : 'z-50'} fixed md:relative h-full transition-transform duration-300 ${
        mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
      }`}>
        {/* Branding Area */}
        <div className="p-5 border-b border-blue-700/50 flex flex-col items-center pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] md:pt-5 relative">
            <div className="hidden md:block absolute top-4 right-4" ref={desktopNotifRef}>
              <button onClick={() => setShowNotifications(!showNotifications)} className="text-blue-200 hover:text-white transition relative p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
                <Bell size={18} />
                {notificationCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold w-[16px] h-[16px] rounded-full flex items-center justify-center border border-primary">{notificationCount}</span>
                )}
              </button>
              {showNotifications && (
                  <div className="absolute top-8 left-0 sm:left-4 w-96 bg-white text-black shadow-xl rounded-lg border p-2 z-[100] text-sm text-left max-h-80 overflow-y-auto">
                    <h3 className="font-bold border-b pb-2 mb-2 px-2">Notifications</h3>
                    {isPlatformAdminOnly ? (
                      <>
                        {unreadAdminNotifications.length > 0 && (
                          <div className="flex justify-end px-2 mb-1.5">
                            <button
                              type="button"
                              onClick={() => void markAdminNotificationsRead()}
                              className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                            >
                              Mark all read
                            </button>
                          </div>
                        )}
                        {adminNotifications.length === 0 ? (
                          <div className="p-2 text-gray-400 text-center">No new notifications</div>
                        ) : (
                          adminNotifications.slice(0, 15).map((n) => (
                            <div
                              key={n.id}
                              onClick={() => {
                                void markAdminNotificationsRead(n.id);
                                navigate('/admin?tab=tenants');
                                setShowNotifications(false);
                              }}
                              className={`p-2.5 mb-1.5 rounded-lg border cursor-pointer text-xs ${
                                n.read ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-rose-50 border-rose-200 text-rose-950'
                              }`}
                            >
                              <div className="font-bold flex items-center justify-between gap-2">
                                <span className="truncate">{n.businessName}</span>
                                {!n.read && <span className="text-[9px] bg-rose-600 text-white px-1.5 py-0.5 rounded-full">Locked</span>}
                              </div>
                              <p className="text-[11px] mt-0.5 line-clamp-2">{n.reason}</p>
                              <span className="text-[10px] text-slate-400">{new Date(n.createdAt).toLocaleString()}</span>
                            </div>
                          ))
                        )}
                      </>
                    ) : (
                    <>
                    {renderActiveSystemNoticeBellBanner()}
                    {pendingReacceptanceDocs.length > 0 && (
                      <div
                        onClick={() => { setShowReacceptanceModal(true); setShowNotifications(false); }}
                        className="p-2.5 mb-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-950 text-xs cursor-pointer hover:bg-indigo-100 transition"
                      >
                        <div className="font-bold">Updated Legal Terms Require Review</div>
                        <div className="text-[11px] text-indigo-800 mt-0.5">
                          {pendingReacceptanceDocs.length} document(s) updated. Click to review &amp; accept.
                        </div>
                      </div>
                    )}
                    {tenantCustomerNotifs.length > 0 && (
                      <div className="mb-2.5 pb-2 border-b space-y-1.5">
                        <div className="px-2 py-1 text-[10px] font-bold text-blue-700 uppercase tracking-wider flex items-center justify-between">
                          <span>Billing &amp; Licence Updates ({tenantCustomerNotifs.length})</span>
                          {unreadCustomerNotifCount > 0 && (
                            <button
                              type="button"
                              onClick={() => void markAllCustomerNotifsRead()}
                              className="text-[10px] text-blue-600 hover:underline font-bold cursor-pointer normal-case"
                            >
                              Mark all read
                            </button>
                          )}
                        </div>
                        {tenantCustomerNotifs.slice(0, 12).map((n) => (
                          <div
                            key={n.id}
                            onClick={() => {
                              if (!n.read) void markCustomerNotifRead(n.id, false);
                              setSelectedNotifDetail(n);
                              setShowNotifications(false);
                            }}
                            className={`p-2 rounded-lg border text-xs cursor-pointer transition ${
                              !n.read
                                ? n.type === 'PAYMENT_REJECTED'
                                  ? 'bg-rose-50 border-rose-200 text-rose-950'
                                  : n.category === 'LIFETIME'
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                    : 'bg-blue-50 border-blue-200 text-slate-900'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5 font-bold text-[11px]">
                              <span className="truncate">{n.title}</span>
                              {!n.read && <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[9px] shrink-0">New</span>}
                            </div>
                            <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{n.headline}</p>
                            <div className="text-[10px] text-slate-400 mt-0.5">{new Date(n.createdAt).toLocaleString()}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    {trialReminderCount > 0 && (
                      <div
                        onClick={() => { navigate('/billing'); setShowNotifications(false); }}
                        className="p-2.5 mb-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-xs cursor-pointer hover:bg-amber-100 transition"
                      >
                        <div className="font-bold">
                          Free Trial Countdown: {subBanner.daysRemaining} day(s) left
                        </div>
                        <div className="text-[11px] text-amber-800 mt-0.5">
                          Auto-locks on Day 14. Click to subscribe &amp; upload proof of payment.
                        </div>
                      </div>
                    )}
                    {warnings.length > 0 && (
                      <div className="mb-2.5 pb-2 border-b">
                        <div className="px-2 py-1 text-[10px] font-bold text-red-600 uppercase tracking-wider flex items-center justify-between">
                          <span className="flex items-center gap-1">
                            <AlertTriangle size={12} className="text-red-600 shrink-0" /> Official Warnings ({warnings.length})
                          </span>
                          <button
                            onClick={handleClearAllWarnings}
                            className="text-[9px] text-red-600 hover:text-red-800 font-semibold hover:underline cursor-pointer"
                          >
                            Clear all
                          </button>
                        </div>
                        {warnings.map((w, idx) => (
                          <div key={idx} className="p-2.5 my-1.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-950">
                            <div className="flex items-center justify-between font-bold text-[11px] mb-1">
                              <span className="text-red-700">Management Warning</span>
                              <div className="flex items-center gap-1.5">
                                {unacknowledgedWarnings.includes(w) ? (
                                  <span className="text-[9px] bg-red-200 text-red-800 px-1.5 py-0.5 rounded font-bold animate-pulse">Action Required</span>
                                ) : (
                                  <span className="text-[9px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded font-medium">Seen</span>
                                )}
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleDeleteWarning(w); }}
                                  className="text-gray-400 hover:text-red-600 p-0.5 rounded hover:bg-red-100 transition cursor-pointer"
                                  title="Remove warning"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                            <p className="whitespace-pre-wrap text-gray-800 leading-snug">{w}</p>
                            <div className="mt-2 flex items-center gap-2">
                              {unacknowledgedWarnings.includes(w) && (
                                <button
                                  onClick={() => handleAcknowledgeWarning(w)}
                                  className="flex-1 py-1 text-[11px] bg-red-600 hover:bg-red-700 text-white font-bold rounded transition active:scale-95 cursor-pointer"
                                >
                                  Acknowledge Warning
                                </button>
                              )}
                              <button
                                onClick={() => handleDeleteWarning(w)}
                                className="py-1 px-2.5 text-[11px] text-red-700 hover:text-red-900 hover:bg-red-100 font-semibold rounded border border-red-200 transition flex items-center gap-1 cursor-pointer"
                                title="Delete warning"
                              >
                                <Trash2 size={12} /> Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {lowStockItems.length > 0 && (
                      <>
                        <div className="px-2 py-1 text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Low Stock — click to locate</div>
                       {lowStockItems.map(p => (
                         <div
                           key={p.id}
                           className="px-2 py-2 hover:bg-red-50 rounded cursor-pointer flex items-center justify-between gap-2"
                           onClick={() => { navigate(`/inventory?highlight=${p.id}`); setShowNotifications(false); }}
                         >
                           <div className="flex items-center gap-2 min-w-0">
                             <span className="w-2 h-2 rounded-full bg-red-500 shrink-0"></span>
                             <span className="text-red-700 font-medium truncate">{p.name}</span>
                           </div>
                           <span className="text-xs text-red-400 shrink-0 font-semibold">{p.stock} {p.unit || ''} left</span>
                         </div>
                       ))}
                     </>
                   )}
                   {overdueCreditCount > 0 && (
                     <div className="p-2 hover:bg-amber-50 rounded cursor-pointer text-amber-600 flex items-center gap-2" onClick={() => { navigate('/credits'); setShowNotifications(false); }}>
                       <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0"></span>
                       {overdueCreditCount} overdue credit{overdueCreditCount > 1 ? 's' : ''} — click to review
                     </div>
                   )}
                   {notificationCount === 0 && (
                     <div className="p-2 text-gray-400 text-center">No new notifications</div>
                   )}
                   </>
                   )}
                 </div>
              )}
            </div>
          {isPlatformAdminOnly ? (
            <>
              <img
                src={platformLogoUrl || '/pwa-512x512.png'}
                alt="MsikaFlo"
                className="h-16 w-16 object-contain rounded-full bg-white p-1 mb-3 shadow-md"
              />
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-center leading-tight">MsikaFlo</h2>
              </div>
            </>
          ) : (
            <>
              {companyLogo ? (
                <MediaImage src={companyLogo} alt={companyName} className="h-16 w-16 object-cover rounded-full overflow-hidden mb-3 shadow-md" />
              ) : (
                <div className="w-16 h-16 bg-white/20 rounded-full flex items-center justify-center mb-3 shadow-md">
                  <span className="text-2xl font-bold">{(companyName || 'M').charAt(0)}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-center leading-tight">{companyName}</h2>
                {isOnline ? (
                  <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse shrink-0" title="Online"></div>
                ) : (
                  <div className="w-2 h-2 bg-red-400 rounded-full shrink-0" title="Offline"></div>
                )}
              </div>

              {/* Desktop Live Sync Status Widget */}
              <div className="mt-3 w-full px-1">
                <div className={`p-2 rounded-xl border flex items-center justify-between gap-2 text-xs backdrop-blur-sm transition ${
                  pendingCount > 0 || (isOnline && cloudReadError)
                    ? 'bg-amber-950/40 border-amber-500/50 text-amber-200 shadow-sm'
                    : isOnline
                      ? 'bg-blue-950/40 border-blue-500/30 text-blue-200'
                      : 'bg-red-950/40 border-red-500/40 text-red-200'
                }`}>
                  <div className="flex items-center gap-2 min-w-0">
                    {isSyncing ? (
                      <CloudUpload size={16} className="animate-spin text-amber-300 shrink-0" />
                    ) : pendingCount > 0 ? (
                      <CloudUpload size={16} className="animate-bounce text-amber-400 shrink-0" />
                    ) : isOnline && cloudReadError ? (
                      <CloudOff size={16} className="text-amber-400 shrink-0" />
                    ) : isOnline ? (
                      <Cloud size={16} className="text-green-400 shrink-0" />
                    ) : (
                      <CloudOff size={16} className="text-red-400 shrink-0" />
                    )}
                    <div className="flex flex-col truncate">
                      <span className="font-bold truncate text-[11px]">
                        {isSyncing ? 'Syncing with cloud...' : (pendingCount > 0 ? `${pendingCount} Pending Sync` : (isOnline && cloudReadError ? 'Cloud Reconnecting...' : (isOnline ? 'Cloud Synced' : 'Offline Mode')))}
                      </span>
                      <span className="text-[9px] opacity-75 truncate">
                        {pendingCount > 0 ? 'Saved locally on device' : (isOnline && cloudReadError ? 'Tap Sync to reload data' : (isOnline ? 'Auto-sync active' : 'Will sync on reconnect'))}
                      </span>
                    </div>
                  </div>

                  {(pendingCount > 0 || !isOnline || isSyncing || !!cloudReadError) && (
                    <button
                      onClick={() => handleManualSync()}
                      disabled={isSyncing}
                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 active:scale-95 text-blue-950 font-black text-[10px] rounded-lg transition disabled:opacity-50 shrink-0 shadow-xs cursor-pointer"
                      title="Force immediate synchronization with cloud"
                    >
                      {isSyncing ? '...' : 'Sync'}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Navigation */}
        <nav 
          ref={navRef}
          onKeyDown={handleNavKeyDown}
          className="flex-1 overflow-y-auto p-4 space-y-1.5 custom-scrollbar"
        >
          {!isPlatformAdminOnly && !isSuspendedTenant && (
            <>
              <Link to="/" className={navLinkClass('/', true)}>
                <LayoutDashboard size={20} /> <span>Dashboard</span>
              </Link>
              
              <Link to="/pos" className={navLinkClass('/pos', true)}>
                <ShoppingCart size={20} /> <span>POS</span>
              </Link>
            </>
          )}

          {hasFeature('storefrontEnabled') && !isPlatformAdminOnly && !isSuspendedTenant && (
            <>
              <Link to="/online-orders" className={navLinkClass('/online-orders')}>
                <ShoppingBag size={20} /> 
                <span className="flex-1">Online Purchases</span>
                {pendingOnlineOrdersCount > 0 && (
                  <span className="bg-amber-400 text-slate-950 font-black text-[10px] px-2 py-0.5 rounded-full shadow-xs animate-pulse">
                    {pendingOnlineOrdersCount}
                  </span>
                )}
              </Link>

              {storefrontPath && (
                <a
                  href={storefrontPath}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-xl bg-blue-800/40 hover:bg-blue-700/60 text-blue-100 hover:text-white transition text-xs font-bold border border-blue-500/30 my-2 shadow-xs group"
                  title="Open customer-facing WhatsApp storefront in a new tab"
                >
                  <span className="flex items-center gap-2">
                    <Store size={16} className="text-emerald-400 group-hover:scale-110 transition" />
                    <span>View Storefront</span>
                  </span>
                  <ExternalLink size={13} className="text-blue-300" />
                </a>
              )}
            </>
          )}

          {!isPlatformAdminOnly && !isSuspendedTenant && (
            <>
              <Link to="/product-finder" className={navLinkClass('/product-finder', true)}>
                <Search size={20} /> <span>Find Product</span>
              </Link>
              
              <Link to="/sales" className={navLinkClass('/sales')}>
                <ClipboardList size={20} /> <span>Sales</span>
              </Link>
              
              <Link to="/expenses" className={navLinkClass('/expenses')}>
                <Receipt size={20} /> <span>Expenses</span>
              </Link>

              {isAdmin && (
                <>
                  <Link to="/inventory" className={navLinkClass('/inventory', true)}>
                    <Package size={20} /> <span>Inventory</span>
                  </Link>
                  {hasFeature('creditsEnabled') && (
                    <Link to="/credits" className={navLinkClass('/credits')}>
                      <CreditCard size={20} /> <span>Credit Sales</span>
                    </Link>
                  )}
                  {hasFeature('payrollEnabled') && (
                    <Link to="/employees" className={navLinkClass('/employees')}>
                      <Users size={20} /> <span>Employees & HR</span>
                    </Link>
                  )}
                  {hasFeature('fullReportsEnabled') && (
                    <Link to="/reports" className={navLinkClass('/reports')}>
                      <BarChart3 size={20} /> <span>Reports</span>
                    </Link>
                  )}
                  {mraTaxEnabled === true && (
                    <Link to="/mra-tax" className={navLinkClass('/mra-tax')}>
                      <Landmark size={20} /> <span>MRA Tax Tracker</span>
                    </Link>
                  )}
                  <Link to="/order" className={navLinkClass('/order')}>
                    <TrendingUp size={20} /> <span>Smart Order List</span>
                  </Link>
                  <Link to="/branches" className={navLinkClass('/branches')}>
                    <GitBranch size={20} /> <span>Branches</span>
                  </Link>
                </>
              )}

              {IS_SAAS_ENABLED && isAdmin && (
                <Link to="/billing" className={navLinkClass('/billing')}>
                  <Sparkles size={20} className="text-amber-300" /> <span>Plan &amp; Billing</span>
                </Link>
              )}
            </>
          )}

          {isSuspendedTenant && (
            <Link to="/billing" onClick={() => setMobileMenuOpen(false)} className={navLinkClass('/billing')}>
              <Sparkles size={20} className="text-amber-300" /> <span>Plan &amp; Billing</span>
            </Link>
          )}

          {IS_SAAS_ENABLED && isSuperAdminUser && (
            <div className="space-y-1">
              {([
                { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
                { id: 'tenants', label: 'Businesses', count: adminCounts.tenants, icon: Building2 },
                { id: 'payments', label: 'Payments', count: adminCounts.payments, icon: CreditCard },
                { id: 'packages', label: 'Packages', count: adminCounts.packages, icon: Package },
                { id: 'legal', label: 'Legal & Compliance', icon: Landmark },
                { id: 'updates', label: 'System Updates', icon: Megaphone },
                { id: 'security', label: 'Security Center', icon: ShieldAlert },
                { id: 'logs', label: 'Provisioning', count: adminCounts.logs, icon: AlertTriangle },
                { id: 'support', label: 'Help Requests', count: adminCounts.support, icon: LifeBuoy },
              ] as Array<{ id: string; label: string; count?: number; icon: any }>).map((item) => {
                const Icon = item.icon;
                const isActive = location.pathname === '/admin' && activeAdminTab === item.id;
                return (
                  <Link
                    key={item.id}
                    to={`/admin?tab=${item.id}`}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between gap-2.5 p-2.5 rounded-lg transition font-medium text-sm ${
                      isActive
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'hover:bg-blue-800 text-blue-100 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon size={18} className="shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        isActive ? 'bg-white/20 text-white' : 'bg-blue-950/60 text-blue-200'
                      }`}>
                        {item.count}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </nav>

        {/* User Profile & Footer Actions */}
        <div className="p-4 border-t border-blue-700/50 bg-blue-900/30 pb-safe md:pb-4 mt-auto">
          <div className="flex items-center justify-between mb-3 gap-2">
            {!isPlatformAdminOnly && !isSuspendedTenant ? (
              <Link to="/settings" className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-blue-800 text-blue-100 transition font-medium flex-1">
                <SettingsIcon size={20} /> <span>Settings</span>
              </Link>
            ) : isSuspendedTenant ? (
              <div className="text-xs font-bold text-amber-300 px-2">
                Workspace Locked
              </div>
            ) : (
              <Link
                to="/admin?tab=settings"
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-3 p-2.5 rounded-lg transition font-medium flex-1 ${
                  location.pathname === '/admin' && activeAdminTab === 'settings'
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'hover:bg-blue-800 text-blue-100 hover:text-white'
                }`}
              >
                <SettingsIcon size={20} className="shrink-0" />
                <span>Settings</span>
              </Link>
            )}
            <button
              onClick={toggleTheme}
              className="p-2.5 text-blue-200 hover:text-white hover:bg-blue-800 rounded-lg transition shrink-0 flex items-center justify-center"
              title={`Switch to ${resolvedTheme === 'dark' ? 'Light' : 'Dark'} mode`}
            >
              {resolvedTheme === 'dark' ? <Sun size={20} className="text-amber-300" /> : <Moon size={20} />}
            </button>
          </div>
          <div className="flex items-center justify-between p-3 bg-blue-950/50 rounded-lg mb-2">
            <div
              onClick={() => setShowProfilePhotoModal(true)}
              className="flex items-center gap-3 overflow-hidden cursor-pointer group flex-1 hover:opacity-90 transition"
              title="Click to view or change profile photo"
            >
              <div className="hidden md:flex w-8 h-8 bg-white rounded-full items-center justify-center text-[#004bb4] overflow-hidden shadow-sm shrink-0 group-hover:ring-2 group-hover:ring-blue-400 transition">
                {user?.profilePic ? (
                  <MediaImage src={user.profilePic} alt="Profile" className="w-full h-full object-cover" />
                ) : (
                  <User size={18} />
                )}
              </div>
              <div className="flex flex-col overflow-hidden">
                <span className="font-bold text-sm truncate">{user?.name}</span>
                <span className="text-xs text-blue-300 capitalize">
                  {isPlatformAdminOnly ? 'Super Admin' : (user?.role || '').toLowerCase()}
                </span>
                {user?.branchName && !isPlatformAdminOnly && (
                  <span className="text-[10px] text-blue-400 flex items-center gap-1 mt-0.5 truncate">
                    <GitBranch size={9} /> {user.branchName}
                  </span>
                )}
              </div>
            </div>
            <button onClick={handleLogout} className="text-blue-300 hover:text-white p-2 hover:bg-red-500/20 rounded transition" title="Sign Out">
              <LogOut size={18} />
            </button>
          </div>
          <div className="text-[10px] text-center text-white/90 font-normal tracking-wide pb-4 md:pb-0 mt-2 space-y-1">
            <div>
              &copy; 2026 {isPlatformAdminOnly ? 'MsikaFlo' : companyName}. All rights reserved.
            </div>
            <div className="text-blue-300/80 flex items-center justify-center gap-1.5 font-mono text-[9.5px]">
              <span>MsikaFlo v{APP_VERSION}</span>
              <span>•</span>
              <span>Indelible Technologies</span>
            </div>
          </div>
        </div>
      </aside>
      
      <main className={`flex-1 min-h-0 overflow-auto bg-gray-50 pt-0 ${hideShopBottomNav ? 'pb-[calc(1rem+env(safe-area-inset-bottom,0px))]' : 'pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))]'} md:pb-0 h-full w-full`}>
        {IS_SAAS_ENABLED && needsOnlineReauth && !isPlatformAdminOnly && (
          <div className="px-4 py-2.5 text-xs font-bold flex items-center justify-between gap-2 bg-amber-600 text-white">
            <span className="truncate">
              Signed in offline. Re-authenticate with your password or passkey to sync with Cloud (queued offline sales remain saved).
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-lg bg-white text-amber-800 hover:bg-amber-50 shrink-0 font-bold transition cursor-pointer inline-flex items-center justify-center !min-h-[32px]"
            >
              Sign In to Sync
            </button>
          </div>
        )}
        {IS_SAAS_ENABLED && isOnline && cloudReadError && !needsOnlineReauth && !isPlatformAdminOnly && (
          <div className="px-4 py-2.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2 bg-red-600 text-white">
            <span className="truncate">
              {cloudReadError.toLowerCase().includes('permission')
                ? 'Workspace cloud sync denied for this session. Tap Reconnect or sign out and sign in again to load your brand logo and products.'
                : `Cloud sync interrupted: ${cloudReadError}`}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleManualSync}
                className="px-3 py-1.5 rounded-lg bg-white text-red-700 hover:bg-red-50 font-bold transition cursor-pointer inline-flex items-center justify-center !min-h-[32px]"
              >
                Reconnect
              </button>
              {cloudReadError.toLowerCase().includes('permission') && (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-3 py-1.5 rounded-lg bg-red-900/60 hover:bg-red-900 text-white font-bold transition cursor-pointer inline-flex items-center justify-center !min-h-[32px]"
                >
                  Sign Out
                </button>
              )}
            </div>
          </div>
        )}
        {IS_SAAS_ENABLED && !isPlatformAdminOnly && (subBanner.isTrial || subBanner.isGrace) && !subBanner.isBlocked && (
          <div className={`px-4 py-2 text-xs font-bold flex items-center justify-between gap-2 ${
            subBanner.isGrace || (subBanner.isTrial && subBanner.daysRemaining <= 1)
              ? 'bg-rose-600 text-white'
              : 'bg-amber-50 text-amber-900 border-b border-amber-200'
          }`}>
            <span className="truncate">
              {subBanner.isGrace
                ? `Subscription grace period: ${subBanner.daysRemaining} day(s) remaining before suspension.`
                : subBanner.daysRemaining <= 1
                  ? 'Final day of 14-day Free Trial — less than 24h before auto-lock! Pay now to continue.'
                  : `Free Trial (${tenantCtx?.packageId?.toUpperCase() || 'TRIAL'}): ${subBanner.daysRemaining} day(s) left before Day 14 auto-lock.`}
            </span>
            <Link
              to="/billing"
              className={`px-3 py-1.5 rounded-lg shrink-0 font-bold transition inline-flex items-center justify-center !min-h-[32px] leading-none ${
                subBanner.isGrace || (subBanner.isTrial && subBanner.daysRemaining <= 1)
                  ? 'bg-white text-rose-700 hover:bg-rose-50'
                  : 'bg-amber-900 text-white hover:bg-amber-950'
              }`}
            >
              {subBanner.isTrial ? 'Pay / Subscribe' : 'Manage Plan'}
            </Link>
          </div>
        )}
        {IS_SAAS_ENABLED && isAdmin && pendingReacceptanceDocs.length > 0 && !isPlatformAdminOnly && (
          <div className="px-4 py-2.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2 bg-indigo-700 text-white">
            <span>
              Updated MsikaFlo legal terms ({pendingReacceptanceDocs.map((d) => `${d.title} v${d.version}`).join(', ')}) require your review and acceptance.
            </span>
            <button
              type="button"
              onClick={() => setShowReacceptanceModal(true)}
              className="px-3 py-1 rounded-lg bg-white text-indigo-900 hover:bg-indigo-50 font-black cursor-pointer shrink-0"
            >
              Review &amp; Accept Terms
            </button>
          </div>
        )}
        <ErrorBoundary inline key={location.pathname}>
          <Suspense
            fallback={
              <div className="flex items-center justify-center min-h-[60vh] w-full">
                <div className="flex flex-col items-center gap-3">
                  <div className="w-9 h-9 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
                  <span className="text-sm text-gray-500 font-medium">Loading...</span>
                </div>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Mobile Bottom Navigation (hidden for Super Admin & /admin routes) */}
      {!hideShopBottomNav && (
        <div className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t flex justify-around items-center pb-safe z-40 shadow-[0_-2px_10px_rgba(0,0,0,0.05)]">
          <Link to="/" className={`flex flex-col items-center py-2 px-3 ${location.pathname === '/' ? 'text-primary' : 'text-gray-500'}`}>
            <LayoutDashboard size={20} className="mb-1" />
            <span className="text-[10px] font-medium">Dashboard</span>
          </Link>
          
          <Link to="/product-finder" className={`flex flex-col items-center py-2 px-3 ${location.pathname === '/product-finder' ? 'text-primary' : 'text-gray-500'}`}>
            <Search size={22} className="mb-1" />
            <span className="text-[10px] font-medium mt-0.5">Find</span>
          </Link>
          
          <Link to="/pos" className={`flex flex-col items-center py-2 px-3 ${location.pathname === '/pos' ? 'text-primary' : 'text-gray-500'}`}>
            <ShoppingCart size={22} className="mb-1" />
            <span className="text-[10px] font-medium mt-0.5">POS</span>
          </Link>
          
          {isAdmin && (
            <Link to="/inventory" className={`flex flex-col items-center py-2 px-3 ${location.pathname === '/inventory' ? 'text-primary' : 'text-gray-500'}`}>
              <Package size={20} className="mb-1" />
              <span className="text-[10px] font-medium">Inventory</span>
            </Link>
          )}
          
          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className={`flex flex-col items-center py-2 px-3 text-gray-500`}>
            <Menu size={20} className="mb-1" />
            <span className="text-[10px] font-medium">More</span>
          </button>
        </div>
      )}

      {/* Urgent Official Warning Modal Popup */}
      {activeWarningModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[9999] p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md border-2 border-red-500 overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="bg-red-600 text-white p-6 text-center">
              <div className="w-16 h-16 mx-auto mb-3 bg-white/20 rounded-full flex items-center justify-center">
                <AlertTriangle size={36} className="text-white animate-bounce" />
              </div>
              <h2 className="text-xl font-black tracking-wide uppercase">Official Management Warning</h2>
              <p className="text-red-100 text-xs mt-1 font-medium">Issued to: <span className="underline font-bold">{user?.name}</span></p>
            </div>
            <div className="p-6 space-y-4">
              <div className="bg-red-50 border border-red-200 p-4 rounded-xl shadow-inner">
                <p className="text-sm text-red-950 font-semibold whitespace-pre-wrap leading-relaxed">
                  {activeWarningModal}
                </p>
              </div>
              <div className="text-xs text-gray-500 bg-gray-50 p-3 rounded-lg border text-center">
                This warning has been officially recorded in your employee record. You must acknowledge receipt to continue.
              </div>
              <button
                onClick={() => handleAcknowledgeWarning(activeWarningModal)}
                className="w-full py-3.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-lg shadow-red-600/30 transition active:scale-95 flex items-center justify-center gap-2 text-sm cursor-pointer"
              >
                <CheckCircle2 size={18} /> I Understand and Acknowledge
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Profile Photo Modal */}
      <ProfilePhotoModal
        isOpen={showProfilePhotoModal}
        onClose={() => setShowProfilePhotoModal(false)}
      />

      {/* Automatic Post-Approval Congratulatory Modal */}
      {IS_SAAS_ENABLED && isAdmin && pendingCelebration && !isPlatformAdminOnly && (
        <ActivationCelebrationModal
          notification={pendingCelebration}
          onContinue={() => markCustomerNotifRead(pendingCelebration.id, true)}
        />
      )}

      {/* Real-Time Scheduled System Update / Maintenance Auto-Popup */}
      {IS_SAAS_ENABLED && popupSystemNotice && popupSystemNotice.status === 'ACTIVE' && !isPlatformAdminOnly && (
        <SystemUpdateNoticeModal
          notice={popupSystemNotice}
          onAcknowledge={handleAcknowledgeSystemNotice}
        />
      )}

      {/* Full Customer Notification Message Viewer */}
      {selectedNotifDetail && (
        <div
          className="fixed inset-0 z-[9992] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setSelectedNotifDetail(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-black uppercase tracking-wider text-blue-700">
                  {selectedNotifDetail.category} Notification
                </span>
                <h3 className="font-black text-sm text-slate-900 truncate">{selectedNotifDetail.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotifDetail(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 whitespace-pre-wrap text-slate-800 leading-relaxed">
                {selectedNotifDetail.message}
              </div>
              <div className="text-[11px] text-slate-400">
                Received: {new Date(selectedNotifDetail.createdAt).toLocaleString()}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {selectedNotifDetail.actionUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const dest = selectedNotifDetail.actionUrl || '/billing';
                      setSelectedNotifDetail(null);
                      if (selectedNotifDetail.type === 'LEGAL_REACCEPTANCE_REQUIRED' && pendingReacceptanceDocs.length > 0) {
                        setShowReacceptanceModal(true);
                      } else {
                        navigate(dest);
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
                  >
                    {selectedNotifDetail.actionLabel || 'Open'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Legal Re-Acceptance Modal */}
      {showReacceptanceModal && pendingReacceptanceDocs.length > 0 && (
        <div
          className="fixed inset-0 z-[9993] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => {
            if (!reacceptanceBusy) setShowReacceptanceModal(false);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden my-auto max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-slate-200 bg-indigo-950 text-white flex items-center justify-between gap-2 shrink-0">
              <div>
                <h3 className="font-black text-sm sm:text-base">Updated Legal Agreements — Review &amp; Acceptance</h3>
                <p className="text-[11px] text-indigo-200">
                  Please read the newly published legal document versions and confirm acceptance for {tenantCtx?.businessName}.
                </p>
              </div>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              <LegalAcceptanceGate
                scope="reacceptance"
                documentsOverride={pendingReacceptanceDocs}
                title="Updated Legal Documents Requiring Re-Acceptance"
                onChange={setReacceptanceSub}
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={reacceptanceBusy}
                  onClick={() => setShowReacceptanceModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Later
                </button>
                <button
                  type="button"
                  disabled={!reacceptanceSub || reacceptanceBusy}
                  onClick={async () => {
                    if (!reacceptanceSub || !auth.currentUser || !SAAS_API_URL) return;
                    setReacceptanceBusy(true);
                    try {
                      const idToken = await auth.currentUser.getIdToken();
                      const res = await fetch(`${SAAS_API_URL}/v1/legal/accept`, {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${idToken}`,
                        },
                        body: JSON.stringify({
                          scope: 'reacceptance',
                          legalAcceptance: reacceptanceSub,
                          selectedPlan: tenantCtx?.licenceType || tenantCtx?.packageId,
                        }),
                      });
                      const json = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(json.error || 'Could not record acceptance.');
                      toast.success('Updated legal agreements accepted and recorded.');
                      setPendingReacceptanceDocs([]);
                      setShowReacceptanceModal(false);
                      void refreshCustomerNotifs();
                    } catch (err: any) {
                      toast.error(err?.message || 'Acceptance failed.');
                    } finally {
                      setReacceptanceBusy(false);
                    }
                  }}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
                >
                  {reacceptanceBusy ? 'Recording...' : 'Confirm Acceptance'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
