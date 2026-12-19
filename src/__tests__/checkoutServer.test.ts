import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import http from 'http';
import fs from 'fs';
import path from 'path';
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

    const committedDocs = new Map<string, Record<string, any>>();
    const committedOrderHeaders = new Set<string>();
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
          const docPath = urlStr.split('/websiteOrders/')[1]?.split('?')[0] || '';
          const matchKey = Array.from(committedDocs.keys()).find((k) =>
            k.endsWith(`/websiteOrders/${docPath}`)
          );
          if (!matchKey) {
            return new Response('Not Found', { status: 404 });
          }
          return new Response(
            JSON.stringify({ fields: committedDocs.get(matchKey) }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes(':commit')) {
          const parsed = JSON.parse(String(init?.body || '{}'));
          // Never write to checkoutIdempotency collection
          expect(JSON.stringify(parsed)).not.toContain('checkoutIdempotency');
          const orderDocName = String(parsed.writes[0].update.name);
          if (committedDocs.has(orderDocName)) {
            return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }), { status: 409 });
          }
          committedOrderHeaders.add(orderDocName);
          for (const write of parsed.writes) {
            committedDocs.set(String(write.update.name), write.update.fields);
          }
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

    // Simulate server restart clearing cache: same payload recovers original order (200)
    // after verifying both header (1) and item document (1) = 2 targeted reads
    resetIdempotencyCacheForTesting();
    const res3 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res3.status).toBe(200);
    expect(await res3.json()).toEqual(body1);
    expect(existingOrderReadCount).toBe(2);
    expect(committedOrderHeaders.size).toBe(1);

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
    expect(committedOrderHeaders.size).toBe(1);
  });

  it('rejects idempotencyKey reuse in warm cache for changed customer, quantity, unit, or cart while preserving original order', async () => {
    const started = await startTestServer();
    server = started.server;

    let fetchCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        fetchCount++;
        if (urlStr.includes('/storefrontCatalog/item_a')) {
          return createCatalogDocResponse('item_a', {
            salePrice: 500,
            currentStock: 50,
            unit: 'Pack',
            packagingUnits: [
              { unitName: 'Box', conversionQty: 2, allowSale: true, salePrice: 950 },
            ],
          });
        }
        if (urlStr.includes('/storefrontCatalog/item_b')) {
          return createCatalogDocResponse('item_b', {
            salePrice: 500,
            currentStock: 50,
            unit: 'Pack',
          });
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        if (urlStr.includes(':commit')) {
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const basePayload = {
      shopId: SHOP_ID,
      idempotencyKey: `idem_cache_guard_${Date.now()}`,
      customer: { name: 'Hina Malik', phone: '03001234567', address: 'Block 2, Clifton, Karachi', notes: '' },
      items: [{ productId: 'item_a', unitName: 'Pack', quantity: 2 }],
    };

    const initialRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload),
    });
    expect(initialRes.status).toBe(200);
    const initialBody = await initialRes.json();
    const fetchCountAfterCommit = fetchCount;

    const mismatchedVariants = [
      // Changed customer
      {
        ...basePayload,
        customer: { ...basePayload.customer, address: 'Block 9, Clifton, Karachi' },
      },
      // Changed quantity
      {
        ...basePayload,
        items: [{ productId: 'item_a', unitName: 'Pack', quantity: 3 }],
      },
      // Changed unit
      {
        ...basePayload,
        items: [{ productId: 'item_a', unitName: 'Box', quantity: 2 }],
      },
      // Changed product at identical price/quantity (price-sensitive / cart mismatch)
      {
        ...basePayload,
        items: [{ productId: 'item_b', unitName: 'Pack', quantity: 2 }],
      },
    ];

    for (const variant of mismatchedVariants) {
      resetRateLimitsForTesting();
      const conflictRes = await fetch(`${started.serverUrl}/api/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(variant),
      });
      expect(conflictRes.status).toBe(409);
      const conflictJson = await conflictRes.json();
      expect(conflictJson.error).toMatch(/different checkout payload/i);
      expect(fetchCount).toBe(fetchCountAfterCommit);
    }

    // Legitimate retry of exact original payload still returns cached 200 with zero extra Firestore calls
    resetRateLimitsForTesting();
    const retryRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload),
    });
    expect(retryRes.status).toBe(200);
    expect(await retryRes.json()).toEqual(initialBody);
    expect(fetchCount).toBe(fetchCountAfterCommit);
  });

  it('coalesces concurrent matching requests to one commit and rejects concurrent mismatched payloads with 409', async () => {
    const started = await startTestServer();
    server = started.server;

    let commitCalls = 0;
    let releaseCommitGate!: () => void;
    const commitGate = new Promise<void>((resolve) => {
      releaseCommitGate = resolve;
    });
    let notifyCommitReached!: () => void;
    const commitReached = new Promise<void>((resolve) => {
      notifyCommitReached = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/item1')) {
          return createCatalogDocResponse('item1', { salePrice: 400, currentStock: 20, unit: 'Pack' });
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(150, 5000);
        }
        if (urlStr.includes(':commit')) {
          commitCalls++;
          notifyCommitReached();
          await commitGate;
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const payload = {
      shopId: SHOP_ID,
      idempotencyKey: `idem_inflight_${Date.now()}`,
      customer: { name: 'Bilal Khan', phone: '03211112233', address: 'Phase 6, DHA, Lahore' },
      items: [{ productId: 'item1', unitName: 'Pack', quantity: 2 }],
    };

    const req1Promise = fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    // Wait until req1 is in-flight at :commit
    await commitReached;

    // Concurrent matching request coalesces onto in-flight execution
    const req2Promise = fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    // Concurrent mismatched request must immediately return 409 without disturbing req1/req2
    const mismatchRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        items: [{ productId: 'item1', unitName: 'Pack', quantity: 5 }],
      }),
    });
    expect(mismatchRes.status).toBe(409);

    releaseCommitGate();
    const [res1, res2] = await Promise.all([req1Promise, req2Promise]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    const body1 = await res1.json();
    const body2 = await res2.json();
    expect(body2).toEqual(body1);
    expect(commitCalls).toBe(1);
  });

  it('verifies every saved item document on ALREADY_EXISTS recovery and rejects missing or mismatched item records', async () => {
    const started = await startTestServer();
    server = started.server;

    const committedDocs = new Map<string, Record<string, any>>();
    let item1PriceOverride = 300;
    let item2PriceOverride = 200;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/item_1')) {
          return createCatalogDocResponse('item_1', {
            salePrice: item1PriceOverride,
            currentStock: 30,
            unit: 'Pack',
            packagingUnits: [
              { unitName: 'Box', conversionQty: 2, allowSale: true, salePrice: 550 },
            ],
          });
        }
        if (urlStr.includes('/storefrontCatalog/item_2')) {
          return createCatalogDocResponse('item_2', {
            salePrice: item2PriceOverride,
            currentStock: 30,
            unit: 'Piece',
          });
        }
        if (urlStr.includes('/storefrontCatalog/item_swap_same_price')) {
          return createCatalogDocResponse('item_swap_same_price', {
            salePrice: 300,
            currentStock: 30,
            unit: 'Pack',
          });
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        if (urlStr.includes('/websiteOrders/')) {
          const docPath = urlStr.split('/websiteOrders/')[1]?.split('?')[0] || '';
          const matchKey = Array.from(committedDocs.keys()).find((k) =>
            k.endsWith(`/websiteOrders/${docPath}`)
          );
          if (!matchKey) {
            return new Response('Not Found', { status: 404 });
          }
          return new Response(
            JSON.stringify({ fields: committedDocs.get(matchKey) }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes(':commit')) {
          const parsed = JSON.parse(String(init?.body || '{}'));
          const orderDocName = String(parsed.writes[0].update.name);
          if (committedDocs.has(orderDocName)) {
            return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }), { status: 409 });
          }
          for (const write of parsed.writes) {
            committedDocs.set(String(write.update.name), write.update.fields);
          }
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const payload = {
      shopId: SHOP_ID,
      idempotencyKey: `idem_items_recovery_${Date.now()}`,
      customer: { name: 'Usman Tariq', phone: '03334445566', address: 'F-7/2, Islamabad' },
      items: [
        { productId: 'item_1', unitName: 'Pack', quantity: 1 }, // 300
        { productId: 'item_2', unitName: 'Piece', quantity: 2 }, // 400
      ],
    };

    const initialRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(initialRes.status).toBe(200);
    const initialBody = await initialRes.json();

    // 1. After restart, matching 2-item payload verifies both item docs and recovers 200
    resetIdempotencyCacheForTesting();
    resetRateLimitsForTesting();
    const recoveredRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(recoveredRes.status).toBe(200);
    expect(await recoveredRes.json()).toEqual(initialBody);

    // 2. Same header totals/quantities/itemCount, but swapped product at identical price -> 409
    resetIdempotencyCacheForTesting();
    resetRateLimitsForTesting();
    const swappedProductRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        items: [
          { productId: 'item_swap_same_price', unitName: 'Pack', quantity: 1 }, // 300
          { productId: 'item_2', unitName: 'Piece', quantity: 2 }, // 400
        ],
      }),
    });
    expect(swappedProductRes.status).toBe(409);

    // 3. Same header totals (700) via altered item prices (+100 / -50*2) -> item-level mismatch -> 409
    item1PriceOverride = 400;
    item2PriceOverride = 150;
    resetIdempotencyCacheForTesting();
    resetRateLimitsForTesting();
    const driftedPriceRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(driftedPriceRes.status).toBe(409);
    item1PriceOverride = 300;
    item2PriceOverride = 200;

    // 4. Incomplete saved order (missing second item document) -> rejected with 409
    const secondItemKey = Array.from(committedDocs.keys()).find((k) => k.endsWith('_item_1'))!;
    const savedSecondItem = committedDocs.get(secondItemKey)!;
    committedDocs.delete(secondItemKey);
    resetIdempotencyCacheForTesting();
    resetRateLimitsForTesting();
    const incompleteRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(incompleteRes.status).toBe(409);

    // Restore item doc and verify clean retry recovers 200 again
    committedDocs.set(secondItemKey, savedSecondItem);
    resetIdempotencyCacheForTesting();
    resetRateLimitsForTesting();
    const finalRecoverRes = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(finalRecoverRes.status).toBe(200);
    expect(await finalRecoverRes.json()).toEqual(initialBody);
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

      // Advance past 300s (5 min) TTL and simulate 429 quota exhaustion
      vi.advanceTimersByTime(305_000);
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

  it('routes /api/catalog in firebase.json before SPA fallback and returns JSON rather than index.html', async () => {
    const firebaseConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8')
    );
    const rewrites: Array<{ source: string; destination?: string; function?: { functionId: string; region: string } }> =
      firebaseConfig.hosting.rewrites;

    const catalogIndex = rewrites.findIndex((r) => r.source === '/api/catalog');
    const checkoutIndex = rewrites.findIndex((r) => r.source === '/api/checkout');
    const spaFallbackIndex = rewrites.findIndex((r) => r.source === '**');

    expect(catalogIndex).toBeGreaterThanOrEqual(0);
    expect(checkoutIndex).toBeGreaterThanOrEqual(0);
    expect(spaFallbackIndex).toBeGreaterThan(catalogIndex);
    expect(spaFallbackIndex).toBeGreaterThan(checkoutIndex);
    expect(rewrites[catalogIndex].function).toEqual({
      functionId: 'checkout',
      region: 'asia-southeast1',
    });
    expect(rewrites[checkoutIndex].function).toEqual({
      functionId: 'checkout',
      region: 'asia-southeast1',
    });
    expect(rewrites[spaFallbackIndex].destination).toBe('/index.html');

    // Verify Express app serves JSON for /api/catalog even when an SPA '*' HTML fallback is mounted afterward
    const app = createCheckoutApp();
    app.get('*', (_req, res) => {
      res.status(200).type('html').send('<!doctype html><html><body>SPA Fallback</body></html>');
    });

    const started = await new Promise<{ server: http.Server; serverUrl: string }>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => {
        const addr = s.address() as { port: number };
        resolve({ server: s, serverUrl: `http://127.0.0.1:${addr.port}` });
      });
    });
    server = started.server;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(150, 3000);
        }
        if (urlStr.includes(':runQuery')) {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: `projects/proj/databases/db/documents/shops/${SHOP_ID}/storefrontCatalog/prod_json_1`,
                  fields: {
                    ownerUid: { stringValue: SHOP_ID },
                    productId: { stringValue: 'prod_json_1' },
                    name: { stringValue: 'JSON Verified Item' },
                    salePrice: { integerValue: '250' },
                    currentStock: { integerValue: '10' },
                    unit: { stringValue: 'Pack' },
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

    const catalogRes = await fetch(`${started.serverUrl}/api/catalog`);
    expect(catalogRes.status).toBe(200);
    expect(catalogRes.headers.get('content-type')).toMatch(/application\/json/i);
    const catalogJson = await catalogRes.json();
    expect(catalogJson.shopId).toBe(SHOP_ID);
    expect(catalogJson.items).toHaveLength(1);
    expect(catalogJson.items[0].name).toBe('JSON Verified Item');

    // Non-API routes still hit SPA HTML fallback as expected
    const spaRes = await fetch(`${started.serverUrl}/some-client-route`);
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get('content-type')).toMatch(/text\/html/i);
  });

  it('treats identical carts with reordered items as the same idempotency fingerprint across cache and ALREADY_EXISTS recovery while rejecting genuine changes', async () => {
    const started = await startTestServer();
    server = started.server;

    const committedDocs = new Map<string, Record<string, any>>();
    let commitCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefrontCatalog/item_alpha')) {
          return createCatalogDocResponse('item_alpha', { salePrice: 300, currentStock: 20, unit: 'Pack' });
        }
        if (urlStr.includes('/storefrontCatalog/item_beta')) {
          return createCatalogDocResponse('item_beta', { salePrice: 450, currentStock: 20, unit: 'Bottle' });
        }
        if (urlStr.includes('/storefront/meta')) {
          return createMetaDocResponse(200, 5000);
        }
        if (urlStr.includes('/websiteOrders/')) {
          const docPath = urlStr.split('/websiteOrders/')[1]?.split('?')[0] || '';
          const matchKey = Array.from(committedDocs.keys()).find((k) =>
            k.endsWith(`/websiteOrders/${docPath}`)
          );
          if (!matchKey) {
            return new Response('Not Found', { status: 404 });
          }
          return new Response(
            JSON.stringify({ fields: committedDocs.get(matchKey) }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes(':commit')) {
          const parsed = JSON.parse(String(init?.body || '{}'));
          const orderDocName = String(parsed.writes[0].update.name);
          if (committedDocs.has(orderDocName)) {
            return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }), { status: 409 });
          }
          commitCount++;
          for (const write of parsed.writes) {
            committedDocs.set(String(write.update.name), write.update.fields);
          }
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    const idempotencyKey = `idem_reordered_${Date.now()}`;
    const customer = {
      name: 'Nadia Hussain',
      phone: '03005556677',
      address: 'Gulshan-e-Iqbal, Karachi',
      notes: 'Call on arrival',
    };
    const itemsOrderAB = [
      { productId: 'item_alpha', unitName: 'Pack', quantity: 2 },
      { productId: 'item_beta', unitName: 'Bottle', quantity: 1 },
    ];
    const itemsOrderBA = [
      { productId: 'item_beta', unitName: 'Bottle', quantity: 1 },
      { productId: 'item_alpha', unitName: 'Pack', quantity: 2 },
    ];

    // 1. Submit cart in order [A, B]
    const res1 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shopId: SHOP_ID, idempotencyKey, customer, items: itemsOrderAB }),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(commitCount).toBe(1);

    // 2. Retry same logical cart in reordered [B, A] while cache is warm -> 200 with same order
    const res2 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shopId: SHOP_ID, idempotencyKey, customer, items: itemsOrderBA }),
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual(body1);
    expect(commitCount).toBe(1);

    // 3. Simulate server restart, retry in reordered [B, A] -> ALREADY_EXISTS recovery succeeds with 200
    resetIdempotencyCacheForTesting();
    resetRateLimitsForTesting();
    const res3 = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shopId: SHOP_ID, idempotencyKey, customer, items: itemsOrderBA }),
    });
    expect(res3.status).toBe(200);
    expect(await res3.json()).toEqual(body1);
    expect(commitCount).toBe(1);

    // 4. Genuine change in customer or cart with same idempotencyKey -> 409 Conflict
    resetRateLimitsForTesting();
    const resDiffCustomer = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey,
        customer: { ...customer, notes: 'Updated note' },
        items: itemsOrderBA,
      }),
    });
    expect(resDiffCustomer.status).toBe(409);

    const resDiffQty = await fetch(`${started.serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: SHOP_ID,
        idempotencyKey,
        customer,
        items: [
          { productId: 'item_beta', unitName: 'Bottle', quantity: 2 },
          { productId: 'item_alpha', unitName: 'Pack', quantity: 2 },
        ],
      }),
    });
    expect(resDiffQty.status).toBe(409);
    expect(commitCount).toBe(1);
  });

  it('caches GET /api/catalog for 5 minutes (300_000ms) without affecting live checkout reads', async () => {
    const started = await startTestServer();
    server = started.server;

    vi.useFakeTimers({ shouldAdvanceTime: true });
    let metaFetches = 0;
    let queryFetches = 0;
    let singleDocFetches = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith(started.serverUrl)) {
          return originalFetch(input, init);
        }
        if (urlStr.includes('/storefront/meta')) {
          metaFetches++;
          return createMetaDocResponse(150, 3000);
        }
        if (urlStr.includes(':runQuery')) {
          queryFetches++;
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: `projects/proj/databases/db/documents/shops/${SHOP_ID}/storefrontCatalog/prod_ttl_1`,
                  fields: {
                    ownerUid: { stringValue: SHOP_ID },
                    productId: { stringValue: 'prod_ttl_1' },
                    name: { stringValue: 'TTL Product' },
                    salePrice: { integerValue: '200' },
                    currentStock: { integerValue: '25' },
                    unit: { stringValue: 'Pack' },
                    isActive: { booleanValue: true },
                  },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/storefrontCatalog/prod_ttl_1')) {
          singleDocFetches++;
          return createCatalogDocResponse('prod_ttl_1', { salePrice: 225, currentStock: 12, unit: 'Pack' });
        }
        if (urlStr.includes(':commit')) {
          return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      })
    );

    try {
      const r1 = await fetch(`${started.serverUrl}/api/catalog`);
      expect(r1.status).toBe(200);
      expect(metaFetches).toBe(1);
      expect(queryFetches).toBe(1);

      // After 4 minutes (240_000ms), catalog is still cached with 0 extra Firestore reads
      vi.advanceTimersByTime(240_000);
      const r2 = await fetch(`${started.serverUrl}/api/catalog`);
      expect(r2.status).toBe(200);
      expect(metaFetches).toBe(1);
      expect(queryFetches).toBe(1);

      // Checkout still fetches live catalog item and meta immediately regardless of catalog cache
      const checkoutRes = await fetch(`${started.serverUrl}/api/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopId: SHOP_ID,
          idempotencyKey: `ttl_live_checkout_${Date.now()}`,
          customer: { name: 'Sara Ali', phone: '03001234567', address: 'Street 1, Lahore' },
          items: [{ productId: 'prod_ttl_1', unitName: 'Pack', quantity: 2 }],
        }),
      });
      expect(checkoutRes.status).toBe(200);
      const checkoutJson = await checkoutRes.json();
      expect(checkoutJson.subtotal).toBe(450); // 2 * 225 live price, not 200 cached price
      expect(singleDocFetches).toBe(1);
      expect(metaFetches).toBe(2);

      // After another 65 seconds (305_000ms total > 300_000ms TTL), catalog cache expires and refreshes
      vi.advanceTimersByTime(65_000);
      const r3 = await fetch(`${started.serverUrl}/api/catalog`);
      expect(r3.status).toBe(200);
      expect(metaFetches).toBe(3);
      expect(queryFetches).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
