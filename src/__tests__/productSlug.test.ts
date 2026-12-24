import { describe, it, expect } from 'vitest';
import {
  buildProductSlug,
  buildUniqueProductSlug,
  findProductByShareParam,
} from '../lib/productSlug';
import type { StorefrontCatalogItem } from '../types/storefront';

function makeProduct(overrides: Partial<StorefrontCatalogItem> = {}): StorefrontCatalogItem {
  return {
    id: 'doc-1234',
    ownerUid: 'shop-1',
    productId: 'prod-1234',
    name: 'Shield Classic Feeder 125ml',
    category: 'Feeding',
    brand: 'Shield',
    salePrice: 350,
    currentStock: 5,
    unit: 'Piece',
    baseUnit: 'Piece',
    packagingUnits: [],
    image: '',
    isActive: true,
    ...overrides,
  };
}

describe('productSlug', () => {
  it('builds a clean lowercase hyphenated slug from product name', () => {
    expect(buildProductSlug(makeProduct({ name: '  Shield Classic Feeder 125ml!  ' }))).toBe(
      'shield-classic-feeder-125ml'
    );
    expect(buildProductSlug(makeProduct({ name: "Johnson's Baby Lotion (200ml)" }))).toBe(
      'johnson-s-baby-lotion-200ml'
    );
  });

  it('appends last 4 alphanumeric chars of id only when active products share the same slug', () => {
    const a = makeProduct({ id: 'abc-9x1a', productId: 'p1', name: 'Soft Baby Wipes' });
    const b = makeProduct({ id: 'xyz-7b2c', productId: 'p2', name: 'Soft Baby Wipes' });
    const inactive = makeProduct({
      id: 'off-0000',
      productId: 'p3',
      name: 'Unique Item',
      isActive: false,
    });
    const unique = makeProduct({ id: 'uni-5555', productId: 'p4', name: 'Unique Item' });

    const catalog = [a, b, inactive, unique];
    expect(buildUniqueProductSlug(a, catalog)).toBe('soft-baby-wipes-9x1a');
    expect(buildUniqueProductSlug(b, catalog)).toBe('soft-baby-wipes-7b2c');
    expect(buildUniqueProductSlug(unique, catalog)).toBe('unique-item');
  });

  it('matches exact id/productId first, then unique slug, and ignores inactive items', () => {
    const a = makeProduct({ id: 'doc-a1b2', productId: 'canon-1', name: 'Soft Baby Wipes' });
    const b = makeProduct({ id: 'doc-c3d4', productId: 'canon-2', name: 'Soft Baby Wipes' });
    const c = makeProduct({
      id: 'doc-9999',
      productId: 'canon-3',
      name: 'Shield Classic Feeder 125ml',
    });
    const inactive = makeProduct({
      id: 'doc-off',
      productId: 'canon-off',
      name: 'Old Feeder',
      isActive: false,
    });
    const catalog = [a, b, c, inactive];

    expect(findProductByShareParam('doc-9999', catalog)).toBe(c);
    expect(findProductByShareParam('canon-3', catalog)).toBe(c);
    expect(findProductByShareParam('shield-classic-feeder-125ml', catalog)).toBe(c);
    expect(findProductByShareParam('soft-baby-wipes-c3d4', catalog)).toBe(b);
    expect(findProductByShareParam('doc-off', catalog)).toBeUndefined();
    expect(findProductByShareParam('old-feeder', catalog)).toBeUndefined();
  });
});
