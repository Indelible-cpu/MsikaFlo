# Changelog

All notable changes to the **MsikaFlo** Business Management System will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [2.5.1] - 2026-11-30

### Added
- **Licensing & Governance:** Formal proprietary software license agreement under Indelible Technologies and Malawian jurisdiction (`LICENSE`).
- **Standardized Configuration:** Root `.env.example` template covering Firebase, Cloudflare Workers, PostgreSQL/Prisma variables, and SMTP parameters.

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
- **PWA Service Worker:** Upgraded Workbox caching rules to precache 57 critical offline bundles (~5 MB footprint).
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
- **Offline-First Point of Sale (POS):** IndexedDB local transaction queue with automated sync on reconnection.
- **HR & Staff Operations:** Attendance logging (`PRESENT`, `ABSENT`, `LEAVE`), salary advance registers, and emergency contacts.
- **Expense & Margin Tracking:** Real-time net margin analytics, expense categorization, and customer credit ledger.
