import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  resolveShopId,
  mapSafeCatalogItem,
  mapSafeStorefrontMeta,
} from '../lib/storefrontService';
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

  it('fails closed when VITE_PUBLIC_SHOP_ID is not configured and no URL param exists', () => {
    const metaEnv = import.meta.env as Record<string, string | undefined>;
    const prevShop = metaEnv.VITE_PUBLIC_SHOP_ID;
    const prevProcShop = process.env.VITE_PUBLIC_SHOP_ID;
    metaEnv.VITE_PUBLIC_SHOP_ID = '';
    delete process.env.VITE_PUBLIC_SHOP_ID;

    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      writable: true,
      configurable: true,
      value: { ...originalLocation, search: '' },
    });

    try {
      expect(() => resolveShopId()).toThrow(/Store identifier is not configured/);
    } finally {
      Object.defineProperty(window, 'location', {
        writable: true,
        configurable: true,
        value: originalLocation,
      });
      metaEnv.VITE_PUBLIC_SHOP_ID = prevShop;
      process.env.VITE_PUBLIC_SHOP_ID = prevProcShop;
    }
  });

  it('never defaults to "default_shop" or queries appState/ownerSetup', () => {
    const metaEnv = import.meta.env as Record<string, string | undefined>;
    const prevShop = metaEnv.VITE_PUBLIC_SHOP_ID;
    const prevProcShop = process.env.VITE_PUBLIC_SHOP_ID;
    metaEnv.VITE_PUBLIC_SHOP_ID = '';
    delete process.env.VITE_PUBLIC_SHOP_ID;

    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      writable: true,
      configurable: true,
      value: { ...originalLocation, search: '' },
    });

    try {
      expect(() => resolveShopId()).toThrow();
    } finally {
      Object.defineProperty(window, 'location', {
        writable: true,
        configurable: true,
        value: originalLocation,
      });
      metaEnv.VITE_PUBLIC_SHOP_ID = prevShop;
      process.env.VITE_PUBLIC_SHOP_ID = prevProcShop;
    }
  });

  it('resolves shopId from valid URL query parameter', () => {
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      writable: true,
      configurable: true,
      value: { ...originalLocation, search: '?shop=shop_test_abc_123' },
    });

    try {
      const resolved = resolveShopId();
      expect(resolved).toBe('shop_test_abc_123');
    } finally {
      Object.defineProperty(window, 'location', {
        writable: true,
        configurable: true,
        value: originalLocation,
      });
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
      packagingUnits: [
        {
          unitName: 'Box',
          conversionQty: 6,
          allowSale: true,
          salePrice: 2500,
          isDefaultSale: false,
        },
      ],
      image: 'https://example.com/lotion.jpg',
      isActive: true,
      // Private internal fields that MUST NOT leak into storefront projection
      purchaseCost: 310,
      profitMargin: 140,
      supplierName: 'ABC Distributors',
      supplierPhone: '03001234567',
      internalNotes: 'Batch #B12 expired in Dec 2027',
      stockMovements: [{ type: 'PURCHASE', qty: 50 }],
      lastPurchaseDate: '2026-01-01',
    };

    const safeItem = mapSafeCatalogItem('prod_999', rawPrivateDocument);

    expect(safeItem.id).toBe('prod_999');
    expect(safeItem.name).toBe('Baby Lotion 200ml');
    expect(safeItem.salePrice).toBe(450);
    expect(safeItem.currentStock).toBe(25);
    expect(safeItem.packagingUnits).toHaveLength(1);
    expect(safeItem.packagingUnits[0].unitName).toBe('Box');

    // Verify absence of all sensitive fields
    expect((safeItem as any).purchaseCost).toBeUndefined();
    expect((safeItem as any).profitMargin).toBeUndefined();
    expect((safeItem as any).supplierName).toBeUndefined();
    expect((safeItem as any).supplierPhone).toBeUndefined();
    expect((safeItem as any).internalNotes).toBeUndefined();
    expect((safeItem as any).stockMovements).toBeUndefined();
    expect((safeItem as any).lastPurchaseDate).toBeUndefined();
  });

  it('sanitizes storefront metadata safely', () => {
    const rawMeta = {
      ownerUid: 'shop_xyz',
      shopName: 'CareMart Superstore',
      phone: '03317666688',
      address: 'Main Boulevard, Lahore',
      deliveryFee: 150,
      freeDeliveryThreshold: 2000,
      // Private internal fields
      secretToken: 'shhh_123',
      bankAccountNumber: 'PK1234567890',
    };

    const safeMeta = mapSafeStorefrontMeta(rawMeta);

    expect(safeMeta.shopName).toBe('CareMart Superstore');
    expect(safeMeta.deliveryFee).toBe(150);
    expect(safeMeta.freeDeliveryThreshold).toBe(2000);
    expect((safeMeta as any).secretToken).toBeUndefined();
    expect((safeMeta as any).bankAccountNumber).toBeUndefined();
  });

  it('getSafePublicConfig exposes only public identifiers and no secrets', () => {
    const publicConfig = getSafePublicConfig();

    expect(publicConfig.projectId).toBeDefined();
    expect(publicConfig.firestoreDatabaseId).toBeDefined();
    expect((publicConfig as any).apiKey).toBeUndefined();
    expect((publicConfig as any).serviceAccount).toBeUndefined();
    expect((publicConfig as any).privateKey).toBeUndefined();
  });
});
