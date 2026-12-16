import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { initPWAUpdate } from './utils/pwaUpdate'
import { isInteractiveWorkBusy, onIdleForUpdate } from './utils/appSessionGuard'
import { reportClientError } from './utils/telemetry'

function reloadSafelyOnChunkMismatch() {
  const lastReload = sessionStorage.getItem('last_chunk_reload');
  const now = Date.now();
  if (lastReload && now - parseInt(lastReload, 10) <= 10000) return;

  if (isInteractiveWorkBusy()) {
    const unsub = onIdleForUpdate(() => {
      if (isInteractiveWorkBusy()) return;
      unsub();
      sessionStorage.setItem('last_chunk_reload', Date.now().toString());
      window.location.reload();
    });
    return;
  }

  sessionStorage.setItem('last_chunk_reload', now.toString());
  window.location.reload();
}

// Auto-reload on stale Vite chunk hashes following new production deployments
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  reloadSafelyOnChunkMismatch();
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason?.message || String(event.reason || '');
  if (
    reason.includes('Failed to fetch dynamically imported module') ||
    reason.includes('dynamically imported module') ||
    reason.includes('Failed to load module script')
  ) {
    event.preventDefault();
    reloadSafelyOnChunkMismatch();
  }
});

window.addEventListener('error', (event) => {
  if (event?.message) {
    reportClientError('RUNTIME_ERROR', event.message);
  }
});

// Register PWA service worker and notify when system updates are available
initPWAUpdate();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    <Toaster position="top-right" richColors closeButton />
  </StrictMode>,
)
// v2
// Final deploy trigger
// Triggering final deploy
// Trigger frontend build with correct worker URL
// Triggering after setting secret in Github
// Deploy with GitHub secret API URL
// Fresh deploy to jefinvestment.pages.dev
// Deploy global theme toggle & POS updates
