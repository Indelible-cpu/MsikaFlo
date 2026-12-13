# Disaster Recovery, Rollbacks & Incident Runbook
## MsikaFlo — Business Continuity & Incident Response Plan

**Document Reference:** DR-MSIKAFLO-2026-V3.0  
**Version:** 3.0.0  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** 13 December 2026

---

## 1. Outage Severity Classification Tiers

| Tier | Severity | Definition & Impact | Target Response (MTTD) | Target Recovery (MTTR) |
|---|---|---|---|---|
| **P1** | **Critical** | Complete POS/platform outage; login/sync blocked across tenants. | < 15 minutes | < 1 hour |
| **P2** | **Major** | Biometric passkeys offline (password login operational), billing worker degraded, or storefront unavailable. | < 30 minutes | < 3 hours |
| **P3** | **Moderate** | Single-module rendering issue, non-blocking notification delay, or receipt layout issue. | < 2 hours | < 12 hours |
| **P4** | **Minor** | Cosmetic styling or documentation issue. | < 8 hours | Next release cycle |

---

## 2. One-Click Firebase Hosting Rollback

1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`jefinvestment-e1fc1`**.
2. Go to **Hosting → Release History**.
3. Click `⋮` on the prior healthy version and select **Rollback** (propagates across global CDN within ~30 seconds).

Or via GitHub / CLI:
```bash
git revert <bad_commit_sha>
git push origin main   # Automatically rebuilds & redeploys saas-worker + Hosting + Rules
```

---

## 3. Worker & Database Continuity

1. **Offline POS Continuity:**
   - When Firestore or Workers are unreachable, terminals operate locally via Firestore `persistentLocalCache`, `syncQueueStore`, and the **7-day HMAC offline lease**.
   - Cashiers should **not** clear browser storage (`localStorage` / IndexedDB) while `Pending Syncs > 0`.
   - Upon reconnection, `useSyncEngine.ts` flushes pending transactions to `/tenants/{tenantId}/sales`.
2. **Cloudflare Worker Rollbacks (`saas-worker` / `passkey-worker`):**
   - Use **Cloudflare Dashboard → Workers & Pages → Deployments → Rollback** to revert instantly to any previous Worker version.
3. **Cloudflare D1 Recovery:**
   - Restore passkey tables via Cloudflare D1 Time Travel (`wrangler d1 time-travel restore msikaflo-passkeys ...`). Password login remains unaffected even if D1 is unavailable.
4. **Legacy Root Data Safety:**
   - During the SaaS migration on `jefinvestment-e1fc1`, legacy root collections were left intact offline/read-restricted alongside `/tenants/jef-investment/...`.

---

## 4. Security Incident & Secret Rotation Protocol

If a Firebase Service Account, Cloudflare token, or `OFFLINE_LEASE_SECRET` is ever exposed:
1. Revoke the compromised key in **Google Cloud IAM** or **Cloudflare Profile → API Tokens**.
2. Update GitHub Repository Secrets (`FIREBASE_SERVICE_ACCOUNT_JEFINVESTMENT`, `CLOUDFLARE_API_TOKEN`, `SAAS_OFFLINE_LEASE_SECRET`).
3. Re-run `.github/workflows/firebase-deploy.yml` (or push an empty commit) so Workers receive the rotated secrets immediately.

---

## 5. Root Cause Analysis (RCA) Post-Mortem Template

Publish an RCA within 48 hours of any P1/P2 incident covering: Incident Date/Duration, Severity, Services Impacted, Timeline (UTC+2), Root Cause, and Preventative Action Items with owners.
