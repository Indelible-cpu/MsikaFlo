# Deployment Guide — GitHub Actions, Firebase Hosting & Cloudflare Workers

**MsikaFlo** deploys automatically on push to `main` via **GitHub Actions**, hosting the frontend PWA + Firestore Rules on **Firebase (`jefinvestment-e1fc1`)** and the control-plane & passkey APIs on **Cloudflare Workers Free Tier**.

> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **Repository:** [github.com/Indelible-cpu/MsikaFlo](https://github.com/Indelible-cpu/MsikaFlo)  
> **Production URL:** [https://msikaflo.web.app](https://msikaflo.web.app)  
> **Last updated:** 13 December 2026

---

## 1. Automated CI/CD Pipelines (GitHub Actions)

### Primary Production Pipeline (`.github/workflows/firebase-deploy.yml`)
Triggered on every push to `main`:
1. **Validate `saas-worker`:** Installs dependencies, runs `npm run typecheck` and `npm test` (6/6 tests).
2. **Deploy `saas-worker`:** Deploys `msikaflo-saas-api` to Cloudflare Workers Free Tier via `cloudflare/wrangler-action@v3` with secrets `FIREBASE_SERVICE_ACCOUNT_JSON` and `OFFLINE_LEASE_SECRET`.
3. **Build SaaS Frontend (`frontend/`):** Generates `.env.production.local` with `VITE_SAAS_ENABLED=true`, `VITE_SAAS_API_URL`, `VITE_PASSKEY_API_URL`, `VITE_DEFAULT_STORE_SLUG=jef-investment`, and Firebase client config, then runs `npm install && npm run build`.
4. **Deploy Firebase Hosting & Rules:** Uses `firebase-tools@15.34.0` to deploy `frontend/dist` and `firestore.rules` to project `jefinvestment-e1fc1`.

### Passkey Worker Pipeline (`.github/workflows/deploy-passkey-worker.yml`)
Triggered on pushes touching `passkey-worker/**`:
1. Validates dependencies, `npm run typecheck`, and `npm test` (7/7 tests).
2. Applies D1 migrations (`passkey-worker/migrations/*.sql`) when token permissions allow (`continue-on-error: true` — can also be executed in Cloudflare D1 Console).
3. Deploys `msikaflo-passkeys` via `wrangler deploy`.

---

## 2. GitHub Repository Secrets

Configure these under **GitHub → Settings → Secrets and variables → Actions**:

| Secret Name | Purpose |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_JEFINVESTMENT` | Service account JSON for `jefinvestment-e1fc1` (used by Hosting deploy & `saas-worker`) |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token for Workers deployments |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Account ID |
| `SAAS_OFFLINE_LEASE_SECRET` | Secret key signing 7-day offline subscription lease JWTs in `saas-worker` |
| `DATABASE_URL` / `JWT_SECRET` / `VITE_API_BASE_URL` | Legacy backend/Pages workflow secrets (if retained) |

---

## 3. Manual CLI Fallback

### Deploy Frontend Hosting & Strict Firestore Rules
```bash
npm --prefix frontend run build
firebase deploy --only hosting,firestore:rules --project jefinvestment-e1fc1
```

### Deploy Workers Manually
```bash
npm --prefix saas-worker run deploy
npm --prefix passkey-worker run deploy
```

> **Note:** On `firestore.rules` changes, if the CI service account lacks Cloud Datastore Owner role, publish [firestore.rules](file:///C:/MsikaFlo/firestore.rules) directly from **Firebase Console → Firestore Database → Rules** or via `firebase login` + `firebase deploy --only firestore:rules --project jefinvestment-e1fc1`.

---

## 4. Post-Deployment Verification Checklist

1. `GET https://msikaflo-saas-api.dicksonpetroj1.workers.dev/health` returns `200 {"ok":true}`.
2. `GET https://msikaflo-saas-api.dicksonpetroj1.workers.dev/v1/storefront/jef-investment` returns `200` with products and **without** `costPrice`.
3. `https://msikaflo.web.app` loads landing (`/welcome` for guests), `/s/jef-investment`, `/login`, `/admin` (Super Admin), and `/billing`.
4. Verify Workbox service worker updates cleanly and offline POS queuing resumes sync upon reconnection.
