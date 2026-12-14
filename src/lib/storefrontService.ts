import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import type {
  StorefrontCatalogItem,
  StorefrontMeta,
  CartItem,
  WebsiteOrder,
} from '../types/storefront';

export async function discoverShopId(): Promise<string> {
  try {
    const cg = query(collectionGroup(db, 'storefrontCatalog'), limit(1));
    const snap = await getDocs(cg);
    if (!snap.empty) {
      const data = snap.docs[0].data();
      if (data && typeof data.ownerUid === 'string' && data.ownerUid) {
        return data.ownerUid;
      }
    }
  } catch {
    // fallback
  }

  try {
    const shopsSnap = await getDocs(query(collection(db, 'shops'), limit(1)));
    if (!shopsSnap.empty) {
      return shopsSnap.docs[0].id;
    }
  } catch {
    // fallback
  }

  // Fallback default test shopId if database is empty or offline
  return 'default_shop';
}

export function subscribeStorefrontMeta(
  shopId: string,
  onMeta: (meta: StorefrontMeta | null) => void,
  onError?: (err: Error) => void
): () => void {
  const metaRef = doc(db, 'shops', shopId, 'storefront', 'meta');
  return onSnapshot(
    metaRef,
    (snap) => {
      if (snap.exists()) {
        onMeta(snap.data() as StorefrontMeta);
      } else {
        onMeta(null);
      }
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export function subscribeStorefrontCatalog(
  shopId: string,
  onCatalog: (items: StorefrontCatalogItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const catalogRef = collection(db, 'shops', shopId, 'storefrontCatalog');
  const q = query(catalogRef, where('isActive', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items: StorefrontCatalogItem[] = [];
      snap.forEach((d) => {
        const data = d.data() as Omit<StorefrontCatalogItem, 'id'>;
        items.push({
          id: d.id,
          ...data,
        });
      });
      onCatalog(items);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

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
): Promise<{ orderId: string; orderNumber: string }> {
  if (!cartItems.length) {
    throw new Error('Your cart is empty.');
  }

  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  const orderNumber = `WEB-${yy}${mm}${dd}-${rand}`;

  const subtotal = cartItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const totalQuantity = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const totalAmount = subtotal + deliveryFee;

  const orderRef = doc(collection(db, 'shops', shopId, 'websiteOrders'));
  const orderId = orderRef.id;

  await runTransaction(db, async (transaction) => {
    // 1. Re-read current stock for all items
    const catalogSnaps = await Promise.all(
      cartItems.map((item) => transaction.get(doc(db, 'shops', shopId, 'storefrontCatalog', item.productId)))
    );

    for (let i = 0; i < cartItems.length; i += 1) {
      const cartItem = cartItems[i];
      const snap = catalogSnaps[i];
      if (!snap.exists()) {
        throw new Error(`Product "${cartItem.productName}" is no longer available.`);
      }
      const data = snap.data() as StorefrontCatalogItem;
      const currentStock = Number(data.currentStock) || 0;
      if (currentStock < cartItem.baseQuantity) {
        throw new Error(
          `Insufficient stock for "${cartItem.productName}". Available: ${currentStock} ${data.baseUnit || 'units'}, requested: ${cartItem.baseQuantity}.`
        );
      }
    }

    // 2. Decrement stock on storefrontCatalog
    for (let i = 0; i < cartItems.length; i += 1) {
      const cartItem = cartItems[i];
      const snap = catalogSnaps[i];
      const data = snap.data() as StorefrontCatalogItem;
      const currentStock = Number(data.currentStock) || 0;
      const nextStock = Math.max(0, currentStock - cartItem.baseQuantity);

      transaction.update(doc(db, 'shops', shopId, 'storefrontCatalog', cartItem.productId), {
        currentStock: nextStock,
        updatedAt: serverTimestamp(),
      });
    }

    // 3. Create websiteOrder header document
    const orderHeader: Omit<WebsiteOrder, 'id'> = {
      ownerUid: shopId,
      shopId,
      orderNumber,
      customerName: customer.name.trim(),
      customerPhone: customer.phone.trim(),
      customerAddress: customer.address.trim(),
      customerNotes: (customer.notes || '').trim(),
      paymentMethod: 'Cash on Delivery',
      status: 'Pending Confirmation',
      itemCount: cartItems.length,
      totalQuantity,
      subtotal,
      deliveryFee,
      totalAmount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    transaction.set(orderRef, orderHeader);

    // 4. Create items subcollection documents: websiteOrders/{orderId}/items/{itemId}
    for (let i = 0; i < cartItems.length; i += 1) {
      const item = cartItems[i];
      const itemRef = doc(collection(db, 'shops', shopId, 'websiteOrders', orderId, 'items'));
      transaction.set(itemRef, {
        productId: item.productId,
        productName: item.productName,
        unitName: item.unitName,
        conversionFactor: item.conversionFactor,
        quantity: item.quantity,
        baseQuantity: item.baseQuantity,
        unitPrice: item.unitPrice,
        lineTotal: item.quantity * item.unitPrice,
        createdAt: serverTimestamp(),
      });
    }
  });

  return { orderId, orderNumber };
}
