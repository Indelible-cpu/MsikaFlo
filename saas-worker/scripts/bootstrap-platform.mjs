import { readFileSync } from 'node:fs';
import https from 'node:https';
import dns from 'node:dns';
import {
  adminCreateAuthUser,
  adminSetCustomClaims,
  fsGetDoc,
  fsSetDoc,
  getAdminAccessToken,
} from '../src/firebaseAdmin.ts';
import { DEFAULT_PACKAGES } from '../src/packages.ts';

// Ensure Node CLI works reliably on Windows networks with broken IPv6 routes
dns.setDefaultResultOrder('ipv4first');
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') return nativeFetch(input, init);

  return new Promise((resolve, reject) => {
    const req = https.request(
      parsed,
      {
        method: init.method || 'GET',
        headers: init.headers,
        family: 4,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve(
            new Response(buf, {
              status: res.statusCode || 200,
              statusText: res.statusMessage || '',
              headers: res.headers,
            }),
          );
        });
      },
    );
    req.on('error', reject);
    if (init.body) {
      req.write(typeof init.body === 'string' || Buffer.isBuffer(init.body) ? init.body : String(init.body));
    }
    req.end();
  });
};

/**
 * Bootstrap a fresh Spark Free-Tier Firebase project for MsikaFlo SaaS:
 * 1. Seeds `packages/basic`, `packages/professional`, and `packages/enterprise` if missing.
 * 2. Seeds `platformConfig/billingAccounts` if missing.
 * 3. Creates or looks up the Indelible Super Admin Auth user and assigns `{ isSuperAdmin: true }`.
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT_PATH=./sa.json SUPER_ADMIN_EMAIL=indelibletechnologiesmw@gmail.com SUPER_ADMIN_PASSWORD=... npm run bootstrap
 */
async function main() {
  const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const saJsonRaw = saPath ? readFileSync(saPath, 'utf8') : process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!saJsonRaw) {
    throw new Error('Provide FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON.');
  }
  const saParsed = JSON.parse(saJsonRaw);
  const projectId = process.env.FIREBASE_PROJECT_ID || saParsed.project_id;
  if (!projectId) {
    throw new Error('Could not determine FIREBASE_PROJECT_ID.');
  }

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_SERVICE_ACCOUNT_JSON: saJsonRaw,
    OFFLINE_LEASE_SECRET: 'bootstrap-unused',
  };

  console.log(`Bootstrapping MsikaFlo SaaS on Firebase project: ${projectId}`);

  // 1. Seed packages
  for (const pkg of Object.values(DEFAULT_PACKAGES)) {
    const existing = await fsGetDoc(env, `packages/${pkg.id}`);
    if (!existing || process.argv.includes('--force-packages')) {
      await fsSetDoc(env, `packages/${pkg.id}`, { ...pkg, updatedAt: Date.now() }, false);
      console.log(`✓ Seeded packages/${pkg.id}`);
    } else {
      console.log(`- packages/${pkg.id} already exists (skipped)`);
    }
  }

  // 2. Seed default billingAccounts doc if missing
  const existingAccounts = await fsGetDoc(env, 'platformConfig/billingAccounts');
  if (!existingAccounts) {
    await fsSetDoc(env, 'platformConfig/billingAccounts', {
      airtelNumber: process.env.AIRTEL_MONEY_NUMBER || '',
      airtelName: 'Indelible Technologies',
      mpambaNumber: process.env.TNM_MPAMBA_NUMBER || '',
      mpambaName: 'Indelible Technologies',
      nbsAccountNumber: process.env.NBS_BANK_ACCOUNT || '',
      nbsAccountName: 'Indelible Technologies',
      nbmAccountNumber: process.env.NBM_BANK_ACCOUNT || '',
      nbmAccountName: 'Indelible Technologies',
      updatedAt: Date.now(),
    }, false);
    console.log('✓ Initialized platformConfig/billingAccounts');
  }

  // 3. Provision or update Super Admin account
  const adminEmail = (process.env.SUPER_ADMIN_EMAIL || 'indelibletechnologiesmw@gmail.com').trim().toLowerCase();
  const { accessToken } = await getAdminAccessToken(env);
  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: [adminEmail] }),
    },
  );
  const lookupData = await lookupRes.json();
  let uid = lookupData?.users?.[0]?.localId;

  if (!uid) {
    const password = process.env.SUPER_ADMIN_PASSWORD || '';
    if (password.length < 8) {
      console.log(`! Super Admin user ${adminEmail} does not exist in Firebase Auth yet.`);
      console.log('  Packages and billingAccounts are seeded. Add that email in Firebase Console -> Authentication -> Users, or re-run with SUPER_ADMIN_PASSWORD.');
      return;
    }
    uid = await adminCreateAuthUser(env, {
      email: adminEmail,
      password,
      displayName: 'Indelible Super Admin',
    });
    console.log(`✓ Created Super Admin auth account (${adminEmail} -> ${uid})`);
  }

  await adminSetCustomClaims(env, uid, {
    isSuperAdmin: true,
    role: 'ADMIN',
  });
  console.log(`✓ Granted { isSuperAdmin: true } custom claim to ${adminEmail} (${uid})`);
  console.log('\nBootstrap complete! Sign in at /login and open /admin to configure receiving accounts.');
}

main().catch((err) => {
  console.error('Bootstrap failed:', err.message || err);
  process.exit(1);
});
