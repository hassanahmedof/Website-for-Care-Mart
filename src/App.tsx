import { useState, useEffect, useRef, useCallback } from 'react';
import { Loader2, Store, AlertTriangle, WifiOff, RefreshCw } from 'lucide-react';
import {
  discoverShopId,
  fetchStorefrontCatalogSnapshot,
  CatalogFetchError,
  submitCheckoutOrder,
} from './lib/storefrontService';
import type {
  StorefrontCatalogItem,
  StorefrontMeta,
  CartItem,
} from './types/storefront';
import { Header } from './components/Header';
import { ProductGrid } from './components/ProductGrid';
import { CartDrawer } from './components/CartDrawer';
import { CheckoutModal } from './components/CheckoutModal';
import { OrderConfirmationModal } from './components/OrderConfirmationModal';

export default function App() {
  const [shopId, setShopId] = useState<string | null>(null);
  const [meta, setMeta] = useState<StorefrontMeta | null>(null);
  const [catalog, setCatalog] = useState<StorefrontCatalogItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [refreshWarning, setRefreshWarning] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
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
  const quotaCooldownUntilRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Clean up stock alert timeout on unmount
  useEffect(() => {
    return () => {
      if (stockAlertTimeoutRef.current) {
        clearTimeout(stockAlertTimeoutRef.current);
        stockAlertTimeoutRef.current = null;
      }
    };
  }, []);

  const triggerStockAlert = (msg: string) => {
    if (stockAlertTimeoutRef.current) {
      clearTimeout(stockAlertTimeoutRef.current);
      stockAlertTimeoutRef.current = null;
    }
    setStockAlertMessage(msg);
    stockAlertTimeoutRef.current = setTimeout(() => {
      setStockAlertMessage(null);
      stockAlertTimeoutRef.current = null;
    }, 5000);
  };

  // Monitor network online/offline state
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

  // 1. Authoritatively discover/resolve shopId on mount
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

  // 2. Load catalog and meta from cached GET /api/catalog (plus manual / visible-tab refresh)
  const loadCatalogSnapshot = useCallback(async (options?: { background?: boolean }) => {
    if (isRefreshingRef.current) return;
    isRefreshingRef.current = true;
    if (options?.background || hasLoadedInitialRef.current) {
      setIsRefreshing(true);
    }

    try {
      const snapshot = await fetchStorefrontCatalogSnapshot();
      if (!isMountedRef.current) return;

      setMeta(snapshot.meta);
      setCatalog(snapshot.items);
      const syncedTimestamp = snapshot.fetchedAt || new Date().toISOString();
      setLastSyncedAt(syncedTimestamp);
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
      } else {
        setRefreshWarning(
          isQuotaError
            ? 'Daily database read quota reached — showing previously loaded prices and stock.'
            : 'Showing previously loaded prices and stock. Tap Refresh to sync.'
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

    // Automatic background refresh every 120s only while the tab is visible and not in quota cooldown
    const intervalId = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        Date.now() >= quotaCooldownUntilRef.current
      ) {
        void loadCatalogSnapshot({ background: true });
      }
    }, 120_000);

    const handleVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        Date.now() >= quotaCooldownUntilRef.current
      ) {
        const lastTime = lastSyncedAtRef.current ? Date.parse(lastSyncedAtRef.current) : 0;
        if (!lastTime || Date.now() - lastTime >= 120_000) {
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

  // 3. Load cart from localStorage scoped to shopId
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

  // 4. Save cart to localStorage and clamp against live catalog stock
  useEffect(() => {
    if (!shopId || catalog.length === 0) return;

    setCartItems((prevItems) => {
      let clamped = false;
      const updated = prevItems
        .map((item) => {
          const prod = catalog.find(
            (p) => p.productId === item.productId || p.id === item.productId
          );
          if (!prod || !prod.isActive || Number(prod.currentStock) <= 0) {
            clamped = true;
            return null; // out of stock entirely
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

      // Skip localStorage.setItem if cart items did not change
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
  }, [catalog, shopId]);

  const handleAddToCart = (
    product: StorefrontCatalogItem,
    unitName: string,
    conversionFactor: number,
    unitPrice: number,
    qty: number
  ) => {
    if (!shopId) return;
    const baseQtyNeeded = qty * conversionFactor;
    const currentStock = Number(product.currentStock) || 0;

    setCartItems((prev) => {
      const existingIdx = prev.findIndex(
        (i) => i.productId === product.id && i.unitName === unitName
      );

      let next: CartItem[];
      if (existingIdx >= 0) {
        const cur = prev[existingIdx];
        const nextQty = cur.quantity + qty;
        const nextBase = nextQty * conversionFactor;
        if (nextBase > currentStock) {
          alert(
            `Cannot add more. Only ${currentStock} ${product.baseUnit || 'units'} available in stock.`
          );
          return prev;
        }
        next = [...prev];
        next[existingIdx] = {
          ...cur,
          quantity: nextQty,
          baseQuantity: nextBase,
        };
      } else {
        if (baseQtyNeeded > currentStock) {
          alert(`Insufficient stock. Only ${currentStock} available.`);
          return prev;
        }
        next = [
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
        ];
      }

      try {
        localStorage.setItem(`caremart_cart_${shopId}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleUpdateQuantity = (productId: string, unitName: string, delta: number) => {
    if (!shopId) return;
    setCartItems((prev) => {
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
            if (nextBase > item.maxAvailableBase) {
              alert('Cannot exceed available stock.');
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
  };

  const handleRemoveItem = (productId: string, unitName: string) => {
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
  };

  const handleProceedToCheckout = () => {
    setIsCartOpen(false);
    setIsCheckoutOpen(true);
  };

  const handleSubmitOrder = async (
    customer: { name: string; phone: string; address: string; notes?: string },
    deliveryFee: number
  ) => {
    if (!shopId) throw new Error('Shop not initialized.');
    const result = await submitCheckoutOrder(shopId, cartItems, customer, deliveryFee);

    // Clear cart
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

  const totalCartCount = cartItems.reduce((sum, i) => sum + i.quantity, 0);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-8 max-w-sm w-full text-center space-y-4">
          <Loader2 className="w-10 h-10 animate-spin text-emerald-600 mx-auto" />
          <h2 className="text-lg font-bold text-slate-900">Loading CareMart Storefront...</h2>
          <p className="text-xs text-slate-500">Connecting to live catalog and store metadata.</p>
        </div>
      </div>
    );
  }

  if (initError) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-8 max-w-md w-full text-center space-y-4">
          <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">Connection Error</h2>
          <p className="text-slate-600 text-sm leading-relaxed">{initError}</p>
          <button
            onClick={() => {
              if (shopId) {
                setInitError(null);
                setIsLoading(true);
                void loadCatalogSnapshot();
              } else {
                window.location.reload();
              }
            }}
            className="bg-slate-900 hover:bg-slate-800 text-white font-medium px-5 py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-emerald-600 selection:text-white">
      {isOffline && (
        <div className="bg-slate-900 text-white text-xs font-medium py-2 px-4 text-center flex items-center justify-center gap-2">
          <WifiOff className="w-4 h-4 text-amber-400" />
          <span>Offline mode active: Viewing cached catalog. Internet connection required to place orders.</span>
        </div>
      )}

      {refreshWarning && !isOffline && (
        <div className="bg-emerald-50 text-emerald-800 text-xs py-1 px-4 text-center border-b border-emerald-100">
          {refreshWarning}
        </div>
      )}

      <Header
        meta={meta}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        cartCount={totalCartCount}
        onOpenCart={() => setIsCartOpen(true)}
      />

      {stockAlertMessage && (
        <div className="bg-amber-500 text-white text-xs font-semibold py-2 px-4 text-center flex items-center justify-center gap-2 shadow-xs">
          <AlertTriangle className="w-4 h-4" />
          <span>{stockAlertMessage}</span>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-between text-xs text-slate-500 mb-4">
          <span>
            {lastSyncedAt
              ? `Catalog updated at ${new Date(lastSyncedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : 'Live catalog'}
          </span>
          <button
            type="button"
            onClick={() => void loadCatalogSnapshot({ background: true })}
            disabled={isRefreshing || isOffline}
            className="inline-flex items-center gap-1.5 text-emerald-700 hover:text-emerald-800 disabled:opacity-50 font-medium transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Refreshing...' : 'Refresh catalog'}</span>
          </button>
        </div>

        <ProductGrid
          products={catalog}
          searchQuery={searchQuery}
          onAddToCart={handleAddToCart}
        />
      </main>

      <footer className="bg-white border-t border-slate-200 mt-16 py-8 px-4 sm:px-6 lg:px-8 text-center text-xs text-slate-500 space-y-2">
        <div className="flex items-center justify-center gap-2 font-semibold text-slate-800 text-sm">
          <Store className="w-4 h-4 text-emerald-600" />
          <span>{meta?.shopName || 'CareMart Superstore & Pharmacy'}</span>
        </div>
        <p>{meta?.address || 'Pakistan'} • Cash on Delivery Online Storefront</p>
        <p className="text-slate-400 pt-2">© {new Date().getFullYear()} CareMart. All rights reserved.</p>
      </footer>

      {/* Cart Drawer */}
      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        items={cartItems}
        meta={meta}
        onUpdateQuantity={handleUpdateQuantity}
        onRemoveItem={handleRemoveItem}
        onProceedToCheckout={handleProceedToCheckout}
      />

      {/* Checkout Modal */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        items={cartItems}
        meta={meta}
        onSubmitOrder={handleSubmitOrder}
      />

      {/* Order Confirmation Modal */}
      <OrderConfirmationModal
        isOpen={Boolean(confirmedOrder)}
        orderNumber={confirmedOrder?.orderNumber || ''}
        totalAmount={confirmedOrder?.totalAmount || 0}
        meta={meta}
        onClose={() => setConfirmedOrder(null)}
      />
    </div>
  );
}
