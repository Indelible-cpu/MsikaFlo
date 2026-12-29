# API Specification & Edge Endpoint Reference
## MsikaFlo — Cloudflare Worker Endpoints, Auth & Schemas

**Document Reference:** API-MSIKAFLO-2026-V3.1  
**Version:** 3.1.0  
**Protocol:** HTTPS / TLS 1.3  
**Base URLs:**
- SaaS Control Plane API (`saas-worker`): `https://msikaflo-saas-api.dicksonpetroj1.workers.dev`
- Biometric Passkey API (`passkey-worker`): `https://msikaflo-passkeys.dicksonpetroj1.workers.dev`  
**Date:** 29 December 2026

---

## 1. Authentication & Security Headers

Protected endpoints require a valid Firebase Auth ID Token verified via Google public JWKS certificates:

```http
Authorization: Bearer <firebase_id_token>
```

### Standard Status Codes
- `200 OK` / `201 Created`: Request succeeded.
- `400 Bad Request`: Validation error, invalid slug/password, or duplicate reference.
- `401 Unauthorized`: Missing, malformed, or expired Firebase ID Token.
- `403 Forbidden`: Untrusted CORS origin (`Origin not allowed`), insufficient role (`ADMIN` / `isSuperAdmin`), quota limit reached, or suspended tenant.
- `404 Not Found`: Unknown tenant slug or resource.
- `429 Too Many Requests`: Rate limiter tripped on authentication routes.

---

## 2. Public & Tenant Onboarding Endpoints (`saas-worker`)

| Method | Route | Description |
|---|---|---|
| `GET` | `/health` | Worker health and configured Firebase `projectId` |
| `GET` | `/v1/platform/branding` | Public platform logo/tagline branding |
| `GET` | `/v1/packages` | Returns public plans (`basic`, `professional`, `enterprise`) plus Lifetime Licence pricing & instructions |
| `GET` | `/v1/legal/documents` | Returns effective legal documents (`?scope=signup\|monthly\|annual\|lifetime\|all`) |
| `POST` | `/v1/auth/register-tenant` | Enforces mandatory legal acceptance, provisions new tenant doc, owner Auth user, `tenantId` custom claims, trial end date, and `storeSlugs/:slug` |
| `GET` | `/v1/storefront/:slug` | Returns public business settings + active products (**strictly strips `costPrice`**) |
| `GET` | `/v1/storefront/:slug/media/:assetId` | Serves WebP media asset bytes for a public storefront |
| `POST` | `/v1/storefront/:slug/orders` | Creates a storefront order inside `/tenants/{tenantId}/onlineOrders` |
| `POST` | `/v1/storefront/:slug/analytics` | Records storefront view, product view, WhatsApp click, or checkout conversion |

---

## 3. Authenticated Tenant Endpoints (`saas-worker`)

| Method | Route | Role Scope | Description |
|---|---|---|---|
| `GET` | `/v1/legal/acceptances` | Tenant Member | Lists legal acceptance records & pending re-acceptance notices |
| `POST` | `/v1/legal/accept` | Tenant Member | Records immutable legal consent (`SHA-256` hash + timestamp) |
| `GET` | `/v1/tenant/notifications` | Tenant Member | Lists tenant notifications (approval congratulations, rejections, legal & expiry alerts) |
| `POST` | `/v1/tenant/notifications/read` | Tenant Member | Marks one or all tenant notifications as read |
| `GET` | `/v1/tenant/export` | Tenant Member | Exports tenant JSON backup snapshot |
| `POST` | `/v1/tenant/restore-backup` | Tenant `ADMIN` | Restores JSON backup into caller's tenant |
| `POST` | `/v1/tenant/reset-data` | Tenant `ADMIN` | Resets operational business records while preserving tenant/staff accounts |
| `POST` | `/v1/tenant/lease` | Tenant Member | Signs a 7-day HMAC offline entitlement lease JWT |
| `POST` | `/v1/tenant/sales` | Tenant Member | Atomically creates a sale and decrements stock server-side |
| `POST` | `/v1/tenant/sales/:saleId/status` | Tenant Member | Updates or reverses a sale status atomically |
| `POST` | `/v1/tenant/inventory/restock` | Tenant Member | Atomically restocks inventory quantities |
| `POST` | `/v1/tenant/me/password-changed` | Tenant Member | Updates caller's `passwordChangedAt` audit field |
| `POST` | `/v1/tenant/users` | Tenant `ADMIN` | Creates staff Auth account + `/tenants/{tenantId}/users/{uid}` within `maxUsers` quota |
| `PATCH` | `/v1/tenant/users/:uid` | Tenant `ADMIN` | Updates staff role, branch assignment, or active/suspended status |
| `POST` | `/v1/tenant/users/:uid/reset-password` | Tenant `ADMIN` | Sets a new password for a staff member in Firebase Auth |
| `DELETE` | `/v1/tenant/users/:uid` | Tenant `ADMIN` | Removes staff account from Firebase Auth and tenant doc |
| `POST` | `/v1/notify` | Tenant Member | Sends FCM push notifications to active devices in the caller's tenant |
| `GET` | `/v1/billing/accounts` | Tenant Member | Fetches Indelible receiving numbers (**Airtel Money**, **TNM Mpamba**, **NBS**, **NBM**) |
| `POST` | `/v1/billing/manual-payment` | Tenant `ADMIN` | Submits Monthly/Annual/Lifetime external payment `txRef`, proof & legal acceptance (`PENDING`) for Super Admin review |
| `GET` | `/v1/billing/history` | Tenant Member | Lists recent payment submissions for the tenant |
| `POST` | `/v1/support/tickets` | Tenant Member | Creates a platform support ticket |
| `POST` | `/v1/telemetry/client-error` | Tenant Member | Logs sanitized client runtime telemetry |

### External Payment Submission Example
```bash
curl -X POST https://msikaflo-saas-api.dicksonpetroj1.workers.dev/v1/billing/manual-payment \
  -H "Authorization: Bearer <FIREBASE_ID_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "packageId": "professional",
    "billingCycle": "monthly",
    "channel": "AIRTEL_MONEY",
    "referenceCode": "PP261213.1045.A12345",
    "payerPhoneOrAccount": "0999123456",
    "notes": "December renewal"
  }'
```

---

## 4. Indelible Super Admin Endpoints (`isSuperAdmin: true`)

| Method | Route | Description |
|---|---|---|
| `GET` | `/v1/admin/overview` | Returns registered tenants, status distribution, MRR & Lifetime metrics, payments, and support tickets |
| `GET` | `/v1/admin/analytics` | Returns time-series platform metrics and growth analytics |
| `GET` | `/v1/admin/payments/:txRef/proof` | Fetches uploaded payment proof evidence for review |
| `POST` | `/v1/admin/payments/:txRef/review` | Atomically approves (`APPROVED`) or rejects (`REJECTED`) an external payment; activates Monthly (30d), Annual (365d), or permanent **Lifetime Licence** and sends personalised customer notification |
| `PATCH` | `/v1/admin/tenants/:tenantId` | Updates tenant `subscriptionStatus`, `packageId`, or extends `currentPeriodEnd` |
| `DELETE` | `/v1/admin/tenants/:tenantId` | Soft-deletes or purges a tenant workspace |
| `POST` | `/v1/admin/tenants/:tenantId/restore` | Restores a soft-deleted tenant workspace |
| `GET` | `/v1/admin/tenants/:tenantId/export` | Exports a tenant JSON backup from Super Admin console |
| `POST` | `/v1/admin/tenants/restore-backup` | Restores a tenant JSON backup from Super Admin console |
| `POST` | `/v1/admin/tenants/:tenantId/lifetime/grant` | Manually grants a Lifetime Licence (requires audit reason) |
| `POST` | `/v1/admin/tenants/:tenantId/lifetime/revoke` | Revokes a Lifetime Licence (requires audit reason) |
| `PUT` | `/v1/admin/lifetime-config` | Configures Lifetime Licence price, currency, payment instructions, and toggle |
| `PUT` | `/v1/admin/billing-accounts` | Updates receiving Airtel Money, TNM Mpamba, NBS Bank, and National Bank details |
| `PUT` | `/v1/admin/branding` | Updates platform branding settings |
| `PUT` | `/v1/admin/profile` | Updates Super Admin profile settings |
| `POST` | `/v1/admin/push-token` | Registers Super Admin FCM token |
| `POST` | `/v1/admin/notifications/read` | Marks platform notifications as read |
| `GET` | `/v1/admin/legal/overview` | Lists all 7 legal docs, immutable version history, acceptance logs, and pending re-acceptances |
| `PUT` | `/v1/admin/legal/documents/:docKey/draft` | Saves a draft edit for a legal document |
| `POST` | `/v1/admin/legal/documents/:docKey/publish` | Publishes an immutable legal version and optional re-acceptance prompt |
| `POST` | `/v1/admin/legal/documents/:docKey/archive` | Archives a legal document version |
| `PUT` | `/v1/admin/packages/:packageId` | Updates pricing or entitlements for `basic`, `professional`, or `enterprise` |
| `PATCH` | `/v1/admin/support/:ticketId` | Resolves/updates support tickets with Super Admin notes |

---

## 5. Biometric Passkey Endpoints (`passkey-worker`)

| Method | Route | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | No | Worker & D1 health check |
| `POST` | `/v1/auth/options` | No | Issues WebAuthn challenge for email + tenant |
| `POST` | `/v1/auth/verify` | No | Verifies WebAuthn assertion & returns Firebase Custom Token |
| `POST` | `/v1/register/options` | Yes | Issues WebAuthn registration options |
| `POST` | `/v1/register/verify` | Yes | Stores verified credential public key in D1 (`tenant_id` scoped) |
| `GET` | `/v1/credentials` | Yes | Lists caller's passkeys |
| `DELETE` | `/v1/credentials/:id` | Yes | Revokes a registered passkey |
