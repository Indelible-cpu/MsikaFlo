import { useEffect, useState } from 'react';
import { SAAS_API_URL } from './tenantContext';

const BRANDING_CACHE_KEY = 'msikaflo-platform-logo';
const BRANDING_EVENT = 'msikaflo-branding-updated';
const ADMIN_COUNTS_EVENT = 'msikaflo-admin-counts';

export interface AdminNavCounts {
  tenants?: number;
  payments?: number;
  packages?: number;
  support?: number;
  logs?: number;
}

let cachedAdminCounts: AdminNavCounts = {};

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
