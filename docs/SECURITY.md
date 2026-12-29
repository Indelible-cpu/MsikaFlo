# Security Policy, Tenant Isolation & Threat Protections
## MsikaFlo — Information Security & Multi-Tenant Safeguards

**Document Reference:** SEC-MSIKAFLO-2026-V3.1  
**Version:** 3.1.0  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** 29 December 2026

---

## 1. Security Architecture & Core Posture

```mermaid
graph TD
    Client["Client Device / Browser"] -->|"TLS 1.3 + Firebase ID Token"| SaaSWorker["saas-worker (msikaflo-saas-api)"]
    Client -->|"WebAuthn FIDO2 Challenge"| PasskeyWorker["passkey-worker (msikaflo-passkeys)"]
    Client -->|"Salted SHA-256 + 7d HMAC Lease"| OfflineAuth["Offline Auth & Lease Guard"]
    PasskeyWorker -->|"Parameterized D1 SQL (tenant_id)"| EdgeDB[("Cloudflare D1")]
    Client -->|"Custom Claims + Tenant Rules"| CloudDB[("Firebase Firestore /tenants/{tenantId}/...")]
```

---

## 2. Private Vulnerability Disclosure Policy

If you identify a security vulnerability within MsikaFlo, **do not open a public GitHub issue**. Report directly to **[indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)** with reproduction steps and impact notes.
- Initial acknowledgment: within **24 hours**.
- Fix timeline & update: within **72 hours**.

---

## 3. Multi-Tenant Access Control & Custom Claims

1. **Firestore Isolation (`firestore.rules`):**
   - `belongsToTenant(tenantId)` verifies `request.auth.token.tenantId == tenantId` signed server-side by Firebase Auth.
   - `isActiveTenantMember(tenantId)` confirms the user exists under `/tenants/{tenantId}/users/{uid}` and is neither suspended nor deactivated.
   - `isTenantUsable(tenantId)` verifies `subscriptionStatus in ['trial', 'active', 'grace']` before allowing operational writes.
   - Global deny rule (`match /{document=**} { allow read, write: if false; }`) seals legacy root paths and undeclared collections.
2. **Privilege Escalation Prevention:**
   - Self-updates to `/tenants/{tenantId}/users/{uid}` allow only display/notification fields (`affectedKeys().hasOnly(...)`)—users cannot change `role`, `tenantId`, or `isSuspended`.
   - Staff accounts can only be provisioned or removed via `saas-worker` within package `maxUsers` quotas.
3. **Wholesale Price Protection:**
   - Public `/s/:slug` storefronts fetch stripped products from `saas-worker` (`GET /v1/storefront/:slug`), omitting wholesale `costPrice`.

---

## 4. Credential Hygiene & Parameterized Queries

- **Zero Hardcoded Secrets:** Firebase service accounts and `OFFLINE_LEASE_SECRET` live solely in GitHub Secrets and Cloudflare Worker secrets.
- **Prepared SQL in Cloudflare D1:** Every query in `passkey-worker/src/index.ts` binds parameters safely via `.prepare(...).bind(...)`.
- **Clean Session Unmount:** Signing out runs `unsubscribeAllListeners()` before `signOut(auth)` so unauthenticated tabs never leak listeners or cache state on shared terminals.
- **Manual Payment Verification & Lifetime Guards:** External Airtel Money, TNM Mpamba, NBS Bank, and National Bank references require explicit `isSuperAdmin` review inside `/admin` before extending billing periods or activating permanent Lifetime Licences. Global transaction-reference locking and backend SHA-256 legal acceptance validation prevent replay or checkout bypass.
