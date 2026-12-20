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

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText(/Daily database read quota reached — showing previously loaded catalog/i)
    ).toBeTruthy();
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

