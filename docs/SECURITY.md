# Security Policy, Vulnerability Disclosure & Protections
## MsikaFlo — Information Security & Threat Mitigation Policy

**Document Reference:** SEC-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** November 2026  

---

## 1. Security Architecture & Core Posture

The **MsikaFlo** platform enforces defense-in-depth across client storage, network transport, edge workers, and cloud databases:

```mermaid
graph TD
    Client[Client Device / Browser] -->|TLS 1.3 Encryption| Edge[Cloudflare Edge Worker]
    Client -->|Honeypot + reCAPTCHA| PublicAPI[Public Form Endpoints]
    Client -->|WebAuthn FIDO2 Hardware Challenge| Passkey[Biometric Authenticator]
    Client -->|Salted SHA-256 Hash Cache| OfflineAuth[Offline Authentication Engine]
    Edge -->|Parameterized D1 SQL| EdgeDB[(Cloudflare D1)]
    Client -->|Firestore Security Rules| CloudDB[(Firebase Firestore)]
```

---

## 2. Private Vulnerability Disclosure Policy

If you identify a security vulnerability within MsikaFlo, **do not open a public GitHub issue**.

### Reporting Channel:
- Please report all security vulnerabilities directly via email to:  
  **`indelibletechnologiesmw@gmail.com`**
- Include:
  1. Detailed description of the vulnerability and attack scenario.
  2. Step-by-step reproduction guide or proof-of-concept (PoC).
  3. Potential impact on user data or operations.
- **SLA & Response Time:**
  - Initial triage acknowledgement: within **24 hours**.
  - Status update and fix timeline: within **72 hours**.
  - Responsible disclosure window: 30 days before public disclosure.

---

## 3. Credential Hygiene & Environment Protection

- **Zero Hardcoded Secrets:** All private keys, service account JSON certificates, and database connection strings are passed exclusively through environment variables or GitHub Actions Secrets.
- **Service Account Principle of Least Privilege:** Firebase service accounts utilized in CI/CD are restricted strictly to Firebase Hosting deployer permissions without unrestricted Datastore Owner access.
- **Client Sanitization:** When sessions terminate or users uncheck "Remember Me", memory caches and active Firestore real-time listeners are cleanly unmounted via `unsubscribeAllListeners()` to eliminate memory leaks on shared terminals.

---

## 4. Parameterized Query Enforcement & Injection Prevention

To guard against SQL/NoSQL injection:
1. **Prisma ORM & PostgreSQL:** All database transactions run through Prisma ORM, which generates strictly parameterized SQL queries under the hood. Raw string interpolation in database calls is prohibited.
2. **Cloudflare D1 SQLite:** Worker database queries utilize prepared statements with bound parameters (`db.prepare("SELECT * FROM passkeys WHERE user_id = ?").bind(userId)`).
3. **Firestore Security Rules:** In-depth rules (`firestore.rules`) validate data types, string lengths, and authorized user IDs before permitting any collection document writes:
   ```javascript
   match /sales/{saleId} {
     allow read: if request.auth != null;
     allow create: if request.auth != null &&
                      request.resource.data.cashierId == request.auth.uid &&
                      request.resource.data.totalAmount is number;
   }
   ```

---

## 5. Bot Protection & Anti-Abuse Measures

1. **Honeypot Fields:** Public-facing contact and inquiry forms render hidden fields (`input[name="website_url_hp"]` styled off-screen). Automated submission bots that populate hidden inputs are silently rejected.
2. **Google reCAPTCHA v2/v3:** Cryptographic risk score validation is required for high-risk public operations (lead registration and newsletter dispatch).
3. **Edge Rate Limiting:** Cloudflare Edge Workers enforce a burst rate limit of 100 requests per minute per IP address, shedding anomalous denial-of-service traffic before reaching downstream services.

---

## 6. Biometric Passkey & Offline Hash Security

- **FIDO2 / WebAuthn:** Cryptographic private keys never leave the user's hardware authenticator chip (Secure Enclave, TPM, or Android Titan M). The server only stores the public key and validates signature assertions.
- **Offline Salted SHA-256 Hashing:** Offline login passwords are never stored in plain text. Passwords entered offline are hashed using the Web Crypto API (`crypto.subtle.digest('SHA-256')`) with a static application salt before comparing against the cached credential hash.
