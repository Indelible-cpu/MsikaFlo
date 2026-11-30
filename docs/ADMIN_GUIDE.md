# Staff & Administrator Operations Handbook
## MsikaFlo — Internal Operations Manual & Runbook

**Document Reference:** OPS-MSIKAFLO-2026-V2.5  
**Audience:** System Administrators, Store Managers, Operations Staff  
**Jurisdiction:** Republic of Malawi  
**Version:** 2.5.1  
**Last Updated:** November 2026  

---

## 1. System Access & Authentication

### 1.1 Logging into the Administrative Console
The administrative interface is accessible via the web portal or installed PWA at `/admin` (or `/settings` when already authenticated).

1. Navigate to the secure portal domain or launch the MsikaFlo desktop/mobile PWA.
2. Enter your authorized corporate email address and master password, or tap **Sign in with Biometrics** (Fingerprint, Windows Hello, or Touch ID / Face ID).
3. If logging in from a trusted personal workstation, check **Remember Me** to maintain local session persistence. If operating on a shared retail terminal, ensure **Remember Me** is unchecked so the session terminates upon browser closure.

### 1.2 Administrative Role Privileges
MsikaFlo implements strict Role-Based Access Control (RBAC):

| Role | Access Scope | Allowed Operations |
|---|---|---|
| `ADMIN` | Global (All Branches) | Full access: User provisioning, branch management, master pricing, profit/loss audit, system lockdown settings, passkey registration, and broadcast dispatches. |
| `MANAGER` | Assigned Branch | Inventory adjustments, stationery unit costing, expense logging, attendance review, and cashier drawer reconciliation. |
| `CASHIER` | Terminal Level | Point of Sale (POS) checkout, receipt re-printing, offline queue creation, and customer credit recording. |

---

## 2. Inbound Client Leads & Customer Orders

### 2.1 Managing WhatsApp Storefront Orders
Customers browsing the public catalog at `/store` submit pre-formatted orders directly to branch WhatsApp lines.
1. When an incoming order arrives, open **Online Orders** (`/orders`).
2. Verify customer identity, phone number, and requested stock availability in the **Inventory** panel.
3. If confirmed, click **Convert to Sale** to populate the POS terminal, select the payment gateway (Airtel Money, Mpamba, Bank Transfer, or Cash on Delivery), and generate the final invoice.

### 2.2 Client Inquiries & Lead Tracking
- Client repair inquiries originating from Phone Tech Solutions are logged under **Repairs / Services** (`/services`).
- Update lead status from `RECEIVED` → `DIAGNOSED` → `AWAITING_PARTS` → `COMPLETED` → `COLLECTED`.
- Automated SMS/WhatsApp notifications can be triggered at each milestone to inform clients of device readiness.

---

## 3. Subscriber Growth & Broadcast Dispatching

### 3.1 Monitoring Customer & Subscriber Growth
Under **Customers & Subscribers** in the Admin dashboard:
- View real-time metrics on registered customer accounts, WhatsApp subscribers, and VIP credit accounts.
- Filter client cohorts by branch, total lifetime spend (MWK), and purchase frequency.
- Export customer contact directories to CSV for marketing analysis.

### 3.2 Dispatching BCC Newsletter & Promotional Broadcasts
For store promotions, price changes, or holiday operational notices:
1. Navigate to **Admin Console → Communications & Broadcasts**.
2. Select target recipient audience: `All Customers`, `WhatsApp Store Subscribers`, or `Credit Account Holders`.
3. Compose the message:
   - **Email Broadcast:** Processed via SMTP integration with automated BCC chunking (batches of 50 recipients per dispatch) to prevent spam blacklisting and protect client privacy.
   - **WhatsApp Broadcast:** Generates direct dispatch links for staff broadcast lists.
4. Click **Preview Broadcast**, verify the test message in your personal inbox, and click **Dispatch Broadcast**.

---

## 4. Multi-Branch Operations & Staff Management

### 4.1 Branch Switching & Allocation
- Administrators can switch branches via the top header dropdown to view branch-specific revenue, stock balances, and expense reports.
- To add a new branch:
  1. Go to **Settings → Branch Management**.
  2. Click **Create Branch**, supply the branch name (e.g. *MsikaFlo Blantyre Hub*), physical address, contact phone, and operating currency.
  3. Assign initial branch managers and cashiers.

### 4.2 Staff Attendance & Salary Advances
- **Attendance Register:** Cashiers clock in upon opening their terminal. Managers can mark statuses (`PRESENT`, `ABSENT`, `LEAVE`) under **Staff HR** (`/employees`).
- **Salary Advances:** When a staff advance is issued, record the disbursement under **Advances**. The system automatically factors approved advances into end-of-month payslip generation.

---

## 5. Daily End-of-Day (EOD) Reconciliation

At the end of each business day:
1. Ensure all offline terminals have connected to the internet and confirmed **"All transactions synchronized"** (queue depth: 0).
2. Open **Daily Reconciliation** under **Reports**.
3. Count physical cash in drawer and match against the Cash Total displayed in the POS report.
4. Reconcile Airtel Money and Mpamba agent statements against mobile payments logged.
5. Click **Close Day & Lock Register** to archive the daily ledger.
