export interface CheckoutFingerprintItemInput {
  productId: string;
  unitName: string;
  quantity: number;
}

export interface CheckoutFingerprintCustomerInput {
  name: string;
  phone: string;
  address: string;
  notes?: string;
}

export interface CanonicalCheckoutItem {
  productId: string;
  unitName: string;
  quantity: number;
}

export interface CanonicalCheckoutPayload {
  shopId: string;
  customer: {
    name: string;
    phone: string;
    address: string;
    notes: string;
  };
  items: CanonicalCheckoutItem[];
}

export interface CanonicalValidatedOrderLine {
  productId: string;
  unitName: string;
  conversionFactor: number;
  quantity: number;
  baseQuantity: number;
  unitPrice: number;
  lineTotal: number;
}

export function normalizeCheckoutUnitName(unitName: string): string {
  return String(unitName || '').trim().slice(0, 40) || 'Unit';
}

export function compareCanonicalCheckoutItems(
  a: CanonicalCheckoutItem,
  b: CanonicalCheckoutItem
): number {
  if (a.productId !== b.productId) {
    return a.productId < b.productId ? -1 : 1;
  }
  if (a.unitName !== b.unitName) {
    return a.unitName < b.unitName ? -1 : 1;
  }
  return a.quantity - b.quantity;
}

export function compareCanonicalValidatedLines(
  a: CanonicalValidatedOrderLine,
  b: CanonicalValidatedOrderLine
): number {
  if (a.productId !== b.productId) {
    return a.productId < b.productId ? -1 : 1;
  }
  if (a.unitName !== b.unitName) {
    return a.unitName < b.unitName ? -1 : 1;
  }
  if (a.quantity !== b.quantity) {
    return a.quantity - b.quantity;
  }
  if (a.conversionFactor !== b.conversionFactor) {
    return a.conversionFactor - b.conversionFactor;
  }
  if (a.baseQuantity !== b.baseQuantity) {
    return a.baseQuantity - b.baseQuantity;
  }
  if (a.unitPrice !== b.unitPrice) {
    return a.unitPrice - b.unitPrice;
  }
  return a.lineTotal - b.lineTotal;
}

/**
 * Produces a deterministic canonical checkout payload shared by both
 * frontend idempotency signature generation and backend request fingerprinting.
 */
export function buildCanonicalCheckoutPayload(input: {
  shopId: string;
  customer: CheckoutFingerprintCustomerInput;
  items: CheckoutFingerprintItemInput[];
}): CanonicalCheckoutPayload {
  const canonicalItems = input.items
    .map((item) => ({
      productId: String(item.productId || '').trim(),
      unitName: normalizeCheckoutUnitName(item.unitName),
      quantity: item.quantity,
    }))
    .sort(compareCanonicalCheckoutItems);

  return {
    shopId: String(input.shopId || '').trim(),
    customer: {
      name: (input.customer.name || '').trim(),
      phone: (input.customer.phone || '').trim(),
      address: (input.customer.address || '').trim(),
      notes: (input.customer.notes || '').trim(),
    },
    items: canonicalItems,
  };
}
