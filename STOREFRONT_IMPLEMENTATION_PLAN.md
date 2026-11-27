# CareMart Customer E-Commerce Storefront — Final Implementation Plan

> **Document Status:** Final Security & Workflow Corrected Plan (Planning & Review Only — Zero source code, Firestore rules, database records, DNS, or hosting configurations modified).
>
> **Target Firebase Project:** `gen-lang-client-0942179409`
> **Target Named Firestore Database:** `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`

---

## Executive Summary

- **Complete Domain & Hosting Separation:** The customer storefront (`Website-for-Care-Mart`) will be rebuilt as a standalone React + TypeScript + Vite SPA deployed to its own dedicated **Firebase Hosting site and custom domain** (no `/store` path, zero admin/staff UI, zero Admin SDK credentials).
- **Backup & Preservation of Existing Systems:** Before replacing the outdated Management duplicate currently in `Website-for-Care-Mart`, commit `273580f` will be archived to a separate branch (`archive/legacy-management-copy`). All existing `Shop-Management-System` features, owner/staff permissions, FIFO inventory costing, sales reconciliation, Discord notifications, Google Sheets sync, and existing database records remain intact.
- **Zero Client Trust at Checkout:** Every customer order submits through an **App-Check-verified server checkout endpoint** (`POST /api/checkout` via Cloud Functions v2 / Cloud Run). The server resolves the permitted `shopId` authoritatively, validates every cart item (`0..49`), computes all prices, packaging conversions, delivery fees, and totals from Firestore, and commits atomically.
- **Transaction-Safe Stock & POS Stock Protection:** Maintains `reservedOnlineQty` on `products` alongside `currentStock`, updates `storefrontCatalog.currentStock` and `staffCatalog.currentStock` atomically inside transactions, blocks normal POS sales from silently consuming online reservations, and provides an explicit Owner override + pending-order resolution workflow.
- **Zero-Downtime Coordinated App Check Rollout:** Both apps ship App Check initialization and pass live verified-traffic monitoring **before** Firestore App Check enforcement is enabled, ensuring zero interruption to existing POS users.

---

## 1. Repository Comparison & Current-State Findings

Both GitHub repositories were inspected directly prior to finalizing this plan:

| Inspection Dimension | `Website-for-Care-Mart` (`273580f`) | `Shop-Management-System` (`a967c49`) |
| :--- | :--- | :--- |
| **Current Contents** | Older duplicate of the CareMart Shop Management System (POS/Admin/Staff React + Express app). **Contains no customer storefront.** | Active Management System, ahead by 5 commits (`8f51451`, `5dec0cc`, `83e51fd`, `cbb6084`, `a967c49`). |
| **Firebase Config** | Commits `firebase-applet-config.json` targeting `gen-lang-client-0942179409` / DB `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe` (`recaptchaSiteKey: ""`). | Removed committed config; added `firebase-applet-config.example.json` + env var overrides in `src/lib/firebase.ts` and `server.ts`. |
| **Storefront & Order Support** | None (`storefront`, `storefrontCatalog`, `websiteOrders` absent). | **Implemented:** `StorefrontMeta`, `StorefrontCatalogItem`, `WebsiteOrder`, `WebsiteOrdersPage.tsx`, `websiteOrderService.ts`, `ShopDataContext` sync, and `'website'` attribution across `Sales`, `Dashboard`, `Analytics`, Discord, and Google Sheets. |
| **Security & Rules** | Older `firestore.rules` without storefront collections. | Added `storefront`, `storefrontCatalog`, `websiteOrders` rules + `FIRESTORE_RULES_LIST_VALIDATION_REPORT.md`, **with critical vulnerabilities remaining** (Section 3). |
| **Tests & Hosting** | Static declarative `firestore.rules.test.ts` array; no `firebase.json` / `functions/`. | Static declarative `firestore.rules.test.ts` array + Vitest unit mocks (`websiteOrders.test.ts`); no `firebase.json`, `functions/`, or App Check. |

### What Already Exists vs. What Must Be Built

#### Already Exists in `Shop-Management-System` (`a967c49`)
1. **Sanitized Storefront Schemas (`src/types/shop.ts`, `src/utils/packaging.ts`):**
   - `shops/{shopId}/storefront/meta` (`StorefrontMeta`: `ownerUid`, `shopName`, `phone`, `address`, `currency: 'PKR'`, `updatedAt`).
   - `shops/{shopId}/storefrontCatalog/{productId}` (`StorefrontCatalogItem`: `ownerUid`, `productId`, `name`, `category`, `brand`, `salePrice`, `currentStock`, `unit`, `baseUnit`, `packagingUnits: StorefrontPackagingOption[]`, `image`, `isActive`, `updatedAt`)—strictly omitting `purchasePrice`, `wholesalePrice`, `profitMarginPct`, `supplierId`, `supplierName`, `expiryDate`.
   - `shops/{shopId}/websiteOrders/{orderId}` (`WebsiteOrder` with `Pending Confirmation` -> `Confirmed` -> `Out for Delivery` -> `Delivered` | `Cancelled/Rejected` states).
2. **Management Website Orders & Reconciliation (`WebsiteOrdersPage.tsx`, `websiteOrderService.ts`):**
   - Owner confirmation converts a `Pending Confirmation` order into an attributed `'website'` cash `Sale`, allocates FIFO `inventoryBatches`, deducts `products.currentStock`, records `saleItems`, `stockMovements`, and `auditLogs`, dispatches Discord notifications, and queues Google Sheets sync (`Sales`, `Sales Details`, `Products`, `Inventory`, `Stock Movements`, `Daily Summary`, `Monthly Summary`, `Staff Performance`).
   - Pending rejection restores storefront stock only; post-confirmation cancellation reverses the linked `Sale` and restores exact FIFO batch quantities.
   - Staff (`canAddSales`) can view orders and update delivery states (`Out for Delivery`, `Delivered`) without financial confirm/cancel authority.

#### Missing Infrastructure, Conflicts & Bugs To Resolve
1. **Customer Storefront Codebase:** `Website-for-Care-Mart` must be archived first, then rebuilt cleanly as a customer-only storefront SPA.
2. **Stock Sync Race Condition & POS Over-Consumption:** `ShopDataContext.tsx` currently runs an asynchronous, non-transactional `writeBatch` (`syncStorefrontCatalogDocuments`) overwriting `storefrontCatalog.currentStock` from stale snapshots, and POS sales currently check only physical `products.currentStock` without guarding `reservedOnlineQty`.
3. **Critical Firestore Rules Weaknesses:** `items[1..49]` are unvalidated, client-supplied prices/conversions/totals are trusted, anyone unauthenticated can wipe `storefrontCatalog.currentStock` to `0`, and `gateSecret()` is still hardcoded in `Shop-Management-System/firestore.rules`.
4. **Static-Only Security Tests:** `firestore.rules.test.ts` is currently a static metadata matrix rather than executable Firebase Emulator tests.
5. **No Server Checkout API, App Check, or Firebase Hosting:** No Cloud Function/Cloud Run checkout endpoint, no `firebase/app-check` integration in either app, no `firebase.json` / custom domain config, no `deliveryFee` settings, and no `Product.image` UI input in `ProductsPage.tsx`.

---

## 2. Final Architecture, Authoritative Stock Engine & POS Stock Protection

### System & Domain Isolation

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  DOMAIN A: Custom Storefront Domain (e.g. shop.caremart.pk)                  │
│  Repo: Website-for-Care-Mart (after archive branch) │ Firebase Hosting Site  │
│                                                                              │
│  • Customer-Only SPA (Browse, Categories, Search, Packaging, Bag, COD,       │
│    Pending Confirmation Receipt — Zero Admin/Staff Routes or Secrets)        │
│  • Firebase App Check (reCAPTCHA Enterprise/v3)                              │
│  • Public Read-Only Listeners: storefront/meta, storefrontCatalog (active)   │
│  • Checkout POST ──► /api/checkout (Same-Origin Rewrite + X-Firebase-AppCheck│
│    + Client UUID idempotencyKey; NEVER sends trusted shopId/price/total)     │
└──────────────────────────────────────────────┬───────────────────────────────┘
                                               │ HTTPS
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  SERVERLESS CHECKOUT AUTHORITY (Cloud Function v2 / Cloud Run API)           │
│                                                                              │
│  1. Verify Firebase App Check token (`X-Firebase-AppCheck`)                  │
│  2. Resolve & verify permitted `shopId` SERVER-SIDE (env + ownerSetup match) │
│  3. Rate-limit by hashed IP & normalized phone; validate 1..50 items & input │
│  4. Atomic Firestore Transaction (`ai-studio-36596f53-ce10-4ba0-aae2`):      │
│     a. Check `websiteOrders/wo_<idempotencyKey>` (idempotent retry guard)    │
│     b. Read `storefront/meta`, `products/{pid}`, `storefrontCatalog/{pid}`,  │
│        and `staffCatalog/{pid}`                                              │
│     c. Verify active status & resolve server unit, conversionFactor & price  │
│     d. Verify `(product.currentStock - product.reservedOnlineQty) >= reqQty` │
│     e. Atomically increment `products.reservedOnlineQty += reqQty`           │
│     f. Atomically update `storefrontCatalog.currentStock` &                  │
│        `staffCatalog.currentStock` to `max(0, currentStock - newReserved)`   │
│     g. Create `websiteOrders/wo_<idempotencyKey>` (`Pending Confirmation`)   │
└──────────────────────────────────────────────┬───────────────────────────────┘
                                               │ Shared Project & Named DB
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  SHARED FIREBASE PROJECT (`gen-lang-client-0942179409`)                     │
│  Database: `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`                  │
│                                                                              │
│  Public Read:     `appState/ownerSetup`, `storefront/meta`,                  │
│                   `storefrontCatalog/*`                                      │
│  Backend Write:   `websiteOrders/*` (create), `products.reservedOnlineQty`,  │
│                   `storefrontCatalog/*`, `staffCatalog/*`, `_storefrontRateLimits/*`│
│  Private/Auth:    `products/*`, `sales/*`, `saleItems/*`, `inventoryBatches/*│
│                   `stockMovements/*`, `auditLogs/*`, `settings/*`, `staff/*` │
└──────────────────────────────────────────────┬───────────────────────────────┘
                                               │ Authenticated Owner / Staff
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  DOMAIN B: Existing Management Domain (Protected & Separate)                 │
│  Repo: Shop-Management-System  │  App Check Deployed BEFORE Enforcement      │
│                                                                              │
│  • POS Stock Protection: Normal POS checks `currentStock - reservedOnlineQty`│
│  • Owner Override / Pending Resolution UI if walk-in collides with web hold  │
│  • ALL stock mutations (POS Sales, Purchases, Adjustments, Confirm, Reject,  │
│    Cancel) update `storefrontCatalog` & `staffCatalog` INSIDE SAME ACID TX   │
│  • `syncStorefrontCatalogDocuments` narrowed to metadata-only (no stock write)│
└──────────────────────────────────────────────────────────────────────────────┘
```

### Authoritative, Transaction-Safe Stock Reservation Mechanism

To eliminate all dual-writer race conditions between Management (`ShopDataContext`) and the Storefront Checkout Backend:

1. **Single Authoritative Stock Equation:**
   - `products/{productId}.currentStock`: Physical units in the shop (source of truth for FIFO batches, inventory valuation, and physical ledger reconciliation; defaults `reservedOnlineQty` to `0` when absent on existing documents).
   - `products/{productId}.reservedOnlineQty`: Total base units currently held by `'Pending Confirmation'` website orders.
   - Derived unreserved sellable stock for both **online shoppers** (`storefrontCatalog.currentStock`) and **normal counter/staff POS sales** (`staffCatalog.currentStock` & Owner POS default check):
     $$\text{unreservedAvailable} = \max(0, \text{product.currentStock} - \text{product.reservedOnlineQty})$$
2. **Every Stock-Mutating Path Updates All Coupled Projections Inside One Atomic Transaction:**
   - **Customer Checkout (`POST /api/checkout`):** Reads `products/{pid}`, `storefrontCatalog/{pid}`, and `staffCatalog/{pid}`; verifies `isActive === true` and `unreservedAvailable >= requestedBaseQty`; increments `products.reservedOnlineQty += requestedBaseQty`; updates `storefrontCatalog.currentStock` and `staffCatalog.currentStock` to `max(0, product.currentStock - nextReserved)`; and writes `websiteOrders/wo_<idempotencyKey>`.
   - **Owner POS Sales (`createSale`, `updateSale`, `cancelSale`):** Inside the sale transaction, enforces POS Stock Protection (below), updates `products.currentStock` and FIFO `inventoryBatches`, and sets `storefrontCatalog.currentStock = max(0, nextStock - reservedOnlineQty)` and `staffCatalog.currentStock = max(0, nextStock - reservedOnlineQty)` atomically.
   - **Staff POS Sales (`createStaffSale` -> `reconcileStaffSale`):** Staff sells only from `staffCatalog.currentStock` (which already excludes `reservedOnlineQty`, and Staff never gets a reservation override). When the Owner session reconciles `staffSales` inside `reconcileStaffSale`'s transaction, it updates `products.currentStock` + FIFO batches and recomputes `storefrontCatalog.currentStock` and `staffCatalog.currentStock` atomically while accounting for any newly placed online reservations or un-synced staff sales.
   - **Purchases & Stock Adjustments (`createPurchase`, `updatePurchase`, `cancelPurchase`, `createStockAdjustment`):** Updates `products.currentStock` and recomputes `storefrontCatalog.currentStock` and `staffCatalog.currentStock` in the same transaction.
   - **Owner Confirm Website Order (`confirmWebsiteOrder`):** Atomically deducts `products.currentStock -= baseQty`, allocates FIFO `inventoryBatches`, **decrements `products.reservedOnlineQty = max(0, reservedOnlineQty - baseQty)`**, writes `sales`/`saleItems`/`stockMovements`/`auditLogs`, and updates `storefrontCatalog.currentStock` and `staffCatalog.currentStock` to `max(0, nextStock - nextReserved)` (zero double deduction).
   - **Pending Reject Website Order (`rejectWebsiteOrder`):** Atomically decrements `products.reservedOnlineQty = max(0, reservedOnlineQty - baseQty)`, updates `storefrontCatalog.currentStock` and `staffCatalog.currentStock` to `max(0, product.currentStock - nextReserved)`, and marks order `Cancelled/Rejected` (real `products`, FIFO batches, and `sales` untouched).
   - **Confirmed / Dispatched Cancel (`cancelConfirmedWebsiteOrder`):** Atomically reverses linked `Sale`, restores `inventoryBatches` & `products.currentStock += baseQty`, updates `storefrontCatalog.currentStock` and `staffCatalog.currentStock`, and queues Google Sheets cancellation sync.
3. **No Asynchronous Background Stock Overwrites:**
   - `syncStorefrontCatalogDocuments` and `syncStaffCatalogDocuments` in `ShopDataContext.tsx` are restricted strictly to **metadata sync** (`name`, `category`, `brand`, `salePrice`, `unit`, `baseUnit`, `packagingUnits`, `image`, `isActive`) and **missing-doc seeding inside a transaction**. Neither function ever overwrites `currentStock` from stale React snapshots via `writeBatch`.

### POS Stock Protection & Owner Override Workflow

To ensure normal walk-in POS sales never silently steal stock reserved for pending online orders:

1. **Counter Visibility (`SalesPage.tsx` & `StaffPortalView.tsx`):**
   - Product search rows and cart alerts display **Available for Counter Sale (`currentStock - reservedOnlineQty`)** separately from **Reserved Online (`reservedOnlineQty`)** whenever `reservedOnlineQty > 0` (e.g., `6 available · 2 reserved for website`).
2. **Normal POS Sale Behavior (Strict Protection Default):**
   - In `createSale` / `stageValidatedSaleLedgerWrites` (`allowStockOverride === false`), required quantity is validated against **`unreservedAvailable = max(0, product.currentStock - (product.reservedOnlineQty ?? 0))`** rather than raw `product.currentStock`.
   - In `createStaffSale`, staff reads from `staffCatalog.currentStock` (which already subtracts `reservedOnlineQty`) and has **no permission** to override online reservations.
   - If a cashier tries to sell more than `unreservedAvailable` (eating into pending online holds), normal checkout **blocks** the sale with a structured reservation-conflict error listing `Physical Stock`, `Reserved Online`, `Sellable Counter Stock`, and the conflicting `Pending Confirmation` website order number(s).
3. **Explicit Owner Override & Pending-Order Resolution Workflow (`SalesPage.tsx`):**
   - When a reservation conflict occurs in an Owner/Admin POS session, the UI opens a **Reserved Stock Resolution Modal** offering two explicit paths:
     - **Path A — Resolve Pending Website Order First (Recommended):** Shows the exact `Pending Confirmation` website order(s) holding that product (`orderNumber`, `customerName`, `customerPhone`, qty held, timestamp) with one-click actions to **Reject Order & Release Stock** (restoring `reservedOnlineQty` cleanly before retrying the POS sale) or inspect/confirm it.
     - **Path B — Explicit Owner Override:** Owner selects **"Override Online Reservation & Sell Anyway"** and enters a short confirmation/reason (requires `sessionRole === 'owner'`; never available to Staff). `createSale` runs with `overrideOnlineReservation: true`, deducts `products.currentStock` & FIFO batches, writes a dedicated `OVERRIDE_ONLINE_RESERVATION` entry into `auditLogs`, leaves `reservedOnlineQty` on the pending order record unchanged, and clamps `storefrontCatalog.currentStock` / `staffCatalog.currentStock` to `max(0, nextStock - reservedOnlineQty)` (blocking new website orders).
   - **Downstream Consistency After Override:** Because physical `products.currentStock` dropped below the pending order's requirement, if the Owner later clicks **Confirm** on that affected website order, `confirmWebsiteOrder` atomically detects `product.currentStock < requestedBaseQty`, blocks confirmation with the `"Insufficient real stock detected"` warning modal, and lets the Owner either restock via Purchase or **Reject** the pending order (decrementing `reservedOnlineQty` back cleanly).
   - Note: Existing `allowStockOverride` (negative physical stock override) remains separate from `overrideOnlineReservation` so accidental physical negative-stock overrides remain disabled by default.

### Preserving Existing Management Functionality & Data Compatibility

| Existing Capability | Preservation Guarantee |
| :--- | :--- |
| **Existing Firestore Data** | Zero destructive migrations. Missing `reservedOnlineQty` on legacy `products` treats `undefined` as `0`. A one-time transactional backfill seeds initial `reservedOnlineQty` from existing `'Pending Confirmation'` `websiteOrders` without altering historical `products.currentStock`, `sales`, `purchases`, or `inventoryBatches`. |
| **Owner / Admin & Staff Permissions** | Existing Owner, Admin Member, and Sales Staff RBAC (`canAddSales`, `canViewOwnSales`, `canViewStock`) stay untouched. Staff cannot confirm/cancel website orders, view cost/profit, or override online stock reservations. |
| **FIFO Inventory & Batch Costing** | `allocateFifoFromBatches`, purchase batch creation, and batch restoration on sale/order cancellation remain untouched because `products.currentStock` remains the physical stock ledger. |
| **Sales Reconciliation & Reporting** | `DashboardPage`, `SalesPage`, `AnalyticsPage`, `ReportsPage`, `InventoryPage`, `ProductsPage`, Discord webhooks (`server/discordNotifier.ts`), and Google Sheets sync (`googleSheetsMapper.ts` / `sheetsQueueService.ts`) keep working identically with `'website'` channel attribution intact. |

### Storefront UX & Mobile-First Design

- **Visual System:** Clean light neighborhood pharmacy canvas (`#f8faf7`), crisp white cards (`#ffffff`), hairline borders (`#e2ebe1`), deep slate ink (`#141d15`), botanical green (`#4d8b0e` / `#3f730a`) strictly for primary CTAs (`Add to Bag`, `Place Order`); `Plus Jakarta Sans` + `DM Sans` + `JetBrains Mono` (`tabular-nums` for PKR pricing/quantities).
- **Customer Flows:** Single-row 3-zone header, hero banner with curated local category photography, category quick links, search + brand + category filters, live `In Stock` / `Low Stock` / `Out of Stock` indicators, packaging unit selector (`Piece` / `Pack` / `Box`), shop-scoped `localStorage` cart with automatic live-stock clamping & alerts, COD checkout form (Name, 10–15 digit Phone/WhatsApp, Delivery Address, Notes), and `Pending Confirmation` receipt explaining WhatsApp/phone confirmation by CareMart.

---

## 3. Exact Database Changes, Rules Hardening & Emulator Test Suite

### Fixing All Identified Firestore Vulnerabilities

| Area | Current Vulnerability / Gap | Required Fix |
| :--- | :--- | :--- |
| **`websiteOrders` Creation** | Public `create` validates only `items[0]` and trusts client prices, conversions, and totals | Set `allow create: if false;`. Only the App-Check-verified server checkout API writes `websiteOrders` via Admin SDK after validating **every** item (`0..49`), unit, conversion factor, active status, stock, and totals. |
| **`storefrontCatalog` & `staffCatalog` Writes** | Unauthenticated `update` on `storefrontCatalog` allows anyone to wipe `currentStock` to `0` without placing an order | **Remove unauthenticated `update` completely.** Restrict `storefrontCatalog` writes strictly to `isOwner(shopId)` (for catalog metadata, seeding, and owner stock ops/transaction sync) + Server Admin SDK. Keep `staffCatalog` rules scoped as existing (`isOwner` + `staffCanAddSales` decrement during `createStaffSale`). |
| **`admins/{adminUid}` Rule** | Hardcoded `gateSecret()` literal still present in `Shop-Management-System/firestore.rules` | Remove `gateSecret()` literal completely and validate 64-char SHA-256 hex `ownerProof` (`^[a-f0-9]{64}$`) matching server vault crypto. |
| **Client-Supplied `shopId` Spoofing** | Checkout trusting a `shopId` sent from the browser | Server checkout API resolves `shopId` authoritatively from server configuration (`CARE_MART_SHOP_ID` cross-checked against `appState/ownerSetup.ownerUid` + `shops/{shopId}`), rejecting any mismatched client hint with `403`. |
| **Array Validation Audit (`[0]` checks)** | Other arrays in rules (`staffSales.items`, `packagingUnits`, `batchAllocations`) rely on `[0]` structural checks | Document and verify array bounds/types across critical collections in the Emulator suite; move untrusted public multi-item order validation 100% server-side (`websiteOrders allow create: if false`). |
| **`_storefrontRateLimits`** | No rate-limit persistence | Add internal `_storefrontRateLimits/{bucketKey}` collection with `allow read, write: if false;` (Admin SDK only). |
| **Composite Indexes** | Missing order filter index | Add composite index on `websiteOrders` (`ownerUid` ASC, `status` ASC, `createdAt` DESC). |

### Schema Updates (Backwards-Compatible)

- **`Product` (`shops/{shopId}/products/{productId}`):** Add optional `reservedOnlineQty?: number` (`>= 0`, default `0`) allowed in Owner transaction updates and rules `affectedKeys()`.
- **`StorefrontMeta` (`shops/{shopId}/storefront/meta`):** Add optional `deliveryFee?: number` (`>= 0`) and `freeDeliveryThreshold?: number` (`>= 0`).
- **`WebsiteOrder` (`shops/{shopId}/websiteOrders/{orderId}`):** Preserve all existing required fields verbatim; add optional server-stamped `idempotencyKey?: string` and `sourceChannel?: 'web_storefront'`.
- **`AuditLog` (`shops/{shopId}/auditLogs/{logId}`):** Allow `'OVERRIDE_ONLINE_RESERVATION'` action string when an Owner explicitly overrides reserved online stock on a walk-in POS sale.

### Executable Firebase Emulator Rules Tests (Replacing Declarative Matrix)

Replace the static `firestore.rules.test.ts` expectations array with an executable **`@firebase/rules-unit-testing` + Vitest** suite running against the local **Firestore Emulator** (`firebase emulators:exec` with Java/JRE):

1. **Unauthorized Access Tests:**
   - Unauthenticated `get`/`list`/`write` on `products`, `sales`, `saleItems`, `inventoryBatches`, `websiteOrders`, `staff`, `settings`, `_storefrontRateLimits` -> `PERMISSION_DENIED`.
   - Cross-shop UID `u2` attempting read/write inside `/shops/u1/...` -> `PERMISSION_DENIED`.
   - `admins/{adminUid}` create with malformed `ownerProof` (non-64-hex) -> `PERMISSION_DENIED`.
2. **Storefront & Stock Manipulation Tests:**
   - Unauthenticated `get`/`list` on `storefront/meta` and `storefrontCatalog` -> `ALLOW` (and zero private fields exist).
   - Unauthenticated `update` on `storefrontCatalog/{id}` (`currentStock: 0`) -> `PERMISSION_DENIED`.
   - Unauthenticated or authenticated client direct `create` on `websiteOrders/{id}` -> `PERMISSION_DENIED`.
3. **Multi-Item Order Validation (Server Checkout Unit / Emulator Tests):**
   - Server checkout test with 3+ items where `items[1]` or `items[2]` has tampered price, invalid packaging unit, negative quantity, or insufficient stock -> rejected atomically (`400`/`409`) with zero Firestore writes.
   - Server checkout test with valid multi-item order (including `0..49` edge cases) -> commits atomically, updates `products.reservedOnlineQty`, `storefrontCatalog.currentStock`, and `staffCatalog.currentStock` for every item.
4. **Owner vs. Staff Permission Tests:**
   - Owner (`isOwner(shopId)`) allowed to confirm (`Pending Confirmation -> Confirmed` with `existsAfter(sales/{linkedSaleId})`), reject (`-> Cancelled/Rejected`), cancel confirmed (`-> Cancelled/Rejected`), edit `storefront/meta` & `storefrontCatalog`, and update `products.reservedOnlineQty`.
   - Sales Staff (`staffCanAddSales(shopId)`) allowed ONLY to list/get `websiteOrders`, update `Confirmed -> Out for Delivery -> Delivered` (fields strictly restricted to `status`, `outForDeliveryAt`/`deliveredAt`, `updatedAt`), and execute `createStaffSale` on `staffCatalog`/`staffSales`—and **denied** from setting `Confirmed` or `Cancelled/Rejected`, editing `products` directly, or tampering with `storefrontCatalog`.
   - Sales Staff without `canAddSales` denied from reading `websiteOrders`.

### Coordinated App Check Rollout (Zero POS Lockout Guarantee)

> [!CAUTION]
> **Strict Rollout Rule:** NEVER enable Firestore App Check enforcement before verifying that **both** `Shop-Management-System` and `Website-for-Care-Mart` are actively transmitting valid App Check tokens across all real Owner, Staff, and Customer users. Premature enforcement will immediately break active POS sessions.

1. **Stage 1 — Provision Keys & Allowlists (No Enforcement Yet):**
   - Register reCAPTCHA Enterprise (or reCAPTCHA v3) site key(s) in Firebase Console -> App Check for both the Management domain and the Storefront custom domain (plus local/preview debug tokens for dev/CI).
2. **Stage 2 — Deploy SDK to Management System First (`Shop-Management-System`):**
   - Initialize `initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true })` at app boot in `src/lib/firebase.ts` while Firestore App Check enforcement remains **OFF** (monitor-only).
   - Deploy Management update so all Owner, Admin, and Staff browsers pick up the App Check client.
3. **Stage 3 — Deploy Storefront (`Website-for-Care-Mart`) + Soft Monitoring:**
   - Deploy the Storefront with `initializeAppCheck` enabled and `/api/checkout` logging/verifying App Check in soft-audit mode initially (or strictly enforced once storefront launches).
   - Monitor **Firebase Console -> App Check -> Metrics** for Cloud Firestore across a full business cycle until verified requests reach ~100% and unverified legitimate POS/Management requests drop to **zero** (checking for any ad-blocker, CSP header, or clock-skew edge cases).
4. **Stage 4 — Enable Strict Enforcement (Only After Sign-Off):**
   - Turn ON Cloud Firestore App Check enforcement in Firebase Console and enable strict `401` App Check enforcement on `POST /api/checkout`.
   - Restrict Google Cloud browser API key HTTP referrers to the custom storefront domain + management domain; retain per-IP and per-phone rate limits + honeypot field checks in `/api/checkout`.

---

## 4. Backend / API & Firebase Hosting / Domain Requirements

### Checkout Backend API (`POST /api/checkout`)

- **Runtime & Billing:** Firebase **Cloud Functions (2nd Gen)** (or Cloud Run Node/TypeScript service) in project `gen-lang-client-0942179409`, using `firebase-admin` pointed at named database `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`. Requires Firebase **Blaze** plan (covered comfortably within monthly free invocation quotas at neighborhood volume; set billing budget alerts).
- **Authoritative Server Behavior:**
  - Ignores any client-provided `unitPrice`, `conversionFactor`, `subtotal`, `deliveryFee`, `totalAmount`, or untrusted `shopId`.
  - Resolves `shopId` strictly from `CARE_MART_SHOP_ID` server config cross-verified against `appState/ownerSetup.ownerUid` and `shops/{shopId}` existence (rejecting any mismatched client hint with `403`).
  - Validates `idempotencyKey` (UUID), `customerName` (2–120 chars), normalized `customerPhone` (10–15 digits), `customerAddress` (5–400 chars), `customerNotes` (<=500 chars), and `items` (1–50 items, merging duplicate `(productId, unitName)` lines).
  - Inside `db.runTransaction(...)`: checks `wo_<idempotencyKey>` idempotency, reads `storefront/meta`, `products/{pid}`, `storefrontCatalog/{pid}`, and `staffCatalog/{pid}` for all items, resolves unit prices/conversions from authoritative catalog data, verifies `max(0, currentStock - reservedOnlineQty) >= reqBaseQty`, increments `products.reservedOnlineQty`, updates `storefrontCatalog.currentStock` and `staffCatalog.currentStock`, and writes `websiteOrders/wo_<idempotencyKey>`.
  - Returns confirmation summary directly (`orderId`, `orderNumber`, `items`, `subtotal`, `deliveryFee`, `totalAmount`, `status: 'Pending Confirmation'`) so `websiteOrders` PII stays 100% unreadable from public clients.

### Independent Firebase Hosting & Custom Domain (`Website-for-Care-Mart`)

1. **Preserve Legacy Code First:** Push/tag current `Website-for-Care-Mart` HEAD (`273580f`) to `archive/legacy-management-copy` before clearing/replacing files.
2. **Dedicated Hosting Site (No `/store` Path):** Create a separate Firebase Hosting site under `gen-lang-client-0942179409` (e.g. `caremart-storefront`) wired solely to `Website-for-Care-Mart` (`firebase.json` + `.firebaserc`):
   - Same-origin rewrite `/api/checkout` -> Cloud Function / Cloud Run `checkout`.
   - SPA fallback `**` -> `/index.html` serving the storefront at `/`.
   - Strict security headers (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy` permitting reCAPTCHA/App Check & Firestore endpoints) and immutable cache headers for `/assets/**`.
3. **Custom Domain & DNS:** Connect the custom domain in Firebase Console -> Hosting -> Add custom domain, add DNS TXT + `A`/`CNAME` records, wait for auto SSL provisioning, and register the domain in reCAPTCHA/App Check and Cloud API Key HTTP referrers.

---

## 5. Implementation Phases & Testing Checklist

### Phase 1: Backup, Rules Hardening, Emulator Tests & Checkout Backend
1. Create `archive/legacy-management-copy` branch/tag on `Website-for-Care-Mart` to preserve commit `273580f`.
2. Reconcile `Shop-Management-System` rules (`remove gateSecret()`, set `websiteOrders allow create: if false`, remove unauthenticated `storefrontCatalog` updates, add `reservedOnlineQty` & `OVERRIDE_ONLINE_RESERVATION` support) without altering POS/business workflows; build and pass the executable Firebase Emulator rules test suite (`@firebase/rules-unit-testing`).
3. Run one-time transactional backfill setting `reservedOnlineQty` on `products` from existing `'Pending Confirmation'` orders, and deploy rules + composite indexes.
4. Build and deploy the App-Check-enabled `POST /api/checkout` backend with server-resolved `shopId`, rate limiting, and full multi-item transaction tests.

### Phase 2: Coordinated App Check, POS Stock Protection & Transactional Sync in Management
1. Deploy App Check initialization to `Shop-Management-System` (enforcement still OFF!) along with:
   - Transaction-coupled `storefrontCatalog` + `staffCatalog` stock updates across `shopService.ts`, `staffService.ts`, and `websiteOrderService.ts`.
   - Narrowing `syncStorefrontCatalogDocuments` / `syncStaffCatalogDocuments` to metadata-only sync.
   - POS Stock Protection checks (`unreservedAvailable = currentStock - reservedOnlineQty`) in `createSale` / `SalesPage.tsx` with the Owner Reserved Stock Resolution & Override modal + `OVERRIDE_ONLINE_RESERVATION` audit logging.
2. Verify all existing Management unit/regression tests pass and existing POS, FIFO, Discord, and Google Sheets flows remain intact.

### Phase 3: Standalone Storefront Build (`Website-for-Care-Mart`)
1. Build the customer-only mobile-first SPA in `Website-for-Care-Mart` with App Check initialization, curated local category photography (`generate_image`), live `onSnapshot` catalog listeners, search/category/brand filters, unit selector, shop-scoped `localStorage` cart with stock clamping, COD checkout wired to `/api/checkout`, and `Pending Confirmation` receipt screen.
2. Optionally add `deliveryFee` / `freeDeliveryThreshold` settings and Product Image input in Management if approved.

### Phase 4: Hosting Cutover, App Check Enforcement & QA Sign-Off
1. Deploy `Website-for-Care-Mart` to dedicated Firebase Hosting site, attach custom domain + SSL, monitor Firebase Console App Check metrics until **100%** of Management and Storefront traffic sends verified tokens, and **only then** enable Firestore App Check enforcement.
2. Execute the complete verification checklist below.

### Pre-Launch Testing Checklist

- **Executable Emulator & Security Tests**
  - [ ] `@firebase/rules-unit-testing` suite passes against Firestore Emulator: unauthorized PII reads blocked, unauthenticated `storefrontCatalog` updates blocked, direct `websiteOrders` client writes blocked, invalid `admins` proof rejected, Staff restricted from financial confirm/cancel.
  - [ ] Missing/invalid `X-Firebase-AppCheck` token rejected (`401`/`403`) on `/api/checkout` and Firestore (only after Stage 3 monitoring confirms zero legitimate Management unverified traffic).
  - [ ] Client-supplied mismatched `shopId`, tampered `unitPrice`, `conversionFactor`, `subtotal`, `totalAmount`, >50 items, malformed item at index `1..49`, or invalid phone rejected (`400`/`403`/`409`).
- **POS Stock Protection, Synchronization & Concurrency**
  - [ ] Normal Owner POS sale and Staff POS sale block selling units held by `reservedOnlineQty` (cannot silently consume reserved online stock).
  - [ ] Owner Reserved Stock Resolution modal lets Owner reject a pending order to release stock OR explicitly override with reason + `OVERRIDE_ONLINE_RESERVATION` audit log; downstream `confirmWebsiteOrder` cleanly catches shortfall if real stock was overridden.
  - [ ] Simultaneous checkout requests for the last 1 unit yield exactly **1** `Pending Confirmation` order and **1** `409 Conflict` rejection.
  - [ ] Concurrent checkout + Management catalog update never overwrites `storefrontCatalog.currentStock` or `staffCatalog.currentStock`.
  - [ ] POS sale, purchase, stock adjustment, order confirm, pending rejection, and post-confirm cancellation all keep `products.currentStock`, `products.reservedOnlineQty`, `storefrontCatalog.currentStock`, `staffCatalog.currentStock`, and FIFO `inventoryBatches` mathematically consistent.
  - [ ] Repeated checkout submission with same `idempotencyKey` replays original order without double stock reservation.
- **Management Reconciliation & UX**
  - [ ] Existing POS sales, purchases, inventory batches, staff permissions, Discord notifications, and Google Sheets sync behave identically to pre-change baseline.
  - [ ] Live cart clamps automatically with notice when stock drops mid-session; custom domain serves `/` cleanly on mobile (`375px`), tablet (`768px`), and desktop (`1440px`) with zero admin routes.

---

## 6. Risks, Dependencies & Remaining Owner Decisions

### Key Risks & Mitigations
- **Management Lockout During App Check Cutover:** Enforcing App Check before existing Management sessions have updated clients breaks POS usage. *Mitigation:* Ship App Check in `Shop-Management-System` first, verify 100% verified-token coverage across real Owner & Staff traffic in Firebase Console, then toggle enforcement.
- **Firebase Blaze Plan Dependency:** Cloud Functions v2 / Cloud Run IAM access requires Blaze billing. *Mitigation:* Confirm Blaze status and set monthly budget alerts.
- **Owner Override Conflicts With Pending Website Orders:** If an Owner explicitly overrides an online reservation for an urgent walk-in sale, the pending website order may later lack physical stock. *Mitigation:* Audit log records the override, `storefrontCatalog` clamps to `0`, and `confirmWebsiteOrder` halts cleanly with an insufficient-stock prompt so the Owner contacts/rejects the online customer or restocks.

### Remaining Decisions Requiring Your Confirmation Before Execution

1. **Archive & Rebuild `Website-for-Care-Mart`:** Confirm creating `archive/legacy-management-copy` on `Website-for-Care-Mart` to preserve commit `273580f`, then replacing `main` with the standalone customer storefront.
2. **Approve Scoped `Shop-Management-System` Updates:** Approve strictly scoped updates in `Shop-Management-System` limited to: (a) fixing `firestore.rules` + adding executable Emulator rules tests, (b) transactional stock coupling + POS Stock Protection (blocking silent reservation consumption + Owner override/resolution workflow), and (c) pre-enforcement App Check initialization—without altering existing POS, FIFO, Staff, Discord, or Google Sheets behavior.
3. **Firebase Blaze Plan & Authoritative `shopId`:** Confirm project `gen-lang-client-0942179409` is on (or ready to upgrade to) **Blaze** for `/api/checkout`, and confirm the single authoritative `shopId` (`ownerUid`) to pin server-side.
4. **Custom Domain, Delivery Fee & Product Images:** Provide the target custom storefront domain (e.g., `caremart.pk` or `shop.caremart.pk`), confirm initial COD delivery fee policy (PKR 0, flat fee, or free-over-threshold), and confirm whether to include a Product Image input in Management's Products page.
