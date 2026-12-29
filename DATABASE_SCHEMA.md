# Database Schema — Multi-Tenant Firestore & Cloudflare D1

**MsikaFlo** stores business and platform state across **Google Cloud Firestore** (multi-tenant path isolation under `/tenants/{tenantId}/...` on Spark Free Tier) and **Cloudflare D1 SQLite** (`msikaflo-passkeys` for WebAuthn public keys).

> **Jurisdiction:** Republic of Malawi  
> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **Version:** 3.1.0  
> **Last updated:** 29 December 2026

---

## 1. Platform Control-Plane Collections (Root Level)

Written exclusively by `saas-worker` via Firebase Admin REST credentials; strict read rules in [firestore.rules](file:///C:/MsikaFlo/firestore.rules):

### `packages/{packageId}` (`basic`, `professional`, `enterprise`)
| Field | Type | Description |
|---|---|---|
| `id` | string | Package identifier (`basic`, `professional`, `enterprise`) |
| `name` | string | Display name |
| `tagline` | string | Summary text shown on `/welcome` & `/register` |
| `monthlyPriceMwk` | number | Monthly price (`10000`, `20000`, `40000`) |
| `annualPriceMwk` | number | Annual price (`100000`, `200000`, `400000`) |
| `trialDays` | number | Default `14` |
| `isActive` | boolean | Visibility flag |
| `entitlements` | map | `maxBranches`, `maxUsers`, `maxProducts`, `maxEmployees`, `creditsEnabled`, `payrollEnabled`, `stationeryEnabled`, `storefrontEnabled`, `pushNotificationsEnabled`, `passkeysEnabled`, `aiFinderEnabled`, `fullReportsEnabled` |

### `tenants/{tenantId}`
| Field | Type | Description |
|---|---|---|
| `id` | string | URL-safe tenant ID (e.g. `jef-investment`) |
| `businessName` | string | Registered business name |
| `ownerUid` | string | Owner's Firebase Auth UID |
| `ownerEmail` / `ownerPhone` | string | Primary owner contact details |
| `storeSlug` | string | Public storefront URL slug (`/s/:slug`) |
| `packageId` | string | `basic` \| `professional` \| `enterprise` |
| `billingCycle` | string | `monthly` \| `annual` \| `lifetime` |
| `subscriptionStatus` | string | `trial` \| `active` \| `grace` \| `suspended` |
| `licenceType` / `isLifetime` | string / boolean | `LIFETIME` + `true` when permanently licensed on hosted MsikaFlo (`expiryDisabled: true`) |
| `trialEndsAt` / `currentPeriodEnd` / `graceEndsAt` | number | Unix millisecond timestamps |
| `entitlements` | map | Effective feature flags & quota limits |
| `createdAt` / `updatedAt` | number | Audit timestamps |

### Other Control-Plane Collections
- **`storeSlugs/{slug}`:** Maps public storefront slugs to `{ tenantId, businessName, isActive }`.
- **`payments/{txRef}`:** External payment submissions (`tenantId`, `channel` [`AIRTEL_MONEY` | `TNM_MPAMBA` | `NBS_BANK` | `NBM_BANK`], `referenceCode`, `payerPhoneOrAccount`, `amountMwk`, `packageId`, `billingCycle`, `planType` [`MONTHLY_SUBSCRIPTION` | `ANNUAL_SUBSCRIPTION` | `LIFETIME_LICENCE`], `proofDataUrl`, `legalAcceptanceId`, `status` [`PENDING` | `APPROVED` | `REJECTED`], `reviewedBy`, `reviewedAt`, `rejectionReason`).
- **`supportTickets/{ticketId}`:** Tenant support requests (`tenantId`, `subject`, `message`, `status`, `adminNote`).
- **`platformConfig/billingAccounts` & `platformConfig/lifetimeConfig`:** Receiving Airtel Money, TNM Mpamba, NBS Bank, and National Bank (Mo626) numbers plus configurable Lifetime Licence pricing, currency, and instructions.
- **`legalDocuments/{docKey}` (+ `/versions/{versionId}`) & `legalAcceptances/{acceptanceId}`:** Managed legal policies (`DRAFT`, `PUBLISHED`, `SUPERSEDED`, `ARCHIVED`), immutable historical snapshots with `SHA-256` hashes, and tenant legal consent audit trail.
- **`platformNotifications/{notifId}`**, **`trialPhones/{normalizedPhone}`**, **`provisioningLogs`**, **`platformAuditLogs`:** Anti-trial-abuse, Super Admin alerts, and platform audit records (worker-only client writes blocked via `firestore.rules`).

---

## 2. Tenant Data-Plane Subcollections (`/tenants/{tenantId}/...`)

Every operational document lives strictly inside `/tenants/{tenantId}/`:

| Subcollection | Document ID | Purpose |
|---|---|---|
| `settings` | `general` | Store identity, currency (`MWK`), tax settings, WhatsApp number, business lock hours, logo media ref |
| `users` | `{uid}` | Staff profile (`username`, `name`, `role` [`ADMIN`\|`MANAGER`\|`CASHIER`], `branchId`, `isActive`, `isSuspended`, `fcmTokens`) |
| `users/{uid}/heldCarts` | `{cartId}` | Cross-device paused POS carts |
| `products` | `{productId}` | SKU, category, `costPrice`, `sellingPrice`, `stock`, `reorderLevel`, `barcode`, `imageRef`, `isService` |
| `media` | `{assetId}` | Zero-egress compressed WebP data URI payloads (`dataUrl`, `mimeType`, `bytes`, `createdAt`) |
| `sales` | `{saleId}` | Completed invoices (`invoiceNumber`, `items`, `total`, `paymentMethod`, `cashier`, `branchId`, `status`) |
| `expenses` | `{expenseId}` | Operating expenses & staff advances |
| `stationeryServices` | `{serviceId}` | Print/copy services with raw material unit costing & stock deduction rules |
| `employees` | `{employeeId}` | HR staff directory + subcollections for attendance, salary advances, and payslips |
| `branches` | `{branchId}` | Multi-branch store locations & contact metadata |
| `onlineOrders` | `{orderId}` | Customer orders submitted via `/s/:slug` storefront |
| `storefrontAnalytics` | `overview` / `YYYY-MM-DD` | Daily & cumulative storefront visits, product clicks, and WhatsApp checkouts |
| `auditLogs` | `{logId}` | Tenant operational & security audit trail |
| `passwordRequests` | `{requestId}` | Staff password change requests (`PENDING`/`APPROVED`/`REJECTED`) |
| `mraPayments` | `{paymentId}` | Optional monthly & annual Malawi Revenue Authority (MRA) tax payment logs (`year`, `month`, `taxType`, `amount`, `prnNumber`, `receiptNumber`) when `mraTaxEnabled` is turned on |
| `notifications` | `{notifId}` | Customer Notification Centre entries (Monthly/Annual/Lifetime approval congratulations, rejections, legal updates, expiry reminders) |
| `legalAcceptances` | `{acceptanceId}` | Tenant-scoped mirror of legal consent acceptances (`documentId`, `documentVersion`, `documentHash`, `acceptedAt`, `userId`) |

---

## 3. Cloudflare D1 Relational Schema (`passkey-worker/migrations/`)

Managed by `0001_initial.sql`, `0002_multi_tenant.sql`, and `0003_backfill_legacy_tenant.sql`:
- **`passkeys`:** `id` (PK), `tenant_id` (indexed with `user_id` via `idx_passkeys_tenant_user`), `user_id`, `email`, `public_key` (BLOB), `counter`, `transports`, `device_name`, `created_at`, `last_used_at`.
- **`challenges`:** `challenge` (PK), `user_id`, `email`, `type` (`registration`/`authentication`), `expires_at`.
