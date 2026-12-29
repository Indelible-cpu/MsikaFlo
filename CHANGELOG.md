# Changelog

All notable changes to **MsikaFlo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [3.1.0] - 2026-12-29

### Added
- **Lifetime Hosted SaaS Licence:** Businesses can subscribe Monthly, Annually, or purchase a one-time **Lifetime Licence** hosted on MsikaFlo with configurable pricing/instructions (`PUT /v1/admin/lifetime-config`), atomic Super Admin approval, global transaction-reference deduplication, exclusion from ordinary recurring expiry jobs, manual grant/revoke audit controls, and seamless existing trial-to-lifetime upgrades preserving all business records and staff accounts.
- **Legal & Compliance Module:** Maintains all legal policies (`TERMS_OF_SERVICE`, `PRIVACY_POLICY`, `SUBSCRIPTION_BILLING_POLICY`, `REFUND_CANCELLATION_POLICY`, `LIFETIME_LICENCE_AGREEMENT`, plus supplemental policies) with dedicated public routes (`/terms`, `/privacy`, `/subscription-billing-policy`, `/refund-cancellation-policy`, `/lifetime-licence`, `/legal/:docId`), draft/review/published states, immutable historical snapshots (`legalDocuments/{docKey}/versions`), contextual acceptance gates (Terms of Service contractual acceptance + separate Privacy Policy notice at `/register`; Subscription/Refund/Lifetime policies at `/billing`), backend SHA-256 consent validation (`/v1/legal/accept`), and Super Admin publishing/re-acceptance tracking.
- **Customer Notification Centre & Congratulatory Flow:** Tenant-scoped notifications (`/tenants/{tenantId}/notifications`), in-app Notification Centre badges/drawers, and personalised post-approval congratulatory confirmation banners/modals (`ActivationCelebrationModal`) tailored strictly to Monthly, Annual, or Lifetime activation.
- **Two-Stage Trash, JSON Backup Upload & Cloud Restore:** Added soft-delete trash/restore, automated daily pre-midnight (`23:35 CAT`) tenant backup workflow, and JSON backup export/restore endpoints (`/v1/tenant/export`, `/v1/tenant/restore-backup`, `/v1/admin/tenants/restore-backup`).
- **Category & Hardware Options:** Added **`Electronics & Accessories`** across Inventory product categories, POS filtering, and tenant registration.

### Changed & Fixed
- **Settings, Shop Reset & Layout Cleanup:** Added global **Services** toggle in Settings controlling visibility across POS, Inventory, Dashboard, and Storefront; removed redundant Theme/Updates buttons in Settings, POS "Other Sale" button, and Dashboard "Others Income" card; strengthened Settings data reset (`/v1/tenant/reset-data`) to clear all inventory, movements, product media, sales, credits, offline queues, and IndexedDB persistence; unified `/terms` and `/privacy` footer pages with the live worker docs and updated app views + legal docs to edge-to-edge layouts.
- **Mobile & PWA Reliability:** Fixed iOS safe-area header spacing overlap, centered and reordered the `/register` card footer, moved heavy AI/OCR chunks to runtime caching (`55` core precache entries, `~3.56 MB`), added `/version.json` (`NetworkOnly`, no-cache) polling (`90s` + resume/focus) with automatic precache reset on stalled mobile updates, and expanded worker test coverage (`saas-worker` **38/38**, `passkey-worker` **9/9**).

---

## [3.0.1] - 2026-12-16

### Added & Fixed
- **Transactional Sales & Inventory Safeguards:** Added atomic server-side sale creation/reversal (`/v1/tenant/sales`), stock restocking (`/v1/tenant/inventory/restock`), and MRA monthly/annual tax ledger support (`mraPayments`).
- **Registration Security & Mobile Stability:** Added password visibility toggles, honeypot/RECAPTCHA registration checks, billing account persistence fixes, and mobile `ErrorBoundary` / advance payment history fixes.

---

## [3.0.0] - 2026-12-13

### Added
- **Multi-Tenant Free-Tier SaaS Architecture:** Path-isolated tenant data under `/tenants/{tenantId}/...` running cleanly on Firebase Spark Free Tier + Cloudflare Workers Free Tier (`saas-worker`).
- **Self-Service Onboarding & Entitlements:** Added public landing (`/welcome`), tenant signup & 14-day free trial provisioning (`/register`), and feature/quota gating (`Basic`, `Professional`, `Enterprise`) via `entitlements.ts`.
- **External Malawi Payment Billing (`/billing`) & Super Admin (`/admin`):** Supports **Airtel Money**, **TNM Mpamba**, **NBS Bank**, and **National Bank (NBM / Mo626)** with reference submission, Super Admin verification, tenant suspension/extension, package management, and support tickets.
- **7-Day HMAC Offline Lease & Daily Expiry Cron:** Signed `/v1/tenant/lease` tokens enforce subscription expiry offline without blocking offline POS resilience.
- **Zero-Egress Tenant Media Service:** Client-side WebP compression stored in `/tenants/{tenantId}/media` + IndexedDB (`mediaService.ts`) to avoid Firebase Storage Blaze egress costs.
- **Tenant-Scoped Passkey Worker (`passkey-worker`):** Multi-tenant Cloudflare D1 `tenant_id` scoping and `DEFAULT_TENANT_ID` fallback via `deploy-passkey-worker.yml`.
- **Public Stripped Storefront Endpoints:** `/v1/storefront/:slug` serves public products without wholesale `costPrice`.

### Changed
- **Strict Multi-Tenant `firestore.rules`:** Closed legacy root collections after migrating JEF Investment as Tenant #1 (`jef-investment`) on `jefinvestment-e1fc1`.
- **Repository Cleanup:** Removed unused staging/cutover rule duplicates, dead starter assets, tracked build zips/dev-dist artifacts, `@tanstack/react-query` wrapper, unused `html2canvas` duplicate, and root `pg`/`bcryptjs` dependencies.

---

## [2.5.1] - 2026-11-30

### Added
- **Licensing & Governance:** Formal proprietary software license agreement under Indelible Technologies and Malawian jurisdiction (`LICENSE`).
- **Standardized Configuration:** `.env.example` template covering Firebase and Cloudflare Worker variables.

### Changed
- **Biometric Authentication UI:** Simplified login screen biometric prompt to "Sign in with Biometrics" with unified fingerprint and passkey terminology.
- **Navigation Polish:** Refined sidebar navigation label from "POS Terminal" to "POS" for enhanced mobile readability.
- **Version Bump:** Cleaned login page header and updated system release tag to v2.5.1.

---

## [2.5.0] - 2026-10-31

### Added
- **FIDO2 / WebAuthn Biometric & Passkey Support:** Enterprise hardware biometric authentication (Windows Hello, Android Fingerprint, iOS Touch ID/Face ID) backed by dedicated Cloudflare D1 Edge Worker (`passkey-worker`).
- **Cosmic Cinematic Theme:** Dark aesthetic login screen with transparent status bar integration for Progressive Web App (PWA) containers.
- **AI Product Finder:** Visual search integration using TensorFlow.js and MobileNet for camera-based SKU recognition.
- **Self-Service Password Reset:** Firebase-powered password recovery flow and administrative override panel.

### Changed
- **PWA Service Worker:** Upgraded Workbox caching rules to precache offline bundles (~5 MB footprint).
- **Session Persistence:** Configured `browserLocalPersistence` for Remember Me and strict `browserSessionPersistence` with input sanitization when disabled.

---

## [2.4.0] - 2026-08-15

### Added
- **Stationery & Print Shop Module:** Material costing calculations (labor, electricity, overheads) with automated deduction of raw stock items.
- **Multi-Branch Management:** Unified branch switching and multi-location inventory segregation.
- **Online Storefront (WhatsApp Commerce):** Public catalog at `/store` and `/shop` with direct WhatsApp cart dispatch.
- **Audit Logging System:** Event tracking for financial adjustments, inventory revaluations, and permission changes.

### Changed
- **Cloud Architecture Migration:** Streamlined backend from legacy standalone server to Firebase Hosting + Firestore offline-enabled persistence cache + Cloudflare edge functions.

---

## [2.0.0] - 2026-08-01

### Added
- **Offline-First Point of Sale (POS):** Local transaction queue with automated sync on reconnection.
- **HR & Staff Operations:** Attendance logging (`PRESENT`, `ABSENT`, `LEAVE`), salary advance registers, and emergency contacts.
- **Expense & Margin Tracking:** Real-time net margin analytics, expense categorization, and customer credit ledger.
