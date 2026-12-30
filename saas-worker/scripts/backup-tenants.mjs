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
  'credits',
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
  'notifications',
  'legalAcceptances',
];

function encryptBufferAesGcm(plainBuf, secretKey) {
  const key = crypto.createHash('sha256').update(String(secretKey)).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: 'msikaflo-enc-v1',
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    sha256Plain: crypto.createHash('sha256').update(plainBuf).digest('hex'),
  };
}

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

async function exportTenant(env, tenant, sinceMs = 0) {
  const tenantId = tenant.id;
  const storeSlug = tenant.slug
    ? await fsGetDoc(env, `storeSlugs/${tenant.slug}`).catch(() => null)
    : null;

  const docTimestamp = (d) =>
    Math.max(
      Number(d?.updatedAt || 0),
      Number(d?.createdAt || 0),
      Number(d?.timestamp || 0),
      Number(d?.acceptedAt || 0),
      Number(d?.reviewedAt || 0),
    );

  const collections = {};
  for (const col of TENANT_SUBCOLLECTIONS) {
    const allDocs = await fsListAllDocs(env, `tenants/${tenantId}/${col}`, 50000);
    collections[col] = sinceMs > 0
      ? allDocs.filter((d) => docTimestamp(d) === 0 || docTimestamp(d) >= sinceMs)
      : allDocs;
  }

  const subcollections = {
    heldCarts: {},
    advanceHistory: {},
    salaryHistory: {},
  };

  const userIdsForSub = await fsListAllDocs(env, `tenants/${tenantId}/users`, 5000).catch(() => []);
  for (const u of userIdsForSub) {
    const held = await fsListAllDocs(env, `tenants/${tenantId}/users/${u.id}/heldCarts`, 1000);
    const filtered = sinceMs > 0 ? held.filter((d) => docTimestamp(d) === 0 || docTimestamp(d) >= sinceMs) : held;
    if (filtered.length > 0) subcollections.heldCarts[u.id] = filtered;
  }
  const empIdsForSub = await fsListAllDocs(env, `tenants/${tenantId}/employees`, 5000).catch(() => []);
  for (const emp of empIdsForSub) {
    const [adv, sal] = await Promise.all([
      fsListAllDocs(env, `tenants/${tenantId}/employees/${emp.id}/advanceHistory`, 5000),
      fsListAllDocs(env, `tenants/${tenantId}/employees/${emp.id}/salaryHistory`, 5000),
    ]);
    const filteredAdv = sinceMs > 0 ? adv.filter((d) => docTimestamp(d) === 0 || docTimestamp(d) >= sinceMs) : adv;
    const filteredSal = sinceMs > 0 ? sal.filter((d) => docTimestamp(d) === 0 || docTimestamp(d) >= sinceMs) : sal;
    if (filteredAdv.length > 0) subcollections.advanceHistory[emp.id] = filteredAdv;
    if (filteredSal.length > 0) subcollections.salaryHistory[emp.id] = filteredSal;
  }

  return {
    version: 2,
    mode: sinceMs > 0 ? 'incremental' : 'full',
    ...(sinceMs > 0 ? { incrementalSince: sinceMs } : {}),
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
  const incrementalMode = process.argv.includes('--incremental');
  const encryptionKey = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  const saRaw = resolveServiceAccountRaw();
  const saParsed = JSON.parse(saRaw);
  const projectId = process.env.FIREBASE_PROJECT_ID || saParsed.project_id;
  const source = process.env.BACKUP_SOURCE || (incrementalMode ? 'hourly-incremental-backup' : 'cli-backup-script');
  const nowMs = Date.now();
  const todayCat = getCatDateString(nowMs);
  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_SERVICE_ACCOUNT_JSON: saRaw,
  };

  let sinceMs = 0;
  try {
    await getAdminAccessToken(env);

    if (ifNeededToday && !incrementalMode) {
      const last = await fsGetDoc(env, 'platformConfig/lastDailyBackup').catch(() => null);
      if (last?.status === 'SUCCESS' && last?.backupDateCat === todayCat) {
        console.log(`Daily backup for ${todayCat} (CAT) already succeeded at ${new Date(last.lastSuccessAt).toISOString()}. Skipping catch-up.`);
        return;
      }
    }

    if (incrementalMode) {
      const lastInc = await fsGetDoc(env, 'platformConfig/lastIncrementalBackup').catch(() => null);
      sinceMs = Number(lastInc?.lastSuccessAt || 0) > 0
        ? Math.max(0, Number(lastInc.lastSuccessAt) - 5 * 60 * 1000)
        : nowMs - 2 * 60 * 60 * 1000;
    }

    const dateTag = new Date(nowMs).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const baseOutDir = process.env.BACKUP_OUT_DIR
      ? path.resolve(process.cwd(), process.env.BACKUP_OUT_DIR)
      : path.resolve(process.cwd(), process.env.BACKUP_DIR || './backups', `${dateTag}${incrementalMode ? '-inc' : ''}`);
    mkdirSync(baseOutDir, { recursive: true });

    const targetTenantId = String(process.env.TENANT_ID || '').trim();
    const tenants = targetTenantId
      ? [await fsGetDoc(env, `tenants/${targetTenantId}`)].filter(Boolean)
      : await fsListAllDocs(env, 'tenants', 5000);

    console.log(`\n=== MsikaFlo Tenant Backup (${incrementalMode ? 'INCREMENTAL <=1h RPO' : 'FULL SNAPSHOT'}) ===`);
    console.log(`Project:    ${projectId}`);
    console.log(`CAT Date:   ${todayCat}`);
    console.log(`Encryption: ${encryptionKey ? 'AES-256-GCM ENABLED' : 'Plain JSON (set BACKUP_ENCRYPTION_KEY for AES-256-GCM)'}`);
    console.log(`Output:     ${baseOutDir}`);
    console.log(`Tenants:    ${tenants.length}\n`);

    const writeBackupArtifact = (filenameBase, obj) => {
      const jsonStr = JSON.stringify(obj, null, 2);
      const plainBuf = Buffer.from(jsonStr, 'utf8');
      const sha256Plain = crypto.createHash('sha256').update(plainBuf).digest('hex');
      if (encryptionKey) {
        const encPayload = encryptBufferAesGcm(plainBuf, encryptionKey);
        const encPath = path.join(baseOutDir, `${filenameBase}.json.enc`);
        writeFileSync(encPath, JSON.stringify(encPayload, null, 2), 'utf8');
        return { file: `${filenameBase}.json.enc`, encrypted: true, sha256Plain, bytes: plainBuf.length };
      }
      const outPath = path.join(baseOutDir, `${filenameBase}.json`);
      writeFileSync(outPath, plainBuf);
      return { file: `${filenameBase}.json`, encrypted: false, sha256Plain, bytes: plainBuf.length };
    };

    let grandTotalDocs = 0;
    const tenantManifest = [];
    const checksums = {};

    for (const tenant of tenants) {
      const snapshot = await exportTenant(env, tenant, sinceMs);
      const totalDocs =
        Object.values(snapshot.collections).reduce((sum, list) => sum + list.length, 0) +
        Object.values(snapshot.subcollections.heldCarts).reduce((sum, list) => sum + list.length, 0) +
        Object.values(snapshot.subcollections.advanceHistory).reduce((sum, list) => sum + list.length, 0) +
        Object.values(snapshot.subcollections.salaryHistory).reduce((sum, list) => sum + list.length, 0);

      grandTotalDocs += totalDocs;
      const meta = writeBackupArtifact(tenant.id, snapshot);
      checksums[meta.file] = meta.sha256Plain;
      tenantManifest.push({
        tenantId: tenant.id,
        businessName: tenant.businessName,
        deletedAt: tenant.deletedAt || null,
        totalDocs,
        file: meta.file,
        encrypted: meta.encrypted,
        sha256: meta.sha256Plain,
      });
      console.log(`✓ Backed up ${tenant.businessName} (${tenant.id}) -> ${totalDocs} docs -> ${meta.file}`);
    }

    if (!targetTenantId) {
      const [packages, storeSlugs, platformConfig, payments, legalDocuments, legalAcceptances, securityIncidents] = await Promise.all([
        fsListAllDocs(env, 'packages', 200),
        fsListAllDocs(env, 'storeSlugs', 5000),
        fsListAllDocs(env, 'platformConfig', 500),
        fsListAllDocs(env, 'payments', 10000),
        fsListAllDocs(env, 'legalDocuments', 200),
        fsListAllDocs(env, 'legalAcceptances', 10000),
        fsListAllDocs(env, 'securityIncidents', 2000).catch(() => []),
      ]);
      const cpMeta = writeBackupArtifact('_platform_control_plane', {
        exportedAt: nowMs,
        mode: incrementalMode ? 'incremental' : 'full',
        packages,
        storeSlugs,
        platformConfig,
        payments,
        legalDocuments,
        legalAcceptances,
        securityIncidents,
      });
      checksums[cpMeta.file] = cpMeta.sha256Plain;

      writeFileSync(
        path.join(baseOutDir, '_manifest.json'),
        JSON.stringify({
          exportedAt: nowMs,
          backupDateCat: todayCat,
          mode: incrementalMode ? 'incremental' : 'full',
          incrementalSince: sinceMs || null,
          encrypted: Boolean(encryptionKey),
          projectId,
          source,
          tenantCount: tenants.length,
          totalDocs: grandTotalDocs,
          checksums,
          tenants: tenantManifest,
        }, null, 2),
        'utf8',
      );

      if (incrementalMode) {
        await fsSetDoc(
          env,
          'platformConfig/lastIncrementalBackup',
          {
            backupDateCat: todayCat,
            lastSuccessAt: Date.now(),
            lastAttemptAt: nowMs,
            tenantCount: tenants.length,
            totalDocs: grandTotalDocs,
            encrypted: Boolean(encryptionKey),
            status: 'SUCCESS',
            source,
            error: '',
          },
          false,
        );
      } else {
        await fsSetDoc(
          env,
          'platformConfig/lastDailyBackup',
          {
            backupDateCat: todayCat,
            lastSuccessAt: Date.now(),
            lastAttemptAt: nowMs,
            tenantCount: tenants.length,
            totalDocs: grandTotalDocs,
            encrypted: Boolean(encryptionKey),
            status: 'SUCCESS',
            source,
            error: '',
          },
          false,
        );
      }
    }

    console.log('\nBackup completed successfully.');
  } catch (err) {
    const errMsg = String(err?.message || err || 'Unknown backup error').slice(0, 300);
    try {
      const targetDoc = incrementalMode ? 'platformConfig/lastIncrementalBackup' : 'platformConfig/lastDailyBackup';
      await fsSetDoc(
        env,
        targetDoc,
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
          businessName: incrementalMode ? 'MsikaFlo Hourly Backup' : 'MsikaFlo Daily Backup',
          ownerEmail: 'indelibletechnologiesmw@gmail.com',
          triggerSource: incrementalMode ? 'INCREMENTAL_BACKUP_SCRIPT' : 'DAILY_BACKUP_SCRIPT',
          reason: `Automatic backup failed: ${errMsg}`,
          read: false,
          createdAt: Date.now(),
        },
        false,
      );
      await fsSetDoc(
        env,
        `securityIncidents/sec_bkp_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
        {
          id: `sec_bkp_${Date.now()}`,
          utcTimestamp: new Date().toISOString(),
          malawiTimestamp: `${new Date(Date.now() + 7200000).toISOString().replace('T', ' ').slice(0, 19)} CAT (UTC+2)`,
          createdAt: Date.now(),
          sourceIp: 'github-actions',
          geoEstimate: { country: 'System', city: 'CI', region: 'Backup', isEstimated: true, note: 'Scheduled backup runner.' },
          accountName: source,
          email: '',
          uid: '',
          phone: '',
          device: { deviceType: 'bot', browser: 'BackupRunner', os: 'Linux', deviceModelNote: 'CI backup runner', userAgent: source },
          targetTenantId: 'platform',
          targetEndpoint: '/scripts/backup-tenants',
          httpMethod: 'CRON',
          attemptedOperation: incrementalMode ? 'Hourly incremental backup' : 'Daily full backup',
          attackCategory: 'BACKUP_FAILURE',
          severity: 'CRITICAL',
          detectionMechanism: 'Automated backup script catch handler',
          securityResponse: 'Logged CRITICAL incident & platform notification',
          outcome: 'FAILED',
          details: errMsg,
          resolved: false,
          alertSent: false,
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
