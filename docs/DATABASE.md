# Database Operations & Architecture Manual
## MsikaFlo — PostgreSQL, Prisma ORM & Cloud Datastores

**Document Reference:** DB-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** November 2026  

---

## 1. Database Architecture Overview

MsikaFlo employs a hybrid persistence strategy designed for high-availability offline POS operations and structured enterprise relational reporting:

1. **Cloud Real-Time Datastore (Firebase Firestore):** Powers the client-side PWA with bidirectional document synchronization, collection queries, and offline indexed persistence.
2. **Relational Enterprise Store (PostgreSQL / Neon):** Houses relational schemas, historical audit ledgers, complex analytics queries, and backend migrations managed via **Prisma ORM**.
3. **Edge Cryptographic Store (Cloudflare D1 SQLite):** Isolated, low-latency relational edge database for WebAuthn/FIDO2 passkey challenges and public key credential storage.

---

## 2. PostgreSQL Connection Pooling Architecture

To prevent connection exhaustion when multiple serverless workers or backend instances query the relational database, two distinct database connection strings are maintained:

### 2.1 Connection Variables
- `POSTGRES_URL` (Pooled Connection):
  - Points to PgBouncer / Neon pooled endpoint (port 6543 or `-pooler` subdomain).
  - Used for standard runtime application transactions, queries, and API endpoints.
  - Limits database process memory consumption under sudden retail transaction spikes.
- `DIRECT_URL` (Direct Connection):
  - Bypasses connection poolers to establish a raw session on PostgreSQL port 5432.
  - **Mandatory** for executing Prisma schema migrations (`prisma db push`, `prisma migrate deploy`), advisory locks, and long-running backup operations.

### 2.2 Configuration in `prisma/schema.prisma`

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("POSTGRES_URL")
  directUrl = env("DIRECT_URL")
}

generator client {
  provider = "prisma-client-js"
}
```

---

## 3. Prisma Relational Data Models

The relational schema formalizes core enterprise entities:

```prisma
model User {
  id           String      @id @default(uuid())
  email        String      @unique
  name         String
  role         Role        @default(CASHIER)
  branchId     String?
  branch       Branch?     @relation(fields: [branchId], references: [id])
  sales        Sale[]
  createdAt    DateTime    @default(now())
  updatedAt    DateTime    @updatedAt

  @@index([email])
}

model Branch {
  id           String      @id @default(uuid())
  name         String
  location     String
  users        User[]
  sales        Sale[]
  inventory    Inventory[]
  createdAt    DateTime    @default(now())
}

model Inventory {
  id           String      @id @default(uuid())
  sku          String      @unique
  name         String
  category     String
  costPrice    Decimal     @db.Decimal(12, 2)
  sellingPrice Decimal     @db.Decimal(12, 2)
  stockQuantity Int        @default(0)
  minThreshold Int         @default(5)
  branchId     String
  branch       Branch      @relation(fields: [branchId], references: [id])
  createdAt    DateTime    @default(now())
  updatedAt    DateTime    @updatedAt

  @@index([branchId, sku])
}

model Sale {
  id            String      @id @default(uuid())
  invoiceNumber String      @unique
  totalAmount   Decimal     @db.Decimal(12, 2)
  paymentMethod PaymentType
  status        SaleStatus  @default(COMPLETED)
  cashierId     String
  cashier       User        @relation(fields: [cashierId], references: [id])
  branchId      String
  branch        Branch      @relation(fields: [branchId], references: [id])
  items         SaleItem[]
  createdAt     DateTime    @default(now())

  @@index([branchId, createdAt])
}

model SaleItem {
  id        String   @id @default(uuid())
  saleId    String
  sale      Sale     @relation(fields: [saleId], references: [id], onDelete: Cascade)
  sku       String
  quantity  Int
  unitPrice Decimal  @db.Decimal(12, 2)
}

enum Role {
  ADMIN
  MANAGER
  CASHIER
}

enum PaymentType {
  CASH
  AIRTEL_MONEY
  MPAMBA
  BANK_TRANSFER
  CREDIT
}

enum SaleStatus {
  COMPLETED
  PENDING_SYNC
  REFUNDED
  CANCELLED
}
```

---

## 4. Migration Workflows & Prisma Studio

### 4.1 Running Schema Migrations
Always perform migrations using the direct database connection to avoid pooler transaction blocks:

```bash
# Push schema updates directly during staging/testing
export DATABASE_URL=$DIRECT_URL
npx prisma db push

# Generate updated Prisma Client TypeScript interfaces
npx prisma generate
```

### 4.2 Visual Data Inspection with Prisma Studio
To inspect database records, debug inventory anomalies, or review audit trails visually:

```bash
npx prisma studio
# Launches visual database management UI at http://localhost:5555
```

---

## 5. PostgreSQL Backup & Restore Runbook

### 5.1 Manual Backup via `pg_dump`
To create a consistent, compressed logical database backup:

```bash
# Set credentials
export PGPASSWORD="your_secure_db_password"

# Execute pg_dump using direct connection
pg_dump \
  -h your-db-host.neon.tech \
  -U your_username \
  -d neondb \
  -p 5432 \
  -F c \
  -b \
  -v \
  -f "msikaflo_backup_$(date +%Y%m%d_%H%M%S).dump"
```

### 5.2 Database Restoration via `pg_restore`
To restore a snapshot into an empty staging or recovery database:

```bash
pg_restore \
  -h your-db-host.neon.tech \
  -U your_username \
  -d neondb_recovery \
  -p 5432 \
  -v \
  --clean \
  --if-exists \
  "msikaflo_backup_20261130_210000.dump"
```

---

## 6. Firestore Real-Time Collections & Offline Cache

In the client frontend, Firestore is initialized with persistent multi-tab cache enabled:

```typescript
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { app } from './firebase';

export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager()
  })
});
```

### Primary Firestore Collections:
- `sales`: Live transaction documents with offline queue synchronization status.
- `inventory`: Product catalog, SKU barcodes, category indexing, and branch stock levels.
- `expenses`: Operational expense records, petty cash receipts, and supplier payments.
- `employees`: Staff personnel profiles, emergency contacts, and daily attendance logs.
- `branches`: Location records, operating hours, and configuration metadata.
