# Database Operations & Architecture Manual
## MsikaFlo — Multi-Tenant Firestore & Cloudflare D1 Datastores

**Document Reference:** DB-MSIKAFLO-2026-V3.1  
**Version:** 3.1.0  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** 29 December 2026

---

## 1. Datastore Overview (100% Free-Tier Design)

MsikaFlo runs without paid relational servers or Cloud Storage egress fees by combining two datastores:

1. **Google Cloud Firestore (`jefinvestment-e1fc1`, Spark Free Tier):**
   - **Control Plane:** Root collections (`packages`, `tenants`, `storeSlugs`, `payments`, `supportTickets`, `platformConfig`, `legalDocuments`, `legalAcceptances`, `platformNotifications`, `trialPhones`, `provisioningLogs`, `platformAuditLogs`) managed by `saas-worker`.
   - **Tenant Data Plane:** Path-isolated tenant collections under `/tenants/{tenantId}/...`, synced offline-first via Firestore `persistentLocalCache` (`CACHE_SIZE_UNLIMITED`, `persistentMultipleTabManager`).
2. **Cloudflare D1 SQLite (`msikaflo-passkeys`):**
   - Stores WebAuthn/FIDO2 public keys (`passkeys`) and short-lived authentication challenges (`challenges`) scoped by `tenant_id`.

---

## 2. Multi-Tenant Firestore Topology

```text
/packages/{basic | professional | enterprise}
/storeSlugs/{slug}
/platformConfig/{billingAccounts | lifetimeConfig}
/payments/{txRef}
/supportTickets/{ticketId}
/legalDocuments/{docKey}/versions/{versionId}
/legalAcceptances/{acceptanceId}
/platformNotifications/{notifId}
/trialPhones/{normalizedPhone}
/provisioningLogs/{logId}
/platformAuditLogs/{logId}

/tenants/{tenantId}
  ├── settings/general
  ├── users/{uid}/heldCarts/{cartId}
  ├── products/{productId}
  ├── media/{assetId}
  ├── sales/{saleId}
  ├── expenses/{expenseId}
  ├── stationeryServices/{serviceId}
  ├── employees/{employeeId}/{attendance|advances|payslips}
  ├── branches/{branchId}
  ├── onlineOrders/{orderId}
  ├── storefrontAnalytics/{overview|YYYY-MM-DD}
  ├── notifications/{notifId}
  ├── legalAcceptances/{acceptanceId}
  ├── auditLogs/{logId}
  ├── passwordRequests/{requestId}
  └── mraPayments/{paymentId}       (optional MRA annual/monthly tax ledger)
```

### Security Enforcement (`firestore.rules`)
- All tenant reads/writes enforce `request.auth.token.tenantId == tenantId` and `isActiveTenantMember(tenantId)`.
- All operational writes verify `isTenantUsable(tenantId)` (`subscriptionStatus in ['trial', 'active', 'grace']`).
- Control-plane mutations (`tenants`, `packages`, `payments`, `storeSlugs`) are strictly `allow write: if false;` from the client SDK—only `saas-worker` mutates them using the Firebase Admin service account.
- Legacy root paths are closed (`match /{document=**} { allow read, write: if false; }`).

---

## 3. Zero-Egress Tenant Media (`mediaService.ts`)

Instead of relying on Firebase Storage (which requires Blaze billing for public/bucket egress), MsikaFlo compresses images client-side to WebP and stores them cleanly:
- Cached locally in IndexedDB (`msikaflo-media-v1`).
- Stored in `/tenants/{tenantId}/media/{assetId}` and referenced via `media:<assetId>`.
- Public storefronts resolve active logos/product images through `GET /v1/storefront/:slug/media/:assetId`.

---

## 4. Cloudflare D1 Passkeys Schema & Migrations

Migrations live in `passkey-worker/migrations/`:
- `0001_initial.sql` — Creates `passkeys` and `challenges` tables.
- `0002_multi_tenant.sql` — Adds `tenant_id TEXT` column and `idx_passkeys_tenant_user(tenant_id, user_id)`.
- `0003_backfill_legacy_tenant.sql` — Backfills `tenant_id = 'jef-investment'` for existing credentials.

Apply or inspect D1 tables via Wrangler or Cloudflare Dashboard D1 Console:
```bash
npx wrangler d1 execute msikaflo-passkeys --remote --file=passkey-worker/migrations/0002_multi_tenant.sql
```

---

## 5. Legacy Migration Utility (`saas-worker/scripts/`)

During production cutover, `saas-worker/scripts/migrate-legacy-to-tenant.mjs` copied JEF Investment's existing collections non-destructively into `/tenants/jef-investment/...` (664 documents) while keeping legacy root collections intact as a read-only cloud backup.
