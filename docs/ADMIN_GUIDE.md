# Staff & Platform Administration Handbook
## MsikaFlo — Tenant Operations & Indelible Super Admin Runbook

**Document Reference:** OPS-MSIKAFLO-2026-V3.1  
**Audience:** Indelible Super Admins, Tenant Business Admins, Store Managers, Staff  
**Jurisdiction:** Republic of Malawi  
**Version:** 3.1.0  
**Last Updated:** 29 December 2026

---

## 1. Access Tiers & Role-Based Control

MsikaFlo separates **Indelible Technologies Platform Administration (`/admin`)** from **Tenant Business Operations**:

| Role / Claim | Access Scope | Allowed Operations |
|---|---|---|
| **Super Admin** (`isSuperAdmin: true`, standalone account `indelibletechnologiesmw@gmail.com`) | Platform-wide (`/admin`) | View registered businesses, MRR metrics, and provisioning counts; approve/reject external payment references; suspend/activate/extend tenants; edit receiving payment accounts and plan limits; resolve support tickets. |
| **Tenant `ADMIN`** | Single Tenant (`/tenants/{tenantId}/...`, All Branches) | POS, Inventory, Sales, Expenses, Credits, HR/Payroll, Stationery, Branches, Online Orders, Settings, Staff provisioning (`/v1/tenant/users`), and Subscription Billing (`/billing`). |
| **Tenant `MANAGER`** | Single Tenant (Assigned Branch) | Inventory management, stationery services, employee management, sales/expenses, and online order fulfillment. |
| **Tenant `CASHIER`** | Terminal Level | POS checkout, sales viewing, expenses entry, online order handling, and offline transaction queuing. |

---

## 2. Indelible Super Admin Operations (`/admin`)

1. Sign in with the dedicated standalone Super Admin account (`indelibletechnologiesmw@gmail.com`). Users with `isSuperAdmin: true` and no `tenantId` are routed automatically to `/admin`.
2. **Reviewing External Payments (Monthly, Annual & Lifetime):**
   - Open the **Payments** queue on `/admin` and filter by status (`Pending`, `Verified`, `Rejected`) or plan (`Monthly`, `Annual`, `Lifetime`).
   - Click **View Proof** to inspect uploaded receipts and verify the customer's **Airtel Money**, **TNM Mpamba**, **NBS Bank**, or **National Bank (Mo626)** Transaction ID against your bank/mobile money statement.
   - Click **Approve Payment** (activates Monthly 30d, Annual 365d, or permanent hosted **Lifetime Licence** atomically and dispatches the customer's personalised congratulatory notification) or **Reject Payment** with a required reason.
3. **Managing Tenants & Lifetime Entitlements:** Suspend overdue/abusive accounts, extend trials/subscriptions, or grant/revoke a **Lifetime Licence** with a mandatory audit reason (note: Lifetime Hosted Licence grants permanent hosted access only—never source code or infrastructure ownership).
4. **Legal & Compliance Console (`/admin` → Legal):** Edit draft policies, preview content, publish immutable versioned releases across the 7 legal agreements, trigger re-acceptance prompts, and inspect customer acceptance logs.
5. **Updating Platform Billing Accounts & Pricing:** Update Indelible's receiving accounts, Lifetime Licence pricing/instructions, or package limits/prices directly from the Super Admin tabs.

---

## 3. Tenant Admin Daily Operations

- **Staff Provisioning (`Settings → User Management`):** Create, edit roles, reset passwords, or remove cashiers/managers up to your active plan's `maxUsers` cap.
- **WhatsApp Storefront & Orders (`/online-orders`):** Share your public catalog link `https://msikaflo.web.app/s/<your-slug>`. Incoming storefront orders appear in **Online Orders** for verification and conversion into completed POS sales.
- **Subscription Billing (`/billing`):** Track remaining trial/subscription days, view active receiving payment accounts, submit external payment references, and open support tickets to Indelible Technologies.
