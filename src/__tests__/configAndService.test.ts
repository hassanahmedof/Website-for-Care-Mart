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
});
