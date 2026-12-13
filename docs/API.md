# API Specification & Edge Endpoint Reference
## MsikaFlo — Cloudflare Worker Endpoints, Auth & Schemas

**Document Reference:** API-MSIKAFLO-2026-V3.0  
**Version:** 3.0.0  
**Protocol:** HTTPS / TLS 1.3  
**Base URLs:**
- SaaS Control Plane API (`saas-worker`): `https://msikaflo-saas-api.dicksonpetroj1.workers.dev`
- Biometric Passkey API (`passkey-worker`): `https://msikaflo-passkeys.dicksonpetroj1.workers.dev`  
**Date:** 13 December 2026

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
| `GET` | `/v1/packages` | Returns public plans (`basic`, `professional`, `enterprise`) with pricing & limits |
| `POST` | `/v1/auth/register-tenant` | Provisions new tenant doc, owner Auth user, `tenantId` custom claims, trial end date, and `storeSlugs/:slug` |
| `GET` | `/v1/storefront/:slug` | Returns public business settings + active products (**strictly strips `costPrice`**) |
| `GET` | `/v1/storefront/:slug/media/:assetId` | Serves WebP media asset bytes for a public storefront |
| `POST` | `/v1/storefront/:slug/orders` | Creates a storefront order inside `/tenants/{tenantId}/onlineOrders` |
| `POST` | `/v1/storefront/:slug/analytics` | Records storefront view, product view, WhatsApp click, or checkout conversion |

---

## 3. Authenticated Tenant Endpoints (`saas-worker`)

| Method | Route | Role Scope | Description |
|---|---|---|---|
| `POST` | `/v1/tenant/lease` | Tenant Member | Signs a 7-day HMAC offline entitlement lease JWT |
| `POST` | `/v1/tenant/users` | Tenant `ADMIN` | Creates staff Auth account + `/tenants/{tenantId}/users/{uid}` within `maxUsers` quota |
| `PATCH` | `/v1/tenant/users/:uid` | Tenant `ADMIN` | Updates staff role, branch assignment, or active/suspended status |
| `POST` | `/v1/tenant/users/:uid/reset-password` | Tenant `ADMIN` | Sets a new password for a staff member in Firebase Auth |
| `DELETE` | `/v1/tenant/users/:uid` | Tenant `ADMIN` | Removes staff account from Firebase Auth and tenant doc |
| `POST` | `/v1/notify` | Tenant Member | Sends FCM push notifications to active devices in the caller's tenant |
| `GET` | `/v1/billing/accounts` | Tenant Member | Fetches Indelible receiving numbers (**Airtel Money**, **TNM Mpamba**, **NBS**, **NBM**) |
| `POST` | `/v1/billing/manual-payment` | Tenant `ADMIN` | Submits external payment `txRef` (`PENDING`) for Super Admin review |
| `GET` | `/v1/billing/history` | Tenant Member | Lists recent payment submissions for the tenant |
| `POST` | `/v1/support/tickets` | Tenant Member | Creates a platform support ticket |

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
| `GET` | `/v1/admin/overview` | Returns registered tenants, status distribution, MRR metrics, pending payments, and support tickets |
| `PATCH` | `/v1/admin/tenants/:tenantId` | Updates tenant `subscriptionStatus`, `packageId`, or extends `currentPeriodEnd` |
| `POST` | `/v1/admin/payments/:txRef/review` | Approves (`APPROVED`) or rejects (`REJECTED`) an external payment; extends period by 30d/365d on approval |
| `PUT` | `/v1/admin/billing-accounts` | Updates receiving Airtel Money, TNM Mpamba, NBS Bank, and National Bank details |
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
