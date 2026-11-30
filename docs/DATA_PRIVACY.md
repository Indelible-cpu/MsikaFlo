# Data Privacy, Governance & Regulatory Compliance Policy
## MsikaFlo — Compliance with Malawi Data Protection Act (2024)

**Document Reference:** POL-PRIVACY-MSIKAFLO-2026-V2.5  
**Governing Law:** Data Protection Act (Act No. 1 of 2024), Republic of Malawi  
**Data Controller:** MsikaFlo Business Management  
**Data Processor & Software Architect:** Indelible Technologies  
**Version:** 2.5.1  
**Effective Date:** November 2026  

---

## 1. Regulatory Context & Policy Scope

This policy governs the processing, retention, storage, and erasure of personal data collected through the **MsikaFlo** Enterprise Resource Planning (ERP), Point of Sale (POS), and online storefront applications.

MsikaFlo adheres to the foundational principles of lawful processing, purpose specification, data minimization, accuracy, storage limitation, and cryptographic security in strict alignment with the **Malawi Data Protection Act of 2024**.

---

## 2. Categories of Data Collected & Processed

MsikaFlo processes only data necessary for legitimate business management, retail fulfillment, and employment administration:

| Data Category | Specific Data Elements | Legal Basis / Purpose | Storage Location | Retention Period |
|---|---|---|---|---|
| **Customer Retail Data** | Full name, phone number, physical delivery address | Contract performance (sales invoices, WhatsApp deliveries, warranty records) | Cloud Firestore (Encrypted at rest) & IndexedDB | 7 years (statutory financial audit period) |
| **Customer Credit Records** | National ID (optional), credit balance, repayment schedule | Legitimate interest (debt recovery & credit risk management) | Cloud Firestore | Duration of active credit line + 3 years |
| **Staff & HR Records** | Full name, national identity number, contact phone, emergency contacts, salary advances | Employment contract compliance & statutory payroll | Cloud Firestore | Duration of employment + 5 years |
| **Biometric Credentials** | Public key credential IDs, WebAuthn challenge signatures | Consent (secure, passwordless authentication) | Cloudflare D1 Edge SQLite | Revocable at any time by user |

> **IMPORTANT:** Raw biometric samples (fingerprint ridge scans, facial geometry) are **never** collected, transmitted, or stored on MsikaFlo servers. FIDO2 / WebAuthn processes biometric verification exclusively inside the user's hardware Secure Enclave/TPM chip; only signed cryptographic assertions are verified.

---

## 3. Data Protection Principles & Technical Controls

### 3.1 Encryption at Rest and in Transit
- **Transport Security:** All client-to-cloud communications enforce **TLS 1.3** / HTTPS with strict HSTS (HTTP Strict Transport Security).
- **Storage Encryption:** Cloud Firestore documents and Cloudflare D1 databases are encrypted at rest using AES-256.
- **Client Cache Protection:** Passwords cached for offline authorization are salted and hashed using `crypto.subtle.digest('SHA-256')`.

### 3.2 Access Restriction & Least Privilege
- Only authenticated staff with explicit `ADMIN` roles can view global customer directories or staff advance registers.
- Cashiers are restricted to terminal transaction creation and cannot export client phone numbers or bulk directories.

---

## 4. Rights of Data Subjects

Under the Malawi Data Protection Act, customers and employees have guaranteed statutory rights:

1. **Right of Access & Portability:** Data subjects may request a consolidated export of their transaction receipts, credit ledger, or service history in structured CSV format.
2. **Right to Rectification:** Customers may correct inaccurate phone numbers or invoice records by contacting branch managers.
3. **Right to Erasure ("Right to Be Forgotten"):** Non-accounting marketing records and WhatsApp subscriber listings can be purged upon request. *(Note: Tax receipts and sales invoices must be retained for statutory revenue audit requirements under the Malawi Revenue Authority).*
4. **Right to Revoke Biometric Consent:** Staff members can unregister hardware passkeys at any time from **Settings → Biometrics & Passkeys**.

---

## 5. Data Breach Notification Protocol

In the event of an unauthorized data breach, compromise of API credentials, or physical device theft:
1. **Immediate Containment:** The Data Protection Officer (DPO) and Indelible Technologies shall revoke all active sessions (`unsubscribeAllListeners()`) and rotate production service account keys within **2 hours**.
2. **Regulatory Notification:** The incident shall be formally reported to the Malawian Data Protection Authority within **72 hours** of confirmation.
3. **Subject Notification:** Affected individuals whose personal or credit information is exposed shall be notified via SMS or email without undue delay.

---

## 6. Contact & Data Protection Officer (DPO)

For data privacy inquiries, subject access requests (SAR), or regulatory compliance audits:

**Data Protection Lead — Indelible Technologies**  
Email: [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
Jurisdiction: Lilongwe / Blantyre, Republic of Malawi  
