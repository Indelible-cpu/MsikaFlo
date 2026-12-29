# MsikaFlo — Multi-Tenant SaaS Business Management & POS Platform

A production **Multi-Tenant SaaS** Enterprise Resource Planning (ERP), Point of Sale (POS), Inventory, Credit, HR/Payroll, Stationery Costing, and WhatsApp Storefront platform built and operated by **Indelible Technologies** on **Firebase Spark Free Tier** + **Cloudflare Workers Free Tier**.

> **Live Platform:** [https://msikaflo.web.app](https://msikaflo.web.app)  
> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **Jurisdiction:** Republic of Malawi  
> **Version:** 3.1.0 (Multi-Tenant Commercial SaaS Release)  
> **Last updated:** 29 December 2026

---

## 🌟 Key Platform Capabilities

### Multi-Tenant SaaS & Commercial Operations
- **Self-Service Business Onboarding (`/welcome`, `/register`):** Public landing page with 14-day free trial signup, package selection (**Basic**, **Professional**, **Enterprise**), and automatic isolated tenant provisioning (`/tenants/{tenantId}/...` + custom auth claims).
- **Strict Tenant Isolation:** Every business operates strictly inside `/tenants/{tenantId}/...` protected by [firestore.rules](file:///C:/MsikaFlo/firestore.rules) (`request.auth.token.tenantId == tenantId`).
- **Malawi External Payments, Lifetime Licence & Billing (`/billing`):** Supports Monthly subscriptions, Annual subscriptions, and one-time **Lifetime Hosted Licences** via **Airtel Money**, **TNM Mpamba**, **NBS Bank**, or **National Bank (NBM / Mo626)** with payment proof upload, mandatory scroll-gated Legal Acceptance, personalised post-approval notifications, and zero gateway fees.
- **Indelible Super Admin Console (`/admin`):** Platform dashboard to monitor MRR/tenant metrics, approve/reject external payment references atomically, grant/revoke Lifetime Licences with audit reasons, manage 7 immutable versioned legal policies, configure receiving billing accounts & packages, restore backups, and resolve support tickets.
- **Public Stripped Storefronts (`/s/:slug`, `/store`, `/shop`):** WhatsApp-integrated customer catalogs served via `saas-worker` (never exposing wholesale `costPrice`).

### Store Operations & Offline-First Modules
- **Offline-First Point of Sale (POS):** Works offline via Firestore `persistentLocalCache`, Zustand local state, and a **7-day HMAC-signed Offline Entitlement Lease** so expired/suspended tenants cannot bypass locks indefinitely offline.
- **Biometric & Passkey Authentication (WebAuthn / FIDO2):** Tenant-scoped hardware biometrics (Android Fingerprint, Windows Hello/PIN, Apple Touch ID/Face ID) backed by `msikaflo-passkeys` Cloudflare Worker + D1 SQLite.
- **Inventory & Zero-Egress Media:** SKU tracking, barcode scanning (`html5-qrcode`), OCR receipt/item capture (`tesseract.js`), and compressed WebP media stored inside tenant media docs + IndexedDB cache (`mediaService.ts`) with optional R2 support.
- **Stationery Costing, Credit, HR/Payroll & Multi-Branch:** Print/stationery raw-material deduction, customer credit ledgers, employee attendance/advances/payslips, and branch management (gated by package entitlements).
- **AI Visual Product Finder (Enterprise):** Client-side product image matching powered by `TensorFlow.js` + MobileNet.
- **Progressive Web App (PWA):** Workbox precaching (`55` core entries with lazy runtime AI/OCR caching + `/version.json` forced auto-update) + Firebase Cloud Messaging (FCM) push notifications and in-app Customer Notification Centre via `saas-worker`.

---

## 💳 Subscription Packages (MWK)

| Plan | Monthly | Annual (2 Months Free) | Limits | Key Unlocked Modules |
|---|---|---|---|---|
| **Basic** | MK 10,000 | MK 100,000 | 1 branch · 3 users · 300 products · 3 employees | POS, Inventory, Sales, Expenses, Offline Sync |
| **Professional** | MK 20,000 | MK 200,000 | 3 branches · 10 users · 2,000 products · 15 employees | + Credits, HR/Payroll, Stationery, Storefront, Passkeys, Push Alerts, Full Reports |
| **Enterprise** | MK 40,000 | MK 400,000 | 10 branches · 30 users · 25,000 products · 100 employees | + AI Visual Product Finder & Shop Map |

> **Free Trial:** 14 days (capped at 50 products during trial), followed by a 3-day trial grace window (5-day grace window on paid renewals).

---

## 🛠️ Technology Stack

- **Frontend PWA (`frontend/`):** React 19, TypeScript 5, Vite 6, Tailwind CSS 4 (`@tailwindcss/vite`), Zustand 5, React Router 7, Recharts, `html2canvas-pro`, Lucide Icons, Sonner
- **SaaS Control Plane (`saas-worker/`):** Cloudflare Worker + `jose` JWT signing, Firebase Admin REST bridge, daily subscription expiry Cron (`0 6 * * *`)
- **Passkey Microservice (`passkey-worker/`):** Cloudflare Worker + Cloudflare D1 SQLite (`PASSKEYS_DB`) + `@simplewebauthn/server`
- **Database, Auth & Hosting:** Firebase Authentication 12 (Custom Claims), Cloud Firestore (multi-tenant `/tenants/{tenantId}/...`), Firebase Hosting CDN, Firebase Cloud Messaging (FCM)
- **CI/CD:** GitHub Actions (`.github/workflows/firebase-deploy.yml` & `deploy-passkey-worker.yml`)

---

## 📚 Documentation Index

### 🏛️ Engineering & Technical Specifications (`docs/`)
- 📋 **[Software Requirements Specification (SRS)](docs/SRS.md)** — Functional requirements, SaaS personas, data dictionary, and architecture flows.
- 🏗️ **[System Architecture](docs/ARCHITECTURE.md)** — Multi-tenant control/data plane, React 19 PWA, Cloudflare Workers, and Firestore topology.
- 🗄️ **[Database Operations](docs/DATABASE.md)** — Multi-tenant Firestore `/tenants/{tenantId}/...` schema, control-plane collections, and Cloudflare D1 passkeys schema.
- 🔌 **[API Specification](docs/API.md)** — `saas-worker` & `passkey-worker` REST endpoints, Firebase ID Token auth, and schemas.
- 📂 **[Codebase Structure](docs/PROJECT_STRUCTURE.md)** — Walkthrough of `frontend/`, `saas-worker/`, `passkey-worker/`, and `.github/workflows/`.
- 🧪 **[QA & Testing Plan](docs/TESTING.md)** — Worker automated suites, TypeScript/Vite gates, and E2E functional checks.
- 🚀 **[Production Deployment](docs/DEPLOYMENT.md)** — GitHub Actions CI/CD pipelines for Firebase Hosting, Firestore Rules, `saas-worker`, and `passkey-worker`.
- 🛡️ **[Security Policy](docs/SECURITY.md)** — Tenant isolation rules, Super Admin controls, HMAC offline lease verification, and WebAuthn protections.
- 🔄 **[Disaster Recovery & Rollbacks](docs/DISASTER_RECOVERY.md)** — Outage tiers, Firebase Hosting release rollback, and offline sync recovery.
- 👥 **[Contributing Guide](docs/CONTRIBUTING.md)** — Git workflow, Conventional Commits, and PR checklist.
- 📖 **[Staff & Admin Operations](docs/ADMIN_GUIDE.md)** — Business Admin vs Indelible Super Admin operations runbook.

### 📜 Root Guides & References
- **[API & Realtime Data Architecture](API_DOCS.md)** · **[Database Schema](DATABASE_SCHEMA.md)** · **[Offline Sync](OFFLINE_SYNC.md)**
- **[Installation Guide](INSTALLATION.md)** · **[Deployment Guide](DEPLOYMENT.md)** · **[Backup & Recovery](BACKUP_RECOVERY.md)**
- **[User Manual](USER_MANUAL.md)** · **[Changelog](CHANGELOG.md)** · **[Security](SECURITY.md)** · **[License](LICENSE)** · **[Code of Conduct](CODE_OF_CONDUCT.md)**
- **[Biometric Passkey Worker](passkey-worker/README.md)** · **[Frontend Template Notes](frontend/README.md)**

---

## 📞 Contact & Support

Built and maintained by **Indelible Technologies**  
📧 [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)
