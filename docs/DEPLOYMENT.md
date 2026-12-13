# Production Deployment Operations Guide
## MsikaFlo — CI/CD Automation, Firebase Hosting & Cloudflare Workers

**Document Reference:** DEP-MSIKAFLO-2026-V3.0  
**Version:** 3.0.0  
**Developer:** Indelible Technologies  
**Target Environments:** Firebase Hosting (`jefinvestment-e1fc1`), Cloudflare Workers (`saas-worker` & `passkey-worker`)  
**Date:** 13 December 2026

---

## 1. Deployment Architecture Overview

```mermaid
flowchart LR
    Developer["Push to main"] --> GH["GitHub Actions CI/CD"]
    GH --> WorkerCheck["saas-worker: typecheck + 6 tests"]
    WorkerCheck --> DeploySaaS["Deploy saas-worker (Cloudflare)"]
    DeploySaaS --> BuildFE["Vite 6 + SaaS Frontend Build"]
    BuildFE --> Firebase["Firebase Hosting + Firestore Rules (jefinvestment-e1fc1)"]
    GH -->|passkey-worker/**| PasskeyCheck["passkey-worker: typecheck + 7 tests"]
    PasskeyCheck --> DeployPasskey["Deploy passkey-worker (Cloudflare)"]
```

---

## 2. GitHub Actions CI/CD Pipelines

### 2.1 Primary Pipeline (`.github/workflows/firebase-deploy.yml`)
1. Runs on every push to `main` on `ubuntu-latest` with Node.js 24.
2. Runs `npm run typecheck` and `npm test` inside `saas-worker/`.
3. Deploys `saas-worker` via `cloudflare/wrangler-action@v3` with secrets `FIREBASE_SERVICE_ACCOUNT_JSON` and `OFFLINE_LEASE_SECRET`.
4. Writes `.env.production.local` in `frontend/` (`VITE_SAAS_ENABLED=true`, `VITE_SAAS_API_URL`, `VITE_PASSKEY_API_URL`, `VITE_DEFAULT_STORE_SLUG=jef-investment`, and `VITE_FIREBASE_*`), runs `npm install && npm run build`.
5. Deploys `frontend/dist` and `firestore.rules` to `jefinvestment-e1fc1` via `firebase-tools@15.34.0`.

### 2.2 Passkey Worker Pipeline (`.github/workflows/deploy-passkey-worker.yml`)
Runs automatically on changes inside `passkey-worker/**`: validates TypeScript + 7 tests, runs D1 migrations (when `Account.D1` permission is attached to token), and deploys `msikaflo-passkeys`.

---

## 3. GitHub Repository Secrets Reference

| Secret Key | Purpose |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_JEFINVESTMENT` | Service account JSON for `jefinvestment-e1fc1` (Hosting/Rules deploy + `saas-worker` Admin access) |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token for Workers deployment |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Account ID |
| `SAAS_OFFLINE_LEASE_SECRET` | Random secret signing 7-day offline lease JWTs in `saas-worker` |
| `DATABASE_URL` / `JWT_SECRET` / `VITE_API_BASE_URL` | Legacy workflow secrets retained for compatibility |

---

## 4. Manual CLI Fallback

```bash
# Build & deploy frontend + strict multi-tenant Firestore rules
npm --prefix frontend run build
firebase deploy --only hosting,firestore:rules --project jefinvestment-e1fc1

# Deploy Cloudflare Workers manually
npm --prefix saas-worker run deploy
npm --prefix passkey-worker run deploy
```

> **Windows IPv6 Note:** If Node CLI tools experience TLS timeouts on Windows IPv6 networks, run Node with `--dns-result-order=ipv4first` or an IPv4 socket wrapper.
