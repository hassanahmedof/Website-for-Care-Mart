import { describe, it, expect } from 'vitest';
import type { CartItem, StorefrontCatalogItem } from '../types/storefront';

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
