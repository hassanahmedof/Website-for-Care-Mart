import type { CartItem, StorefrontCatalogItem } from '../types/storefront';
import { buildProductUnitsList } from '../components/ProductCard';

export interface ReorderValidationResult {
  items: CartItem[];
  skippedCount: number;
  adjustedCount: number;
  repricedCount: number;
}

/**
 * Validates historical reorder items against the live in-memory catalog:
 * - skips missing, inactive, out-of-stock, or discontinued-unit items
 * - clamps quantities across multiple units sharing the same product's stock
 * - always applies live pricing, conversion factors, and product metadata
 */
export function buildValidatedReorderCart(
  itemsToReorder: CartItem[],
  catalogProductMap: Map<string, StorefrontCatalogItem>
): ReorderValidationResult {
  if (!Array.isArray(itemsToReorder) || itemsToReorder.length === 0) {
    return { items: [], skippedCount: 0, adjustedCount: 0, repricedCount: 0 };
  }

  const nextItems: CartItem[] = [];
  const allocatedBaseByProductDocId = new Map<string, number>();
  let skippedCount = 0;
  let adjustedCount = 0;
  let repricedCount = 0;

  for (const rawItem of itemsToReorder) {
    const product = rawItem?.productId
      ? catalogProductMap.get(rawItem.productId)
      : undefined;

    if (!product || !product.isActive) {
      skippedCount += 1;
      continue;
    }

    const currentStock = Number.isFinite(Number(product.currentStock))
      ? Math.max(0, Number(product.currentStock))
      : 0;
    if (currentStock <= 0) {
      skippedCount += 1;
      continue;
    }

    const requestedQty = Math.floor(Number(rawItem.quantity) || 0);
    if (requestedQty <= 0) {
      skippedCount += 1;
      continue;
    }

    const requestedUnitNorm = String(rawItem.unitName || '').trim().toLowerCase();
    const liveUnits = buildProductUnitsList(product);
    const liveUnit = liveUnits.find(
      (u) => u.unitName.trim().toLowerCase() === requestedUnitNorm
    );

    if (!liveUnit || !Number.isFinite(liveUnit.conversionQty) || liveUnit.conversionQty <= 0) {
      skippedCount += 1;
      continue;
    }

    const allocatedBase = allocatedBaseByProductDocId.get(product.id) || 0;
    const remainingBase = Math.max(0, currentStock - allocatedBase);
    const maxUnits = Math.floor(remainingBase / liveUnit.conversionQty);

    if (maxUnits <= 0) {
      skippedCount += 1;
      continue;
    }

    const finalQty = Math.min(requestedQty, maxUnits);
    if (finalQty < requestedQty) {
      adjustedCount += 1;
    }
    if (Number(liveUnit.salePrice) !== Number(rawItem.unitPrice)) {
      repricedCount += 1;
    }

    const addedBase = finalQty * liveUnit.conversionQty;
    allocatedBaseByProductDocId.set(product.id, allocatedBase + addedBase);

    const existingIdx = nextItems.findIndex(
      (i) => i.productId === product.id && i.unitName === liveUnit.unitName
    );
    if (existingIdx >= 0) {
      const existing = nextItems[existingIdx];
      nextItems[existingIdx] = {
        ...existing,
        quantity: existing.quantity + finalQty,
        baseQuantity: existing.baseQuantity + addedBase,
        maxAvailableBase: currentStock,
      };
    } else {
      nextItems.push({
        productId: product.id,
        productName: product.name,
        category: product.category,
        brand: product.brand,
        unitName: liveUnit.unitName,
        conversionFactor: liveUnit.conversionQty,
        unitPrice: liveUnit.salePrice,
        quantity: finalQty,
        baseQuantity: addedBase,
        maxAvailableBase: currentStock,
        image: product.image,
      });
    }
  }

  return {
    items: nextItems,
    skippedCount,
    adjustedCount,
    repricedCount,
  };
}
