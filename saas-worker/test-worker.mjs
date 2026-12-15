import worker from './src/index.ts';
import { signOfflineLease, verifyOfflineLease } from './src/lease.ts';
import { DEFAULT_PACKAGES } from './src/packages.ts';
import assert from 'node:assert/strict';

const mockEnv = {
  FIREBASE_PROJECT_ID: 'msikaflo-test-project',
  FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
    client_email: 'test@example.com',
    private_key: 'dummy',
    project_id: 'msikaflo-test-project',
  }),
  ALLOWED_ORIGINS: 'https://msikaflo.web.app,http://localhost:5173',
  SUPER_ADMIN_EMAILS: 'indelibletechnologiesmw@gmail.com',
  OFFLINE_LEASE_SECRET: 'unit-test-lease-secret-32-chars-min',
  AIRTEL_MONEY_NUMBER: '0999000001',
  TNM_MPAMBA_NUMBER: '0888000001',
};

async function runTests() {
  console.log('--- Starting SaaS Worker Unit & Security Tests ---');

  // 1. Health check
  {
    const req = new Request('http://worker.internal/health', { method: 'GET' });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'msikaflo-saas-api');
    console.log('✓ Test 1 Passed: Health endpoint returns SaaS status');
  }

  // 2. CORS preflight & Untrusted Origin rejection
  {
    const preflight = new Request('http://worker.internal/v1/packages', {
      method: 'OPTIONS',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const preRes = await worker.fetch(preflight, mockEnv);
    assert.equal(preRes.status, 204);
    assert.equal(preRes.headers.get('Access-Control-Allow-Origin'), 'https://msikaflo.web.app');

    const evilReq = new Request('http://worker.internal/v1/packages', {
      method: 'GET',
      headers: { Origin: 'https://evil-attacker.example' },
    });
    const evilRes = await worker.fetch(evilReq, mockEnv);
    assert.equal(evilRes.status, 403);
    console.log('✓ Test 2 Passed: Trusted CORS preflight allowed & untrusted Origin rejected with 403');
  }

  // 3. Super Admin endpoint blocks unauthenticated callers
  {
    const req = new Request('http://worker.internal/v1/admin/overview', {
      method: 'GET',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /Authentication required/);

    const delReq = new Request('http://worker.internal/v1/admin/tenants/t_demo_001', {
      method: 'DELETE',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const delRes = await worker.fetch(delReq, mockEnv);
    assert.equal(delRes.status, 400);
    const delBody = await delRes.json();
    assert.match(delBody.error, /Authentication required/);
    console.log('✓ Test 3 Passed: Super Admin endpoints reject unauthenticated access');
  }

  // 4. Billing accounts & external payment submission require authentication
  {
    const accReq = new Request('http://worker.internal/v1/billing/accounts', {
      method: 'GET',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const accRes = await worker.fetch(accReq, mockEnv);
    assert.equal(accRes.status, 400);

    const req = new Request('http://worker.internal/v1/billing/manual-payment', {
      method: 'POST',
      headers: {
        Origin: 'https://msikaflo.web.app',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        packageId: 'professional',
        billingCycle: 'monthly',
        channel: 'AIRTEL_MONEY',
        reference: 'MP261213.0912.A12345',
      }),
    });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /Authentication required/);
    console.log('✓ Test 4 Passed: Billing accounts & external payment submission reject unauthenticated callers');
  }

  // 5. Registration validation blocks weak passwords & missing fields
  {
    const req = new Request('http://worker.internal/v1/auth/register-tenant', {
      method: 'POST',
      headers: {
        Origin: 'https://msikaflo.web.app',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        businessName: 'Lilongwe Mart',
        ownerName: 'Chisomo Banda',
        ownerEmail: 'chisomo@example.com',
        phone: '0999123456',
        password: '123',
      }),
    });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /at least 8 characters/);
    console.log('✓ Test 5 Passed: Weak registration password rejected');
  }

  // 6. Offline lease JWT signing, verification & tampering rejection
  {
    const { token, payload } = await signOfflineLease(mockEnv, {
      tenantId: 't_demo_001',
      packageId: 'professional',
      subscriptionStatus: 'active',
      entitlements: DEFAULT_PACKAGES.professional.entitlements,
      graceEndsAt: Date.now() + 10 * 24 * 60 * 60 * 1000,
    });
    const verified = await verifyOfflineLease(mockEnv, token);
    assert.equal(verified.tenantId, 't_demo_001');
    assert.equal(verified.packageId, 'professional');
    assert.equal(verified.leaseExpiresAt, payload.leaseExpiresAt);

    await assert.rejects(
      verifyOfflineLease({ ...mockEnv, OFFLINE_LEASE_SECRET: 'wrong-secret' }, token),
    );
    console.log('✓ Test 6 Passed: Offline 7-day lease JWT signs, verifies, and rejects forged secret');
  }

  console.log('\n--- ALL SAAS WORKER TESTS PASSED (6/6) ---');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
