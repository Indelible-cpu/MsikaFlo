# Software Requirements Specification (SRS)
## MsikaFlo — Multi-Tenant Business Management & POS SaaS Platform

**Standard:** Aligned with ISO/IEC/IEEE 29148:2018 & IEEE 830  
**Document Reference:** SRS-MSIKAFLO-2026-V3.1  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Version:** 3.1.0  
**Status:** Active Production Release  
**Date:** 29 December 2026

---

## 1. Introduction & Project Scope

**MsikaFlo** is a multi-tenant, offline-first SaaS Business Management & Point of Sale (POS) platform serving Malawian SMEs, retail shops, stationery & print centers, and multi-branch enterprises from [https://msikaflo.web.app](https://msikaflo.web.app).

Core capabilities:
- **Multi-Tenant Onboarding, Legal & Billing:** Self-service business registration (`/register`), mandatory Legal Acceptance gates, 14-day free trial, plan entitlements (**Basic** MK 10k, **Professional** MK 20k, **Enterprise** MK 40k), one-time **Lifetime Hosted Licence**, external Malawi payments (**Airtel Money**, **TNM Mpamba**, **NBS Bank**, **NBM / Mo626**), personalised customer Notification Centre, and Indelible Super Admin oversight (`/admin`).
- **Offline-First POS & Lease Security:** Local transaction queuing (`syncQueueStore` + Firestore persistence) bounded by server-signed 7-day HMAC offline entitlement leases.
- **Inventory, Stationery, Credit & HR/Payroll:** Stock tracking, barcode scanning, OCR, unit-costing raw material deduction, customer credit ledgers, attendance/advances/payslips, and AI Visual Product Finder (`TensorFlow.js` + MobileNet).
- **Biometrics & Public Storefront:** Tenant-scoped WebAuthn/FIDO2 passkeys (`passkey-worker` + D1) and stripped public WhatsApp storefronts (`/s/:slug`).

---

## 2. System Architecture & Personas

```mermaid
graph TD
    User(["Business User / Customer / Super Admin"]) -->|"HTTPS / PWA"| CDN["Firebase Hosting CDN (msikaflo.web.app)"]
    CDN --> ClientApp["React 19 Frontend PWA"]
    ClientApp <-->|"Local Persistence + IndexedDB"| OfflineEngine["syncQueueStore + mediaService"]
    ClientApp <-->|"Bearer ID Token"| SaaSWorker["saas-worker (Control Plane, Billing, Storefront, Cron)"]
    ClientApp <-->|"FIDO2 WebAuthn"| PasskeyWorker["passkey-worker (Cloudflare Worker + D1)"]
    ClientApp <-->|"Tenant-Isolated Listeners"| Firestore[("Firebase Firestore /tenants/{tenantId}/...")]
```

| Persona | Role / Claim | Access Scope & Goals |
|---|---|---|
| **Indelible Super Admin** | `isSuperAdmin: true` | Platform monitoring (`/admin`), external payment approvals, tenant activation/suspension, receiving account & package management. |
| **Business Owner / Admin** | `ADMIN` + `tenantId` | Full tenant configuration, staff creation, subscription billing (`/billing`), multi-branch analytics, and audit trails. |
| **Branch Manager** | `MANAGER` + `tenantId` | Inventory updates, stationery costing, expenses, employee logs, and order management. |
| **Cashier** | `CASHIER` + `tenantId` | Fast POS checkout, barcode lookup, receipt printing/sharing, and offline sale queuing. |
| **Retail Customer** | Public | Browses `/s/:slug` storefront without wholesale `costPrice` exposure and places WhatsApp/online orders. |

---

## 3. Functional Requirements Summary

- **`[REQ-SAAS-001]` Multi-Tenant Isolation:** Every tenant's business data shall live inside `/tenants/{tenantId}/...` enforced by `firestore.rules` and server-stamped `tenantId` claims.
- **`[REQ-SAAS-002]` Entitlements & Quotas:** Plan limits (`maxBranches`, `maxUsers`, `maxProducts`, `maxEmployees`) and modules (`creditsEnabled`, `payrollEnabled`, `stationeryEnabled`, `storefrontEnabled`, `passkeysEnabled`, `aiFinderEnabled`) shall enforce the tenant's active package.
- **`[REQ-SAAS-003]` External Payment Approval:** Renewals shall require external payment via Airtel Money, TNM Mpamba, NBS Bank, or National Bank and explicit Super Admin verification before extending subscription periods.
- **`[REQ-AUTH-001..003]` Auth & Passkeys:** Supports Firebase email/password, offline SHA-256 cached login, and tenant-scoped WebAuthn FIDO2 biometrics via `/v1/auth/options` and `/v1/auth/verify`.
- **`[REQ-POS-001..003]` Offline POS:** Queues sales offline via `syncQueueStore` + Firestore persistence and auto-syncs upon `online` connectivity recovery while enforcing the 7-day signed offline lease.
- **`[REQ-STORE-001..002]` Public Storefront:** Serves stripped catalog products via `GET /v1/storefront/:slug` (no `costPrice`) and records orders into `/tenants/{tenantId}/onlineOrders`.

---

## 4. Requirements Traceability Matrix (RTM)

| Requirement | Domain | Actual Implementation | Verification |
|---|---|---|---|
| `REQ-SAAS-001` | Tenant Isolation | `firestore.rules`, `frontend/src/lib/firebase.ts`, `frontend/src/lib/tenantContext.ts` | Rules tests & cross-tenant E2E |
| `REQ-SAAS-002` | Plan Quotas & Gating | `saas-worker/src/packages.ts`, `frontend/src/lib/entitlements.ts` | Entitlement checks & `TC-10` |
| `REQ-SAAS-003` | Billing & Super Admin | `saas-worker/src/payments.ts`, `frontend/src/pages/Billing.tsx`, `frontend/src/pages/admin/SuperAdminDashboard.tsx` | `saas-worker` tests + `TC-05` |
| `REQ-AUTH-001` | Password & Offline Auth | `frontend/src/store/authStore.ts`, `saas-worker/src/lease.ts` | `saas-worker` lease test |
| `REQ-AUTH-002` | WebAuthn Biometrics | `passkey-worker/src/index.ts`, `frontend/src/utils/passkeys.ts` | `passkey-worker` tests (7/7) |
| `REQ-POS-001` | Offline POS & Sync | `frontend/src/pages/POS.tsx`, `frontend/src/store/syncQueueStore.ts`, `frontend/src/hooks/useSyncEngine.ts` | `TC-08` |
| `REQ-INV-001` | Inventory & Media | `frontend/src/pages/Inventory.tsx`, `frontend/src/store/cartStore.ts`, `frontend/src/services/mediaService.ts` | `TC-09`, `TC-10` |
| `REQ-STORE-001` | Public Storefront | `saas-worker/src/index.ts` (`/v1/storefront/:slug`), `frontend/src/pages/Storefront.tsx` | Live HTTP & `TC-06` |
