# Offline Synchronisation & Entitlement Lease Architecture

**MsikaFlo** is engineered **Offline-First** for continuous Point of Sale operations during internet outages, while enforcing SaaS subscription boundaries cleanly across multi-tenant workspaces.

> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **Last updated:** 13 December 2026

---

## 1. Static Asset Caching (Vite PWA + Workbox)

MsikaFlo uses `vite-plugin-pwa` with Workbox (`generateSW`) to pre-cache the application shell on install:

- **Precache manifest:** ~58 entries covering JS/CSS chunks, icons, `index.html`, and static assets.
- **Supported asset types:** `**/*.{js,css,html,ico,png,svg,woff2,jpg,jpeg,webp}` (`globIgnores: ['**/firebase-messaging-sw.js']`).
- **Cosmic background:** Optimized `cosmic-bg.webp` (~53 KB) precached cleanly for zero-network login rendering.

---

## 2. Offline Authentication & 7-Day HMAC Subscription Lease

Users who have signed in online can continue working and re-authenticating offline, **subject to a signed server lease**:

1. **SHA-256 Offline Credential Cache:** On online sign-in, `authStore.ts` stores a salted SHA-256 hash (`crypto.subtle.digest('SHA-256')`) and user profile snapshot locally in `localStorage`. Raw passwords are never stored.
2. **Server-Signed Offline Lease (`POST /v1/tenant/lease`):** While online, `saas-worker` issues a short-lived HMAC-SHA256 JWT lease (default **7 days**, capped so it does not overrun the tenant's paid period/grace expiry) containing `tenantId`, `subscriptionStatus`, `expiresAt`, and `entitlements`.
3. **Expiry Enforcement:** Even offline, once both the tenant's grace period and signed offline lease expire, operational writes are locked until the business renews on `/billing` and connects to refresh claims/lease.

---

## 3. Multi-Layer Persistence (Firestore Cache + Zustand + IndexedDB)

- **Firestore `persistentLocalCache`:** Configured with `CACHE_SIZE_UNLIMITED` and `persistentMultipleTabManager()` in [firebase.ts](file:///C:/MsikaFlo/frontend/src/lib/firebase.ts).
- **Zustand Local Stores:** `authStore`, `cartStore`, `settingsStore`, `dataStore`, `branchStore`, `stationeryStore`, and `syncQueueStore` preserve tenant-scoped state across reloads.
- **Zero-Egress Media Cache (`mediaService.ts`):** Product images, logos, and employee photos are compressed client-side to WebP, cached locally in browser IndexedDB (`msikaflo-media-v1`), and lazy-fetched from `/tenants/{tenantId}/media/{assetId}` when missing locally.

---

## 4. Offline Sales Queuing & Auto-Sync (`syncQueueStore.ts` + `useSyncEngine.ts`)

When offline or during transient Firestore network drops:
1. Sales and offline mutations are recorded in `syncQueueStore` (persisted in `localStorage`) and reflected immediately in local UI/receipts.
2. `useSyncEngine.ts` monitors `online`/`offline` events and verifies real connectivity via `checkRealConnectivity()`.
3. On reconnection, queued operations flush in order to `/tenants/{tenantId}/sales`, `/tenants/{tenantId}/products`, etc., and Firestore `onSnapshot` listeners re-hydrate cloud state cleanly.

---

## 5. Held Carts — Cross-Device Synchronisation

- Held POS carts sync under `/tenants/{tenantId}/users/{userId}/heldCarts/{cartId}`.
- Online cashiers can hold and resume carts across devices in the same tenant; offline held carts remain available in local persistence until synced.
