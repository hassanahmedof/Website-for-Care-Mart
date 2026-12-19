import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import http from 'http';
import {
  createCheckoutApp,
  resetRateLimitsForTesting,
  resetIdempotencyCacheForTesting,
  resetCatalogCacheForTesting,
  roundMoneyUp,
} from '../../server';

const SHOP_ID = 'XHLzbHR864a7pEIyGk7sNfcUZYx2';

function createCatalogDocResponse(
  docId: string,
  overrides?: Partial<{
    ownerUid: string;
    productId: string;
    name: string;
    salePrice: number;
    currentStock: number;
    unit: string;
    baseUnit: string;
    isActive: boolean;
    packagingUnits: Array<{
      unitName: string;
      conversionQty: number;
      allowSale: boolean;
      salePrice: number;
    }>;
  }>
) {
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

async function startTestServer() {
  const app = createCheckoutApp();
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

describe('Server Authoritative Checkout API (Firestore REST Commit)', () => {
  let server: http.Server | null = null;
  const originalFetch = global.fetch;

  beforeEach(() => {
    resetRateLimitsForTesting();
    resetIdempotencyCacheForTesting();
    resetCatalogCacheForTesting();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await stopTestServer(server);
    server = null;
  });

  it('commits order and items atomically via Firestore REST :commit with ownerUid, server timestamps, and targeted single-doc reads', async () => {
    const started = await startTestServer();
    server = started.server;

    const fetchedUrls: string[] = [];
    const capturedCommitBodies: Array<{ writes: any[] }> = [];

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
        if (urlStr.includes(':commit')) {
          const parsed = JSON.parse(String(init?.body || '{}'));
          capturedCommitBodies.push(parsed);
          return new Response(JSON.stringify({ writeResults: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const payload = {
      shopId: SHOP_ID,
      idempotencyKey: `order_rest_commit_${Date.now()}`,
      customer: {
        name: 'Ahmed Ali',
        phone: '03001234567',
        address: 'House 1, Street 2, Karachi',
      },
      items: [
        { productId: 'doc_diaper_1', unitName: 'Carton (6 Packs)', quantity: 2 }, // 12 base, 2200
        { productId: 'doc_diaper_1', unitName: 'Pack', quantity: 3 }, // 3 base, 600
        { productId: 'doc_wipes_2', unitName: 'Pouch', quantity: 1 }, // 1 base, 150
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

    // 1. Verify NO full-collection :runQuery scan occurred and unique docs were fetched once each
    expect(fetchedUrls.some((u) => u.includes(':runQuery'))).toBe(false);
    const catalogFetches = fetchedUrls.filter((u) => u.includes('/storefrontCatalog/'));
    expect(catalogFetches).toHaveLength(2);

    // 2. Verify REST :commit URL uses API key and writes atomically in a single batch
    const commitUrl = fetchedUrls.find((u) => u.includes(':commit'));
    expect(commitUrl).toBeDefined();
    expect(commitUrl).toContain('?key=');
    expect(capturedCommitBodies).toHaveLength(1);

    const writes = capturedCommitBodies[0].writes;
    expect(writes).toHaveLength(4); // 1 order header + 3 line items

    const headerWrite = writes[0];
    expect(headerWrite.update.name).toContain(`/shops/${SHOP_ID}/websiteOrders/${body.orderId}`);
    expect(headerWrite.currentDocument).toEqual({ exists: false });
    expect(headerWrite.updateTransforms).toEqual([
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ]);
    expect(Object.keys(headerWrite.update.fields).sort()).toEqual([
      'customerAddress',
      'customerName',
      'customerNotes',
      'customerPhone',
      'deliveryFee',
      'itemCount',
      'orderNumber',
      'ownerUid',
      'paymentMethod',
      'shopId',
      'status',
      'subtotal',
      'totalAmount',
      'totalQuantity',
    ]);
    expect(headerWrite.update.fields.id).toBeUndefined();
    expect(headerWrite.update.fields.ownerUid).toEqual({ stringValue: SHOP_ID });
    expect(headerWrite.update.fields.shopId).toEqual({ stringValue: SHOP_ID });
    expect(headerWrite.update.fields.status).toEqual({ stringValue: 'Pending Confirmation' });
    expect(headerWrite.update.fields.paymentMethod).toEqual({ stringValue: 'Cash on Delivery' });
    expect(headerWrite.update.fields.totalQuantity).toEqual({ integerValue: '16' });
    expect(headerWrite.update.fields.subtotal).toEqual({ integerValue: '2950' });
    expect(headerWrite.update.fields.deliveryFee).toEqual({ integerValue: '200' });
    expect(headerWrite.update.fields.totalAmount).toEqual({ integerValue: '3150' });

    const itemWrites = writes.slice(1);
    expect(itemWrites).toHaveLength(3);
    for (const iw of itemWrites) {
      expect(iw.update.name).toContain(`/shops/${SHOP_ID}/websiteOrders/${body.orderId}/items/`);
      expect(iw.currentDocument).toEqual({ exists: false });
      expect(iw.updateTransforms).toEqual([
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      ]);
      expect(Object.keys(iw.update.fields).sort()).toEqual([
        'baseQuantity',
        'conversionFactor',
        'lineTotal',
        'orderId',
        'ownerUid',
        'productId',
        'productName',
        'quantity',
        'shopId',
        'unitName',
        'unitPrice',
      ]);
      expect(iw.update.fields.ownerUid).toEqual({ stringValue: SHOP_ID });
      expect(iw.update.fields.shopId).toEqual({ stringValue: SHOP_ID });
      expect(iw.update.fields.orderId).toEqual({ stringValue: body.orderId });
    }
    expect(itemWrites[0].update.fields.productId).toEqual({ stringValue: 'canonical_diaper_001' });
    expect(itemWrites[0].update.fields.baseQuantity).toEqual({ integerValue: '12' });
    expect(itemWrites[1].update.fields.productId).toEqual({ stringValue: 'canonical_diaper_001' });
    expect(itemWrites[1].update.fields.baseQuantity).toEqual({ integerValue: '3' });
    expect(itemWrites[2].update.fields.productId).toEqual({ stringValue: 'doc_wipes_2' });
    expect(itemWrites[2].update.fields.baseQuantity).toEqual({ integerValue: '1' });
  });

  it('rejects products whose ownerUid does not match configured shop or isActive is false', async () => {
    const started = await startTestServer();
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
    const started = await startTestServer();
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
          { productId: 'item_limited', unitName: 'Carton (6 Packs)', quantity: 1 },
          { productId: 'item_limited', unitName: 'Pack', quantity: 3 },
        ],
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/Insufficient stock/);
  });

  it('enforces idempotency via in-memory cache, recovers matching order on ALREADY_EXISTS after restart, and rejects payload mismatch with 409', async () => {
    const started = await startTestServer();
    server = started.server;

    const committedOrders = new Map<string, Record<string, any>>();
    let fetchCount = 0;
    let existingOrderReadCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        fetchCount++;
        if (urlStr.includes('/storefrontCatalog/item1')) {
          return createCatalogDocResponse('item1');
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        if (urlStr.includes('/websiteOrders/')) {
          existingOrderReadCount++;
          const docId = urlStr.split('/websiteOrders/')[1]?.split('?')[0] || '';
          const matchKey = Array.from(committedOrders.keys()).find((k) => k.endsWith(`/websiteOrders/${docId}`));
          if (!matchKey) {
            return new Response('Not Found', { status: 404 });
          }
          return new Response(
            JSON.stringify({ fields: committedOrders.get(matchKey) }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes(':commit')) {
          const parsed = JSON.parse(String(init?.body || '{}'));
          // Never write to checkoutIdempotency collection
          expect(JSON.stringify(parsed)).not.toContain('checkoutIdempotency');
          const orderDocName = String(parsed.writes[0].update.name);
          if (committedOrders.has(orderDocName)) {
            return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }), { status: 409 });
          }
          committedOrders.set(orderDocName, parsed.writes[0].update.fields);
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const payload = {
      shopId: SHOP_ID,
      idempotencyKey: `idem_deterministic_${Date.now()}`,
      customer: { name: 'Zain Raza', phone: '03112223344', address: 'Street 9, Gulberg, Lahore' },
      items: [{ productId: 'item1', unitName: 'Pack', quantity: 2 }],
    };

    // Normal checkout: 0 extra Firestore reads/writes (1 product + 1 meta + 1 commit)
    const res1 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(fetchCount).toBe(3);
    expect(existingOrderReadCount).toBe(0);

    // Repeat request hits in-memory idempotency cache with zero extra Firestore calls
    const res2 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual(body1);
    expect(fetchCount).toBe(3);
    expect(existingOrderReadCount).toBe(0);

    // Simulate server restart clearing cache: same payload recovers original order (200) without duplicate
    resetIdempotencyCacheForTesting();
    const res3 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res3.status).toBe(200);
    expect(await res3.json()).toEqual(body1);
    expect(existingOrderReadCount).toBe(1);
    expect(committedOrders.size).toBe(1);

    // Same idempotencyKey with a different payload must return 409 Conflict
    resetIdempotencyCacheForTesting();
    const res4 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        customer: { ...payload.customer, name: 'Different Customer' },
      }),
    });
    expect(res4.status).toBe(409);
    expect(committedOrders.size).toBe(1);
  });

  it('rounds decimal prices UP to whole PKR (101.01 -> 102) while leaving integer prices unchanged', async () => {
    expect(roundMoneyUp(101.01)).toBe(102);
    expect(roundMoneyUp(100)).toBe(100);
    expect(roundMoneyUp(0)).toBe(0);
    expect(roundMoneyUp(-10)).toBe(0);
    expect(roundMoneyUp(Number.NaN)).toBe(0);

    const started = await startTestServer();
    server = started.server;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/dec_item')) {
          return new Response(
            JSON.stringify({
              name: `projects/proj/databases/db/documents/shops/${SHOP_ID}/storefrontCatalog/dec_item`,
              fields: {
                ownerUid: { stringValue: SHOP_ID },
                productId: { stringValue: 'dec_item' },
                name: { stringValue: 'Decimal Item' },
                salePrice: { doubleValue: 101.01 },
                currentStock: { integerValue: '10' },
                unit: { stringValue: 'Pack' },
                baseUnit: { stringValue: 'Pack' },
                isActive: { booleanValue: true },
                packagingUnits: {
                  arrayValue: {
                    values: [
                      {
                        mapValue: {
                          fields: {
                            unitName: { stringValue: 'Box' },
                            conversionQty: { integerValue: '2' },
                            allowSale: { booleanValue: true },
                            salePrice: { integerValue: '250' },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(0, 0);
        }
        if (urlStr.includes(':commit')) {
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `rounding_up_${Date.now()}`,
        customer: { name: 'Ahmed Ali', phone: '03001234567', address: 'House 1, Street 2, Karachi' },
        items: [
          { productId: 'dec_item', unitName: 'Pack', quantity: 2 }, // 101.01 -> 102 * 2 = 204
          { productId: 'dec_item', unitName: 'Box', quantity: 1 }, // integer 250 stays 250
        ],
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.subtotal).toBe(454);
    expect(body.deliveryFee).toBe(0);
    expect(body.totalAmount).toBe(454);
  });

  it('returns HTTP 503 when storefront metadata fails instead of falling back to deliveryFee: 0', async () => {
    const started = await startTestServer();
    server = started.server;

    let commitCalled = false;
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
        if (urlStr.includes(':commit')) {
          commitCalled = true;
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
    expect(commitCalled).toBe(false);
    const data = await res.json();
    expect(data.error).toMatch(/Unable to verify storefront catalog or pricing metadata/);
  });

  it('returns HTTP 503 when Firestore REST commit fails and never returns success', async () => {
    const started = await startTestServer();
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
        if (urlStr.includes(':commit')) {
          return new Response(JSON.stringify({ error: { code: 403, message: 'PERMISSION_DENIED' } }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const res = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `commit_fail_test_${Date.now()}`,
        customer: { name: 'Ahmed Ali', phone: '03001234567', address: 'House 1, Street 2, Karachi' },
        items: [{ productId: 'item1', unitName: 'Pack', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.success).toBeUndefined();
    expect(data.error).toMatch(/Order could not be confirmed/);
  });

  it('rejects client-provided shopId that differs from configured shopId with HTTP 403', async () => {
    const started = await startTestServer();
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

  it('serves GET /api/catalog with 60s Cache-Control, safe public fields, in-memory TTL caching, and in-flight deduplication while checkout stays uncached', async () => {
    const started = await startTestServer();
    server = started.server;

    let metaFetchCount = 0;
    let runQueryCount = 0;
    let singleDocFetchCount = 0;
    let releaseQueryGate!: () => void;
    const queryGate = new Promise<void>((resolve) => {
      releaseQueryGate = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }

        if (urlStr.includes('/storefront/meta')) {
          metaFetchCount++;
          return new Response(
            JSON.stringify({
              fields: {
                ownerUid: { stringValue: SHOP_ID },
                shopName: { stringValue: 'CareMart Express' },
                phone: { stringValue: '0300-1112223' },
                address: { stringValue: 'Karachi' },
                deliveryFee: { integerValue: '150' },
                freeDeliveryThreshold: { integerValue: '3000' },
                secretInternalKey: { stringValue: 'should_not_leak' },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (urlStr.includes(':runQuery')) {
          runQueryCount++;
          await queryGate;
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: `projects/proj/databases/db/documents/shops/${SHOP_ID}/storefrontCatalog/prod_public_1`,
                  fields: {
                    ownerUid: { stringValue: SHOP_ID },
                    productId: { stringValue: 'prod_public_1' },
                    name: { stringValue: 'Vitamin C Syrup' },
                    category: { stringValue: 'Pharmacy' },
                    brand: { stringValue: 'CareLab' },
                    salePrice: { integerValue: '350' },
                    currentStock: { integerValue: '20' },
                    unit: { stringValue: 'Bottle' },
                    baseUnit: { stringValue: 'Bottle' },
                    image: { stringValue: 'https://example.com/vitc.jpg' },
                    isActive: { booleanValue: true },
                    purchaseCost: { integerValue: '220' },
                    supplierName: { stringValue: 'Private Supplier' },
                  },
                },
              },
              {
                document: {
                  name: `projects/proj/databases/db/documents/shops/${SHOP_ID}/storefrontCatalog/prod_inactive_2`,
                  fields: {
                    ownerUid: { stringValue: SHOP_ID },
                    productId: { stringValue: 'prod_inactive_2' },
                    name: { stringValue: 'Hidden Item' },
                    salePrice: { integerValue: '100' },
                    currentStock: { integerValue: '5' },
                    unit: { stringValue: 'Pack' },
                    isActive: { booleanValue: false },
                  },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (urlStr.includes('/storefrontCatalog/prod_public_1')) {
          singleDocFetchCount++;
          // Simulate live price increase in Firestore (400 vs stale cached 350)
          return createCatalogDocResponse('prod_public_1', {
            salePrice: 400,
            currentStock: 10,
            unit: 'Bottle',
          });
        }

        if (urlStr.includes(':commit')) {
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }

        return new Response('Not Found', { status: 404 });
      })
    );

    // 1. Fire 5 concurrent GET /api/catalog requests -> must deduplicate to 1 Firestore read cycle
    const concurrentReqs = Promise.all(
      Array.from({ length: 5 }, () => fetch(`${started.serverUrl}/api/catalog`))
    );
    await new Promise((r) => setTimeout(r, 25));
    releaseQueryGate();
    const responses = await concurrentReqs;

    expect(metaFetchCount).toBe(1);
    expect(runQueryCount).toBe(1);

    for (const r of responses) {
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60');
      const json = await r.json();
      expect(json.shopId).toBe(SHOP_ID);
      expect(json.meta.shopName).toBe('CareMart Express');
      expect(json.meta.secretInternalKey).toBeUndefined();
      expect(json.items).toHaveLength(1);
      expect(json.items[0].id).toBe('prod_public_1');
      expect(json.items[0].image).toBe('https://example.com/vitc.jpg');
      expect(json.items[0].purchaseCost).toBeUndefined();
      expect(json.items[0].supplierName).toBeUndefined();
    }

    // 2. Subsequent GET /api/catalog within 60s -> served from memory with zero Firestore reads
    const cachedRes = await fetch(`${started.serverUrl}/api/catalog`);
    expect(cachedRes.status).toBe(200);
    expect(metaFetchCount).toBe(1);
    expect(runQueryCount).toBe(1);

    // 3. POST /api/checkout must NOT trust cached catalog/meta -> performs fresh Firestore reads
    const checkoutRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `fresh_checkout_${Date.now()}`,
        customer: { name: 'Amina Tariq', phone: '03001112233', address: 'Model Town, Lahore' },
        items: [{ productId: 'prod_public_1', unitName: 'Bottle', quantity: 2 }],
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const checkoutJson = await checkoutRes.json();
    expect(singleDocFetchCount).toBe(1);
    expect(metaFetchCount).toBe(2);
    expect(checkoutJson.subtotal).toBe(800); // 2 * 400 (live price), NOT 700 (cached price)
  });

  it('backs off on Firestore 429 RESOURCE_EXHAUSTED quota errors without spamming Firestore and returns HTTP 429 on catalog and checkout', async () => {
    const started = await startTestServer();
    server = started.server;

    let metaCalls = 0;
    let queryCalls = 0;
    let commitCalled = false;

    const quotaBody = JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: "Quota limit exceeded. Cause - Quota exceeded for quota metric 'Free daily read units per project (free tier database)'",
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefront/meta')) {
          metaCalls++;
          return new Response(quotaBody, { status: 429, headers: { 'Content-Type': 'application/json' } });
        }
        if (urlStr.includes(':runQuery')) {
          queryCalls++;
          return new Response(quotaBody, { status: 429, headers: { 'Content-Type': 'application/json' } });
        }
        if (urlStr.includes('/storefrontCatalog/')) {
          return new Response(quotaBody, { status: 429, headers: { 'Content-Type': 'application/json' } });
        }
        if (urlStr.includes(':commit')) {
          commitCalled = true;
          return new Response('{}', { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const res1 = await fetch(`${started.serverUrl}/api/catalog`);
    expect(res1.status).toBe(429);
    expect(res1.headers.get('retry-after')).toBeTruthy();
    const json1 = await res1.json();
    expect(json1.error).toMatch(/Daily database read quota exceeded/);
    expect(metaCalls).toBe(1);
    expect(queryCalls).toBe(1);

    // Subsequent catalog request during backoff window must NOT hit Firestore again
    const res2 = await fetch(`${started.serverUrl}/api/catalog`);
    expect(res2.status).toBe(429);
    expect(metaCalls).toBe(1);
    expect(queryCalls).toBe(1);

    // Checkout must fail cleanly with HTTP 429 and never commit an order
    const checkoutRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey: `quota_checkout_${Date.now()}`,
        customer: { name: 'Ahmed Ali', phone: '03001234567', address: 'House 1, Street 2, Karachi' },
        items: [{ productId: 'item1', unitName: 'Pack', quantity: 1 }],
      }),
    });
    expect(checkoutRes.status).toBe(429);
    expect(commitCalled).toBe(false);
    const checkoutJson = await checkoutRes.json();
    expect(checkoutJson.error).toMatch(/Daily database read quota exceeded/);
  });

  it('serves last known good catalog snapshot with X-Catalog-Stale during Firestore 429 quota backoff', async () => {
    const started = await startTestServer();
    server = started.server;

    vi.useFakeTimers({ shouldAdvanceTime: true });
    let hitCount = 0;
    let returnQuotaError = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (returnQuotaError) {
          hitCount++;
          return new Response(
            JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }),
            { status: 429, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(150, 4000);
        }
        if (urlStr.includes(':runQuery')) {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: `projects/proj/databases/db/documents/shops/${SHOP_ID}/storefrontCatalog/prod_1`,
                  fields: {
                    ownerUid: { stringValue: SHOP_ID },
                    productId: { stringValue: 'prod_1' },
                    name: { stringValue: 'Soap Bar' },
                    salePrice: { integerValue: '120' },
                    currentStock: { integerValue: '15' },
                    unit: { stringValue: 'Piece' },
                    isActive: { booleanValue: true },
                  },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    try {
      // Prime cache
      const warm = await fetch(`${started.serverUrl}/api/catalog`);
      expect(warm.status).toBe(200);
      expect(warm.headers.get('x-catalog-stale')).toBeNull();

      // Advance past 60s TTL and simulate 429 quota exhaustion
      vi.advanceTimersByTime(65_000);
      returnQuotaError = true;

      const stale = await fetch(`${started.serverUrl}/api/catalog`);
      expect(stale.status).toBe(200);
      expect(stale.headers.get('x-catalog-stale')).toBe('quota-exceeded');
      const staleJson = await stale.json();
      expect(staleJson.items).toHaveLength(1);
      expect(staleJson.items[0].name).toBe('Soap Bar');

      const hitsAfterFirst429 = hitCount;
      // Second request during backoff serves stale snapshot with zero additional Firestore reads
      const stale2 = await fetch(`${started.serverUrl}/api/catalog`);
      expect(stale2.status).toBe(200);
      expect(stale2.headers.get('x-catalog-stale')).toBe('quota-exceeded');
      expect(hitCount).toBe(hitsAfterFirst429);
    } finally {
      vi.useRealTimers();
    }
  });
});
