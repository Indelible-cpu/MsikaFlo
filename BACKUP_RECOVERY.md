# Backup & Disaster Recovery Guide

This document outlines backup strategies, local offline recovery, and restoration procedures for **MsikaFlo** on its Spark Free Tier + Cloudflare Free Tier architecture.

> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **Jurisdiction:** Republic of Malawi  
> **Version:** 3.1.0  
> **Last updated:** 29 December 2026

---

## 1. Cloud Data Protection & Backups

- **Firestore Multi-Region Replication:** Google Cloud Firestore replicates business documents under `/tenants/{tenantId}/...` across Google data centers automatically.
- **Non-Destructive Legacy Backup:** During the SaaS cutover on `jefinvestment-e1fc1`, legacy root collections were retained untouched while migrating JEF Investment records into `/tenants/jef-investment/...`.
- **Cloudflare D1 Backups (Passkeys):** Cloudflare D1 supports point-in-time Time Travel snapshots (`wrangler d1 time-travel`) and SQL export for the `msikaflo-passkeys` database.

### Automated & Manual Tenant JSON Backup (Free-Tier Compatible)
Because managed `gcloud firestore export` requires a Cloud Storage bucket on the Blaze billing plan, Spark Free Tier backups are captured automatically and manually:
- **Nightly Automated Tenant Backups (`.github/workflows/daily-tenant-backup.yml`):** Captures full tenant snapshots daily pre-midnight (`23:35 CAT`).
- **UI JSON Backup Export & Cloud Restore:** Tenant Admins (`Settings → Data Management`) and Super Admins (`/admin`) can export JSON backups and upload/restore them safely (`/v1/tenant/restore-backup` and `/v1/admin/tenants/restore-backup`).
- **In-App CSV/Catalog Exports:** Tenant Admins can export Sales CSV (`Reports`), Product Catalog (`Inventory`), Employee directories (`HR`), and Payslip PDFs anytime.

---

## 2. Local Offline Cache Recovery

If a POS device loses internet while holding queued offline sales:
1. **Do NOT clear browser cache, `localStorage`, or IndexedDB (`msikaflo-media-v1` / Firestore persistence).**
2. Keep the terminal powered and reconnect to Wi-Fi / mobile data.
3. `useSyncEngine.ts` detects connectivity restoration and automatically flushes queued transactions from `syncQueueStore` into `/tenants/{tenantId}/sales`.
4. Confirm the **Pending Syncs** indicator in the header returns to `0`.

---

## 3. Account & Credential Recovery

- **Self-Service Email Reset:** Users tap **Forgot password?** on `/login` (`sendPasswordResetEmail`).
- **Tenant Admin Staff Reset:** Tenant Admins can reset a staff user's password directly in **Settings → User Management** (backed by `POST /v1/tenant/users/:uid/reset-password` in `saas-worker`) or approve submitted `/change-password` requests.
- **Biometric Recovery:** If a phone/laptop is lost, Admins or the user can revoke the old device credential under **Settings → Security (`DELETE /v1/credentials/:id`)** and sign in with email/password.

---

## 4. Frontend Hosting Rollback

If a bad frontend release reaches `https://msikaflo.web.app`:
1. Open **Firebase Console → `jefinvestment-e1fc1` → Hosting → Release History**.
2. Click `⋮` on the last known good release and select **Rollback** (takes effect globally in ~30 seconds).
3. For Git-level rollback, revert the offending commit on `main` and let `.github/workflows/firebase-deploy.yml` redeploy cleanly.
