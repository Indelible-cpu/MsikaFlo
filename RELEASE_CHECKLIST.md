# MsikaFlo Production Release & Rollback Runbook

Use this checklist before every deployment to `https://msikaflo.web.app` (`jefinvestment-e1fc1`) and Cloudflare Workers (`msikaflo-saas-api`, `msikaflo-passkeys`).

---

## 1. Pre-Release Automated Verification Gates

Run all verification checks locally (enforced automatically in `.github/workflows/firebase-deploy.yml`):

```powershell
# 1. SaaS Worker (typecheck + 38/38 security/transactional/licensing tests)
cd saas-worker
npm run typecheck
npm test

# 2. Passkey Worker (typecheck + 9/9 security/rate-limit tests)
cd ..\passkey-worker
npm run typecheck
npm test

# 3. Frontend unit regression tests + TypeScript + Production Vite PWA build
cd ..\saas-worker
npx tsx ..\frontend\src\utils\stockValidation.test.ts
npx tsx ..\frontend\src\utils\appSessionGuard.test.ts
npx tsx ..\frontend\src\utils\profitUtils.test.ts
cd ..\frontend
..\saas-worker\node_modules\.bin\tsx src/lib/entitlements.test.ts
npx tsc -b --noEmit
npx vite build
```

> **Note:** Also verify `firestore.rules` and `storage.rules` in the Firebase Emulator Suite (`firebase emulators:exec`) whenever rules are changed.

---

## 2. Backup & Recovery Prerequisite (Before Production Release)

1. Ensure an offline/GCS backup exists before modifying rules, indexes, or Worker contracts:
   - Export a recent tenant JSON backup from **Settings → Data Management → Export Backup** (v2 backup includes live store datasets + offline cache snapshot).
   - Capture Cloudflare D1 snapshot for `msikaflo-passkeys`:
     ```bash
     cd passkey-worker
     npx wrangler d1 export msikaflo-passkeys --remote --output=backup-passkeys.sql
     ```
2. On Blaze plan upgrades, enable daily `gcloud firestore export` to a versioned Cloud Storage bucket and test restoration into a **separate staging Firebase project** before running any migration.

---

## 3. Required Production Secrets Checklist

Verify secrets exist in Cloudflare Workers and GitHub Actions (never commit secrets or `service-account.json` to Git):
- **GitHub Actions Secrets:** `FIREBASE_SERVICE_ACCOUNT_JEFINVESTMENT`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SAAS_OFFLINE_LEASE_SECRET` (min 16 chars).
- **`saas-worker` Secrets:** `FIREBASE_SERVICE_ACCOUNT_JSON`, `OFFLINE_LEASE_SECRET`, `SUPER_ADMIN_EMAILS`, `ALLOWED_ORIGINS`.
- **`passkey-worker` Secrets:** `FIREBASE_SERVICE_ACCOUNT_JSON`, `SUPER_ADMIN_EMAILS`.

---

## 4. Staged Rollout Flow

1. Dispatch `.github/workflows/firebase-deploy.yml` with `target_env = staging` first to publish an isolated 7-day Firebase Hosting preview URL (`staging` channel).
2. Smoke-test staging preview with non-customer test tenant & Super Admin test flow:
   - Login, page refresh retention on `/admin`, retry UI when offline.
   - Multi-device sync, logo upload refresh across tabs, normal refresh without false `"Reload site?"` prompt.
   - Stock limit check (`5/5` allow, `5/6` reject, `0/1` reject, concurrent sale rejection `409`).
3. Merge / dispatch `production` release (`firebase deploy --only hosting,firestore:rules,firestore:indexes --project jefinvestment-e1fc1`).
   - Note on `storage.rules`: The `FIREBASE_SERVICE_ACCOUNT_JEFINVESTMENT` CI service account currently lacks `firebasestorage.buckets.list` IAM permission (`403 PERMISSION_DENIED`), so `storage.rules` must be published via Firebase Console → Storage → Rules (or after granting `Firebase Storage Admin` to the CI service account and adding `,storage` back to the deploy target). MsikaFlo uses Cloudflare R2 / Firestore `media` docs for runtime assets on Spark tier.
4. Post-deploy health verification:
   - Confirm `https://msikaflo-saas-api.dicksonpetroj1.workers.dev/health` returns `{"ok":true}`.
   - Confirm `https://msikaflo-passkeys.dicksonpetroj1.workers.dev/health` returns `{"ok":true}`.
   - Open `https://msikaflo.web.app` and verify PWA update transitions cleanly only after idle.

---

## 5. Emergency Rollback Procedures

1. **Frontend Hosting Rollback (~30s):**
   - Run `firebase hosting:rollback msikaflo --project jefinvestment-e1fc1` or rollback in Firebase Console → Hosting → Release History.
2. **Cloudflare Worker Rollback:**
   ```bash
   cd saas-worker && npx wrangler rollback
   cd ..\passkey-worker && npx wrangler rollback
   ```
3. **Firestore / Storage Rules Rollback:**
   ```bash
   git checkout <last-known-good-sha> -- firestore.rules storage.rules firestore.indexes.json
   firebase deploy --only firestore:rules,storage --project jefinvestment-e1fc1
   ```
