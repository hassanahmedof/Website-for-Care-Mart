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
let currentSubscribedShopId: string | null = null;

/**
 * Resolves the shopId authoritatively.
 * 1. Checks VITE_PUBLIC_SHOP_ID from environment.
 * 2. Checks URL query parameter `?shop=<shopId>` if valid.
 * 3. Fails closed with an explicit error if neither exists.
 * Never queries private internal collections or falls back to 'default_shop'.
 */
export function resolveShopId(): string {
  const env: Record<string, string | undefined> =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as unknown as Record<string, string | undefined>)
      : {};

  let shopId = (env.VITE_PUBLIC_SHOP_ID || '').trim();

  // URL query parameter takes priority if present and valid (alphanumeric/hyphens)
  if (typeof window !== 'undefined' && window.location?.search) {
    const params = new URLSearchParams(window.location.search);
    const paramShop = (params.get('shop') || '').trim();
    if (paramShop && /^[A-Za-z0-9_-]{3,128}$/.test(paramShop)) {
      shopId = paramShop;
    }
  }

  if (!shopId) {
    throw new Error(
      'Store identifier is not configured. Please set VITE_PUBLIC_SHOP_ID in your environment variables or provide a valid ?shop= parameter.'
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
 * Deduplicates active listeners and handles cleanup.
 */
export function subscribeStorefrontMeta(
  shopId: string,
  onMeta: (meta: StorefrontMeta | null, isFromCache?: boolean) => void,
  onError?: (err: Error) => void
): () => void {
  if (activeMetaUnsub && currentSubscribedShopId !== shopId) {
    activeMetaUnsub();
    activeMetaUnsub = null;
  }

  const metaRef = doc(db, 'shops', shopId, 'storefront', 'meta');
  const unsub = onSnapshot(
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
  currentSubscribedShopId = shopId;

  return () => {
    unsub();
    if (activeMetaUnsub === unsub) {
      activeMetaUnsub = null;
    }
  };
}

/**
 * Real-time listener for public storefront catalog.
 * Reads exclusively from `shops/{shopId}/storefrontCatalog` filtered to `isActive == true`.
 * Deduplicates active listeners and handles safe disconnection states.
 */
export function subscribeStorefrontCatalog(
  shopId: string,
  onCatalog: (items: StorefrontCatalogItem[], isFromCache?: boolean) => void,
  onError?: (err: Error) => void
): () => void {
  if (activeCatalogUnsub && currentSubscribedShopId !== shopId) {
    activeCatalogUnsub();
    activeCatalogUnsub = null;
  }

  const catalogRef = collection(db, 'shops', shopId, 'storefrontCatalog');
  const q = query(
    catalogRef,
    where('ownerUid', '==', shopId),
    where('isActive', '==', true)
  );

  const unsub = onSnapshot(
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
  currentSubscribedShopId = shopId;

  return () => {
    unsub();
    if (activeCatalogUnsub === unsub) {
      activeCatalogUnsub = null;
    }
  };
}

/**
 * Submits checkout order through the trusted backend endpoint `POST /api/checkout`.
 * Client totals and prices are never trusted directly by the server.
 * Uses an idempotency key to prevent double submissions.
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

  // Generate unique idempotency key for this checkout attempt
  const idempotencyKey =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `ord_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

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

  return {
    orderId: data.orderId,
    orderNumber: data.orderNumber,
    totalAmount: typeof data.totalAmount === 'number' ? data.totalAmount : 0,
  };
}
