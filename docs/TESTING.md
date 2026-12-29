# Quality Assurance & Testing Plan
## MsikaFlo — Worker Tests, Build Gates & E2E Verification

**Document Reference:** QA-MSIKAFLO-2026-V3.1  
**Version:** 3.1.0  
**Target Environment:** Production (`https://msikaflo.web.app`, `saas-worker`, `passkey-worker`)  
**Jurisdiction:** Republic of Malawi  
**Date:** 29 December 2026

---

## 1. Automated Quality Gates (Executed in CI & Local Dev)

| Subsystem | Command | Coverage |
|---|---|---|
| **SaaS Worker TypeScript** | `npm --prefix saas-worker run typecheck` | Strict `tsc --noEmit` across control-plane handlers, types, lease & payment logic |
| **SaaS Worker Suite** | `npm --prefix saas-worker test` | **38 automated tests**: health, CORS, auth/tenant isolation, transactional sales/restock, trash/backup/restore, Lifetime Licence atomic approval & expiry exclusion, Legal acceptance SHA-256 anti-bypass & versioning, personalised Monthly/Annual/Lifetime/rejection notifications, trial-to-lifetime upgrades, and full shop data reset |
| **Passkey Worker TypeScript** | `npm --prefix passkey-worker run typecheck` | Strict `tsc --noEmit` across WebAuthn + D1 bindings |
| **Passkey Worker Suite** | `npm --prefix passkey-worker test` | **9 automated tests**: `/health`, CORS enforcement, empty/unknown email checks, rate limits, stale challenge cleanup, auth guards, and `passkeysEnabled` plan gate |
| **Frontend Unit Tests** | `npx tsx` on unit suites + `src/lib/entitlements.test.ts` | Entitlements (`5` checks), stock validation, app session guards, and profit utils |
| **Frontend Build Gate** | `npm --prefix frontend run build` | `tsc -b && vite build` + Workbox PWA manifest generation (`55` core precache entries + `/version.json`) |

---

## 2. Functional & Security E2E Test Cases

- **TC-01 — Responsive Mobile Navigation & Theme Persistence:** Mobile drawer toggles smoothly below `768px`, closes on route transition (`/pos`), and light/dark Cosmic theme persists across hard reloads.
- **TC-02 — Tenant Self-Registration & Trial Provisioning (`/register`):** Registering a new business creates `/tenants/{tenantId}`, claims (`tenantId`, `role: 'ADMIN'`), 14-day trial window (capped at 50 products), and `/s/:slug` entry without affecting existing tenants.
- **TC-03 — Cross-Tenant Firestore Isolation:** Authenticated user from Tenant A attempting to read or write `/tenants/TenantB/...` is denied immediately by `firestore.rules`.
- **TC-04 — Super Admin Guard (`/admin` & `/v1/admin/*`):** Standard Tenant Admins and Cashiers are redirected away from `/admin` and receive `401/403` from `/v1/admin/overview`.
- **TC-05 — External Billing Verification (`/billing` → `/admin`):** Submitting an Airtel Money / Mpamba / NBS / NBM reference creates a `PENDING` payment record; approving it in `/admin` updates tenant `subscriptionStatus` to `active` and extends `currentPeriodEnd`.
- **TC-06 — Public Stripped Storefront (`/s/:slug`):** Unauthenticated visitor loads catalog via `saas-worker` `/v1/storefront/:slug`; payload contains selling prices and excludes `costPrice`; submitting an order populates the tenant's **Online Orders**.
- **TC-07 — Biometric Passkey Login (`passkey-worker`):** Staff registered in **Settings → Security** sign in via Fingerprint / Windows Hello / Touch ID and receive tenant-scoped Custom Tokens.
- **TC-08 — Offline POS Queue & 7-Day HMAC Lease:** Turning network offline allows POS sales to queue inside `syncQueueStore` and flush automatically on `online` recovery while respecting signed offline lease expiration.
- **TC-09 — Zero-Egress WebP Media (`mediaService.ts`):** Uploading a product/company photo compresses to WebP, writes to `/tenants/{tenantId}/media/{assetId}`, and caches cleanly in IndexedDB (`msikaflo-media-v1`).
- **TC-10 — Stationery Unit Costing & Plan Entitlements:** Stationery raw material stock deducts accurately upon sale completion, and gated features (`creditsEnabled`, `payrollEnabled`, `aiFinderEnabled`, `maxProducts`, `maxUsers`) enforce the tenant's active package.

---

## 3. Lighthouse Targets

| Category | Target Score | Minimum |
|---|---|---|
| Performance | 95+ | 90 |
| Accessibility | 100 | 95 |
| Best Practices | 100 | 95 |
| PWA Installability | PASS | Valid Manifest + SW |
