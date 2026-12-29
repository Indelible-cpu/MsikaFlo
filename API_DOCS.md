# API & Realtime Data Architecture

**MsikaFlo** combines **Cloudflare Workers** (`saas-worker` & `passkey-worker`) with tenant-scoped **Firebase Firestore** listeners (`onSnapshot`) and **Firebase Auth Custom Claims**.

> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **SaaS API URL:** `https://msikaflo-saas-api.dicksonpetroj1.workers.dev`  
> **Passkey API URL:** `https://msikaflo-passkeys.dicksonpetroj1.workers.dev`  
> **Version:** 3.1.0  
> **Last updated:** 29 December 2026

---

## 1. SaaS Control-Plane API (`saas-worker`)

All authenticated calls supply a Firebase Auth ID Token (`Authorization: Bearer <firebase_id_token>`), verified via Google public JWKS certificates inside `saas-worker`.

### Public & Onboarding Routes
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Service liveness & project ID check |
| `GET` | `/v1/platform/branding` | Public platform logo/tagline branding |
| `GET` | `/v1/packages` | Returns active subscription packages (`basic`, `professional`, `enterprise`) plus configurable Lifetime Licence settings |
| `GET` | `/v1/legal/documents` | Returns effective published/review legal documents (`?scope=signup\|monthly\|annual\|lifetime\|all`) |
| `POST` | `/v1/auth/register-tenant` | Validates mandatory legal acceptance, provisions new tenant workspace, owner Firebase Auth user, custom claims, trial period, and `storeSlugs` entry |
| `GET` | `/v1/storefront/:slug` | Public business catalog (returns active products **without wholesale `costPrice`**) |
| `GET` | `/v1/storefront/:slug/media/:assetId` | Publicly resolves a storefront product image/logo WebP asset |
| `POST` | `/v1/storefront/:slug/orders` | Submits a customer WhatsApp/storefront order into `/tenants/{tenantId}/onlineOrders` |
| `POST` | `/v1/storefront/:slug/analytics` | Records storefront view, product view, WhatsApp click, or order event |

### Tenant Member & Admin Routes (Firebase ID Token Required)
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/v1/legal/acceptances` | Lists legal acceptances and pending re-acceptance notices for the caller's tenant |
| `POST` | `/v1/legal/accept` | Records immutable consent (`SHA-256` hash + server timestamp) for required legal document versions |
| `GET` | `/v1/tenant/notifications` | Lists tenant-scoped notifications (approval congratulations, rejections, legal updates, expiry alerts) |
| `POST` | `/v1/tenant/notifications/read` | Marks one or all tenant notifications as read |
| `GET` | `/v1/tenant/export` | Exports full tenant dataset as JSON backup |
| `POST` | `/v1/tenant/restore-backup` | Restores JSON backup into the caller's tenant (`ADMIN` only) |
| `POST` | `/v1/tenant/reset-data` | Resets operational business records while preserving tenant/staff accounts (`ADMIN` only) |
| `POST` | `/v1/tenant/lease` | Signs a 7-day HMAC offline entitlement lease JWT for the authenticated tenant |
| `POST` | `/v1/tenant/sales` | Atomically creates a sale and decrements stock server-side |
| `POST` | `/v1/tenant/sales/:saleId/status` | Updates or voids/reverses a sale status atomically |
| `POST` | `/v1/tenant/inventory/restock` | Atomically increments inventory stock levels |
| `POST` | `/v1/tenant/me/password-changed` | Records password-change timestamp for the authenticated user |
| `POST` | `/v1/tenant/users` | Creates staff account (`ADMIN`/`MANAGER`/`CASHIER`) within plan `maxUsers` quota and stamps custom claims |
| `PATCH` | `/v1/tenant/users/:uid` | Updates staff role, branch assignment, or active/suspended state |
| `POST` | `/v1/tenant/users/:uid/reset-password` | Resets a staff member's Firebase Auth password (Tenant Admin only) |
| `DELETE` | `/v1/tenant/users/:uid` | Deletes staff user from Auth and `/tenants/{tenantId}/users` |
| `POST` | `/v1/notify` | Dispatches FCM push notifications to active tokens inside the caller's tenant |
| `GET` | `/v1/billing/accounts` | Lists Indelible external payment channels (**Airtel Money**, **TNM Mpamba**, **NBS Bank**, **NBM / Mo626**) |
| `POST` | `/v1/billing/manual-payment` | Submits an external payment reference (`txRef`) + proof + required legal acceptance for Super Admin review (Monthly, Annual, or Lifetime Licence) |
| `GET` | `/v1/billing/history` | Lists the caller tenant's payment submissions and statuses |
| `POST` | `/v1/telemetry/client-error` | Reports sanitized client runtime/error telemetry |
| `POST` | `/v1/media/upload` | Optional R2 media upload endpoint (when R2 binding is enabled) |
| `GET` | `/v1/media/:key` | Reads uploaded R2 object when R2 binding is active |
| `POST` | `/v1/support/tickets` | Submits a support request from the tenant workspace |

### Indelible Super Admin Routes (`isSuperAdmin: true` Custom Claim Required)
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/v1/admin/overview` | Platform summary: tenant counts, MRR estimate, pending external payments, lifetime metrics, and support tickets |
| `GET` | `/v1/admin/analytics` | Time-series platform analytics for Super Admin dashboard |
| `GET` | `/v1/admin/payments/:txRef/proof` | Fetches uploaded payment proof evidence for review |
| `POST` | `/v1/admin/payments/:txRef/review` | Atomically approves or rejects a pending external payment; activates Monthly (30d), Annual (365d), or permanent **Lifetime Licence** and sends personalised customer notification |
| `PATCH` | `/v1/admin/tenants/:tenantId` | Updates tenant status (`trial`, `active`, `grace`, `suspended`), package, or `currentPeriodEnd` extension |
| `DELETE` | `/v1/admin/tenants/:tenantId` | Soft-deletes or permanently purges a tenant workspace |
| `POST` | `/v1/admin/tenants/:tenantId/restore` | Restores a soft-deleted tenant workspace |
| `GET` | `/v1/admin/tenants/:tenantId/export` | Exports a tenant's JSON backup for Super Admin |
| `POST` | `/v1/admin/tenants/restore-backup` | Restores a tenant JSON backup from Super Admin console |
| `POST` | `/v1/admin/tenants/:tenantId/lifetime/grant` | Manually grants a Lifetime Licence (requires reason + audit log) |
| `POST` | `/v1/admin/tenants/:tenantId/lifetime/revoke` | Revokes a Lifetime Licence (requires reason + audit log) |
| `PUT` | `/v1/admin/lifetime-config` | Configures Lifetime Licence price, currency, payment instructions, and availability |
| `PUT` | `/v1/admin/billing-accounts` | Updates receiving Airtel Money, TNM Mpamba, NBS, and NBM account numbers/names |
| `PUT` | `/v1/admin/branding` | Updates platform branding configuration |
| `PUT` | `/v1/admin/profile` | Updates Super Admin profile & notification preferences |
| `POST` | `/v1/admin/push-token` | Registers Super Admin FCM push token |
| `POST` | `/v1/admin/notifications/read` | Marks platform notifications as read |
| `GET` | `/v1/admin/legal/overview` | Lists all 7 legal docs, historical versions, acceptance records, and tenants requiring re-acceptance |
| `PUT` | `/v1/admin/legal/documents/:docKey/draft` | Saves a draft edit for a legal document |
| `POST` | `/v1/admin/legal/documents/:docKey/publish` | Publishes an immutable version snapshot and optional re-acceptance prompt |
| `POST` | `/v1/admin/legal/documents/:docKey/archive` | Archives a legal document version |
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
- `/tenants/{tenantId}/auditLogs`, `/tenants/{tenantId}/passwordRequests`, `/tenants/{tenantId}/notifications`, & `/tenants/{tenantId}/legalAcceptances`
