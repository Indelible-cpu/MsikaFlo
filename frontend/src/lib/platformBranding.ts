import { useEffect, useState } from 'react';
import { auth } from './firebase';
import { SAAS_API_URL } from './tenantContext';

const BRANDING_CACHE_KEY = 'msikaflo-platform-logo';
const BRANDING_EVENT = 'msikaflo-branding-updated';
const ADMIN_COUNTS_EVENT = 'msikaflo-admin-counts';
const ADMIN_NOTIFS_EVENT = 'msikaflo-admin-notifications';

export interface AdminNavCounts {
  tenants?: number;
  payments?: number;
  packages?: number;
  support?: number;
  logs?: number;
}

export interface AdminNotificationItem {
  id: string;
  type: string;
  tenantId: string;
  businessName: string;
  ownerEmail: string;
  phone?: string;
  triggerSource?: string;
  reason: string;
  read?: boolean;
  createdAt: number;
}

let cachedAdminCounts: AdminNavCounts = {};
let cachedAdminNotifications: AdminNotificationItem[] = [];

export function setAdminNavCounts(counts: AdminNavCounts): void {
  cachedAdminCounts = counts;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_EVENT, { detail: counts }));
  }
}

export function useAdminNavCounts(): AdminNavCounts {
  const [counts, setCounts] = useState<AdminNavCounts>(() => cachedAdminCounts);
  useEffect(() => {
    const onUpdate = (e: Event) => {
      const next = (e as CustomEvent<AdminNavCounts>).detail;
      if (next) setCounts(next);
    };
    window.addEventListener(ADMIN_COUNTS_EVENT, onUpdate);
    return () => window.removeEventListener(ADMIN_COUNTS_EVENT, onUpdate);
  }, []);
  return counts;
}

export function setAdminNotifications(items: AdminNotificationItem[]): void {
  cachedAdminNotifications = items;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ADMIN_NOTIFS_EVENT, { detail: items }));
  }
}

export function useAdminNotifications(): AdminNotificationItem[] {
  const [items, setItems] = useState<AdminNotificationItem[]>(() => cachedAdminNotifications);
  useEffect(() => {
    const onUpdate = (e: Event) => {
      const next = (e as CustomEvent<AdminNotificationItem[]>).detail;
      if (Array.isArray(next)) setItems(next);
    };
    window.addEventListener(ADMIN_NOTIFS_EVENT, onUpdate);
    return () => window.removeEventListener(ADMIN_NOTIFS_EVENT, onUpdate);
  }, []);
  return items;
}

export async function markAdminNotificationsRead(id?: string): Promise<void> {
  const next = cachedAdminNotifications.map((n) =>
    !id || n.id === id ? { ...n, read: true } : n,
  );
  setAdminNotifications(next);
  if (!SAAS_API_URL || !auth.currentUser) return;
  try {
    const token = await auth.currentUser.getIdToken();
    await fetch(`${SAAS_API_URL}/v1/admin/notifications/read`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(id ? { id } : { all: true }),
    });
  } catch {
    // non-blocking
  }
}

export function getCachedPlatformLogo(): string {
  try {
    return localStorage.getItem(BRANDING_CACHE_KEY) || '';
  } catch {
    return '';
  }
}

export function setCachedPlatformLogo(logoUrl: string): void {
  try {
    if (logoUrl) {
      localStorage.setItem(BRANDING_CACHE_KEY, logoUrl);
    } else {
      localStorage.removeItem(BRANDING_CACHE_KEY);
    }
    window.dispatchEvent(new CustomEvent(BRANDING_EVENT, { detail: logoUrl }));
  } catch {
    // ignore storage failures
  }
}

/**
 * Loads the MsikaFlo platform logo (configured by Super Admin) with instant cache fallback.
 */
export function usePlatformLogo(): string {
  const [logoUrl, setLogoUrl] = useState<string>(() => getCachedPlatformLogo());

  useEffect(() => {
    const onUpdated = (e: Event) => {
      const next = (e as CustomEvent<string>).detail ?? getCachedPlatformLogo();
      setLogoUrl(String(next || ''));
    };
    window.addEventListener(BRANDING_EVENT, onUpdated);

    if (SAAS_API_URL) {
      fetch(`${SAAS_API_URL}/v1/platform/branding`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && typeof data.logoUrl === 'string') {
            setCachedPlatformLogo(data.logoUrl);
            setLogoUrl(data.logoUrl);
          }
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener(BRANDING_EVENT, onUpdated);
    };
  }, []);

  return logoUrl;
}
