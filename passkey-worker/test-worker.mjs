import worker from './src/index.ts';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { SignJWT, exportJWK, importPKCS8 } from 'jose';

// In-memory mock D1Database for local testing
class MockD1 {
  constructor() {
    this.challenges = new Map();
    this.passkeys = new Map();
  }

  prepare(query) {
    const self = this;
    let boundParams = [];
    return {
      bind(...params) {
        boundParams = params;
        return this;
      },
      async run() {
        if (query.includes('DELETE FROM challenges WHERE created_at < ?')) {
          const threshold = boundParams[0];
          for (const [id, c] of self.challenges.entries()) {
            if (c.created_at < threshold) self.challenges.delete(id);
          }
          return { meta: { changes: 1 } };
        }
        if (query.includes('INSERT INTO challenges')) {
          const [challenge_id, challenge, user_id, webauthn_user_id, purpose, created_at] = boundParams;
          self.challenges.set(challenge_id, { challenge_id, challenge, user_id, webauthn_user_id, purpose, created_at });
          return { meta: { changes: 1 } };
        }
        if (query.includes('INSERT INTO passkeys')) {
          const [credential_id, user_id, tenant_id, user_email, webauthn_user_id, public_key, counter, transports, device_type, backed_up, device_name, created_at] = boundParams;
          self.passkeys.set(credential_id, { credential_id, user_id, tenant_id, user_email, webauthn_user_id, public_key, counter, transports, device_type, backed_up, device_name, created_at });
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 0 } };
      },
      async first() {
        if (query.includes('DELETE FROM challenges')) {
          const [challenge_id, purpose, user_id, threshold] = boundParams;
          const c = self.challenges.get(challenge_id);
          if (c && c.purpose === purpose && c.created_at >= threshold) {
            self.challenges.delete(challenge_id);
            return { challenge: c.challenge, user_id: c.user_id, webauthn_user_id: c.webauthn_user_id };
          }
          return null;
        }
        if (query.includes('SELECT * FROM passkeys WHERE credential_id = ?')) {
          const [id] = boundParams;
          return self.passkeys.get(id) || null;
        }
        return null;
      },
      async all() {
        if (query.includes('SELECT credential_id, transports FROM passkeys WHERE user_email = ?')) {
          const [email] = boundParams;
          const results = [];
          for (const p of self.passkeys.values()) {
            if (p.user_email === email) results.push({ credential_id: p.credential_id, transports: p.transports });
          }
          return { results };
        }
        if (query.includes('SELECT credential_id, public_key, counter')) {
          const [uid] = boundParams;
          const results = [];
          for (const p of self.passkeys.values()) {
            if (p.user_id === uid) results.push(p);
          }
          return { results };
        }
        return { results: [] };
      }
    };
  }
}

const mockEnv = {
  PASSKEYS_DB: new MockD1(),
  RP_ID: 'jefinvestment-e1fc1.web.app',
  RP_NAME: 'MsikaFlo',
  EXPECTED_ORIGIN: 'https://jefinvestment-e1fc1.web.app',
  FIREBASE_PROJECT_ID: 'jefinvestment-e1fc1',
  ALLOW_LOCALHOST_ORIGINS: 'true',
  FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
    client_email: 'test@example.com',
    private_key: 'dummy',
    project_id: 'jefinvestment-e1fc1'
  }),
};

async function runTests() {
  console.log('--- Starting Worker Unit & Security Tests ---');

  // Test 1: Health Check
  {
    const req = new Request('http://worker.internal/health', { method: 'GET' });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { ok: true, service: 'msikaflo-passkeys' });
    console.log('✓ Test 1 Passed: GET /health returns service status');
  }

  // Test 2: Disallowed Origin Protection
  {
    const req = new Request('http://worker.internal/v1/auth/options', {
      method: 'POST',
      headers: { Origin: 'https://malicious-site.com', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@test.com' })
    });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, 'Origin not allowed.');
    console.log('✓ Test 2 Passed: Reject untrusted Origin with HTTP 403');
  }

  // Test 3: OPTIONS Preflight for Production & Local Dev Origins
  {
    const reqMsika = new Request('http://worker.internal/v1/auth/options', {
      method: 'OPTIONS',
      headers: { Origin: 'https://msikaflo.web.app' }
    });
    const resMsika = await worker.fetch(reqMsika, mockEnv);
    assert.equal(resMsika.status, 204);
    assert.equal(resMsika.headers.get('Access-Control-Allow-Origin'), 'https://msikaflo.web.app');

    const reqProd = new Request('http://worker.internal/v1/auth/options', {
      method: 'OPTIONS',
      headers: { Origin: 'https://jefinvestment-e1fc1.web.app' }
    });
    const resProd = await worker.fetch(reqProd, mockEnv);
    assert.equal(resProd.status, 204);
    assert.equal(resProd.headers.get('Access-Control-Allow-Origin'), 'https://jefinvestment-e1fc1.web.app');

    const reqLocal = new Request('http://worker.internal/v1/auth/options', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' }
    });
    const resLocal = await worker.fetch(reqLocal, mockEnv);
    assert.equal(resLocal.status, 204);
    assert.equal(resLocal.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
    console.log('✓ Test 3 Passed: OPTIONS preflight allows production and localhost');
  }

  // Test 4: Auth Options with Empty Email
  {
    const req = new Request('http://worker.internal/v1/auth/options', {
      method: 'POST',
      headers: { Origin: 'https://jefinvestment-e1fc1.web.app', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: '' })
    });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'Enter your email address first.');
    console.log('✓ Test 4 Passed: Empty email rejected with 400');
  }

  // Test 5: Auth Options Prevents Account Enumeration on Unregistered Email
  {
    const req = new Request('http://worker.internal/v1/auth/options', {
      method: 'POST',
      headers: { Origin: 'https://jefinvestment-e1fc1.web.app', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@msikaflo.com' })
    });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.options && body.challengeId && body.challengeId.startsWith('noop_'));
    console.log('✓ Test 5 Passed: Unregistered email returns uniform decoy options (no account enumeration)');
  }

  // Test 6: Rate Limiting Enforcement
  {
    const email = 'ratelimit-test@msikaflo.com';
    let blocked = false;
    for (let i = 0; i < 7; i++) {
      const req = new Request('http://worker.internal/v1/auth/options', {
        method: 'POST',
        headers: {
          Origin: 'https://jefinvestment-e1fc1.web.app',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.1'
        },
        body: JSON.stringify({ email })
      });
      const res = await worker.fetch(req, mockEnv);
      if (res.status === 429) {
        blocked = true;
        const body = await res.json();
        assert.ok(body.error.includes('Too many'));
        break;
      }
    }
    assert.ok(blocked, 'Expected rate limiting to trigger 429');
    console.log('✓ Test 6 Passed: Rate limiter properly throttles repeated requests with HTTP 429');
  }

  // Test 7: Challenge Automatic Cleanup
  {
    const oldTimestamp = Math.floor(Date.now() / 1000) - 700;
    mockEnv.PASSKEYS_DB.challenges.set('old-ch-1', {
      challenge_id: 'old-ch-1',
      challenge: 'expired',
      purpose: 'authentication',
      created_at: oldTimestamp
    });
    assert.equal(mockEnv.PASSKEYS_DB.challenges.has('old-ch-1'), true);

    mockEnv.PASSKEYS_DB.passkeys.set('cred-1', {
      credential_id: 'cred-1',
      user_id: 'user-1',
      tenant_id: 't_test123',
      user_email: 'registered@msikaflo.com',
      transports: '[]',
      public_key: new Uint8Array([1, 2, 3]),
      counter: 0,
      created_at: Math.floor(Date.now() / 1000)
    });

    const req = new Request('http://worker.internal/v1/auth/options', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '192.168.1.50'
      },
      body: JSON.stringify({ email: 'registered@msikaflo.com' })
    });
    const res = await worker.fetch(req, mockEnv);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.challengeId);
    assert.equal(body.options.rpId, 'localhost');
    assert.equal(mockEnv.PASSKEYS_DB.challenges.has('old-ch-1'), false);
    console.log('✓ Test 7 Passed: Automatic stale challenge cleanup and localhost RP detection');
  }

  // Test 8: Credential list/delete reject unauthenticated requests
  {
    const listReq = new Request('http://worker.internal/v1/credentials', {
      method: 'GET',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const listRes = await worker.fetch(listReq, mockEnv);
    assert.equal(listRes.status, 400);
    const listBody = await listRes.json();
    assert.match(listBody.error, /Sign in/);

    const delReq = new Request('http://worker.internal/v1/credentials/cred-1', {
      method: 'DELETE',
      headers: { Origin: 'https://msikaflo.web.app' },
    });
    const delRes = await worker.fetch(delReq, mockEnv);
    assert.equal(delRes.status, 400);
    console.log('✓ Test 8 Passed: Credential management endpoints require authentication');
  }

  // Test 9: Tenant passkeysEnabled entitlement & expired trial / deleted tenant enforcement
  {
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
    pubJwk.kid = 'pk-key-1';
    pubJwk.use = 'sig';
    pubJwk.alg = 'RS256';
    const signingKey = await importPKCS8(privateKey, 'RS256');
    const idToken = await new SignJWT({
      email: 'admin@t1.com',
      tenantId: 't_plan_test',
      role: 'ADMIN',
      isSuperAdmin: false,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'pk-key-1', typ: 'JWT' })
      .setSubject('uid_t1_admin')
      .setAudience(mockEnv.FIREBASE_PROJECT_ID)
      .setIssuer(`https://securetoken.google.com/${mockEnv.FIREBASE_PROJECT_ID}`)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(signingKey);

    let mockTenantFields = {
      subscriptionStatus: { stringValue: 'active' },
      entitlements: { mapValue: { fields: { passkeysEnabled: { booleanValue: false } } } },
    };

    let mockAuthDisabled = false;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
        return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
      }
      if (urlStr === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'mock-tok', expires_in: 3600 }), { status: 200 });
      }
      if (urlStr.endsWith('/accounts:lookup')) {
        return new Response(JSON.stringify({
          users: [{
            localId: 'uid_t1_admin',
            email: 'admin@t1.com',
            disabled: mockAuthDisabled,
            customAttributes: JSON.stringify({ tenantId: 't_plan_test', role: 'ADMIN', isSuperAdmin: false }),
          }],
        }), { status: 200 });
      }
      if (urlStr.endsWith('/documents/tenants/t_plan_test/users/uid_t1_admin')) {
        return new Response(JSON.stringify({
          fields: { role: { stringValue: 'ADMIN' }, isActive: { booleanValue: true }, isSuspended: { booleanValue: false } },
        }), { status: 200 });
      }
      if (urlStr.endsWith('/documents/tenants/t_plan_test')) {
        return new Response(JSON.stringify({ fields: mockTenantFields }), { status: 200 });
      }
      return origFetch(input, init);
    };

    try {
      const pkEnv = {
        ...mockEnv,
        FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
          client_email: 'sa@jefinvestment-e1fc1.iam.gserviceaccount.com',
          private_key: privateKey,
          project_id: mockEnv.FIREBASE_PROJECT_ID,
        }),
      };

      // Basic plan with passkeysEnabled = false blocked on registration options
      const noPasskeyRes = await worker.fetch(new Request('http://worker.internal/v1/register/options', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${idToken}` },
      }), pkEnv);
      assert.equal(noPasskeyRes.status, 403);
      const noPasskeyBody = await noPasskeyRes.json();
      assert.match(noPasskeyBody.error, /not enabled on your current plan/);

      // Expired trial rejected even if passkeysEnabled = true
      mockTenantFields = {
        subscriptionStatus: { stringValue: 'trial' },
        trialEndsAt: { integerValue: String(Date.now() - 60000) },
        entitlements: { mapValue: { fields: { passkeysEnabled: { booleanValue: true } } } },
      };
      const expiredTrialRes = await worker.fetch(new Request('http://worker.internal/v1/register/options', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${idToken}` },
      }), pkEnv);
      assert.equal(expiredTrialRes.status, 403);
      const expiredBody = await expiredTrialRes.json();
      assert.match(expiredBody.error, /inactive or expired/);

      // Active plan with passkeysEnabled = true allowed
      mockTenantFields = {
        subscriptionStatus: { stringValue: 'active' },
        entitlements: { mapValue: { fields: { passkeysEnabled: { booleanValue: true } } } },
      };
      const okRes = await worker.fetch(new Request('http://worker.internal/v1/register/options', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${idToken}` },
      }), pkEnv);
      assert.equal(okRes.status, 200);

      // Disabled Firebase Auth user rejected on passkey registration
      mockAuthDisabled = true;
      const disabledRes = await worker.fetch(new Request('http://worker.internal/v1/register/options', {
        method: 'POST',
        headers: { Origin: 'https://msikaflo.web.app', Authorization: `Bearer ${idToken}` },
      }), pkEnv);
      assert.equal(disabledRes.status, 400);
      assert.match((await disabledRes.json()).error, /disabled/i);

      // Localhost origin blocked when ALLOW_LOCALHOST_ORIGINS is omitted/false
      const prodLocalRes = await worker.fetch(new Request('http://worker.internal/v1/auth/options', {
        method: 'POST',
        headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@t1.com' }),
      }), { ...pkEnv, ALLOW_LOCALHOST_ORIGINS: 'false' });
      assert.equal(prodLocalRes.status, 403);
      console.log('✓ Test 9 Passed: passkeysEnabled plan gate, expired trial, disabled Auth user & localhost prod gate verified');
    } finally {
      globalThis.fetch = origFetch;
    }
  }

  console.log('\n--- ALL WORKER SECURITY & INTEGRATION TESTS PASSED (9/9) ---');
}

runTests().catch(err => {
  console.error('Test Failed:', err);
  process.exit(1);
});
