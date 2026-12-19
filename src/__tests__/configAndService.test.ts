import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  resolveShopId,
  mapSafeCatalogItem,
  mapSafeStorefrontMeta,
  fetchStorefrontCatalogSnapshot,
  submitCheckoutOrder,
  computeCheckoutPayloadSignature,
  resetCheckoutIdempotencyForTesting,
} from '../lib/storefrontService';
import {
  subscribeStorefrontMeta,
  subscribeStorefrontCatalog,
  getCurrentMetaShopId,
  getCurrentCatalogShopId,
  setOnSnapshotForTesting,
} from '../lib/storefrontRealtime';
import {
  buildCanonicalCheckoutPayload,
  normalizeCheckoutUnitName,
} from '../lib/checkoutFingerprint';
import { getSafePublicConfig } from '../lib/firebase';

describe('Storefront Configuration & Isolation Safety', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('fails closed when VITE_PUBLIC_SHOP_ID is not configured', () => {
    const metaEnv = import.meta.env as Record<string, string | undefined>;
    const prevShop = metaEnv.VITE_PUBLIC_SHOP_ID;
    const prevProcShop = process.env.VITE_PUBLIC_SHOP_ID;
    metaEnv.VITE_PUBLIC_SHOP_ID = '';
    delete process.env.VITE_PUBLIC_SHOP_ID;

    try {
      expect(() => resolveShopId()).toThrow(/Store identifier is not configured/);
    } finally {
      metaEnv.VITE_PUBLIC_SHOP_ID = prevShop;
      process.env.VITE_PUBLIC_SHOP_ID = prevProcShop;
    }
  });

  it('Requirement 3: ignores ?shop= URL query parameter override and relies strictly on VITE_PUBLIC_SHOP_ID', () => {
    const metaEnv = import.meta.env as Record<string, string | undefined>;
    const prevShop = metaEnv.VITE_PUBLIC_SHOP_ID;
    metaEnv.VITE_PUBLIC_SHOP_ID = 'valid_configured_shop_xyz';

    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      writable: true,
      configurable: true,
      value: { ...originalLocation, search: '?shop=unauthorized_attacker_shop' },
    });

    try {
      const resolved = resolveShopId();
      expect(resolved).toBe('valid_configured_shop_xyz');
      expect(resolved).not.toBe('unauthorized_attacker_shop');
    } finally {
      Object.defineProperty(window, 'location', {
        writable: true,
        configurable: true,
        value: originalLocation,
      });
      metaEnv.VITE_PUBLIC_SHOP_ID = prevShop;
    }
  });

  it('sanitizes catalog items and omits all private/internal fields', () => {
    const rawPrivateDocument = {
      ownerUid: 'shop_xyz',
      productId: 'prod_999',
      name: 'Baby Lotion 200ml',
      category: 'Baby Care',
      brand: 'Mothercare',
      salePrice: 450,
      currentStock: 25,
      unit: 'Bottle',
      baseUnit: 'Bottle',
      packagingUnits: [],
      image: 'https://example.com/lotion.jpg',
      isActive: true,
      purchaseCost: 310,
      profitMargin: 140,
      supplierName: 'ABC Distributors',
    };

    const safeItem = mapSafeCatalogItem('prod_999', rawPrivateDocument);
    expect(safeItem.id).toBe('prod_999');
    expect(safeItem.name).toBe('Baby Lotion 200ml');
    expect((safeItem as any).purchaseCost).toBeUndefined();
    expect((safeItem as any).profitMargin).toBeUndefined();
    expect((safeItem as any).supplierName).toBeUndefined();
  });

  it('sanitizes storefront metadata safely', () => {
    const rawMeta = {
      shopName: 'CareMart Superstore',
      deliveryFee: 150,
      secretToken: 'shhh_123',
    };

    const safeMeta = mapSafeStorefrontMeta(rawMeta);
    expect(safeMeta.shopName).toBe('CareMart Superstore');
    expect((safeMeta as any).secretToken).toBeUndefined();
  });

  it('getSafePublicConfig exposes only public identifiers and no secrets', () => {
    const publicConfig = getSafePublicConfig();
    expect(publicConfig.projectId).toBeDefined();
    expect(publicConfig.firestoreDatabaseId).toBeDefined();
    expect((publicConfig as any).apiKey).toBeUndefined();
  });

  it('unsubscribes previous active meta and catalog listeners when subscribing to a new or same shop', () => {
    const unsubMeta1 = vi.fn();
    const unsubMeta2 = vi.fn();
    let metaCallCount = 0;

    const unsubCatalog1 = vi.fn();
    const unsubCatalog2 = vi.fn();
    let catalogCallCount = 0;

    const mockOnSnapshot = ((ref: any) => {
      const pathStr = String(ref?.path || '');
      if (pathStr.includes('/storefront/meta')) {
        metaCallCount++;
        return metaCallCount === 1 ? unsubMeta1 : unsubMeta2;
      }
      catalogCallCount++;
      return catalogCallCount === 1 ? unsubCatalog1 : unsubCatalog2;
    }) as any;

    setOnSnapshotForTesting(mockOnSnapshot);

    try {
      const cleanupMeta1 = subscribeStorefrontMeta('shop_A', () => {});
      expect(unsubMeta1).not.toHaveBeenCalled();
      expect(getCurrentMetaShopId()).toBe('shop_A');

      // Subscribing again must unsubscribe previous active meta listener
      const cleanupMeta2 = subscribeStorefrontMeta('shop_B', () => {});
      expect(unsubMeta1).toHaveBeenCalledTimes(1);
      expect(unsubMeta2).not.toHaveBeenCalled();
      expect(getCurrentMetaShopId()).toBe('shop_B');

      cleanupMeta1();
      cleanupMeta2();
      expect(unsubMeta2).toHaveBeenCalledTimes(1);
      expect(getCurrentMetaShopId()).toBeNull();

      // Catalog listeners
      const cleanupCat1 = subscribeStorefrontCatalog('shop_A', () => {});
      expect(unsubCatalog1).not.toHaveBeenCalled();
      expect(getCurrentCatalogShopId()).toBe('shop_A');

      const cleanupCat2 = subscribeStorefrontCatalog('shop_B', () => {});
      expect(unsubCatalog1).toHaveBeenCalledTimes(1);
      expect(unsubCatalog2).not.toHaveBeenCalled();
      expect(getCurrentCatalogShopId()).toBe('shop_B');

      cleanupCat1();
      cleanupCat2();
      expect(unsubCatalog2).toHaveBeenCalledTimes(1);
      expect(getCurrentCatalogShopId()).toBeNull();
    } finally {
      setOnSnapshotForTesting();
    }
  });

  it('reuses idempotencyKey on retry of failed checkout with unchanged inputs, and generates new key when inputs change or after success', async () => {
    resetCheckoutIdempotencyForTesting();

    const capturedKeys: string[] = [];
    const originalFetch = global.fetch;
    let shouldSucceed = false;

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.includes('/api/checkout')) {
        const body = JSON.parse(String(init?.body || '{}'));
        capturedKeys.push(body.idempotencyKey);

        if (!shouldSucceed) {
          return new Response(JSON.stringify({ error: 'Database temporary timeout' }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            orderId: 'ord_123',
            orderNumber: 'WEB-261217-1001',
            totalAmount: 1200,
          }),
          { status: 200 }
        );
      }
      return originalFetch(input, init);
    });

    const cart = [
      {
        productId: 'p1',
        productName: 'Item 1',
        category: 'Cat',
        brand: 'Brand',
        unitName: 'Pack',
        conversionFactor: 1,
        unitPrice: 500,
        quantity: 2,
        baseQuantity: 2,
        maxAvailableBase: 10,
        image: '',
      },
    ];

    const customer = {
      name: 'Ahmed',
      phone: '03001234567',
      address: 'Street 1, Karachi',
      notes: 'Fragile',
    };

    try {
      // 1. First attempt fails (503)
      await expect(submitCheckoutOrder('shop_xyz', cart, customer, 200)).rejects.toThrow('Database temporary timeout');
      expect(capturedKeys).toHaveLength(1);
      const key1 = capturedKeys[0];

      // 2. Retry with same unchanged inputs -> MUST reuse the same idempotencyKey
      await expect(submitCheckoutOrder('shop_xyz', cart, customer, 200)).rejects.toThrow('Database temporary timeout');
      expect(capturedKeys).toHaveLength(2);
      expect(capturedKeys[1]).toBe(key1);

      // 3. Customer modifies address -> MUST generate a new idempotencyKey
      const modifiedCustomer = { ...customer, address: 'Street 2, Lahore' };
      await expect(submitCheckoutOrder('shop_xyz', cart, modifiedCustomer, 200)).rejects.toThrow('Database temporary timeout');
      expect(capturedKeys).toHaveLength(3);
      const key2 = capturedKeys[2];
      expect(key2).not.toBe(key1);

      // 4. Retry with modified inputs -> reuses key2
      await expect(submitCheckoutOrder('shop_xyz', cart, modifiedCustomer, 200)).rejects.toThrow('Database temporary timeout');
      expect(capturedKeys).toHaveLength(4);
      expect(capturedKeys[3]).toBe(key2);

      // 5. Successful attempt with same inputs
      shouldSucceed = true;
      const result = await submitCheckoutOrder('shop_xyz', cart, modifiedCustomer, 200);
      expect(result.orderId).toBe('ord_123');
      expect(capturedKeys).toHaveLength(5);
      expect(capturedKeys[4]).toBe(key2);

      // 6. Next distinct order after success -> MUST generate a fresh key
      shouldSucceed = false;
      await expect(submitCheckoutOrder('shop_xyz', cart, modifiedCustomer, 200)).rejects.toThrow('Database temporary timeout');
      expect(capturedKeys).toHaveLength(6);
      expect(capturedKeys[5]).not.toBe(key2);
    } finally {
      global.fetch = originalFetch;
      resetCheckoutIdempotencyForTesting();
    }
  });

  it('fetchStorefrontCatalogSnapshot loads from /api/catalog, sanitizes items/meta, and filters inactive or cross-shop entries', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          shopId: 'shop_xyz',
          fetchedAt: '2026-12-18T00:00:00.000Z',
          meta: {
            ownerUid: 'shop_xyz',
            shopName: 'CareMart Storefront',
            deliveryFee: 100,
            secretField: 'hidden',
          },
          items: [
            {
              id: 'p1',
              ownerUid: 'shop_xyz',
              productId: 'p1',
              name: 'Milk Powder',
              salePrice: 900,
              currentStock: 10,
              unit: 'Tin',
              isActive: true,
              purchaseCost: 650,
            },
            {
              id: 'p2',
              ownerUid: 'other_shop',
              productId: 'p2',
              name: 'Cross Shop Item',
              salePrice: 100,
              currentStock: 5,
              unit: 'Pack',
              isActive: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      const snapshot = await fetchStorefrontCatalogSnapshot();
      expect(snapshot.shopId).toBe('shop_xyz');
      expect(snapshot.meta?.shopName).toBe('CareMart Storefront');
      expect((snapshot.meta as any)?.secretField).toBeUndefined();
      expect(snapshot.items).toHaveLength(1);
      expect(snapshot.items[0].id).toBe('p1');
      expect((snapshot.items[0] as any).purchaseCost).toBeUndefined();

      global.fetch = vi.fn(async () =>
        new Response(JSON.stringify({ error: 'Service down' }), { status: 503 })
      );
      await expect(fetchStorefrontCatalogSnapshot()).rejects.toThrow('Service down');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('produces identical signatures and reuses idempotencyKey for reordered carts while differentiating changed customer/cart fields', async () => {
    resetCheckoutIdempotencyForTesting();

    const itemA = {
      productId: 'p_alpha',
      productName: 'Alpha',
      category: 'Cat',
      brand: 'Brand',
      unitName: 'Pack',
      conversionFactor: 1,
      unitPrice: 250,
      quantity: 2,
      baseQuantity: 2,
      maxAvailableBase: 10,
      image: '',
    };
    const itemB = {
      productId: 'p_beta',
      productName: 'Beta',
      category: 'Cat',
      brand: 'Brand',
      unitName: 'Bottle',
      conversionFactor: 1,
      unitPrice: 400,
      quantity: 1,
      baseQuantity: 1,
      maxAvailableBase: 10,
      image: '',
    };

    const customer = {
      name: '  Sana Tariq ',
      phone: '03001234567',
      address: 'Street 4, Karachi',
      notes: 'Ring bell',
    };

    const sigAB = computeCheckoutPayloadSignature('shop_xyz', [itemA, itemB], customer, 150);
    const sigBA = computeCheckoutPayloadSignature('shop_xyz', [itemB, itemA], customer, 150);
    expect(sigAB).toBe(sigBA);

    // Canonical helper matches regardless of item order or surrounding whitespace
    const canon1 = buildCanonicalCheckoutPayload({
      shopId: 'shop_xyz',
      customer,
      items: [itemA, itemB],
    });
    const canon2 = buildCanonicalCheckoutPayload({
      shopId: 'shop_xyz',
      customer: { ...customer, name: 'Sana Tariq', notes: ' Ring bell ' },
      items: [{ ...itemB, unitName: ' Bottle ' }, itemA],
    });
    expect(canon1).toEqual(canon2);

    // Genuine differences must change the canonical payload and signature
    expect(
      computeCheckoutPayloadSignature('shop_xyz', [itemA, itemB], { ...customer, notes: 'Leave at door' }, 150)
    ).not.toBe(sigAB);
    expect(
      computeCheckoutPayloadSignature('shop_xyz', [itemA, { ...itemB, unitName: 'Box' }], customer, 150)
    ).not.toBe(sigAB);
    expect(
      computeCheckoutPayloadSignature('shop_xyz', [itemA, { ...itemB, quantity: 2 }], customer, 150)
    ).not.toBe(sigAB);

    // Verify submitCheckoutOrder reuses the exact same idempotencyKey when retrying with reordered cart
    const capturedKeys: string[] = [];
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedKeys.push(body.idempotencyKey);
      return new Response(JSON.stringify({ error: 'Temporary error' }), { status: 503 });
    });

    try {
      await expect(submitCheckoutOrder('shop_xyz', [itemA, itemB], customer, 150)).rejects.toThrow();
      await expect(submitCheckoutOrder('shop_xyz', [itemB, itemA], customer, 150)).rejects.toThrow();
      expect(capturedKeys).toHaveLength(2);
      expect(capturedKeys[1]).toBe(capturedKeys[0]);

      // Changing quantity generates a new key
      await expect(
        submitCheckoutOrder('shop_xyz', [itemA, { ...itemB, quantity: 3 }], customer, 150)
      ).rejects.toThrow();
      expect(capturedKeys).toHaveLength(3);
      expect(capturedKeys[2]).not.toBe(capturedKeys[0]);
    } finally {
      global.fetch = originalFetch;
      resetCheckoutIdempotencyForTesting();
    }
  });

  it('canonicalizes buildCanonicalCheckoutPayload deterministically across item orders, unit normalization, shop/customer whitespace, productIds, and quantities', () => {
    const baseInput = {
      shopId: 'shop_xyz',
      customer: {
        name: 'Ayesha Khan',
        phone: '03001234567',
        address: 'House 12, Clifton, Karachi',
        notes: 'Leave at reception',
      },
      items: [
        { productId: 'prod_b', unitName: 'Pack', quantity: 2 },
        { productId: 'prod_a', unitName: 'Bottle', quantity: 1 },
      ],
    };

    const canonicalBase = buildCanonicalCheckoutPayload(baseInput);

    // 1. Reordered items produce the exact same canonical payload
    const reordered = buildCanonicalCheckoutPayload({
      ...baseInput,
      items: [baseInput.items[1], baseInput.items[0]],
    });
    expect(reordered).toEqual(canonicalBase);
    expect(JSON.stringify(reordered)).toBe(JSON.stringify(canonicalBase));

    // 2. Whitespace in shopId, customer fields, and productId/unitName is normalized consistently
    const withWhitespace = buildCanonicalCheckoutPayload({
      shopId: '  shop_xyz  ',
      customer: {
        name: '  Ayesha Khan ',
        phone: ' 03001234567 ',
        address: '  House 12, Clifton, Karachi  ',
        notes: '  Leave at reception  ',
      },
      items: [
        { productId: ' prod_a ', unitName: '  Bottle ', quantity: 1 },
        { productId: ' prod_b ', unitName: ' Pack  ', quantity: 2 },
      ],
    });
    expect(withWhitespace).toEqual(canonicalBase);

    // 3. Different quantities produce different payloads
    const diffQty = buildCanonicalCheckoutPayload({
      ...baseInput,
      items: [
        { productId: 'prod_b', unitName: 'Pack', quantity: 3 },
        { productId: 'prod_a', unitName: 'Bottle', quantity: 1 },
      ],
    });
    expect(diffQty).not.toEqual(canonicalBase);

    // 4. Different product IDs produce different payloads
    const diffProduct = buildCanonicalCheckoutPayload({
      ...baseInput,
      items: [
        { productId: 'prod_c', unitName: 'Pack', quantity: 2 },
        { productId: 'prod_a', unitName: 'Bottle', quantity: 1 },
      ],
    });
    expect(diffProduct).not.toEqual(canonicalBase);

    // 5. Unit-name normalization trims, clamps to 40 chars, and falls back to 'Unit' when empty
    expect(normalizeCheckoutUnitName('  Carton (12 Packs)  ')).toBe('Carton (12 Packs)');
    expect(normalizeCheckoutUnitName('   ')).toBe('Unit');
    const longUnit = 'A'.repeat(55);
    expect(normalizeCheckoutUnitName(`  ${longUnit}  `)).toBe('A'.repeat(40));

    const longUnitA = buildCanonicalCheckoutPayload({
      ...baseInput,
      items: [{ productId: 'prod_a', unitName: `  ${longUnit}  `, quantity: 1 }],
    });
    const longUnitB = buildCanonicalCheckoutPayload({
      ...baseInput,
      items: [{ productId: 'prod_a', unitName: 'A'.repeat(40), quantity: 1 }],
    });
    expect(longUnitA).toEqual(longUnitB);
  });
});
