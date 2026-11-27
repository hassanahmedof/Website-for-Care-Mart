# CareMart Customer E-Commerce Storefront — Final Implementation Plan

> **Document Purpose:** Complete technical audit, architecture specification, security requirements, Firebase Hosting & custom domain setup, implementation phases, and testing checklist for building and deploying the standalone **CareMart Customer E-Commerce Storefront** (`Website-for-Care-Mart`) integrated safely with the existing **CareMart Shop Management System** (`Shop-Management-System`).
>
> **Target Firebase Project:** `gen-lang-client-0942179409`
> **Target Named Firestore Database:** `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`

---

## Executive Summary

- **Storefront Isolation:** The customer-facing storefront will run as an **independent React + TypeScript + Vite SPA** hosted on its own **Firebase Hosting site and custom domain** (no `/store` path, zero admin/staff routes, zero Admin SDK credentials).
- **Management Safety:** The existing `Shop-Management-System` domain, POS workflows, sales ledger, FIFO inventory batches, Discord notifications, and Google Sheets sync remain intact.
- **Zero Client Trust at Checkout:** Because Firestore Security Rules (`rules_version = '2'`) cannot validate multi-item cart math, dynamic packaging unit prices, or >10 cross-document stock decrements, order submission **must** go through an **App-Check-verified server checkout endpoint** (Cloud Function v2 or Cloud Run) rather than direct unauthenticated Firestore writes.
- **Cash on Delivery (COD) Order Lifecycle:** Website orders enter Management as `"Pending Confirmation"`, reserve storefront availability immediately, and **only** become real POS sales (`recordedByRole: 'website'`, FIFO batch deduction, Discord alert, Google Sheets sync) when explicitly confirmed by the Shop Owner.

---

## 1. Repository Comparison & Current-State Findings

Both GitHub repositories were inspected directly prior to planning:

| Inspection Dimension | `Website-for-Care-Mart` (`273580f`) | `Shop-Management-System` (`a967c49`) |
| :--- | :--- | :--- |
| **Actual Codebase** | Older duplicate of the CareMart Shop Management System (Admin/POS/Staff React + Express app). **Contains no storefront code.** | Active Management System, ahead by 5 commits (`8f51451`, `5dec0cc`, `83e51fd`, `cbb6084`, `a967c49`). |
| **Firebase Configuration** | Commits `firebase-applet-config.json` targeting `gen-lang-client-0942179409` / DB `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe` (`recaptchaSiteKey: ""`). | Removed committed config; added `firebase-applet-config.example.json` + `VITE_FIREBASE_*` / `FIREBASE_*` env var overrides in `src/lib/firebase.ts` and `server.ts`. |
| **Storefront & Order Support** | None (`storefront`, `storefrontCatalog`, `websiteOrders` absent). | **Implemented:** `StorefrontMeta`, `StorefrontCatalogItem`, `WebsiteOrder`, `WebsiteOrdersPage.tsx`, `websiteOrderService.ts`, `websiteOrders.test.ts`, `ShopDataContext` sync, and `'website'` attribution across `Sales`, `Dashboard`, `Analytics`, Discord, and Google Sheets. |
| **Security & Rules** | Older `firestore.rules` without storefront collections. | Added `storefront`, `storefrontCatalog`, and `websiteOrders` rules + `FIRESTORE_RULES_LIST_VALIDATION_REPORT.md`, **but** critical checkout/rule gaps remain (detailed in Section 3). |
| **Hosting & Cloud Functions** | None (`firebase.json`, `.firebaserc`, `functions/` absent). | None (`firebase.json`, `.firebaserc`, `functions/` absent). `server.ts` uses Firebase Auth JWT + Firestore REST API (no `firebase-admin`). |

### What Already Exists vs. What Must Be Built

#### Already Exists in `Shop-Management-System` (`a967c49`)
1. **Sanitized Catalog & Shop Metadata Schema (`src/types/shop.ts`, `src/services/websiteOrderService.ts`, `src/utils/packaging.ts`):**
   - `shops/{shopId}/storefront/meta` (`StorefrontMeta`): `ownerUid`, `shopName`, `phone`, `address`, `currency: 'PKR'`, `updatedAt`.
   - `shops/{shopId}/storefrontCatalog/{productId}` (`StorefrontCatalogItem`): `ownerUid`, `productId`, `name`, `category`, `brand`, `salePrice`, `currentStock`, `unit`, `baseUnit`, `packagingUnits: StorefrontPackagingOption[]`, `image`, `isActive`, `updatedAt`.
   - Strictly omits private fields (`purchasePrice`, `wholesalePrice`, `profitMarginPct`, `supplierId`, `supplierName`, `expiryDate`).
   - `Product` also gained optional `image?: string` (`maxLength: 500`).
2. **Reactive Owner-Side Sync (`src/contexts/ShopDataContext.tsx`):**
   - `syncStorefrontMeta` keeps `storefront/meta` synced with `settings`.
   - `syncStorefrontCatalogDocuments` computes `availableStock = max(0, product.currentStock - pendingReservedQty)` across all `'Pending Confirmation'` orders and updates `storefrontCatalog` in batches when the Owner portal is settled online.
3. **Website Orders Lifecycle & Management UI (`src/pages/WebsiteOrdersPage.tsx`, `src/services/websiteOrderService.ts`):**
   - Owner can **Confirm** (`confirmWebsiteOrder`), **Reject Pending** (`rejectWebsiteOrder`), **Cancel Confirmed / Out for Delivery** (`cancelConfirmedWebsiteOrder`), and advance delivery status (`updateWebsiteOrderDeliveryStatus`).
   - Sales staff with `canAddSales` can view orders (read-only financial confirmation) and move orders from `Confirmed` -> `Out for Delivery` -> `Delivered` (`StaffPortalView.tsx`).
   - Confirming atomically creates a `Sale` (`recordedByRole: 'website'`, `staffId: 'website_storefront'`, `staffName: 'Website Storefront'`, `paymentMethod: 'Cash'`), writes `saleItems`, deducts `products.currentStock` + FIFO `inventoryBatches`, writes `stockMovements` + `auditLogs`, dispatches Discord notifications (`discordNotificationService.ts` -> `/api/discord/notify`), and queues Google Sheets sync (`Sales`, `Sales Details`, `Products`, `Inventory`, `Stock Movements`, `Daily Summary`, `Monthly Summary`, `Staff Performance`).
   - Cancelling a confirmed order atomically reverses the linked `Sale` (`status: 'cancelled'`), restores `products.currentStock` and exact `inventoryBatches`, logs return `stockMovements`, and queues Google Sheets cancellation sync.

#### Missing Infrastructure & Gaps To Build / Fix
1. **Customer-Facing Storefront Application:** `Website-for-Care-Mart` currently has no storefront UI and must be rebuilt as a standalone customer-only application.
2. **Server-Validated Checkout API:** No Cloud Function or backend checkout endpoint exists yet to verify prices, packaging conversions, stock, totals, idempotency, or App Check tokens.
3. **Firebase App Check & Abuse Protection:** Neither repository initializes `firebase/app-check` or enforces App Check tokens / rate limits.
4. **Firebase Hosting & Custom Domain Config:** Neither repository contains `firebase.json`, `.firebaserc`, hosting site targets, API rewrites, or custom domain/SSL setup.
5. **Product Image Input & Delivery Fee Config:** `ProductsPage.tsx` has no form field to set `Product.image`, and `ShopSettings` has no `deliveryFee` or `freeDeliveryThreshold` setting yet.
6. **Local vs. GitHub Management Drift:** The local AI Studio container has dev-server runtime secret bootstrapping (`ensureRuntimeSecrets` in `server.ts`), Vite `allowedHosts`, and `gateSecret()` removal in `firestore.rules`, whereas `Shop-Management-System` (`a967c49`) has the Website Orders implementation but still retains the hardcoded `gateSecret()` string in `firestore.rules`. Both sets of fixes must be reconciled cleanly.

---

## 2. Final Architecture & Customer-to-Management Order Flow

### High-Level Architecture

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  DOMAIN 1: Custom Storefront Domain (e.g. shop.caremart.pk)                  │
│  Repo: Website-for-Care-Mart  │  Deploy: Firebase Hosting (Independent Site) │
│                                                                              │
│  • Customer-Only SPA (Homepage, Categories, Search, Filters, Product Modal,  │
│    Packaging Unit Selector, Persistent Cart Drawer, COD Checkout, Receipt)   │
│  • Firebase App Check (reCAPTCHA Enterprise / v3)                            │
│  • Public Read-Only Firestore Listeners:                                     │
│      - appState/ownerSetup (resolve shopId)                                  │
│      - shops/{shopId}/storefront/meta                                        │
│      - shops/{shopId}/storefrontCatalog (isActive == true)                   │
│  • Same-Origin Checkout POST ──► /api/checkout (+ X-Firebase-AppCheck)       │
└──────────────────────────────────────────────┬───────────────────────────────┘
                                               │ HTTPS (Firebase Hosting Rewrite)
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  SERVERLESS CHECKOUT AUTHORITY (Cloud Function v2 / Cloud Run API)           │
│                                                                              │
│  1. Verify Firebase App Check token (`X-Firebase-AppCheck`)                  │
│  2. Enforce IP + phone rate limits & strict input schema (1..50 items)       │
│  3. Run Atomic Firestore Transaction (`ai-studio-36596f53-ce10-4ba0-aae2`):  │
│     a. Check `websiteOrders/wo_<idempotencyKey>` -> return existing if retry │
│     b. Read `storefront/meta` & ALL `storefrontCatalog/{productId}` docs     │
│     c. Verify every item is active and unit matches baseUnit/packagingUnits  │
│     d. Compute authoritative `unitPrice`, `conversionFactor`, `baseQuantity`,│
│        `lineTotal`, `subtotal`, `deliveryFee`, `totalAmount` on the server   │
│     e. Verify `currentStock >= requestedBaseQty` for every product           │
│     f. Decrement `storefrontCatalog.currentStock` for ALL ordered products   │
│     g. Create `websiteOrders/wo_<idempotencyKey>` (`Pending Confirmation`)   │
└──────────────────────────────────────────────┬───────────────────────────────┘
                                               │ Shared Firestore Database
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  SHARED FIREBASE PROJECT (`gen-lang-client-0942179409`)                     │
│  Database: `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`                  │
│                                                                              │
│  Public Read:     `appState/ownerSetup`, `storefront/meta`,                  │
│                   `storefrontCatalog/*`                                      │
│  Backend Write:   `websiteOrders/*`, `storefrontCatalog/*` (reservation),    │
│                   `_rateLimits/*` (internal abuse counters)                  │
│  Private/Auth:    `products/*`, `sales/*`, `saleItems/*`, `inventoryBatches/*`,│
│                   `stockMovements/*`, `auditLogs/*`, `settings/*`, `staff/*` │
└──────────────────────────────────────────────┬───────────────────────────────┘
                                               │ Authenticated Owner / Staff
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  DOMAIN 2: Existing Management System Domain (Unchanged Portal)              │
│  Repo: Shop-Management-System  │  Deploy: Existing Cloud Run / Host          │
│                                                                              │
│  • Owner opens Website Orders:                                               │
│    - Confirm ──► Atomic Sale (`recordedByRole: 'website'`) + FIFO Batches +  │
│                  `products` stock deduction + `stockMovements` + `auditLogs` │
│                  + Discord webhook + Google Sheets sync                      │
│    - Reject (Pending) ──► Restores `storefrontCatalog` reservation ONLY      │
│    - Cancel (Confirmed/Dispatched) ──► Reverses Sale + Restores FIFO Batches │
│      + Re-syncs Google Sheets & `storefrontCatalog`                          │
│  • Staff (`canAddSales`) ──► Delivery progression (Out for Delivery/Delivered)│
└──────────────────────────────────────────────────────────────────────────────┘
```

### Order Lifecycle, Edge Cases & Concurrency Rules

1. **Order Placement (`Pending Confirmation`):**
   - Shopper builds cart in browser (`localStorage` scoped by `shopId`). Live `onSnapshot` continuously clamps cart quantities and alerts the shopper if available `storefrontCatalog.currentStock` drops while browsing.
   - Checkout sends `{ shopId, idempotencyKey, customerName, customerPhone, customerAddress, customerNotes, items: [{ productId, unitName, quantity }] }` **only**—never trusting browser prices, conversion factors, or totals.
   - Checkout button locks during submission; the same `idempotencyKey` (`UUIDv4`) is reused if the user retries after a network blip.
   - Inside the server Firestore transaction, `websiteOrders/wo_<idempotencyKey>` prevents duplicate orders; `storefrontCatalog.currentStock` is decremented for every ordered product; order is created with `status: 'Pending Confirmation'`.
2. **Concurrent Last-Unit Purchases:**
   - If two shoppers submit at the exact same instant for the last 1 unit of Product X, Firestore optimistic concurrency executes the transaction for Shopper A (`1 -> 0`) and retries/aborts Shopper B (`0 < 1`), returning `409 Conflict` with the exact out-of-stock product details while Shopper B's live `onSnapshot` immediately updates the UI to `Out of Stock`.
3. **Owner Confirmation -> Actual Sale:**
   - Only the authenticated Owner can click **Confirm** (`confirmWebsiteOrder`).
   - Management atomically verifies real `products.currentStock`, allocates FIFO `inventoryBatches`, decrements `products.currentStock`, writes `sales`, `saleItems`, `stockMovements`, and `auditLogs`, links `linkedSaleId` / `linkedSaleNumber` on the `websiteOrders` doc, triggers Discord notification, and enqueues Google Sheets sync.
   - If in-store POS sales reduced physical `products.currentStock` below the pending order quantity before confirmation, `confirmWebsiteOrder` aborts cleanly and displays an `"Insufficient real stock detected"` warning modal so the Owner can contact the customer or reject safely.
4. **Rejection (Pre-Confirmation) & Cancellation (Post-Confirmation):**
   - **Pending Rejection (`rejectWebsiteOrder`):** Marks `status: 'Cancelled/Rejected'`, records `rejectionReason`, and restores reserved `baseQuantity` back into `storefrontCatalog.currentStock` (capped at real `products.currentStock`). Real `products`, `inventoryBatches`, and `sales` are never touched.
   - **Post-Confirmation Cancellation (`cancelConfirmedWebsiteOrder`):** Marks `status: 'Cancelled/Rejected'`, sets linked `Sale` to `status: 'cancelled'`, restores `products.currentStock` and exact consumed `inventoryBatches`, logs return `stockMovements` + `auditLogs`, re-queues Google Sheets sync, and triggers `ShopDataContext` catalog resync.

### Storefront UX & Mobile-First Design Specification

- **Visual Identity:** Clean neighborhood pharmacy & family-care retail aesthetic—off-white canvas (`#f8faf7`), crisp white cards (`#ffffff`), hairline borders (`#e2ebe1`), deep slate typography (`#141d15`), and botanical green (`#4d8b0e` / hover `#3f730a`) reserved strictly for primary CTAs (**Add to Bag**, **Place Order**).
- **Typography:** `Plus Jakarta Sans` for headings/product titles (`text-wrap: balance`), `DM Sans` for body copy & checkout fields, `JetBrains Mono` (`tabular-nums`) for PKR prices, unit conversion badges, and stock counts.
- **Mobile-First Views:**
  - Single-row 3-zone header (CareMart logo/wordmark, category quick links, Bag drawer button with live count).
  - Focused homepage: Hero banner with curated wellness/family-care imagery, category cards, live-filtered product grid (1 col mobile / 2 col tablet / 3 col desktop) with search, category tabs, brand filter, and `In Stock` / `Low Stock` / `Out of Stock` status.
  - Product detail modal/sheet with allowed retail `packagingUnits` selector (`Piece` vs `Pack` vs `Box`, displaying exact PKR unit price and max purchasable units from live stock).
  - Slide-over Shopping Bag drawer with stock-capped `+`/`-` steppers and live-clamping notices.
  - Cash-on-Delivery Checkout form validating Full Name (min 2 chars), Phone/WhatsApp (`10–15` digits), Delivery Address (min 5 chars), optional Delivery Notes, itemized PKR subtotal + delivery fee + total payable on delivery.
  - Confirmation Screen displaying unique Order Number (`WEB-...`), itemized summary, total payable in PKR on delivery, explicit **"Pending Confirmation"** notice explaining WhatsApp/phone confirmation from CareMart, and **Continue Shopping**.

---

## 3. Exact Database Changes & Security Requirements

### Security Audit of Current `Shop-Management-System/firestore.rules`

Inspection of `Shop-Management-System/firestore.rules` (`a967c49`) plus `FIRESTORE_RULES_LIST_VALIDATION_REPORT.md` revealed **four severe vulnerabilities** that must be fixed before launching public storefront access:

1. **Multi-Item Array Validation Gap (`items[1..49]`):**
   - `isValidWebsiteOrderCore` only calls `isValidWebsiteOrderItemMap(data.items[0])`, and `websiteOrders allow create` only runs `get`/`getAfter` on `items[0].productId`. Any item at index `1..49` is unvalidated and can reference nonexistent, inactive, or out-of-stock products without decrementing `storefrontCatalog`.
2. **Zero Price, Conversion, or Total Verification:**
   - Even for `items[0]`, `firestore.rules` does **not** verify that `unitPrice` matches `storefrontCatalog/{productId}.salePrice` or `packagingUnits[i].salePrice`, does **not** verify `conversionFactor`, does **not** verify `baseQuantity == quantity * conversionFactor`, does **not** verify `lineTotal == quantity * unitPrice`, does **not** verify `subtotal == sum(items[*].lineTotal)`, and only checks `after.currentStock < before.currentStock` rather than `after.currentStock == before.currentStock - baseQuantity`.
3. **Unauthenticated Catalog Stock-Wipe DoS:**
   - `match /storefrontCatalog/{productId} allow update` allows **any unauthenticated client** to reduce `currentStock` to `0` directly (`incoming().currentStock < existing().currentStock && incoming().currentStock >= 0`) without proving a `websiteOrders` document was created in the same transaction.
4. **Hardcoded `gateSecret()` Literal Regression:**
   - Lines `56–58` and `1014` in `Shop-Management-System/firestore.rules` still contain the literal `'cm_gate_7d3e9a2c4f1b8e6092c4a1d7f5b8e301'`, which was already removed in the local hardened copy (`data.ownerProof.matches('^[a-f0-9]{64}$')`).

### Required Firestore Rules Changes

```text
1. /shops/{shopId}/storefrontCatalog/{productId}:
   - allow get, list: Public read ONLY (consider restricting to `isActive == true` or sanitized catalog docs; zero private fields).
   - allow create, update, delete: STRICTLY `isOwner(shopId)` ONLY.
   - REMOVE unauthenticated `update` branch completely (eliminates stock-wipe DoS).

2. /shops/{shopId}/websiteOrders/{orderId}:
   - allow create: `if false;` (ALL order creation goes through the App-Check-protected server checkout API using Firebase Admin SDK).
   - allow get, list: `isOwner(shopId) || staffCanAddSales(shopId)` (customer PII remains 100% private).
   - allow update: Keep strict Owner / Staff status-transition state guards (`Pending Confirmation -> Confirmed / Cancelled/Rejected`, `Confirmed -> Out for Delivery / Delivered / Cancelled/Rejected`, `Out for Delivery -> Delivered / Cancelled/Rejected`).
   - allow delete: `if false;`

3. /shops/{shopId}/storefront/{metaId}:
   - allow get: Public (`metaId == 'meta'`), `allow list: if false;`.
   - allow create, update: `isOwner(shopId)` only (allow optional `deliveryFee` and `freeDeliveryThreshold` numeric fields).

4. /admins/{adminUid}:
   - Remove hardcoded `gateSecret()` literal; keep strict `isValidAdminRecord(incoming())` with `ownerProof.matches('^[a-f0-9]{64}$')`.
```

### Required Schema Additions (100% Backwards-Compatible)

- **`StorefrontMeta` (`shops/{shopId}/storefront/meta`)**:
  - Existing: `ownerUid`, `shopName`, `phone`, `address`, `currency`, `updatedAt`.
  - Optional additions: `deliveryFee?: number` (`>= 0`, default `0`), `freeDeliveryThreshold?: number` (`>= 0`, optional), `deliveryAreas?: string` (optional display note).
- **`WebsiteOrder` (`shops/{shopId}/websiteOrders/{orderId}`)**:
  - Existing required fields remain **identical**: `ownerUid`, `shopId`, `orderNumber`, `customerName`, `customerPhone`, `customerAddress`, `customerNotes`, `paymentMethod: 'Cash on Delivery'`, `status: 'Pending Confirmation'`, `items`, `itemCount`, `totalQuantity`, `subtotal`, `deliveryFee`, `totalAmount`, `createdAt`, `updatedAt`.
  - Optional server metadata: `idempotencyKey?: string`, `sourceChannel?: 'web_storefront'`.
- **Rate-Limit Tracking Collection (`_storefrontRateLimits/{bucketKey}`)**:
  - Locked `allow read, write: if false;` in `firestore.rules` (server-only via Admin SDK) to throttle bursts by hashed IP and normalized phone number.
- **Firestore Indexes (`firestore.indexes.json`)**:
  - Add composite index on `websiteOrders` (`ownerUid` ASC, `createdAt` DESC) and (`ownerUid` ASC, `status` ASC, `createdAt` DESC) for scalable filtering.

### App Check & Abuse Protection

1. **Firebase App Check Enforcement:**
   - Register **reCAPTCHA Enterprise** (or reCAPTCHA v3) site key in Firebase Console -> App Check for both the Storefront custom domain and Management domain.
   - Storefront initializes `initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true })` before attaching Firestore listeners.
   - Enable **App Check enforcement** for Cloud Firestore in Firebase Console (after verifying both Storefront and Management apps send valid App Check tokens!).
   - Checkout backend calls `getAppCheck().verifyToken(appCheckToken)` and rejects missing/invalid tokens with `401 Unauthorized`.
2. **API Key & CORS Restrictions:**
   - Restrict the public Firebase Browser API Key in Google Cloud Console by **HTTP Referrers** limited to your storefront custom domain, management domain, and localhost/preview origins.
   - Restrict backend CORS exclusively to the storefront custom domain (or serve via Firebase Hosting same-origin `/api/checkout` rewrite).
3. **Duplicate & Spam Controls:**
   - Enforce `idempotencyKey` (`wo_<key>`) so double-clicks or retries never create duplicate orders.
   - Enforce per-IP (e.g., max 10 orders/hour) and per-phone (e.g., max 5 pending/hourly orders) sliding-window caps plus honeypot field rejection.

---

## 4. Backend / API & Firebase Hosting / Domain Requirements

### Checkout Backend API Contract

- **Runtime:** Firebase Cloud Functions (2nd Gen HTTPS function `checkout` in `functions/`) OR Cloud Run Node/TypeScript service within GCP project `gen-lang-client-0942179409`, using `firebase-admin` initialized with `getFirestore(adminApp, 'ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe')`.
- **Billing Requirement:** Requires Firebase **Blaze** (pay-as-you-go) plan for Cloud Functions v2 / Cloud Run IAM Firestore access. (Neighborhood storefront traffic comfortably stays within Blaze free monthly invocation quotas; configure GCP budget alerts.)
- **Endpoint (`POST /api/checkout`):**
  - **Headers:** `Content-Type: application/json`, `X-Firebase-AppCheck: <token>`.
  - **Request Body:**
    ```json
    {
      "shopId": "<ownerUid>",
      "idempotencyKey": "<uuid-v4>",
      "customerName": "Ayesha Khan",
      "customerPhone": "03001234567",
      "customerAddress": "House 14, Street 6, Gulshan...",
      "customerNotes": "Call before arrival",
      "items": [
        { "productId": "prod_abc", "unitName": "Pack", "quantity": 2 }
      ]
    }
    ```
  - **Server Validation Steps:**
    1. Validate `idempotencyKey` format (UUID / alphanumeric 16–64 chars), `customerName` (2–120 chars), `customerPhone` (`10–15` digits after normalization, regex-safe), `customerAddress` (5–400 chars), `customerNotes` (`<= 500` chars), and `items` (`1 <= length <= 50`). Merge duplicate `(productId, unitName)` lines cleanly.
    2. Run rate-limit check on hashed IP and normalized phone number.
    3. Execute `db.runTransaction(...)`:
       - If `websiteOrders/wo_<idempotencyKey>` already exists, return `200 OK` with its `orderNumber`, `totalAmount`, and itemized receipt (idempotent replay).
       - Read `storefront/meta` and every unique `storefrontCatalog/{productId}` document inside the transaction.
       - For each item: verify doc exists and `isActive === true`; resolve `unitName` against `baseUnit` (price = `salePrice`, factor = `1`) or an allowed entry in `packagingUnits` where `allowSale !== false` (price = `pkg.salePrice`, factor = `pkg.conversionQty`); reject unknown/disallowed units with `400`.
       - Aggregate total `requestedBaseQty` per `productId` and verify `currentStock >= requestedBaseQty` (return `409 Conflict` with per-item availability details if insufficient).
       - Compute `lineTotal`, `subtotal`, `deliveryFee` (from `storefront/meta` rule), and `totalAmount`.
       - Decrement `storefrontCatalog/{productId}.currentStock` for **all** ordered products and create `websiteOrders/wo_<idempotencyKey>` (`status: 'Pending Confirmation'`, `paymentMethod: 'Cash on Delivery'`, server timestamps).
  - **Response (`201 Created` / `200 OK` on replay):** Returns `{ orderId, orderNumber, status: 'Pending Confirmation', items, subtotal, deliveryFee, totalAmount, shopMeta }` so the storefront immediately renders the confirmation screen without needing public read access to `websiteOrders`.

### Independent Firebase Hosting & Custom Domain Setup (`Website-for-Care-Mart`)

1. **Create Dedicated Hosting Site:**
   - Under project `gen-lang-client-0942179409`, create a separate Firebase Hosting site (e.g., `caremart-storefront`) distinct from any Management deployment.
2. **Hosting Configuration (`firebase.json` & `.firebaserc` in `Website-for-Care-Mart`):**
   - Configure `"target": "storefront"` pointing to `"dist"` with:
     - Rewrite `/api/checkout` -> Cloud Function `checkout` (or Cloud Run service `caremart-checkout`).
     - Rewrite `**` -> `/index.html` for client-side navigation (root `/` catalog, category routes, checkout, confirmation — **zero `/store` prefix**).
     - Security headers: `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, strict `Content-Security-Policy`, and immutable caching for `/assets/**`.
3. **Custom Domain Cutover:**
   - Connect your custom domain (e.g., `caremart.pk` / `www.caremart.pk` or `shop.caremart.pk`) in Firebase Console -> Hosting -> Custom Domains.
   - Add the verification TXT record and `A` / `CNAME` DNS records provided by Firebase Hosting.
   - Wait for automatic SSL certificate provisioning, then add the custom domain to reCAPTCHA / App Check and Cloud API Key HTTP referrer restrictions.

---

## 5. Implementation Phases & Testing Checklist

### Phase 1: Reconcile Management Repo, Harden Rules & Deploy Checkout API
1. Sync `Shop-Management-System` (`a967c49`) cleanly with local runtime/security fixes (remove `gateSecret()` literal in `firestore.rules`, keep `ensureRuntimeSecrets` dev convenience if needed).
2. Update `firestore.rules` to set `websiteOrders allow create: if false;` and remove public `storefrontCatalog update`; lint with `@firebase/eslint-plugin-security-rules` and deploy rules + composite indexes.
3. Configure Firebase App Check (reCAPTCHA Enterprise/v3 site key) and build + deploy the `checkout` Cloud Function v2 / Cloud Run endpoint against named DB `ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe`.

### Phase 2: Build Standalone Customer Storefront (`Website-for-Care-Mart`)
1. Cleanly replace the duplicated Management codebase in `Website-for-Care-Mart` with a standalone customer-only SPA (`src/` containing only storefront components, Firebase client + App Check init, catalog listener, cart persistence, checkout client, and confirmation view).
2. Generate curated local hero and category photography assets (`generate_image`) paired cleanly with product cards (falling back gracefully when `product.image` is empty).
3. Implement responsive mobile-first UI, packaging selector, stock-capped cart steppers, live stock-clamping alert banner, COD checkout validation, and `idempotencyKey` retry handling.

### Phase 3: Optional Management Enhancements (Non-Breaking)
1. Add COD delivery fee / free-delivery threshold controls to Management Shop Settings (synced into `storefront/meta`).
2. Add optional Product Image URL field + preview in Management `ProductsPage.tsx` (matching existing `Product.image` schema).

### Phase 4: Hosting Cutover & End-to-End QA
1. Deploy `Website-for-Care-Mart` to dedicated Firebase Hosting site and attach custom domain + SSL.
2. Execute the complete verification checklist below before public launch.

### Comprehensive Testing Checklist

- **Catalog Sanitization & Live Sync**
  - [ ] Public catalog listener receives only `StorefrontCatalogItem` fields; zero `purchasePrice`, `wholesalePrice`, `profitMarginPct`, or `supplierName` present in Firestore payload or network responses.
  - [ ] Deactivating a product or updating `salePrice` / `packagingUnits` / `currentStock` in Management updates the live storefront immediately via `onSnapshot`.
  - [ ] If stock drops below a shopper's saved cart quantity while browsing, the cart clamps automatically and notifies the customer.
- **Server-Side Validation & Abuse Protection**
  - [ ] Missing or forged `X-Firebase-AppCheck` header is rejected (`401`/`403`).
  - [ ] Tampered `unitPrice`, `conversionFactor`, `subtotal`, `totalAmount`, invalid `unitName`, negative/zero quantity, >50 items, invalid phone (<10 or >15 digits), or out-of-stock item at any array index (`0..49`) is rejected (`400`/`409`).
  - [ ] Direct browser calls attempting `addDoc`/`setDoc` on `websiteOrders` or `updateDoc` on `storefrontCatalog` fail with `PERMISSION_DENIED`.
  - [ ] Repeating the exact same checkout payload with the same `idempotencyKey` returns the original order number without double-deducting stock.
- **Concurrency & Inventory Reconciliation**
  - [ ] Simultaneous checkout requests from two browsers for the last 1 unit of an item result in **1** `Pending Confirmation` order and **1** `409 Conflict` insufficient-stock response.
  - [ ] Pending order appears in Management `Website Orders` with zero premature impact on `Sales`, `Dashboard` revenue, FIFO batches, Discord, or Google Sheets.
  - [ ] Owner **Confirm** atomically creates a `'website'` sale, deducts real stock & FIFO batches, posts Discord alert, and syncs Google Sheets.
  - [ ] Owner **Reject** on a pending order restores `storefrontCatalog` stock only without altering real products/batches/sales.
  - [ ] Owner **Cancel** on a confirmed / out-for-delivery order reverses the linked sale, restores exact FIFO batches and real stock, restores `storefrontCatalog`, and queues Google Sheets cancellation sync.
  - [ ] Staff (`canAddSales`) can mark `Out for Delivery` / `Delivered` but cannot financially confirm or cancel orders.
- **Deployment & Mobile UX**
  - [ ] Custom domain serves cleanly at `/` (no `/store` path, no admin routes) over HTTPS across mobile (`375px`), tablet (`768px`), and desktop (`1440px`).

---

## 6. Risks, Dependencies & Essential Questions Requiring Decision

### Key Risks & Mitigations
- **Blaze Plan Requirement:** Server-side Cloud Functions v2 / Cloud Run Firestore transactions require Firebase **Blaze** billing. *Mitigation:* Confirm Blaze status and set low monthly budget alerts; typical neighborhood retail traffic stays within free monthly tiers.
- **In-Store vs. Online Simultaneous Stock Oversell:** If a cashier sells the last physical unit in-store before the Owner confirms an already-pending website order (or while the Owner Management tab is offline), real stock may be lower than reserved storefront stock at confirmation time. *Mitigation:* `confirmWebsiteOrder` already detects shortfalls atomically and alerts the Owner via an insufficient-stock modal.
- **App Check False Blocks on Cutover:** Turning on Firestore App Check enforcement before both Management and Storefront apps initialize App Check will block legitimate Owner/POS sessions. *Mitigation:* Deploy App Check initialization to **both** apps first, monitor App Check request metrics in Firebase Console, and then toggle Firestore enforcement.

### Open Questions Requiring Owner Decision Before Execution

1. **Confirm Repo Assignment:** Approve replacing the outdated Management duplicate in `Website-for-Care-Mart` with the clean standalone Customer Storefront codebase while keeping `Shop-Management-System` strictly for Management.
2. **Confirm Firebase Blaze & Backend Target:** Confirm `gen-lang-client-0942179409` is on (or ready to upgrade to) the **Blaze** plan so we can deploy the App-Check-verified checkout Cloud Function / Cloud Run endpoint.
3. **Confirm Custom Domain & Delivery Fee Rules:** Provide the custom storefront domain (e.g., `caremart.pk` or `shop.caremart.pk`) and confirm initial COD delivery pricing (flat fee, free over PKR threshold, or PKR 0 initially).
4. **Confirm Product Images Scope:** Confirm whether to launch with curated category photography + clean fallbacks first, or also add a product image input field inside Management's `ProductsPage.tsx`.
