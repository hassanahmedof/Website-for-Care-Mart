# CareMart Customer E-Commerce Storefront — Final Implementation Plan

> **Document Status:** Final Corrected Audit & Implementation Plan (Planning & Review Only — No code, rules, database records, DNS, or hosting configurations have been modified).
>
> **Target Firebase Project:** `gen-lang-client-0942179409`
> **Target Named Firestore Database:** `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`

---

## Executive Summary

- **Complete Domain & Hosting Separation:** The customer storefront (`Website-for-Care-Mart`) will be rebuilt as a standalone React + TypeScript + Vite SPA deployed to its own dedicated **Firebase Hosting site and custom domain** (no `/store` path, zero admin/staff UI, zero Admin SDK credentials).
- **Backup & Existing System Safety:** Before replacing the outdated Management duplicate currently stored in `Website-for-Care-Mart`, its current commit (`273580f`) will be preserved on an archive branch (`archive/legacy-management-copy`). Existing `Shop-Management-System` workflows (POS, Sales, Purchases, Inventory, Products, Staff, Dashboard, Discord, Google Sheets) remain strictly protected and unchanged unless explicitly approved.
- **Zero Client Trust at Checkout:** Every customer order submits through an **App-Check-verified server checkout endpoint** (`POST /api/checkout` on Cloud Functions v2 / Cloud Run). The server resolves the permitted `shopId` authoritatively, validates every cart item (`0..49`), computes all prices, packaging conversions, delivery fees, and totals from Firestore, and executes an atomic transaction.
- **Single Authoritative Stock Reservation Engine:** Eliminates dual-writer race conditions between reactive browser sync (`syncStorefrontCatalogDocuments`) and live checkouts/POS activity by maintaining `reservedOnlineQty` on `products` and updating `storefrontCatalog.currentStock` **exclusively inside atomic transactions** across checkout, POS sales, purchases, adjustments, rejection, and cancellation.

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
   - `shops/{shopId}/storefrontCatalog/{productId}` (`StorefrontCatalogItem`: `ownerUid`, `productId`, `name`, `category`, `brand`, `salePrice`, `currentStock`, `unit`, `baseUnit`, `packagingUnits: StorefrontPackagingOption[]`, `image`, `isActive`, `updatedAt`)—omitting `purchasePrice`, `wholesalePrice`, `profitMarginPct`, `supplierId`, `supplierName`, `expiryDate`.
   - `shops/{shopId}/websiteOrders/{orderId}` (`WebsiteOrder` with `Pending Confirmation` -> `Confirmed` -> `Out for Delivery` -> `Delivered` | `Cancelled/Rejected` states).
2. **Management Website Orders UI & Ledger Reconciliation (`WebsiteOrdersPage.tsx`, `websiteOrderService.ts`):**
   - Owner confirmation converts a pending order into an attributed `'website'` cash `Sale`, deducts `products` & FIFO `inventoryBatches`, logs `stockMovements` & `auditLogs`, triggers Discord webhook alerts, and queues Google Sheets sync.
   - Pending rejection restores storefront stock only; post-confirm cancellation reverses the linked `Sale` and restores exact FIFO batch quantities.
   - Staff (`canAddSales`) can advance delivery states (`Out for Delivery`, `Delivered`) without financial confirmation/cancellation authority.

#### Missing Infrastructure, Conflicts & Bugs To Resolve
1. **Customer Storefront Codebase:** `Website-for-Care-Mart` must be preserved on a backup branch first, then rebuilt cleanly as a customer-only storefront SPA.
2. **Stock Sync Race Condition (Dual-Writer Bug):** `ShopDataContext.tsx` currently runs an asynchronous, non-transactional `writeBatch` (`syncStorefrontCatalogDocuments`) overwriting `storefrontCatalog.currentStock` from stale React snapshots. Concurrent checkouts or POS sales can be overwritten by that background batch, causing overselling.
3. **Critical Firestore Rules Weaknesses:** `items[1..49]` are unvalidated, client-supplied prices/conversions/totals are trusted, anyone unauthenticated can wipe `storefrontCatalog.currentStock` to `0`, and `gateSecret()` is still hardcoded in `Shop-Management-System/firestore.rules`.
4. **Static-Only Security Tests:** `firestore.rules.test.ts` is currently a static metadata matrix rather than executable Firebase Emulator tests.
5. **No Server Checkout API, App Check, or Firebase Hosting:** No Cloud Function/Cloud Run checkout endpoint, no `firebase/app-check` integration in either app, no `firebase.json` / custom domain config, no `deliveryFee` settings, and no `Product.image` UI input in `ProductsPage.tsx`.

---

## 2. Final Architecture & Authoritative Order / Stock Flow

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
│     b. Read `storefront/meta`, `products/{pid}`, `storefrontCatalog/{pid}`   │
│     c. Verify active status & resolve server unit, conversionFactor & price  │
│     d. Verify `(product.currentStock - product.reservedOnlineQty) >= reqQty` │
│     e. Atomically increment `products.reservedOnlineQty += reqQty`           │
│     f. Atomically set `storefrontCatalog.currentStock = max(0, stock - res)` │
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
│                   `storefrontCatalog/*`, `_storefrontRateLimits/*`           │
│  Private/Auth:    `products/*`, `sales/*`, `saleItems/*`, `inventoryBatches/*│
│                   `stockMovements/*`, `auditLogs/*`, `settings/*`, `staff/*` │
└──────────────────────────────────────────────┬───────────────────────────────┘
                                               │ Authenticated Owner / Staff
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  DOMAIN B: Existing Management Domain (Protected & Separate)                 │
│  Repo: Shop-Management-System  │  Firebase App Check Enabled Prior to Rules  │
│                                                                              │
│  • ALL stock mutations (POS Sales, Purchases, Adjustments, Confirm, Reject,  │
│    Cancel) update `storefrontCatalog.currentStock` INSIDE the SAME ACID tx   │
│  • `syncStorefrontCatalogDocuments` narrowed to metadata-only (no stock write)│
│  • Confirm Order ──► Sale (`website`) + FIFO + reservedOnlineQty decrement   │
│  • Reject Pending ──► reservedOnlineQty decrement + storefront stock restore │
│  • Cancel Confirmed ──► Sale reversal + FIFO restore + storefront update     │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Authoritative, Transaction-Safe Stock Management Mechanism

To permanently eliminate dual-writer races between Management and Storefront:

1. **Single Authoritative Formula:**
   - Every `products/{productId}` document maintains `currentStock` (physical store stock) and `reservedOnlineQty` (units held by `'Pending Confirmation'` website orders, initialized safely via a one-time transactional backfill from open pending orders).
   - `storefrontCatalog/{productId}.currentStock` is defined strictly as the derived value:
     $$\text{storefrontAvailable} = \max(0, \text{product.currentStock} - \text{product.reservedOnlineQty})$$
2. **Every Stock-Mutating Path Runs Inside One Atomic Firestore Transaction:**
   - **Customer Checkout (Server API):** Reads `products/{pid}` and `storefrontCatalog/{pid}`, verifies `product.isActive` and `storefrontAvailable >= requestedBaseQty`, increments `products.reservedOnlineQty += requestedBaseQty`, and updates `storefrontCatalog.currentStock` in the same transaction alongside creating `websiteOrders/wo_<idempotencyKey>`.
   - **POS Sales (Owner & Staff), Purchases, and Stock Adjustments:** Whenever `products.currentStock` changes inside `createSale`, `updateSale`, `cancelSale`, `createStaffSale`, `createPurchase`, `updatePurchase`, `cancelPurchase`, or `createStockAdjustment`, the **same transaction** reads `products/{pid}.reservedOnlineQty` and writes `storefrontCatalog/{pid}.currentStock = max(0, nextProductStock - reservedOnlineQty)` (when `storefrontCatalog/{pid}` exists).
   - **Owner Confirmation (`confirmWebsiteOrder`):** Atomically deducts `products.currentStock -= baseQty`, allocates FIFO `inventoryBatches`, **decrements `products.reservedOnlineQty = max(0, reservedOnlineQty - baseQty)`**, writes `sales`/`saleItems`/`stockMovements`/`auditLogs`, and updates `storefrontCatalog.currentStock = max(0, nextProductStock - nextReserved)` (preserving exact online availability with zero double deduction).
   - **Pending Rejection (`rejectWebsiteOrder`):** Atomically decrements `products.reservedOnlineQty = max(0, reservedOnlineQty - baseQty)`, updates `storefrontCatalog.currentStock = max(0, product.currentStock - nextReserved)`, and marks the order `Cancelled/Rejected`. Real `products.currentStock`, FIFO batches, and `sales` remain untouched.
   - **Confirmed / Dispatched Order Cancellation (`cancelConfirmedWebsiteOrder`):** Atomically reverses the linked `Sale`, restores `inventoryBatches` and `products.currentStock += baseQty`, updates `storefrontCatalog.currentStock = max(0, nextProductStock - reservedOnlineQty)`, and queues Google Sheets cancellation sync.
3. **Eliminating Unsafe Background Stock Overwrites:**
   - `syncStorefrontCatalogDocuments` in `ShopDataContext.tsx` is restricted to **non-stock metadata updates** (`name`, `category`, `brand`, `salePrice`, `unit`, `baseUnit`, `packagingUnits`, `image`, `isActive`) and **missing-doc seeding inside a transaction**. It **never** overwrites `storefrontCatalog.currentStock` via an asynchronous client `writeBatch`.
4. **Concurrency & Duplicate Order Guarantees:**
   - Simultaneous last-unit checkouts serialize on `products/{pid}` and `storefrontCatalog/{pid}` inside Firestore's optimistic transaction lock; only one commits, and the loser receives `409 Conflict` with updated stock details.
   - Client retries sharing the same `idempotencyKey` hit `websiteOrders/wo_<idempotencyKey>` already existing and replay the original confirmation payload without modifying stock again.

### Storefront UX & Mobile-First Design

- **Visual System:** Clean light neighborhood pharmacy canvas (`#f8faf7`), crisp white cards (`#ffffff`), hairline borders (`#e2ebe1`), deep slate ink (`#141d15`), botanical green (`#4d8b0e` / `#3f730a`) strictly for primary CTAs (`Add to Bag`, `Place Order`); `Plus Jakarta Sans` + `DM Sans` + `JetBrains Mono` (`tabular-nums` for PKR pricing/quantities).
- **Customer Flows:** Single-row 3-zone header, hero banner with curated local category photography, category quick links, search + brand + category filters, live `In Stock` / `Low Stock` / `Out of Stock` indicators, packaging unit selector (`Piece` / `Pack` / `Box`), shop-scoped `localStorage` cart with automatic live-stock clamping & alerts, COD checkout form (Name, 10–15 digit Phone/WhatsApp, Delivery Address, Notes), and `Pending Confirmation` receipt explaining WhatsApp/phone confirmation by CareMart.

---

## 3. Exact Database Changes, Rules Hardening & Emulator Test Suite

### Fixing All Identified Firestore Vulnerabilities

| Area | Current Vulnerability / Gap | Required Fix |
| :--- | :--- | :--- |
| **`websiteOrders` Creation** | Public `create` validates only `items[0]` and trusts client prices, conversions, and totals | Set `allow create: if false;`. Only the App-Check-verified server checkout API writes `websiteOrders` via Admin SDK after validating **every** item (`0..49`), unit, conversion factor, active status, stock, and totals. |
| **`storefrontCatalog` Writes** | Unauthenticated `update` allows anyone to wipe `currentStock` to `0` without placing an order | **Remove unauthenticated `update` completely.** Restrict writes strictly to `isOwner(shopId)` (for catalog metadata, seeding, and owner stock ops) and tightly scoped `staffCanAddSales(shopId)` (ONLY updating `['currentStock', 'updatedAt']` with `currentStock >= 0 && currentStock <= existing().currentStock` inside an accompanying `staffSales` transaction, or via server hook). |
| **`admins/{adminUid}` Rule** | Hardcoded `gateSecret()` literal still present in `Shop-Management-System/firestore.rules` | Remove `gateSecret()` literal completely and validate 64-char SHA-256 hex `ownerProof` (`^[a-f0-9]{64}$`) matching server vault crypto. |
| **Client-Supplied `shopId` Spoofing** | Checkout trusting a `shopId` sent from the browser | Server checkout API **ignores/verifies** client `shopId` against server-configured `CARE_MART_SHOP_ID` + `appState/ownerSetup.ownerUid` + `shops/{shopId}` existence, rejecting mismatches with `403`. |
| **Array Validation Audit (`[0]` checks)** | Other arrays in rules (`staffSales.items`, `packagingUnits`, `batchAllocations`) rely on `[0]` structural checks | Document and verify array bounds/types across critical collections in the Emulator suite; move untrusted multi-item order validation 100% server-side (`websiteOrders allow create: if false`). |
| **`_storefrontRateLimits`** | No rate-limit persistence | Add internal `_storefrontRateLimits/{bucketKey}` collection with `allow read, write: if false;` (Admin SDK only). |
| **Composite Indexes** | Missing order filter index | Add composite index on `websiteOrders` (`ownerUid` ASC, `status` ASC, `createdAt` DESC). |

### Schema Updates (Backwards-Compatible)

- **`Product` (`shops/{shopId}/products/{productId}`):** Add optional `reservedOnlineQty?: number` (`>= 0`, default `0`) allowed in Owner/Staff transactional updates and rules `affectedKeys()`.
- **`StorefrontMeta` (`shops/{shopId}/storefront/meta`):** Add optional `deliveryFee?: number` (`>= 0`) and `freeDeliveryThreshold?: number` (`>= 0`).
- **`WebsiteOrder` (`shops/{shopId}/websiteOrders/{orderId}`):** Preserve all existing required fields verbatim; add optional server-stamped `idempotencyKey?: string` and `sourceChannel?: 'web_storefront'`.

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
3. **Multi-Item Order Validation (Backend Integration / Emulator):**
   - Server checkout test with 3+ items where `items[1]` or `items[2]` has tampered price, invalid packaging unit, negative quantity, or insufficient stock -> rejected atomically (`400`/`409`) with zero Firestore writes.
   - Server checkout test with valid multi-item order (including `0..49` edge cases) -> commits atomically, updates `products.reservedOnlineQty` and `storefrontCatalog.currentStock` for every item.
4. **Owner vs. Staff Permission Tests:**
   - Owner (`isOwner(shopId)`) allowed to confirm (`Pending Confirmation -> Confirmed` with `existsAfter(sales/{linkedSaleId})`), reject (`-> Cancelled/Rejected`), cancel confirmed (`-> Cancelled/Rejected`), and edit `storefront/meta` & `storefrontCatalog`.
   - Sales Staff (`staffCanAddSales(shopId)`) allowed ONLY to list/get `websiteOrders` and update `Confirmed -> Out for Delivery -> Delivered` (fields strictly restricted to `status`, `outForDeliveryAt`/`deliveredAt`, `updatedAt`), and **denied** from setting `Confirmed` or `Cancelled/Rejected` or updating `storefrontCatalog` metadata/prices.
   - Sales Staff without `canAddSales` denied from reading `websiteOrders`.

### App Check & Abuse Protection (Zero-Downtime Coordinated Rollout)

> [!CAUTION]
> **Preventing Management Outage:** Enabling Firestore App Check enforcement before `Shop-Management-System` sends valid App Check tokens will immediately lock out existing Owner and Staff POS users. Both apps **must** ship App Check first before toggling enforcement.

1. **Step 1 (Deploy SDK to Both Apps):** Initialize `initializeAppCheck` (reCAPTCHA Enterprise or v3, plus local/preview debug token support) in **both** `Shop-Management-System` and `Website-for-Care-Mart`.
2. **Step 2 (Monitor Coverage):** Observe Firebase Console -> App Check request metrics for both apps until legitimate Owner, Staff, and Storefront requests show near-100% verified tokens.
3. **Step 3 (Enable Enforcement):** Enforce App Check on Cloud Firestore in Firebase Console and enable strict `X-Firebase-AppCheck` verification in the `POST /api/checkout` backend (`401` on invalid/missing token).
4. **Defense-in-Depth:** Restrict Google Cloud browser API key HTTP referrers to the custom storefront domain + management domain; enforce per-IP and per-phone rate limits + honeypot field checks in `/api/checkout`.

---

## 4. Backend / API & Firebase Hosting / Domain Requirements

### Checkout Backend API (`POST /api/checkout`)

- **Runtime & Billing:** Firebase **Cloud Functions (2nd Gen)** (or Cloud Run Node/TypeScript service) in project `gen-lang-client-0942179409`, using `firebase-admin` pointed at named database `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`. Requires Firebase **Blaze** plan (covered comfortably within monthly free invocation quotas at neighborhood volume; set billing budget alerts).
- **Authoritative Server Behavior:**
  - Ignores any client-provided `unitPrice`, `conversionFactor`, `subtotal`, `deliveryFee`, `totalAmount`, or untrusted `shopId`.
  - Resolves `shopId` strictly from `CARE_MART_SHOP_ID` server config verified against `appState/ownerSetup.ownerUid` (rejecting any mismatched client hint with `403`).
  - Validates `idempotencyKey` (UUID), `customerName` (2–120 chars), normalized `customerPhone` (10–15 digits), `customerAddress` (5–400 chars), `customerNotes` (<=500 chars), and `items` (1–50 items, merging duplicate `(productId, unitName)` lines).
  - Inside `db.runTransaction(...)`: checks `wo_<idempotencyKey>` idempotency, reads `storefront/meta`, `products/{pid}`, and `storefrontCatalog/{pid}` for all items, resolves unit prices/conversions from authoritative catalog data, checks `(currentStock - reservedOnlineQty) >= reqBaseQty`, increments `products.reservedOnlineQty`, updates `storefrontCatalog.currentStock`, and writes `websiteOrders/wo_<idempotencyKey>`.
  - Returns confirmation summary directly (`orderId`, `orderNumber`, `items`, `subtotal`, `deliveryFee`, `totalAmount`, `status: 'Pending Confirmation'`) so `websiteOrders` PII stays 100% unreadable from public clients.

### Independent Firebase Hosting & Custom Domain (`Website-for-Care-Mart`)

1. **Preserve Legacy Code First:** Push/tag current `Website-for-Care-Mart` HEAD (`273580f`) to `archive/legacy-management-copy` before clearing/replacing files.
2. **Dedicated Hosting Site (No `/store` Path):** Create a separate Firebase Hosting site under `gen-lang-client-0942179409` (e.g. `caremart-storefront`) wired solely to `Website-for-Care-Mart` (`firebase.json` + `.firebaserc`):
   - Same-origin rewrite `/api/checkout` -> Cloud Function / Cloud Run `checkout`.
   - SPA fallback `**` -> `/index.html` serving the storefront at `/`.
   - Strict security headers (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy`) and immutable cache headers for `/assets/**`.
3. **Custom Domain & DNS:** Connect the custom domain in Firebase Console -> Hosting -> Add custom domain, add DNS TXT + `A`/`CNAME` records, wait for auto SSL provisioning, and register the domain in reCAPTCHA/App Check and Cloud API Key HTTP referrers.

---

## 5. Implementation Phases & Testing Checklist

### Phase 1: Backup, Rules Hardening, Emulator Tests & Checkout Backend
1. Create `archive/legacy-management-copy` branch/tag on `Website-for-Care-Mart` to preserve commit `273580f`.
2. Reconcile `Shop-Management-System` rules (`remove gateSecret()`, set `websiteOrders allow create: if false`, remove unauthenticated `storefrontCatalog` updates, add `reservedOnlineQty` rule support) without altering POS/business workflows; build and pass the executable Firebase Emulator rules test suite (`@firebase/rules-unit-testing`).
3. Run one-time transactional migration setting `reservedOnlineQty` on `products` from existing `'Pending Confirmation'` orders, and deploy rules + composite indexes.
4. Build and deploy the App-Check-verified `POST /api/checkout` backend with server-resolved `shopId`, rate limiting, and full multi-item transaction tests.

### Phase 2: Coordinated App Check & Transaction-Safe Stock Sync in Management
1. Add App Check initialization to `Shop-Management-System` (first, before enforcement!) and update stock-mutating transactions (`shopService.ts`, `staffService.ts`, `websiteOrderService.ts`) to couple `storefrontCatalog.currentStock` updates inside the same ACID transactions while narrowing `syncStorefrontCatalogDocuments` to metadata-only sync.
2. Keep existing POS, Sales, Purchases, Inventory, Products, Staff, Dashboard, Discord, and Google Sheets behaviors intact and verify all Vitest suites pass.

### Phase 3: Standalone Storefront Build (`Website-for-Care-Mart`)
1. Build the customer-only mobile-first SPA in `Website-for-Care-Mart` with App Check initialization, curated local category photography (`generate_image`), live `onSnapshot` catalog listeners, search/category/brand filters, unit selector, shop-scoped `localStorage` cart with stock clamping, COD checkout wired to `/api/checkout`, and `Pending Confirmation` receipt screen.
2. Optionally add `deliveryFee` / `freeDeliveryThreshold` settings and Product Image input in Management if approved.

### Phase 4: Hosting Cutover, App Check Enforcement & QA Sign-Off
1. Deploy `Website-for-Care-Mart` to dedicated Firebase Hosting site, attach custom domain + SSL, verify App Check token metrics for **both** Management and Storefront apps, then enable Firestore App Check enforcement.
2. Execute full verification checklist below.

### Pre-Launch Testing Checklist

- **Executable Emulator & Security Tests**
  - [ ] `@firebase/rules-unit-testing` suite passes against Firestore Emulator: unauthorized PII reads blocked, unauthenticated `storefrontCatalog` updates blocked, direct `websiteOrders` client writes blocked, invalid `admins` proof rejected, Staff restricted from financial confirm/cancel.
  - [ ] Missing/invalid `X-Firebase-AppCheck` token rejected (`401`/`403`) on `/api/checkout` and Firestore (after dual-app rollout).
  - [ ] Client-supplied mismatched `shopId`, tampered `unitPrice`, `conversionFactor`, `subtotal`, `totalAmount`, >50 items, malformed item at index `1..49`, or invalid phone rejected (`400`/`403`/`409`).
- **Stock Synchronization & Concurrency**
  - [ ] Simultaneous checkout requests for the last 1 unit yield exactly **1** `Pending Confirmation` order and **1** `409 Conflict` rejection.
  - [ ] Concurrent checkout + Management catalog update never overwrites `storefrontCatalog.currentStock`.
  - [ ] POS sale, purchase, stock adjustment, order confirm, pending rejection, and post-confirm cancellation all keep `products.currentStock`, `products.reservedOnlineQty`, `storefrontCatalog.currentStock`, and FIFO `inventoryBatches` mathematically consistent.
  - [ ] Repeated checkout submission with same `idempotencyKey` replays original order without double stock reservation.
- **Management Reconciliation & UX**
  - [ ] Owner Confirm creates `'website'` sale, FIFO allocations, stock movements, audit logs, Discord alert, and Google Sheets sync.
  - [ ] Live cart clamps automatically with notice when stock drops mid-session; custom domain serves `/` cleanly on mobile (`375px`), tablet (`768px`), and desktop (`1440px`) with zero admin routes.

---

## 6. Risks, Dependencies & Remaining Owner Decisions

### Key Risks & Mitigations
- **Management Lockout During App Check Cutover:** Enforcing App Check before existing Management sessions have updated clients breaks POS usage. *Mitigation:* Ship App Check in `Shop-Management-System` first, confirm 100% token coverage in Firebase Console, then toggle enforcement.
- **Firebase Blaze Plan Dependency:** Cloud Functions v2 / Cloud Run IAM access requires Blaze billing. *Mitigation:* Confirm Blaze status and set monthly budget alerts.
- **Offline POS vs. Online Reservation Drift:** If physical store stock is sold in-store after an online pending order already reserved it, `confirmWebsiteOrder` protects real inventory by halting confirmation with an insufficient-stock modal so the Owner can resolve with the customer.

### Remaining Decisions Requiring Your Confirmation Before Execution

1. **Archive & Rebuild `Website-for-Care-Mart`:** Confirm creating `archive/legacy-management-copy` on `Website-for-Care-Mart` to preserve commit `273580f`, then replacing `main` with the standalone customer storefront.
2. **Approve Targeted `Shop-Management-System` Hardening:** Approve the scoped changes in `Shop-Management-System` strictly limited to: (a) fixing the `firestore.rules` vulnerabilities, (b) coupling `storefrontCatalog` updates inside existing stock transactions + removing reactive stock overwrites, and (c) initializing App Check—without altering any existing POS, Sales, Inventory, or UI workflows.
3. **Firebase Blaze Plan & Authoritative `shopId`:** Confirm project `gen-lang-client-0942179409` is on (or ready to upgrade to) **Blaze** for the `/api/checkout` backend, and confirm the single authoritative `shopId` (`ownerUid`) to pin server-side.
4. **Custom Domain, Delivery Fee & Product Images:** Provide the target custom domain (e.g., `caremart.pk` or `shop.caremart.pk`), confirm initial COD delivery fee policy (PKR 0, flat fee, or free-over-threshold), and confirm whether to include a Product Image input in Management's Products page.
