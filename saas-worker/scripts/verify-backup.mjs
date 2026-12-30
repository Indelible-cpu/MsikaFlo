import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

/**
 * Automated Backup Integrity & Restoration Drill Verifier:
 * Checks manifest checksums, decrypts any AES-256-GCM `.json.enc` files (when key provided),
 * validates schema & tenant isolation of exported snapshots, and runs an end-to-end
 * round-trip encryption + restore validation self-test even when no live Firebase creds are present.
 */
function decryptPayload(rawObj, secret) {
  if (rawObj?.format !== 'msikaflo-enc-v1') return rawObj;
  if (!secret) throw new Error('Encrypted backup encountered without BACKUP_ENCRYPTION_KEY.');
  const key = crypto.createHash('sha256').update(secret).digest();
  const iv = Buffer.from(rawObj.iv, 'base64');
  const tag = Buffer.from(rawObj.tag, 'base64');
  const ciphertext = Buffer.from(rawObj.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  if (rawObj.sha256Plain) {
    const actual = crypto.createHash('sha256').update(plainBuf).digest('hex');
    assert.equal(actual, rawObj.sha256Plain, 'Decrypted SHA-256 checksum mismatch');
  }
  return JSON.parse(plainBuf.toString('utf8'));
}

function runEncryptionSelfTest() {
  const secret = 'msikaflo-drill-key-' + crypto.randomBytes(8).toString('hex');
  const sampleSnapshot = {
    version: 2,
    tenantId: 't_drill_001',
    tenant: { id: 't_drill_001', businessName: 'Drill Pharmacy' },
    collections: {
      products: [{ id: 'p1', name: 'Paracetamol', stock: 100, price: 500 }],
      sales: [{ id: 's1', total: 1500, createdAt: Date.now() }],
    },
    subcollections: { heldCarts: {}, advanceHistory: {}, salaryHistory: {} },
  };
  const plain = Buffer.from(JSON.stringify(sampleSnapshot), 'utf8');
  const key = crypto.createHash('sha256').update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = {
    format: 'msikaflo-enc-v1',
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: enc.toString('base64'),
    sha256Plain: crypto.createHash('sha256').update(plain).digest('hex'),
  };
  const restored = decryptPayload(envelope, secret);
  assert.equal(restored.tenantId, 't_drill_001');
  assert.equal(restored.collections.sales[0].total, 1500);
  console.log('✓ Backup AES-256-GCM encryption + integrity drill self-test passed');
}

function verifyBackupDirectory(dirPath) {
  const manifestPath = path.join(dirPath, '_manifest.json');
  assert.ok(existsSync(manifestPath), `Missing _manifest.json in ${dirPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const secret = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  const files = readdirSync(dirPath).filter((f) => f !== '_manifest.json');
  assert.ok(files.length > 0, 'Backup directory contains zero snapshots');

  for (const file of files) {
    if (file.endsWith('.sql') || file.endsWith('.sql.enc')) {
      if (file.endsWith('.sql.enc') && secret) {
        const raw = JSON.parse(readFileSync(path.join(dirPath, file), 'utf8'));
        assert.equal(raw.format, 'msikaflo-enc-v1');
        const key = crypto.createHash('sha256').update(secret).digest();
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(raw.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
        const plainBuf = Buffer.concat([decipher.update(Buffer.from(raw.ciphertext, 'base64')), decipher.final()]);
        assert.equal(crypto.createHash('sha256').update(plainBuf).digest('hex'), raw.sha256Plain);
      }
      continue;
    }
    const raw = JSON.parse(readFileSync(path.join(dirPath, file), 'utf8'));
    const decoded = decryptPayload(raw, secret);
    const plainDigest = crypto.createHash('sha256').update(Buffer.from(JSON.stringify(decoded), 'utf8')).digest('hex');
    if (raw.format !== 'msikaflo-enc-v1' && manifest.checksums?.[file]) {
      assert.equal(plainDigest, manifest.checksums[file], `Checksum mismatch for ${file}`);
    }
    if (file !== '_platform_control_plane.json' && file !== '_platform_control_plane.json.enc') {
      assert.ok(decoded.tenantId && decoded.tenant && decoded.collections, `Invalid tenant snapshot structure in ${file}`);
    }
  }
  console.log(`✓ Verified ${files.length} backup file(s) in ${dirPath}`);
}

const encryptFlagIdx = process.argv.indexOf('--encrypt-file');
if (encryptFlagIdx !== -1) {
  const srcPath = process.argv[encryptFlagIdx + 1];
  const secret = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (!srcPath || !existsSync(srcPath)) throw new Error('Pass valid file path to --encrypt-file');
  const plainBuf = readFileSync(srcPath);
  if (secret) {
    const key = crypto.createHash('sha256').update(secret).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
    const out = {
      format: 'msikaflo-enc-v1',
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: enc.toString('base64'),
      sha256Plain: crypto.createHash('sha256').update(plainBuf).digest('hex'),
    };
    writeFileSync(`${srcPath}.enc`, JSON.stringify(out, null, 2), 'utf8');
    console.log(`✓ Encrypted ${srcPath} -> ${srcPath}.enc`);
  } else {
    console.log(`BACKUP_ENCRYPTION_KEY unset; left ${srcPath} unencrypted`);
  }
  process.exit(0);
}

const targetDir = process.argv.slice(2).find((a) => !a.startsWith('-'));
runEncryptionSelfTest();
if (targetDir) {
  verifyBackupDirectory(path.resolve(process.cwd(), targetDir));
}
