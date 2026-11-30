# MsikaFlo — Business Management System

A complete, production-ready, custom Enterprise Resource Planning (ERP) and Point of Sale (POS) system designed and built by **Indelible Technologies** for **MsikaFlo**. The system replaces legacy manual sales processes with a powerful, cloud-connected, offline-first digital platform.

> **Developer:** Indelible Technologies — [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)  
> **Jurisdiction:** Republic of Malawi  
> **Version:** 2.5.0 (Enterprise Biometric Release)  
> **Last updated:** 31 October 2026

---

## 🌟 Key Features

- **Biometric & Passkey Authentication (WebAuthn / FIDO2):** Seamless, phishing-resistant hardware biometric sign-in across Android (Fingerprint), Windows (Windows Hello / PIN), and Apple iOS/macOS (Touch ID / Face ID). Auto-detects device hardware and provides one-tap silent verification backed by an isolated Cloudflare Worker and D1 edge database.
- **Cinematic Premium Login:** Dark cosmic-themed login screen with transparent Android status bar, PWA-native edge-to-edge UI, Firebase-powered authentication, and self-service password reset via email.
- **Offline-First Point of Sale (POS):** Works 100% offline using local browser storage, queues transactions, and automatically synchronizes with Firebase Firestore when the internet returns.
- **Inventory & Stock Management:** Complete tracking of physical goods, SKUs, cost prices, selling prices, stock levels, reorder thresholds, and low-stock alerts.
- **Stationery & Print Shop Module:** Specialized unit-costing system (labor, electricity, overheads) with automated raw material deduction upon sale completion.
- **Phone Tech Solutions:** Service tracking for phone repairs, accessories, and technical solutions.
- **Financial & Expense Tracking:** Real-time expense logging, daily net profit calculations, customer credit tracking, and repayment recording.
- **Staff & HR Management:** Directory of employees, attendance status (`PRESENT`, `ABSENT`, `LEAVE`), salary advance tracking, payslips, and emergency contact records.
- **Multi-Branch Management:** Branches module for managing multiple business locations from a single admin account.
- **Online Storefront (WhatsApp Commerce):** Public-facing product catalog and storefront accessible at `/store` and `/shop` for customer self-ordering.
- **Online Orders Management:** Dedicated module for managing customer orders received via the online storefront.
- **Multi-Role Security (RBAC):** Granular permissions for Cashier, Manager, and Admin roles.
- **System Locks & Audit Trails:** Automatic business-hours lock (Admin-managed), configurable idle timeout lock, and full real-time Audit Logging.
- **Progressive Web App (PWA):** Installable on Android and iOS home screens. Supports offline use, background sync, and push notifications via Firebase Cloud Messaging (FCM).

---

## 🛠️ Technology Stack

- **Frontend:** React 19, TypeScript 5, Vite 6, Tailwind CSS 4, Lucide Icons, Sonner Toasts
- **State Management:** Zustand 5 (with local persistence and offline credential caching)
- **Database & Auth:** Firebase Auth 12, Firebase Firestore (offline-first persistent local cache), Firebase Storage, Firebase Analytics
- **AI Features:** TensorFlow.js + MobileNet (AI-powered product image recognition in Product Finder)
- **PWA:** Vite Plugin PWA, Workbox service worker with precaching (57 entries, ~5 MB offline bundle)
- **Background Asset Delivery:** 52 KB WebP cosmic background with `<head>` high-priority preloading
- **Deployment:** Progressive Web App deployed via GitHub Actions CI/CD pipeline to Firebase Hosting

---

## 📚 Documentation Index

### 🏛️ Engineering & Technical Specifications (`docs/`)
- 📋 **[Software Requirements Specification (SRS)](docs/SRS.md)** — ISO/IEC/IEEE 29148 & IEEE 830 functional requirements, user personas, data dictionary, Mermaid sequence flows, and Traceability Matrix (RTM).
- 🏗️ **[System Architecture](docs/ARCHITECTURE.md)** — Technical blueprint: component hierarchy, Vite PWA static export, React 19 / Tailwind CSS v4 design layer, and messaging subsystem.
- 🗄️ **[Database Operations](docs/DATABASE.md)** — PostgreSQL/Prisma connection pooling (`POSTGRES_URL` vs `DIRECT_URL`), data models, migrations, and Firestore real-time collections.
- 🔌 **[API Specification](docs/API.md)** — REST endpoints, edge handlers, Bearer token security, JSON schemas, and cURL examples.
- 📂 **[Codebase Structure](docs/PROJECT_STRUCTURE.md)** — Guided filesystem walkthrough of every directory and file across frontend, edge worker, and configuration layers.
- 🧪 **[QA & Testing Plan](docs/TESTING.md)** — 10 end-to-end test cases: navigation drawer, theme persistence, form validation, anti-bot honeypot tests, and Lighthouse audit targets.
- 🚀 **[Production Deployment](docs/DEPLOYMENT.md)** — Step-by-step operations guide: Firebase Hosting CDN, GitHub Actions CI/CD automation, and Vercel mirror.
- 🛡️ **[Security Policy](docs/SECURITY.md)** — Private vulnerability disclosure policy, credential hygiene, parameterized query enforcement, and bot protection.
- 🔄 **[Disaster Recovery & Rollbacks](docs/DISASTER_RECOVERY.md)** — Outage severity tiers (P1–P4), one-click Firebase Hosting release rollback, database failover procedures, and RCA post-mortem templates.
- 👥 **[Contributing Guide](docs/CONTRIBUTING.md)** — Developer guidelines: Git branching strategy (`main`, `feature/*`), Conventional Commits, and PR review workflow.
- 📖 **[Staff & Admin Operations](docs/ADMIN_GUIDE.md)** — Operations handbook for internal staff: logging into `/admin`, managing inbound client leads, subscriber growth monitoring, and dispatching BCC newsletter broadcasts.

### 📜 Repository Governance & Operational Guides
- 📄 **[License](LICENSE)** — Proprietary and Confidential Enterprise Software License Agreement (Indelible Technologies / MsikaFlo).
- 🤝 **[Code of Conduct](CODE_OF_CONDUCT.md)** — Contributor Covenant v2.1 professional collaboration standards.
- 📝 **[Changelog](CHANGELOG.md)** — Version history tracking updates under the Keep a Changelog standard.
- ⚙️ **[Environment Template](.env.example)** — Safe template for Firebase, Cloudflare Workers, PostgreSQL, and SMTP variables.
- 📘 **[User Manual](USER_MANUAL.md)** — Operational guide for Cashiers, Managers, and Admins.
- 🎒 **[Cashier Onboarding Card](docs/ONBOARDING.md)** — Quickstart guide for day-one cashier training, shift opening, and drawer closing.
- 🖨️ **[Hardware & Peripherals Setup](docs/HARDWARE_SETUP.md)** — Setup guide for ESC/POS thermal receipt printers, cash drawers, and barcode scanners.
- 🔒 **[Data Privacy & Governance](docs/DATA_PRIVACY.md)** — Compliance policy under the Malawi Data Protection Act (2024).
- 🤝 **[Service Level Agreement (SLA)](docs/SLA.md)** — Uptime guarantee (99.9%), support response times, and maintenance windows.

---

## 📞 Contact & Support

Built and maintained by **Indelible Technologies**.
📧 [indelibletechnologiesmw@gmail.com](mailto:indelibletechnologiesmw@gmail.com)
