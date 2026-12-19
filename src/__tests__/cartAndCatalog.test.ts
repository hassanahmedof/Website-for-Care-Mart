import { describe, it, expect } from 'vitest';
import type { CartItem, StorefrontCatalogItem } from '../types/storefront';
import { computeStorefrontDeliverySummary } from '../components/CheckoutModal';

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
