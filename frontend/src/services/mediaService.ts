import { openDB, type IDBPDatabase } from 'idb';
import { getDoc, setDoc } from 'firebase/firestore';
import { auth, tenantDoc } from '../lib/firebase';
import { SAAS_API_URL, getActiveTenantId } from '../lib/tenantContext';

const MEDIA_PREFIX = 'media://';
const DB_NAME = 'msikaflo-media-cache';
const STORE_NAME = 'assets';
const memoryCache = new Map<string, string>();
const inflightRequests = new Map<string, Promise<string>>();

let dbPromise: Promise<IDBPDatabase> | null = null;
function getMediaDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      },
    });
  }
  return dbPromise;
}

function idbMediaKey(assetId: string): string {
  const tid = getActiveTenantId() || 'legacy';
  return `${tid}::${assetId}`;
}

export function isMediaRef(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith(MEDIA_PREFIX);
}

/**
 * Compresses an image client-side so Firestore & R2 stay well within free-tier quotas.
 */
export function compressDataUrl(
  dataUrl: string,
  maxDimension = 900,
  quality = 0.72,
): Promise<string> {
  return new Promise((resolve) => {
    if (!dataUrl.startsWith('data:image/')) {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        if (width > height) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        } else {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Stores media OFF the main Firestore onSnapshot documents (`products`, `settings/global`, `employees`)
 * to prevent Firestore egress cost spikes while remaining 100% compatible with Firebase Spark Free Tier.
 *
 * Priority:
 * 1. Cloudflare R2 via SaaS Worker (10 GB free, $0 egress) if configured.
 * 2. Lazy-loaded `/tenants/{tenantId}/media/{assetId}` Firestore doc (`media://<assetId>`) + IndexedDB cache.
 */
export async function uploadTenantMedia(
  dataUrl: string,
  folder: 'logos' | 'maps' | 'products' | 'profiles' | 'employees',
  preferredId?: string,
  maxDimension = 900,
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:')) {
    return dataUrl;
  }

  const compressed = await compressDataUrl(dataUrl, maxDimension, 0.72);
  const assetId = (preferredId || `${folder}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_');

  // Attempt Cloudflare R2 free-tier upload first when SaaS Worker is configured
  if (SAAS_API_URL && auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/media/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ dataUrl: compressed, folder, assetId }),
      });
      if (res.ok) {
        const body = (await res.json()) as { url?: string };
        if (body.url) return body.url;
      }
    } catch {
      // Fall through to Spark-native lazy media doc
    }
  }

  // Spark Free-Tier Safe Path: store in separate lazy-loaded media doc (`media://<assetId>`)
  const refUri = `${MEDIA_PREFIX}${assetId}`;
  memoryCache.set(refUri, compressed);
  await getMediaDb()
    .then((idb) => idb.put(STORE_NAME, compressed, idbMediaKey(assetId)))
    .catch(() => {});

  const mediaDocRef = tenantDoc('media', assetId);
  try {
    await Promise.race([
      setDoc(mediaDocRef, {
        id: assetId,
        folder,
        dataUrl: compressed,
        updatedAt: Date.now(),
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('OFFLINE_QUEUED')), 6000),
      ),
    ]);
  } catch (e: any) {
    if (e?.message === 'OFFLINE_QUEUED' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      console.warn('Media doc sync deferred offline:', e);
    } else {
      throw e;
    }
  }

  return refUri;
}

export async function resolveMediaUrl(src?: string | null): Promise<string> {
  if (!src) return '';
  if (!isMediaRef(src)) return src;

  const cachedMem = memoryCache.get(src);
  if (cachedMem) return cachedMem;

  const existingPromise = inflightRequests.get(src);
  if (existingPromise) return existingPromise;

  const assetId = src.slice(MEDIA_PREFIX.length);
  const promise = (async () => {
    try {
      const idb = await getMediaDb().catch(() => null);
      if (idb) {
        const cachedIdb = await idb.get(STORE_NAME, idbMediaKey(assetId)).catch(() => undefined);
        if (typeof cachedIdb === 'string' && cachedIdb) {
          memoryCache.set(src, cachedIdb);
          return cachedIdb;
        }
      }

      const snap = await getDoc(tenantDoc('media', assetId));
      if (snap.exists()) {
        const raw = snap.data() as { dataUrl?: string } | undefined;
        const dataUrl = String(raw?.dataUrl || '');
        if (dataUrl) {
          memoryCache.set(src, dataUrl);
          if (idb) idb.put(STORE_NAME, dataUrl, idbMediaKey(assetId)).catch(() => {});
          return dataUrl;
        }
      }
      return '';
    } finally {
      inflightRequests.delete(src);
    }
  })();

  inflightRequests.set(src, promise);
  return promise;
}

export async function clearTenantProductMediaCache(): Promise<void> {
  const tid = getActiveTenantId() || 'legacy';
  const keyPrefix = `${tid}::products_`;
  for (const k of Array.from(memoryCache.keys())) {
    if (k.startsWith('media://products_')) {
      memoryCache.delete(k);
    }
  }
  try {
    const idb = await getMediaDb();
    const allKeys = await idb.getAllKeys(STORE_NAME);
    await Promise.all(
      allKeys
        .filter((k) => typeof k === 'string' && k.startsWith(keyPrefix))
        .map((k) => idb.delete(STORE_NAME, k).catch(() => {})),
    );
  } catch {
    // Non-blocking IDB cleanup
  }
}

export async function clearAllTenantMediaCache(): Promise<void> {
  memoryCache.clear();
  try {
    const idb = await getMediaDb();
    await idb.clear(STORE_NAME);
  } catch {
    // Non-blocking IDB wipe on logout
  }
}
