# Codebase & Project Filesystem Structure
## MsikaFlo — Guided Walkthrough of Directories & Modules

**Document Reference:** STR-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Developer:** Indelible Technologies  
**Date:** November 2026  

---

## 1. Top-Level Repository Overview

```
c:\MsikaFlo\
├── .github/                 # GitHub Actions CI/CD workflows and automation scripts
├── docs/                    # Standardized technical and operational documentation
├── frontend/                # Client Progressive Web App (React 19 + TypeScript + Vite)
├── passkey-worker/          # Cloudflare Edge Worker for FIDO2/WebAuthn biometrics
├── .env.example             # Clean environment variable template
├── .firebaserc              # Firebase project and hosting target aliases
├── firebase.json            # Firebase Hosting rewrites, headers, and rules mapping
├── firestore.indexes.json   # Composite index definitions for Firestore queries
├── firestore.rules          # Security rules governing collection reads and writes
├── storage.rules            # Firebase Storage security policies for user uploads
├── CHANGELOG.md             # Semantic version history (Keep a Changelog standard)
├── LICENSE                  # Enterprise proprietary software license agreement
├── package.json             # Workspace-level package manifest
└── README.md                # Primary repository gateway and quickstart
```

---

## 2. `.github/workflows/` — Automation & CI/CD Pipelines

- `firebase-deploy.yml`: Primary automated pipeline deploying `frontend/dist/` to Firebase Hosting on merge to `main`.
- `passkey-feature-check.yml`: Automated testing and linting of the Cloudflare passkey worker.
- `deploy-backend.yml`: Automated Cloudflare Wrangler deployment pipeline for backend microservices.
- `run-migration.yml`: Automated Prisma schema push and database seeding runner.

---

## 3. `docs/` — Engineering & Operational Documentation

- [docs/SRS.md](file:///C:/MsikaFlo/docs/SRS.md): ISO/IEC/IEEE 29148 & IEEE 830 functional requirements, personas, data dictionary, and RTM.
- [docs/ADMIN_GUIDE.md](file:///C:/MsikaFlo/docs/ADMIN_GUIDE.md): Operations manual for internal staff, order processing, and newsletter dispatches.
- [docs/TESTING.md](file:///C:/MsikaFlo/docs/TESTING.md): 10 end-to-end test cases and Lighthouse performance targets.
- [docs/DATABASE.md](file:///C:/MsikaFlo/docs/DATABASE.md): PostgreSQL/Prisma connection pooling, models, migrations, and Firestore collections.
- [docs/DISASTER_RECOVERY.md](file:///C:/MsikaFlo/docs/DISASTER_RECOVERY.md): Severity tiers, rollback procedures, failover, and RCA templates.
- [docs/ARCHITECTURE.md](file:///C:/MsikaFlo/docs/ARCHITECTURE.md): System technical blueprint, component hierarchy, and PWA design.
- [docs/DEPLOYMENT.md](file:///C:/MsikaFlo/docs/DEPLOYMENT.md): Step-by-step operations guide for Firebase Hosting and Vercel mirror.
- [docs/API.md](file:///C:/MsikaFlo/docs/API.md): REST endpoints, edge handlers, Bearer token security, and cURL examples.
- [docs/PROJECT_STRUCTURE.md](file:///C:/MsikaFlo/docs/PROJECT_STRUCTURE.md): Filesystem directory guide across all subsystems.
- [docs/CONTRIBUTING.md](file:///C:/MsikaFlo/docs/CONTRIBUTING.md): Branching strategy, Conventional Commits, and PR review workflow.
- [docs/SECURITY.md](file:///C:/MsikaFlo/docs/SECURITY.md): Vulnerability disclosure, credential hygiene, and parameterized protection.

---

## 4. `frontend/` — Client Progressive Web App

```
frontend/
├── public/                  # Static static assets copied directly to dist/
│   ├── favicon.ico          # Application favicon
│   ├── icons/               # PWA maskable icons (192x192, 512x512)
│   └── background.webp      # Cosmic background asset preloaded in <head>
├── src/
│   ├── components/          # Reusable React UI presentation components
│   │   ├── Navigation.tsx   # Responsive desktop rail and mobile drawer
│   │   ├── Header.tsx       # Live status, branch selector, and user avatar
│   │   ├── ReceiptPrinter.tsx # Thermal canvas layout for receipt generation
│   │   └── ProtectedRoute.tsx # Multi-role access control gateway
│   ├── context/             # Global dependency injection providers (Auth, Theme)
│   ├── hooks/               # Custom hardware and network hooks (useNetwork, useBarcode)
│   ├── pages/               # Top-level view controllers
│   │   ├── POS.tsx          # Point of Sale high-speed cash register
│   │   ├── Dashboard.tsx    # Live KPI revenue and sales analytics
│   │   ├── Inventory.tsx    # Stock ledger and SKU catalog
│   │   ├── Stationery.tsx   # Print manufacturing costing formulas
│   │   ├── Storefront.tsx   # Public customer storefront with WhatsApp checkout
│   │   ├── Employees.tsx    # HR attendance and payroll advance ledger
│   │   ├── Expenses.tsx     # OPEX cash outflow register
│   │   └── Settings.tsx     # Hardware and biometric passkey management
│   ├── services/            # Infrastructure bridges (Firebase, IndexedDB, WebAuthn)
│   ├── stores/              # Zustand 5 persistent state stores
│   ├── index.css            # Tailwind CSS v4 styling rules and custom variables
│   └── main.tsx             # Root React 19 entrypoint mounting to DOM
├── index.html               # Main HTML entrypoint with preconnect hints
├── package.json             # Frontend dependency manifest
├── tsconfig.json            # Strict TypeScript compiler options
└── vite.config.ts           # Vite 6 configuration + Workbox PWA plugin
```

---

## 5. `passkey-worker/` — Cloudflare Edge Biometrics

```
passkey-worker/
├── migrations/              # Cloudflare D1 SQL schema migrations
│   └── 0001_create_passkeys.sql # Passkey credentials and challenge storage
├── src/
│   └── index.ts             # WebAuthn assertion/attestation verification engine
├── wrangler.jsonc           # Cloudflare Worker configuration and D1 database binding
└── package.json             # Worker dependencies (@simplewebauthn/server, etc.)
```
