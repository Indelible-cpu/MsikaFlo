# Software Requirements Specification (SRS)
## MsikaFlo — Enterprise Business Management & Point of Sale System

**Standard:** Conforms to ISO/IEC/IEEE 29148:2018 & IEEE 830-1998  
**Document Reference:** SRS-MSIKAFLO-2026-V2.5  
**Developer:** Indelible Technologies  
**Client Organization:** MsikaFlo  
**Jurisdiction:** Republic of Malawi  
**Version:** 2.5.1  
**Status:** Approved & Released  
**Date:** November 2026  

---

## 1. Introduction

### 1.1 Purpose
This Software Requirements Specification (SRS) establishes the complete functional and non-functional requirements for the **MsikaFlo** Enterprise Resource Planning (ERP) and Point of Sale (POS) system. It serves as the definitive engineering baseline for developers, quality assurance engineers, system administrators, and executive stakeholders.

### 1.2 Document Conventions
- **Requirement Identifiers:** Tagged as `[REQ-XXX-NNN]`, where `XXX` denotes the domain subsystem and `NNN` represents a unique sequence number.
- **Priority Ratings:** Tagged as `[P1 - Critical]`, `[P2 - High]`, `[P3 - Medium]`, or `[P4 - Low]`.
- **Compliance Wording:** The terms *shall* (mandatory requirement), *should* (recommended best practice), and *may* (optional feature) conform to IEEE 29148 guidelines.

### 1.3 Intended Audience
- **Core Engineering:** Frontend, Edge Worker, and Cloud Infrastructure Engineers.
- **Operations & QA:** Quality Assurance Testers and Release Managers.
- **Business Operations:** MsikaFlo Store Managers, Branch Cashiers, and Executive Directors.

### 1.4 Project Scope
MsikaFlo is a hybrid cloud-connected, offline-first enterprise management suite designed to replace manual retail logs and paper bookkeeping in Malawian retail, stationery, and technology repair centers. Key capabilities include:
- Hardware biometric passkey authentication (FIDO2 / WebAuthn).
- Offline-resilient transaction queueing with automated conflict resolution.
- Dynamic inventory management, unit-costing for print and stationery manufacturing.
- Multi-branch administration and WhatsApp-integrated storefront ordering.

### 1.5 References
- ISO/IEC/IEEE 29148:2018 Systems and Software Engineering — Life cycle processes — Requirements engineering.
- IEEE Std 830-1998 Recommended Practice for Software Requirements Specifications.
- W3C Web Authentication: An API for accessing Public Key Credentials Level 2 (WebAuthn).
- OWASP Application Security Verification Standard (ASVS) 4.0.

---

## 2. Overall Description

### 2.1 Product Perspective
MsikaFlo operates as a client-side Progressive Web App (PWA) with dual-edge backing:
1. **Application Tier:** React 19 + TypeScript 5 single-page application built using Vite 6 and Tailwind CSS 4, deployed globally across Firebase Hosting CDN edges.
2. **State & Local Persistence Tier:** Zustand 5 state stores coupled with browser IndexedDB (`idb`) and encrypted `localStorage` cache for complete zero-network resilience.
3. **Data Tier:** Firebase Firestore (real-time synchronized cloud document datastore) accompanied by Cloudflare Workers and D1 SQLite edge database for biometric passkey challenges.

```mermaid
graph TD
    User([End User / Cashier / Manager]) -->|HTTPS / PWA| CDN[Firebase Hosting CDN Edge]
    CDN --> ClientApp[React 19 Frontend PWA]
    ClientApp <-->|Local Cache / IndexedDB| OfflineEngine[Offline Sync Queue Engine]
    ClientApp <-->|FIDO2 WebAuthn API| EdgeWorker[Cloudflare Passkey Edge Worker]
    EdgeWorker <-->|D1 SQL| PasskeyDB[(Cloudflare D1 Database)]
    OfflineEngine <-->|WebSocket / HTTPS| Firestore[(Firebase Firestore Cloud DB)]
    ClientApp <-->|Assets & Photos| CloudStorage[(Firebase Storage)]
```

### 2.2 User Personas

| Persona | Title / Role | Access Level | Primary Goals & Behaviors |
|---|---|---|---|
| **P-01: Chisomo** | Lead Cashier | `CASHIER` | High-speed checkout, barcode scanning, print invoice issuance, cash handling, and offline queue submission during power/network outages. |
| **P-02: Kondwani** | Branch Manager | `MANAGER` | Stock replenishment, pricing adjustments, stationery unit costing, expense approval, and daily reconciliation reports. |
| **P-03: Alinane** | Executive Admin | `ADMIN` | Global user management, biometric credential provisioning, branch creation, audit log inspection, and profit/loss analytics. |
| **P-04: Thoko** | Retail Customer | `PUBLIC` | Browses online catalog at `/store`, selects products, and dispatches pre-filled shopping orders directly to staff WhatsApp. |

### 2.3 Operating Environment
- **Client Hardware:** Standard Android tablets/smartphones (Android 10+), Windows 10/11 POS terminals, Apple iPadOS / iOS devices.
- **Client Browsers:** Chromium 110+, Safari 16+, Firefox 115+ (Desktop & Mobile).
- **Network Constraints:** Seamless execution in low-bandwidth (2G/3G) and high-latency environments with automated failover to 100% offline mode.

---

## 3. Functional Requirements

### 3.1 Authentication & Access Control (AUTH)
- `[REQ-AUTH-001]` **[P1 - Critical]** The system shall authenticate users via Firebase Authentication using email and password credentials.
- `[REQ-AUTH-002]` **[P1 - Critical]** The system shall support FIDO2 / WebAuthn biometric passkeys across Android Fingerprint, Windows Hello, and iOS Touch ID/Face ID.
- `[REQ-AUTH-003]` **[P1 - Critical]** When internet connectivity is absent, the system shall permit authenticated access if the entered password matches the salted SHA-256 hash stored in the local encrypted cache.
- `[REQ-AUTH-004]` **[P2 - High]** The system shall enforce Role-Based Access Control (RBAC) restricting views and state modifications based on user roles (`ADMIN`, `MANAGER`, `CASHIER`).

### 3.2 Point of Sale & Offline Processing (POS)
- `[REQ-POS-001]` **[P1 - Critical]** The POS terminal shall process sales transactions without active network connectivity, persisting completed sales to IndexedDB with status `PENDING_SYNC`.
- `[REQ-POS-002]` **[P1 - Critical]** The system shall automatically drain the offline transaction queue to Firestore immediately upon detecting browser `online` network events.
- `[REQ-POS-003]` **[P2 - High]** The system shall generate digital and printable thermal receipts formatted with receipt number, itemized line totals, taxes, and timestamp.
- `[REQ-POS-004]` **[P2 - High]** The POS module shall support payment methods: Cash, Airtel Money, Mpamba, Bank Transfer, and Customer Credit.

### 3.3 Inventory & Print Shop Manufacturing (INV)
- `[REQ-INV-001]` **[P1 - Critical]** The system shall maintain real-time inventory balances across branches, decrementing quantities immediately upon sale completion.
- `[REQ-INV-002]` **[P2 - High]** The system shall trigger visual warnings when an SKU balance falls below its configured minimum reorder threshold.
- `[REQ-INV-003]` **[P2 - High]** The Stationery module shall calculate dynamic unit costs factoring paper stock, ink usage, electricity, labor, and machine depreciation.

### 3.4 WhatsApp Storefront & Catalog (STORE)
- `[REQ-STORE-001]` **[P2 - High]** The system shall publish an unauthenticated public storefront at `/store` showcasing live inventory and pricing.
- `[REQ-STORE-002]` **[P3 - Medium]** The storefront shall compile cart selections into formatted URI-encoded WhatsApp messages routed to the business hotline.

---

## 4. Data Dictionary

### 4.1 SaleRecord Entity
- `id` (`String` / UUID, Primary Key): Unique transaction identifier.
- `invoiceNumber` (`String`, Mandatory): Formatted human-readable serial (e.g. `INV-202611-0042`).
- `items` (`Array<SaleItem>`, Mandatory): Itemized list containing `productId`, `sku`, `name`, `unitPrice`, and `quantity`.
- `totalAmount` (`Number`, Float): Gross order amount in MWK.
- `paymentMethod` (`Enum`: `CASH`, `AIRTEL_MONEY`, `MPAMBA`, `BANK_TRANSFER`, `CREDIT`).
- `status` (`Enum`: `COMPLETED`, `PENDING_SYNC`, `REFUNDED`, `CANCELLED`).
- `branchId` (`String`, Foreign Key): Branch where the transaction originated.
- `cashierId` (`String`, Foreign Key): User ID of the operating cashier.
- `createdAt` (`Timestamp` / ISO8601): Exact creation timestamp.

### 4.2 Product Entity
- `id` (`String`, Primary Key): Firestore document ID.
- `barcode` (`String`, Optional): EAN-13 / Code-128 physical barcode value.
- `name` (`String`, Mandatory): Item title.
- `category` (`String`): Classification (e.g. Stationery, Electronics, Repair Parts).
- `costPrice` (`Number`): Acquisition or manufacturing cost in MWK.
- `sellingPrice` (`Number`): Retail price in MWK.
- `stock` (`Integer`): Current quantity on hand.
- `minStock` (`Integer`): Reorder warning threshold.

---

## 5. Mermaid Sequence Flows

### 5.1 FIDO2 WebAuthn Biometric Login Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Staff User
    participant App as React 19 Frontend
    participant Edge as Cloudflare Passkey Worker
    participant Auth as WebAuthn Authenticator (Fingerprint/PIN)
    participant D1 as Cloudflare D1 Database

    Staff->>App: Clicks "Sign in with Biometrics"
    App->>Edge: GET /api/passkey/generate-options?email=user@msikaflo.mw
    Edge->>D1: Query public key credential challenges
    Edge-->>App: 200 OK (Challenge payload, RpID, AllowedCredentials)
    App->>Auth: navigator.credentials.get({ publicKey })
    Auth-->>Staff: Prompts Fingerprint / PIN / Touch ID
    Staff->>Auth: Biometric Scan Successful
    Auth-->>App: Signed Assertion Object (signature, authenticatorData)
    App->>Edge: POST /api/passkey/verify-authentication
    Edge->>D1: Validate signature against stored public key
    Edge-->>App: 200 OK (JWT Session Token & User Profile)
    App->>Staff: Seamless Redirect to POS / Dashboard
```

### 5.2 Offline Transaction Queue & Reconciliation Flow

```mermaid
sequenceDiagram
    autonumber
    actor Cashier as Cashier
    participant Terminal as POS UI Component
    participant Storage as IndexedDB (Offline Storage)
    participant Engine as Offline Sync Engine
    participant Firestore as Firebase Firestore Cloud

    Note over Terminal,Storage: Device is Offline (No Internet)
    Cashier->>Terminal: Complete Sale (MWK 15,000 Cash)
    Terminal->>Storage: Store transaction [status: PENDING_SYNC]
    Terminal-->>Cashier: Print Offline Receipt & Clear Cart
    
    Note over Terminal,Firestore: Internet Restored (Online Event Fired)
    Engine->>Storage: Scan pending transactions
    Storage-->>Engine: Returns 3 PENDING_SYNC sales
    loop For each pending transaction
        Engine->>Firestore: batch.set(salesDoc) & batch.update(stockDoc)
        Firestore-->>Engine: 200 OK Write Acknowledged
        Engine->>Storage: Update status to COMPLETED
    end
    Engine-->>Terminal: Toast Notification ("3 offline sales synced successfully")
```

---

## 6. Requirements Traceability Matrix (RTM)

| Requirement ID | Module | Priority | Target Implementation | Test Case Verification |
|---|---|---|---|---|
| `REQ-AUTH-001` | Auth | P1 - Critical | `src/context/AuthContext.tsx` | `TC-AUTH-001` |
| `REQ-AUTH-002` | Auth | P1 - Critical | `passkey-worker/src/index.ts` | `TC-AUTH-002` |
| `REQ-AUTH-003` | Auth | P1 - Critical | `src/utils/offlineAuth.ts` | `TC-AUTH-003` |
| `REQ-AUTH-004` | Auth | P2 - High | `src/components/ProtectedRoute.tsx` | `TC-AUTH-004` |
| `REQ-POS-001` | POS | P1 - Critical | `src/pages/POS.tsx` | `TC-POS-001` |
| `REQ-POS-002` | POS | P1 - Critical | `src/services/offlineSync.ts` | `TC-POS-002` |
| `REQ-POS-003` | POS | P2 - High | `src/components/ReceiptPrinter.tsx` | `TC-POS-003` |
| `REQ-INV-001` | Inventory | P1 - Critical | `src/stores/inventoryStore.ts` | `TC-INV-001` |
| `REQ-INV-003` | Stationery | P2 - High | `src/pages/Stationery.tsx` | `TC-INV-002` |
| `REQ-STORE-001` | Storefront | P2 - High | `src/pages/Storefront.tsx` | `TC-STORE-001` |
