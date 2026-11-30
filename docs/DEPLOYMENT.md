# Production Deployment Operations Guide
## MsikaFlo — CI/CD Automation & CDN Infrastructure

**Document Reference:** DEP-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Developer:** Indelible Technologies  
**Target Environments:** Firebase Hosting CDN, Cloudflare Edge, Vercel Mirror  
**Date:** November 2026  

---

## 1. Deployment Architecture Overview

MsikaFlo employs an automated continuous integration and continuous deployment (CI/CD) pipeline backed by **GitHub Actions** and deployed to Google Cloud **Firebase Hosting** with global CDN edge delivery.

```mermaid
flowchart LR
    Developer[Developer Push to main] --> GH[GitHub Actions CI/CD Pipeline]
    GH --> Check[Typecheck & Lint]
    Check --> Build[Vite 6 Production Build]
    Build --> Firebase[Firebase Hosting Edge CDN]
    Build -.-> VercelMirror[Vercel Secondary Backup Mirror]
    GH --> EdgeWorker[Cloudflare Wrangler Passkey Worker]
```

---

## 2. GitHub Actions CI/CD Pipeline Configuration

Automated builds and deployments are governed by `.github/workflows/firebase-deploy.yml` (and `firebase-hosting-merge.yml`).

### 2.1 Workflow Pipeline Specification:
1. **Runner Environment:** Ubuntu 24.04 LTS (`ubuntu-latest`) configured with Node.js 24 LTS.
2. **Frontend Build:**
   - Injects production environment variables (`VITE_FIREBASE_*`, `VITE_PASSKEY_API_URL`, etc.).
   - Runs `npm install` and `npm run build` inside `frontend/`.
   - Generates production static assets and Workbox PWA service worker in `frontend/dist/`.
3. **Authentication:** Decodes the `FIREBASE_SERVICE_ACCOUNT` GCP secret and sets `GOOGLE_APPLICATION_CREDENTIALS`.
4. **Deploy Execution:** Executes `firebase deploy --only hosting` pinned to target `msikaflo` / `jefinvestment-e1fc1`.
5. **Security Rules Synchronization:** Automatically deploys `firestore.rules` and `storage.rules`.

---

## 3. GitHub Repository Secrets Reference

The following secrets must be populated under **Repository Settings → Secrets and variables → Actions**:

| Secret Key | Domain / Purpose | Example Value |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT_JEFINVESTMENT` | GCP Service Account JSON key | `{"type": "service_account", "project_id": ...}` |
| `CLOUDFLARE_API_TOKEN` | Edge Worker Deployment Token | `cf_tok_xxxxxxxxxxxxxxxxxxxxxxxx` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Organization Account ID | `4f8c9b2a1e0d3c5f7a6b8c9d0e1f2a3b` |
| `DATABASE_URL` | PostgreSQL Connection Pooler URL | `postgresql://user:pass@host/db?sslmode=require` |
| `JWT_SECRET` | Edge Token Signing Key | `64-character-hex-random-string` |

---

## 4. Manual Deployment via Firebase CLI

If deploying hotfixes directly from an authorized administrative workstation:

```bash
# 1. Build frontend artifacts
cd frontend
npm install
npm run build
cd ..

# 2. Authenticate with Firebase
firebase login

# 3. Test locally with Firebase Emulator
firebase emulators:start --only hosting

# 4. Deploy live to production
firebase deploy --only hosting --project jefinvestment-e1fc1
```

---

## 5. Vercel Secondary Deployment Mirror

For high-availability redundancy, MsikaFlo maintains configuration for zero-downtime failover to Vercel:
1. Connect the GitHub repository to Vercel.
2. Set Root Directory to `frontend`.
3. Framework Preset: **Vite**.
4. Configure mirrored environment variables identical to `.env.example`.
5. Production branch: `main` automatically triggers mirror preview and production builds.
