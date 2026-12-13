# Staff & Platform Administration Handbook
## MsikaFlo — Tenant Operations & Indelible Super Admin Runbook

**Document Reference:** OPS-MSIKAFLO-2026-V3.0  
**Audience:** Indelible Super Admins, Tenant Business Admins, Store Managers, Staff  
**Jurisdiction:** Republic of Malawi  
**Version:** 3.0.0  
**Last Updated:** 13 December 2026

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
2. **Reviewing External Payments:**
   - Open the **Pending Payments** queue on `/admin`.
   - Verify the customer's **Airtel Money**, **TNM Mpamba**, **NBS Bank**, or **National Bank (Mo626)** Transaction ID against your bank/mobile money statement.
   - Click **Approve** (activates/extends tenant `currentPeriodEnd` by 30 days monthly or 365 days annual + 5-day paid grace) or **Reject** with a clear note.
3. **Managing Tenants:** Suspend overdue/abusive accounts, extend trial/subscription periods manually, or adjust assigned package tiers (`basic`, `professional`, `enterprise`).
4. **Updating Platform Billing Accounts & Pricing:** Update Indelible's receiving phone/account numbers or package prices/limits directly from the Super Admin tabs.

---

## 3. Tenant Admin Daily Operations

- **Staff Provisioning (`Settings → User Management`):** Create, edit roles, reset passwords, or remove cashiers/managers up to your active plan's `maxUsers` cap.
- **WhatsApp Storefront & Orders (`/online-orders`):** Share your public catalog link `https://msikaflo.web.app/s/<your-slug>`. Incoming storefront orders appear in **Online Orders** for verification and conversion into completed POS sales.
- **Subscription Billing (`/billing`):** Track remaining trial/subscription days, view active receiving payment accounts, submit external payment references, and open support tickets to Indelible Technologies.
