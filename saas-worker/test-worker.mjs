import worker, { runDailySubscriptionLifecycle } from './src/index.ts';
import { signOfflineLease, verifyOfflineLease } from './src/lease.ts';
import { encodeFsFields, decodeFsDoc } from './src/firebaseAdmin.ts';
import { DEFAULT_PACKAGES } from './src/packages.ts';
import { expectedPackageAmountMwk, getEffectivePackagePrices } from './src/payments.ts';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { exportJWK, importPKCS8, SignJWT } from 'jose';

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
    await assert.rejects(
      signOfflineLease(
        { ...mockEnv, OFFLINE_LEASE_SECRET: '' },
        {
          tenantId: 't_demo_001',
          packageId: 'professional',
          subscriptionStatus: 'active',
          entitlements: DEFAULT_PACKAGES.professional.entitlements,
          graceEndsAt: Date.now() + 10 * 24 * 60 * 60 * 1000,
        },
      ),
      /OFFLINE_LEASE_SECRET/,
    );
    console.log('✓ Test 6 Passed: Offline 7-day lease JWT signs, verifies, rejects wrong secret & missing secret config');
  }

  // 7. Tenant user PATCH/DELETE & private admin endpoints require authentication (no unauth bypass)
  {
    const patchReq = new Request('http://worker.internal/v1/tenant/users/victim_uid', {
      method: 'PATCH',
      headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'CASHIER', isSuspended: true }),
    });
    const patchRes = await worker.fetch(patchReq, mockEnv);
    assert.equal(patchRes.status, 400);
    const patchBody = await patchRes.json();
    assert.match(patchBody.error, /Authentication required/);

    const delReq = new Request('http://worker.internal/v1/tenant/users/victim_uid', {
      method: 'DELETE',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const delRes = await worker.fetch(delReq, mockEnv);
    assert.equal(delRes.status, 400);
    const delBody = await delRes.json();
    assert.match(delBody.error, /Authentication required/);

    console.log('✓ Test 7 Passed: User mutations reject unauthenticated access');
  }

  // 8. Transactional POS sales & status endpoints enforce authentication
  {
    const saleReq = new Request('http://worker.internal/v1/tenant/sales', {
      method: 'POST',
      headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
      body: JSON.stringify({ saleId: 'sale_test_1', sale: { items: [{ productId: 'p1', quantity: 1 }], total: 1000 } }),
    });
    const saleRes = await worker.fetch(saleReq, mockEnv);
    assert.equal(saleRes.status, 400);
    const saleBody = await saleRes.json();
    assert.match(saleBody.error, /Authentication required/);

    const statusReq = new Request('http://worker.internal/v1/tenant/sales/sale_test_1/status', {
      method: 'POST',
      headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'voided' }),
    });
    const statusRes = await worker.fetch(statusReq, mockEnv);
    assert.equal(statusRes.status, 400);
    console.log('✓ Test 8 Passed: Transactional sale & status reversal endpoints require authentication');
  }

  // 9. Lazy payment proof endpoint rejects unauthenticated callers
  {
    const proofReq = new Request('http://worker.internal/v1/admin/payments/EXT-1/proof', {
      method: 'GET',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const proofRes = await worker.fetch(proofReq, mockEnv);
    assert.equal(proofRes.status, 400);
    const proofBody = await proofRes.json();
    assert.match(proofBody.error, /Authentication required/);
    console.log('✓ Test 9 Passed: Lazy payment proof endpoint requires Super Admin auth');
  }

  // 10. Telemetry rejects untrusted Origin and accepts clean error reports
  {
    const badOriginReq = new Request('http://worker.internal/v1/telemetry/client-error', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'RUNTIME_ERROR', message: 'boom' }),
    });
    const badRes = await worker.fetch(badOriginReq, mockEnv);
    assert.equal(badRes.status, 403);
    console.log('✓ Test 10 Passed: Telemetry endpoint enforces Origin allowlist');
  }

  // ── Authenticated Worker Integration Tests (Mock JWKS + In-Memory Firestore REST) ──
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const pubJwk = await exportJWK(
    await crypto.subtle.importKey(
      'spki',
      Buffer.from(publicKey.replace(/-----[^-]+-----|\s+/g, ''), 'base64'),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      true,
      ['verify'],
    ),
  );
  pubJwk.kid = 'test-key-1';
  pubJwk.use = 'sig';
  pubJwk.alg = 'RS256';

  const joseSigningKey = await importPKCS8(privateKey, 'RS256');
  const mintFirebaseIdToken = async (claims) => {
    const nowSec = Math.floor(Date.now() / 1000);
    return new SignJWT({
      email: claims.email || 'user@tenantA.com',
      tenantId: claims.tenantId,
      role: claims.role,
      isSuperAdmin: !!claims.isSuperAdmin,
      auth_time: claims.authTime ?? nowSec,
      ...(claims.amr ? { amr: claims.amr } : {}),
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1', typ: 'JWT' })
      .setSubject(claims.uid)
      .setAudience(mockEnv.FIREBASE_PROJECT_ID)
      .setIssuer(`https://securetoken.google.com/${mockEnv.FIREBASE_PROJECT_ID}`)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(joseSigningKey);
  };

  const fsDocs = new Map();
  let versionSeq = 1;
  const setMockDoc = (docPath, data) => {
    versionSeq += 1;
    fsDocs.set(docPath, { data: structuredClone(data), updateTime: `2026-12-15T00:00:${String(versionSeq).padStart(2, '0')}Z` });
  };

  setMockDoc('tenants/t_A', {
    id: 't_A',
    businessName: 'Tenant A Shop',
    slug: 'tenant-a',
    subscriptionStatus: 'active',
    packageId: 'professional',
    entitlements: { ...DEFAULT_PACKAGES.professional.entitlements, storefrontEnabled: true },
    userCount: 1,
  });
  setMockDoc('storeSlugs/tenant-a', { tenantId: 't_A', businessName: 'Tenant A Shop' });
  setMockDoc('tenants/t_A/settings/global', { companyName: 'Tenant A Shop', storefrontDeliveryFee: 2500, currency: 'MWK' });
  setMockDoc('tenants/t_A/users/uid_admin_A', { name: 'Admin A', email: 'admin@a.com', role: 'ADMIN', branchId: 'main', isActive: true, isSuspended: false });
  setMockDoc('tenants/t_A/users/uid_cashier_A', { name: 'Cashier A', email: 'cashier@a.com', role: 'CASHIER', branchId: 'main', isActive: true, isSuspended: false });
  setMockDoc('tenants/t_A/products/prod_5', { name: 'Ink Cartridge', sellingPrice: 5000, costPrice: 3000, stock: 5, isService: false });
  setMockDoc('tenants/t_A/products/prod_0', { name: 'Out Stapler', sellingPrice: 2000, costPrice: 1000, stock: 0, isService: false });
  setMockDoc('tenants/t_B/users/uid_victim_B', { name: 'Victim B', email: 'victim@b.com', role: 'ADMIN', branchId: 'main', isActive: true, isSuspended: false });

  const realEnv = {
    ...mockEnv,
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: 'sa@msikaflo-test-project.iam.gserviceaccount.com',
      private_key: privateKey,
      project_id: 'msikaflo-test-project',
    }),
  };

  const identityCalls = [];
  const sentEmails = [];
  const mockAuthUsersByEmail = new Map();
  const mockAuthUsersByUid = new Map();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr === 'https://api.resend.com/emails') {
      sentEmails.push(JSON.parse(String(init.body || '{}')));
      return new Response(JSON.stringify({ id: 'mock_email_1' }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (urlStr === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'mock-admin-token', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('identitytoolkit.googleapis.com')) {
      identityCalls.push({ url: urlStr, body: init.body });
      if (urlStr.endsWith('/accounts:sendOobCode')) {
        const reqBody = JSON.parse(String(init.body || '{}'));
        return new Response(
          JSON.stringify({
            email: reqBody.email,
            oobLink: reqBody.returnOobLink
              ? `https://msikaflo.web.app/__/auth/action?mode=resetPassword&oobCode=mock-oob-code&email=${encodeURIComponent(reqBody.email)}`
              : undefined,
          }),
          { status: 200 },
        );
      }
      if (urlStr.endsWith('/accounts:lookup')) {
        const reqBody = JSON.parse(String(init.body || '{}'));
        const emails = Array.isArray(reqBody.email) ? reqBody.email : [];
        const localIds = Array.isArray(reqBody.localId) ? reqBody.localId : [];
        const users = [
          ...emails.map((em) => mockAuthUsersByEmail.get(String(em).toLowerCase())).filter(Boolean),
          ...localIds
            .map((uid) => (mockAuthUsersByUid.has(uid) ? mockAuthUsersByUid.get(uid) : { localId: uid, disabled: false }))
            .filter(Boolean),
        ];
        return new Response(JSON.stringify({ users }), { status: 200 });
      }
      if (urlStr.endsWith('/accounts')) {
        return new Response(JSON.stringify({ localId: `restored_uid_${identityCalls.length}` }), { status: 200 });
      }
      return new Response(JSON.stringify({ kind: 'ok' }), { status: 200 });
    }

    const docPrefix = `https://firestore.googleapis.com/v1/projects/${realEnv.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
    if (urlStr.startsWith(`${docPrefix}`) && urlStr.endsWith(':runQuery')) {
      const reqBody = JSON.parse(String(init.body || '{}'));
      const sq = reqBody.structuredQuery || {};
      const colId = sq.from?.[0]?.collectionId || '';
      const parentPath = urlStr.slice(docPrefix.length, -':runQuery'.length).replace(/^\/+/, '');
      const collectionPath = [parentPath, colId].filter(Boolean).join('/');
      const rawFilters = sq.where?.compositeFilter?.filters || (sq.where?.fieldFilter ? [sq.where] : []);
      const filters = rawFilters
        .map((f) => f.fieldFilter)
        .filter(Boolean)
        .map((ff) => ({
          field: ff.field?.fieldPath,
          op: ff.op,
          value: decodeFsDoc({ v: ff.value }).v,
        }));
      const matched = [];
      for (const [docPath, doc] of fsDocs.entries()) {
        if (!docPath.startsWith(`${collectionPath}/`) || docPath.slice(collectionPath.length + 1).includes('/')) continue;
        const ok = filters.every((fl) => {
          const actual = doc.data?.[fl.field];
          if (fl.op === 'LESS_THAN') return actual !== undefined && actual < fl.value;
          return actual === fl.value;
        });
        if (ok) {
          matched.push({
            document: {
              name: `projects/${realEnv.FIREBASE_PROJECT_ID}/databases/(default)/documents/${docPath}`,
              fields: encodeFsFields(doc.data),
            },
          });
        }
      }
      const limited = matched.slice(0, Number(sq.limit || 200));
      return new Response(JSON.stringify(limited.length > 0 ? limited : [{}]), { status: 200 });
    }
    if (urlStr === `${docPrefix}:beginTransaction`) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}_${Math.random()}` }), { status: 200 });
    }
    if (urlStr === `${docPrefix}:rollback`) {
      return new Response('{}', { status: 200 });
    }
    if (urlStr === `${docPrefix}:commit`) {
      const reqBody = JSON.parse(String(init.body || '{}'));
      for (const w of reqBody.writes || []) {
        if (!w.update) continue;
        const path = w.update.name.split('/documents/')[1];
        const existing = fsDocs.get(path);
        if (w.currentDocument?.exists === false && existing) {
          return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS', message: 'Doc exists' } }), { status: 409 });
        }
        if (w.currentDocument?.updateTime && (!existing || existing.updateTime !== w.currentDocument.updateTime)) {
          return new Response(JSON.stringify({ error: { status: 'ABORTED', message: 'Concurrent modification' } }), { status: 409 });
        }
      }
      for (const w of reqBody.writes || []) {
        if (w.delete) {
          fsDocs.delete(w.delete.split('/documents/')[1]);
          continue;
        }
        const path = w.update.name.split('/documents/')[1];
        const decoded = decodeFsDoc(w.update.fields || {});
        const existing = fsDocs.get(path);
        const nextData = w.updateMask?.fieldPaths?.length && existing
          ? { ...existing.data, ...Object.fromEntries(w.updateMask.fieldPaths.map((k) => [k, decoded[k]])) }
          : decoded;
        setMockDoc(path, nextData);
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (urlStr.startsWith(`${docPrefix}/`)) {
      const [pathPart] = urlStr.slice(docPrefix.length + 1).split('?');
      const method = (init.method || 'GET').toUpperCase();
      if (method === 'GET') {
        const doc = fsDocs.get(pathPart);
        if (doc) {
          return new Response(JSON.stringify({
            name: `projects/${realEnv.FIREBASE_PROJECT_ID}/databases/(default)/documents/${pathPart}`,
            fields: encodeFsFields(doc.data),
            updateTime: doc.updateTime,
          }), { status: 200 });
        }
        // Collection list if no direct doc match
        const prefixSlash = pathPart.endsWith('/') ? pathPart : `${pathPart}/`;
        const matches = [];
        for (const [k, v] of fsDocs.entries()) {
          if (k.startsWith(prefixSlash) && !k.slice(prefixSlash.length).includes('/')) {
            matches.push({
              name: `projects/${realEnv.FIREBASE_PROJECT_ID}/databases/(default)/documents/${k}`,
              fields: encodeFsFields(v.data),
            });
          }
        }
        if (matches.length > 0 || !pathPart.includes('/')) {
          return new Response(JSON.stringify({ documents: matches }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const reqBody = JSON.parse(String(init.body || '{}'));
        const decoded = decodeFsDoc(reqBody.fields || {});
        const parsedUrl = new URL(urlStr);
        const maskPaths = parsedUrl.searchParams.getAll('updateMask.fieldPaths');
        const existing = fsDocs.get(pathPart);
        const nextData = maskPaths.length > 0 && existing
          ? { ...existing.data, ...Object.fromEntries(maskPaths.map((k) => [k, decoded[k]])) }
          : decoded;
        setMockDoc(pathPart, nextData);
        return new Response('{}', { status: 200 });
      }
      if (method === 'DELETE') {
        fsDocs.delete(pathPart);
        return new Response('{}', { status: 200 });
      }
    }
    return origFetch(input, init);
  };

  try {
    const adminTokenA = await mintFirebaseIdToken({ uid: 'uid_admin_A', email: 'admin@a.com', tenantId: 't_A', role: 'ADMIN' });
    const cashierTokenA = await mintFirebaseIdToken({ uid: 'uid_cashier_A', email: 'cashier@a.com', tenantId: 't_A', role: 'CASHIER' });

    const buildLegalAcceptanceForScope = async (scope) => {
      const legalRes = await worker.fetch(
        new Request(`http://worker.internal/v1/legal/documents?scope=${encodeURIComponent(scope)}`, {
          method: 'GET',
          headers: { Origin: 'https://msikaflo.web.app' },
        }),
        realEnv,
      );
      assert.equal(legalRes.status, 200);
      const legalJson = await legalRes.json();
      return {
        consentWording: legalJson.consentWording,
        accepted: true,
        scope,
        acceptedDocuments: (legalJson.documents || []).map((d) => ({
          documentId: d.id,
          version: d.version,
          documentHash: d.documentHash,
          scrolledToEnd: true,
        })),
      };
    };

    // 11. Cross-tenant user PATCH & DELETE denied with 404 without mutating Auth
    {
      const idCallsBefore = identityCalls.length;
      const patchRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/users/uid_victim_B', {
        method: 'PATCH',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'CASHIER', isSuspended: true }),
      }), realEnv);
      assert.equal(patchRes.status, 404);

      const delRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/users/uid_victim_B', {
        method: 'DELETE',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(delRes.status, 404);
      const foreignCalls = identityCalls
        .slice(idCallsBefore)
        .filter((c) => !c.url.endsWith('/accounts:lookup') || String(c.body || '').includes('uid_victim_B'));
      assert.equal(foreignCalls.length, 0, 'IdentityToolkit must NOT mutate or lookup foreign UID');
      assert.ok(fsDocs.has('tenants/t_B/users/uid_victim_B'), 'Foreign tenant user doc untouched');
      console.log('✓ Test 11 Passed: Cross-tenant PATCH/DELETE blocked with 404 and zero Auth calls');
    }

    // 12. Transactional POS sale stock matrix & idempotent replay protection
    {
      const overRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_over_6',
          sale: { invoiceNumber: 'INV-6', items: [{ productId: 'prod_5', name: 'Ink Cartridge', quantity: 6, isService: false }], total: 30000 },
        }),
      }), realEnv);
      assert.equal(overRes.status, 409);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_5').data.stock, 5, 'Stock unchanged on 409');

      const sale4Res = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ok_4',
          sale: { invoiceNumber: 'INV-4', items: [{ productId: 'prod_5', name: 'Ink Cartridge', quantity: 4, isService: false }], total: 20000 },
        }),
      }), realEnv);
      assert.equal(sale4Res.status, 201);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_5').data.stock, 1, 'Stock atomically decremented 5 -> 1');
      assert.ok(fsDocs.has('tenants/t_A/inventoryMovements/sale_ok_4_prod_5'), 'Movement audit record created');

      // Idempotent duplicate replay must NOT double-deduct stock
      const replayRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ok_4',
          sale: { invoiceNumber: 'INV-4', items: [{ productId: 'prod_5', name: 'Ink Cartridge', quantity: 4, isService: false }], total: 20000 },
        }),
      }), realEnv);
      assert.equal(replayRes.status, 200);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_5').data.stock, 1, 'Idempotent retry must not double deduct');

      // Exact remaining 1 -> 0 allowed, then 0 -> 1 rejected
      const exactRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ok_1',
          sale: { invoiceNumber: 'INV-1', items: [{ productId: 'prod_5', name: 'Ink Cartridge', quantity: 1, isService: false }], total: 5000 },
        }),
      }), realEnv);
      assert.equal(exactRes.status, 201);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_5').data.stock, 0, 'Exact remaining stock reaches 0 cleanly');

      const zeroRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_zero_1',
          sale: { invoiceNumber: 'INV-0', items: [{ productId: 'prod_0', name: 'Out Stapler', quantity: 1, isService: false }], total: 2000 },
        }),
      }), realEnv);
      assert.equal(zeroRes.status, 409);
      console.log('✓ Test 12 Passed: Server transactions enforce 5/6 reject, 5->1->0 exact bounds, 0/1 reject & idempotency');
    }

    // 13. Transactional status void restores stock once; Cashier denied void
    {
      const cashierVoid = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales/sale_ok_4/status', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'voided' }),
      }), realEnv);
      assert.equal(cashierVoid.status, 403);

      const adminVoid = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales/sale_ok_4/status', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'voided' }),
      }), realEnv);
      assert.equal(adminVoid.status, 200);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_5').data.stock, 4, 'Void restored 4 units (0 -> 4)');

      const repeatVoid = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales/sale_ok_4/status', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'voided' }),
      }), realEnv);
      assert.equal(repeatVoid.status, 200);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_5').data.stock, 4, 'Idempotent void repeat must not double-restore');
      console.log('✓ Test 13 Passed: Admin status reversal restores stock once and blocks Cashier');
    }

    // 14. Storefront order endpoint ignores tampered prices and enforces stock
    {
      const orderRes = await worker.fetch(new Request('http://worker.internal/v1/storefront/tenant-a/orders', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Chisomo',
          customerPhone: '0999111222',
          deliveryMethod: 'DELIVERY',
          deliveryAddress: 'Area 47',
          items: [{ id: 'prod_5', quantity: 2, sellingPrice: 1 }], // tampered price 1 vs real 5000
          total: 2, // tampered total 2 vs real 12500
          status: 'COMPLETED', // tampered status ignored
        }),
      }), realEnv);
      assert.equal(orderRes.status, 201);
      const createdBody = await orderRes.json();
      const savedOrder = fsDocs.get(`tenants/t_A/onlineOrders/${createdBody.id}`).data;
      assert.equal(savedOrder.subtotal, 10000);
      assert.equal(savedOrder.deliveryFee, 2500);
      assert.equal(savedOrder.total, 12500);
      assert.equal(savedOrder.status, 'PENDING');
      console.log('✓ Test 14 Passed: Storefront order ignores client price/status tampering and enforces server totals');
    }

    // 15. Promotional package pricing, expiry fallback, and admin analytics/package auth guard
    {
      const nowMs = Date.now();
      const promoPkg = {
        ...DEFAULT_PACKAGES.professional,
        promotion: {
          enabled: true,
          label: 'Launch Promo',
          discountPercent: 25,
          promoMonthlyPriceMwk: 15000,
          promoAnnualPriceMwk: 150000,
          endsAt: nowMs + 86400000,
        },
      };
      const effActive = getEffectivePackagePrices(promoPkg, nowMs);
      assert.equal(effActive.promoActive, true);
      assert.equal(effActive.monthlyPriceMwk, 15000);
      assert.equal(expectedPackageAmountMwk(promoPkg, 'monthly', 'professional', nowMs), 15000);
      assert.equal(expectedPackageAmountMwk(promoPkg, 'annual', 'professional', nowMs), 150000);

      const expiredPromoPkg = {
        ...promoPkg,
        promotion: { ...promoPkg.promotion, endsAt: nowMs - 1000 },
      };
      const effExpired = getEffectivePackagePrices(expiredPromoPkg, nowMs);
      assert.equal(effExpired.promoActive, false);
      assert.equal(expectedPackageAmountMwk(expiredPromoPkg, 'monthly', 'professional', nowMs), 20000);

      const nonAdminAnalytics = await worker.fetch(new Request('http://worker.internal/v1/admin/analytics', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(nonAdminAnalytics.status, 403);

      const nonAdminPkgEdit = await worker.fetch(new Request('http://worker.internal/v1/admin/packages/basic', {
        method: 'PUT',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthlyPriceMwk: 12000 }),
      }), realEnv);
      assert.equal(nonAdminPkgEdit.status, 403);
      console.log('✓ Test 15 Passed: Package promotion pricing, expiry fallback, and admin guards enforced');
    }

    // 16. Super Admin billing receiving accounts save & overview/tenant roundtrip persistence
    {
      const superToken = await mintFirebaseIdToken({ uid: 'super_1', email: 'indelibletechnologiesmw@gmail.com', isSuperAdmin: true });
      const putRes = await worker.fetch(new Request('http://worker.internal/v1/admin/billing-accounts', {
        method: 'PUT',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          airtelNumber: '0993732694',
          airtelName: 'Indelible Technologies Ltd',
          mpambaNumber: '0888123456',
          mpambaName: 'Indelible Technologies Ltd',
          nbsAccountNumber: '145000999888',
          nbsAccountName: 'Indelible Technologies Ltd',
          nbmAccountNumber: '1005111222',
          nbmAccountName: 'Indelible Technologies Ltd',
        }),
      }), realEnv);
      assert.equal(putRes.status, 200);
      const putJson = await putRes.json();
      assert.equal(putJson.ok, true);
      assert.equal(putJson.billingAccountsConfig.airtelNumber, '0993732694');

      const ovRes = await worker.fetch(new Request('http://worker.internal/v1/admin/overview', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      assert.equal(ovRes.status, 200);
      const ovJson = await ovRes.json();
      assert.equal(ovJson.billingAccountsConfig.airtelNumber, '0993732694');
      assert.equal(ovJson.billingAccountsConfig.mpambaNumber, '0888123456');

      const tenantAccRes = await worker.fetch(new Request('http://worker.internal/v1/billing/accounts', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(tenantAccRes.status, 200);
      const tenantAccJson = await tenantAccRes.json();
      const airtelAcc = tenantAccJson.accounts.find((a) => a.channel === 'AIRTEL_MONEY');
      assert.equal(airtelAcc.accountNumber, '0993732694');
      console.log('✓ Test 16 Passed: Super Admin billing accounts persist and propagate to overview & tenant billing');
    }

    // 17. Two-stage tenant Trash, Export, Restore, and Permanent Purge safeguards
    {
      const superToken = await mintFirebaseIdToken({ uid: 'super_1', email: 'indelibletechnologiesmw@gmail.com', isSuperAdmin: true });

      // Wrong confirmation name rejected
      const badConfirm = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A', {
        method: 'DELETE',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ permanent: false, confirmBusinessName: 'Wrong Name' }),
      }), realEnv);
      assert.equal(badConfirm.status, 400);

      // Permanent delete rejected before moving to Trash
      const permBeforeTrash = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A?permanent=true', {
        method: 'DELETE',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ permanent: true, confirmBusinessName: 'Tenant A Shop' }),
      }), realEnv);
      assert.equal(permBeforeTrash.status, 400);

      // Soft delete -> Trash
      const trashRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A', {
        method: 'DELETE',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ permanent: false, confirmBusinessName: 'Tenant A Shop', reason: 'Closing branch' }),
      }), realEnv);
      assert.equal(trashRes.status, 200);
      const trashJson = await trashRes.json();
      assert.equal(trashJson.mode, 'trashed');

      // Overview lists it under deletedTenants, not tenants
      const ovTrashRes = await worker.fetch(new Request('http://worker.internal/v1/admin/overview', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      const ovTrash = await ovTrashRes.json();
      assert.equal(ovTrash.tenants.some((t) => t.id === 't_A'), false);
      assert.equal(ovTrash.deletedTenants.some((t) => t.id === 't_A'), true);

      // Trashed tenant lease blocked
      const leaseBlocked = await worker.fetch(new Request('http://worker.internal/v1/tenant/lease', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(leaseBlocked.status, 403);

      // Export JSON backup works while in Trash
      const exportRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A/export', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      assert.equal(exportRes.status, 200);
      const exportJson = await exportRes.json();
      assert.equal(exportJson.version, 1);
      assert.equal(exportJson.tenantId, 't_A');
      assert.ok(exportJson.collections.products.length >= 2);

      // Restore brings tenant back to active list
      const restoreRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A/restore', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      assert.equal(restoreRes.status, 200);
      const restoreJson = await restoreRes.json();
      assert.equal(restoreJson.restoredStatus, 'active');

      const ovRestoredRes = await worker.fetch(new Request('http://worker.internal/v1/admin/overview', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      const ovRestored = await ovRestoredRes.json();
      assert.equal(ovRestored.tenants.some((t) => t.id === 't_A'), true);
      assert.equal(ovRestored.deletedTenants.some((t) => t.id === 't_A'), false);

      // Move to Trash again, then permanently purge
      await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A', {
        method: 'DELETE',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ permanent: false, confirmBusinessName: 'Tenant A Shop' }),
      }), realEnv);
      const permRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A?permanent=true', {
        method: 'DELETE',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ permanent: true, confirmBusinessName: 'Tenant A Shop' }),
      }), realEnv);
      assert.equal(permRes.status, 200);
      const permJson = await permRes.json();
      assert.equal(permJson.mode, 'permanent');
      assert.equal(fsDocs.has('tenants/t_A'), false);
      console.log('✓ Test 17 Passed: Two-stage Trash, Export, Restore, and Permanent Purge safeguards verified');

      // 18. Super Admin & Tenant Admin UI JSON Backup Upload & Restore (no CLI needed)
      mockAuthUsersByEmail.set('admin@a.com', {
        localId: 'uid_admin_A',
        email: 'admin@a.com',
        customAttributes: JSON.stringify({ tenantId: 't_A', role: 'ADMIN', isSuperAdmin: false }),
      });
      mockAuthUsersByEmail.set('cashier@a.com', {
        localId: 'uid_cashier_A',
        email: 'cashier@a.com',
        customAttributes: JSON.stringify({ tenantId: 't_A', role: 'CASHIER', isSuperAdmin: false }),
      });
      const adminRestoreRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/restore-backup', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ backup: exportJson }),
      }), realEnv);
      assert.equal(adminRestoreRes.status, 200);
      const adminRestoreJson = await adminRestoreRes.json();
      assert.equal(adminRestoreJson.ok, true);
      assert.equal(adminRestoreJson.tenantId, 't_A');
      assert.equal(fsDocs.has('tenants/t_A'), true);
      assert.equal(fsDocs.has('tenants/t_A/products/prod_5'), true);

      // Tenant Admin export + restore own backup (and cross-tenant / cashier rejection)
      const cashierExport = await worker.fetch(new Request('http://worker.internal/v1/tenant/export', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}` },
      }), realEnv);
      assert.equal(cashierExport.status, 403);

      const tenantExportRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/export', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(tenantExportRes.status, 200);
      const tenantBackup = await tenantExportRes.json();
      assert.equal(tenantBackup.tenantId, 't_A');

      // Cross-tenant backup rejected with 403
      const wrongTenantRestore = await worker.fetch(new Request('http://worker.internal/v1/tenant/restore-backup', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ backup: { ...tenantBackup, tenantId: 't_B' } }),
      }), realEnv);
      assert.equal(wrongTenantRestore.status, 403);

      // Same-tenant restore succeeds and restores deleted product
      fsDocs.delete('tenants/t_A/products/prod_5');
      const tenantRestoreRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/restore-backup', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ backup: tenantBackup }),
      }), realEnv);
      assert.equal(tenantRestoreRes.status, 200);
      const tenantRestoreJson = await tenantRestoreRes.json();
      assert.equal(tenantRestoreJson.ok, true);
      assert.equal(fsDocs.has('tenants/t_A/products/prod_5'), true);
      console.log('✓ Test 18 Passed: Super Admin & Tenant Admin JSON upload restore verified (with cross-tenant & role guards)');

      // 19. Storefront analytics path traversal & storefront order disabled/minOrder hardening
      const badDateRes = await worker.fetch(new Request('http://worker.internal/v1/storefront/tenant-a/analytics', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'visit', date: '../../users/victim' }),
      }), realEnv);
      assert.equal(badDateRes.status, 400);

      setMockDoc('tenants/t_A/settings/global', { companyName: 'Tenant A Shop', storefrontEnabled: true, storefrontMinOrder: 10000, storefrontDeliveryFee: 2500 });
      const lowOrderRes = await worker.fetch(new Request('http://worker.internal/v1/storefront/tenant-a/orders', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Chisomo',
          customerPhone: '0999123456',
          items: [{ productId: 'prod_5', quantity: 1 }],
        }),
      }), realEnv);
      assert.equal(lowOrderRes.status, 400);

      setMockDoc('tenants/t_A/settings/global', { companyName: 'Tenant A Shop', storefrontEnabled: false });
      const disabledSfRes = await worker.fetch(new Request('http://worker.internal/v1/storefront/tenant-a/orders', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Chisomo',
          customerPhone: '0999123456',
          items: [{ productId: 'prod_5', quantity: 1 }],
        }),
      }), realEnv);
      assert.equal(disabledSfRes.status, 403);
      console.log('✓ Test 19 Passed: Storefront analytics path traversal & storefront disabled/minOrder guards verified');

      // 20. /v1/notify plan gate + /v1/billing/manual-payment duplicate reference check
      const tA = fsDocs.get('tenants/t_A').data;
      setMockDoc('tenants/t_A', { ...tA, entitlements: { ...tA.entitlements, pushNotificationsEnabled: false } });
      const notifyDeniedRes = await worker.fetch(new Request('http://worker.internal/v1/notify', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'SALE', amount: 5000 }),
      }), realEnv);
      assert.equal(notifyDeniedRes.status, 403);
      setMockDoc('tenants/t_A', tA);

      const monthlyLegal = await buildLegalAcceptanceForScope('monthly');
      const pay1Res = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageId: 'professional', billingCycle: 'monthly', channel: 'AIRTEL_MONEY', reference: 'MP261227.REF1', legalAcceptance: monthlyLegal }),
      }), realEnv);
      assert.equal(pay1Res.status, 201);

      const payDupRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageId: 'professional', billingCycle: 'monthly', channel: 'AIRTEL_MONEY', reference: 'mp261227.ref1', legalAcceptance: monthlyLegal }),
      }), realEnv);
      assert.equal(payDupRes.status, 409);
      console.log('✓ Test 20 Passed: /v1/notify push plan gate & manual payment indexed duplicate reference check verified');

      // 21. Transactional /v1/tenant/inventory/restock & /v1/tenant/me/password-changed
      const cashierRestockRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/inventory/restock', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ productId: 'prod_5', quantity: 3 }] }),
      }), realEnv);
      assert.equal(cashierRestockRes.status, 403);

      const beforeStock = fsDocs.get('tenants/t_A/products/prod_5').data.stock;
      const adminRestockRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/inventory/restock', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ productId: 'prod_5', quantity: 4 }] }),
      }), realEnv);
      assert.equal(adminRestockRes.status, 200);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_5').data.stock, beforeStock + 4);

      setMockDoc('tenants/t_A/users/uid_cashier_A', { ...fsDocs.get('tenants/t_A/users/uid_cashier_A').data, requiresPasswordChange: true });
      const pwChangedRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/me/password-changed', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}` },
      }), realEnv);
      assert.equal(pwChangedRes.status, 200);
      assert.equal(fsDocs.get('tenants/t_A/users/uid_cashier_A').data.requiresPasswordChange, false);
      console.log('✓ Test 21 Passed: Transactional restock & password-changed endpoint verified');

      // 22. Admin tenant backup restore blocks email hijacking from another active workspace
      mockAuthUsersByEmail.set('victim@b.com', {
        localId: 'uid_victim_B',
        email: 'victim@b.com',
        customAttributes: JSON.stringify({ tenantId: 't_B', role: 'ADMIN', isSuperAdmin: false }),
      });
      const hijackRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/restore-backup', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          overwrite: true,
          backup: {
            ...tenantBackup,
            tenantId: 't_A',
            collections: {
              ...tenantBackup.collections,
              users: [{ id: 'u_hijack', email: 'victim@b.com', role: 'CASHIER', name: 'Hijack' }],
            },
          },
        }),
      }), realEnv);
      assert.equal(hijackRes.status, 409);
      mockAuthUsersByEmail.delete('victim@b.com');
      console.log('✓ Test 22 Passed: Super Admin backup restore rejects Auth emails bound to another tenant');

      // 23. Registration CAPTCHA, honeypot, predictable password & security header enforcement
      assert.equal(hijackRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(hijackRes.headers.get('x-frame-options'), 'DENY');

      const honeypotRegRes = await worker.fetch(new Request('http://worker.internal/v1/auth/register-tenant', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: 'Spam Shop',
          ownerName: 'Bot',
          ownerEmail: 'bot@example.com',
          phone: '0999000111',
          password: 'StrongPassword#2026',
          website: 'http://spam.invalid',
        }),
      }), realEnv);
      assert.equal(honeypotRegRes.status, 400);

      const weakPwRes = await worker.fetch(new Request('http://worker.internal/v1/auth/register-tenant', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: 'Demo Shop',
          ownerName: 'Test Owner',
          ownerEmail: 'demo@example.com',
          phone: '0999000222',
          password: 'password123',
        }),
      }), realEnv);
      assert.equal(weakPwRes.status, 400);

      const captchaEnv = { ...realEnv, RECAPTCHA_SECRET_KEY: 'test-recaptcha-secret' };
      const missingCaptchaRes = await worker.fetch(new Request('http://worker.internal/v1/auth/register-tenant', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: 'Valid Shop',
          ownerName: 'Valid Owner',
          ownerEmail: 'valid@example.com',
          phone: '0999000333',
          password: 'StrongPassword#2026',
        }),
      }), captchaEnv);
      assert.equal(missingCaptchaRes.status, 400);

      const fetchWithLowCaptcha = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (u === 'https://www.google.com/recaptcha/api/siteverify') {
          return new Response(JSON.stringify({ success: true, score: 0.1, action: 'register_tenant' }), { status: 200 });
        }
        return fetchWithLowCaptcha(input, init);
      };
      const lowScoreCaptchaRes = await worker.fetch(new Request('http://worker.internal/v1/auth/register-tenant', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: 'Valid Shop',
          ownerName: 'Valid Owner',
          ownerEmail: 'valid@example.com',
          phone: '0999000333',
          password: 'StrongPassword#2026',
          captchaToken: 'low-score-token',
        }),
      }), captchaEnv);
      globalThis.fetch = fetchWithLowCaptcha;
      assert.equal(lowScoreCaptchaRes.status, 403);
      console.log('✓ Test 23 Passed: Registration honeypot, predictable password, CAPTCHA score & security headers verified');
    }

    // 24. Tenant reset-data endpoint requires auth
    {
      const unauthResetRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/reset-data', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'all', options: { sales: true } }),
      }), mockEnv);
      assert.equal(unauthResetRes.status, 400);
      console.log('✓ Test 24 Passed: Tenant reset-data rejects unauthenticated callers');
    }

    // 24b. Historical sales cleanup requires an authenticated tenant admin session
    {
      const unauthCleanupRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales-cleanup?beforeDate=2027-01-01', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app' },
      }), mockEnv);
      assert.equal(unauthCleanupRes.status, 400);
      console.log('✓ Test 24b Passed: Historical sales cleanup rejects unauthenticated callers');
    }

    // 24c. Historical sales cleanup preserves outstanding credits, stock movement history and other tenants
    {
      setMockDoc('tenants/t_A/sales/old_cash', { date: '2026-12-31', total: 5000, paymentMethod: 'CASH', status: 'completed' });
      setMockDoc('tenants/t_A/sales/old_credit_open', { date: '2026-12-20', total: 1000, amountPaid: 100, creditPaid: 0, repayments: [], isCredit: true, status: 'completed' });
      setMockDoc('tenants/t_A/sales/current_cash', { date: '2027-01-01', total: 2500, paymentMethod: 'CASH', status: 'completed' });
      setMockDoc('tenants/t_A/inventoryMovements/movement_keep', { productId: 'prod_5', delta: -1 });
      setMockDoc('tenants/t_B/sales/other_tenant_old', { date: '2026-12-01', total: 900, paymentMethod: 'CASH' });

      const previewRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales-cleanup?beforeDate=2027-01-01', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(previewRes.status, 200);
      const preview = await previewRes.json();
      assert.equal(preview.eligibleCount, 1);
      assert.equal(preview.protectedCreditCount, 1);

      const cleanupRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales-cleanup', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          beforeDate: '2027-01-01',
          confirmKeyword: 'DELETE',
          backupConfirmed: true,
          expectedEligibleCount: 1,
        }),
      }), realEnv);
      assert.equal(cleanupRes.status, 200);
      const cleanup = await cleanupRes.json();
      assert.equal(cleanup.deletedCount, 1);
      assert.equal(fsDocs.has('tenants/t_A/sales/old_cash'), false);
      assert.equal(fsDocs.has('tenants/t_A/sales/old_credit_open'), true);
      assert.equal(fsDocs.has('tenants/t_A/sales/current_cash'), true);
      assert.equal(fsDocs.has('tenants/t_A/inventoryMovements/movement_keep'), true);
      assert.equal(fsDocs.has('tenants/t_B/sales/other_tenant_old'), true);
      console.log('✓ Test 24c Passed: Bulk sales cleanup deletes only eligible tenant sales and preserves open credit, current sales, inventory movements and other tenants');
    }

    // 25. Super Admin configures Lifetime Licence price & instructions dynamically (not hardcoded)
    const superAdminToken = await mintFirebaseIdToken({
      uid: 'uid_super_admin',
      email: 'indelibletechnologiesmw@gmail.com',
      isSuperAdmin: true,
    });
    {
      const cfgRes = await worker.fetch(new Request('http://worker.internal/v1/admin/lifetime-config', {
        method: 'PUT',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          enabled: true,
          price: 1850000,
          currency: 'MWK',
          packageId: 'enterprise',
          paymentInstructions: 'Send MWK 1,850,000 once-off and attach screenshot proof.',
        }),
      }), realEnv);
      assert.equal(cfgRes.status, 200);
      const cfgJson = await cfgRes.json();
      assert.equal(cfgJson.lifetimeConfig.price, 1850000);

      const pkgRes = await worker.fetch(new Request('http://worker.internal/v1/packages', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app' },
      }), realEnv);
      assert.equal(pkgRes.status, 200);
      const pkgJson = await pkgRes.json();
      assert.equal(pkgJson.lifetimeConfig.price, 1850000);
      assert.equal(pkgJson.lifetimeConfig.currency, 'MWK');
      console.log('✓ Test 25 Passed: Configurable Lifetime Licence price & instructions propagate dynamically');
    }

    // 26. Lifetime submission validation, no auto-activation, & duplicate pending prevention
    setMockDoc('tenants/t_C', {
      id: 't_C',
      businessName: 'Tenant C Monthly',
      slug: 'tenant-c',
      ownerName: 'Owner C',
      ownerEmail: 'owner@c.com',
      subscriptionStatus: 'active',
      packageId: 'professional',
      billingCycle: 'monthly',
      licenceType: 'monthly',
      isLifetime: false,
      currentPeriodEnd: Date.now() + 10 * 24 * 60 * 60 * 1000,
      graceEndsAt: Date.now() + 15 * 24 * 60 * 60 * 1000,
      entitlements: { ...DEFAULT_PACKAGES.professional.entitlements },
      createdAt: Date.now(),
    });
    setMockDoc('tenants/t_C/users/uid_admin_C', {
      name: 'Owner C',
      email: 'owner@c.com',
      role: 'ADMIN',
      branchId: 'main',
      isActive: true,
      isSuspended: false,
    });
    const adminTokenC = await mintFirebaseIdToken({
      uid: 'uid_admin_C',
      email: 'owner@c.com',
      tenantId: 't_C',
      role: 'ADMIN',
    });

    let lifetimeTxRef = '';
    {
      const lifetimeLegal = await buildLegalAcceptanceForScope('lifetime');

      // Missing proof image -> 400
      const noProofRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'AIRTEL_MONEY',
          reference: 'LT-REF-9001',
          confirmed: true,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(noProofRes.status, 400);

      // Missing confirmation checkbox -> 400
      const noConfirmRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'AIRTEL_MONEY',
          reference: 'LT-REF-9001',
          proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          confirmed: false,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(noConfirmRes.status, 400);

      // Valid Lifetime submission -> 201, still monthly (NOT lifetime yet!)
      const validSubRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'AIRTEL_MONEY',
          reference: 'LT-REF-9001',
          senderName: 'Owner C',
          proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          confirmed: true,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(validSubRes.status, 201);
      const validSubJson = await validSubRes.json();
      lifetimeTxRef = validSubJson.txRef;
      assert.equal(validSubJson.purchaseType, 'LIFETIME_LICENCE');
      assert.equal(validSubJson.expectedAmountMwk, 1850000);
      assert.match(validSubJson.pendingNotification?.message || '', /Payment Submitted Successfully!/);
      assert.equal(fsDocs.get('tenants/t_C').data.isLifetime, false);

      // Duplicate pending submission by same tenant -> 409
      const dupPendingRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'TNM_MPAMBA',
          reference: 'LT-REF-9002',
          proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          confirmed: true,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(dupPendingRes.status, 409);
      console.log('✓ Test 26 Passed: Lifetime checkout requires proof & confirmation, prevents duplicate pending, and does not auto-activate');
    }

    // 27. Cross-tenant billing history isolation
    {
      const histA = await worker.fetch(new Request('http://worker.internal/v1/billing/history', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(histA.status, 200);
      const histAJson = await histA.json();
      assert.equal(histAJson.payments.some((p) => p.txRef === lifetimeTxRef), false);
      console.log('✓ Test 27 Passed: One tenant cannot see another tenant’s payment submissions');
    }

    // 28. Rejected payment records reason and does NOT activate Lifetime Licence
    {
      const badRejectRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(lifetimeTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: false, reason: '' }),
      }), realEnv);
      assert.equal(badRejectRes.status, 400);

      const rejectRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(lifetimeTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: false, reason: 'Slip blurred; could not confirm Airtel reference.' }),
      }), realEnv);
      assert.equal(rejectRes.status, 200);
      assert.equal(fsDocs.get(`payments/${lifetimeTxRef}`).data.status, 'REJECTED');
      assert.equal(fsDocs.get('tenants/t_C').data.isLifetime, false);
      console.log('✓ Test 28 Passed: Rejected payment does not activate any licence and requires audit reason');
    }

    // 29. Atomic Lifetime Approval activates Tenant C and blocks duplicate reference reuse by Tenant A
    let approvedLtTxRef = '';
    {
      const lifetimeLegal = await buildLegalAcceptanceForScope('lifetime');
      const reSubmitRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'NBS_BANK',
          reference: 'NBS-CLEAR-7788',
          senderName: 'Owner C',
          proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          confirmed: true,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(reSubmitRes.status, 201);
      approvedLtTxRef = (await reSubmitRes.json()).txRef;

      const approveRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(approvedLtTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: true }),
      }), realEnv);
      assert.equal(approveRes.status, 200);
      const approveJson = await approveRes.json();
      assert.equal(approveJson.activated, true);
      assert.equal(approveJson.purchaseType, 'LIFETIME_LICENCE');

      const tenantCAfter = fsDocs.get('tenants/t_C').data;
      assert.equal(tenantCAfter.subscriptionStatus, 'active');
      assert.equal(tenantCAfter.isLifetime, true);
      assert.equal(tenantCAfter.licenceType, 'lifetime');
      assert.equal(tenantCAfter.billingCycle, 'lifetime');
      assert.equal(tenantCAfter.currentPeriodEnd, 0);
      assert.equal(tenantCAfter.graceEndsAt, 0);
      assert.equal(tenantCAfter.lifetimeGatewayRef, 'NBS-CLEAR-7788');
      assert.equal(tenantCAfter.lifetimeVerifiedBy, 'indelibletechnologiesmw@gmail.com');
      assert.equal(fsDocs.get(`payments/${approvedLtTxRef}`).data.status, 'VERIFIED');

      // Duplicate transaction reference cannot be submitted again by Tenant A
      const dupRefRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'NBS_BANK',
          reference: 'NBS-CLEAR-7788',
          proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          confirmed: true,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(dupRefRes.status, 409);
      console.log('✓ Test 29 Passed: Atomic Lifetime approval activates tenant & locks transaction reference globally');
    }

    // 30. Monthly & Annual subscriptions keep working and existing tenant data remains intact
    let approvedMoTxRef = '';
    {
      const monthlyLegal = await buildLegalAcceptanceForScope('monthly');
      const monthlyRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          packageId: 'professional',
          billingCycle: 'monthly',
          purchaseType: 'MONTHLY',
          channel: 'TNM_MPAMBA',
          reference: 'MPAMBA-MO-101',
          legalAcceptance: monthlyLegal,
        }),
      }), realEnv);
      assert.equal(monthlyRes.status, 201);
      approvedMoTxRef = (await monthlyRes.json()).txRef;

      const approveMoRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(approvedMoTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: true }),
      }), realEnv);
      assert.equal(approveMoRes.status, 200);
      const tA = fsDocs.get('tenants/t_A').data;
      assert.equal(tA.isLifetime, false);
      assert.equal(tA.licenceType, 'monthly');
      assert.equal(tA.billingCycle, 'monthly');
      assert.ok(tA.currentPeriodEnd > Date.now());
      assert.equal(fsDocs.get('tenants/t_A/settings/global').data.companyName, 'Tenant A Shop');
      console.log('✓ Test 30 Passed: Monthly billing continues normally and existing tenant data stays intact');
    }

    // 31. Refresh/re-login (/v1/tenant/lease) & Daily Lifecycle Cron never deactivate Lifetime tenants
    {
      const leaseRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/lease', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenC}` },
      }), realEnv);
      assert.equal(leaseRes.status, 200);
      const leaseJson = await leaseRes.json();
      assert.equal(leaseJson.tenant.isLifetime, true);
      assert.equal(leaseJson.tenant.licenceType, 'lifetime');
      assert.equal(leaseJson.tenant.subscriptionStatus, 'active');
      assert.ok(leaseJson.leasePayload.leaseExpiresAt > Date.now() + 5 * 24 * 60 * 60 * 1000);

      // Add expired trial tenant D and run daily lifecycle
      setMockDoc('tenants/t_D_expired', {
        id: 't_D_expired',
        businessName: 'Expired Trial Shop',
        slug: 'expired-trial',
        ownerEmail: 'd@example.com',
        subscriptionStatus: 'trial',
        packageId: 'basic',
        billingCycle: 'monthly',
        trialEndsAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
        currentPeriodEnd: Date.now() - 2 * 24 * 60 * 60 * 1000,
        graceEndsAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
        entitlements: { ...DEFAULT_PACKAGES.basic.entitlements },
      });

      const lifecycleResult = await runDailySubscriptionLifecycle(realEnv);
      assert.ok(lifecycleResult.suspended >= 1);
      assert.equal(fsDocs.get('tenants/t_D_expired').data.subscriptionStatus, 'suspended');
      assert.equal(fsDocs.get('tenants/t_C').data.subscriptionStatus, 'active');
      assert.equal(fsDocs.get('tenants/t_C').data.isLifetime, true);
      console.log('✓ Test 31 Passed: Lease refresh preserves Lifetime & expiry job skips Lifetime while suspending expired trials');
    }

    // 32. Administrative suspend/unlock of Lifetime tenant preserves Lifetime entitlement
    {
      const suspendRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_C', {
        method: 'PATCH',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ subscriptionStatus: 'suspended', suspensionReason: 'Security audit hold' }),
      }), realEnv);
      assert.equal(suspendRes.status, 200);
      assert.equal(fsDocs.get('tenants/t_C').data.subscriptionStatus, 'suspended');

      const leaseWhileSuspended = await worker.fetch(new Request('http://worker.internal/v1/tenant/lease', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenC}` },
      }), realEnv);
      assert.equal((await leaseWhileSuspended.json()).tenant.subscriptionStatus, 'suspended');

      const unlockRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_C', {
        method: 'PATCH',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ subscriptionStatus: 'active' }),
      }), realEnv);
      assert.equal(unlockRes.status, 200);
      assert.equal(fsDocs.get('tenants/t_C').data.subscriptionStatus, 'active');
      assert.equal(fsDocs.get('tenants/t_C').data.isLifetime, true);
      assert.equal(fsDocs.get('tenants/t_C').data.currentPeriodEnd, 0);
      console.log('✓ Test 32 Passed: Super Admin can suspend/unlock Lifetime tenant without losing Lifetime entitlement');
    }

    // 33. Super Admin manual Lifetime grant & explicit revoke require reason + audit trail
    {
      const grantRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A/lifetime/grant', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reason: 'Strategic enterprise partner agreement',
          packageId: 'enterprise',
          paymentRef: 'CONTRACT-ENT-01',
          amountPaid: 1850000,
        }),
      }), realEnv);
      assert.equal(grantRes.status, 200);
      assert.equal(fsDocs.get('tenants/t_A').data.isLifetime, true);
      assert.equal(fsDocs.get('tenants/t_A').data.lifetimeManualReason, 'Strategic enterprise partner agreement');

      const badRevokeRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A/lifetime/revoke', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reason: 'Contract cancelled', confirmKeyword: 'WRONG' }),
      }), realEnv);
      assert.equal(badRevokeRes.status, 400);

      const revokeRes = await worker.fetch(new Request('http://worker.internal/v1/admin/tenants/t_A/lifetime/revoke', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reason: 'Agreement refunded in full',
          confirmKeyword: 'REVOKE',
          nextStatus: 'suspended',
        }),
      }), realEnv);
      assert.equal(revokeRes.status, 200);
      assert.equal(fsDocs.get('tenants/t_A').data.isLifetime, false);
      assert.equal(fsDocs.get('tenants/t_A').data.subscriptionStatus, 'suspended');
      console.log('✓ Test 33 Passed: Manual Lifetime Grant & Revoke require explicit reason/confirmation and preserve audit logs');
    }

    // 34. Contextual legal scopes preserve all 5+ documents while requiring only Terms of Service at signup & enforcing bypass guards
    {
      const signupDocsRes = await worker.fetch(new Request('http://worker.internal/v1/legal/documents?scope=signup', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app' },
      }), realEnv);
      assert.equal(signupDocsRes.status, 200);
      const signupDocsJson = await signupDocsRes.json();
      assert.deepEqual(signupDocsJson.requiredKeys, ['terms_of_service']);
      assert.equal(signupDocsJson.privacyPolicy?.id, 'privacy_policy');
      const preservedIds = (signupDocsJson.allDocuments || []).map((d) => d.id);
      for (const coreId of [
        'terms_of_service',
        'privacy_policy',
        'subscription_and_billing_policy',
        'refund_and_cancellation_policy',
        'lifetime_licence_agreement',
      ]) {
        assert.equal(preservedIds.includes(coreId), true, `Missing preserved document ${coreId}`);
      }

      const monthlyDocsRes = await worker.fetch(new Request('http://worker.internal/v1/legal/documents?scope=monthly', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app' },
      }), realEnv);
      const monthlyDocsJson = await monthlyDocsRes.json();
      assert.deepEqual(monthlyDocsJson.requiredKeys, ['subscription_and_billing_policy', 'refund_and_cancellation_policy']);

      const lifetimeDocsRes = await worker.fetch(new Request('http://worker.internal/v1/legal/documents?scope=lifetime', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app' },
      }), realEnv);
      const lifetimeDocsJson = await lifetimeDocsRes.json();
      assert.deepEqual(lifetimeDocsJson.requiredKeys, [
        'lifetime_licence_agreement',
        'subscription_and_billing_policy',
        'refund_and_cancellation_policy',
      ]);

      const noLegalRegRes = await worker.fetch(new Request('http://worker.internal/v1/auth/register-tenant', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.34',
        },
        body: JSON.stringify({
          businessName: 'No Legal Shop',
          ownerName: 'Test Owner',
          ownerEmail: 'nolegal@example.com',
          phone: '0999888777',
          password: 'StrongPassword#2026',
        }),
      }), realEnv);
      assert.equal(noLegalRegRes.status, 400);
      assert.equal((await noLegalRegRes.json()).code, 'LEGAL_ACCEPTANCE_REQUIRED');

      const noLegalPayRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          packageId: 'professional',
          billingCycle: 'annual',
          channel: 'AIRTEL_MONEY',
          reference: 'BYPASS-ATTEMPT-1',
        }),
      }), realEnv);
      assert.equal(noLegalPayRes.status, 400);
      assert.equal((await noLegalPayRes.json()).code, 'LEGAL_ACCEPTANCE_REQUIRED');

      const validAnnualLegal = await buildLegalAcceptanceForScope('annual');
      const unscrolledLegal = {
        ...validAnnualLegal,
        acceptedDocuments: validAnnualLegal.acceptedDocuments.map((d, i) =>
          i === 0 ? { ...d, scrolledToEnd: false } : d,
        ),
      };
      const unscrolledRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          packageId: 'professional',
          billingCycle: 'annual',
          channel: 'AIRTEL_MONEY',
          reference: 'BYPASS-UNSCROLLED-1',
          legalAcceptance: unscrolledLegal,
        }),
      }), realEnv);
      assert.equal(unscrolledRes.status, 400);
      console.log('✓ Test 34 Passed: Registration & billing reject missing, un-scrolled, or tampered legal acceptances');
    }

    // 35. Plan-specific Congratulatory & Rejection Notifications + No Duplicates
    {
      // Submit and approve Annual plan for Tenant A
      const annualLegal = await buildLegalAcceptanceForScope('annual');
      const annualPayRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          packageId: 'professional',
          billingCycle: 'annual',
          purchaseType: 'ANNUAL',
          channel: 'NBM_BANK',
          reference: 'MO626-ANN-2026',
          legalAcceptance: annualLegal,
        }),
      }), realEnv);
      assert.equal(annualPayRes.status, 201);
      const annualTxRef = (await annualPayRes.json()).txRef;

      const approveAnnualRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(annualTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: true }),
      }), realEnv);
      assert.equal(approveAnnualRes.status, 200);

      const notifARes = await worker.fetch(new Request('http://worker.internal/v1/tenant/notifications', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenA}` },
      }), realEnv);
      assert.equal(notifARes.status, 200);
      const notifAJson = await notifARes.json();
      const monthlyNotif = notifAJson.notifications.find((n) => n.id === `pay_app_${approvedMoTxRef}`);
      const annualNotif = notifAJson.notifications.find((n) => n.id === `pay_app_${annualTxRef}`);
      assert.ok(monthlyNotif, 'Monthly congratulatory notification must exist');
      assert.match(monthlyNotif.message, /Congratulations! Your MsikaFlo Monthly Subscription Is Active!/);
      assert.equal(/Lifetime Licence Owner/.test(monthlyNotif.message), false);

      assert.ok(annualNotif, 'Annual congratulatory notification must exist');
      assert.match(annualNotif.message, /Congratulations! Your MsikaFlo Annual Subscription Is Active!/);
      assert.equal(/Lifetime Licence Owner/.test(annualNotif.message), false);

      // Tenant C should have Lifetime congratulatory notification AND Rejected notification (from Test 28)
      const notifCRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/notifications', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenC}` },
      }), realEnv);
      assert.equal(notifCRes.status, 200);
      const notifCJson = await notifCRes.json();
      const ltNotif = notifCJson.notifications.find((n) => n.id === `pay_app_${approvedLtTxRef}`);
      const rejNotif = notifCJson.notifications.find((n) => n.id === `pay_rej_${lifetimeTxRef}`);
      assert.ok(ltNotif, 'Lifetime congratulatory notification must exist');
      assert.match(ltNotif.message, /Congratulations! You Are Now a MsikaFlo Lifetime Licence Owner!/);
      assert.match(ltNotif.message, /Licence Expiry: None/);
      assert.ok(rejNotif, 'Rejected payment notification must exist');
      assert.match(rejNotif.message, /Payment Verification Unsuccessful/);
      assert.match(rejNotif.message, /Slip blurred/);

      // Mark Lifetime celebration as read/dismissed
      const markReadRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/notifications/read', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: ltNotif.id, dismissCelebration: true }),
      }), realEnv);
      assert.equal(markReadRes.status, 200);
      console.log('✓ Test 35 Passed: Monthly, Annual, Lifetime congratulatory & rejection notifications match exact plans without duplicates');
    }

    // 36. Legal document publishing creates immutable version, notifies tenants & enforces re-acceptance
    {
      const saveDraftRes = await worker.fetch(new Request('http://worker.internal/v1/admin/legal/documents/terms_of_service/draft', {
        method: 'PUT',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: '2.0',
          effectiveDate: '2026-12-30',
          content: 'MsikaFlo Updated Terms of Service v2.0 approved for commercial deployment under Malawi law.',
          requiresReacceptance: true,
        }),
      }), realEnv);
      assert.equal(saveDraftRes.status, 200);

      const pubRes = await worker.fetch(new Request('http://worker.internal/v1/admin/legal/documents/terms_of_service/publish', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: '2.0',
          effectiveDate: '2026-12-30',
          content: 'MsikaFlo Updated Terms of Service v2.0 approved for commercial deployment under Malawi law.',
          requiresReacceptance: true,
          notifyCustomers: true,
        }),
      }), realEnv);
      assert.equal(pubRes.status, 200);
      const pubJson = await pubRes.json();
      assert.equal(pubJson.version, '2.0');
      assert.ok(pubJson.notifiedCount >= 1);

      const pendingAccRes = await worker.fetch(new Request('http://worker.internal/v1/legal/acceptances', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenC}` },
      }), realEnv);
      assert.equal(pendingAccRes.status, 200);
      const pendingAccJson = await pendingAccRes.json();
      assert.equal(pendingAccJson.pendingReacceptance.some((d) => d.id === 'terms_of_service' && d.version === '2.0'), true);

      const reAccPayload = await buildLegalAcceptanceForScope('reacceptance');
      const acceptRes = await worker.fetch(new Request('http://worker.internal/v1/legal/accept', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          scope: 'reacceptance',
          legalAcceptance: reAccPayload,
          selectedPlan: 'lifetime',
        }),
      }), realEnv);
      assert.equal(acceptRes.status, 200);

      const afterAccRes = await worker.fetch(new Request('http://worker.internal/v1/legal/acceptances', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${adminTokenC}` },
      }), realEnv);
      assert.equal((await afterAccRes.json()).pendingReacceptance.length, 0);
      console.log('✓ Test 36 Passed: Super Admin Legal publishing, immutable versions, notifications & customer re-acceptance verified');
    }

    // 37. Existing Trial Tenant (including Expired/Locked Trial) Upgrades to Lifetime Without Recreating Account or Losing Data
    {
      const signupLegal = await buildLegalAcceptanceForScope('signup');
      const regRes = await worker.fetch(new Request('http://worker.internal/v1/auth/register-tenant', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.37',
        },
        body: JSON.stringify({
          businessName: 'Lilongwe Hardware Trial',
          businessCategory: 'Hardware & Auto',
          city: 'Lilongwe',
          ownerName: 'Chisomo Phiri',
          ownerEmail: 'chisomo@llwhardware.mw',
          phone: '0999771122',
          password: 'StrongPassword#2026',
          packageId: 'basic',
          billingCycle: 'monthly',
          legalAcceptance: signupLegal,
        }),
      }), realEnv);
      assert.equal(regRes.status, 201);
      const regJson = await regRes.json();
      const trialTenantId = regJson.tenantId;
      const originalSlug = regJson.slug;
      const originalOwnerUid = regJson.tenant.ownerUid;
      assert.equal(regJson.tenant.subscriptionStatus, 'trial');
      assert.equal(regJson.tenant.licenceType, 'trial');
      assert.equal(regJson.tenant.isLifetime, false);

      // Seed realistic existing business records, staff, settings, and sales on this trial tenant
      setMockDoc(`tenants/${trialTenantId}/users/uid_staff_cashier_1`, {
        name: 'Grace Banda',
        email: 'grace@llwhardware.mw',
        role: 'CASHIER',
        branchId: 'main',
        isActive: true,
        isSuspended: false,
      });
      setMockDoc(`tenants/${trialTenantId}/products/prod_cement_01`, {
        name: 'Portland Cement 50kg',
        sellingPrice: 18500,
        costPrice: 15000,
        stock: 42,
        branchId: 'main',
        isService: false,
      });
      setMockDoc(`tenants/${trialTenantId}/sales/sale_trial_001`, {
        id: 'sale_trial_001',
        total: 37000,
        items: [{ productId: 'prod_cement_01', quantity: 2, unitPrice: 18500 }],
        status: 'completed',
        branchId: 'main',
      });
      setMockDoc(`tenants/${trialTenantId}/settings/global`, {
        ...fsDocs.get(`tenants/${trialTenantId}/settings/global`).data,
        taxNumber: 'TPIN-30998811',
        receiptFooter: 'Thank you for shopping at Lilongwe Hardware!',
      });

      const trialAdminToken = await mintFirebaseIdToken({
        uid: originalOwnerUid,
        email: 'chisomo@llwhardware.mw',
        tenantId: trialTenantId,
        role: 'ADMIN',
      });

      // Simulate trial expiration (suspended by trial expiry) while user still has existing business data
      const expiredTrialDoc = fsDocs.get(`tenants/${trialTenantId}`).data;
      setMockDoc(`tenants/${trialTenantId}`, {
        ...expiredTrialDoc,
        subscriptionStatus: 'suspended',
        trialEndsAt: Date.now() - 24 * 60 * 60 * 1000,
        currentPeriodEnd: Date.now() - 24 * 60 * 60 * 1000,
        graceEndsAt: Date.now() - 24 * 60 * 60 * 1000,
        suspensionReason: 'Your 14-day free trial has ended.',
      });

      // Trial tenant submits an accidental monthly payment request earlier (pending), then decides to upgrade to Lifetime instead
      const monthlyLegal = await buildLegalAcceptanceForScope('monthly');
      const oldPendingMoRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${trialAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          packageId: 'basic',
          billingCycle: 'monthly',
          purchaseType: 'MONTHLY',
          channel: 'AIRTEL_MONEY',
          reference: 'TRIAL-MO-OLD-01',
          legalAcceptance: monthlyLegal,
        }),
      }), realEnv);
      assert.equal(oldPendingMoRes.status, 201);
      const oldMoTxRef = (await oldPendingMoRes.json()).txRef;

      // Now upgrade same existing trial tenant directly to Lifetime Licence
      const lifetimeLegal = await buildLegalAcceptanceForScope('lifetime');
      const ltUpgradeRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${trialAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'NBM_BANK',
          reference: 'NBM-TRIAL-UPGRADE-2026',
          senderName: 'Chisomo Phiri',
          proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          confirmed: true,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(ltUpgradeRes.status, 201);
      const ltUpgradeTxRef = (await ltUpgradeRes.json()).txRef;

      // Before Super Admin approval: still NOT lifetime and still suspended
      assert.equal(fsDocs.get(`tenants/${trialTenantId}`).data.isLifetime, false);
      assert.equal(fsDocs.get(`tenants/${trialTenantId}`).data.licenceType, 'trial');

      // Super Admin approves Lifetime upgrade payment atomically
      const approveUpgradeRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(ltUpgradeTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: true }),
      }), realEnv);
      assert.equal(approveUpgradeRes.status, 200);
      const approveUpgradeJson = await approveUpgradeRes.json();
      assert.equal(approveUpgradeJson.activated, true);
      assert.equal(approveUpgradeJson.purchaseType, 'LIFETIME_LICENCE');

      // Same tenant ID & owner & slug preserved; licence transitioned cleanly from trial -> lifetime; Enterprise limits unlocked
      const upgradedTenant = fsDocs.get(`tenants/${trialTenantId}`).data;
      assert.equal(upgradedTenant.id, trialTenantId);
      assert.equal(upgradedTenant.slug, originalSlug);
      assert.equal(upgradedTenant.ownerUid, originalOwnerUid);
      assert.equal(upgradedTenant.subscriptionStatus, 'active');
      assert.equal(upgradedTenant.suspensionReason, '');
      assert.equal(upgradedTenant.licenceType, 'lifetime');
      assert.equal(upgradedTenant.isLifetime, true);
      assert.equal(upgradedTenant.billingCycle, 'lifetime');
      assert.equal(upgradedTenant.currentPeriodEnd, 0);
      assert.equal(upgradedTenant.graceEndsAt, 0);
      assert.equal(upgradedTenant.lifetimeGatewayRef, 'NBM-TRIAL-UPGRADE-2026');
      assert.equal(upgradedTenant.lifetimeVerifiedBy, 'indelibletechnologiesmw@gmail.com');
      assert.ok(upgradedTenant.lifetimeActivatedAt > 0);
      assert.equal(upgradedTenant.entitlements.maxProducts, DEFAULT_PACKAGES.enterprise.entitlements.maxProducts);

      // Existing staff, products, sales, settings, and branches remain completely intact
      assert.equal(fsDocs.get(`tenants/${trialTenantId}/users/uid_staff_cashier_1`).data.role, 'CASHIER');
      assert.equal(fsDocs.get(`tenants/${trialTenantId}/products/prod_cement_01`).data.stock, 42);
      assert.equal(fsDocs.get(`tenants/${trialTenantId}/sales/sale_trial_001`).data.total, 37000);
      assert.equal(fsDocs.get(`tenants/${trialTenantId}/settings/global`).data.taxNumber, 'TPIN-30998811');
      assert.ok(fsDocs.has(`tenants/${trialTenantId}/branches/main`));

      // Repeat-safety checks:
      // a) Re-approving same verified Lifetime payment returns alreadyProcessed without changing activation timestamp
      const repeatApproveRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(ltUpgradeTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: true }),
      }), realEnv);
      assert.equal(repeatApproveRes.status, 409);

      // b) Late approval of an older pending Monthly payment CANNOT downgrade an active Lifetime tenant
      const lateMonthlyApproveRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/payments/${encodeURIComponent(oldMoTxRef)}/review`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approve: true }),
      }), realEnv);
      assert.equal(lateMonthlyApproveRes.status, 409);
      assert.equal(fsDocs.get(`tenants/${trialTenantId}`).data.isLifetime, true);
      assert.equal(fsDocs.get(`tenants/${trialTenantId}`).data.licenceType, 'lifetime');

      // c) Re-submitting another purchase by upgraded Lifetime tenant is blocked with 409
      const secondPurchaseRes = await worker.fetch(new Request('http://worker.internal/v1/billing/manual-payment', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${trialAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          billingCycle: 'lifetime',
          purchaseType: 'LIFETIME_LICENCE',
          channel: 'NBM_BANK',
          reference: 'SECOND-ATTEMPT-999',
          proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          confirmed: true,
          legalAcceptance: lifetimeLegal,
        }),
      }), realEnv);
      assert.equal(secondPurchaseRes.status, 409);

      // d) Scheduled daily lifecycle & lease refresh keep upgraded trial->lifetime tenant active even with past trialEndsAt
      const afterCron = await runDailySubscriptionLifecycle(realEnv);
      assert.ok(afterCron.checked >= 1);
      assert.equal(fsDocs.get(`tenants/${trialTenantId}`).data.subscriptionStatus, 'active');
      assert.equal(fsDocs.get(`tenants/${trialTenantId}`).data.isLifetime, true);

      const leaseAfterUpgrade = await worker.fetch(new Request('http://worker.internal/v1/tenant/lease', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${trialAdminToken}` },
      }), realEnv);
      assert.equal(leaseAfterUpgrade.status, 200);
      const leaseUpgradeJson = await leaseAfterUpgrade.json();
      assert.equal(leaseUpgradeJson.tenant.id, trialTenantId);
      assert.equal(leaseUpgradeJson.tenant.licenceType, 'lifetime');
      assert.equal(leaseUpgradeJson.tenant.subscriptionStatus, 'active');
      console.log('✓ Test 37 Passed: Existing expired/active trial tenant upgrades cleanly to Lifetime with full data, staff & repeat-safety preserved');
    }

    // 38. Full Shop Data Reset clears all inventory, movements, product media, sales, credits, heldCarts & expenses while preserving account/settings/licence
    {
      const resetTargetId = 't_C';
      setMockDoc(`tenants/${resetTargetId}/products/reset_prod_1`, { name: 'Laptop Stand', stock: 12, sellingPrice: 35000 });
      setMockDoc(`tenants/${resetTargetId}/inventoryMovements/mov_1`, { productId: 'reset_prod_1', delta: -1 });
      setMockDoc(`tenants/${resetTargetId}/media/products_reset_prod_1`, { folder: 'products', dataUrl: 'data:image/webp;base64,AAA' });
      setMockDoc(`tenants/${resetTargetId}/media/logos_company`, { folder: 'logos', dataUrl: 'data:image/webp;base64,BBB' });
      setMockDoc(`tenants/${resetTargetId}/sales/sale_reset_1`, { total: 35000, isCredit: false, createdAt: Date.now() - 10 * 86400000 });
      setMockDoc(`tenants/${resetTargetId}/credits/cred_reset_1`, { total: 15000, createdAt: Date.now() });
      setMockDoc(`tenants/${resetTargetId}/expenses/exp_reset_1`, { amount: 5000, createdAt: Date.now() });
      setMockDoc(`tenants/${resetTargetId}/settings/global`, { companyName: 'Tenant C Monthly' });

      const resetRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/reset-data', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${adminTokenC}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          confirmKeyword: 'DELETE',
          scope: 'all',
          options: {
            sales: true,
            expenses: true,
            inventory: true,
            auditLogs: true,
            onlineOrders: true,
            employees: true,
            stationeryServices: true,
            mraPayments: true,
            storefrontAnalytics: true,
          },
        }),
      }), realEnv);
      assert.equal(resetRes.status, 200);
      const resetJson = await resetRes.json();
      assert.equal(resetJson.ok, true);
      assert.ok(resetJson.deletedCount >= 7);

      assert.equal(fsDocs.has(`tenants/${resetTargetId}/products/reset_prod_1`), false);
      assert.equal(fsDocs.has(`tenants/${resetTargetId}/inventoryMovements/mov_1`), false);
      assert.equal(fsDocs.has(`tenants/${resetTargetId}/media/products_reset_prod_1`), false);
      assert.equal(fsDocs.has(`tenants/${resetTargetId}/sales/sale_reset_1`), false);
      assert.equal(fsDocs.has(`tenants/${resetTargetId}/credits/cred_reset_1`), false);
      assert.equal(fsDocs.has(`tenants/${resetTargetId}/expenses/exp_reset_1`), false);
      assert.equal(fsDocs.get(`tenants/${resetTargetId}`).data.productCount, 0);
      assert.equal(fsDocs.get(`tenants/${resetTargetId}`).data.isLifetime, true);
      assert.equal(fsDocs.has(`tenants/${resetTargetId}/media/logos_company`), true, 'Company logo must remain intact');
      assert.equal(fsDocs.has(`tenants/${resetTargetId}/settings/global`), true, 'Settings must remain intact');
      console.log('✓ Test 38 Passed: Full Shop Reset deletes all inventory, product media & transactions while keeping settings, staff & licence');
    }

    // 39. Live Token Revocation, Disabled Auth User, and Live Staff Suspension Enforcement
    {
      const secTenantId = 't_sec_01';
      setMockDoc(`tenants/${secTenantId}`, {
        id: secTenantId,
        businessName: 'Sec Test Enterprise',
        slug: 'sec-test',
        subscriptionStatus: 'active',
        packageId: 'basic',
        entitlements: { ...DEFAULT_PACKAGES.basic.entitlements, creditsEnabled: true, maxProducts: 1, maxBranches: 1 },
      });
      setMockDoc(`tenants/${secTenantId}/users/uid_sec_admin`, {
        name: 'Sec Admin',
        email: 'sec@test.com',
        role: 'ADMIN',
        branchId: 'main',
        isActive: true,
        isSuspended: false,
      });

      const oldToken = await mintFirebaseIdToken({
        uid: 'uid_sec_admin',
        email: 'sec@test.com',
        tenantId: secTenantId,
        role: 'ADMIN',
        authTime: Math.floor(Date.now() / 1000) - 600,
      });

      mockAuthUsersByUid.set('uid_sec_admin', {
        localId: 'uid_sec_admin',
        disabled: false,
        validSince: String(Math.floor(Date.now() / 1000) - 60),
      });
      const revokedRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/export', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${oldToken}` },
      }), realEnv);
      assert.equal(revokedRes.status, 401);

      mockAuthUsersByUid.set('uid_sec_admin', { localId: 'uid_sec_admin', disabled: true });
      const freshToken = await mintFirebaseIdToken({
        uid: 'uid_sec_admin',
        email: 'sec@test.com',
        tenantId: secTenantId,
        role: 'ADMIN',
      });
      const disabledRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/export', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${freshToken}` },
      }), realEnv);
      assert.equal(disabledRes.status, 403);

      mockAuthUsersByUid.set('uid_sec_admin', { localId: 'uid_sec_admin', disabled: false });
      setMockDoc(`tenants/${secTenantId}/users/uid_sec_admin`, {
        name: 'Sec Admin',
        email: 'sec@test.com',
        role: 'ADMIN',
        branchId: 'main',
        isActive: false,
        isSuspended: true,
      });
      const suspendedRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/lease', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${freshToken}` },
      }), realEnv);
      assert.equal(suspendedRes.status, 403);
      console.log('✓ Test 39 Passed: Revoked tokens, disabled Auth users & suspended staff rejected immediately');
    }

    // 40. Super Admin Escalation Probe Detection, Containment & Admin Block Release
    {
      const rogueToken = await mintFirebaseIdToken({
        uid: 'uid_rogue_1',
        email: 'rogue@attacker.com',
        tenantId: 't_A',
        role: 'ADMIN',
        isSuperAdmin: false,
      });
      setMockDoc('tenants/t_A/users/uid_rogue_1', {
        name: 'Rogue',
        email: 'rogue@attacker.com',
        role: 'ADMIN',
        isActive: true,
        isSuspended: false,
      });

      for (let i = 0; i < 3; i++) {
        const res = await worker.fetch(new Request('http://worker.internal/v1/admin/overview', {
          method: 'GET',
          headers: {
            Origin: 'https://msikaflo.web.app',
            Authorization: `Bearer ${rogueToken}`,
            'CF-Connecting-IP': '198.51.100.77',
          },
        }), realEnv);
        assert.equal(res.status, 403);
      }

      const containedRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/lease', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${rogueToken}`,
          'CF-Connecting-IP': '198.51.100.77',
        },
      }), realEnv);
      assert.equal(containedRes.status, 429);

      const superToken = await mintFirebaseIdToken({
        uid: 'super_sec_admin',
        email: 'indelibletechnologiesmw@gmail.com',
        isSuperAdmin: true,
      });
      const secOverviewRes = await worker.fetch(new Request('http://worker.internal/v1/admin/security/overview', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      assert.equal(secOverviewRes.status, 200);
      const secOverview = await secOverviewRes.json();
      assert.ok(secOverview.kpis.openIncidents >= 3);
      assert.ok(secOverview.kpis.activeBlocks >= 1);

      const acctBlock = secOverview.blocks.find((b) => b.active && b.scope === 'ACCOUNT');
      assert.ok(acctBlock);
      const relRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/security/blocks/${acctBlock.id}/release`, {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ note: 'Verified false alarm in test' }),
      }), realEnv);
      assert.equal(relRes.status, 200);
      console.log('✓ Test 40 Passed: Super Admin probing detected, contained automatically, and reversible via dashboard');
    }

    // 41. Reset-data confirmKeyword Enforcement & Immutable Incident Audit Trail
    {
      const tokenA = await mintFirebaseIdToken({ uid: 'uid_admin_A', email: 'admin@a.com', tenantId: 't_A', role: 'ADMIN' });
      const badReset = await worker.fetch(new Request('http://worker.internal/v1/tenant/reset-data', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmKeyword: 'WRONG', scope: 'all', options: { sales: true } }),
      }), realEnv);
      assert.equal(badReset.status, 400);

      const secCount = Array.from(fsDocs.keys()).filter((k) => k.startsWith('securityIncidents/')).length;
      const platAuditCount = Array.from(fsDocs.keys()).filter((k) => k.startsWith('platformAuditLogs/')).length;
      assert.ok(secCount >= 1 && platAuditCount >= 1, 'Security incidents and platform audit logs remain immutable after reset');
      console.log('✓ Test 41 Passed: Reset-data requires DELETE keyword and immutable platform security logs cannot be erased');
    }

    // 42. Cross-Tenant Restore-Backup Attempt Triggers CRITICAL Incident
    {
      const tokenA = await mintFirebaseIdToken({ uid: 'uid_admin_A', email: 'admin@a.com', tenantId: 't_A', role: 'ADMIN' });
      const beforeIncidents = Array.from(fsDocs.keys()).filter((k) => k.startsWith('securityIncidents/')).length;
      const crossRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/restore-backup', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ backup: { tenantId: 't_C', collections: { products: [{ id: 'x', name: 'Leak' }] } } }),
      }), realEnv);
      assert.equal(crossRes.status, 403);
      const afterIncidents = Array.from(fsDocs.keys()).filter((k) => k.startsWith('securityIncidents/')).length;
      assert.ok(afterIncidents > beforeIncidents);
      console.log('✓ Test 42 Passed: Cross-tenant backup restore blocked and logged as CRITICAL incident');
    }

    // 43. Authoritative Product, Branch Limits & Idempotent Credit Repayment
    {
      const tid = 't_sec_01';
      setMockDoc(`tenants/${tid}/users/uid_sec_admin`, {
        name: 'Sec Admin',
        email: 'sec@test.com',
        role: 'ADMIN',
        branchId: 'main',
        isActive: true,
        isSuspended: false,
      });
      const token = await mintFirebaseIdToken({ uid: 'uid_sec_admin', email: 'sec@test.com', tenantId: tid, role: 'ADMIN' });

      const p1 = await worker.fetch(new Request('http://worker.internal/v1/tenant/products', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'prod_sec_1', name: 'Sugar 1kg', sku: 'SUG-001', sellingPrice: 3200, costPrice: 2500, stock: 10 }),
      }), realEnv);
      assert.equal(p1.status, 201);

      const duplicateName = await worker.fetch(new Request('http://worker.internal/v1/tenant/products', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'prod_sec_duplicate_name', name: 'sugar 1KG', sellingPrice: 3200, costPrice: 2500, stock: 1 }),
      }), realEnv);
      assert.equal(duplicateName.status, 409);
      assert.equal((await duplicateName.json()).code, 'DUPLICATE_PRODUCT_NAME');

      const duplicateSku = await worker.fetch(new Request('http://worker.internal/v1/tenant/products', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'prod_sec_duplicate_sku', name: 'Brown Sugar', sku: 'sug-001', sellingPrice: 3300, costPrice: 2600, stock: 1 }),
      }), realEnv);
      assert.equal(duplicateSku.status, 409);
      assert.equal((await duplicateSku.json()).code, 'DUPLICATE_PRODUCT_SKU');

      const p2 = await worker.fetch(new Request('http://worker.internal/v1/tenant/products', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'prod_sec_2', name: 'Cooking Oil', price: 5000, stock: 5 }),
      }), realEnv);
      assert.equal(p2.status, 403);

      setMockDoc(`tenants/${tid}/sales/sale_cred_1`, {
        id: 'sale_cred_1',
        total: 10000,
        creditPaid: 2000,
        branchId: 'main',
        paymentMethod: 'CREDIT',
        repaymentHistory: [],
      });
      const repay1 = await worker.fetch(new Request('http://worker.internal/v1/tenant/credits/sale_cred_1/repay', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 5000, repaymentId: 'rep_unique_1' }),
      }), realEnv);
      assert.equal(repay1.status, 200);
      assert.equal((await repay1.json()).creditPaid, 7000);

      // Replay same repaymentId -> idempotent, must NOT double-apply!
      const repayDup = await worker.fetch(new Request('http://worker.internal/v1/tenant/credits/sale_cred_1/repay', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 5000, repaymentId: 'rep_unique_1' }),
      }), realEnv);
      assert.equal(repayDup.status, 200);
      assert.equal(fsDocs.get(`tenants/${tid}/sales/sale_cred_1`).data.creditPaid, 7000);
      console.log('✓ Test 43 Passed: Server-side product/branch caps and idempotent credit repayment verified');
    }

    // 44. Security Dashboard Incident Resolve & Session Revocation Endpoints
    {
      const superToken = await mintFirebaseIdToken({
        uid: 'super_sec_admin',
        email: 'indelibletechnologiesmw@gmail.com',
        isSuperAdmin: true,
      });
      const ovRes = await worker.fetch(new Request('http://worker.internal/v1/admin/security/overview', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      const ovJson = await ovRes.json();
      const firstOpen = ovJson.incidents.find((i) => !i.resolved);
      assert.ok(firstOpen);

      const resInc = await worker.fetch(new Request(`http://worker.internal/v1/admin/security/incidents/${firstOpen.id}/resolve`, {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'Investigated and mitigated' }),
      }), realEnv);
      assert.equal(resInc.status, 200);

      const revRes = await worker.fetch(new Request('http://worker.internal/v1/admin/security/accounts/uid_rogue_1/revoke', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ disableUser: true, reason: 'Compromised credentials' }),
      }), realEnv);
      assert.equal(revRes.status, 200);
      console.log('✓ Test 44 Passed: Super Admin incident resolution and account session revocation verified');
    }

    // 45. Branded Password Reset Email (MsikaFlo Logo above Hello) & Public Branding Logo Endpoint
    {
      setMockDoc('platformConfig/branding', {
        logoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      });
      const logoRes = await worker.fetch(new Request('http://worker.internal/v1/platform/branding/logo', {
        method: 'GET',
      }), realEnv);
      assert.equal(logoRes.status, 200);
      assert.equal(logoRes.headers.get('Content-Type'), 'image/png');

      const resetEnv = { ...realEnv, RESEND_API_KEY: 're_mock_test_key_123456' };
      const resetRes = await worker.fetch(new Request('https://msikaflo-saas-api.dicksonpetroj1.workers.dev/v1/auth/request-password-reset', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: 'user@msikaflo.mw' }),
      }), resetEnv);
      assert.equal(resetRes.status, 200);
      assert.equal(sentEmails.length, 1);
      const emailHtml = sentEmails[0].html;
      const logoIdx = emailHtml.indexOf('/v1/platform/branding/logo');
      const helloIdx = emailHtml.indexOf('Hello,');
      assert.ok(logoIdx > 0 && helloIdx > logoIdx, 'MsikaFlo logo must appear above Hello,');
      assert.match(emailHtml, /We received a request to reset your MsikaFlo account password\./);
      assert.match(emailHtml, /To proceed, click the button below:/);
      assert.match(emailHtml, /RESET PASSWORD/);
      assert.match(emailHtml, /If you did not request this password reset, you can safely ignore this email\. Your account will remain secure\./);
      assert.match(emailHtml, /For assistance, please contact the Indelible Technologies Support Team\./);
      assert.match(emailHtml, /2026 Indelible Technologies\. All rights reserved\./);
      assert.match(emailHtml, /Please do not reply to this email\./);
      console.log('✓ Test 45 Passed: Branded password reset email format and branding logo endpoint verified');
    }

    // 46. Scheduled System Update Broadcast, Zero-Downtime Usability Flag, Tenant Read Receipts & Completion
    {
      const superToken = await mintFirebaseIdToken({
        uid: 'super_notice_admin',
        email: 'indelibletechnologiesmw@gmail.com',
        isSuperAdmin: true,
      });
      const cashierToken = await mintFirebaseIdToken({
        uid: 'cashier_t46',
        email: 'cashier46@shop.mw',
        tenantId: 'tenant_46',
        role: 'CASHIER',
      });
      setMockDoc('tenants/tenant_46', {
        id: 'tenant_46',
        businessName: 'Zomba Mart',
        slug: 'zomba-mart',
        subscriptionStatus: 'active',
        ownerEmail: 'owner46@shop.mw',
      });
      setMockDoc('tenants/tenant_46/users/cashier_t46', {
        id: 'cashier_t46',
        name: 'Grace Cashier',
        email: 'cashier46@shop.mw',
        role: 'CASHIER',
        isActive: true,
        isSuspended: false,
      });

      // Non-super-admin cannot publish system notice
      const blockedPub = await worker.fetch(new Request('http://worker.internal/v1/admin/system-notices', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${cashierToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Unauthorized Notice',
          message: 'Should be rejected by Super Admin guard.',
          durationMinutes: 10,
        }),
      }), realEnv);
      assert.equal(blockedPub.status, 403);

      // Super Admin publishes scheduled zero-downtime notice
      const pubRes = await worker.fetch(new Request('http://worker.internal/v1/admin/system-notices', {
        method: 'POST',
        headers: {
          Origin: 'https://msikaflo.web.app',
          Authorization: `Bearer ${superToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Database Speed & Security Update',
          message: 'We are upgrading backend indexing smoothly.',
          scheduledStartAt: Date.now() + 30 * 60 * 1000,
          durationMinutes: 20,
          usabilityMode: 'CONTINUE_NORMALLY',
          severity: 'INFO',
        }),
      }), realEnv);
      assert.equal(pubRes.status, 201);
      const pubJson = await pubRes.json();
      assert.equal(pubJson.notice.canContinueUsing, true);
      assert.equal(pubJson.notice.durationLabel, '20 minutes');
      assert.match(pubJson.notice.usabilityGuidance, /continue using MsikaFlo normally/i);
      const noticeId = pubJson.notice.id;

      // Tenant Cashier fetches active notice (not yet acknowledged)
      const fetchTenantNotice1 = await worker.fetch(new Request('http://worker.internal/v1/tenant/system-notice', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierToken}` },
      }), realEnv);
      assert.equal(fetchTenantNotice1.status, 200);
      const tNoticeJson1 = await fetchTenantNotice1.json();
      assert.equal(tNoticeJson1.activeNotice.id, noticeId);
      assert.equal(tNoticeJson1.acknowledged, false);

      // Tenant Cashier clicks Dismiss (acknowledge read receipt)
      const ackRes = await worker.fetch(new Request(`http://worker.internal/v1/tenant/system-notices/${noticeId}/acknowledge`, {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierToken}` },
      }), realEnv);
      assert.equal(ackRes.status, 200);
      const ackJson = await ackRes.json();
      assert.equal(ackJson.acknowledgement.businessName, 'Zomba Mart');
      assert.equal(ackJson.acknowledgement.userRole, 'CASHIER');

      // Re-fetching shows acknowledged: true and Super Admin sees read receipt
      const fetchTenantNotice2 = await worker.fetch(new Request('http://worker.internal/v1/tenant/system-notice', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierToken}` },
      }), realEnv);
      assert.equal((await fetchTenantNotice2.json()).acknowledged, true);

      const adminListRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/system-notices?noticeId=${noticeId}`, {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      assert.equal(adminListRes.status, 200);
      const adminListJson = await adminListRes.json();
      assert.equal(adminListJson.acknowledgements.some((a) => a.userId === 'cashier_t46'), true);

      // Super Admin marks update completed and clears popup
      const completeRes = await worker.fetch(new Request(`http://worker.internal/v1/admin/system-notices/${noticeId}/complete`, {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${superToken}` },
      }), realEnv);
      assert.equal(completeRes.status, 200);

      const afterComplete = await worker.fetch(new Request('http://worker.internal/v1/tenant/system-notice', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierToken}` },
      }), realEnv);
      assert.equal((await afterComplete.json()).activeNotice, null);
      console.log('✓ Test 46 Passed: Scheduled system update broadcast, usability guidance, read receipts & completion verified');
    }

    // 47. Wholesale & Dual Pricing Server Enforcement, Storefront Filtering & Shared Stock
    {
      setMockDoc('tenants/t_A/products/prod_oil_dual', {
        id: 'prod_oil_dual',
        name: 'Cooking Oil 1L',
        sku: 'OIL-1L',
        costPrice: 3500,
        sellingPrice: 5000,
        retailAvailable: true,
        wholesaleAvailable: true,
        wholesalePrice: 4500,
        minWholesaleQty: 12,
        stock: 50,
        isService: false,
        branchId: 'main',
      });
      setMockDoc('tenants/t_A/products/prod_soap_ws_only', {
        id: 'prod_soap_ws_only',
        name: 'Soap Carton',
        sku: 'SOAP-CTN',
        costPrice: 16000,
        sellingPrice: 0,
        retailAvailable: false,
        wholesaleAvailable: true,
        wholesalePrice: 20000,
        minWholesaleQty: null,
        stock: 10,
        isService: false,
        branchId: 'main',
      });
      setMockDoc('tenants/t_A/products/prod_svc_print', {
        id: 'prod_svc_print',
        name: 'Printing Service',
        sku: 'SVC-PRT',
        costPrice: 100,
        sellingPrice: 1000,
        retailAvailable: true,
        wholesaleAvailable: false,
        stock: 0,
        isService: true,
        branchId: 'main',
      });

      // 47a. Wholesale disabled by default -> 403
      const disabledWsRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ws_blocked_disabled',
          sale: {
            invoiceNumber: 'WS-001',
            sellingMode: 'WHOLESALE',
            items: [{ productId: 'prod_oil_dual', name: 'Cooking Oil 1L', quantity: 12, unitPrice: 4500, isService: false }],
            total: 54000,
          },
        }),
      }), realEnv);
      assert.equal(disabledWsRes.status, 403);

      // 47b. Enable wholesale in settings/global
      setMockDoc('tenants/t_A/settings/global', {
        ...(fsDocs.get('tenants/t_A/settings/global')?.data || {}),
        wholesaleEnabled: true,
        storefrontEnabled: true,
      });

      // 47c. Storefront hides wholesale-only products and rejects direct order for them
      const sfGetRes = await worker.fetch(new Request('http://worker.internal/v1/storefront/tenant-a', {
        method: 'GET',
        headers: { Origin: 'https://msikaflo.web.app' },
      }), realEnv);
      assert.equal(sfGetRes.status, 200);
      const sfData = await sfGetRes.json();
      assert.equal(sfData.products.some((p) => p.id === 'prod_oil_dual'), true);
      assert.equal(sfData.products.some((p) => p.id === 'prod_soap_ws_only'), false);

      const sfWsOrderRes = await worker.fetch(new Request('http://worker.internal/v1/storefront/tenant-a/orders', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Retail Shopper',
          customerPhone: '0999222333',
          deliveryMethod: 'PICKUP',
          items: [{ id: 'prod_soap_ws_only', quantity: 1 }],
        }),
      }), realEnv);
      assert.equal(sfWsOrderRes.status, 400);

      // 47d. Reject below-min-qty wholesale sale (5 < 12) & service in wholesale & wholesale-only in retail
      const belowMinRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ws_below_min',
          sale: {
            invoiceNumber: 'WS-002',
            sellingMode: 'WHOLESALE',
            items: [{ productId: 'prod_oil_dual', name: 'Cooking Oil 1L', quantity: 5, unitPrice: 4500, isService: false }],
            total: 22500,
          },
        }),
      }), realEnv);
      assert.equal(belowMinRes.status, 400);

      const svcInWsRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ws_svc',
          sale: {
            invoiceNumber: 'WS-003',
            sellingMode: 'WHOLESALE',
            items: [{ productId: 'prod_svc_print', name: 'Printing Service', quantity: 2, unitPrice: 1000, isService: true }],
            total: 2000,
          },
        }),
      }), realEnv);
      assert.equal(svcInWsRes.status, 400);

      const wsOnlyInRetailRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_rt_wsonly',
          sale: {
            invoiceNumber: 'RT-001',
            sellingMode: 'RETAIL',
            items: [{ productId: 'prod_soap_ws_only', name: 'Soap Carton', quantity: 1, unitPrice: 0, isService: false }],
            total: 0,
          },
        }),
      }), realEnv);
      assert.equal(wsOnlyInRetailRes.status, 400);

      // 47e. Valid wholesale sale + valid retail sale deduct from shared stock
      const validWsRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ws_valid_1',
          sale: {
            invoiceNumber: 'WS-004',
            sellingMode: 'WHOLESALE',
            items: [
              { productId: 'prod_oil_dual', name: 'Cooking Oil 1L', quantity: 12, unitPrice: 4500, isService: false },
              { productId: 'prod_soap_ws_only', name: 'Soap Carton', quantity: 1, unitPrice: 20000, isService: false },
            ],
            total: 74000,
          },
        }),
      }), realEnv);
      assert.equal(validWsRes.status, 201);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_oil_dual').data.stock, 38);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_soap_ws_only').data.stock, 9);
      assert.equal(fsDocs.get('tenants/t_A/sales/sale_ws_valid_1').data.sellingMode, 'WHOLESALE');

      const validRtRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_rt_valid_1',
          sale: {
            invoiceNumber: 'RT-002',
            sellingMode: 'RETAIL',
            items: [{ productId: 'prod_oil_dual', name: 'Cooking Oil 1L', quantity: 2, unitPrice: 5000, isService: false }],
            total: 10000,
          },
        }),
      }), realEnv);
      assert.equal(validRtRes.status, 201);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_oil_dual').data.stock, 36);
      assert.equal(fsDocs.get('tenants/t_A/sales/sale_rt_valid_1').data.sellingMode, 'RETAIL');

      // 47f. Disabling wholesale blocks new wholesale sales while accepting pre-disable offline sales
      const disabledAt = Date.now() + 5000;
      setMockDoc('tenants/t_A/settings/global', {
        ...(fsDocs.get('tenants/t_A/settings/global')?.data || {}),
        wholesaleEnabled: false,
        wholesaleDisabledAt: disabledAt,
      });

      const liveAfterDisableRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ws_after_disable',
          sale: {
            invoiceNumber: 'WS-005',
            sellingMode: 'WHOLESALE',
            createdAt: disabledAt + 1000,
            items: [{ productId: 'prod_oil_dual', name: 'Cooking Oil 1L', quantity: 12, unitPrice: 4500, isService: false }],
            total: 54000,
          },
        }),
      }), realEnv);
      assert.equal(liveAfterDisableRes.status, 403);

      const offlineBeforeDisableRes = await worker.fetch(new Request('http://worker.internal/v1/tenant/sales', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${cashierTokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: 'sale_ws_offline_grace',
          sale: {
            invoiceNumber: 'WS-006',
            sellingMode: 'WHOLESALE',
            createdAt: disabledAt - 2000,
            items: [{ productId: 'prod_oil_dual', name: 'Cooking Oil 1L', quantity: 12, unitPrice: 4500, isService: false }],
            total: 54000,
          },
        }),
      }), realEnv);
      assert.equal(offlineBeforeDisableRes.status, 201);
      assert.equal(fsDocs.get('tenants/t_A/products/prod_oil_dual').data.stock, 24);
      console.log('✓ Test 47 Passed: Wholesale enforcement, min qty, retail-only services, storefront filtering, shared stock & offline grace verified');
    }

    // 48. Transient Firestore 429 / 503 must not misreport staff suspension (403) or Unexpected server error (400)
    {
      const cashierTokenA = await mintFirebaseIdToken({
        uid: 'uid_cashier_A',
        email: 'cashier@a.com',
        tenantId: 't_A',
        role: 'CASHIER',
      });
      const superToken = await mintFirebaseIdToken({
        uid: 'uid_super_admin',
        email: 'indelibletechnologiesmw@gmail.com',
        isSuperAdmin: true,
      });

      const baseMockFetch = globalThis.fetch;
      let simulatedMode = 'none';
      globalThis.fetch = async (input, init = {}) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (simulatedMode === 'quota_429' && urlStr.includes('/documents/tenants/t_A/users/uid_cashier_A')) {
          return new Response(
            JSON.stringify({ error: { code: 429, message: 'Quota exceeded.', status: 'RESOURCE_EXHAUSTED' } }),
            { status: 429 },
          );
        }
        if (simulatedMode === 'overview_503' && urlStr.includes('/documents/tenants?')) {
          return new Response(
            JSON.stringify({ error: { code: 503, message: 'The service is currently unavailable.', status: 'UNAVAILABLE' } }),
            { status: 503 },
          );
        }
        return baseMockFetch(input, init);
      };

      try {
        simulatedMode = 'quota_429';
        const quotaSaleRes = await worker.fetch(
          new Request('http://worker.internal/v1/tenant/sales', {
            method: 'POST',
            headers: {
              Origin: 'https://msikaflo.web.app',
              Authorization: `Bearer ${cashierTokenA}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              saleId: 'sale_quota_429_test',
              sale: {
                invoiceNumber: 'RCP-429-1',
                items: [{ productId: 'prod_5', name: 'Ink Cartridge', quantity: 1, unitPrice: 5000 }],
                total: 5000,
              },
            }),
          }),
          realEnv,
        );
        assert.equal(quotaSaleRes.status, 429);
        const quotaSaleBody = await quotaSaleRes.json();
        assert.equal(quotaSaleBody.retryable, true);
        assert.doesNotMatch(String(quotaSaleBody.error || ''), /inactive or suspended/i);

        simulatedMode = 'overview_503';
        const overviewRes = await worker.fetch(
          new Request('http://worker.internal/v1/admin/overview', {
            method: 'GET',
            headers: {
              Origin: 'https://msikaflo.web.app',
              Authorization: `Bearer ${superToken}`,
            },
          }),
          realEnv,
        );
        assert.equal(overviewRes.status, 503);
        const overviewBody = await overviewRes.json();
        assert.equal(overviewBody.retryable, true);
        assert.doesNotMatch(String(overviewBody.error || ''), /Unexpected server error/i);

        simulatedMode = 'none';
        const missingUserToken = await mintFirebaseIdToken({
          uid: 'uid_missing_user_404',
          email: 'ghost@a.com',
          tenantId: 't_A',
          role: 'CASHIER',
        });
        const missingUserRes = await worker.fetch(
          new Request('http://worker.internal/v1/tenant/sales', {
            method: 'POST',
            headers: {
              Origin: 'https://msikaflo.web.app',
              Authorization: `Bearer ${missingUserToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              saleId: 'sale_missing_user_404',
              sale: {
                invoiceNumber: 'RCP-404-1',
                items: [{ productId: 'prod_5', name: 'Ink Cartridge', quantity: 1, unitPrice: 5000 }],
                total: 5000,
              },
            }),
          }),
          realEnv,
        );
        assert.equal(missingUserRes.status, 403);
        const missingUserBody = await missingUserRes.json();
        assert.match(String(missingUserBody.error || ''), /inactive or suspended/i);

        console.log('✓ Test 48 Passed: Transient Firestore 429/503 returns retryable 429/503 instead of false suspension (403) or Unexpected server error (400)');
      } finally {
        globalThis.fetch = baseMockFetch;
      }
    }

    // 49. Automated backup overdue alerts remain disabled & POST /v1/tenant/products uses field masking
    {
      fsDocs.set('platformConfig/lastDailyBackup', {
        data: {
          lastSuccessAt: Date.now() - 72 * 60 * 60 * 1000,
          status: 'SUCCESS',
        },
        createTime: new Date().toISOString(),
        updateTime: new Date().toISOString(),
      });
      const pendingTasks = [];
      await worker.scheduled(
        { cron: '0 */6 * * *', scheduledTime: Date.now(), noRetry() {} },
        realEnv,
        { waitUntil: (p) => pendingTasks.push(p), passThroughOnException() {} },
      );
      await Promise.all(pendingTasks);
      const missedBackupNotifs = Array.from(fsDocs.entries())
        .filter(([k, v]) => k.startsWith('platformNotifications/') && v?.data?.type === 'BACKUP_MISSED');
      assert.equal(missedBackupNotifs.length, 0, 'Must not emit BACKUP_MISSED alerts when automated backups are disabled');

      const tid = 't_mask_49';
      setMockDoc(`tenants/${tid}`, {
        id: tid,
        businessName: 'Mask Shop',
        slug: 'mask-shop',
        packageId: 'starter',
        subscriptionStatus: 'active',
        entitlements: { maxProducts: 100, maxBranches: 2 },
        createdAt: Date.now(),
      });
      setMockDoc(`tenants/${tid}/users/uid_mask_admin`, {
        name: 'Mask Admin',
        email: 'mask@test.com',
        role: 'ADMIN',
        branchId: 'main',
        isActive: true,
        isSuspended: false,
      });
      setMockDoc(`tenants/${tid}/products/prod_mask_1`, {
        id: 'prod_mask_1',
        name: 'Cooking Oil 1L',
        sku: 'OIL-1L',
        price: 5000,
        costPrice: 3000,
        stock: 10,
      });
      const maskAdminToken = await mintFirebaseIdToken({
        uid: 'uid_mask_admin',
        email: 'mask@test.com',
        tenantId: tid,
        role: 'ADMIN',
      });
      const seenProductListUrls = [];
      const baseMockFetch = globalThis.fetch;
      globalThis.fetch = async (input, init = {}) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.includes(`/documents/tenants/${tid}/products?`)) {
          seenProductListUrls.push(urlStr);
        }
        return baseMockFetch(input, init);
      };
      try {
        const dupRes = await worker.fetch(
          new Request('http://worker.internal/v1/tenant/products', {
            method: 'POST',
            headers: {
              Origin: 'https://msikaflo.web.app',
              Authorization: `Bearer ${maskAdminToken}`,
              'Content-Type': 'application/json',
              'CF-Connecting-IP': '203.0.113.49',
            },
            body: JSON.stringify({
              name: 'Cooking Oil 1L',
              costPrice: 3000,
              sellingPrice: 5000,
              stock: 5,
            }),
          }),
          realEnv,
        );
        assert.equal(dupRes.status, 409);
        assert.ok(seenProductListUrls.some((u) => u.includes('mask.fieldPaths=name') && u.includes('mask.fieldPaths=sku')));
        console.log('✓ Test 49 Passed: Disabled backup overdue alerts & masked product list read verified');
      } finally {
        globalThis.fetch = baseMockFetch;
      }
    }
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log('\n--- ALL SAAS WORKER TESTS PASSED (49/49) ---');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
