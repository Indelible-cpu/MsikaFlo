# System Architecture Blueprint
## MsikaFlo — Technical Architecture & Engineering Design

**System Reference:** ARCH-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Developer:** Indelible Technologies  
**Jurisdiction:** Republic of Malawi  
**Date:** November 2026  

---

## 1. Executive Summary & Design Principles

MsikaFlo is architected as an **offline-first, edge-assisted, single-page application (SPA) and Progressive Web App (PWA)** designed to provide uninterrupted retail operations across variable network conditions.

### Core Architectural Tenets:
1. **Zero-Latency Local Execution:** Every transaction, barcode lookup, and state transition occurs locally in memory and browser storage first before propagating to cloud persistence.
2. **Stateless Edge Security:** Biometric passkey cryptographic challenges are offloaded to Cloudflare Workers and D1 SQLite edge clusters to protect core databases.
3. **Decoupled Presentation Layer:** Engineered using **React 19**, **Vite 6**, and **Tailwind CSS v4** with standalone atomic components and CSS variables for high-speed rendering.
4. **Resilient Data Dual-Pipeline:** High-volume operational data resides in Firestore document structures with offline cache, while historical and relational reporting interfaces with PostgreSQL/Prisma architectures.

---

## 2. High-Level System Architecture

```mermaid
graph TB
    subgraph Client Tier [Progressive Web App - Browser / Tablet / Terminal]
        UI[React 19 + Tailwind CSS v4 Layer]
        Router[React Router DOM v7]
        State[Zustand 5 State Stores]
        Worker[Workbox Service Worker - Cache-First]
        LocalDB[(IndexedDB 'idb' + Encrypted LocalStorage)]
        
        UI --> Router
        Router --> State
        State <--> LocalDB
        Worker <--> UI
    end

    subgraph Edge CDN & Worker Tier [Cloudflare / Firebase Edge]
        HostingCDN[Firebase Hosting Global CDN]
        PasskeyWorker[Cloudflare Edge Worker - WebAuthn]
        EdgeD1[(Cloudflare D1 SQLite Edge DB)]
        
        PasskeyWorker <--> EdgeD1
    end

    subgraph Cloud Persistence Tier [Google Cloud & Firebase]
        FirebaseAuth[Firebase Auth 12]
        Firestore[(Firebase Firestore Cloud DB)]
        Storage[(Firebase Cloud Storage - Media/Receipts)]
        FCM[Firebase Cloud Messaging - Push Alerts]
    end

    subgraph External & Messaging Subsystem
        SMTP[Gmail SMTP / Resend Email Engine]
        WhatsApp[WhatsApp API / Deep Link Dispatcher]
    end

    ClientApp -->|HTTP/2 Static Assets| HostingCDN
    ClientApp -->|WebAuthn FIDO2 RPC| PasskeyWorker
    ClientApp -->|Auth Tokens / Sessions| FirebaseAuth
    State <-->|Offline Queue & WebSocket Sync| Firestore
    ClientApp -->|Product Images| Storage
    ClientApp -->|Push Registration| FCM
    ClientApp -->|Orders & Invoices| WhatsApp
    ClientApp -->|EOD Reports & Alerts| SMTP
```

---

## 3. Component Hierarchy & Directory Architecture

The client application follows strict functional domain decomposition:

```
frontend/src/
├── components/          # Reusable UI widgets and presentation primitives
│   ├── ui/              # Buttons, inputs, modals, toasts, badge primitives
│   ├── Navigation.tsx   # Sidebar, desktop rail, and mobile drawer
│   ├── Header.tsx       # Quick-stats, branch switcher, and user avatar
│   ├── ProtectedRoute.tsx # Multi-role access control gateway
│   └── ReceiptPrinter.tsx # Thermal receipt canvas and printing layout
├── context/             # Global dependency injection providers (Auth, Theme)
├── hooks/               # Custom lifecycle and hardware hooks
│   ├── useNetwork.ts    # Browser online/offline event listener
│   ├── useBarcode.ts    # Keyboard wedge and camera scanner driver
│   └── useBiometrics.ts # WebAuthn authenticator detection and handshake
├── pages/               # Top-level routed views
│   ├── Dashboard.tsx    # Executive KPI overview and live charts
│   ├── POS.tsx          # High-speed point of sale interface
│   ├── Inventory.tsx    # SKU management and stock-in/out ledger
│   ├── Stationery.tsx   # Print-shop unit-costing and production formulas
│   ├── Storefront.tsx   # WhatsApp customer storefront
│   ├── Employees.tsx    # Attendance, advances, and payroll roster
│   ├── Expenses.tsx     # OPEX logging and daily cash disbursements
│   └── Settings.tsx     # Hardware preferences, passkeys, and branch setup
├── services/            # Infrastructure bridges
│   ├── firebase.ts      # Firebase app initialization and Firestore instance
│   ├── offlineSync.ts   # IndexedDB transactional queue worker
│   └── passkeyClient.ts # WebAuthn browser API wrapper
└── stores/              # Zustand state slices
    ├── authStore.ts     # Session token, user metadata, role
    ├── cartStore.ts     # Current POS transaction basket
    └── syncStore.ts     # Offline queue depth and sync state
```

---

## 4. Build & Deployment Optimization

The production build pipeline leverages **Vite 6** with strict compilation flags:

```typescript
// vite.config.ts configuration architecture
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'background.webp'],
      manifest: {
        name: 'MsikaFlo ERP',
        short_name: 'MsikaFlo',
        theme_color: '#0f172a',
        background_color: '#020617',
        display: 'standalone',
        orientation: 'portrait-primary'
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/firestore\.googleapis\.com\/.*/i,
            handler: 'NetworkFirst',
            options: { cacheName: 'firestore-cache' }
          }
        ]
      }
    })
  ]
});
```

---

## 5. Email & Notification Subsystem

MsikaFlo employs a hybrid notification architecture:
1. **Administrative Alerts & EOD Dispatches:** Handled via SMTP integration (configured in environment secrets with standard TLS on port 587) and Cloudflare Workers dispatchers.
2. **Push Notifications:** Firebase Cloud Messaging (FCM) delivers urgent low-stock warnings, system lock announcements, and offline sync failure alerts to manager devices.
3. **Customer Commerce Messages:** WhatsApp Universal URI schemes (`https://wa.me/<number>?text=<encoded_receipt>`) dispatch rich order summaries directly to customer phones without recurring SMS gateway fees.
