import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createCheckoutApp, resetRateLimitsForTesting } from '../../server';
import http from 'http';

describe('Server Authoritative Checkout API', () => {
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

  it('provides safe public config from GET /api/health with no secret leaks', async () => {
    const res = await fetch(`${serverUrl}/api/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe('ok');
    expect(data.publicConfig.projectId).toBeDefined();
    expect(data.publicConfig.firestoreDatabaseId).toBeDefined();
    expect(data.publicConfig.apiKey).toBeUndefined();
    expect(data.publicConfig.privateKey).toBeUndefined();
  });

  it('rejects checkout requests with missing customer info', async () => {
    const res = await fetch(`${serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: 'XHLzbHR864a7pEIyGk7sNfcUZYx2',
        customer: { name: 'A', phone: '123' }, // invalid short name & phone
        items: [{ productId: 'FUf9XxfR0Gj3CFrHzsUM', unitName: 'Jar', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/Full name must be between 2 and 120/);
  });

  it('rejects invalid phone numbers', async () => {
    const res = await fetch(`${serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: 'XHLzbHR864a7pEIyGk7sNfcUZYx2',
        customer: {
          name: 'Ahmed Khan',
          phone: 'abc-invalid',
          address: 'House 123, Sector F-8, Islamabad',
        },
        items: [{ productId: 'FUf9XxfR0Gj3CFrHzsUM', unitName: 'Jar', quantity: 1 }],
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/valid phone or WhatsApp number/);
  });

  it('rejects empty carts', async () => {
    const res = await fetch(`${serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: 'XHLzbHR864a7pEIyGk7sNfcUZYx2',
        customer: {
          name: 'Ahmed Khan',
          phone: '03001234567',
          address: 'House 123, Sector F-8, Islamabad',
        },
        items: [],
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/Cart must contain between 1 and 50/);
  });

  it('rejects line items with non-positive or excessive quantities', async () => {
    const res = await fetch(`${serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: 'XHLzbHR864a7pEIyGk7sNfcUZYx2',
        customer: {
          name: 'Ahmed Khan',
          phone: '03001234567',
          address: 'House 123, Sector F-8, Islamabad',
        },
        items: [{ productId: 'FUf9XxfR0Gj3CFrHzsUM', unitName: 'Jar', quantity: 0 }],
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/Quantity must be a positive integer/);
  });

  it('successfully processes authoritative checkout with valid live item', async () => {
    const idempotencyKey = `test_key_${Date.now()}`;
    const payload = {
      shopId: 'XHLzbHR864a7pEIyGk7sNfcUZYx2',
      idempotencyKey,
      customer: {
        name: 'Fatima Zahra',
        phone: '03317666688',
        address: 'House 45, Street 9, DHA Phase 5, Karachi',
        notes: 'Please call before arrival.',
      },
      items: [
        {
          productId: 'FUf9XxfR0Gj3CFrHzsUM', // Pond's Cold Cream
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

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.orderNumber).toMatch(/^WEB-\d{6}-\d{4}$/);
    expect(data.orderId).toBeDefined();
    expect(data.itemCount).toBe(1);
    expect(data.totalAmount).toBeGreaterThan(0);

    // Verify idempotency: Repeating the exact same request with the same idempotency key returns cached response
    const repeatRes = await fetch(`${serverUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    expect(repeatRes.status).toBe(200);
    const repeatData = await repeatRes.json();
    expect(repeatData.orderId).toBe(data.orderId);
    expect(repeatData.orderNumber).toBe(data.orderNumber);
  });
});
