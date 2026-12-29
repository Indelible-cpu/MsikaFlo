# Codebase & Project Filesystem Structure
## MsikaFlo — Guided Walkthrough of Directories & Modules

**Document Reference:** STR-MSIKAFLO-2026-V3.1  
**Version:** 3.1.0  
**Developer:** Indelible Technologies  
**Date:** 29 December 2026

---

## 1. Top-Level Repository Overview

```text
c:\MsikaFlo\
├── .github/workflows/       # GitHub Actions CI/CD pipelines
├── docs/                    # Engineering, operations, and compliance documentation
├── frontend/                # Client PWA (React 19 + TypeScript 5 + Vite 6)
├── saas-worker/             # Cloudflare Worker: SaaS control plane, billing, cron & storefront API
├── passkey-worker/          # Cloudflare Worker + D1: FIDO2/WebAuthn multi-tenant biometrics
├── .env.example             # Root environment reference
├── .firebaserc              # Firebase project alias (jefinvestment-e1fc1)
├── firebase.json            # Firebase Hosting, Firestore rules/indexes & Storage config
├── firestore.rules          # Strict multi-tenant security rules (/tenants/{tenantId}/...)
├── firestore.indexes.json   # Firestore composite index definitions
├── storage.rules            # Firebase Storage security rules
├── CHANGELOG.md             # Keep a Changelog version history
├── LICENSE                  # Proprietary license agreement (Indelible Technologies)
├── package.json             # Root npm helper scripts
└── README.md                # Primary repository overview
```

---

## 2. `.github/workflows/` — CI/CD Pipelines

- `firebase-deploy.yml`: Validates & deploys `saas-worker` (38/38 tests), validates `passkey-worker` (9/9 tests), runs frontend unit tests + SaaS production Vite build, and deploys Hosting + `firestore.rules` + `firestore.indexes.json` to `jefinvestment-e1fc1`.
- `deploy-passkey-worker.yml`: Validates, migrates D1 (when permitted), and deploys `msikaflo-passkeys`.
- `daily-tenant-backup.yml`: Automated pre-midnight (`23:35 CAT`) tenant cloud backup workflow.
- `passkey-feature-check.yml`: Validation checks for biometric passkeys.

---

## 3. `saas-worker/` — SaaS Control Plane Worker

```text
saas-worker/
├── scripts/
│   ├── bootstrap-platform.mjs       # Seeds packages, Super Admin claims, and billing config
│   └── migrate-legacy-to-tenant.mjs # Non-destructive root -> /tenants/{tenantId} migration
├── src/
│   ├── firebaseAdmin.ts             # Service Account JWT auth & Firestore/Auth REST bridge
│   ├── index.ts                     # Hono-free Worker router, CORS, endpoints & daily Cron
│   ├── lease.ts                     # 7-day HMAC offline entitlement lease signer/verifier
│   ├── legal.ts                     # 7 legal document definitions, SHA-256 hashing & consent validator
│   ├── notifications.ts             # Personalised pending, Monthly/Annual/Lifetime & rejection notifications
│   ├── packages.ts                  # Basic / Professional / Enterprise pricing & quotas
│   ├── payments.ts                  # External channels (Airtel, Mpamba, NBS, NBM) & billing math
│   └── types.ts                     # Shared TypeScript interfaces & Env bindings
├── test-worker.mjs                  # Automated security & contract tests (38/38)
└── wrangler.jsonc                   # Worker config, daily cron ("0 6 * * *") & runtime vars
```

---

## 4. `passkey-worker/` — Multi-Tenant Biometrics

```text
passkey-worker/
├── migrations/
│   ├── 0001_initial.sql             # Initial passkeys & challenges tables
│   ├── 0002_multi_tenant.sql        # Adds tenant_id & idx_passkeys_tenant_user index
│   └── 0003_backfill_legacy_tenant.sql
├── src/index.ts                     # WebAuthn registration/auth endpoints & rate limiting
├── test-worker.mjs                  # Automated WebAuthn unit/security tests (9/9)
└── wrangler.jsonc                   # Worker config, DEFAULT_TENANT_ID & D1 PASSKEYS_DB binding
```

---

## 5. `frontend/src/` — Client Progressive Web App

```text
frontend/src/
├── components/              # Layout, ProtectedRoute, ActivationCelebrationModal, LegalAcceptanceGate,
│                            # BarcodeScanner, CameraCaptureModal, CameraOcrModal, MediaImage,
│                            # ProfilePhotoModal, ReceiptPreviewModal, ShopMapModal, AuditLogs,
│                            # StorefrontAnalyticsWidget
├── hooks/                   # useSyncEngine, useImageEmbedding, useEmbeddingPrewarm
├── lib/                     # firebase.ts (tenantCollection/tenantDoc), tenantContext.ts, entitlements.ts, legal.ts
├── pages/
│   ├── admin/SuperAdminDashboard.tsx # Indelible Technologies platform console (/admin)
│   ├── Landing.tsx          # Public SaaS landing page (/welcome)
│   ├── Register.tsx         # Tenant onboarding & 14-day trial registration (/register)
│   ├── Billing.tsx          # External Malawi payments, Lifetime purchase & plan view (/billing)
│   ├── Storefront.tsx       # Public WhatsApp storefront (/s/:slug, /store, /shop)
│   ├── LegalDocumentPage.tsx # Live public policy center (/terms, /privacy, /subscription-billing-policy, /refund-cancellation-policy, /lifetime-licence, /legal/:docId)
│   ├── POS.tsx, Sales.tsx, Inventory.tsx, StationeryServices.tsx, CreditManagement.tsx,
│   │   Expenses.tsx, OnlineOrders.tsx, Employees.tsx, EmployeeProfile.tsx, EmployeeHistory.tsx,
│   │   EmployeePayslip.tsx, Branches.tsx, Reports.tsx, ProductFinder.tsx, Settings.tsx, Login.tsx
├── services/                # mediaService.ts (WebP + IndexedDB zero-egress), storefrontAnalytics.ts
├── store/                   # authStore, cartStore, dataStore, settingsStore, branchStore,
│                            # stationeryStore, auditStore, notificationStore, syncQueueStore,
│                            # storefrontCartStore, themeStore
└── utils/                   # passkeys.ts, pushNotifications.ts, profitUtils.ts, invoiceNumber.ts,
                             # pwaUpdate.ts, version.ts
```
