import { describe, it, expect } from 'vitest';
import { buildWhatsAppHref } from '../lib/whatsapp';
import { buildValidatedReorderCart } from '../lib/reorder';
import type { CartItem, StorefrontCatalogItem } from '../types/storefront';

function makeProduct(overrides: Partial<StorefrontCatalogItem> = {}): StorefrontCatalogItem {
  return {
    id: 'doc-1',
    ownerUid: 'shop-1',
    productId: 'prod-1',
    name: 'Soft Baby Diaper',
    category: 'Baby Diapers',
    brand: 'Ozone',
    salePrice: 100,
    currentStock: 10,
    unit: 'Piece',
    baseUnit: 'Piece',
    packagingUnits: [
      { unitName: 'Piece', conversionQty: 1, allowSale: true, salePrice: 100, isDefaultSale: true },
      { unitName: 'Pack', conversionQty: 4, allowSale: true, salePrice: 380, isDefaultSale: false },
    ],
    image: '',
    isActive: true,
    ...overrides,
  };
}

function makeCartItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    productId: 'doc-1',
    productName: 'Soft Baby Diaper',
    category: 'Baby Diapers',
    brand: 'Ozone',
    unitName: 'Piece',
    conversionFactor: 1,
    unitPrice: 100,
    quantity: 2,
    baseQuantity: 2,
    maxAvailableBase: 10,
    image: '',
    ...overrides,
  };
}

describe('buildWhatsAppHref', () => {
  it('converts local 11-digit Pakistan mobile numbers to 92 format', () => {
    expect(buildWhatsAppHref('0300 1234567', 'Order #123')).toBe(
      'https://wa.me/923001234567?text=Order%20%23123'
    );
  });

  it('preserves international numbers with + or 00 prefix', () => {
    expect(buildWhatsAppHref('+92 321-7654321', 'Hi')).toBe(
      'https://wa.me/923217654321?text=Hi'
    );
    expect(buildWhatsAppHref('00923001112233', 'Hello')).toBe(
      'https://wa.me/923001112233?text=Hello'
    );
  });

  it('returns null for missing or invalid numbers', () => {
    expect(buildWhatsAppHref('', 'Hi')).toBeNull();
    expect(buildWhatsAppHref(null, 'Hi')).toBeNull();
    expect(buildWhatsAppHref('12345', 'Hi')).toBeNull();
  });
});

describe('buildValidatedReorderCart', () => {
  it('skips missing, inactive, out-of-stock, and discontinued-unit items', () => {
    const map = new Map<string, StorefrontCatalogItem>([
      ['doc-inactive', makeProduct({ id: 'doc-inactive', isActive: false })],
      ['doc-oos', makeProduct({ id: 'doc-oos', currentStock: 0 })],
      ['doc-live', makeProduct({ id: 'doc-live', currentStock: 5 })],
    ]);

    const result = buildValidatedReorderCart(
      [
        makeCartItem({ productId: 'doc-missing' }),
        makeCartItem({ productId: 'doc-inactive' }),
        makeCartItem({ productId: 'doc-oos' }),
        makeCartItem({ productId: 'doc-live', unitName: 'Carton' }),
      ],
      map
    );

    expect(result.items).toEqual([]);
    expect(result.skippedCount).toBe(4);
    expect(result.adjustedCount).toBe(0);
    expect(result.repricedCount).toBe(0);
  });

  it('applies live pricing and clamps quantities across multiple units of the same product', () => {
    const live = makeProduct({ id: 'doc-1', productId: 'prod-1', currentStock: 6, salePrice: 120 });
    live.packagingUnits = [
      { unitName: 'Pack', conversionQty: 4, allowSale: true, salePrice: 440, isDefaultSale: false },
    ];
    const map = new Map<string, StorefrontCatalogItem>([
      ['doc-1', live],
      ['prod-1', live],
    ]);

    const result = buildValidatedReorderCart(
      [
        makeCartItem({ productId: 'prod-1', unitName: 'Pack', quantity: 1, unitPrice: 380 }),
        makeCartItem({ productId: 'doc-1', unitName: 'Piece', quantity: 4, unitPrice: 100 }),
      ],
      map
    );

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      productId: 'doc-1',
      unitName: 'Pack',
      quantity: 1,
      baseQuantity: 4,
      unitPrice: 440,
      maxAvailableBase: 6,
    });
    expect(result.items[1]).toMatchObject({
      productId: 'doc-1',
      unitName: 'Piece',
      quantity: 2,
      baseQuantity: 2,
      unitPrice: 120,
      maxAvailableBase: 6,
    });
    expect(result.skippedCount).toBe(0);
    expect(result.adjustedCount).toBe(1);
    expect(result.repricedCount).toBe(2);
  });
});
