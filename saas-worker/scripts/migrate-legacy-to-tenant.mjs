import { readFileSync } from 'node:fs';
import https from 'node:https';
import dns from 'node:dns';
import {
  adminCreateAuthUser,
  adminSetCustomClaims,
  decodeFsDoc,
  encodeFsFields,
  fsGetDoc,
  fsSetDoc,
  getAdminAccessToken,
} from '../src/firebaseAdmin.ts';
import { DEFAULT_PACKAGES } from '../src/packages.ts';

/**
 * Safe, non-destructive migration script:
 * Copies legacy root Firestore collections in `jefinvestment-e1fc1` into `/tenants/<tenantId>/...`
 * without deleting or modifying any original root records.
 *
 * Defaults to DRY RUN! Requires `--apply` AND `CONFIRM_PRODUCTION_MIGRATION=yes` to write.
 *
 * Usage:
 *   # Step 1: Dry run (read-only count & audit)
 *   FIREBASE_SERVICE_ACCOUNT_PATH=./jef-sa.json npm run migrate-tenant
 *
 *   # Step 2: Apply non-destructive copy to /tenants/jef-investment/...
 *   FIREBASE_SERVICE_ACCOUNT_PATH=./jef-sa.json CONFIRM_PRODUCTION_MIGRATION=yes SUPER_ADMIN_EMAIL=indelibletechnologiesmw@gmail.com npm run migrate-tenant -- --apply
 */

dns.setDefaultResultOrder('ipv4first');
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') return nativeFetch(input, init);
  return new Promise((resolve, reject) => {
    const req = https.request(
      parsed,
      { method: init.method || 'GET', headers: init.headers, family: 4 },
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

async function fsListAllDocs(env, collectionPath) {
  const { accessToken } = await getAdminAccessToken(env);
  const cleanPath = collectionPath.replace(/^\/+/, '');
  const docs = [];
  let pageToken = '';

  while (true) {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${cleanPath}?${qs}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 404) break;
    if (!res.ok) throw new Error(`Firestore list failed on ${collectionPath} (${res.status}): ${await res.text()}`);
    const body = await res.json();
    for (const d of body.documents || []) {
      const id = d.name.split('/').pop() || '';
      docs.push({ id, ...decodeFsDoc(d.fields || {}) });
    }
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }

  return docs;
}

async function fsBatchSetChunks(env, writes) {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;

  let batch = [];
  let batchBytes = 0;

  const flush = async () => {
    if (batch.length === 0) return;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: batch }),
    });
    if (!res.ok) {
      throw new Error(`Batch write failed (${res.status}): ${await res.text()}`);
    }
    batch = [];
    batchBytes = 0;
  };

  for (const w of writes) {
    const entry = {
      update: {
        name: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${w.docPath.replace(/^\/+/, '')}`,
        fields: encodeFsFields(w.data),
      },
    };
    const estBytes = Buffer.byteLength(JSON.stringify(entry), 'utf8');
    if (batch.length >= 25 || (batch.length > 0 && batchBytes + estBytes > 2_000_000)) {
      await flush();
    }
    batch.push(entry);
    batchBytes += estBytes;
  }
  await flush();
}

async function main() {
  const applyMode = process.argv.includes('--apply');
  if (applyMode && process.env.CONFIRM_PRODUCTION_MIGRATION !== 'yes') {
    throw new Error('Refusing to write without CONFIRM_PRODUCTION_MIGRATION=yes.');
  }

  const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const saJsonRaw = saPath ? readFileSync(saPath, 'utf8') : process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!saJsonRaw) {
    throw new Error('Provide FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON.');
  }
  const saParsed = JSON.parse(saJsonRaw);
  const projectId = process.env.FIREBASE_PROJECT_ID || saParsed.project_id;
  const tenantId = process.env.TENANT_ID || 'jef-investment';
  const tenantSlug = (process.env.TENANT_SLUG || 'jef-investment').toLowerCase();
  const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || 'indelibletechnologiesmw@gmail.com').trim().toLowerCase();

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_SERVICE_ACCOUNT_JSON: saJsonRaw,
    OFFLINE_LEASE_SECRET: 'migration-unused',
  };

  console.log(`\n=== MsikaFlo Legacy -> Multi-Tenant Migration ===`);
  console.log(`Project:   ${projectId}`);
  console.log(`Tenant ID: ${tenantId} (/s/${tenantSlug})`);
  console.log(`Mode:      ${applyMode ? 'APPLY (NON-DESTRUCTIVE COPY)' : 'DRY RUN (READ-ONLY)'}\n`);

  const rootCollections = [
    'settings',
    'users',
    'products',
    'sales',
    'expenses',
    'stationeryServices',
    'employees',
    'auditLogs',
    'passwordRequests',
    'branches',
    'onlineOrders',
    'storefrontAnalytics',
  ];

  const collected = new Map();
  let totalDocs = 0;

  for (const col of rootCollections) {
    const docs = await fsListAllDocs(env, col);
    collected.set(col, docs);
    totalDocs += docs.length;
    console.log(`- ${col}: ${docs.length} document(s)`);
  }

  // Subcollections: users/*/heldCarts, employees/*/advanceHistory & salaryHistory
  const subWrites = [];
  for (const u of collected.get('users') || []) {
    const held = await fsListAllDocs(env, `users/${u.id}/heldCarts`);
    for (const h of held) {
      const { id, ...data } = h;
      subWrites.push({ docPath: `tenants/${tenantId}/users/${u.id}/heldCarts/${id}`, data });
    }
  }
  for (const emp of collected.get('employees') || []) {
    const advances = await fsListAllDocs(env, `employees/${emp.id}/advanceHistory`);
    for (const a of advances) {
      const { id, ...data } = a;
      subWrites.push({ docPath: `tenants/${tenantId}/employees/${emp.id}/advanceHistory/${id}`, data });
    }
    const salaries = await fsListAllDocs(env, `employees/${emp.id}/salaryHistory`);
    for (const s of salaries) {
      const { id, ...data } = s;
      subWrites.push({ docPath: `tenants/${tenantId}/employees/${emp.id}/salaryHistory/${id}`, data });
    }
  }

  console.log(`- subcollections (heldCarts/advanceHistory/salaryHistory): ${subWrites.length} document(s)`);
  console.log(`Total documents queued for copy: ${totalDocs + subWrites.length}\n`);

  if (!applyMode) {
    console.log('Dry run complete. No changes were made.');
    console.log('To apply non-destructively, re-run with CONFIRM_PRODUCTION_MIGRATION=yes and `-- --apply`.');
    return;
  }

  // 1. Seed packages & billingAccounts
  for (const pkg of Object.values(DEFAULT_PACKAGES)) {
    const existingPkg = await fsGetDoc(env, `packages/${pkg.id}`);
    if (!existingPkg) {
      await fsSetDoc(env, `packages/${pkg.id}`, { ...pkg, updatedAt: Date.now() }, false);
      console.log(`✓ Seeded packages/${pkg.id}`);
    }
  }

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

  // 2. Provision Tenant #1 (JEF Investment) on Enterprise active plan
  const globalSettings = (collected.get('settings') || []).find((s) => s.id === 'global') || {};
  const usersList = collected.get('users') || [];
  const adminUser = usersList.find((u) => u.role === 'ADMIN') || usersList[0];
  const nowMs = Date.now();
  const tenYearsMs = 10 * 365 * 24 * 60 * 60 * 1000;

  await fsSetDoc(env, `tenants/${tenantId}`, {
    id: tenantId,
    businessName: globalSettings.companyName || 'JEF Investment',
    slug: tenantSlug,
    businessCategory: 'Retail & General',
    country: 'Malawi',
    city: 'Blantyre',
    phone: globalSettings.phone || '+265999000000',
    ownerUid: adminUser?.id || '',
    ownerName: adminUser?.name || 'Admin',
    ownerEmail: adminUser?.email || superAdminEmail,
    packageId: 'enterprise',
    billingCycle: 'annual',
    subscriptionStatus: 'active',
    trialEndsAt: nowMs + tenYearsMs,
    currentPeriodStart: nowMs,
    currentPeriodEnd: nowMs + tenYearsMs,
    graceEndsAt: nowMs + tenYearsMs + 30 * 24 * 60 * 60 * 1000,
    entitlements: DEFAULT_PACKAGES.enterprise.entitlements,
    userCount: usersList.length,
    branchCount: (collected.get('branches') || []).length || 1,
    productCount: (collected.get('products') || []).length,
    createdAt: nowMs,
    updatedAt: nowMs,
  }, false);

  await fsSetDoc(env, `storeSlugs/${tenantSlug}`, {
    tenantId,
    businessName: globalSettings.companyName || 'JEF Investment',
    createdAt: nowMs,
  }, false);
  console.log(`✓ Created tenants/${tenantId} and storeSlugs/${tenantSlug}`);

  // 3. Non-destructive batch copy of all collections + subcollections
  const allWrites = [];
  for (const [col, docs] of collected.entries()) {
    for (const doc of docs) {
      const { id, ...data } = doc;
      allWrites.push({ docPath: `tenants/${tenantId}/${col}/${id}`, data });
    }
  }
  allWrites.push(...subWrites);
  await fsBatchSetChunks(env, allWrites);
  console.log(`✓ Copied ${allWrites.length} documents into tenants/${tenantId}/... (root originals preserved)`);

  // 4. Stamp custom claims onto existing tenant staff UIDs
  for (const u of usersList) {
    if (!u.id || u.id.startsWith('local-')) continue;
    const uEmail = String(u.email || '').trim().toLowerCase();
    const isSuper = !!uEmail && uEmail === superAdminEmail;
    try {
      await adminSetCustomClaims(env, u.id, {
        tenantId,
        role: u.role || 'CASHIER',
        isSuperAdmin: isSuper,
      });
      console.log(`✓ Stamped claims on ${uEmail || u.id} -> tenantId=${tenantId}, role=${u.role || 'CASHIER'}, isSuperAdmin=${isSuper}`);
    } catch (err) {
      console.warn(`! Could not stamp claims on ${u.id}: ${err.message}`);
    }
  }

  // 5. Ensure dedicated Super Admin email also has { isSuperAdmin: true }
  const { accessToken } = await getAdminAccessToken(env);
  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: [superAdminEmail] }),
    },
  );
  const lookupData = await lookupRes.json();
  let superUid = lookupData?.users?.[0]?.localId;
  if (!superUid && process.env.SUPER_ADMIN_PASSWORD && process.env.SUPER_ADMIN_PASSWORD.length >= 8) {
    superUid = await adminCreateAuthUser(env, {
      email: superAdminEmail,
      password: process.env.SUPER_ADMIN_PASSWORD,
      displayName: 'Indelible Super Admin',
    });
    console.log(`✓ Created Super Admin user ${superAdminEmail} -> ${superUid}`);
  }
  if (superUid) {
    const matchedTenantUser = usersList.find(
      (u) => String(u.email || '').trim().toLowerCase() === superAdminEmail,
    );
    await adminSetCustomClaims(env, superUid, {
      isSuperAdmin: true,
      role: 'ADMIN',
      ...(matchedTenantUser ? { tenantId } : {}),
    });
    console.log(`✓ Verified Super Admin claim on ${superAdminEmail} (${superUid})`);
  } else {
    console.log(`! Super Admin email ${superAdminEmail} not found in Auth yet (add in Firebase Console or set SUPER_ADMIN_PASSWORD).`);
  }

  console.log('\nMigration complete! Existing root records remain untouched as a backup.');
}

main().catch((err) => {
  console.error('Migration failed:', err.message || err);
  process.exit(1);
});
