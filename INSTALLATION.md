# Installation & Development Guide

This document covers local setup, environment configuration, and development commands for **MsikaFlo** (Frontend PWA + SaaS Worker + Passkey Worker).

> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **Repository:** [github.com/Indelible-cpu/MsikaFlo](https://github.com/Indelible-cpu/MsikaFlo)  
> **Last updated:** 13 December 2026

---

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| **Node.js** | 24.x (LTS) | CI/CD pipeline (`firebase-deploy.yml`) uses Node 24 |
| **npm** | 10.x+ | Bundled with Node |
| **Firebase CLI** | `15.34.0` | Only needed for manual Hosting / Firestore Rules deploys |
| **Wrangler CLI** | `3.x` | Installed inside `saas-worker` & `passkey-worker` devDependencies |
| **Git** | Any recent | Version control |

---

## 1. Clone the Repository

```bash
git clone https://github.com/Indelible-cpu/MsikaFlo.git
cd MsikaFlo
```

---

## 2. Install Dependencies

Install each subsystem independently:

```bash
npm --prefix frontend install
npm --prefix saas-worker install
npm --prefix passkey-worker install
```

---

## 3. Configure Environment Variables (`frontend/.env.local`)

Copy `frontend/.env.example` to `frontend/.env.local` and populate your Firebase project values:

```env
VITE_SAAS_ENABLED=true
VITE_SAAS_API_URL=https://msikaflo-saas-api.dicksonpetroj1.workers.dev
VITE_PASSKEY_API_URL=https://msikaflo-passkeys.dicksonpetroj1.workers.dev
VITE_DEFAULT_STORE_SLUG=jef-investment

VITE_FIREBASE_API_KEY=your_api_key
VITE_FIREBASE_AUTH_DOMAIN=jefinvestment-e1fc1.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=jefinvestment-e1fc1
VITE_FIREBASE_STORAGE_BUCKET=jefinvestment-e1fc1.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
VITE_FIREBASE_MEASUREMENT_ID=your_measurement_id
```

> **Never commit `.env.local` or Firebase Admin SDK `.json` keys to Git.**

---

## 4. Run Local Development & Checks

### Frontend PWA
```bash
npm --prefix frontend run dev      # http://localhost:5173
npm --prefix frontend run build    # TypeScript check (tsc -b) + Vite production build
```

### SaaS Control-Plane Worker (`saas-worker`)
```bash
npm --prefix saas-worker run typecheck
npm --prefix saas-worker test
npm --prefix saas-worker run dev   # Local Wrangler dev server
```

### Biometric Passkey Worker (`passkey-worker`)
```bash
npm --prefix passkey-worker run typecheck
npm --prefix passkey-worker test
npm --prefix passkey-worker run dev
```

---

## 5. Platform Bootstrap & Legacy Migration Scripts (`saas-worker/scripts/`)

For initializing default subscription packages or granting Super Admin claims on a project:

```bash
# Seed packages/{basic,professional,enterprise}, assign Super Admin claim, update billing accounts
node saas-worker/scripts/bootstrap-platform.mjs --service-account path/to/service-account.json --super-admin indelibletechnologiesmw@gmail.com

# Copy legacy root collections non-destructively into /tenants/<tenantId>/...
node saas-worker/scripts/migrate-legacy-to-tenant.mjs --service-account path/to/service-account.json --tenant-id jef-investment --apply
```
