# System Architecture Blueprint
## MsikaFlo — Multi-Tenant Technical Architecture & Engineering Design

**System Reference:** ARCH-MSIKAFLO-2026-V3.1  
**Version:** 3.1.0  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** 29 December 2026

---

## 1. Executive Summary & Design Principles

MsikaFlo is architected as a **multi-tenant, offline-first, edge-assisted Progressive Web App (PWA)** running entirely on **Firebase Spark Free Tier** + **Cloudflare Workers Free Tier**.

### Core Architectural Tenets
1. **Path-Isolated Multi-Tenancy:** Every business operates strictly inside `/tenants/{tenantId}/...` governed by server-stamped Firebase Auth Custom Claims (`tenantId`, `role`, `isSuperAdmin`).
2. **Zero-Cost Control Plane (`saas-worker`):** Tenant provisioning, plan entitlements, external payment reference approval, public stripped storefronts, daily expiry checks, and 7-day offline lease signing run in a stateless Cloudflare Worker (`msikaflo-saas-api`).
3. **Offline-First Resilience with Bounded Leases:** Terminals execute transactions offline against Firestore `persistentLocalCache`, IndexedDB, and Zustand stores while verifying a server-signed **7-day HMAC offline lease** (`/v1/tenant/lease`).
4. **Zero-Egress Media (`mediaService.ts`):** Product images, company logos, and employee photos are compressed client-side to WebP, cached locally in IndexedDB (`msikaflo-media-v1`), and lazy-loaded from `/tenants/{tenantId}/media/{assetId}` without Firebase Storage Blaze fees.
5. **Isolated Biometric Passkeys (`passkey-worker`):** WebAuthn / FIDO2 cryptographic challenges and public keys run in `msikaflo-passkeys` + Cloudflare D1 SQLite scoped by `tenant_id`.

---

## 2. High-Level System Architecture

```mermaid
graph TB
    subgraph ClientTier ["Client Browser / PWA (https://msikaflo.web.app)"]
        UI["React 19 + Tailwind CSS v4"]
        Router["React Router DOM v7 (/welcome, /register, /billing, /admin, /s/:slug)"]
        Stores["Zustand 5 Stores + Entitlements Guard"]
        SW["Workbox Service Worker (55 core entries + /version.json auto-updater)"]
        LocalDB[("Firestore Persistent Cache + IndexedDB media/sync queue")]
        UI --> Router --> Stores <--> LocalDB
        SW <--> UI
    end

    subgraph EdgeWorkers ["Cloudflare Free Tier"]
        SaaSWorker["saas-worker (msikaflo-saas-api)\nAuth Claims, Billing, Storefront, Cron"]
        PasskeyWorker["passkey-worker (msikaflo-passkeys)\nFIDO2 / WebAuthn"]
        D1[("Cloudflare D1 SQLite\npasskeys & challenges")]
        PasskeyWorker <--> D1
    end

    subgraph FirebaseTier ["Google Firebase Spark Free Tier (jefinvestment-e1fc1)"]
        Hosting["Firebase Hosting CDN"]
        Auth["Firebase Auth (Custom Claims: tenantId, role, isSuperAdmin)"]
        Firestore[("Cloud Firestore\nControl Plane + /tenants/{tenantId}/...")]
        FCM["Firebase Cloud Messaging (Push Alerts)"]
    end

    UI -->|Static PWA Assets| Hosting
    Stores -->|ID Token + REST| SaaSWorker
    SaaSWorker -->|Admin REST API / Custom Claims| Auth
    SaaSWorker -->|Control Plane + Payments + Tenant Provisioning| Firestore
    UI -->|WebAuthn RPC| PasskeyWorker
    PasskeyWorker -->|Custom Token + User Check| Auth
    Stores <-->|Real-Time Tenant Listeners| Firestore
    SaaSWorker -->|FCM v1 Push| FCM
```

---

## 3. Control Plane vs Tenant Data Plane

- **Control Plane (root collections, worker-written):** `packages`, `storeSlugs`, `tenants`, `payments`, `supportTickets`, `platformConfig`, `legalDocuments`, `legalAcceptances`, `platformNotifications`, `trialPhones`, `provisioningLogs`, `platformAuditLogs`.
- **Tenant Data Plane (`/tenants/{tenantId}/...`):** `settings`, `users`, `products`, `media`, `sales`, `expenses`, `stationeryServices`, `employees`, `branches`, `onlineOrders`, `storefrontAnalytics`, `notifications`, `legalAcceptances`, `auditLogs`, `passwordRequests`, `mraPayments`.

---

## 4. Subscription, Lifetime & Entitlement Flow

1. A new business signs up via `/register`, accepting required legal agreements (`/v1/legal/accept`) and invoking `POST /v1/auth/register-tenant` on `saas-worker` for a 14-day trial (`trial` status, max 50 trial products).
2. `frontend/src/lib/tenantContext.ts` + `frontend/src/lib/entitlements.ts` enforce active package limits (`maxBranches`, `maxUsers`, `maxProducts`, `maxEmployees`) and module toggles (`creditsEnabled`, `payrollEnabled`, `stationeryEnabled`, `storefrontEnabled`, `passkeysEnabled`, `aiFinderEnabled`).
3. Customers purchase Monthly, Annual, or permanent one-time **Lifetime Hosted Licences** externally via **Airtel Money**, **TNM Mpamba**, **NBS Bank**, or **National Bank (NBM / Mo626)** on `/billing`; Indelible Super Admin verifies and approves references in `/admin` atomically, triggering personalised congratulatory customer notifications.
4. A daily Cloudflare Cron trigger (`0 6 * * *`) moves overdue trials/recurring subscriptions into `grace` and then `suspended`, while **verified Lifetime tenants (`isLifetime: true`, `expiryDisabled: true`) are excluded from automatic expiry**.
