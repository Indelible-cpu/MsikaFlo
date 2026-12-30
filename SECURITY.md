# Security Architecture & Policies — MsikaFlo

**MsikaFlo** enforces multi-layered security across tenant isolation, Firebase Auth Custom Claims, Firestore Security Rules, edge Workers, WebAuthn biometrics, and offline session protection.

Built and maintained by **Indelible Technologies** — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com).

> **Jurisdiction:** Republic of Malawi  
> **Version:** 3.1.0 (Multi-Tenant Commercial SaaS Release)  
> **Last updated:** 29 December 2026

---

## 1. Multi-Tenant Data Isolation (`firestore.rules`)

1. **Path-Level Isolation:** All tenant business records live exclusively under `/tenants/{tenantId}/...`. Legacy top-level root collections are blocked by global deny fallback (`match /{document=**} { allow read, write: if false; }`).
2. **Server-Verified Custom Claims:** Tenant membership and privileges are asserted via signed Firebase Auth JWT claims stamped exclusively by `saas-worker`:
   - `tenantId`: scopes all reads/writes (`request.auth.token.tenantId == tenantId`).
   - `role`: `ADMIN`, `MANAGER`, or `CASHIER`.
   - `isSuperAdmin`: reserved strictly for authorized Indelible Technologies platform administrators (`SUPER_ADMIN_EMAILS`).
3. **Never Trust Client Tenant Selection:** Clients cannot supply or override another `tenantId` to bypass Firestore rules or Worker endpoints; Worker calls validate the caller's Firebase ID Token signature via Google JWKS and enforce `claims.tenantId`.
4. **Active Subscription Check (`isTenantUsable`):** Operational mutations in Firestore require `subscriptionStatus in ['trial', 'active', 'grace']`. Suspended or expired tenants retain access to `/billing` to submit renewal payments without bypassing locks.
5. **Privilege Escalation Prevention:** Staff members updating their own `/tenants/{tenantId}/users/{uid}` doc are restricted via `affectedKeys().hasOnly(...)` so they cannot elevate `role`, `tenantId`, or `isSuspended`. Staff creation/deletion goes strictly through `saas-worker`.

---

## 2. Storefront & Wholesale Margin Protection

- Public `/store` and `/s/:slug` storefronts do **not** read `/tenants/{tenantId}/products` directly from Firestore.
- Instead, public visitors fetch stripped product payloads through `saas-worker` (`GET /v1/storefront/:slug`), which explicitly omits wholesale `costPrice`, internal notes, and supplier cost data.

---

## 3. Authentication, Passkeys & Offline Security

- **Remember Me Controls:** `browserLocalPersistence` when checked vs `browserSessionPersistence` when unchecked, with `unsubscribeAllListeners()` before sign-out to eliminate unauthenticated listener leaks on shared POS devices.
- **Offline Credential Verifier:** When online sign-in succeeds, `authStore.ts` stores a **PBKDF2-HMAC-SHA256** verifier (100,000 iterations, random 16-byte per-entry salt, 7-day expiry) in `localStorage`—never plaintext passwords—and wipes both the offline credential cache and tenant media IndexedDB (`msikaflo-media-v1`) on logout.
- **Lock Screen Identity Re-Verification:** Unlocking the idle/work-hours lock screen (`Layout.tsx`) requires Administrator password re-authentication (`reauthenticateWithCredential`) rather than a one-click client toggle.
- **Live Server Session Enforcement (`saas-worker` & `passkey-worker`):** Every authenticated API call verifies the Firebase JWKS signature, checks live Firebase Auth `disabled` state and `validSince` vs `auth_time` token revocation, and verifies live `tenants/{tenantId}/users/{uid}` active/suspended status and role.
- **7-Day HMAC Offline Lease:** `saas-worker` signs `/v1/tenant/lease` JWTs with `OFFLINE_LEASE_SECRET` so offline terminals enforce package limits and subscription expiration deadlines.
- **Isolated Multi-Tenant WebAuthn (`passkey-worker`):**
  - FIDO2 challenges and public keys are stored in Cloudflare D1 (`passkeys` table) scoped by `(tenant_id, user_id)` using parameterized SQL statements (`.bind(...)`).
  - `/v1/auth/options` returns uniform decoy WebAuthn options for unknown emails to prevent account enumeration.
  - Rate limiting protects D1 against brute-force challenge/verification requests, and localhost origins are disabled in production unless `ALLOW_LOCALHOST_ORIGINS === 'true'`.
- **Centralized Security Intelligence & Containment (`/admin?tab=security`):** Captures security incidents with UTC + Malawi (CAT UTC+2) timestamps, source IP, edge-estimated geo (explicitly flagged as non-GPS estimates), UA summary, target tenant/endpoint, severity, and outcome; triggers automatic temporary IP/account containment and instant deduplicated Super Admin email/push alerts with durable retry queue (`securityAlertQueue`).
- **Firebase App Check (Free Tier reCAPTCHA v3 Ready):** [firebase.ts](file:///c:/MsikaFlo/frontend/src/lib/firebase.ts) initializes `ReCaptchaV3Provider` automatically whenever `VITE_APP_CHECK_SITE_KEY` is set in GitHub Actions Variables (`vars.VITE_APP_CHECK_SITE_KEY`) and registered in Firebase Console → App Check.

---

## 4. Payments & Super Admin Safety

- **External Manual Verification Only:** Customers pay externally via **Airtel Money**, **TNM Mpamba**, **NBS Bank**, or **National Bank (NBM / Mo626)**. No payment status is ever trusted from client redirects or URL parameters.
- **Idempotent Reference Reviews & Lifetime Locks:** Duplicate `txRef` submissions are blocked; only authenticated `isSuperAdmin` callers can approve/reject payments or grant/revoke Lifetime Licences (with mandatory reason and audit logs).
- **Backend Legal Compliance Enforcement:** Mandatory legal document acceptances (`/v1/legal/accept`) hash document text (`SHA-256`) and validate explicit user confirmation on registration and paid checkout—frontend UI states alone are never trusted.

---

## 5. Vulnerability Disclosure

Do **not** open public GitHub issues for security bugs. Report vulnerabilities directly to **[indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)** with reproduction steps.
