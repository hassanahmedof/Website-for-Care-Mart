import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, FieldValue, type Firestore } from 'firebase-admin/firestore';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Requirement: Require production server configuration without hardcoded fallbacks
const PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
const DATABASE_ID = (process.env.FIREBASE_DATABASE_ID || process.env.VITE_FIREBASE_DATABASE_ID || '').trim();
const API_KEY = (process.env.VITE_FIREBASE_API_KEY || '').trim();
const CONFIGURED_SHOP_ID = (process.env.VITE_PUBLIC_SHOP_ID || '').trim();

if (!PROJECT_ID) {
  throw new Error('Fatal Startup Error: FIREBASE_PROJECT_ID or VITE_FIREBASE_PROJECT_ID environment variable is missing.');
}

if (!DATABASE_ID || DATABASE_ID === '(default)') {
  throw new Error('Fatal Startup Error: FIREBASE_DATABASE_ID or VITE_FIREBASE_DATABASE_ID must be set to a named Firestore database ID (connecting to "(default)" is forbidden).');
}

if (!CONFIGURED_SHOP_ID) {
  throw new Error('Fatal Startup Error: VITE_PUBLIC_SHOP_ID environment variable is missing.');
}

// Initialize Firebase Admin SDK
let adminDb: Firestore | null = null;
try {
  let app: App;
  const existingApps = getApps();
  if (!existingApps.length) {
    app = initializeApp({
      projectId: PROJECT_ID,
    });
  } else {
    app = existingApps[0]!;
  }
  adminDb = getFirestore(app, DATABASE_ID);
} catch (err) {
  console.error('[Server] Fatal Admin SDK initialization error:', err);
}

// In-memory rate limiting: max 5 requests per 60s per IP
const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 5;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const timestamps = rateLimitMap.get(ip) || [];
  const valid = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (valid.length >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  valid.push(now);
  rateLimitMap.set(ip, valid);
  return true;
}

export function resetRateLimitsForTesting() {
  rateLimitMap.clear();
}

interface CheckoutOrderItemInput {
  productId: string;
  unitName: string;
  quantity: number;
}

interface CheckoutCustomerInput {
  name: string;
  phone: string;
  address: string;
  notes?: string;
}

interface CatalogPackagingUnit {
  unitName: string;
  conversionQty: number;
  allowSale: boolean;
  salePrice: number;
}

interface AuthoritativeCatalogItem {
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
  packagingUnits: CatalogPackagingUnit[];
  isActive: boolean;
}

interface AuthoritativeStorefrontMeta {
  deliveryFee: number;
  freeDeliveryThreshold?: number;
  shopName: string;
}

function parseCatalogDocument(docId: string, f: Record<string, any>): AuthoritativeCatalogItem {
  const packagingUnits: CatalogPackagingUnit[] = [];
  if (f.packagingUnits?.arrayValue?.values) {
    for (const v of f.packagingUnits.arrayValue.values) {
      if (v.mapValue?.fields) {
        const pf = v.mapValue.fields;
        packagingUnits.push({
          unitName: String(pf.unitName?.stringValue || '').trim(),
          conversionQty: Math.max(1, Number(pf.conversionQty?.integerValue || pf.conversionQty?.doubleValue || 1)),
          allowSale: Boolean(pf.allowSale?.booleanValue),
          salePrice: Math.max(0, Number(pf.salePrice?.integerValue || pf.salePrice?.doubleValue || 0)),
        });
      }
    }
  }

  return {
    id: docId,
    ownerUid: String(f.ownerUid?.stringValue || '').trim(),
    productId: String(f.productId?.stringValue || docId).trim(),
    name: String(f.name?.stringValue || 'Unnamed Item'),
    category: String(f.category?.stringValue || 'General'),
    brand: String(f.brand?.stringValue || ''),
    salePrice: Math.max(0, Number(f.salePrice?.integerValue || f.salePrice?.doubleValue || 0)),
    currentStock: Math.max(0, Number(f.currentStock?.integerValue || f.currentStock?.doubleValue || 0)),
    unit: String(f.unit?.stringValue || 'Piece'),
    baseUnit: String(f.baseUnit?.stringValue || f.unit?.stringValue || 'Piece'),
    packagingUnits,
    isActive: Boolean(f.isActive?.booleanValue),
  };
}

/**
 * Targeted single-document fetches for only the unique ordered productIds
 * at `shops/{shopId}/storefrontCatalog/{productId}` (no full-collection scan).
 */
async function fetchAuthoritativeCatalogItems(
  shopId: string,
  productIds: string[]
): Promise<Map<string, AuthoritativeCatalogItem>> {
  const catalogMap = new Map<string, AuthoritativeCatalogItem>();
  const uniqueIds = Array.from(new Set(productIds));
  const keyQuery = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';

  await Promise.all(
    uniqueIds.map(async (requestedId) => {
      const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}/storefrontCatalog/${encodeURIComponent(requestedId)}${keyQuery}`;
      const response = await fetch(url);

      if (response.status === 404) {
        return;
      }

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Failed to fetch authoritative catalog item "${requestedId}": ${response.status} ${errText}`);
      }

      const docJson = (await response.json()) as {
        name?: string;
        fields?: Record<string, any>;
      };

      if (!docJson.fields) {
        return;
      }

      const docId = docJson.name ? docJson.name.split('/').pop() || requestedId : requestedId;
      const item = parseCatalogDocument(docId, docJson.fields);

      // Strictly enforce ownerUid and isActive constraints
      if (item.ownerUid === shopId && item.isActive) {
        catalogMap.set(requestedId, item);
        catalogMap.set(item.id, item);
      }
    })
  );

  return catalogMap;
}

/**
 * Authoritatively retrieves storefront meta. Fails if fetch fails (no deliveryFee: 0 fallback).
 */
async function fetchAuthoritativeMeta(shopId: string): Promise<AuthoritativeStorefrontMeta> {
  const keyQuery = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}/storefront/meta${keyQuery}`;
  const response = await fetch(url);
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to fetch storefront metadata: ${response.status} ${errText}`);
  }
  const data = (await response.json()) as { fields?: Record<string, any> };
  const f = data.fields || {};
  return {
    deliveryFee: Math.max(0, Number(f.deliveryFee?.integerValue || f.deliveryFee?.doubleValue || 0)),
    freeDeliveryThreshold: f.freeDeliveryThreshold
      ? Math.max(0, Number(f.freeDeliveryThreshold.integerValue || f.freeDeliveryThreshold.doubleValue || 0))
      : undefined,
    shopName: String(f.shopName?.stringValue || 'CareMart Storefront'),
  };
}

export interface CheckoutAppOptions {
  db?: Firestore | null;
}

export function createCheckoutApp(options?: CheckoutAppOptions) {
  const db = options && 'db' in options ? options.db : adminDb;
  const app = express();

  app.use(express.json({ limit: '64kb' }));

  // Safe health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      uptime: process.uptime(),
      publicConfig: {
        projectId: PROJECT_ID,
        firestoreDatabaseId: DATABASE_ID,
        shopId: CONFIGURED_SHOP_ID,
      },
    });
  });

  // Authoritative Checkout Endpoint
  app.post('/api/checkout', async (req: Request, res: Response): Promise<void> => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const { shopId, idempotencyKey, customer, items } = req.body || {};

    // 1. Rate Limiting for new checkout requests
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({
        error: 'Too many checkout requests. Please wait a minute before trying again.',
      });
      return;
    }

    // 2. Strict shopId validation against configured VITE_PUBLIC_SHOP_ID
    if (!shopId || typeof shopId !== 'string' || shopId !== CONFIGURED_SHOP_ID) {
      res.status(403).json({ error: 'Forbidden: Invalid or unauthorized shop identifier.' });
      return;
    }

    if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.trim().length < 8) {
      res.status(400).json({ error: 'Valid idempotencyKey is required.' });
      return;
    }

    const cust = customer as CheckoutCustomerInput | undefined;
    if (!cust || typeof cust !== 'object') {
      res.status(400).json({ error: 'Customer details are required.' });
      return;
    }

    const name = (cust.name || '').trim();
    const phone = (cust.phone || '').trim();
    const address = (cust.address || '').trim();
    const notes = (cust.notes || '').trim();

    if (name.length < 2 || name.length > 120) {
      res.status(400).json({ error: 'Full name must be between 2 and 120 characters.' });
      return;
    }

    if (!/^[0-9+\-() ]{7,24}$/.test(phone)) {
      res.status(400).json({ error: 'Please enter a valid phone or WhatsApp number (7-24 digits).' });
      return;
    }

    if (address.length < 5 || address.length > 400) {
      res.status(400).json({ error: 'Delivery address must be between 5 and 400 characters.' });
      return;
    }

    if (notes.length > 500) {
      res.status(400).json({ error: 'Order notes cannot exceed 500 characters.' });
      return;
    }

    const cartItems = items as CheckoutOrderItemInput[] | undefined;
    if (!Array.isArray(cartItems) || cartItems.length === 0 || cartItems.length > 50) {
      res.status(400).json({ error: 'Cart must contain between 1 and 50 line items.' });
      return;
    }

    for (const item of cartItems) {
      if (!item.productId || typeof item.productId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(item.productId)) {
        res.status(400).json({ error: 'Each line item must have a valid productId.' });
        return;
      }
      if (!item.unitName || typeof item.unitName !== 'string') {
        res.status(400).json({ error: 'Each line item must specify a unitName.' });
        return;
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000) {
        res.status(400).json({ error: 'Quantity must be a positive integer between 1 and 1000.' });
        return;
      }
    }

    if (!db) {
      res.status(503).json({
        error: 'Service temporarily unavailable: Firestore database connection is not established.',
      });
      return;
    }

    const cleanedIdempotencyKey = idempotencyKey.trim();
    const idempotencyDocRef = db
      .collection('shops')
      .doc(CONFIGURED_SHOP_ID)
      .collection('checkoutIdempotency')
      .doc(cleanedIdempotencyKey);

    try {
      // Execute transaction for persistent idempotency and order persistence
      const result = await db.runTransaction(async (transaction) => {
        // 1. Check if idempotency record already exists
        const idempotencySnap = await transaction.get(idempotencyDocRef);
        if (idempotencySnap.exists) {
          const cachedData = idempotencySnap.data();
          if (cachedData && cachedData.responseBody) {
            return { cached: true, responseBody: cachedData.responseBody };
          }
        }

        // 2. Targeted document fetches for only unique ordered productIds + storefront/meta
        const orderedProductIds = cartItems.map((item) => item.productId);
        const [catalogMap, storefrontMeta] = await Promise.all([
          fetchAuthoritativeCatalogItems(CONFIGURED_SHOP_ID, orderedProductIds),
          fetchAuthoritativeMeta(CONFIGURED_SHOP_ID),
        ]);

        let subtotal = 0;
        let totalQuantity = 0;
        const requestedBaseByProduct = new Map<string, number>();
        const validatedLines: Array<{
          ownerUid: string;
          productId: string;
          productName: string;
          unitName: string;
          conversionFactor: number;
          quantity: number;
          baseQuantity: number;
          unitPrice: number;
          lineTotal: number;
        }> = [];

        for (const cartItem of cartItems) {
          const prod = catalogMap.get(cartItem.productId);
          if (!prod || prod.ownerUid !== CONFIGURED_SHOP_ID || !prod.isActive) {
            throw new Error(`PRODUCT_UNAVAILABLE:${cartItem.productId}`);
          }

          let unitPrice = 0;
          let conversionFactor = 1;

          if (cartItem.unitName === prod.unit) {
            unitPrice = prod.salePrice;
            conversionFactor = 1;
          } else {
            const pkg = prod.packagingUnits.find(
              (u) => u.unitName.toLowerCase() === cartItem.unitName.toLowerCase() && u.allowSale
            );
            if (!pkg) {
              throw new Error(`UNIT_UNAVAILABLE:${cartItem.unitName}:${prod.name}`);
            }
            unitPrice = pkg.salePrice;
            conversionFactor = pkg.conversionQty;
          }

          const baseQtyNeeded = cartItem.quantity * conversionFactor;
          const cumulativeBase = (requestedBaseByProduct.get(prod.id) || 0) + baseQtyNeeded;
          if (cumulativeBase > prod.currentStock) {
            throw new Error(`INSUFFICIENT_STOCK:${prod.name}:${prod.currentStock}:${cumulativeBase}`);
          }
          requestedBaseByProduct.set(prod.id, cumulativeBase);

          const lineTotal = cartItem.quantity * unitPrice;
          subtotal += lineTotal;
          // Calculate totalQuantity using baseQtyNeeded for Shop Management inventory compatibility
          totalQuantity += baseQtyNeeded;

          // Use authoritative catalog productId when available
          const authoritativeProductId = (prod.productId || prod.id || cartItem.productId).trim();

          validatedLines.push({
            ownerUid: CONFIGURED_SHOP_ID,
            productId: authoritativeProductId,
            productName: prod.name,
            unitName: cartItem.unitName,
            conversionFactor,
            quantity: cartItem.quantity,
            baseQuantity: baseQtyNeeded,
            unitPrice,
            lineTotal,
          });
        }

        // Delivery fee recalculation
        let deliveryFee = storefrontMeta.deliveryFee || 0;
        if (
          storefrontMeta.freeDeliveryThreshold &&
          subtotal >= storefrontMeta.freeDeliveryThreshold
        ) {
          deliveryFee = 0;
        }
        const totalAmount = subtotal + deliveryFee;

        // Generate Order Number & ID
        const now = new Date();
        const yy = String(now.getFullYear()).slice(-2);
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        const rand = Math.floor(1000 + Math.random() * 9000);
        const orderNumber = `WEB-${yy}${mm}${dd}-${rand}`;
        const orderId = `ord_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

        const orderHeader = {
          id: orderId,
          ownerUid: CONFIGURED_SHOP_ID,
          shopId: CONFIGURED_SHOP_ID,
          orderNumber,
          customerName: name,
          customerPhone: phone,
          customerAddress: address,
          customerNotes: notes,
          paymentMethod: 'Cash on Delivery',
          status: 'Pending Confirmation',
          itemCount: validatedLines.length,
          totalQuantity,
          subtotal,
          deliveryFee,
          totalAmount,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };

        const orderDocRef = db.collection('shops').doc(CONFIGURED_SHOP_ID).collection('websiteOrders').doc(orderId);
        transaction.set(orderDocRef, orderHeader);

        for (const line of validatedLines) {
          const lineRef = orderDocRef.collection('items').doc();
          transaction.set(lineRef, {
            ...line,
            ownerUid: CONFIGURED_SHOP_ID,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        const successResponse = {
          success: true,
          orderId,
          orderNumber,
          itemCount: validatedLines.length,
          subtotal,
          deliveryFee,
          totalAmount,
        };

        // Save persistent idempotency record within transaction
        transaction.set(idempotencyDocRef, {
          createdAt: FieldValue.serverTimestamp(),
          responseBody: successResponse,
        });

        return { cached: false, responseBody: successResponse };
      });

      res.status(200).json(result.responseBody);
    } catch (err: any) {
      const errMessage = err instanceof Error ? err.message : String(err);
      if (errMessage.startsWith('PRODUCT_UNAVAILABLE:')) {
        const prodId = errMessage.split(':')[1];
        res.status(400).json({ error: `Product "${prodId}" is not currently available for purchase.` });
        return;
      }
      if (errMessage.startsWith('UNIT_UNAVAILABLE:')) {
        const [, unitName, prodName] = errMessage.split(':');
        res.status(400).json({ error: `Unit option "${unitName}" is not available for ${prodName}.` });
        return;
      }
      if (errMessage.startsWith('INSUFFICIENT_STOCK:')) {
        const [, prodName, currentStock] = errMessage.split(':');
        res.status(400).json({ error: `Insufficient stock for "${prodName}". Available: ${currentStock}.` });
        return;
      }
      if (errMessage.includes('Failed to fetch storefront metadata') || errMessage.includes('Failed to fetch authoritative catalog item')) {
        console.error('[Server Checkout] Storefront metadata or catalog unreachable:', err);
        res.status(503).json({
          error: 'Service temporarily unavailable: Unable to verify storefront catalog or pricing metadata.',
        });
        return;
      }

      console.error('[Server Checkout] Critical transaction or database write failure:', err);
      res.status(503).json({
        error: 'Order could not be confirmed at this time due to a database error. Please try again later.',
      });
    }
  });

  return app;
}

async function startServer() {
  const app = createCheckoutApp();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CareMart Storefront Server listening on http://0.0.0.0:${PORT}`);
  });
}

// Start if executed directly
if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  void startServer();
}
