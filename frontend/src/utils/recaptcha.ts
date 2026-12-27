interface GrecaptchaApi {
  ready(cb: () => void): void;
  execute(siteKey: string, options: { action: string }): Promise<string>;
}

declare global {
  interface Window {
    grecaptcha?: GrecaptchaApi;
  }
}

const RECAPTCHA_SITE_KEY = (import.meta.env.VITE_RECAPTCHA_SITE_KEY || '').trim();
let scriptLoadPromise: Promise<void> | null = null;

export function isRecaptchaConfigured(): boolean {
  return RECAPTCHA_SITE_KEY.length > 0;
}

function loadRecaptchaScript(siteKey: string, timeoutMs = 6000): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Browser environment required for security check.'));
  }
  if (window.grecaptcha) return Promise.resolve();
  if (scriptLoadPromise) return scriptLoadPromise;

  scriptLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-msikaflo-recaptcha="1"]');
    const timer = window.setTimeout(() => {
      scriptLoadPromise = null;
      reject(new Error('Security verification timed out. Please check your connection and try again.'));
    }, timeoutMs);

    const finishOk = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const finishErr = () => {
      window.clearTimeout(timer);
      scriptLoadPromise = null;
      reject(new Error('Could not load bot protection script. Please disable strict blockers or check connectivity.'));
    };

    if (existing) {
      existing.addEventListener('load', finishOk, { once: true });
      existing.addEventListener('error', finishErr, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`;
    script.async = true;
    script.defer = true;
    script.dataset.msikafloRecaptcha = '1';
    script.onload = finishOk;
    script.onerror = finishErr;
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

export async function executeRecaptcha(action: string): Promise<{ token: string; configured: boolean }> {
  if (!RECAPTCHA_SITE_KEY) {
    return { token: '', configured: false };
  }
  await loadRecaptchaScript(RECAPTCHA_SITE_KEY);
  const api = window.grecaptcha;
  if (!api) {
    throw new Error('Security check unavailable. Please reload the page and try again.');
  }
  const token = await new Promise<string>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error('Security verification timed out. Please try again.')),
      6000,
    );
    api.ready(() => {
      api
        .execute(RECAPTCHA_SITE_KEY, { action })
        .then((tok) => {
          window.clearTimeout(timer);
          resolve(tok);
        })
        .catch((err) => {
          window.clearTimeout(timer);
          reject(err instanceof Error ? err : new Error('Security verification failed.'));
        });
    });
  });
  return { token, configured: true };
}
