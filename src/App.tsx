import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import {
  Loader2,
  AlertTriangle,
  RefreshCw,
  Phone,
  MapPin,
  ShieldCheck,
  ShoppingBag,
  ChevronDown,
  Package,
} from 'lucide-react';
import {
  discoverShopId,
  fetchStorefrontCatalogSnapshot,
  CatalogFetchError,
  submitCheckoutOrder,
} from './lib/storefrontService';
import { buildValidatedReorderCart } from './lib/reorder';
import { buildUniqueProductSlug, findProductByShareParam } from './lib/productSlug';
import type {
  StorefrontCatalogItem,
  StorefrontMeta,
  CartItem,
} from './types/storefront';
import { Header } from './components/Header';
import { ProductGrid } from './components/ProductGrid';
import { CartDrawer } from './components/CartDrawer';
import { CheckoutModal, computeStorefrontDeliverySummary } from './components/CheckoutModal';
import { OrderConfirmationModal } from './components/OrderConfirmationModal';
import { OrderStatusModal } from './components/OrderStatusModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PwaUpdatePrompt } from './components/PwaUpdatePrompt';

const ProductDetailModal = lazy(() => import('./components/ProductDetailModal'));

export function areMetaSnapshotsEqual(
  prev: StorefrontMeta | null,
  next: StorefrontMeta | null
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    prev.ownerUid === next.ownerUid &&
    prev.shopName === next.shopName &&
    prev.phone === next.phone &&
    prev.address === next.address &&
    prev.currency === next.currency &&
    prev.deliveryFee === next.deliveryFee &&
    prev.freeDeliveryThreshold === next.freeDeliveryThreshold
  );
}

function arePackagingUnitsEqual(
  prev: StorefrontCatalogItem['packagingUnits'],
  next: StorefrontCatalogItem['packagingUnits']
): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (
      a.unitName !== b.unitName ||
      a.conversionQty !== b.conversionQty ||
      a.allowSale !== b.allowSale ||
      a.salePrice !== b.salePrice ||
      a.isDefaultSale !== b.isDefaultSale
    ) {
      return false;
    }
  }
  return true;
}

export function areCatalogSnapshotsEqual(
  prev: StorefrontCatalogItem[],
  next: StorefrontCatalogItem[]
): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.ownerUid !== b.ownerUid ||
      a.productId !== b.productId ||
      a.name !== b.name ||
      a.category !== b.category ||
      a.brand !== b.brand ||
      a.salePrice !== b.salePrice ||
      a.currentStock !== b.currentStock ||
      a.unit !== b.unit ||
      a.baseUnit !== b.baseUnit ||
      a.image !== b.image ||
      a.isActive !== b.isActive ||
      !arePackagingUnitsEqual(a.packagingUnits, b.packagingUnits)
    ) {
      return false;
    }
  }
  return true;
}

export function buildCatalogProductMap(
  catalog: StorefrontCatalogItem[]
): Map<string, StorefrontCatalogItem> {
  const map = new Map<string, StorefrontCatalogItem>();
  for (const prod of catalog) {
    if (prod.productId && !map.has(prod.productId)) {
      map.set(prod.productId, prod);
    }
    if (prod.id && !map.has(prod.id)) {
      map.set(prod.id, prod);
    }
  }
  return map;
}

type AddToCartResult =
  | { accepted: true; nextCart: CartItem[] }
  | { accepted: false; alertMessage?: string };

function computeCartAfterAdd(
  prev: CartItem[],
  product: StorefrontCatalogItem,
  unitName: string,
  conversionFactor: number,
  unitPrice: number,
  qty: number
): AddToCartResult {
  if (
    !product ||
    !product.isActive ||
    !Number.isFinite(qty) ||
    qty <= 0 ||
    !Number.isFinite(conversionFactor) ||
    conversionFactor <= 0
  ) {
    return { accepted: false };
  }

  const baseQtyNeeded = qty * conversionFactor;
  const currentStock = Number(product.currentStock) || 0;

  let existingBaseTotal = 0;
  for (const item of prev) {
    if (
      item.productId === product.id ||
      (product.productId && item.productId === product.productId)
    ) {
      existingBaseTotal += Number(item.baseQuantity) || 0;
    }
  }

  const remainingBase = Math.max(0, currentStock - existingBaseTotal);
  if (baseQtyNeeded > remainingBase) {
    return {
      accepted: false,
      alertMessage:
        existingBaseTotal > 0
          ? `Cannot add more. Only ${currentStock} ${product.baseUnit || 'units'} available in stock (${existingBaseTotal} already in your bag).`
          : `Insufficient stock. Only ${currentStock} available.`,
    };
  }

  const existingIdx = prev.findIndex(
    (i) => i.productId === product.id && i.unitName === unitName
  );

  if (existingIdx >= 0) {
    const cur = prev[existingIdx];
    const nextQty = cur.quantity + qty;
    const nextBase = nextQty * conversionFactor;
    const nextCart = [...prev];
    nextCart[existingIdx] = {
      ...cur,
      quantity: nextQty,
      baseQuantity: nextBase,
      maxAvailableBase: currentStock,
    };
    return { accepted: true, nextCart };
  }

  return {
    accepted: true,
    nextCart: [
      ...prev,
      {
        productId: product.id,
        productName: product.name,
        category: product.category,
        brand: product.brand,
        unitName,
        conversionFactor,
        unitPrice,
        quantity: qty,
        baseQuantity: baseQtyNeeded,
        maxAvailableBase: currentStock,
        image: product.image,
      },
    ],
  };
}

export default function App() {
  const [shopId, setShopId] = useState<string | null>(null);
  const [meta, setMeta] = useState<StorefrontMeta | null>(null);
  const [catalog, setCatalog] = useState<StorefrontCatalogItem[]>([]);
  const [hasLoadedCatalog, setHasLoadedCatalog] = useState(false);
  const [hasLoadedLiveCatalog, setHasLoadedLiveCatalog] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshWarning, setRefreshWarning] = useState<string | null>(null);
  const [footerLogoFailed, setFooterLogoFailed] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isOrderTrackerOpen, setIsOrderTrackerOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<StorefrontCatalogItem | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    orderId: string;
    orderNumber: string;
    totalAmount: number;
  } | null>(null);
  const [stockAlertMessage, setStockAlertMessage] = useState<string | null>(null);

  const stockAlertTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const isRefreshingRef = useRef(false);
  const hasLoadedInitialRef = useRef(false);
  const lastSyncedAtRef = useRef<string | null>(null);
  const lastSnapshotRef = useRef<{
    fetchedAt: string;
    meta: StorefrontMeta | null;
    items: StorefrontCatalogItem[];
  } | null>(null);
  const quotaCooldownUntilRef = useRef(0);
  const hasAppliedDeepLinkRef = useRef(false);
  const cartItemsRef = useRef<CartItem[]>(cartItems);

  useEffect(() => {
    cartItemsRef.current = cartItems;
  }, [cartItems]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (stockAlertTimeoutRef.current) {
        clearTimeout(stockAlertTimeoutRef.current);
        stockAlertTimeoutRef.current = null;
      }
    };
  }, []);

  const triggerStockAlert = useCallback((msg: string) => {
    if (stockAlertTimeoutRef.current) {
      clearTimeout(stockAlertTimeoutRef.current);
      stockAlertTimeoutRef.current = null;
    }
    setStockAlertMessage(msg);
    stockAlertTimeoutRef.current = setTimeout(() => {
      setStockAlertMessage(null);
      stockAlertTimeoutRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    discoverShopId()
      .then((id) => {
        if (isMounted) setShopId(id);
      })
      .catch((err) => {
        if (isMounted) {
          setInitError(err instanceof Error ? err.message : 'Failed to connect to shop database.');
          setIsLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, []);

  const loadCatalogSnapshot = useCallback(async (options?: { background?: boolean }) => {
    if (isRefreshingRef.current) return;
    isRefreshingRef.current = true;
    if (options?.background || hasLoadedInitialRef.current) {
      setIsRefreshing(true);
    }

    try {
      const snapshot = await fetchStorefrontCatalogSnapshot();
      if (!isMountedRef.current) return;

      const prevSnapshot = lastSnapshotRef.current;
      const canReusePrev =
        hasLoadedInitialRef.current &&
        prevSnapshot !== null &&
        Boolean(snapshot.fetchedAt) &&
        prevSnapshot.fetchedAt === snapshot.fetchedAt;

      const isMetaUnchanged =
        canReusePrev && areMetaSnapshotsEqual(prevSnapshot.meta, snapshot.meta);
      const isCatalogUnchanged =
        canReusePrev && areCatalogSnapshotsEqual(prevSnapshot.items, snapshot.items);

      if (!isMetaUnchanged) {
        setMeta(snapshot.meta);
      }
      if (!isCatalogUnchanged) {
        setCatalog(snapshot.items);
      }

      lastSnapshotRef.current = {
        fetchedAt: snapshot.fetchedAt || '',
        meta: isMetaUnchanged && prevSnapshot ? prevSnapshot.meta : snapshot.meta,
        items: isCatalogUnchanged && prevSnapshot ? prevSnapshot.items : snapshot.items,
      };

      const syncedTimestamp = snapshot.fetchedAt || new Date().toISOString();
      lastSyncedAtRef.current = syncedTimestamp;
      if (snapshot.staleReason === 'quota-exceeded') {
        quotaCooldownUntilRef.current = Date.now() + 5 * 60_000;
        setRefreshWarning(
          'Daily database read quota reached — showing previously loaded catalog.'
        );
      } else {
        quotaCooldownUntilRef.current = 0;
        setRefreshWarning(null);
      }
      setInitError(null);
      hasLoadedInitialRef.current = true;
      setHasLoadedCatalog(true);
      if (!snapshot.staleReason) {
        setHasLoadedLiveCatalog(true);
      }
      setIsLoading(false);
    } catch (err) {
      if (!isMountedRef.current) return;
      const isQuotaError = err instanceof CatalogFetchError && err.status === 429;
      if (isQuotaError) {
        quotaCooldownUntilRef.current = Date.now() + 5 * 60_000;
      }
      const errMsg =
        err instanceof Error ? err.message : 'Failed to load storefront catalog.';
      if (!hasLoadedInitialRef.current) {
        setInitError(errMsg);
        setIsLoading(false);
      } else if (isQuotaError) {
        setRefreshWarning(
          'Daily database read quota reached — showing previously loaded prices and stock.'
        );
      }
    } finally {
      isRefreshingRef.current = false;
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!shopId) return;
    void loadCatalogSnapshot();

    // Match server CATALOG_CACHE_TTL_MS (5 minutes) so idle open tabs do not poll unnecessarily
    const CATALOG_SYNC_INTERVAL_MS = 300_000;

    const intervalId = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        Date.now() >= quotaCooldownUntilRef.current
      ) {
        void loadCatalogSnapshot({ background: true });
      }
    }, CATALOG_SYNC_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        Date.now() >= quotaCooldownUntilRef.current
      ) {
        const lastTime = lastSyncedAtRef.current ? Date.parse(lastSyncedAtRef.current) : 0;
        if (!lastTime || Date.now() - lastTime >= CATALOG_SYNC_INTERVAL_MS) {
          void loadCatalogSnapshot({ background: true });
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [shopId, loadCatalogSnapshot]);

  useEffect(() => {
    if (!shopId) return;
    try {
      const saved = localStorage.getItem(`caremart_cart_${shopId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setCartItems(parsed);
        }
      }
    } catch {
      // ignore
    }
  }, [shopId]);

  const catalogProductMap = useMemo(() => buildCatalogProductMap(catalog), [catalog]);

  useEffect(() => {
    if (!shopId || !hasLoadedCatalog) return;

    setCartItems((prevItems) => {
      let clamped = false;
      const updated = prevItems
        .map((item) => {
          const prod = catalogProductMap.get(item.productId);
          if (!prod || !prod.isActive || Number(prod.currentStock) <= 0) {
            clamped = true;
            return null;
          }
          const maxBase = Number(prod.currentStock) || 0;
          if (item.baseQuantity > maxBase) {
            clamped = true;
            const maxUnits = Math.floor(maxBase / item.conversionFactor);
            if (maxUnits <= 0) return null;
            return {
              ...item,
              quantity: maxUnits,
              baseQuantity: maxUnits * item.conversionFactor,
              maxAvailableBase: maxBase,
            };
          }
          if (item.maxAvailableBase !== maxBase) {
            return {
              ...item,
              maxAvailableBase: maxBase,
            };
          }
          return item;
        })
        .filter(Boolean) as CartItem[];

      if (clamped) {
        triggerStockAlert(
          'Some items in your bag were adjusted or removed due to live stock updates.'
        );
      }

      const hasChanged =
        updated.length !== prevItems.length ||
        updated.some((item, idx) => {
          const prev = prevItems[idx];
          return (
            item.productId !== prev.productId ||
            item.unitName !== prev.unitName ||
            item.quantity !== prev.quantity ||
            item.baseQuantity !== prev.baseQuantity ||
            item.unitPrice !== prev.unitPrice ||
            item.maxAvailableBase !== prev.maxAvailableBase
          );
        });

      if (!hasChanged) {
        return prevItems;
      }

      try {
        localStorage.setItem(`caremart_cart_${shopId}`, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }, [catalogProductMap, hasLoadedCatalog, shopId]);

  useEffect(() => {
    const activeItems = catalog.filter((item) => item.isActive).slice(0, 50);
    const scriptId = 'hifazat-catalog-jsonld';
    const existing = document.getElementById(scriptId);

    if (activeItems.length === 0 && !meta) {
      if (existing) existing.remove();
      return;
    }

    const origin =
      typeof window !== 'undefined' && window.location.origin ? window.location.origin : '';
    const storeName = meta?.shopName || 'Hifazat Kids & Hygiene Care';

    const payload = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: `${storeName} Product Catalog`,
      numberOfItems: activeItems.length,
      itemListElement: activeItems.map((item, idx) => {
        const price = Number(item.salePrice);
        const inStock = (Number(item.currentStock) || 0) > 0;
        const productNode: Record<string, unknown> = {
          '@type': 'Product',
          name: item.name,
          image: item.image || `${origin}/Hifazat-Logo.svg`,
          offers: {
            '@type': 'Offer',
            priceCurrency: 'PKR',
            price: Number.isFinite(price) && price >= 0 ? price : 0,
            availability: inStock
              ? 'https://schema.org/InStock'
              : 'https://schema.org/OutOfStock',
            seller: {
              '@type': 'Organization',
              name: storeName,
            },
          },
        };
        if (item.brand) {
          productNode.brand = { '@type': 'Brand', name: item.brand };
        }
        if (item.category) {
          productNode.category = item.category;
        }
        return {
          '@type': 'ListItem',
          position: idx + 1,
          item: productNode,
        };
      }),
    };

    const scriptEl =
      (existing as HTMLScriptElement | null) || document.createElement('script');
    scriptEl.id = scriptId;
    scriptEl.type = 'application/ld+json';
    scriptEl.textContent = JSON.stringify(payload);
    if (!existing) {
      document.head.appendChild(scriptEl);
    }

    return () => {
      const node = document.getElementById(scriptId);
      if (node) node.remove();
    };
  }, [catalog, meta]);

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
  }, []);

  const handleOpenCart = useCallback(() => {
    setIsCartOpen(true);
  }, []);

  const handleCloseCart = useCallback(() => {
    setIsCartOpen(false);
  }, []);

  const handleCloseConfirmation = useCallback(() => {
    setConfirmedOrder(null);
  }, []);

  const updateProductUrlParam = useCallback((productKey: string | null) => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const url = new URL(window.location.href);
    if (productKey) {
      url.searchParams.set('product', productKey);
    } else {
      url.searchParams.delete('product');
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  }, []);

  useEffect(() => {
    if (!hasLoadedCatalog || hasAppliedDeepLinkRef.current || typeof window === 'undefined') return;
    const productParam = new URLSearchParams(window.location.search).get('product')?.trim();
    if (!productParam) {
      hasAppliedDeepLinkRef.current = true;
      return;
    }
    const matched = findProductByShareParam(productParam, catalog);
    if (matched) {
      hasAppliedDeepLinkRef.current = true;
      setSelectedProduct(matched);
      return;
    }
    if (hasLoadedLiveCatalog) {
      hasAppliedDeepLinkRef.current = true;
    }
  }, [hasLoadedCatalog, hasLoadedLiveCatalog, catalog]);

  const handleSelectProduct = useCallback(
    (product: StorefrontCatalogItem) => {
      setSelectedProduct(product);
      updateProductUrlParam(buildUniqueProductSlug(product, catalog));
    },
    [updateProductUrlParam, catalog]
  );

  const handleCloseProductModal = useCallback(() => {
    setSelectedProduct(null);
    updateProductUrlParam(null);
  }, [updateProductUrlParam]);

  const resolvedSelectedProduct = useMemo(() => {
    if (!selectedProduct) return null;
    const latest =
      catalogProductMap.get(selectedProduct.id) ||
      catalogProductMap.get(selectedProduct.productId) ||
      null;
    if (!latest || !latest.isActive) return null;
    return latest;
  }, [selectedProduct, catalogProductMap]);

  const cartBaseQtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cartItems) {
      const prev = map.get(item.productId) || 0;
      map.set(item.productId, prev + (Number(item.baseQuantity) || 0));
    }
    return map;
  }, [cartItems]);

  const selectedProductCartBaseQty = useMemo(() => {
    if (!resolvedSelectedProduct) return 0;
    return (
      (cartBaseQtyByProductId.get(resolvedSelectedProduct.id) || 0) +
      (resolvedSelectedProduct.productId &&
      resolvedSelectedProduct.productId !== resolvedSelectedProduct.id
        ? cartBaseQtyByProductId.get(resolvedSelectedProduct.productId) || 0
        : 0)
    );
  }, [cartBaseQtyByProductId, resolvedSelectedProduct]);

  const handleAddToCart = useCallback((
    product: StorefrontCatalogItem,
    unitName: string,
    conversionFactor: number,
    unitPrice: number,
    qty: number
  ): boolean => {
    if (!shopId) return false;
    const result = computeCartAfterAdd(
      cartItemsRef.current,
      product,
      unitName,
      conversionFactor,
      unitPrice,
      qty
    );

    if (!result.accepted) {
      if (result.alertMessage) {
        triggerStockAlert(result.alertMessage);
      }
      return false;
    }

    cartItemsRef.current = result.nextCart;
    try {
      localStorage.setItem(`caremart_cart_${shopId}`, JSON.stringify(result.nextCart));
    } catch {
      // ignore
    }
    setCartItems(result.nextCart);
    return true;
  }, [shopId, triggerStockAlert]);

  const handleModalAddToCart = useCallback(
    (
      product: StorefrontCatalogItem,
      unitName: string,
      conversionFactor: number,
      unitPrice: number,
      qty: number
    ): boolean => {
      const latest =
        catalogProductMap.get(product.id) ||
        catalogProductMap.get(product.productId) ||
        null;
      if (!latest || !latest.isActive) return false;
      return handleAddToCart(latest, unitName, conversionFactor, unitPrice, qty);
    },
    [catalogProductMap, handleAddToCart]
  );

  const handleUpdateQuantity = useCallback((productId: string, unitName: string, delta: number) => {
    if (!shopId) return;
    if (delta > 0) {
      const currentCart = cartItemsRef.current;
      const targetProd = catalogProductMap.get(productId);
      const canonicalId = targetProd?.productId || productId;
      const docId = targetProd?.id || productId;
      let totalOtherUnitsBase = 0;
      for (const entry of currentCart) {
        if (entry.productId === productId && entry.unitName === unitName) continue;
        if (entry.productId === docId || entry.productId === canonicalId) {
          totalOtherUnitsBase += Number(entry.baseQuantity) || 0;
        }
      }
      const curItem = currentCart.find(
        (i) => i.productId === productId && i.unitName === unitName
      );
      if (curItem) {
        const nextBase = (curItem.quantity + delta) * curItem.conversionFactor;
        if (totalOtherUnitsBase + nextBase > curItem.maxAvailableBase) {
          triggerStockAlert('Cannot exceed available stock.');
          return;
        }
      }
    }

    setCartItems((prev) => {
      const targetProd = catalogProductMap.get(productId);
      const canonicalId = targetProd?.productId || productId;
      const docId = targetProd?.id || productId;
      let totalOtherUnitsBase = 0;
      if (delta > 0) {
        for (const entry of prev) {
          if (entry.productId === productId && entry.unitName === unitName) continue;
          if (entry.productId === docId || entry.productId === canonicalId) {
            totalOtherUnitsBase += Number(entry.baseQuantity) || 0;
          }
        }
      }

      let didChange = false;
      const next = prev
        .map((item) => {
          if (item.productId === productId && item.unitName === unitName) {
            const nextQty = item.quantity + delta;
            if (nextQty <= 0) {
              didChange = true;
              return null;
            }
            const nextBase = nextQty * item.conversionFactor;
            if (delta > 0 && totalOtherUnitsBase + nextBase > item.maxAvailableBase) {
              return item;
            }
            didChange = true;
            return {
              ...item,
              quantity: nextQty,
              baseQuantity: nextBase,
            };
          }
          return item;
        })
        .filter(Boolean) as CartItem[];

      if (!didChange) {
        return prev;
      }

      try {
        localStorage.setItem(`caremart_cart_${shopId}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [shopId, catalogProductMap, triggerStockAlert]);

  const handleRemoveItem = useCallback((productId: string, unitName: string) => {
    if (!shopId) return;
    setCartItems((prev) => {
      const next = prev.filter(
        (i) => !(i.productId === productId && i.unitName === unitName)
      );
      if (next.length === prev.length) {
        return prev;
      }
      try {
        localStorage.setItem(`caremart_cart_${shopId}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [shopId]);

  const handleProceedToCheckout = useCallback(() => {
    setIsCartOpen(false);
    setIsCheckoutOpen(true);
  }, []);

  const handleSubmitOrder = async (
    customer: { name: string; phone: string; address: string; notes?: string },
    deliveryFee: number
  ) => {
    if (!shopId) throw new Error('Shop not initialized.');
    const result = await submitCheckoutOrder(shopId, cartItems, customer, deliveryFee);

    try {
      const existingOrders = JSON.parse(localStorage.getItem(`caremart_orders_${shopId}`) || '[]');
      const newOrder = {
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        date: new Date().toISOString(),
        items: [...cartItems],
        totalAmount: result.totalAmount,
        customer,
        status: 'Order Placed' as const,
      };
      localStorage.setItem(`caremart_orders_${shopId}`, JSON.stringify([newOrder, ...existingOrders].slice(0, 10)));
    } catch {
      // ignore
    }

    setCartItems([]);
    try {
      localStorage.removeItem(`caremart_cart_${shopId}`);
    } catch {
      // ignore
    }

    setIsCheckoutOpen(false);
    setConfirmedOrder({
      orderId: result.orderId,
      orderNumber: result.orderNumber,
      totalAmount: result.totalAmount,
    });
  };

  const handleReorder = useCallback(
    (itemsToReorder: CartItem[]) => {
      if (!shopId) return;
      const { items, skippedCount, adjustedCount, repricedCount } =
        buildValidatedReorderCart(itemsToReorder, catalogProductMap);

      if (items.length === 0) {
        triggerStockAlert(
          'Sorry, none of the items from that order are currently available in stock.'
        );
        return;
      }

      if (cartItemsRef.current.length > 0 && !window.confirm(
        'Replace your current cart with the available items from this previous order?'
      )) {
        return;
      }

      cartItemsRef.current = items;
      setCartItems(items);
      try {
        localStorage.setItem(`caremart_cart_${shopId}`, JSON.stringify(items));
      } catch {
        // ignore
      }

      const notices: string[] = [];
      if (skippedCount > 0) {
        notices.push(
          `${skippedCount} unavailable ${skippedCount === 1 ? 'item was' : 'items were'} skipped`
        );
      }
      if (adjustedCount > 0) {
        notices.push(
          `${adjustedCount} ${adjustedCount === 1 ? 'item quantity was' : 'item quantities were'} adjusted to live stock`
        );
      }
      if (repricedCount > 0) {
        notices.push('current live prices were applied');
      }
      if (notices.length > 0) {
        triggerStockAlert(`Reorder updated: ${notices.join(', ')}.`);
      }

      setIsCartOpen(true);
    },
    [shopId, catalogProductMap, triggerStockAlert]
  );

  const totalCartCount = cartItems.reduce((sum, i) => sum + i.quantity, 0);
  const totalCartSubtotal = cartItems.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const { deliveryFeeSetting, freeThreshold } = computeStorefrontDeliverySummary(0, meta);
  const faqDeliveryAnswer =
    deliveryFeeSetting === 0
      ? 'Delivery is currently free on all orders.'
      : freeThreshold !== undefined && freeThreshold > 0
      ? `Standard delivery is Rs. ${deliveryFeeSetting.toLocaleString()}, and delivery is free on orders of Rs. ${freeThreshold.toLocaleString()} or more. The exact total is shown automatically before you place your order.`
      : `Standard delivery is Rs. ${deliveryFeeSetting.toLocaleString()}. The exact total is shown automatically in your bag and at checkout before you place your order.`;
  const showMobileStickyCart =
    cartItems.length > 0 &&
    !isCartOpen &&
    !isCheckoutOpen &&
    !isOrderTrackerOpen &&
    !confirmedOrder &&
    !selectedProduct;

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#FFFCFA] flex flex-col items-center justify-center p-4">
        <div className="bg-white rounded-3xl border border-[#EFE7E2] p-8 max-w-sm w-full text-center space-y-4">
          <Loader2 className="w-9 h-9 animate-spin text-[#F46353] mx-auto" />
          <h2 className="font-display text-lg font-bold text-[#43423E]">
            Loading Hifazat Store
          </h2>
          <p className="text-xs text-[#6B6862]">
            Preparing our family &amp; baby care catalog.
          </p>
        </div>
      </div>
    );
  }

  if (initError) {
    return (
      <div className="min-h-screen bg-[#FFFCFA] flex flex-col items-center justify-center p-4">
        <div className="bg-white rounded-3xl border border-[#EFE7E2] p-8 max-w-md w-full text-center space-y-4">
          <div className="w-12 h-12 bg-[#FCECE5] text-[#C93B2C] rounded-2xl flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="font-display text-xl font-bold text-[#43423E]">Unable to load store</h2>
          <p className="text-[#6B6862] text-sm leading-relaxed">{initError}</p>
          <button
            type="button"
            onClick={() => {
              if (shopId) {
                setInitError(null);
                setIsLoading(true);
                void loadCatalogSnapshot();
              } else {
                window.location.reload();
              }
            }}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white font-semibold px-6 py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry Connection</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FFFCFA] text-[#43423E] flex flex-col selection:bg-[#FCECE5] selection:text-[#C93B2C]">
      <OfflineIndicator />
      <PwaUpdatePrompt
        isOffline={isOffline}
        isBlocked={isCheckoutOpen || Boolean(confirmedOrder) || cartItems.length > 0}
      />

      {isOffline && (
        <div className="bg-[#43423E] text-white text-xs font-medium py-2 px-4">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-2 text-center">
            <span>Offline mode: viewing cached catalog. Connect to place orders.</span>
            <button
              type="button"
              onClick={() => void loadCatalogSnapshot({ background: true })}
              disabled={isRefreshing}
              className="underline font-semibold text-[#FCECE5] hover:text-white cursor-pointer disabled:opacity-50"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {refreshWarning && !isOffline && (
        <div className="bg-[#FFF7F4] text-[#43423E] text-xs py-2 px-4 border-b border-[#EFE7E2]">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-2 text-center">
            <AlertTriangle className="w-3.5 h-3.5 text-[#F46353] shrink-0" />
            <span>{refreshWarning}</span>
            <button
              type="button"
              onClick={() => void loadCatalogSnapshot({ background: true })}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1 font-semibold text-[#C93B2C] hover:text-[#B03022] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      <Header
        meta={meta}
        catalog={catalog}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        cartCount={totalCartCount}
        onOpenCart={handleOpenCart}
        onOpenOrderTracker={() => setIsOrderTrackerOpen(true)}
      />

      {stockAlertMessage && (
        <div className="bg-[#FEF3C7] border-b border-[#F59E0B]/30 text-[#8A4B08] text-xs font-semibold py-2 px-4 text-center flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{stockAlertMessage}</span>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-10 sm:space-y-12">
        <ProductGrid
          products={catalog}
          meta={meta}
          searchQuery={searchQuery}
          cartBaseQtyByProductId={cartBaseQtyByProductId}
          onClearSearch={handleClearSearch}
          onAddToCart={handleAddToCart}
          onSelectProduct={handleSelectProduct}
        />

        <section
          aria-labelledby="faq-heading"
          className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl p-5 sm:p-7"
        >
          <div className="max-w-3xl space-y-4">
            <h2
              id="faq-heading"
              className="font-display text-lg sm:text-xl font-bold text-[#43423E] tracking-tight"
            >
              Frequently Asked Questions
            </h2>
            <div className="divide-y divide-[#EFE7E2] border-y border-[#EFE7E2]">
              <details className="group py-3.5">
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none font-semibold text-sm text-[#43423E] focus:outline-hidden focus-visible:text-[#C93B2C]">
                  <span>Is Cash on Delivery available?</span>
                  <ChevronDown className="w-4 h-4 text-[#F46353] shrink-0 transition-transform duration-150 group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-xs sm:text-sm text-[#6B6862] leading-relaxed pr-6">
                  Yes. All orders can be placed with Cash on Delivery—simply pay in cash when your order arrives at your doorstep.
                </p>
              </details>

              <details className="group py-3.5">
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none font-semibold text-sm text-[#43423E] focus:outline-hidden focus-visible:text-[#C93B2C]">
                  <span>How do delivery fees and free delivery work?</span>
                  <ChevronDown className="w-4 h-4 text-[#F46353] shrink-0 transition-transform duration-150 group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-xs sm:text-sm text-[#6B6862] leading-relaxed pr-6">
                  {faqDeliveryAnswer}
                </p>
              </details>

              <details className="group py-3.5">
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none font-semibold text-sm text-[#43423E] focus:outline-hidden focus-visible:text-[#C93B2C]">
                  <span>Are all products authentic and fresh?</span>
                  <ChevronDown className="w-4 h-4 text-[#F46353] shrink-0 transition-transform duration-150 group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-xs sm:text-sm text-[#6B6862] leading-relaxed pr-6">
                  Yes. We stock 100% authentic baby care, hygiene, and family essentials, and live stock availability is checked automatically before confirming your order.
                </p>
              </details>

              <details className="group py-3.5">
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none font-semibold text-sm text-[#43423E] focus:outline-hidden focus-visible:text-[#C93B2C]">
                  <span>How do I place an order or contact support?</span>
                  <ChevronDown className="w-4 h-4 text-[#F46353] shrink-0 transition-transform duration-150 group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-xs sm:text-sm text-[#6B6862] leading-relaxed pr-6">
                  Add your items to the bag, tap Proceed to Checkout, enter your name, phone number, and delivery address, and place your Cash on Delivery order.
                  {meta?.phone ? (
                    <>
                      {' '}
                      For help, call us at{' '}
                      <a
                        href={`tel:${meta.phone.replace(/\s+/g, '')}`}
                        className="font-semibold text-[#C93B2C] hover:text-[#B03022] underline tabular-nums"
                      >
                        {meta.phone}
                      </a>
                      .
                    </>
                  ) : (
                    ' For help, reach out using the contact details in our footer.'
                  )}
                </p>
              </details>
            </div>
          </div>
        </section>
      </main>

      <footer
        className={`bg-white border-t border-[#EFE7E2] mt-12 pt-10 px-4 sm:px-6 lg:px-8 ${
          showMobileStickyCart ? 'pb-24 md:pb-10' : 'pb-10'
        }`}
      >
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-start md:justify-between gap-8">
          <div className="space-y-3 max-w-sm">
            {!footerLogoFailed ? (
              <img
                src="/Hifazat-Logo.svg"
                alt="Hifazat Kids & Hygiene Care"
                width={94}
                height={128}
                loading="lazy"
                decoding="async"
                onError={() => setFooterLogoFailed(true)}
                className="h-28 sm:h-32 w-auto object-contain block"
              />
            ) : (
              <span className="font-display font-bold text-lg text-[#43423E] block">
                {meta?.shopName || 'Hifazat Kids & Hygiene Care'}
              </span>
            )}
            <p className="text-xs sm:text-sm text-[#6B6862] leading-relaxed">
              Trusted family, baby care, and hygiene essentials delivered with Cash on Delivery.
            </p>
            <button
              type="button"
              onClick={() => setIsOrderTrackerOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C93B2C] hover:underline cursor-pointer pt-1"
            >
              <Package className="w-3.5 h-3.5" />
              <span>Recent Orders &amp; Reorder</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-6 sm:gap-10 text-xs sm:text-sm text-[#6B6862]">
            {(meta?.phone || meta?.address) && (
              <div className="space-y-2">
                <h3 className="font-display font-bold text-[#43423E] text-xs uppercase tracking-wider">
                  Store Contact
                </h3>
                {meta?.phone && (
                  <a
                    href={`tel:${meta.phone.replace(/\s+/g, '')}`}
                    className="flex items-center gap-2 hover:text-[#C93B2C] transition-colors tabular-nums"
                  >
                    <Phone className="w-4 h-4 text-[#F46353] shrink-0" />
                    <span>{meta.phone}</span>
                  </a>
                )}
                {meta?.address && (
                  <p className="flex items-start gap-2">
                    <MapPin className="w-4 h-4 text-[#F46353] shrink-0 mt-0.5" />
                    <span>{meta.address}</span>
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <h3 className="font-display font-bold text-[#43423E] text-xs uppercase tracking-wider">
                Order Assurance
              </h3>
              <p className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#F46353] shrink-0" />
                <span>100% Authentic · Cash on Delivery</span>
              </p>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto mt-8 pt-6 border-t border-[#EFE7E2] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#6B6862]">
          <p>© {new Date().getFullYear()} {meta?.shopName || 'Hifazat Kids & Hygiene Care'}. All rights reserved.</p>
          <p>Cash on Delivery Online Storefront</p>
        </div>
      </footer>

      {showMobileStickyCart && (
        <div className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 md:hidden">
          <button
            type="button"
            onClick={handleOpenCart}
            className="relative w-14 h-14 rounded-full bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white flex items-center justify-center shadow-lg shadow-[#43423E]/25 ring-1 ring-white/25 transition-transform active:scale-95 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2"
            aria-label={`View cart: ${totalCartCount} ${totalCartCount === 1 ? 'item' : 'items'}, Rs. ${totalCartSubtotal.toLocaleString()}`}
          >
            <ShoppingBag className="w-6 h-6 shrink-0" aria-hidden="true" />
            <span className="absolute -top-1 -right-1 min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#43423E] text-white text-[11px] font-bold flex items-center justify-center tabular-nums ring-2 ring-white shadow-xs">
              {totalCartCount > 99 ? '99+' : totalCartCount}
            </span>
          </button>
        </div>
      )}

      <CartDrawer
        isOpen={isCartOpen}
        onClose={handleCloseCart}
        items={cartItems}
        meta={meta}
        onUpdateQuantity={handleUpdateQuantity}
        onRemoveItem={handleRemoveItem}
        onProceedToCheckout={handleProceedToCheckout}
      />

      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        items={cartItems}
        meta={meta}
        shopId={shopId}
        onSubmitOrder={handleSubmitOrder}
      />

      <OrderStatusModal
        isOpen={isOrderTrackerOpen}
        onClose={() => setIsOrderTrackerOpen(false)}
        shopId={shopId}
        meta={meta}
        onReorder={handleReorder}
      />

      <OrderConfirmationModal
        isOpen={Boolean(confirmedOrder)}
        orderNumber={confirmedOrder?.orderNumber || ''}
        totalAmount={confirmedOrder?.totalAmount || 0}
        meta={meta}
        onClose={handleCloseConfirmation}
      />

      {selectedProduct && (
        <Suspense fallback={null}>
          <ProductDetailModal
            isOpen={true}
            product={resolvedSelectedProduct}
            shareSlug={
              resolvedSelectedProduct
                ? buildUniqueProductSlug(resolvedSelectedProduct, catalog)
                : undefined
            }
            existingBaseInCart={selectedProductCartBaseQty}
            onClose={handleCloseProductModal}
            onAddToCart={handleModalAddToCart}
          />
        </Suspense>
      )}
    </div>
  );
}
