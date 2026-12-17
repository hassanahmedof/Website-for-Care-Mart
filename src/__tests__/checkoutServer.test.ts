import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import http from 'http';
import { createCheckoutApp, resetRateLimitsForTesting } from '../../server';

const SHOP_ID = 'XHLzbHR864a7pEIyGk7sNfcUZYx2';

interface MockDocRef {
  path: string;
  id: string;
  collection: (name: string) => MockCollectionRef;
}

interface MockCollectionRef {
  path: string;
  doc: (id?: string) => MockDocRef;
}

function createMockFirestore(options?: { failTransaction?: boolean }) {
  const store = new Map<string, Record<string, unknown>>();
  let autoIdCounter = 0;

  const makeDocRef = (docPath: string, id: string): MockDocRef => ({
    path: docPath,
    id,
    collection: (subName: string) => makeCollectionRef(`${docPath}/${subName}`),
  });

  const makeCollectionRef = (colPath: string): MockCollectionRef => ({
    path: colPath,
    doc: (id?: string) => {
      const docId = id ?? `auto_item_${++autoIdCounter}`;
      return makeDocRef(`${colPath}/${docId}`, docId);
    },
  });

  const db = {
    collection: (name: string) => makeCollectionRef(name),
    async runTransaction<T>(fn: (tx: {
      get: (ref: MockDocRef) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
      set: (ref: MockDocRef, data: Record<string, unknown>) => void;
    }) => Promise<T>): Promise<T> {
      const stagedWrites: Array<{ path: string; data: Record<string, unknown> }> = [];

      const tx = {
        async get(ref: MockDocRef) {
          const existing = store.get(ref.path);
          return {
            exists: existing !== undefined,
            data: () => existing,
          };
        },
        set(ref: MockDocRef, data: Record<string, unknown>) {
          stagedWrites.push({ path: ref.path, data });
        },
      };

      const result = await fn(tx);

      if (options?.failTransaction) {
        throw new Error('Simulated Firestore batch commit failure');
      }

      for (const write of stagedWrites) {
        store.set(write.path, write.data);
      }

      return result;
    },
  };

  return { db: db as unknown as Firestore, store };
}

function createCatalogDocResponse(docId: string, overrides?: Partial<{
  ownerUid: string;
  productId: string;
  name: string;
  salePrice: number;
  currentStock: number;
  unit: string;
  baseUnit: string;
  isActive: boolean;
  packagingUnits: Array<{ unitName: string; conversionQty: number; allowSale: boolean; salePrice: number }>;
}>) {
  const ownerUid = overrides?.ownerUid ?? SHOP_ID;
  const productId = overrides?.productId ?? docId;
  const name = overrides?.name ?? 'Baby Diapers';
  const salePrice = overrides?.salePrice ?? 500;
  const currentStock = overrides?.currentStock ?? 50;
  const unit = overrides?.unit ?? 'Pack';
  const baseUnit = overrides?.baseUnit ?? unit;
  const isActive = overrides?.isActive ?? true;
  const packagingUnits = overrides?.packagingUnits ?? [];

  return new Response(
    JSON.stringify({
      name: `projects/proj/databases/db/documents/shops/${SHOP_ID}/storefrontCatalog/${docId}`,
      fields: {
        ownerUid: { stringValue: ownerUid },
        productId: { stringValue: productId },
        name: { stringValue: name },
        category: { stringValue: 'Baby Care' },
        brand: { stringValue: 'CareMart' },
        salePrice: { integerValue: String(salePrice) },
        currentStock: { integerValue: String(currentStock) },
        unit: { stringValue: unit },
        baseUnit: { stringValue: baseUnit },
        isActive: { booleanValue: isActive },
        packagingUnits: {
          arrayValue: {
            values: packagingUnits.map((pkg) => ({
              mapValue: {
                fields: {
                  unitName: { stringValue: pkg.unitName },
                  conversionQty: { integerValue: String(pkg.conversionQty) },
                  allowSale: { booleanValue: pkg.allowSale },
                  salePrice: { integerValue: String(pkg.salePrice) },
                },
              },
            })),
          },
        },
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function createMetaDocResponse(deliveryFee = 200, freeDeliveryThreshold = 5000) {
  return new Response(
    JSON.stringify({
      fields: {
        deliveryFee: { integerValue: String(deliveryFee) },
        freeDeliveryThreshold: { integerValue: String(freeDeliveryThreshold) },
        shopName: { stringValue: 'CareMart Storefront' },
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

async function startTestServer(db: Firestore) {
  const app = createCheckoutApp({ db });
  return await new Promise<{ server: http.Server; serverUrl: string }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, serverUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function stopTestServer(server: http.Server | null) {
  if (!server) return;
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

describe('Server Authoritative Checkout API & Targeted Production Fixes', () => {
  let server: http.Server | null = null;
  const originalFetch = global.fetch;

  beforeEach(() => {
    resetRateLimitsForTesting();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await stopTestServer(server);
    server = null;
  });

  it('writes ownerUid on every websiteOrders/{orderId}/items document and fetches only ordered products without :runQuery', async () => {
    const mock = createMockFirestore();
    const started = await startTestServer(mock.db);
    server = started.server;

    const fetchedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        fetchedUrls.push(urlStr);

        if (urlStr.includes('/storefrontCatalog/doc_diaper_1')) {
          return createCatalogDocResponse('doc_diaper_1', {
            productId: 'canonical_diaper_001',
            name: 'Baby Diapers',
            salePrice: 200,
            currentStock: 30,
            unit: 'Pack',
            baseUnit: 'Pack',
            packagingUnits: [
              { unitName: 'Carton (6 Packs)', conversionQty: 6, allowSale: true, salePrice: 1100 },
            ],
          });
        }
        if (urlStr.includes('/storefrontCatalog/doc_wipes_2')) {
          return createCatalogDocResponse('doc_wipes_2', {
            productId: 'doc_wipes_2',
            name: 'Baby Wipes',
            salePrice: 150,
            currentStock: 20,
            unit: 'Pouch',
            baseUnit: 'Pouch',
          });
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const payload = {
      shopId: SHOP_ID,
      idempotencyKey: `order_owner_uid_test_${Date.now()}`,
      customer: {
        name: 'Ahmed Ali',
        phone: '03001234567',
        address: 'House 1, Street 2, Karachi',
      },
      items: [
        { productId: 'doc_diaper_1', unitName: 'Carton (6 Packs)', quantity: 2 }, // 12 base units, 2200
        { productId: 'doc_diaper_1', unitName: 'Pack', quantity: 3 },             // 3 base units, 600 (same productId deduplicated)
        { productId: 'doc_wipes_2', unitName: 'Pouch', quantity: 1 },             // 1 base unit, 150
      ],
    };

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.subtotal).toBe(2950);
    expect(body.deliveryFee).toBe(200);
    expect(body.totalAmount).toBe(3150);

    // 1. Verify NO full-collection :runQuery scan occurred and unique product docs were fetched once each
    expect(fetchedUrls.some((u) => u.includes(':runQuery'))).toBe(false);
    const catalogFetches = fetchedUrls.filter((u) => u.includes('/storefrontCatalog/'));
    expect(catalogFetches).toHaveLength(2);
    expect(catalogFetches.some((u) => u.includes('/storefrontCatalog/doc_diaper_1'))).toBe(true);
    expect(catalogFetches.some((u) => u.includes('/storefrontCatalog/doc_wipes_2'))).toBe(true);

    // 2. Verify order header totalQuantity uses baseQtyNeeded (2*6 + 3 + 1 = 16)
    const orderEntry = Array.from(mock.store.entries()).find(
      ([path]) => path === `shops/${SHOP_ID}/websiteOrders/${body.orderId}`
    );
    expect(orderEntry).toBeDefined();
    expect(orderEntry![1].ownerUid).toBe(SHOP_ID);
    expect(orderEntry![1].totalQuantity).toBe(16);
    expect(orderEntry![1].status).toBe('Pending Confirmation');

    // 3. Verify EVERY order line item has ownerUid and authoritative productId
    const lineItems = Array.from(mock.store.entries())
      .filter(([path]) => path.startsWith(`shops/${SHOP_ID}/websiteOrders/${body.orderId}/items/`))
      .map(([, data]) => data);

    expect(lineItems).toHaveLength(3);
    for (const item of lineItems) {
      expect(item.ownerUid).toBe(SHOP_ID);
    }
    expect(lineItems[0].productId).toBe('canonical_diaper_001');
    expect(lineItems[0].baseQuantity).toBe(12);
    expect(lineItems[1].productId).toBe('canonical_diaper_001');
    expect(lineItems[1].baseQuantity).toBe(3);
    expect(lineItems[2].productId).toBe('doc_wipes_2');
    expect(lineItems[2].baseQuantity).toBe(1);
  });

  it('rejects products whose ownerUid does not match configured shop or isActive is false', async () => {
    const mock = createMockFirestore();
    const started = await startTestServer(mock.db);
    server = started.server;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/foreign_item')) {
          return createCatalogDocResponse('foreign_item', {
            ownerUid: 'some_other_shop_id',
            isActive: true,
          });
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `foreign_item_test_${Date.now()}`,
        customer: { name: 'Sara Khan', phone: '03009876543', address: 'Block 4, Clifton, Karachi' },
        items: [{ productId: 'foreign_item', unitName: 'Pack', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('not currently available');
  });

  it('enforces cumulative stock across multiple packaging lines for the same product', async () => {
    const mock = createMockFirestore();
    const started = await startTestServer(mock.db);
    server = started.server;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/item_limited')) {
          return createCatalogDocResponse('item_limited', {
            currentStock: 8,
            unit: 'Pack',
            salePrice: 200,
            packagingUnits: [{ unitName: 'Carton (6 Packs)', conversionQty: 6, allowSale: true, salePrice: 1100 }],
          });
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `cumulative_stock_test_${Date.now()}`,
        customer: { name: 'Sara Khan', phone: '03009876543', address: 'Block 4, Clifton, Karachi' },
        items: [
          { productId: 'item_limited', unitName: 'Carton (6 Packs)', quantity: 1 }, // 6 base
          { productId: 'item_limited', unitName: 'Pack', quantity: 3 },             // +3 = 9 > 8 stock
        ],
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/Insufficient stock/);
  });

  it('prevents duplicate order creation across repeated requests using persistent checkoutIdempotency', async () => {
    const mock = createMockFirestore();
    const started1 = await startTestServer(mock.db);
    server = started1.server;

    let fetchCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith('http://127.0.0.1:')) {
          return originalFetch(input, init);
        }
        fetchCount++;
        if (urlStr.includes('/storefrontCatalog/item1')) {
          return createCatalogDocResponse('item1');
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const idempotencyKey = `idem_persistent_${Date.now()}`;
    const payload = {
      shopId: SHOP_ID,
      idempotencyKey,
      customer: { name: 'Zain Raza', phone: '03112223344', address: 'Street 9, Gulberg, Lahore' },
      items: [{ productId: 'item1', unitName: 'Pack', quantity: 2 }],
    };

    const res1 = await fetch(`${started1.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(fetchCount).toBe(2); // 1 product doc + 1 meta doc

    // Simulate server restart / second instance backed by the same Firestore store
    await stopTestServer(started1.server);
    const started2 = await startTestServer(mock.db);
    server = started2.server;

    const res2 = await fetch(`${started2.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();

    expect(body2).toEqual(body1);
    expect(fetchCount).toBe(2); // Idempotency hit before fetching catalog/meta
    const orders = Array.from(mock.store.keys()).filter(
      (p) => p.startsWith(`shops/${SHOP_ID}/websiteOrders/`) && !p.includes('/items/')
    );
    expect(orders).toHaveLength(1);
  });

  it('returns HTTP 503 when storefront metadata fails instead of falling back to deliveryFee: 0', async () => {
    const mock = createMockFirestore();
    const started = await startTestServer(mock.db);
    server = started.server;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/item1')) {
          return createCatalogDocResponse('item1');
        }
        if (urlStr.includes('/storefront/meta')) {
          return new Response('Not Found', { status: 404 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `meta_fail_test_${Date.now()}`,
        customer: { name: 'Ahmed Ali', phone: '03001234567', address: 'House 1, Street 2, Karachi' },
        items: [{ productId: 'item1', unitName: 'Pack', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toMatch(/Unable to verify storefront catalog or pricing metadata/);
    expect(mock.store.size).toBe(0);
  });

  it('returns HTTP 503 when Firestore batch/transaction persistence fails and never returns success', async () => {
    const mock = createMockFirestore({ failTransaction: true });
    const started = await startTestServer(mock.db);
    server = started.server;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/item1')) {
          return createCatalogDocResponse('item1');
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `tx_fail_test_${Date.now()}`,
        customer: { name: 'Ahmed Ali', phone: '03001234567', address: 'House 1, Street 2, Karachi' },
        items: [{ productId: 'item1', unitName: 'Pack', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.success).toBeUndefined();
    expect(data.error).toMatch(/Order could not be confirmed/);
    expect(mock.store.size).toBe(0);
  });

  it('rejects client-provided shopId that differs from configured shopId with HTTP 403', async () => {
    const mock = createMockFirestore();
    const started = await startTestServer(mock.db);
    server = started.server;

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: 'attacker_other_shop_id',
        idempotencyKey: `wrong_shop_test_${Date.now()}`,
        customer: { name: 'Ahmed Ali', phone: '03001234567', address: 'House 1, Street 2, Karachi' },
        items: [{ productId: 'item1', unitName: 'Pack', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toMatch(/Forbidden/);
  });
});
