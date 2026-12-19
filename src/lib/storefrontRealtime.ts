import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import type { StorefrontCatalogItem, StorefrontMeta } from '../types/storefront';
import { mapSafeCatalogItem, mapSafeStorefrontMeta } from './storefrontService';

// Cache for active listeners to prevent duplicate Firestore snapshots
let activeCatalogUnsub: Unsubscribe | null = null;
let activeMetaUnsub: Unsubscribe | null = null;
let currentMetaShopId: string | null = null;
let currentCatalogShopId: string | null = null;

let onSnapshotFn = onSnapshot;

export function setOnSnapshotForTesting(fn?: typeof onSnapshot): void {
  onSnapshotFn = fn || onSnapshot;
}

export function getCurrentMetaShopId(): string | null {
  return currentMetaShopId;
}

export function getCurrentCatalogShopId(): string | null {
  return currentCatalogShopId;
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
