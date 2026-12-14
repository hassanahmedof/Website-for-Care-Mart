import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createCheckoutApp, resetRateLimitsForTesting } from '../../server';
import http from 'http';

describe('Server Authoritative Checkout API & Security Requirements', () => {
  let app: ReturnType<typeof createCheckoutApp>;
  let server: http.Server;
  let serverUrl: string;

  beforeEach(async () => {
    resetRateLimitsForTesting();
    app = createCheckoutApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        serverUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('provides safe public config from GET /api/health with configured shopId', async () => {
    const res = await fetch(`${serverUrl}/api/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe('ok');
    expect(data.publicConfig.projectId).toBeDefined();
    expect(data.publicConfig.firestoreDatabaseId).toBeDefined();
    expect(data.publicConfig.shopId).toBe('XHLzbHR864a7pEIyGk7sNfcUZYx2');
    expect(data.publicConfig.apiKey).toBeUndefined();
  });

  it('Requirement 2: rejects checkout requests where shopId does not match configured VITE_PUBLIC_SHOP_ID', async () => {
    const res = await fetch(`${serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: 'wrong_or_malicious_shop_id',
        customer: {
          name: 'Ahmed Khan',
          phone: '03001234567',
          address: 'House 123, Sector F-8, Islamabad',
        },
        items: [{ productId: 'FUf9XxfR0Gj3CFrHzsUM', unitName: 'Jar', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toMatch(/Forbidden: Invalid or unauthorized shop identifier/);
  });

  it('Requirement 1 & 5: returns HTTP 503 and does not return success when Firestore batch write fails', async () => {
    // Mock fetch for catalog/meta queries to succeed, but simulate adminDb batch failure
    const originalFetch = global.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.includes(':runQuery')) {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: 'projects/proj/databases/db/documents/shops/XHLzbHR864a7pEIyGk7sNfcUZYx2/storefrontCatalog/FUf9XxfR0Gj3CFrHzsUM',
                  fields: {
                    productId: { stringValue: 'FUf9XxfR0Gj3CFrHzsUM' },
                    ownerUid: { stringValue: 'XHLzbHR864a7pEIyGk7sNfcUZYx2' },
                    name: { stringValue: 'Ponders Cold Cream' },
                    salePrice: { integerValue: '100' },
                    currentStock: { integerValue: '10' },
                    unit: { stringValue: 'Jar' },
                    baseUnit: { stringValue: 'Jar' },
                    isActive: { booleanValue: true },
                  },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/storefront/meta')) {
          return new Response(
            JSON.stringify({
              fields: {
                deliveryFee: { integerValue: '150' },
                shopName: { stringValue: 'Hifazat' },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      })
    );

    const payload = {
      shopId: 'XHLzbHR864a7pEIyGk7sNfcUZYx2',
      idempotencyKey: `fail_test_${Date.now()}`,
      customer: {
        name: 'Test Customer',
        phone: '03001234567',
        address: 'Test Address 123',
      },
      items: [
        {
          productId: 'FUf9XxfR0Gj3CFrHzsUM',
          unitName: 'Jar',
          quantity: 1,
        },
      ],
    };

    const res = await fetch(`${serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toMatch(/Order could not be confirmed/);
    expect(data.success).toBeUndefined();

    vi.unstubAllGlobals();
  });
});
