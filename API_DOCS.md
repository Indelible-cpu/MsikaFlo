# API & Realtime Data Architecture

**MsikaFlo** combines **Cloudflare Workers** (`saas-worker` & `passkey-worker`) with tenant-scoped **Firebase Firestore** listeners (`onSnapshot`) and **Firebase Auth Custom Claims**.

> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **SaaS API URL:** `https://msikaflo-saas-api.dicksonpetroj1.workers.dev`  
> **Passkey API URL:** `https://msikaflo-passkeys.dicksonpetroj1.workers.dev`  
> **Last updated:** 13 December 2026

---

## 1. SaaS Control-Plane API (`saas-worker`)

All authenticated calls supply a Firebase Auth ID Token (`Authorization: Bearer <firebase_id_token>`), verified via Google public JWKS certificates inside `saas-worker`.

### Public & Onboarding Routes
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Service liveness & project ID check |
| `GET` | `/v1/packages` | Returns active subscription packages (`basic`, `professional`, `enterprise`) |
| `POST` | `/v1/auth/register-tenant` | Provisions new tenant workspace, owner Firebase Auth user, custom claims, trial period, and `storeSlugs` entry |
| `GET` | `/v1/storefront/:slug` | Public business catalog (returns active products **without wholesale `costPrice`**) |
| `GET` | `/v1/storefront/:slug/media/:assetId` | Publicly resolves a storefront product image/logo WebP asset |
| `POST` | `/v1/storefront/:slug/orders` | Submits a customer WhatsApp/storefront order into `/tenants/{tenantId}/onlineOrders` |
| `POST` | `/v1/storefront/:slug/analytics` | Records storefront view, product view, WhatsApp click, or order event |

### Tenant Member & Admin Routes (Firebase ID Token Required)
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/v1/tenant/lease` | Signs a 7-day HMAC offline entitlement lease JWT for the authenticated tenant |
| `POST` | `/v1/tenant/users` | Creates staff account (`ADMIN`/`MANAGER`/`CASHIER`) within plan `maxUsers` quota and stamps custom claims |
| `PATCH` | `/v1/tenant/users/:uid` | Updates staff role, branch assignment, or active/suspended state |
| `POST` | `/v1/tenant/users/:uid/reset-password` | Resets a staff member's Firebase Auth password (Tenant Admin only) |
| `DELETE` | `/v1/tenant/users/:uid` | Deletes staff user from Auth and `/tenants/{tenantId}/users` |
| `POST` | `/v1/notify` | Dispatches FCM push notifications to active tokens inside the caller's tenant |
| `GET` | `/v1/billing/accounts` | Lists Indelible external payment channels (**Airtel Money**, **TNM Mpamba**, **NBS Bank**, **NBM / Mo626**) |
| `POST` | `/v1/billing/manual-payment` | Submits an external payment reference (`txRef`) for Super Admin review |
| `GET` | `/v1/billing/history` | Lists the caller tenant's payment submissions and statuses |
| `POST` | `/v1/media/upload` | Optional R2 media upload endpoint (when R2 binding is enabled) |
| `GET` | `/v1/media/:key` | Reads uploaded R2 object when R2 binding is active |
| `POST` | `/v1/support/tickets` | Submits a support request from the tenant workspace |

### Indelible Super Admin Routes (`isSuperAdmin: true` Custom Claim Required)
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/v1/admin/overview` | Platform summary: tenant counts, MRR estimate, pending external payments, and support tickets |
| `PATCH` | `/v1/admin/tenants/:tenantId` | Updates tenant status (`trial`, `active`, `grace`, `suspended`), package, or `currentPeriodEnd` extension |
| `POST` | `/v1/admin/payments/:txRef/review` | Approves or rejects a pending external payment; extends subscription period by 30d or 365d on approval |
| `PUT` | `/v1/admin/billing-accounts` | Updates receiving Airtel Money, TNM Mpamba, NBS, and NBM account numbers/names |
| `PUT` | `/v1/admin/packages/:packageId` | Updates pricing or limits for `basic`, `professional`, or `enterprise` |
| `PATCH` | `/v1/admin/support/:ticketId` | Updates support ticket status and Super Admin response note |

---

## 2. Biometric & Passkey Microservice (`passkey-worker`)

| Method | Endpoint | Auth Required | Description |
|---|---|---|---|
| `GET` | `/health` | No | Worker health & RP/D1 status |
| `POST` | `/v1/auth/options` | No (rate limited) | Generates WebAuthn challenge for user email (scoped by `tenant_id` / `DEFAULT_TENANT_ID`) |
| `POST` | `/v1/auth/verify` | No (rate limited) | Verifies FIDO2 signature and returns a Firebase Custom Token |
| `POST` | `/v1/register/options` | Yes (ID Token) | Generates WebAuthn registration options for authenticated staff |
| `POST` | `/v1/register/verify` | Yes (ID Token) | Verifies attestation and stores credential public key in Cloudflare D1 |
| `GET` | `/v1/credentials` | Yes (ID Token) | Lists registered passkeys for the caller's `tenant_id` + `user_id` |
| `DELETE` | `/v1/credentials/:id` | Yes (ID Token) | Deletes a passkey owned by the caller |

---

## 3. Tenant-Scoped Firestore Realtime Data (`frontend/src/lib/firebase.ts`)

Client Zustand stores resolve all operational collections dynamically via `tenantCollection(name)` and `tenantDoc(name, id)`:
- `/tenants/{tenantId}/products`
- `/tenants/{tenantId}/sales`
- `/tenants/{tenantId}/expenses`
- `/tenants/{tenantId}/employees` (including attendance/advances/payslips subcollections)
- `/tenants/{tenantId}/branches`
- `/tenants/{tenantId}/stationeryServices`
- `/tenants/{tenantId}/onlineOrders`
- `/tenants/{tenantId}/storefrontAnalytics`
- `/tenants/{tenantId}/media`
- `/tenants/{tenantId}/settings/general`
- `/tenants/{tenantId}/users/{uid}` and `/tenants/{tenantId}/users/{uid}/heldCarts/{cartId}`
- `/tenants/{tenantId}/auditLogs` & `/tenants/{tenantId}/passwordRequests`
