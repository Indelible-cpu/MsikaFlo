# Quality Assurance & Testing Plan
## MsikaFlo — Comprehensive Verification & Test Specification

**Document Reference:** QA-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Target Environment:** Staging & Production PWA  
**Jurisdiction:** Republic of Malawi  
**Date:** November 2026  

---

## 1. Testing Strategy Overview

The testing regimen for **MsikaFlo** validates both connected cloud workflows and zero-connectivity offline operation. Quality assurance encompasses automated unit testing, end-to-end (E2E) integration, security verification, and performance/PWA compliance auditing.

### Key Quality Gates:
- **TypeScript Type Safety:** Zero compilation errors under `tsc --noEmit`.
- **Linter Hygiene:** Zero errors under `oxlint`.
- **Lighthouse Performance Benchmarks:** > 90 on Performance, Accessibility, Best Practices, and PWA criteria.

---

## 2. End-to-End (E2E) Test Suite: 10 Critical Test Cases

### TC-01: Responsive Mobile Navigation Drawer & Breakpoint Transition
- **Category:** UI / Responsiveness
- **Preconditions:** User is logged in on a mobile viewport (< 768px width).
- **Execution Steps:**
  1. Load application at viewport width 375px (iPhone / Android baseline).
  2. Tap hamburger navigation icon on header.
  3. Verify backdrop overlay renders with blur effect and navigation drawer slides smoothly into view.
  4. Tap "POS" navigation link; verify drawer closes automatically and route transitions to `/pos`.
  5. Resize viewport dynamically past 1024px; verify drawer transforms into fixed desktop sidebar.
- **Expected Result:** Drawer transitions cleanly without layout shift or orphaned backdrops across all breakpoints.

### TC-02: Theme Persistence & Dark Cosmic Mode Sync
- **Category:** State / Local Storage
- **Preconditions:** Default application theme loaded.
- **Execution Steps:**
  1. Open Settings or header theme toggle.
  2. Toggle theme between Cosmic Dark Mode and Light Mode.
  3. Inspect DOM `<html>` element class list; verify `dark` class is toggled.
  4. Perform hard browser refresh (`Ctrl+F5` / `Cmd+Shift+R`).
- **Expected Result:** Selected theme persists across full reload without visual flickering or theme reset.

### TC-03: Real-Time Form Validation & Input Sanitization
- **Category:** Form Validation / UX
- **Preconditions:** Open **Inventory → Add Product** or **Contact Inquiry**.
- **Execution Steps:**
  1. Attempt to submit an empty form; verify red border indicators and human-readable error messages appear.
  2. Enter negative integers in `Selling Price` and `Cost Price` fields.
  3. Enter valid text with boundary character lengths (> 255 chars).
  4. Enter malicious script injection strings (`<script>alert(1)</script>`).
- **Expected Result:** Negative inputs are rejected; script tags are sanitized and rendered as raw text without execution.

### TC-04: Anti-Bot Honeypot & reCAPTCHA Verification
- **Category:** Security / Bot Protection
- **Preconditions:** Storefront order inquiry form or public contact form loaded.
- **Execution Steps:**
  1. Inspect DOM for hidden honeypot field (`input[name="website_url_hp"]` with `display: none`).
  2. Programmatically inject text into the honeypot input using browser console.
  3. Submit the form.
  4. Attempt form submission without completing required reCAPTCHA v2/v3 challenge.
- **Expected Result:** Submissions with filled honeypot fields are silently dropped or rejected with HTTP 400; automated headless traffic without reCAPTCHA tokens is blocked.

### TC-05: Administrative Multi-Factor & Biometric Authentication
- **Category:** Auth / WebAuthn
- **Preconditions:** Staff user account registered with FIDO2 passkey credentials.
- **Execution Steps:**
  1. Navigate to `/login`.
  2. Click **Sign in with Biometrics**.
  3. Trigger platform authenticator (Windows Hello / Android Fingerprint / Touch ID).
  4. Provide valid biometric input.
- **Expected Result:** Assertion signature is validated by Cloudflare Edge Worker; user session is initialized and redirected to `/admin` or dashboard within < 800ms.

### TC-06: Zero-Network POS Offline Transaction Queue
- **Category:** Offline-First / PWA
- **Preconditions:** PWA installed; cashier authenticated.
- **Execution Steps:**
  1. Set browser network to **Offline** in Developer Tools (Network throttling).
  2. Add 2 inventory items to POS basket; select Cash payment; tap **Complete Sale**.
  3. Verify receipt prints or renders with status indicator `OFFLINE QUEUED`.
  4. Inspect IndexedDB `sales_queue` store; verify transaction is recorded with `PENDING_SYNC`.
  5. Switch network back to **Online**.
- **Expected Result:** `online` window event triggers sync worker; transaction writes to Firestore; queue drains to 0; success toast appears.

### TC-07: Static Export & Production Bundle Integrity
- **Category:** Build & Deployment
- **Preconditions:** Node.js 22+ installed.
- **Execution Steps:**
  1. Run `npm run build` inside `frontend/`.
  2. Inspect output directory `dist/`.
  3. Verify `index.html`, asset chunks (`.js`, `.css`), manifest (`manifest.webmanifest`), and Workbox worker (`sw.js`) are generated.
  4. Verify total initial critical JS bundle size is under 250 KB (gzipped).
- **Expected Result:** Zero build warnings, zero TypeScript errors, and all static assets are self-contained.

### TC-08: Stationery Print-Shop Unit Costing & Raw Material Deduction
- **Category:** Business Logic
- **Preconditions:** Stationery raw materials (Reams of A4 Paper, Ink Cartridges) registered in Inventory.
- **Execution Steps:**
  1. Open **Stationery Module** (`/stationery`).
  2. Enter job: 500-page booklet printing with overhead costs.
  3. Complete sale.
  4. Inspect inventory balances for A4 paper and ink.
- **Expected Result:** Correct selling price is calculated using unit-cost formulas; raw material balances are decremented proportionally.

### TC-09: Role-Based Route Guards & Unauthorized Access Handling
- **Category:** Security / RBAC
- **Preconditions:** Authenticated as a `CASHIER` user.
- **Execution Steps:**
  1. Manually enter `/admin/users` or `/settings/branches` into the browser URL bar.
  2. Attempt to invoke administrative mutation hooks via console.
- **Expected Result:** Route guard redirects cashier back to `/pos` with notification "Access Denied: Administrative privileges required".

### TC-10: PWA Service Worker Cache & Full Offline Launch
- **Category:** PWA / Service Worker
- **Preconditions:** First-time application launch completed online.
- **Execution Steps:**
  1. Close all browser tabs.
  2. Disconnect physical network / WiFi entirely.
  3. Launch application by opening URL or clicking desktop PWA shortcut.
- **Expected Result:** Application launches instantaneously from Workbox precache (57 assets precached); all core UI routes (`/pos`, `/inventory`, `/dashboard`) load without network error screens.

---

## 3. Lighthouse Audit Performance Targets

| Audit Category | Target Score | Minimum Acceptance Threshold | Verification Method |
|---|---|---|---|
| **Performance** | **95+** | 90 | Chrome DevTools Lighthouse (Mobile Profile) |
| **Accessibility (a11y)** | **100** | 95 | WCAG 2.1 AA Compliance scan |
| **Best Practices** | **100** | 95 | HTTPS, CSP headers, zero console errors |
| **Search Engine Optimization (SEO)** | **100** | 92 | OpenGraph meta, title tags, robots.txt |
| **Progressive Web App (PWA)** | **PASS** | Valid Manifest & SW | Offline caching, standalone display, maskable icon |

---

## 4. Test Execution & Reporting Protocol
1. **Pre-Release Regression:** All 10 E2E test cases must be manually or automatically validated against staging before merging into `main`.
2. **Bug Escalation:** Defects discovered during testing must be logged with reproduction steps, viewport width, network status, and console logs.
