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
- **Cloudflare D1 Backups (Passkeys):** In addition to Cloudflare D1 point-in-time Time Travel snapshots (`wrangler d1 time-travel`), both [hourly-incremental-backup.yml](file:///c:/MsikaFlo/.github/workflows/hourly-incremental-backup.yml) and [daily-backup.yml](file:///c:/MsikaFlo/.github/workflows/daily-backup.yml) export the `msikaflo-passkeys` SQL database (`_passkeys_d1.sql.enc`), encrypt it with AES-256-GCM when `BACKUP_ENCRYPTION_KEY` is configured, and store it alongside tenant snapshots.

### Automated & Manual Tenant Backups (100% Free-Tier Architecture)
Because Firebase's built-in `gcloud firestore export` and Point-in-Time Recovery (PITR) require the paid Blaze billing plan, MsikaFlo implements a Spark-Free + Cloudflare-Free + GitHub-Actions-Free backup pipeline:
- **Hourly Incremental Tenant Backups (`.github/workflows/hourly-incremental-backup.yml`):** Exports documents modified since the last checkpoint every hour (`:15`) for a target **RPO of <= 1 hour** (`platformConfig/lastIncrementalBackup`).
- **Nightly Full Pre-Midnight Backups (`.github/workflows/daily-backup.yml`):** Captures complete multi-tenant and control-plane snapshots at `23:35 CAT` with `23:52 CAT` catch-up, SHA-256 manifest checksums, and **90-day retention**.
- **AES-256-GCM Encryption at Rest:** When `BACKUP_ENCRYPTION_KEY` is configured, backups are encrypted with AES-256-GCM (`msikaflo-enc-v1` + 12-byte random IV + GCM tag) before storage.
- **100% Free-Tier Media Proxy Removed:** Media images are stored natively as compressed lazy-loaded documents in `/tenants/{tenantId}/media/{assetId}` + local IndexedDB cache (`msikaflo-media-cache`).
- **Monthly Restoration Drill (`.github/workflows/monthly-restore-test.yml` & `npm run verify-backup`):** Automatically validates encryption/decryption round-trips, SHA-256 checksums, snapshot schemas, and non-destructive restore dry-runs on the 1st of every month.
- **Backup Overdue & Failure Alerts:** Failures across daily, hourly incremental, and monthly restore drill workflows trigger Resend email alerts (with queued retries in `securityAlertQueue`) and log `CRITICAL` incidents into `securityIncidents`.
- **Target Recovery Objectives (Targets, Not Guarantees):**
  - **RPO:** Target <= 1 hour via hourly incremental workflow (up to 24 hours on nightly schedule alone, subject to GitHub Actions scheduling jitter and Spark 50K daily read quota).
  - **RTO:** Target <= 4 hours (restore via `CONFIRM_RESTORE=yes npm run restore-backup -- <file> --apply` or Super Admin Backup Restore modal).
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

- **Self-Service Email Reset:** Users tap **Forgot password?** on `/login`, which routes through `POST /v1/auth/request-password-reset` on `saas-worker` (sending the branded MsikaFlo reset email via Resend with automatic Firebase Auth email fallback and anti-enumeration protection).
- **Tenant Admin Staff Reset:** Tenant Admins can reset a staff user's password directly in **Settings → User Management** (backed by `POST /v1/tenant/users/:uid/reset-password` in `saas-worker`) or approve submitted `/change-password` requests.
- **Biometric Recovery:** If a phone/laptop is lost, Admins or the user can revoke the old device credential under **Settings → Security (`DELETE /v1/credentials/:id`)** and sign in with email/password.

---

## 4. Frontend Hosting Rollback

If a bad frontend release reaches `https://msikaflo.web.app`:
1. Open **Firebase Console → `jefinvestment-e1fc1` → Hosting → Release History**.
2. Click `⋮` on the last known good release and select **Rollback** (takes effect globally in ~30 seconds).
3. For Git-level rollback, revert the offending commit on `main` and let `.github/workflows/firebase-deploy.yml` redeploy cleanly.
