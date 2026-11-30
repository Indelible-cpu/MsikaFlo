# Service Level Agreement (SLA) & Support Operations Policy
## MsikaFlo — Technical Support, Maintenance & Uptime Commitments

**Document Reference:** SLA-MSIKAFLO-2026-V2.5  
**Service Provider:** Indelible Technologies  
**Client Organization:** MsikaFlo  
**Jurisdiction:** Republic of Malawi  
**Version:** 2.5.1  
**Effective Period:** 2026 – 2027  

---

## 1. Purpose & Service Scope

This Service Level Agreement (SLA) defines the standard of technical service, system uptime, and customer support guaranteed by **Indelible Technologies** to **MsikaFlo**. It applies to all core subsystems:
- Frontend PWA and POS terminals deployed on Firebase Hosting.
- Cloudflare Passkey Edge Worker and D1 Database cluster.
- Cloud Firestore persistence layer, storage, and notification pipelines.

---

## 2. Service Availability & Uptime Guarantee

### 2.1 Target Uptime
Indelible Technologies guarantees a Monthly Uptime Percentage of **99.9%** for cloud hosting, API endpoints, and real-time database synchronizers, excluding scheduled maintenance windows.

$$\text{Monthly Uptime \%} = \frac{\text{Total Minutes in Month} - \text{Downtime Minutes}}{\text{Total Minutes in Month}} \times 100$$

### 2.2 Offline Resilience Guarantee
In the event that cloud infrastructure experiences unexpected downtime, MsikaFlo's offline-first architecture guarantees that retail POS terminals remain operational locally for cash sales, barcode scanning, and receipt printing without service interruption.

---

## 3. Incident Classification & Support Response SLAs

Support requests and reported system incidents are prioritized according to operational impact:

| Severity Tier | Incident Definition | Target Acknowledgment (MTTA) | Target Resolution (MTTR) | Support Hours |
|---|---|---|---|---|
| **P1 - Critical** | Complete POS stoppage; failure of offline sync engine; data corruption; total inability to record sales across terminals. | **< 15 minutes** | **< 1 hour** | 24/7/365 |
| **P2 - Major** | Biometric passkey failure (password fallback operational); single branch terminal failure; storefront ordering down. | **< 30 minutes** | **< 3 hours** | 07:00 – 21:00 CAT |
| **P3 - Moderate** | Non-critical reporting anomalies; delayed EOD email broadcasts; stationery formula adjustments. | **< 2 hours** | **< 12 hours** | Business hours (CAT) |
| **P4 - Minor** | Minor cosmetic styling requests; documentation clarifications; non-blocking feature suggestions. | **< 8 hours** | Next scheduled sprint | Business hours (CAT) |

---

## 4. Maintenance Windows & System Upgrades

1. **Standard Scheduled Maintenance:**
   - Carried out during low-traffic hours: **Sunday 00:00 – 03:00 Central Africa Time (CAT)**.
   - Advance notice of at least **48 hours** will be provided via email and in-app banner for any planned maintenance that may affect cloud sync.
2. **Emergency Hotfix Deployments:**
   - Deployed without advance notice only to mitigate critical security threats or data integrity vulnerabilities.
   - All deployments utilize one-click atomic Firebase Hosting releases with instant rollback capability (see [docs/DISASTER_RECOVERY.md](file:///C:/MsikaFlo/docs/DISASTER_RECOVERY.md)).

---

## 5. Escalation & Support Channels

When logging an operational support ticket, store managers and administrators should utilize the following escalation paths:

- **Level 1 (Standard Support & Bug Reports):**  
  Email: `indelibletechnologiesmw@gmail.com`  
  Response window: As per SLA priority tiers above.
- **Level 2 (Emergency P1 Escalation Hotline):**  
  Dedicated Support Engineer Phone / WhatsApp: Assigned to MsikaFlo Managing Director.  
  Protocol: Call directly with branch ID and brief error description.

---

## 6. Service Credits

If Indelible Technologies fails to meet the guaranteed 99.9% monthly uptime commitment for reasons within its direct infrastructure control, MsikaFlo is eligible to receive Service Credits against future monthly maintenance fees:

- **99.0% – 99.9% Uptime:** 10% credit of monthly maintenance fee.
- **95.0% – 98.9% Uptime:** 25% credit of monthly maintenance fee.
- **< 95.0% Uptime:** 50% credit of monthly maintenance fee.
