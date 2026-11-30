# Disaster Recovery, Rollbacks & Incident Runbook
## MsikaFlo — Business Continuity & Incident Response Plan

**Document Reference:** DR-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** November 2026  

---

## 1. Outage Severity Classification Tiers

Incidents impacting MsikaFlo operations are classified into four severity tiers:

| Tier | Severity | Definition & Impact | Target Response (MTTD) | Target Recovery (MTTR) |
|---|---|---|---|---|
| **P1** | **Critical** | Complete point-of-sale outage; all terminals unable to record transactions or sync; total data unavailability. | < 15 minutes | < 1 hour |
| **P2** | **Major** | Severe degradation; biometric authentication offline (password fallback active); storefront inaccessible; one branch disconnected. | < 30 minutes | < 3 hours |
| **P3** | **Moderate** | Non-critical service failure; EOD reporting delay; email/SMTP dispatch failure; print receipt layout defect. | < 2 hours | < 12 hours |
| **P4** | **Minor** | Cosmetic UI defect; minor localization typo; non-blocking performance hiccup. | < 8 hours | Next release cycle |

---

## 2. One-Click Firebase Hosting Release Rollback

If a newly deployed frontend release introduces a breaking defect or UI freeze, roll back immediately to the previous healthy release:

### 2.1 Web Console Rollback
1. Open the [Firebase Console](https://console.firebase.google.com/).
2. Select project: **`jefinvestment-e1fc1`** (or target hosting project).
3. In the left navigation, click **Build → Hosting**.
4. Scroll to **Release History**.
5. Locate the prior stable version (tagged with date and commit hash).
6. Click the three dots (`⋮`) on that version row and select **Rollback**.
7. Confirm the rollback. The previous production bundle is immediately re-routed across global CDN edge nodes within 30 seconds.

### 2.2 CLI Rollback Procedure
If console access is constrained, use the Firebase CLI from an authenticated workstation:

```bash
# List recent hosting releases
firebase hosting:channel:list

# Re-deploy specific historical commit or dist folder
firebase deploy --only hosting
```

---

## 3. Database Failover & Offline Continuity

MsikaFlo's offline-first architecture guarantees that retail terminals can continue operating during complete cloud database outages:

1. **Automatic Offline Shielding:**
   - When Firestore or edge workers become unreachable, terminals automatically switch to local IndexedDB (`idb`).
   - Sales are processed normally and given offline invoice sequence numbers.
   - Cashiers must continue operating without refreshing or clearing browser storage.
2. **Cloud Database Restoration:**
   - Once cloud services recover, the background sync engine detects the network event and flushes queued transactions in timestamp order.
   - If a primary database cluster experiences corruption, restore from the latest snapshot using `pg_restore` (see [docs/DATABASE.md](file:///C:/MsikaFlo/docs/DATABASE.md)).

---

## 4. SMTP & Notification Recovery

If EOD reporting emails or automated client notifications fail:
1. Verify SMTP credentials in environment secrets:
   - Check `SMTP_HOST` (e.g. `smtp.gmail.com`) and `SMTP_PORT` (587).
   - Ensure the Google Workspace App Password has not expired or been revoked.
2. In the event of an extended SMTP outage, switch the mail routing adapter to direct WhatsApp API dispatches or queue notifications in Firestore collection `pending_notifications`.

---

## 5. Security Incident & Secret Rotation Protocol

If credentials (Firebase Service Account, Cloudflare API tokens, or Database Passwords) are compromised:

```bash
# 1. Immediately revoke compromised token in provider console (GCP / Cloudflare)
# 2. Generate new secret key
# 3. Update GitHub Repository Secrets
gh secret set FIREBASE_SERVICE_ACCOUNT < new-service-account.json
gh secret set DATABASE_URL --body "postgresql://..."
gh secret set CLOUDFLARE_API_TOKEN --body "..."

# 4. Trigger deployment workflow to apply new secrets
git commit --allow-empty -m "chore(security): rotate production secrets"
git push origin main
```

---

## 6. Root Cause Analysis (RCA) Post-Mortem Template

Following resolution of any **P1** or **P2** incident, the engineering lead must publish an RCA document within 48 hours:

```markdown
# Incident Post-Mortem: [INCIDENT-ID]

## Executive Summary
- **Incident Date & Time:** YYYY-MM-DD HH:MM UTC+2
- **Duration of Outage:** XX minutes
- **Severity Level:** [P1 / P2]
- **Services Impacted:** [e.g. POS Terminal Sync / Biometrics]

## Incident Timeline
- **HH:MM** - Anomaly detected by automated alert / cashier ticket.
- **HH:MM** - Incident Response Team assembled.
- **HH:MM** - Root cause identified.
- **HH:MM** - Mitigation applied (e.g. Hosting rollback executed).
- **HH:MM** - Full operational recovery verified.

## Root Cause
[Detailed explanation of the underlying software bug, configuration error, or infrastructure failure]

## Preventative & Remedial Actions
1. [Engineering fix or validation guard] - Owner: Engineer Name - Due Date: YYYY-MM-DD
2. [Monitoring / Alerting improvement] - Owner: DevOps Lead - Due Date: YYYY-MM-DD
```
