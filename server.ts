import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, FieldValue, type Firestore } from 'firebase-admin/firestore';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Requirement 4: Require production server configuration without hardcoded fallbacks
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
  idempotencyCache.clear();
}

// In-memory idempotency cache: 10 minutes TTL
interface CachedOrderResponse {
  timestamp: number;
  statusCode: number;
  body: Record<string, unknown>;
}
const idempotencyCache = new Map<string, CachedOrderResponse>();
const IDEMPOTENCY_TTL_MS = 10 * 60_000;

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

/**
 * Authoritatively retrieves catalog items from Firestore via REST structuredQuery
 * enforcing isActive == true and ownerUid == shopId constraints.
 */
async function fetchAuthoritativeCatalog(shopId: string): Promise<Map<string, AuthoritativeCatalogItem>> {
  const catalogMap = new Map<string, AuthoritativeCatalogItem>();

  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}:runQuery?key=${API_KEY}`;
  const requestBody = {
    structuredQuery: {
      from: [{ collectionId: 'storefrontCatalog' }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: 'ownerUid' },
                op: 'EQUAL',
                value: { stringValue: shopId },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: 'isActive' },
                op: 'EQUAL',
                value: { booleanValue: true },
              },
            },
          ],
        },
      },
    },
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to query authoritative catalog: ${response.status} ${errText}`);
  }

  const results = (await response.json()) as Array<{
    document?: {
      name: string;
      fields?: Record<string, any>;
    };
  }>;

  for (const entry of results) {
    if (!entry.document || !entry.document.fields) continue;
    const f = entry.document.fields;
    const docPath = entry.document.name;
    const docId = docPath.split('/').pop() || '';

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

    const item: AuthoritativeCatalogItem = {
      id: docId,
      productId: String(f.productId?.stringValue || docId),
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

    catalogMap.set(item.id, item);
    catalogMap.set(item.productId, item);
  }

  return catalogMap;
}

/**
 * Authoritatively retrieves storefront meta
 */
async function fetchAuthoritativeMeta(shopId: string): Promise<AuthoritativeStorefrontMeta> {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}/storefront/meta?key=${API_KEY}`;
  const response = await fetch(url);
  if (!response.ok) {
    return { deliveryFee: 0, shopName: 'CareMart Storefront' };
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

export function createCheckoutApp() {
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

    // 1. Idempotency Key check: Return cached response immediately on replay
    if (idempotencyKey && typeof idempotencyKey === 'string') {
      const cached = idempotencyCache.get(idempotencyKey);
      if (cached && Date.now() - cached.timestamp < IDEMPOTENCY_TTL_MS) {
        res.status(cached.statusCode).json(cached.body);
        return;
      }
    }

    // 2. Rate Limiting for new checkout requests
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({
        error: 'Too many checkout requests. Please wait a minute before trying again.',
      });
      return;
    }

    // 3. Requirement 2: Strict shopId validation against configured VITE_PUBLIC_SHOP_ID
    if (!shopId || typeof shopId !== 'string' || shopId !== CONFIGURED_SHOP_ID) {
      res.status(403).json({ error: 'Forbidden: Invalid or unauthorized shop identifier.' });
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
      if (!item.productId || typeof item.productId !== 'string') {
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

    try {
      // 4. Authoritative Catalog & Stock Recalculation
      const [catalogMap, storefrontMeta] = await Promise.all([
        fetchAuthoritativeCatalog(CONFIGURED_SHOP_ID),
        fetchAuthoritativeMeta(CONFIGURED_SHOP_ID),
      ]);

      let subtotal = 0;
      let totalQuantity = 0;
      const validatedLines: Array<{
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
        if (!prod || !prod.isActive) {
          res.status(400).json({
            error: `Product "${cartItem.productId}" is not currently available for purchase.`,
          });
          return;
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
            res.status(400).json({
              error: `Unit option "${cartItem.unitName}" is not available for ${prod.name}.`,
            });
            return;
          }
          unitPrice = pkg.salePrice;
          conversionFactor = pkg.conversionQty;
        }

        const baseQtyNeeded = cartItem.quantity * conversionFactor;
        if (baseQtyNeeded > prod.currentStock) {
          res.status(400).json({
            error: `Insufficient stock for "${prod.name}". Available: ${prod.currentStock} ${prod.baseUnit || prod.unit}, requested: ${baseQtyNeeded}.`,
          });
          return;
        }

        const lineTotal = cartItem.quantity * unitPrice;
        subtotal += lineTotal;
        totalQuantity += cartItem.quantity;

        validatedLines.push({
          productId: prod.id,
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

      // 5. Generate unique Order Number & ID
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
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // 6. Requirements 1 & 5: Strict persistence verification & HTTP 503 on write failure (no preview ledger fallback)
      if (!adminDb) {
        res.status(503).json({
          error: 'Service temporarily unavailable: Firestore database connection is not established.',
        });
        return;
      }

      try {
        const batch = adminDb.batch();
        const orderDocRef = adminDb.collection('shops').doc(CONFIGURED_SHOP_ID).collection('websiteOrders').doc(orderId);
        batch.set(orderDocRef, {
          ...orderHeader,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        for (const line of validatedLines) {
          const lineRef = orderDocRef.collection('items').doc();
          batch.set(lineRef, {
            ...line,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        await batch.commit();
      } catch (dbErr: any) {
        console.error('[Server Checkout] Critical Firestore batch write failure:', dbErr);
        res.status(503).json({
          error: 'Order could not be confirmed at this time due to a database error. Please try again later.',
        });
        return;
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

      // Cache for idempotency
      if (idempotencyKey && typeof idempotencyKey === 'string') {
        idempotencyCache.set(idempotencyKey, {
          timestamp: Date.now(),
          statusCode: 200,
          body: successResponse,
        });
      }

      res.status(200).json(successResponse);
    } catch (err) {
      console.error('[Server Checkout] Error processing order:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'An unexpected error occurred while placing your order.',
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
