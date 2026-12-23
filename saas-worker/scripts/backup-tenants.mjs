import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import dns from 'node:dns';
import crypto from 'node:crypto';
import {
  fsGetDoc,
  fsListAllDocs,
  fsSetDoc,
  getAdminAccessToken,
} from '../src/firebaseAdmin.ts';

/**
 * Spark Free Tier Automatic Backup Script:
 * Exports all tenants (active + trashed) and control-plane collections into timestamped JSON files,
 * and records a heartbeat in `platformConfig/lastDailyBackup` so Super Admin can verify every
 * pre-midnight (23:35 CAT) backup succeeded.
 *
 * Flags:
 *   --if-needed-today   Skip if today's (Africa/Blantyre UTC+2) backup already succeeded.
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT_PATH=../service-account.json npm run backup-tenants
 *   BACKUP_OUT_DIR=./daily-backup npm run backup-tenants -- --if-needed-today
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

const TENANT_SUBCOLLECTIONS = [
  'settings',
  'users',
  'products',
  'media',
  'sales',
  'expenses',
  'stationeryServices',
  'employees',
  'branches',
  'auditLogs',
  'passwordRequests',
  'onlineOrders',
  'storefrontAnalytics',
  'mraPayments',
  'inventoryMovements',
];

function getCatDateString(nowMs = Date.now()) {
  // Africa/Blantyre (CAT) is fixed UTC+2 with no DST.
  const catMs = nowMs + 2 * 60 * 60 * 1000;
  return new Date(catMs).toISOString().slice(0, 10);
}

function resolveServiceAccountRaw() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  }
  const candidates = [
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH,
    '../service-account.json',
    './service-account.json',
  ].filter(Boolean);
  for (const p of candidates) {
    const resolved = path.resolve(process.cwd(), p);
    if (existsSync(resolved)) {
      return readFileSync(resolved, 'utf8');
    }
  }
  throw new Error('Provide FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON.');
}

async function exportTenant(env, tenant) {
  const tenantId = tenant.id;
  const storeSlug = tenant.slug
    ? await fsGetDoc(env, `storeSlugs/${tenant.slug}`).catch(() => null)
    : null;

  const collections = {};
  for (const col of TENANT_SUBCOLLECTIONS) {
    collections[col] = await fsListAllDocs(env, `tenants/${tenantId}/${col}`, 5000);
  }

  const subcollections = {
    heldCarts: {},
    advanceHistory: {},
    salaryHistory: {},
  };

  for (const u of collections.users || []) {
    const held = await fsListAllDocs(env, `tenants/${tenantId}/users/${u.id}/heldCarts`, 500);
    if (held.length > 0) subcollections.heldCarts[u.id] = held;
  }
  for (const emp of collections.employees || []) {
    const [adv, sal] = await Promise.all([
      fsListAllDocs(env, `tenants/${tenantId}/employees/${emp.id}/advanceHistory`, 1000),
      fsListAllDocs(env, `tenants/${tenantId}/employees/${emp.id}/salaryHistory`, 1000),
    ]);
    if (adv.length > 0) subcollections.advanceHistory[emp.id] = adv;
    if (sal.length > 0) subcollections.salaryHistory[emp.id] = sal;
  }

  return {
    version: 1,
    exportedAt: Date.now(),
    exportedBy: process.env.BACKUP_SOURCE || 'cli-backup-script',
    projectId: env.FIREBASE_PROJECT_ID,
    tenantId,
    tenant,
    storeSlug,
    collections,
    subcollections,
  };
}

async function main() {
  const ifNeededToday = process.argv.includes('--if-needed-today');
  const saRaw = resolveServiceAccountRaw();
  const saParsed = JSON.parse(saRaw);
  const projectId = process.env.FIREBASE_PROJECT_ID || saParsed.project_id;
  const source = process.env.BACKUP_SOURCE || 'cli-backup-script';
  const nowMs = Date.now();
  const todayCat = getCatDateString(nowMs);
  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_SERVICE_ACCOUNT_JSON: saRaw,
  };

  try {
    await getAdminAccessToken(env);

    if (ifNeededToday) {
      const last = await fsGetDoc(env, 'platformConfig/lastDailyBackup').catch(() => null);
      if (last?.status === 'SUCCESS' && last?.backupDateCat === todayCat) {
        console.log(`Daily backup for ${todayCat} (CAT) already succeeded at ${new Date(last.lastSuccessAt).toISOString()}. Skipping catch-up.`);
        return;
      }
    }

    const dateTag = new Date(nowMs).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const baseOutDir = process.env.BACKUP_OUT_DIR
      ? path.resolve(process.cwd(), process.env.BACKUP_OUT_DIR)
      : path.resolve(process.cwd(), process.env.BACKUP_DIR || './backups', dateTag);
    mkdirSync(baseOutDir, { recursive: true });

    const targetTenantId = String(process.env.TENANT_ID || '').trim();
    const tenants = targetTenantId
      ? [await fsGetDoc(env, `tenants/${targetTenantId}`)].filter(Boolean)
      : await fsListAllDocs(env, 'tenants', 500);

    console.log(`\n=== MsikaFlo Tenant Backup ===`);
    console.log(`Project:  ${projectId}`);
    console.log(`CAT Date: ${todayCat}`);
    console.log(`Output:   ${baseOutDir}`);
    console.log(`Tenants:  ${tenants.length}\n`);

    let grandTotalDocs = 0;
    const tenantManifest = [];

    for (const tenant of tenants) {
      const snapshot = await exportTenant(env, tenant);
      const totalDocs =
        Object.values(snapshot.collections).reduce((sum, list) => sum + list.length, 0) +
        Object.values(snapshot.subcollections.heldCarts).reduce((sum, list) => sum + list.length, 0) +
        Object.values(snapshot.subcollections.advanceHistory).reduce((sum, list) => sum + list.length, 0) +
        Object.values(snapshot.subcollections.salaryHistory).reduce((sum, list) => sum + list.length, 0);

      grandTotalDocs += totalDocs;
      const outPath = path.join(baseOutDir, `${tenant.id}.json`);
      writeFileSync(outPath, JSON.stringify(snapshot, null, 2), 'utf8');
      tenantManifest.push({
        tenantId: tenant.id,
        businessName: tenant.businessName,
        deletedAt: tenant.deletedAt || null,
        totalDocs,
      });
      console.log(`✓ Backed up ${tenant.businessName} (${tenant.id}) -> ${totalDocs} docs -> ${outPath}`);
    }

    if (!targetTenantId) {
      const [packages, storeSlugs, platformConfig, payments] = await Promise.all([
        fsListAllDocs(env, 'packages', 50),
        fsListAllDocs(env, 'storeSlugs', 500),
        fsListAllDocs(env, 'platformConfig', 100),
        fsListAllDocs(env, 'payments', 1000),
      ]);
      writeFileSync(
        path.join(baseOutDir, '_platform_control_plane.json'),
        JSON.stringify({ exportedAt: nowMs, packages, storeSlugs, platformConfig, payments }, null, 2),
        'utf8',
      );
      writeFileSync(
        path.join(baseOutDir, '_manifest.json'),
        JSON.stringify({
          exportedAt: nowMs,
          backupDateCat: todayCat,
          projectId,
          source,
          tenantCount: tenants.length,
          totalDocs: grandTotalDocs,
          tenants: tenantManifest,
        }, null, 2),
        'utf8',
      );

      await fsSetDoc(
        env,
        'platformConfig/lastDailyBackup',
        {
          backupDateCat: todayCat,
          lastSuccessAt: Date.now(),
          lastAttemptAt: nowMs,
          tenantCount: tenants.length,
          totalDocs: grandTotalDocs,
          status: 'SUCCESS',
          source,
          error: '',
        },
        false,
      );
    }

    console.log('\nBackup completed successfully.');
  } catch (err) {
    const errMsg = String(err?.message || err || 'Unknown backup error').slice(0, 300);
    try {
      await fsSetDoc(
        env,
        'platformConfig/lastDailyBackup',
        {
          lastAttemptAt: nowMs,
          status: 'FAILED',
          source,
          error: errMsg,
        },
        true,
      );
      const notifId = crypto.randomUUID();
      await fsSetDoc(
        env,
        `platformNotifications/${notifId}`,
        {
          id: notifId,
          type: 'BACKUP_FAILED',
          tenantId: 'platform',
          businessName: 'MsikaFlo Daily Backup',
          ownerEmail: 'indelibletechnologiesmw@gmail.com',
          triggerSource: 'DAILY_BACKUP_SCRIPT',
          reason: `Automatic nightly backup failed: ${errMsg}`,
          read: false,
          createdAt: Date.now(),
        },
        false,
      );
    } catch {
      // Ignore secondary logging failures
    }
    throw err;
  }
}

main().catch((err) => {
  console.error('Backup failed:', err?.message || err);
  process.exit(1);
});
