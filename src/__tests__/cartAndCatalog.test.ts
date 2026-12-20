import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { render, screen, waitFor, act, fireEvent, cleanup } from '@testing-library/react';
import type { CartItem, StorefrontCatalogItem } from '../types/storefront';
import { computeStorefrontDeliverySummary } from '../components/CheckoutModal';
import App, {
  areCatalogSnapshotsEqual,
  areMetaSnapshotsEqual,
  buildCatalogProductMap,
} from '../App';
import { ProductDetailModal } from '../components/ProductDetailModal';
import { ProductGrid } from '../components/ProductGrid';
import { ProductCard } from '../components/ProductCard';
import { Header } from '../components/Header';
import { PwaUpdatePrompt } from '../components/PwaUpdatePrompt';
import * as storefrontService from '../lib/storefrontService';

describe('Cart Management & Real-time Stock Clamping', () => {
  const mockCatalog: StorefrontCatalogItem[] = [
    {
      id: 'prod_1',
      ownerUid: 'shop_123',
      productId: 'prod_1',
      name: 'Baby Diapers Size 3 (Pack of 50)',
      category: 'Baby Care',
      brand: 'Pampers',
      salePrice: 2200,
      currentStock: 4, // Only 4 packs remaining in stock
      unit: 'Pack',
      baseUnit: 'Pack',
      packagingUnits: [
        {
          unitName: 'Carton (4 Packs)',
          conversionQty: 4,
          allowSale: true,
          salePrice: 8500,
          isDefaultSale: false,
        },
      ],
      image: '',
      isActive: true,
    },
    {
      id: 'prod_2',
      ownerUid: 'shop_123',
      productId: 'prod_2',
      name: 'Baby Wipes 80s',
      category: 'Baby Care',
      brand: 'Huggies',
      salePrice: 350,
      currentStock: 0, // Out of stock
      unit: 'Pouch',
      baseUnit: 'Pouch',
      packagingUnits: [],
      image: '',
      isActive: true,
    },
  ];

  it('clamps cart item quantity when live inventory stock drops below cart quantity', () => {
    // Customer previously had 6 packs in cart
    const previousCart: CartItem[] = [
      {
        productId: 'prod_1',
        productName: 'Baby Diapers Size 3 (Pack of 50)',
        category: 'Baby Care',
        brand: 'Pampers',
        unitName: 'Pack',
        conversionFactor: 1,
        unitPrice: 2200,
        quantity: 6,
        baseQuantity: 6,
        maxAvailableBase: 10,
        image: '',
      },
    ];

    // Clamping logic (matching App.tsx)
    const clampedCart = previousCart
      .map((item) => {
        const prod = mockCatalog.find((p) => p.productId === item.productId || p.id === item.productId);
        if (!prod || !prod.isActive || Number(prod.currentStock) <= 0) {
          return null;
        }
        const maxBase = Number(prod.currentStock) || 0;
        if (item.baseQuantity > maxBase) {
          const maxUnits = Math.floor(maxBase / item.conversionFactor);
          if (maxUnits <= 0) return null;
          return {
            ...item,
            quantity: maxUnits,
            baseQuantity: maxUnits * item.conversionFactor,
            maxAvailableBase: maxBase,
          };
        }
        return { ...item, maxAvailableBase: maxBase };
      })
      .filter(Boolean) as CartItem[];

    expect(clampedCart).toHaveLength(1);
    expect(clampedCart[0].quantity).toBe(4);
    expect(clampedCart[0].baseQuantity).toBe(4);
    expect(clampedCart[0].maxAvailableBase).toBe(4);
  });

  it('removes cart item completely when live stock becomes 0 or product becomes inactive', () => {
    const previousCart: CartItem[] = [
      {
        productId: 'prod_2',
        productName: 'Baby Wipes 80s',
        category: 'Baby Care',
        brand: 'Huggies',
        unitName: 'Pouch',
        conversionFactor: 1,
        unitPrice: 350,
        quantity: 2,
        baseQuantity: 2,
        maxAvailableBase: 10,
        image: '',
      },
    ];

    const clampedCart = previousCart
      .map((item) => {
        const prod = mockCatalog.find((p) => p.productId === item.productId || p.id === item.productId);
        if (!prod || !prod.isActive || Number(prod.currentStock) <= 0) {
          return null;
        }
        return item;
      })
      .filter(Boolean);

    expect(clampedCart).toHaveLength(0);
  });

  it('correctly calculates subtotal, delivery fee, and free delivery qualification', () => {
    const cartItems: CartItem[] = [
      {
        productId: 'prod_1',
        productName: 'Baby Diapers Size 3',
        category: 'Baby Care',
        brand: 'Pampers',
        unitName: 'Pack',
        conversionFactor: 1,
        unitPrice: 2200,
        quantity: 1,
        baseQuantity: 1,
        maxAvailableBase: 4,
        image: '',
      },
    ];

    const subtotal = cartItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    expect(subtotal).toBe(2200);

    const standardDeliveryFee = 200;
    const freeDeliveryThreshold = 2000;

    const deliveryFee = subtotal >= freeDeliveryThreshold ? 0 : standardDeliveryFee;
    expect(deliveryFee).toBe(0);

    const grandTotal = subtotal + deliveryFee;
    expect(grandTotal).toBe(2200);
  });
});

describe('Checkout Delivery Fee & Free-Delivery Threshold Calculation', () => {
  it('treats configured deliveryFee of 0 as free delivery instead of falling back to 150', () => {
    const result = computeStorefrontDeliverySummary(1000, {
      deliveryFee: 0,
      freeDeliveryThreshold: 5000,
    });
    expect(result.deliveryFeeSetting).toBe(0);
    expect(result.deliveryFee).toBe(0);
    expect(result.isFreeDelivery).toBe(true);
    expect(result.grandTotal).toBe(1000);
  });

  it('treats configured freeDeliveryThreshold of 0 as no active threshold instead of falling back to 3000', () => {
    const result = computeStorefrontDeliverySummary(1000, {
      deliveryFee: 200,
      freeDeliveryThreshold: 0,
    });
    expect(result.freeThreshold).toBeUndefined();
    expect(result.deliveryFee).toBe(200);
    expect(result.isFreeDelivery).toBe(false);
    expect(result.grandTotal).toBe(1200);
  });

  it('matches server.ts when deliveryFee or freeDeliveryThreshold are missing', () => {
    const bothMissing = computeStorefrontDeliverySummary(1000, null);
    expect(bothMissing.deliveryFee).toBe(0);
    expect(bothMissing.isFreeDelivery).toBe(true);
    expect(bothMissing.freeThreshold).toBeUndefined();
    expect(bothMissing.grandTotal).toBe(1000);

    const thresholdMissing = computeStorefrontDeliverySummary(5000, {
      deliveryFee: 250,
    });
    expect(thresholdMissing.deliveryFee).toBe(250);
    expect(thresholdMissing.isFreeDelivery).toBe(false);
    expect(thresholdMissing.grandTotal).toBe(5250);
  });

  it('applies normal positive deliveryFee below threshold and waives it at or above threshold', () => {
    const below = computeStorefrontDeliverySummary(2999, {
      deliveryFee: 150,
      freeDeliveryThreshold: 3000,
    });
    expect(below.deliveryFee).toBe(150);
    expect(below.isFreeDelivery).toBe(false);
    expect(below.grandTotal).toBe(3149);

    const atThreshold = computeStorefrontDeliverySummary(3000, {
      deliveryFee: 150,
      freeDeliveryThreshold: 3000,
    });
    expect(atThreshold.deliveryFee).toBe(0);
    expect(atThreshold.isFreeDelivery).toBe(true);
    expect(atThreshold.grandTotal).toBe(3000);
  });

  it('handles non-finite or negative values safely', () => {
    const invalid = computeStorefrontDeliverySummary(1000, {
      deliveryFee: Number.NaN,
      freeDeliveryThreshold: -500,
    });
    expect(invalid.deliveryFee).toBe(0);
    expect(invalid.freeThreshold).toBeUndefined();
    expect(invalid.grandTotal).toBe(1000);
  });
});

describe('App Catalog Refresh Deduplication, Map Lookup & Empty-Catalog Cart Safety', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('builds a catalog lookup Map preserving first-match precedence for both productId and id', () => {
    const p1: StorefrontCatalogItem = {
      id: 'doc_1',
      ownerUid: 'shop_1',
      productId: 'canon_1',
      name: 'First',
      category: 'Cat',
      brand: 'Brand',
      salePrice: 100,
      currentStock: 5,
      unit: 'Pack',
      baseUnit: 'Pack',
      packagingUnits: [],
      image: '',
      isActive: true,
    };
    const p2: StorefrontCatalogItem = {
      id: 'doc_2',
      ownerUid: 'shop_1',
      productId: 'doc_1',
      name: 'Second',
      category: 'Cat',
      brand: 'Brand',
      salePrice: 200,
      currentStock: 8,
      unit: 'Pack',
      baseUnit: 'Pack',
      packagingUnits: [],
      image: '',
      isActive: true,
    };

    const map = buildCatalogProductMap([p1, p2]);
    expect(map.get('canon_1')).toBe(p1);
    expect(map.get('doc_1')).toBe(p1); // first match wins just like catalog.find
    expect(map.get('doc_2')).toBe(p2);
    expect(map.get('missing')).toBeUndefined();
  });

  it('compares catalog and meta snapshots accurately by value', () => {
    const metaA = {
      ownerUid: 'shop_1',
      shopName: 'CareMart',
      phone: '0300',
      address: 'Karachi',
      currency: 'PKR' as const,
      deliveryFee: 150,
      freeDeliveryThreshold: 3000,
    };
    const metaB = { ...metaA };
    const metaChanged = { ...metaA, deliveryFee: 200 };

    expect(areMetaSnapshotsEqual(metaA, metaB)).toBe(true);
    expect(areMetaSnapshotsEqual(metaA, metaChanged)).toBe(false);

    const itemA: StorefrontCatalogItem = {
      id: 'p1',
      ownerUid: 'shop_1',
      productId: 'p1',
      name: 'Soap',
      category: 'Hygiene',
      brand: 'Care',
      salePrice: 100,
      currentStock: 10,
      unit: 'Piece',
      baseUnit: 'Piece',
      packagingUnits: [{ unitName: 'Box', conversionQty: 6, allowSale: true, salePrice: 550 }],
      image: '',
      isActive: true,
    };
    const itemAClone: StorefrontCatalogItem = {
      ...itemA,
      packagingUnits: [{ ...itemA.packagingUnits[0] }],
    };
    const itemStockChanged: StorefrontCatalogItem = {
      ...itemA,
      currentStock: 9,
      packagingUnits: [{ ...itemA.packagingUnits[0] }],
    };

    expect(areCatalogSnapshotsEqual([itemA], [itemAClone])).toBe(true);
    expect(areCatalogSnapshotsEqual([itemA], [itemStockChanged])).toBe(false);
  });

  it('does not clear saved cart on initial load error, and safely clears saved cart after a successful empty catalog load', async () => {
    const shopId = 'shop_test_empty';
    const savedCart: CartItem[] = [
      {
        productId: 'prod_saved_1',
        productName: 'Saved Item',
        category: 'Baby Care',
        brand: 'CareMart',
        unitName: 'Pack',
        conversionFactor: 1,
        unitPrice: 300,
        quantity: 2,
        baseQuantity: 2,
        maxAvailableBase: 10,
        image: '',
      },
    ];
    localStorage.setItem(`caremart_cart_${shopId}`, JSON.stringify(savedCart));

    vi.spyOn(storefrontService, 'discoverShopId').mockResolvedValue(shopId);
    const fetchSpy = vi
      .spyOn(storefrontService, 'fetchStorefrontCatalogSnapshot')
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce({
        shopId,
        meta: {
          ownerUid: shopId,
          shopName: 'CareMart',
          phone: '0300',
          address: 'Karachi',
          currency: 'PKR',
          deliveryFee: 150,
        },
        items: [],
        fetchedAt: '2026-12-19T12:00:00.000Z',
      });

    render(createElement(App));

    // 1. Initial load fails -> saved cart in localStorage MUST NOT be cleared
    await waitFor(() => {
      expect(screen.getByText(/Unable to load store/i)).toBeTruthy();
    });
    expect(JSON.parse(localStorage.getItem(`caremart_cart_${shopId}`) || '[]')).toHaveLength(1);

    // 2. Retry succeeds with an empty catalog -> saved unavailable items are safely cleared
    fireEvent.click(screen.getByRole('button', { name: /Retry Connection/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/Some items in your bag were adjusted or removed/i)).toBeTruthy();
    });
    expect(JSON.parse(localStorage.getItem(`caremart_cart_${shopId}`) || '[]')).toEqual([]);
  });

  it('skips setCatalog/setMeta when refresh returns identical fetchedAt and data while still updating quota warning', async () => {
    const shopId = 'shop_test_dedup';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(storefrontService, 'discoverShopId').mockResolvedValue(shopId);

    const baseSnapshot = {
      shopId,
      meta: {
        ownerUid: shopId,
        shopName: 'CareMart',
        phone: '0300',
        address: 'Karachi',
        currency: 'PKR' as const,
        deliveryFee: 150,
      },
      items: [
        {
          id: 'p_dedup',
          ownerUid: shopId,
          productId: 'p_dedup',
          name: 'Baby Wipes',
          category: 'Baby Care',
          brand: 'CareMart',
          salePrice: 250,
          currentStock: 10,
          unit: 'Pack',
          baseUnit: 'Pack',
          packagingUnits: [],
          image: '',
          isActive: true,
        },
      ],
      fetchedAt: '2026-12-19T12:00:00.000Z',
    };

    const fetchSpy = vi
      .spyOn(storefrontService, 'fetchStorefrontCatalogSnapshot')
      .mockResolvedValueOnce({
        ...baseSnapshot,
        meta: { ...baseSnapshot.meta },
        items: baseSnapshot.items.map((i) => ({ ...i })),
      })
      .mockResolvedValueOnce({
        ...baseSnapshot,
        meta: { ...baseSnapshot.meta },
        items: baseSnapshot.items.map((i) => ({ ...i })),
        staleReason: 'quota-exceeded',
      });

    render(createElement(App));

    await waitFor(() => {
      expect(screen.getByText('Baby Wipes')).toBeTruthy();
    });

    // Save a cart item and verify clamping isn't re-triggered when snapshot has same fetchedAt/data,
    // while quota warning still renders correctly
    const addBtn = screen.getByRole('button', { name: /Add/i });
    fireEvent.click(addBtn);
    expect(screen.getByLabelText(/View shopping bag \(1 items\)/i)).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_500);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_000);
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText(/Daily database read quota reached — showing previously loaded catalog/i)
    ).toBeTruthy();
  });

  it('suppresses warning banner and preserves loaded catalog on transient background refresh failure', async () => {
    const shopId = 'shop_test_transient';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(storefrontService, 'discoverShopId').mockResolvedValue(shopId);

    const fetchSpy = vi
      .spyOn(storefrontService, 'fetchStorefrontCatalogSnapshot')
      .mockResolvedValueOnce({
        shopId,
        meta: {
          ownerUid: shopId,
          shopName: 'CareMart',
          phone: '0300',
          address: 'Karachi',
          currency: 'PKR',
          deliveryFee: 150,
        },
        items: [
          {
            id: 'p_keep',
            ownerUid: shopId,
            productId: 'p_keep',
            name: 'Baby Powder',
            category: 'Baby Care',
            brand: 'CareMart',
            salePrice: 400,
            currentStock: 6,
            unit: 'Bottle',
            baseUnit: 'Bottle',
            packagingUnits: [],
            image: '',
            isActive: true,
          },
        ],
        fetchedAt: '2026-12-19T12:00:00.000Z',
      })
      .mockRejectedValueOnce(new Error('Temporary network blip'));

    render(createElement(App));

    await waitFor(() => {
      expect(screen.getByText('Baby Powder')).toBeTruthy();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_500);
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Baby Powder')).toBeTruthy();
    expect(screen.queryByText(/Showing previously loaded prices and stock/i)).toBeNull();
    expect(screen.queryByText(/Daily database read quota reached/i)).toBeNull();
  });
});

describe('ProductDetailModal Added Feedback Validation', () => {
  const sampleProduct: StorefrontCatalogItem = {
    id: 'prod_qv_1',
    ownerUid: 'shop_1',
    productId: 'prod_qv_1',
    name: 'Gentle Baby Lotion',
    category: 'Baby Care',
    brand: 'CareMart',
    salePrice: 650,
    currentStock: 5,
    unit: 'Bottle',
    baseUnit: 'Bottle',
    packagingUnits: [],
    image: '',
    isActive: true,
  };

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows Added and resets quantity only when onAddToCart returns true', () => {
    const onAddAccepted = vi.fn().mockReturnValue(true);
    render(
      createElement(ProductDetailModal, {
        isOpen: true,
        product: sampleProduct,
        existingBaseInCart: 0,
        onClose: vi.fn(),
        onAddToCart: onAddAccepted,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /Increase quantity/i }));
    expect(screen.getByText('2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Add to Cart/i }));

    expect(onAddAccepted).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /^Added$/i })).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('does not show Added or reset quantity when onAddToCart returns false', () => {
    const onAddRejected = vi.fn().mockReturnValue(false);
    render(
      createElement(ProductDetailModal, {
        isOpen: true,
        product: sampleProduct,
        existingBaseInCart: 0,
        onClose: vi.fn(),
        onAddToCart: onAddRejected,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /Increase quantity/i }));
    expect(screen.getByText('2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Add to Cart/i }));

    expect(onAddRejected).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /^Added$/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Add to Cart/i })).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('does not show Added when onAddToCart returns undefined (void)', () => {
    const onAddVoid = vi.fn();
    render(
      createElement(ProductDetailModal, {
        isOpen: true,
        product: sampleProduct,
        existingBaseInCart: 0,
        onClose: vi.fn(),
        onAddToCart: onAddVoid,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /Add to Cart/i }));

    expect(onAddVoid).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /^Added$/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Add to Cart/i })).toBeTruthy();
  });

  it('clears prior Added feedback if a subsequent addition attempt is rejected', () => {
    const onAddConditional = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    render(
      createElement(ProductDetailModal, {
        isOpen: true,
        product: sampleProduct,
        existingBaseInCart: 0,
        onClose: vi.fn(),
        onAddToCart: onAddConditional,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /Add to Cart/i }));
    expect(screen.getByRole('button', { name: /^Added$/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Added$/i }));
    expect(onAddConditional).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: /^Added$/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Add to Cart/i })).toBeTruthy();
  });

  it('never calls onAddToCart or shows Added when product is inactive or missing', () => {
    const onAdd = vi.fn().mockReturnValue(true);
    render(
      createElement(ProductDetailModal, {
        isOpen: true,
        product: { ...sampleProduct, isActive: false },
        existingBaseInCart: 0,
        onClose: vi.fn(),
        onAddToCart: onAdd,
      })
    );

    expect(screen.getByText(/Product unavailable/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Added$/i })).toBeNull();
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe('Searchable Filters, Mobile Scroll Lock, Circular Cart & Cross-Unit Stock Protection', () => {
  const filterCatalog: StorefrontCatalogItem[] = [
    {
      id: 'p_pamper_1',
      ownerUid: 'shop_1',
      productId: 'p_pamper_1',
      name: 'Baby Diapers Medium',
      category: 'Baby Care',
      brand: 'Pampers',
      salePrice: 1200,
      currentStock: 4,
      unit: 'Pack',
      baseUnit: 'Pack',
      packagingUnits: [
        {
          unitName: 'Carton',
          conversionQty: 4,
          allowSale: true,
          salePrice: 4600,
        },
      ],
      image: '',
      isActive: true,
    },
    {
      id: 'p_hug_1',
      ownerUid: 'shop_1',
      productId: 'p_hug_1',
      name: 'Soft Wipes',
      category: 'Baby Care',
      brand: 'Huggies',
      salePrice: 300,
      currentStock: 5,
      unit: 'Pouch',
      baseUnit: 'Pouch',
      packagingUnits: [],
      image: '',
      isActive: true,
    },
    {
      id: 'p_det_1',
      ownerUid: 'shop_1',
      productId: 'p_det_1',
      name: 'Antiseptic Liquid',
      category: 'Hygiene',
      brand: 'Dettol',
      salePrice: 550,
      currentStock: 6,
      unit: 'Bottle',
      baseUnit: 'Bottle',
      packagingUnits: [],
      image: '',
      isActive: true,
    },
    {
      id: 'p_saf_1',
      ownerUid: 'shop_1',
      productId: 'p_saf_1',
      name: 'Antibacterial Soap',
      category: 'Hygiene',
      brand: 'Safeguard',
      salePrice: 180,
      currentStock: 8,
      unit: 'Bar',
      baseUnit: 'Bar',
      packagingUnits: [],
      image: '',
      isActive: true,
    },
  ];

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    document.body.style.overflow = '';
    document.body.style.overscrollBehaviorY = '';
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
    document.body.style.overscrollBehaviorY = '';
    vi.restoreAllMocks();
  });

  it('supports searching/selecting categories and brands, resetting invalid brand on category change, and clearing filters', () => {
    render(
      createElement(ProductGrid, {
        products: filterCatalog,
        searchQuery: '',
        onAddToCart: vi.fn().mockReturnValue(true),
      })
    );

    // Initially all 4 items visible
    expect(screen.getByText('4 items')).toBeTruthy();

    // Open brand filter, search "Pam", select Pampers
    fireEvent.click(screen.getByRole('button', { name: /Filter by Brand/i }));
    const brandSearch = screen.getByPlaceholderText('Search brands...');
    fireEvent.change(brandSearch, { target: { value: 'Pam' } });
    expect(screen.queryByRole('option', { name: /Dettol/i })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Pampers/i }));
    expect(screen.getByText('1 item')).toBeTruthy();
    expect(screen.getByText('Brand: Pampers')).toBeTruthy();

    // Search unknown brand shows empty state and clear button works
    fireEvent.click(screen.getByRole('button', { name: /Filter by Brand/i }));
    fireEvent.change(screen.getByPlaceholderText('Search brands...'), {
      target: { value: 'NonExistentBrand' },
    });
    expect(screen.getByText('No matching brands')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Clear search$/i }));
    expect(screen.getByRole('option', { name: /Pampers/i })).toBeTruthy();
    fireEvent.keyDown(screen.getByPlaceholderText('Search brands...'), { key: 'Escape' });

    // Switch category to Hygiene -> Pampers is unavailable, so brand resets to All
    fireEvent.click(screen.getByRole('button', { name: /Filter by Category/i }));
    fireEvent.change(screen.getByPlaceholderText('Search categories...'), {
      target: { value: 'Hyg' },
    });
    fireEvent.click(screen.getByRole('option', { name: /Hygiene/i }));
    expect(screen.queryByText('Brand: Pampers')).toBeNull();
    expect(screen.getByText('2 items')).toBeTruthy();

    // Clear all filters restores full catalog count
    fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    expect(screen.getByText('4 items')).toBeTruthy();
  });

  it('locks body scroll on mobile when search suggestions open and restores it when closed', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    render(
      createElement(Header, {
        meta: null,
        catalog: filterCatalog,
        searchQuery: '',
        onSearchChange: vi.fn(),
        cartCount: 0,
        onOpenCart: vi.fn(),
        onOpenOrderTracker: vi.fn(),
      })
    );

    const searchInputs = screen.getAllByRole('textbox', { name: /Search products/i });
    const mobileInput = searchInputs[searchInputs.length - 1];

    fireEvent.focus(mobileInput);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.overscrollBehaviorY).toBe('contain');

    fireEvent.keyDown(mobileInput, { key: 'Escape' });
    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.overscrollBehaviorY).toBe('');
  });

  it('shows Added on ProductCard only when onAddToCart returns true and disables as Max in Bag when stock is exhausted', () => {
    const onRejected = vi.fn().mockReturnValue(false);
    const { rerender } = render(
      createElement(ProductCard, {
        product: filterCatalog[0],
        existingBaseInCart: 0,
        onAddToCart: onRejected,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    expect(onRejected).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /^Added$/i })).toBeNull();

    // 1 Pack already in cart -> switching to Carton (4 base) leaves 3 < 4 -> Max in Bag!
    rerender(
      createElement(ProductCard, {
        product: filterCatalog[0],
        existingBaseInCart: 1,
        onAddToCart: vi.fn().mockReturnValue(true),
      })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Carton' }));
    const maxBtn = screen.getByRole('button', { name: /Max in Bag/i }) as HTMLButtonElement;
    expect(maxBtn.disabled).toBe(true);

    // Removing the item restores availability
    rerender(
      createElement(ProductCard, {
        product: filterCatalog[0],
        existingBaseInCart: 0,
        onAddToCart: vi.fn().mockReturnValue(true),
      })
    );
    const addBtn = screen.getByRole('button', { name: /^Add$/i }) as HTMLButtonElement;
    expect(addBtn.disabled).toBe(false);
  });

  it('prevents cross-unit overselling and renders circular mobile cart button in full App flow', async () => {
    const shopId = 'shop_cross_unit';
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.spyOn(storefrontService, 'discoverShopId').mockResolvedValue(shopId);
    vi.spyOn(storefrontService, 'fetchStorefrontCatalogSnapshot').mockResolvedValue({
      shopId,
      meta: {
        ownerUid: shopId,
        shopName: 'Hifazat',
        phone: '0300',
        address: 'Karachi',
        currency: 'PKR',
        deliveryFee: 150,
      },
      items: [filterCatalog[0]], // stock 4, Pack (1) and Carton (4)
      fetchedAt: '2026-12-20T00:00:00.000Z',
    });

    render(createElement(App));

    await waitFor(() => {
      expect(screen.getByText('Baby Diapers Medium')).toBeTruthy();
    });

    // Add 1 Pack (base 1 of 4)
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    expect(screen.getByRole('button', { name: /View cart: 1 item/i })).toBeTruthy();

    // Circular floating cart button exists (compact rounded-full w-14 h-14)
    const floatingCartBtn = screen.getByRole('button', { name: /View cart: 1 item/i });
    expect(floatingCartBtn.className).toContain('rounded-full');
    expect(floatingCartBtn.className).toContain('w-14');

    // Switch to Carton (needs 4 base, only 3 remain) -> disabled Max in Bag
    fireEvent.click(screen.getByRole('button', { name: 'Carton' }));
    expect((screen.getByRole('button', { name: /Max in Bag/i }) as HTMLButtonElement).disabled).toBe(true);

    // Switch back to Pack and add remaining 3 packs (1 + 1 + 1 = 4 total)
    fireEvent.click(screen.getByRole('button', { name: 'Pack' }));
    fireEvent.click(screen.getByRole('button', { name: /Add|Added/i }));
    fireEvent.click(screen.getByRole('button', { name: /Add|Added/i }));
    fireEvent.click(screen.getByRole('button', { name: /Add|Added/i }));

    // All 4 base units are now in the cart -> disabled Max in Bag
    expect((screen.getByRole('button', { name: /Max in Bag/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /View cart: 4 items/i })).toBeTruthy();

    // Open CartDrawer, decrease by 1 -> Add becomes available again
    fireEvent.click(floatingCartBtn);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Your Bag$/i })).toBeTruthy();
    });
    const decButtons = screen.getAllByRole('button', { name: /Decrease quantity/i });
    fireEvent.click(decButtons[decButtons.length - 1]);
    fireEvent.click(screen.getByRole('button', { name: /Close bag/i }));

    await waitFor(() => {
      expect((screen.getByRole('button', { name: /^Add$/i }) as HTMLButtonElement).disabled).toBe(false);
    });
  });
});

describe('PwaUpdatePrompt Safety', () => {
  const originalLocation = window.location;
  const originalServiceWorker = navigator.serviceWorker;

  function createMockServiceWorker(initialWaiting: ServiceWorker | null) {
    const swListeners = new Map<string, Set<EventListener>>();
    const regListeners = new Map<string, Set<EventListener>>();
    const reloadSpy = vi.fn();

    const registration = {
      waiting: initialWaiting,
      installing: null as ServiceWorker | null,
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!regListeners.has(type)) regListeners.set(type, new Set());
        regListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        regListeners.get(type)?.delete(cb);
      }),
    };

    const swMock = {
      controller: {} as ServiceWorker,
      getRegistration: vi.fn().mockResolvedValue(registration),
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!swListeners.has(type)) swListeners.set(type, new Set());
        swListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        swListeners.get(type)?.delete(cb);
      }),
    };

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: swMock,
    });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload: reloadSpy },
    });

    const emitControllerChange = () => {
      swListeners.get('controllerchange')?.forEach((cb) => cb(new Event('controllerchange')));
    };

    return { reloadSpy, registration, swMock, emitControllerChange };
  }

  afterEach(() => {
    cleanup();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: originalServiceWorker,
    });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('hides notification when blocked (cart/checkout) or offline, and never force-reloads on external controllerchange', async () => {
    const waitingWorker = { postMessage: vi.fn() } as unknown as ServiceWorker;
    const { reloadSpy, emitControllerChange } = createMockServiceWorker(waitingWorker);

    const { rerender } = render(
      createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: true })
    );
    await act(async () => {});
    expect(screen.queryByText(/A new version is available/i)).toBeNull();

    emitControllerChange();
    expect(reloadSpy).not.toHaveBeenCalled();

    rerender(createElement(PwaUpdatePrompt, { isOffline: true, isBlocked: false }));
    expect(screen.queryByText(/A new version is available/i)).toBeNull();

    rerender(createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: false }));
    expect(screen.getByText(/A new version is available/i)).toBeTruthy();

    emitControllerChange();
    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it('sends SKIP_WAITING only when user clicks Refresh and reloads at most once on controllerchange', async () => {
    const postMessage = vi.fn();
    const waitingWorker = { postMessage } as unknown as ServiceWorker;
    const { reloadSpy, emitControllerChange } = createMockServiceWorker(waitingWorker);

    render(createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: false }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Refresh/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });

    emitControllerChange();
    emitControllerChange();
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('allows dismissing the update prompt without activating or reloading', async () => {
    const postMessage = vi.fn();
    const waitingWorker = { postMessage } as unknown as ServiceWorker;
    const { reloadSpy } = createMockServiceWorker(waitingWorker);

    render(createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: false }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Dismiss update notification/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Dismiss update notification/i }));
    expect(screen.queryByText(/A new version is available/i)).toBeNull();
    expect(postMessage).not.toHaveBeenCalled();
    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it('defers reload if cart/checkout becomes blocked after clicking Refresh before controllerchange fires', async () => {
    const postMessage = vi.fn();
    const waitingWorker = { postMessage } as unknown as ServiceWorker;
    const { reloadSpy, emitControllerChange } = createMockServiceWorker(waitingWorker);

    const { rerender } = render(
      createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: false })
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Refresh/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });

    // User adds an item or enters checkout before controllerchange fires
    rerender(createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: true }));
    emitControllerChange();
    expect(reloadSpy).not.toHaveBeenCalled();

    // Still blocked even if offline flips while blocked
    rerender(createElement(PwaUpdatePrompt, { isOffline: true, isBlocked: false }));
    expect(reloadSpy).not.toHaveBeenCalled();

    // Once safe (online and not blocked), deferred user-approved reload runs exactly once
    rerender(createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: false }));
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    emitControllerChange();
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('recovers isUpdating when controllerchange never fires so user can retry cleanly', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const postMessage = vi.fn();
      const waitingWorker = { postMessage } as unknown as ServiceWorker;
      const { reloadSpy, emitControllerChange } = createMockServiceWorker(waitingWorker);

      render(createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: false }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Refresh/i })).toBeTruthy();
      });

      const refreshBtn = screen.getByRole('button', { name: /Refresh/i }) as HTMLButtonElement;
      fireEvent.click(refreshBtn);
      expect(postMessage).toHaveBeenCalledTimes(1);
      expect((screen.getByRole('button', { name: /Updating…/i }) as HTMLButtonElement).disabled).toBe(true);

      // Simulate activation hanging past recovery timeout
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_500);
      });

      const retryBtn = screen.getByRole('button', { name: /Refresh/i }) as HTMLButtonElement;
      expect(retryBtn.disabled).toBe(false);

      // Consent was reset on failure, so a stray late controllerchange does not force reload
      emitControllerChange();
      expect(reloadSpy).not.toHaveBeenCalled();

      // User can retry successfully
      fireEvent.click(retryBtn);
      expect(postMessage).toHaveBeenCalledTimes(2);
      emitControllerChange();
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers isUpdating immediately if the waiting service worker becomes redundant', async () => {
    const listeners = new Set<EventListener>();
    const postMessage = vi.fn();
    const waitingWorker = {
      state: 'installed',
      postMessage,
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (type === 'statechange') listeners.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        if (type === 'statechange') listeners.delete(cb);
      }),
    } as unknown as ServiceWorker & { state: string };
    const { reloadSpy } = createMockServiceWorker(waitingWorker);

    const { unmount } = render(
      createElement(PwaUpdatePrompt, { isOffline: false, isBlocked: false })
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Refresh/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    expect((screen.getByRole('button', { name: /Updating…/i }) as HTMLButtonElement).disabled).toBe(true);

    // Waiting worker fails to activate and transitions to redundant
    act(() => {
      waitingWorker.state = 'redundant';
      listeners.forEach((cb) => cb(new Event('statechange')));
    });

    const retryBtn = screen.getByRole('button', { name: /Refresh/i }) as HTMLButtonElement;
    expect(retryBtn.disabled).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);

    unmount();
  });
});




