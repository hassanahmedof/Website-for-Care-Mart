import express, { type Request, type Response } from 'express';
import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import {
  buildCanonicalCheckoutPayload,
  compareCanonicalValidatedLines,
  normalizeCheckoutUnitName,
  type CanonicalValidatedOrderLine,
} from './src/lib/checkoutFingerprint.ts';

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

// In-memory rate limiting: max 5 requests per 60s per IP (bounded size + expired-entry cleanup)
const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 5;
const RATE_LIMIT_MAX_ENTRIES = 10_000;
let lastRateLimitCleanupAt = 0;

function pruneExpiredRateLimits(now: number): void {
  for (const [key, timestamps] of rateLimitMap.entries()) {
    const valid = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    if (valid.length === 0) {
      rateLimitMap.delete(key);
    } else if (valid.length !== timestamps.length) {
      rateLimitMap.set(key, valid);
    }
  }
  lastRateLimitCleanupAt = now;
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  if (
    now - lastRateLimitCleanupAt >= RATE_LIMIT_WINDOW_MS ||
    rateLimitMap.size >= RATE_LIMIT_MAX_ENTRIES
  ) {
    pruneExpiredRateLimits(now);
  }

  const timestamps = rateLimitMap.get(ip) || [];
  const valid = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (valid.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitMap.set(ip, valid);
    return false;
  }

  if (!rateLimitMap.has(ip) && rateLimitMap.size >= RATE_LIMIT_MAX_ENTRIES) {
    const oldestKey = rateLimitMap.keys().next().value;
    if (oldestKey !== undefined) {
      rateLimitMap.delete(oldestKey);
    }
  }

  valid.push(now);
  rateLimitMap.set(ip, valid);
  return true;
}

export function resetRateLimitsForTesting() {
  rateLimitMap.clear();
  lastRateLimitCleanupAt = 0;
}

export interface CheckoutSuccessResponse {
  success: true;
  orderId: string;
  orderNumber: string;
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
}

// Bounded in-memory idempotency cache + in-flight coalescing
// Combined with deterministic orderId + `currentDocument: { exists: false }` on commit
const MAX_IDEMPOTENCY_CACHE_SIZE = 2000;

interface CachedIdempotencyEntry {
  requestFingerprint: string;
  validatedFingerprint: string;
  response: CheckoutSuccessResponse;
}

interface InFlightIdempotencyEntry {
  requestFingerprint: string;
  promise: Promise<{ status: number; body: CheckoutSuccessResponse | { error: string } }>;
}

const idempotencyResponseCache = new Map<string, CachedIdempotencyEntry>();
const inFlightIdempotencyMap = new Map<string, InFlightIdempotencyEntry>();

function computePayloadFingerprint(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function setCachedIdempotencyResponse(key: string, entry: CachedIdempotencyEntry) {
  if (idempotencyResponseCache.size >= MAX_IDEMPOTENCY_CACHE_SIZE) {
    const oldestKey = idempotencyResponseCache.keys().next().value;
    if (oldestKey !== undefined) {
      idempotencyResponseCache.delete(oldestKey);
    }
  }
  idempotencyResponseCache.set(key, entry);
}

export function resetIdempotencyCacheForTesting() {
  idempotencyResponseCache.clear();
  inFlightIdempotencyMap.clear();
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
  isDefaultSale?: boolean;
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
  image: string;
  isActive: boolean;
}

interface AuthoritativeStorefrontMeta {
  ownerUid: string;
  shopName: string;
  phone: string;
  address: string;
  currency: 'PKR';
  deliveryFee: number;
  freeDeliveryThreshold?: number;
}

export interface PublicCatalogSnapshotResponse {
  shopId: string;
  meta: AuthoritativeStorefrontMeta | null;
  items: AuthoritativeCatalogItem[];
  fetchedAt: string;
}

const CATALOG_CACHE_TTL_MS = 300_000;
const CATALOG_QUOTA_BACKOFF_MS = 5 * 60_000;

let cachedCatalogEntry: {
  expiresAt: number;
  data: PublicCatalogSnapshotResponse;
} | null = null;
let lastGoodCatalogEntry: PublicCatalogSnapshotResponse | null = null;
let catalogQuotaBackoffUntil = 0;
let inFlightCatalogPromise: Promise<PublicCatalogSnapshotResponse> | null = null;

class FirestoreQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FirestoreQuotaExceededError';
  }
}

function isQuotaExceededResponse(status: number, bodyText: string): boolean {
  return (
    status === 429 ||
    bodyText.includes('RESOURCE_EXHAUSTED') ||
    bodyText.includes('Quota limit exceeded') ||
    bodyText.includes('Quota exceeded')
  );
}

export function resetCatalogCacheForTesting() {
  cachedCatalogEntry = null;
  lastGoodCatalogEntry = null;
  catalogQuotaBackoffUntil = 0;
  inFlightCatalogPromise = null;
}

interface ValidatedOrderLine {
  ownerUid: string;
  shopId: string;
  productId: string;
  productName: string;
  unitName: string;
  conversionFactor: number;
  quantity: number;
  baseQuantity: number;
  unitPrice: number;
  lineTotal: number;
}

type FirestoreRestValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean };

export function roundMoneyUp(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.max(0, Math.ceil(value - 1e-9));
}

function toFirestoreString(val: string): FirestoreRestValue {
  return { stringValue: val };
}

function toFirestoreNumber(val: number): FirestoreRestValue {
  if (Number.isInteger(val)) {
    return { integerValue: String(val) };
  }
  return { doubleValue: val };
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
          isDefaultSale: Boolean(pf.isDefaultSale?.booleanValue),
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
    image: String(f.image?.stringValue || ''),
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
        if (isQuotaExceededResponse(response.status, errText)) {
          throw new FirestoreQuotaExceededError('Daily Firestore read quota exceeded.');
        }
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

function parseMetaFields(shopId: string, f: Record<string, any>): AuthoritativeStorefrontMeta {
  return {
    ownerUid: String(f.ownerUid?.stringValue || shopId).trim(),
    shopName: String(f.shopName?.stringValue || 'CareMart Storefront'),
    phone: String(f.phone?.stringValue || ''),
    address: String(f.address?.stringValue || ''),
    currency: 'PKR',
    deliveryFee: Math.max(0, Number(f.deliveryFee?.integerValue || f.deliveryFee?.doubleValue || 0)),
    freeDeliveryThreshold: f.freeDeliveryThreshold
      ? Math.max(0, Number(f.freeDeliveryThreshold.integerValue || f.freeDeliveryThreshold.doubleValue || 0))
      : undefined,
  };
}

/**
 * Authoritatively retrieves storefront meta for checkout. Fails if fetch fails (no deliveryFee: 0 fallback).
 */
async function fetchAuthoritativeMeta(shopId: string): Promise<AuthoritativeStorefrontMeta> {
  const keyQuery = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}/storefront/meta${keyQuery}`;
  const response = await fetch(url);
  if (!response.ok) {
    const errText = await response.text();
    if (isQuotaExceededResponse(response.status, errText)) {
      throw new FirestoreQuotaExceededError('Daily Firestore read quota exceeded.');
    }
    throw new Error(`Failed to fetch storefront metadata: ${response.status} ${errText}`);
  }
  const data = (await response.json()) as { fields?: Record<string, any> };
  return parseMetaFields(shopId, data.fields || {});
}

/**
 * Retrieves public storefront metadata for the cached catalog endpoint (returns null if not yet created).
 */
async function fetchPublicMeta(shopId: string): Promise<AuthoritativeStorefrontMeta | null> {
  const keyQuery = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}/storefront/meta${keyQuery}`;
  const response = await fetch(url);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const errText = await response.text();
    if (isQuotaExceededResponse(response.status, errText)) {
      throw new FirestoreQuotaExceededError('Daily Firestore read quota exceeded.');
    }
    throw new Error(`Failed to fetch public storefront metadata: ${response.status} ${errText}`);
  }
  const data = (await response.json()) as { fields?: Record<string, any> };
  if (!data.fields) {
    return null;
  }
  return parseMetaFields(shopId, data.fields);
}

/**
 * Queries active public storefront catalog documents (`ownerUid == shopId && isActive == true`).
 */
async function fetchActivePublicCatalogItems(shopId: string): Promise<AuthoritativeCatalogItem[]> {
  const keyQuery = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}:runQuery${keyQuery}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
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
        limit: 500,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    if (isQuotaExceededResponse(response.status, errText)) {
      throw new FirestoreQuotaExceededError('Daily Firestore read quota exceeded.');
    }
    throw new Error(`Failed to fetch public storefront catalog: ${response.status} ${errText}`);
  }

  const rows = (await response.json()) as Array<{
    document?: { name?: string; fields?: Record<string, any> };
  }>;

  if (!Array.isArray(rows)) {
    return [];
  }

  const items: AuthoritativeCatalogItem[] = [];
  for (const row of rows) {
    if (!row.document?.fields) continue;
    const docId = row.document.name ? row.document.name.split('/').pop() || '' : '';
    if (!docId) continue;
    const parsed = parseCatalogDocument(docId, row.document.fields);
    if (parsed.ownerUid === shopId && parsed.isActive) {
      items.push(parsed);
    }
  }

  return items;
}

/**
 * Returns the cached public catalog + metadata (60s TTL) with in-flight request deduplication
 * so concurrent visitors trigger at most 1 Firestore read cycle. During a 429 quota backoff,
 * serves the last known good snapshot if available instead of hammering Firestore.
 */
async function getCachedPublicCatalog(): Promise<{
  snapshot: PublicCatalogSnapshotResponse;
  staleReason?: 'quota-exceeded';
}> {
  const now = Date.now();
  if (cachedCatalogEntry && cachedCatalogEntry.expiresAt > now) {
    return { snapshot: cachedCatalogEntry.data };
  }

  if (now < catalogQuotaBackoffUntil) {
    if (lastGoodCatalogEntry) {
      return { snapshot: lastGoodCatalogEntry, staleReason: 'quota-exceeded' };
    }
    throw new FirestoreQuotaExceededError('Daily Firestore read quota exceeded.');
  }

  if (inFlightCatalogPromise) {
    const snapshot = await inFlightCatalogPromise;
    return { snapshot };
  }

  inFlightCatalogPromise = (async () => {
    const [meta, items] = await Promise.all([
      fetchPublicMeta(CONFIGURED_SHOP_ID),
      fetchActivePublicCatalogItems(CONFIGURED_SHOP_ID),
    ]);

    const snapshot: PublicCatalogSnapshotResponse = {
      shopId: CONFIGURED_SHOP_ID,
      meta,
      items,
      fetchedAt: new Date().toISOString(),
    };

    cachedCatalogEntry = {
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
      data: snapshot,
    };
    lastGoodCatalogEntry = snapshot;
    catalogQuotaBackoffUntil = 0;

    return snapshot;
  })();

  try {
    const snapshot = await inFlightCatalogPromise;
    return { snapshot };
  } catch (err) {
    if (err instanceof FirestoreQuotaExceededError) {
      catalogQuotaBackoffUntil = Date.now() + CATALOG_QUOTA_BACKOFF_MS;
      if (lastGoodCatalogEntry) {
        return { snapshot: lastGoodCatalogEntry, staleReason: 'quota-exceeded' };
      }
    }
    throw err;
  } finally {
    inFlightCatalogPromise = null;
  }
}

class OrderAlreadyExistsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderAlreadyExistsError';
  }
}

/**
 * Atomically writes `shops/{shopId}/websiteOrders/{orderId}` and
 * `shops/{shopId}/websiteOrders/{orderId}/items/{itemId}` in a single Firestore
 * REST API `documents:commit` batch using the project's public Firebase API key
 * (enforced by Shop-Management-System's Firestore security rules, no Admin SDK required).
 */
async function commitOrderViaFirestoreRest(params: {
  shopId: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerNotes: string;
  totalQuantity: number;
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  validatedLines: ValidatedOrderLine[];
}): Promise<void> {
  if (!API_KEY) {
    throw new Error('Firebase API key (VITE_FIREBASE_API_KEY) is missing.');
  }

  const commitUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents:commit?key=${encodeURIComponent(API_KEY)}`;
  const orderDocName = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${params.shopId}/websiteOrders/${params.orderId}`;

  const writes = [
    {
      update: {
        name: orderDocName,
        fields: {
          ownerUid: toFirestoreString(params.shopId),
          shopId: toFirestoreString(params.shopId),
          orderNumber: toFirestoreString(params.orderNumber),
          customerName: toFirestoreString(params.customerName),
          customerPhone: toFirestoreString(params.customerPhone),
          customerAddress: toFirestoreString(params.customerAddress),
          customerNotes: toFirestoreString(params.customerNotes),
          paymentMethod: toFirestoreString('Cash on Delivery'),
          status: toFirestoreString('Pending Confirmation'),
          itemCount: toFirestoreNumber(params.validatedLines.length),
          totalQuantity: toFirestoreNumber(params.totalQuantity),
          subtotal: toFirestoreNumber(params.subtotal),
          deliveryFee: toFirestoreNumber(params.deliveryFee),
          totalAmount: toFirestoreNumber(params.totalAmount),
        },
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
      currentDocument: { exists: false },
    },
    ...params.validatedLines.map((line, index) => ({
      update: {
        name: `${orderDocName}/items/${params.orderId}_item_${index}`,
        fields: {
          ownerUid: toFirestoreString(params.shopId),
          shopId: toFirestoreString(params.shopId),
          orderId: toFirestoreString(params.orderId),
          productId: toFirestoreString(line.productId),
          productName: toFirestoreString(line.productName),
          unitName: toFirestoreString(line.unitName),
          conversionFactor: toFirestoreNumber(line.conversionFactor),
          quantity: toFirestoreNumber(line.quantity),
          baseQuantity: toFirestoreNumber(line.baseQuantity),
          unitPrice: toFirestoreNumber(line.unitPrice),
          lineTotal: toFirestoreNumber(line.lineTotal),
        },
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      ],
      currentDocument: { exists: false },
    })),
  ];

  const response = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });

  if (!response.ok) {
    const rawErrText = await response.text();
    const compactErrText = rawErrText.replace(/\s+/g, ' ').trim();
    if (response.status === 409 || compactErrText.includes('ALREADY_EXISTS')) {
      throw new OrderAlreadyExistsError('Order with this idempotency key already exists.');
    }
    throw new Error(`Firestore REST commit failed (${response.status}): ${compactErrText}`);
  }
}

function readFirestoreFieldNumber(field: any): number {
  if (!field || typeof field !== 'object') return NaN;
  if (field.integerValue !== undefined && field.integerValue !== '') {
    return Number(field.integerValue);
  }
  if (field.doubleValue !== undefined && field.doubleValue !== '') {
    return Number(field.doubleValue);
  }
  return NaN;
}

/**
 * Performs one targeted read of an existing order document when a commit
 * hits ALREADY_EXISTS (e.g. retry after server restart or lost response).
 */
async function fetchExistingWebsiteOrder(
  shopId: string,
  orderId: string
): Promise<Record<string, any> | null> {
  const keyQuery = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}/websiteOrders/${encodeURIComponent(orderId)}${keyQuery}`;
  const response = await fetch(url);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const errText = await response.text();
    if (isQuotaExceededResponse(response.status, errText)) {
      throw new FirestoreQuotaExceededError('Daily Firestore read quota exceeded.');
    }
    return null;
  }
  const docJson = (await response.json()) as { fields?: Record<string, any> };
  return docJson.fields || null;
}

/**
 * Performs targeted reads of each expected order item document when recovering
 * an existing order after ALREADY_EXISTS. Returns null if any item document is missing.
 */
async function fetchExistingWebsiteOrderItems(
  shopId: string,
  orderId: string,
  expectedItemCount: number
): Promise<Array<Record<string, any>> | null> {
  if (!Number.isInteger(expectedItemCount) || expectedItemCount < 1) {
    return null;
  }
  const keyQuery = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const indices = Array.from({ length: expectedItemCount }, (_, idx) => idx);

  const itemDocs = await Promise.all(
    indices.map(async (index) => {
      const itemDocId = `${orderId}_item_${index}`;
      const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/shops/${shopId}/websiteOrders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemDocId)}${keyQuery}`;
      const response = await fetch(url);
      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        const errText = await response.text();
        if (isQuotaExceededResponse(response.status, errText)) {
          throw new FirestoreQuotaExceededError('Daily Firestore read quota exceeded.');
        }
        return null;
      }
      const docJson = (await response.json()) as { fields?: Record<string, any> };
      return docJson.fields || null;
    })
  );

  if (itemDocs.some((fields) => !fields)) {
    return null;
  }
  return itemDocs as Array<Record<string, any>>;
}

export function createCheckoutApp() {
  const app = express();
  // Read real client IP behind single Firebase Hosting / Cloud Run reverse proxy so customers do not share one rate-limit bucket
  app.set('trust proxy', 1);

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

  // Cached public catalog & storefront metadata endpoint (60s TTL + in-flight deduplication)
  app.get('/api/catalog', async (_req: Request, res: Response): Promise<void> => {
    try {
      const { snapshot, staleReason } = await getCachedPublicCatalog();
      res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
      if (staleReason) {
        res.set('X-Catalog-Stale', staleReason);
      }
      res.status(200).json(snapshot);
    } catch (err) {
      if (err instanceof FirestoreQuotaExceededError) {
        const retryAfterSec = Math.max(
          1,
          Math.ceil((catalogQuotaBackoffUntil - Date.now()) / 1000)
        );
        res.set('Cache-Control', 'no-store');
        res.set('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error:
            'Daily database read quota exceeded. Quota resets daily at midnight Pacific. Please try again later.',
        });
        return;
      }
      console.error('[Server Catalog] Failed to load public storefront catalog:', err);
      res.set('Cache-Control', 'no-store');
      res.status(503).json({
        error: 'Unable to load storefront catalog at this time. Please try again shortly.',
      });
    }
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
    if (!cust || typeof cust !== 'object' || Array.isArray(cust) ||
      typeof cust.name !== 'string' || typeof cust.phone !== 'string' ||
      typeof cust.address !== 'string' ||
      (cust.notes !== undefined && typeof cust.notes !== 'string')) {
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

    const phoneDigits = phone.replace(/\D/g, '');
    if (!/^[0-9+\-() ]{7,24}$/.test(phone) || phoneDigits.length < 11 || phoneDigits.length > 15) {
      res.status(400).json({ error: 'Please enter a valid phone or WhatsApp number (11-15 digits).' });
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
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.productId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(item.productId)) {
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

    const cleanedIdempotencyKey = idempotencyKey.trim();
    const cacheKey = `${CONFIGURED_SHOP_ID}:${cleanedIdempotencyKey}`;
    const canonicalRequestPayload = buildCanonicalCheckoutPayload({
      shopId: CONFIGURED_SHOP_ID,
      customer: { name, phone, address, notes },
      items: cartItems,
    });
    const requestFingerprint = computePayloadFingerprint(canonicalRequestPayload);

    // Return cached response for duplicate clicks only if the normalized payload matches
    const cachedEntry = idempotencyResponseCache.get(cacheKey);
    if (cachedEntry) {
      if (cachedEntry.requestFingerprint !== requestFingerprint) {
        res.status(409).json({
          error: 'This idempotency key has already been used with a different checkout payload.',
        });
        return;
      }
      res.status(200).json(cachedEntry.response);
      return;
    }

    // Coalesce concurrent requests with the same idempotencyKey only if normalized payload matches
    const existingInFlight = inFlightIdempotencyMap.get(cacheKey);
    if (existingInFlight) {
      if (existingInFlight.requestFingerprint !== requestFingerprint) {
        res.status(409).json({
          error: 'This idempotency key is already in use for a different checkout payload.',
        });
        return;
      }
      const result = await existingInFlight.promise;
      res.status(result.status).json(result.body);
      return;
    }

    const executionPromise = (async (): Promise<{
      status: number;
      body: CheckoutSuccessResponse | { error: string };
    }> => {
      try {
        // 1. Targeted document fetches for only unique ordered productIds + storefront/meta
        const orderedProductIds = cartItems.map((item) => item.productId);
        const [catalogMap, storefrontMeta] = await Promise.all([
          fetchAuthoritativeCatalogItems(CONFIGURED_SHOP_ID, orderedProductIds),
          fetchAuthoritativeMeta(CONFIGURED_SHOP_ID),
        ]);

        let subtotal = 0;
        let totalQuantity = 0;
        const requestedBaseByProduct = new Map<string, number>();
        const validatedLines: ValidatedOrderLine[] = [];

        for (const cartItem of cartItems) {
          const prod = catalogMap.get(cartItem.productId);
          if (!prod || prod.ownerUid !== CONFIGURED_SHOP_ID || !prod.isActive) {
            throw new Error(`PRODUCT_UNAVAILABLE:${cartItem.productId}`);
          }

          let unitPrice = 0;
          let conversionFactor = 1;

          if (cartItem.unitName === prod.unit) {
            unitPrice = roundMoneyUp(prod.salePrice);
            conversionFactor = 1;
          } else {
            const pkg = prod.packagingUnits.find(
              (u) => u.unitName.toLowerCase() === cartItem.unitName.toLowerCase() && u.allowSale
            );
            if (!pkg) {
              throw new Error(`UNIT_UNAVAILABLE:${cartItem.unitName}:${prod.name}`);
            }
            unitPrice = roundMoneyUp(pkg.salePrice);
            conversionFactor = pkg.conversionQty;
          }

          const baseQtyNeeded = cartItem.quantity * conversionFactor;
          const cumulativeBase = (requestedBaseByProduct.get(prod.id) || 0) + baseQtyNeeded;
          if (cumulativeBase > prod.currentStock) {
            throw new Error(`INSUFFICIENT_STOCK:${prod.name}:${prod.currentStock}:${cumulativeBase}`);
          }
          requestedBaseByProduct.set(prod.id, cumulativeBase);

          const lineTotal = roundMoneyUp(cartItem.quantity * unitPrice);
          subtotal += lineTotal;
          // Calculate totalQuantity using baseQtyNeeded for Shop Management inventory compatibility
          totalQuantity += baseQtyNeeded;

          // Use authoritative catalog productId when available
          const authoritativeProductId = (prod.productId || prod.id || cartItem.productId).trim();
          const safeProductName = (prod.name || 'Unnamed Item').trim().slice(0, 180) || 'Unnamed Item';
          const safeUnitName = normalizeCheckoutUnitName(cartItem.unitName);

          validatedLines.push({
            ownerUid: CONFIGURED_SHOP_ID,
            shopId: CONFIGURED_SHOP_ID,
            productId: authoritativeProductId,
            productName: safeProductName,
            unitName: safeUnitName,
            conversionFactor,
            quantity: cartItem.quantity,
            baseQuantity: baseQtyNeeded,
            unitPrice,
            lineTotal,
          });
        }

        // Delivery fee recalculation (whole integer PKR to satisfy isWholeMoney)
        let deliveryFee = Math.max(0, Math.round(storefrontMeta.deliveryFee || 0));
        if (
          storefrontMeta.freeDeliveryThreshold &&
          subtotal >= storefrontMeta.freeDeliveryThreshold
        ) {
          deliveryFee = 0;
        }
        const totalAmount = subtotal + deliveryFee;

        const canonicalValidatedLines: CanonicalValidatedOrderLine[] = validatedLines
          .map((line) => ({
            productId: line.productId,
            unitName: line.unitName,
            conversionFactor: line.conversionFactor,
            quantity: line.quantity,
            baseQuantity: line.baseQuantity,
            unitPrice: line.unitPrice,
            lineTotal: line.lineTotal,
          }))
          .sort(compareCanonicalValidatedLines);

        const validatedFingerprint = computePayloadFingerprint({
          shopId: CONFIGURED_SHOP_ID,
          customer: canonicalRequestPayload.customer,
          itemCount: validatedLines.length,
          totalQuantity,
          subtotal,
          deliveryFee,
          totalAmount,
          lines: canonicalValidatedLines,
        });

        // Deterministic orderId derived from idempotencyKey so duplicate requests
        // cannot create duplicate order documents even across server restarts
        const idempotencyHash = crypto
          .createHash('sha256')
          .update(cacheKey)
          .digest('hex')
          .slice(0, 24);
        const orderId = `ord_${idempotencyHash}`;

        const now = new Date();
        const yy = String(now.getFullYear()).slice(-2);
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        const rand = Math.floor(1000 + Math.random() * 9000);
        const orderNumber = `WEB-${yy}${mm}${dd}-${rand}`;

        try {
          await commitOrderViaFirestoreRest({
            shopId: CONFIGURED_SHOP_ID,
            orderId,
            orderNumber,
            customerName: name,
            customerPhone: phone,
            customerAddress: address,
            customerNotes: notes,
            totalQuantity,
            subtotal,
            deliveryFee,
            totalAmount,
            validatedLines,
          });
        } catch (commitErr) {
          if (commitErr instanceof OrderAlreadyExistsError) {
            const existingFields = await fetchExistingWebsiteOrder(CONFIGURED_SHOP_ID, orderId);
            if (existingFields) {
              const storedOrderNumber = String(existingFields.orderNumber?.stringValue || '').trim();
              const storedItemCount = readFirestoreFieldNumber(existingFields.itemCount);
              const storedTotalQuantity = readFirestoreFieldNumber(existingFields.totalQuantity);
              const storedSubtotal = readFirestoreFieldNumber(existingFields.subtotal);
              const storedDeliveryFee = readFirestoreFieldNumber(existingFields.deliveryFee);
              const storedTotalAmount = readFirestoreFieldNumber(existingFields.totalAmount);

              const headerMatches =
                storedOrderNumber.length > 0 &&
                existingFields.ownerUid?.stringValue === CONFIGURED_SHOP_ID &&
                existingFields.shopId?.stringValue === CONFIGURED_SHOP_ID &&
                existingFields.customerName?.stringValue === name &&
                existingFields.customerPhone?.stringValue === phone &&
                existingFields.customerAddress?.stringValue === address &&
                String(existingFields.customerNotes?.stringValue || '') === notes &&
                storedItemCount === validatedLines.length &&
                storedTotalQuantity === totalQuantity &&
                storedSubtotal === subtotal &&
                storedDeliveryFee === deliveryFee &&
                storedTotalAmount === totalAmount;

              if (headerMatches) {
                const existingItemDocs = await fetchExistingWebsiteOrderItems(
                  CONFIGURED_SHOP_ID,
                  orderId,
                  validatedLines.length
                );

                if (existingItemDocs && existingItemDocs.length === validatedLines.length) {
                  const allOwnershipValid = existingItemDocs.every(
                    (itemFields) =>
                      itemFields.ownerUid?.stringValue === CONFIGURED_SHOP_ID &&
                      itemFields.shopId?.stringValue === CONFIGURED_SHOP_ID &&
                      itemFields.orderId?.stringValue === orderId
                  );

                  if (allOwnershipValid) {
                    const storedCanonicalLines: CanonicalValidatedOrderLine[] = existingItemDocs
                      .map((itemFields) => ({
                        productId: String(itemFields.productId?.stringValue || '').trim(),
                        unitName: normalizeCheckoutUnitName(String(itemFields.unitName?.stringValue || '')),
                        conversionFactor: readFirestoreFieldNumber(itemFields.conversionFactor),
                        quantity: readFirestoreFieldNumber(itemFields.quantity),
                        baseQuantity: readFirestoreFieldNumber(itemFields.baseQuantity),
                        unitPrice: readFirestoreFieldNumber(itemFields.unitPrice),
                        lineTotal: readFirestoreFieldNumber(itemFields.lineTotal),
                      }))
                      .sort(compareCanonicalValidatedLines);

                    const itemsMatch =
                      storedCanonicalLines.length === canonicalValidatedLines.length &&
                      storedCanonicalLines.every((storedLine, index) => {
                        const expectedLine = canonicalValidatedLines[index];
                        return (
                          storedLine.productId === expectedLine.productId &&
                          storedLine.unitName === expectedLine.unitName &&
                          storedLine.conversionFactor === expectedLine.conversionFactor &&
                          storedLine.quantity === expectedLine.quantity &&
                          storedLine.baseQuantity === expectedLine.baseQuantity &&
                          storedLine.unitPrice === expectedLine.unitPrice &&
                          storedLine.lineTotal === expectedLine.lineTotal
                        );
                      });

                    if (itemsMatch) {
                      const storedValidatedFingerprint = computePayloadFingerprint({
                        shopId: existingFields.shopId?.stringValue,
                        customer: {
                          name: existingFields.customerName?.stringValue || '',
                          phone: existingFields.customerPhone?.stringValue || '',
                          address: existingFields.customerAddress?.stringValue || '',
                          notes: String(existingFields.customerNotes?.stringValue || ''),
                        },
                        itemCount: storedItemCount,
                        totalQuantity: storedTotalQuantity,
                        subtotal: storedSubtotal,
                        deliveryFee: storedDeliveryFee,
                        totalAmount: storedTotalAmount,
                        lines: storedCanonicalLines,
                      });

                      if (storedValidatedFingerprint === validatedFingerprint) {
                        const existingResponse: CheckoutSuccessResponse = {
                          success: true,
                          orderId,
                          orderNumber: storedOrderNumber,
                          itemCount: storedItemCount,
                          subtotal: storedSubtotal,
                          deliveryFee: storedDeliveryFee,
                          totalAmount: storedTotalAmount,
                        };
                        setCachedIdempotencyResponse(cacheKey, {
                          requestFingerprint,
                          validatedFingerprint,
                          response: existingResponse,
                        });
                        return { status: 200, body: existingResponse };
                      }
                    }
                  }
                }
              }
            }
          }
          throw commitErr;
        }

        const successResponse: CheckoutSuccessResponse = {
          success: true,
          orderId,
          orderNumber,
          itemCount: validatedLines.length,
          subtotal,
          deliveryFee,
          totalAmount,
        };

        setCachedIdempotencyResponse(cacheKey, {
          requestFingerprint,
          validatedFingerprint,
          response: successResponse,
        });

        return { status: 200, body: successResponse };
      } catch (err: any) {
        if (err instanceof OrderAlreadyExistsError) {
          return {
            status: 409,
            body: { error: 'This order has already been submitted. Please refresh to place a new order.' },
          };
        }

        if (err instanceof FirestoreQuotaExceededError) {
          return {
            status: 429,
            body: {
              error:
                'Daily database read quota exceeded. Quota resets daily at midnight Pacific. Please try again later.',
            },
          };
        }

        const errMessage = err instanceof Error ? err.message : String(err);
        if (errMessage.startsWith('PRODUCT_UNAVAILABLE:')) {
          const prodId = errMessage.split(':')[1];
          return {
            status: 400,
            body: { error: `Product "${prodId}" is not currently available for purchase.` },
          };
        }
        if (errMessage.startsWith('UNIT_UNAVAILABLE:')) {
          const [, unitName, prodName] = errMessage.split(':');
          return {
            status: 400,
            body: { error: `Unit option "${unitName}" is not available for ${prodName}.` },
          };
        }
        if (errMessage.startsWith('INSUFFICIENT_STOCK:')) {
          const [, prodName, currentStock] = errMessage.split(':');
          return {
            status: 400,
            body: { error: `Insufficient stock for "${prodName}". Available: ${currentStock}.` },
          };
        }
        if (
          errMessage.includes('Failed to fetch storefront metadata') ||
          errMessage.includes('Failed to fetch authoritative catalog item')
        ) {
          console.error('[Server Checkout] Storefront metadata or catalog unreachable:', err);
          return {
            status: 503,
            body: {
              error: 'Service temporarily unavailable: Unable to verify storefront catalog or pricing metadata.',
            },
          };
        }

        console.error('[Server Checkout] Critical Firestore REST write failure:', err);
        return {
          status: 503,
          body: {
            error: 'Order could not be confirmed at this time due to a database error. Please try again later.',
          },
        };
      }
    })();

    inFlightIdempotencyMap.set(cacheKey, {
      requestFingerprint,
      promise: executionPromise,
    });
    try {
      const result = await executionPromise;
      res.status(result.status).json(result.body);
    } finally {
      inFlightIdempotencyMap.delete(cacheKey);
    }
  });

  return app;
}

async function startServer() {
  const app = createCheckoutApp();

  if (!IS_PROD) {
    const httpServer = http.createServer(app);
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`CareMart Storefront Server listening on http://0.0.0.0:${PORT}`);
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`CareMart Storefront Server listening on http://0.0.0.0:${PORT}`);
    });
  }
}

// Start if executed directly
if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  void startServer();
}
