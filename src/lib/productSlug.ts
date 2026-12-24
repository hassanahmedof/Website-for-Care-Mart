import type { StorefrontCatalogItem } from '../types/storefront';

export type ProductSlugInput = Pick<StorefrontCatalogItem, 'name' | 'id' | 'productId'>;

function toUrlSafeSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Turns a product name into a clean lowercase alphanumeric hyphenated slug.
 * Falls back to the sanitized productId/id if the name yields an empty slug.
 */
export function buildProductSlug(product: ProductSlugInput): string {
  const fromName = toUrlSafeSlug(product.name || '');
  if (fromName) return fromName;
  return toUrlSafeSlug(product.productId || product.id || '');
}

/**
 * Returns the clean product slug, appending the last 4 alphanumeric characters
 * of `product.id` only when two or more active products share the same slug.
 */
export function buildUniqueProductSlug(
  product: StorefrontCatalogItem,
  catalog: StorefrontCatalogItem[]
): string {
  const baseSlug = buildProductSlug(product);
  if (!baseSlug) return product.productId || product.id;

  let collisionCount = 0;
  for (const item of catalog) {
    if (!item.isActive) continue;
    if (buildProductSlug(item) === baseSlug) {
      collisionCount += 1;
      if (collisionCount > 1) break;
    }
  }

  if (collisionCount <= 1) {
    return baseSlug;
  }

  const rawId = (product.id || product.productId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const suffix = rawId.slice(-4);
  return suffix ? `${baseSlug}-${suffix}` : baseSlug;
}

/**
 * Resolves a `?product=` query parameter against active catalog items:
 * 1. Exact `id` or `productId` match (backward-compatible with legacy links)
 * 2. Exact unique slug match (with duplicate-slug 4-char id fallback)
 */
export function findProductByShareParam(
  productParam: string,
  catalog: StorefrontCatalogItem[]
): StorefrontCatalogItem | undefined {
  const trimmed = productParam.trim();
  if (!trimmed) return undefined;

  const activeProducts = catalog.filter((p) => p.isActive);

  const exactIdMatch = activeProducts.find(
    (p) => p.id === trimmed || p.productId === trimmed
  );
  if (exactIdMatch) return exactIdMatch;

  return activeProducts.find(
    (p) => buildUniqueProductSlug(p, activeProducts) === trimmed
  );
}
