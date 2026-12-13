# Changelog

All notable changes to **MsikaFlo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
