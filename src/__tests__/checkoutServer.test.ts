import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createCheckoutApp, resetRateLimitsForTesting } from '../../server';
import http from 'http';

describe('Server Authoritative Checkout API & Remaining Production Requirements', () => {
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

  it('Requirement 1: storefront metadata failure returns HTTP 503 instead of silent deliveryFee: 0 fallback', async () => {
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
                  name: 'projects/proj/databases/db/documents/shops/XHLzbHR864a7pEIyGk7sNfcUZYx2/storefrontCatalog/item1',
                  fields: {
                    productId: { stringValue: 'item1' },
                    ownerUid: { stringValue: 'XHLzbHR864a7pEIyGk7sNfcUZYx2' },
                    name: { stringValue: 'Baby Diapers' },
                    salePrice: { integerValue: '2000' },
                    currentStock: { integerValue: '50' },
                    unit: { stringValue: 'Pack' },
                    baseUnit: { stringValue: 'Pack' },
                    isActive: { booleanValue: true },
                  },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/storefront/meta')) {
          // Simulate metadata fetch failure (e.g. 500 or 404)
          return new Response('Not Found', { status: 404 });
        }
        return originalFetch(input, init);
      })
    );

    const payload = {
      shopId: 'XHLzbHR864a7pEIyGk7sNfcUZYx2',
      idempotencyKey: `meta_fail_test_${Date.now()}`,
      customer: {
        name: 'Ahmed Ali',
        phone: '03001234567',
        address: 'House 1, Street 2, Karachi',
      },
      items: [
        {
          productId: 'item1',
          unitName: 'Pack',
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
    expect(data.error).toMatch(/Unable to verify storefront catalog or pricing metadata|Order could not be confirmed/);

    vi.unstubAllGlobals();
  });
});
