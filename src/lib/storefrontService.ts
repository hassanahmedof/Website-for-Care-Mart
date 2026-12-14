import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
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
    const setupDocRef = doc(db, 'appState', 'ownerSetup');
    const setupSnap = await getDoc(setupDocRef);
    if (setupSnap.exists()) {
      const data = setupSnap.data();
      if (data && typeof data.ownerUid === 'string' && data.ownerUid) {
        return data.ownerUid;
      }
    }
  } catch (err) {
    console.warn('Could not read appState/ownerSetup:', err);
  }

  try {
    const setupSnap2 = await getDoc(doc(db, 'appState', 'setupState'));
    if (setupSnap2.exists()) {
      const data = setupSnap2.data();
      if (data && typeof data.ownerUid === 'string' && data.ownerUid) {
        return data.ownerUid;
      }
    }
  } catch {
    // ignore
  }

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
      console.error('StorefrontMeta snapshot error:', err);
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
  const q = query(catalogRef, where('ownerUid', '==', shopId), where('isActive', '==', true));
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
      console.error('StorefrontCatalog snapshot error:', err);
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

  const batch = writeBatch(db);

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

  batch.set(orderRef, orderHeader);

  for (const item of cartItems) {
    const itemRef = doc(collection(db, 'shops', shopId, 'websiteOrders', orderId, 'items'));
    batch.set(itemRef, {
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

  await batch.commit();

  return { orderId, orderNumber };
}
