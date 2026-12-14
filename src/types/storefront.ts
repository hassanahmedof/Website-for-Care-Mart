export interface StorefrontPackagingOption {
  unitName: string;
  conversionQty: number;
  allowSale: boolean;
  salePrice: number;
  isDefaultSale?: boolean;
}

export interface StorefrontCatalogItem {
  id: string;
  ownerUid: string;
  productId: string;
  name: string;
  category: string;
  brand: string;
  salePrice: number;
  currentStock: number;
  unit: string;
  baseUnit: string;
  packagingUnits: StorefrontPackagingOption[];
  image: string;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface StorefrontMeta {
  ownerUid: string;
  shopName: string;
  phone: string;
  address: string;
  currency: 'PKR';
  deliveryFee?: number;
  freeDeliveryThreshold?: number;
  updatedAt?: unknown;
}

export interface CartItem {
  productId: string;
  productName: string;
  category: string;
  brand: string;
  unitName: string;
  conversionFactor: number;
  unitPrice: number;
  quantity: number;
  baseQuantity: number;
  maxAvailableBase: number;
  image: string;
}

export type WebsiteOrderStatus =
  | 'Pending Confirmation'
  | 'Confirmed'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled'
  | 'Rejected';

export interface WebsiteOrderItem {
  productId: string;
  productName: string;
  unitName: string;
  conversionFactor: number;
  quantity: number;
  baseQuantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface WebsiteOrder {
  id: string;
  ownerUid: string;
  shopId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerNotes: string;
  paymentMethod: 'Cash on Delivery';
  status: WebsiteOrderStatus;
  itemCount: number;
  totalQuantity: number;
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}
