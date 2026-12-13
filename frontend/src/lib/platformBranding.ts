import { useEffect, useState } from 'react';
import { SAAS_API_URL } from './tenantContext';

const BRANDING_CACHE_KEY = 'msikaflo-platform-logo';
const BRANDING_EVENT = 'msikaflo-branding-updated';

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
