import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import type {
  StorefrontCatalogItem,
  StorefrontMeta,
  CartItem,
  StorefrontPackagingOption,
} from '../types/storefront';

// Cache for active listeners to prevent duplicate Firestore snapshots
let activeCatalogUnsub: Unsubscribe | null = null;
let activeMetaUnsub: Unsubscribe | null = null;
let currentMetaShopId: string | null = null;
let currentCatalogShopId: string | null = null;

let activeIdempotencyKey: string | null = null;
let lastCheckoutSignature: string | null = null;

function computeCheckoutPayloadSignature(
  shopId: string,
  cartItems: CartItem[],
  customer: {
    name: string;
    phone: string;
    address: string;
    notes?: string;
  },
  deliveryFee: number
): string {
  const itemsKey = cartItems
    .map((item) => `${item.productId}:${item.unitName}:${item.quantity}`)
    .sort()
    .join('|');

  return JSON.stringify({
    shopId,
    name: customer.name.trim(),
    phone: customer.phone.trim(),
    address: customer.address.trim(),
    notes: (customer.notes || '').trim(),
    itemsKey,
    deliveryFee,
  });
}

let onSnapshotFn = onSnapshot;

export function setOnSnapshotForTesting(fn?: typeof onSnapshot): void {
  onSnapshotFn = fn || onSnapshot;
}

export function resetCheckoutIdempotencyForTesting(): void {
  activeIdempotencyKey = null;
  lastCheckoutSignature = null;
}

export function getActiveIdempotencyKeyForTesting(): string | null {
  return activeIdempotencyKey;
}

export function getCurrentMetaShopId(): string | null {
  return currentMetaShopId;
}

export function getCurrentCatalogShopId(): string | null {
  return currentCatalogShopId;
}

/**
 * Resolves the shopId authoritatively.
 * Requirement 3: Read VITE_PUBLIC_SHOP_ID strictly. Remove URL query parameter shopId override.
 */
export function resolveShopId(): string {
  const env: Record<string, string | undefined> =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as unknown as Record<string, string | undefined>)
      : {};

  const shopId = (env.VITE_PUBLIC_SHOP_ID || '').trim();

  if (!shopId) {
    throw new Error(
      'Store identifier is not configured. Please set VITE_PUBLIC_SHOP_ID in your environment variables.'
    );
  }

  return shopId;
}

/**
 * Backward-compatible async wrapper
 */
export async function discoverShopId(): Promise<string> {
  return resolveShopId();
}

/**
 * Sanitizes and extracts only public, safe fields for storefront display.
 * Never passes internal costs, supplier data, margins, or internal notes.
 */
export function mapSafeCatalogItem(
  id: string,
  raw: Record<string, unknown>
): StorefrontCatalogItem {
  const packagingUnits: StorefrontPackagingOption[] = Array.isArray(
    raw.packagingUnits
  )
    ? raw.packagingUnits.map((u: Record<string, unknown>) => ({
        unitName: String(u.unitName || '').trim(),
        conversionQty: Math.max(1, Number(u.conversionQty) || 1),
        allowSale: Boolean(u.allowSale),
        salePrice: Math.max(0, Number(u.salePrice) || 0),
        isDefaultSale: Boolean(u.isDefaultSale),
      }))
    : [];

  return {
    id,
    ownerUid: String(raw.ownerUid || ''),
    productId: String(raw.productId || id),
    name: String(raw.name || 'Unnamed Item'),
    category: String(raw.category || 'General'),
    brand: String(raw.brand || ''),
    salePrice: Math.max(0, Number(raw.salePrice) || 0),
    currentStock: Math.max(0, Number(raw.currentStock) || 0),
    unit: String(raw.unit || 'Piece'),
    baseUnit: String(raw.baseUnit || raw.unit || 'Piece'),
    packagingUnits,
    image: typeof raw.image === 'string' ? raw.image : '',
    isActive: Boolean(raw.isActive),
    updatedAt: raw.updatedAt,
  };
}

/**
 * Sanitizes storefront public metadata.
 */
export function mapSafeStorefrontMeta(
  raw: Record<string, unknown>
): StorefrontMeta {
  return {
    ownerUid: String(raw.ownerUid || ''),
    shopName: String(raw.shopName || 'CareMart Storefront'),
    phone: String(raw.phone || ''),
    address: String(raw.address || ''),
    currency: 'PKR',
    deliveryFee: Math.max(0, Number(raw.deliveryFee) || 0),
    freeDeliveryThreshold:
      typeof raw.freeDeliveryThreshold === 'number'
        ? Math.max(0, raw.freeDeliveryThreshold)
        : undefined,
    updatedAt: raw.updatedAt,
  };
}

/**
 * Real-time listener for public storefront metadata.
 * Always unsubscribes previous active listener before creating a new one.
 */
export function subscribeStorefrontMeta(
  shopId: string,
  onMeta: (meta: StorefrontMeta | null, isFromCache?: boolean) => void,
  onError?: (err: Error) => void
): () => void {
  if (activeMetaUnsub) {
    activeMetaUnsub();
    activeMetaUnsub = null;
    currentMetaShopId = null;
  }

  const metaRef = doc(db, 'shops', shopId, 'storefront', 'meta');
  const unsub = onSnapshotFn(
    metaRef,
    (snap) => {
      if (snap.exists()) {
        const safeMeta = mapSafeStorefrontMeta(
          snap.data() as Record<string, unknown>
        );
        onMeta(safeMeta, snap.metadata.fromCache);
      } else {
        onMeta(null, snap.metadata.fromCache);
      }
    },
    (err) => {
      console.error('StorefrontMeta snapshot error:', err);
      if (onError) onError(err);
    }
  );

  activeMetaUnsub = unsub;
  currentMetaShopId = shopId;

  return () => {
    unsub();
    if (activeMetaUnsub === unsub) {
      activeMetaUnsub = null;
      currentMetaShopId = null;
    }
  };
}

/**
 * Real-time listener for public storefront catalog.
 * Always unsubscribes previous active listener before creating a new one.
 */
export function subscribeStorefrontCatalog(
  shopId: string,
  onCatalog: (items: StorefrontCatalogItem[], isFromCache?: boolean) => void,
  onError?: (err: Error) => void
): () => void {
  if (activeCatalogUnsub) {
    activeCatalogUnsub();
    activeCatalogUnsub = null;
    currentCatalogShopId = null;
  }

  const catalogRef = collection(db, 'shops', shopId, 'storefrontCatalog');
  const q = query(
    catalogRef,
    where('ownerUid', '==', shopId),
    where('isActive', '==', true)
  );

  const unsub = onSnapshotFn(
    q,
    (snap) => {
      const items: StorefrontCatalogItem[] = [];
      snap.forEach((d) => {
        items.push(mapSafeCatalogItem(d.id, d.data() as Record<string, unknown>));
      });
      onCatalog(items, snap.metadata.fromCache);
    },
    (err) => {
      console.error('StorefrontCatalog snapshot error:', err);
      if (onError) onError(err);
    }
  );

  activeCatalogUnsub = unsub;
  currentCatalogShopId = shopId;

  return () => {
    unsub();
    if (activeCatalogUnsub === unsub) {
      activeCatalogUnsub = null;
      currentCatalogShopId = null;
    }
  };
}

export class CatalogFetchError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'CatalogFetchError';
    this.status = status;
  }
}

export interface StorefrontCatalogSnapshot {
  shopId: string;
  meta: StorefrontMeta | null;
  items: StorefrontCatalogItem[];
  fetchedAt?: string;
  staleReason?: string;
}

/**
 * Fetches storefront metadata and active public catalog from the cached backend endpoint `GET /api/catalog`
 * so visitors share a single 60-second server cache instead of opening per-visitor Firestore listeners.
 */
export async function fetchStorefrontCatalogSnapshot(): Promise<StorefrontCatalogSnapshot> {
  const response = await fetch('/api/catalog', {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data !== 'object') {
    const errorMsg =
      data && typeof data.error === 'string'
        ? data.error
        : `Failed to load catalog (HTTP ${response.status}).`;
    throw new CatalogFetchError(errorMsg, response.status);
  }

  const expectedShopId = resolveShopId();
  const safeShopId = typeof data.shopId === 'string' && data.shopId ? data.shopId : expectedShopId;

  const safeMeta =
    data.meta && typeof data.meta === 'object'
      ? mapSafeStorefrontMeta(data.meta as Record<string, unknown>)
      : null;

  const rawItems: unknown[] = Array.isArray(data.items) ? data.items : [];
  const safeItems = rawItems
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item: Record<string, unknown>) => mapSafeCatalogItem(String(item.id || item.productId || ''), item))
    .filter((item: StorefrontCatalogItem) => item.ownerUid === safeShopId && item.isActive);

  const staleReason = response.headers.get('X-Catalog-Stale') || undefined;

  return {
    shopId: safeShopId,
    meta: safeMeta,
    items: safeItems,
    fetchedAt: typeof data.fetchedAt === 'string' ? data.fetchedAt : undefined,
    staleReason,
  };
}

/**
 * Submits checkout order through the trusted backend endpoint `POST /api/checkout`.
 * Reuses the same idempotencyKey when retrying unchanged checkout payload after failure;
 * generates a new key only after a successful order or when inputs change.
 */
export async function submitCheckoutOrder(
  shopId: string,
  cartItems: CartItem[],
  customer: {
    name: string;
    phone: string;
    address: string;
    notes?: string;
  },
  deliveryFee: number
): Promise<{ orderId: string; orderNumber: string; totalAmount: number }> {
  if (!cartItems.length) {
    throw new Error('Your cart is empty.');
  }

  if (!shopId) {
    throw new Error('Shop identifier is missing.');
  }

  const currentSignature = computeCheckoutPayloadSignature(
    shopId,
    cartItems,
    customer,
    deliveryFee
  );

  if (!activeIdempotencyKey || lastCheckoutSignature !== currentSignature) {
    activeIdempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `ord_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    lastCheckoutSignature = currentSignature;
  }

  const idempotencyKey = activeIdempotencyKey;

  const payload = {
    shopId,
    idempotencyKey,
    customer: {
      name: customer.name.trim(),
      phone: customer.phone.trim(),
      address: customer.address.trim(),
      notes: (customer.notes || '').trim(),
    },
    items: cartItems.map((item) => ({
      productId: item.productId,
      unitName: item.unitName,
      quantity: item.quantity,
    })),
    clientReportedDeliveryFee: deliveryFee,
  };

  const response = await fetch('/api/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const errorMsg =
      data && typeof data.error === 'string'
        ? data.error
        : `Checkout failed with status ${response.status}. Please try again.`;
    throw new Error(errorMsg);
  }

  if (!data || !data.orderId || !data.orderNumber) {
    throw new Error('Invalid response received from checkout server.');
  }

  // Clear idempotency key on success so future distinct orders obtain a new key
  activeIdempotencyKey = null;
  lastCheckoutSignature = null;

  return {
    orderId: data.orderId,
    orderNumber: data.orderNumber,
    totalAmount: typeof data.totalAmount === 'number' ? data.totalAmount : 0,
  };
}
