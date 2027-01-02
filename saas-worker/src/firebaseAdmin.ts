import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';
import type { Env, UserRole, VerifiedFirebaseUser } from './types';

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

const firebaseKeys = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

let cachedToken: { token: string; exp: number; projectId: string } | null = null;

export class UpstreamServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'UpstreamServiceError';
    this.status = status;
  }
}

function throwFirestoreError(action: string, status: number, bodyText: string): never {
  // Keep upstream diagnostics in Worker logs, but never return raw Google error details to customers.
  console.error('[firestore-upstream-error]', JSON.stringify({
    action,
    status,
    response: bodyText.slice(0, 1200),
    timestamp: new Date().toISOString(),
  }));
  if (status === 429 || bodyText.includes('RESOURCE_EXHAUSTED')) {
    throw new UpstreamServiceError(429, `Firestore ${action} quota or capacity limit reached (${status}): ${bodyText}`);
  }
  if (status >= 500 || status === 408) {
    throw new UpstreamServiceError(503, `Firestore ${action} unavailable (${status}): ${bodyText}`);
  }
  throw new Error(`Firestore ${action} failed (${status}): ${bodyText}`);
}

async function upstreamFetch(url: string, init?: RequestInit, action = 'request'): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err: any) {
    throw new UpstreamServiceError(503, `Upstream ${action} network error: ${err?.message || String(err)}`);
  }
}

export function parseServiceAccount(raw: string): ServiceAccount {
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const sanitized = raw.replace(/\\([^"\\/bfnrtu])/g, '$1');
    parsed = JSON.parse(sanitized);
  }
  let pk = String(parsed.private_key || '');
  if (pk.includes('\\n')) pk = pk.replace(/\\n/g, '\n');
  parsed.private_key = pk;
  return parsed;
}

export async function getAdminAccessToken(env: Env): Promise<{ accessToken: string; account: ServiceAccount }> {
  const account = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if (account.project_id !== env.FIREBASE_PROJECT_ID) {
    throw new Error('Firebase service account project mismatch.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.projectId === env.FIREBASE_PROJECT_ID && cachedToken.exp - 120 > nowSec) {
    return { accessToken: cachedToken.token, account };
  }

  const key = await importPKCS8(account.private_key, 'RS256');
  const assertion = await new SignJWT({
    scope: [
      'https://www.googleapis.com/auth/datastore',
      'https://www.googleapis.com/auth/identitytoolkit',
      'https://www.googleapis.com/auth/firebase.messaging',
    ].join(' '),
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(account.client_email)
    .setSubject(account.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);

  const res = await upstreamFetch(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    },
    'Google OAuth',
  );
  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 429) {
      throw new UpstreamServiceError(429, `Google OAuth rate limited: ${errText}`);
    }
    if (res.status >= 500 || res.status === 408) {
      throw new UpstreamServiceError(503, `Google OAuth unavailable (${res.status}): ${errText}`);
    }
    throw new Error(`Google OAuth failed: ${errText}`);
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error('Missing Google access token.');

  cachedToken = {
    token: body.access_token,
    exp: nowSec + (body.expires_in || 3600),
    projectId: env.FIREBASE_PROJECT_ID,
  };
  return { accessToken: body.access_token, account };
}

export async function verifyFirebaseIdToken(request: Request, env: Env): Promise<VerifiedFirebaseUser> {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) throw new Error('Authentication required.');
  const token = header.slice(7);
  const { payload } = await jwtVerify(token, firebaseKeys, {
    audience: env.FIREBASE_PROJECT_ID,
    issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
  });

  const uid = typeof payload.sub === 'string' ? payload.sub : '';
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  if (!uid) throw new Error('Invalid Firebase user token.');

  const allowlistedAdmins = (env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const isSuperAdmin = payload.isSuperAdmin === true && allowlistedAdmins.includes(email);
  const tenantId = typeof payload.tenantId === 'string' ? payload.tenantId : undefined;
  const role = typeof payload.role === 'string' ? (payload.role as UserRole) : undefined;
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : undefined;
  const firebaseClaim = (payload.firebase && typeof payload.firebase === 'object' ? payload.firebase : {}) as Record<string, any>;
  const signInProvider = typeof firebaseClaim.sign_in_provider === 'string' ? firebaseClaim.sign_in_provider : undefined;
  const signInSecondFactor = typeof firebaseClaim.sign_in_second_factor === 'string' ? firebaseClaim.sign_in_second_factor : undefined;
  const amr = Array.isArray(payload.amr) ? payload.amr.map((x) => String(x)) : undefined;

  return {
    uid,
    email,
    tenantId,
    role,
    isSuperAdmin,
    ...(authTime !== undefined ? { authTime } : {}),
    ...(signInProvider ? { signInProvider } : {}),
    ...(signInSecondFactor ? { signInSecondFactor } : {}),
    ...(amr ? { amr } : {}),
  };
}

export async function createFirebaseCustomToken(
  env: Env,
  uid: string,
  claims: Record<string, unknown> = {},
): Promise<string> {
  const { account } = await getAdminAccessToken(env);
  const key = await importPKCS8(account.private_key, 'RS256');
  return new SignJWT({ uid, claims })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(account.client_email)
    .setSubject(account.client_email)
    .setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
}

// ─── Firestore REST Codec ─────────────────────────────────────────────────────
export function encodeFsValue(val: unknown): Record<string, any> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map(encodeFsValue),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function encodeFsFields(obj: Record<string, unknown>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = encodeFsValue(v);
  }
  return fields;
}

export function decodeFsValue(v: any): any {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) {
    return Array.isArray(v.arrayValue?.values) ? v.arrayValue.values.map(decodeFsValue) : [];
  }
  if ('mapValue' in v) {
    return decodeFsDoc(v.mapValue?.fields || {});
  }
  return null;
}

export function decodeFsDoc(fields: Record<string, any> = {}): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, val] of Object.entries(fields)) {
    out[k] = decodeFsValue(val);
  }
  return out;
}

function docBaseUrl(env: Env, docPath: string): string {
  const cleanPath = docPath.replace(/^\/+/, '');
  return `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${cleanPath}`;
}

export async function fsGetDoc<T = Record<string, any>>(env: Env, docPath: string): Promise<(T & { id: string }) | null> {
  const { accessToken } = await getAdminAccessToken(env);
  const res = await upstreamFetch(
    docBaseUrl(env, docPath),
    { headers: { Authorization: `Bearer ${accessToken}` } },
    'Firestore read',
  );
  if (res.status === 404) return null;
  if (!res.ok) throwFirestoreError('read', res.status, await res.text());
  const doc = (await res.json()) as { name: string; fields?: Record<string, any> };
  const id = doc.name.split('/').pop() || '';
  return { id, ...(decodeFsDoc(doc.fields || {}) as T) };
}

export async function fsSetDoc(env: Env, docPath: string, data: Record<string, unknown>, merge = true): Promise<void> {
  const { accessToken } = await getAdminAccessToken(env);
  let url = docBaseUrl(env, docPath);
  if (merge) {
    const params = new URLSearchParams();
    for (const k of Object.keys(data)) {
      if (data[k] !== undefined) params.append('updateMask.fieldPaths', k);
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }
  const res = await upstreamFetch(
    url,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields: encodeFsFields(data) }),
    },
    'Firestore write',
  );
  if (!res.ok) throwFirestoreError('write', res.status, await res.text());
}

export async function fsDeleteDoc(env: Env, docPath: string): Promise<void> {
  const { accessToken } = await getAdminAccessToken(env);
  const res = await upstreamFetch(
    docBaseUrl(env, docPath),
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    'Firestore delete',
  );
  if (!res.ok && res.status !== 404) {
    throwFirestoreError('delete', res.status, await res.text());
  }
}

export async function fsListCollection<T = Record<string, any>>(
  env: Env,
  collectionPath: string,
  pageSize = 200,
): Promise<Array<T & { id: string }>> {
  const { accessToken } = await getAdminAccessToken(env);
  const cleanPath = collectionPath.replace(/^\/+/, '');
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${cleanPath}?pageSize=${pageSize}`;
  const res = await upstreamFetch(
    url,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    'Firestore list',
  );
  if (res.status === 404) return [];
  if (!res.ok) throwFirestoreError('list', res.status, await res.text());
  const body = (await res.json()) as { documents?: Array<{ name: string; fields?: Record<string, any> }> };
  return (body.documents || []).map((doc) => ({
    id: doc.name.split('/').pop() || '',
    ...(decodeFsDoc(doc.fields || {}) as T),
  }));
}

export async function fsListAllDocs<T = Record<string, any>>(
  env: Env,
  collectionPath: string,
  maxDocs = 5000,
  maskFields?: string[],
): Promise<Array<T & { id: string }>> {
  const { accessToken } = await getAdminAccessToken(env);
  const cleanPath = collectionPath.replace(/^\/+/, '');
  const docs: Array<T & { id: string }> = [];
  let pageToken = '';

  while (docs.length < maxDocs) {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    if (maskFields && maskFields.length > 0) {
      for (const field of maskFields) {
        qs.append('mask.fieldPaths', field);
      }
    }
    const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${cleanPath}?${qs}`;
    const res = await upstreamFetch(
      url,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      'Firestore list',
    );
    if (res.status === 404) break;
    if (!res.ok) throwFirestoreError('list', res.status, await res.text());
    const body = (await res.json()) as {
      documents?: Array<{ name: string; fields?: Record<string, any> }>;
      nextPageToken?: string;
    };
    for (const doc of body.documents || []) {
      docs.push({
        id: doc.name.split('/').pop() || '',
        ...(decodeFsDoc(doc.fields || {}) as T),
      });
      if (docs.length >= maxDocs) break;
    }
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }

  return docs;
}

export async function fsQueryEquals<T = Record<string, any>>(
  env: Env,
  collectionId: string,
  filters: Array<{ field: string; value: string | number | boolean }>,
  limit = 200,
): Promise<Array<T & { id: string }>> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;

  const fieldFilters = filters.map((f) => ({
    fieldFilter: {
      field: { fieldPath: f.field },
      op: 'EQUAL',
      value: encodeFsValue(f.value),
    },
  }));

  const where =
    fieldFilters.length === 1
      ? fieldFilters[0]
      : { compositeFilter: { op: 'AND', filters: fieldFilters } };

  const res = await upstreamFetch(
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where,
          limit,
        },
      }),
    },
    'Firestore query',
  );
  if (!res.ok) throwFirestoreError('query', res.status, await res.text());
  const rows = (await res.json()) as Array<{ document?: { name: string; fields?: Record<string, any> } }>;
  const docs: Array<T & { id: string }> = [];
  for (const row of rows) {
    if (!row.document) continue;
    docs.push({
      id: row.document.name.split('/').pop() || '',
      ...(decodeFsDoc(row.document.fields || {}) as T),
    });
  }
  return docs;
}

export async function fsQueryLessThanInCollection<T = Record<string, any>>(
  env: Env,
  parentPath: string,
  collectionId: string,
  field: string,
  value: string | number,
  limit = 10000,
): Promise<Array<T & { id: string }>> {
  const { accessToken } = await getAdminAccessToken(env);
  const cleanParent = parentPath;
  const parent = `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${cleanParent}`;
  const url = `https://firestore.googleapis.com/v1/${parent}:runQuery`;
  const queryInit: RequestInit = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: field },
            op: 'LESS_THAN',
            value: encodeFsValue(value),
          },
        },
        limit,
      },
    }),
  };

  // This is a read-only query, so a small bounded retry is safe for transient
  // Firestore throttling. Never retry writes or deletes automatically.
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    res = await upstreamFetch(url, queryInit, 'Firestore range query');
    if (res.status !== 429 || attempt === 2) break;
    const retryAfterHeader = Number(res.headers.get('Retry-After') || 0);
    const delayMs = retryAfterHeader > 0
      ? Math.min(3000, retryAfterHeader * 1000)
      : 400 * (2 ** attempt);
    console.warn('[firestore-range-query-retry]', JSON.stringify({
      attempt: attempt + 1,
      delayMs,
      status: res.status,
      timestamp: new Date().toISOString(),
    }));
    await res.text(); // release the response body before retrying
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  if (!res) throw new UpstreamServiceError(503, 'Firestore range query did not return a response.');
  if (!res.ok) throwFirestoreError('range query', res.status, await res.text());
  const rows = (await res.json()) as Array<{ document?: { name: string; fields?: Record<string, any> } }>;
  return rows
    .filter((row) => Boolean(row.document))
    .map((row) => ({
      id: row.document!.name.split('/').pop() || '',
      ...(decodeFsDoc(row.document!.fields || {}) as T),
    }));
}

export async function fsAggregateTenantCollection(
  env: Env,
  tenantId: string,
  collectionId: string,
  options?: { sinceField?: string; sinceMs?: number; sumField?: string },
): Promise<{ count: number; sum: number }> {
  try {
    const { accessToken } = await getAdminAccessToken(env);
    const parent = `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/tenants/${encodeURIComponent(tenantId)}`;
    const url = `https://firestore.googleapis.com/v1/${parent}:runAggregationQuery`;
    const structuredQuery: Record<string, any> = {
      from: [{ collectionId }],
    };
    if (options?.sinceField && typeof options.sinceMs === 'number') {
      structuredQuery.where = {
        fieldFilter: {
          field: { fieldPath: options.sinceField },
          op: 'GREATER_THAN_OR_EQUAL',
          value: encodeFsValue(options.sinceMs),
        },
      };
    }
    const aggregations: Array<Record<string, any>> = [{ alias: 'totalCount', count: {} }];
    if (options?.sumField) {
      aggregations.push({
        alias: 'totalSum',
        sum: { field: { fieldPath: options.sumField } },
      });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredAggregationQuery: {
          structuredQuery,
          aggregations,
        },
      }),
    });
    if (!res.ok) return { count: 0, sum: 0 };
    const rows = (await res.json()) as Array<{ result?: { aggregateFields?: Record<string, any> } }>;
    const fields = rows?.[0]?.result?.aggregateFields || {};
    const countVal = fields.totalCount?.integerValue ?? fields.totalCount?.doubleValue ?? 0;
    const sumVal = fields.totalSum?.doubleValue ?? fields.totalSum?.integerValue ?? 0;
    return {
      count: Number(countVal) || 0,
      sum: Number(sumVal) || 0,
    };
  } catch {
    return { count: 0, sum: 0 };
  }
}

export async function fsQueryLatestCreatedAt(
  env: Env,
  tenantId: string,
  collectionId: string,
): Promise<number | null> {
  try {
    const { accessToken } = await getAdminAccessToken(env);
    const parent = `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/tenants/${encodeURIComponent(tenantId)}`;
    const url = `https://firestore.googleapis.com/v1/${parent}:runQuery`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
          limit: 1,
        },
      }),
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ document?: { fields?: Record<string, any> } }>;
    const docFields = rows?.[0]?.document?.fields;
    if (!docFields) return null;
    const decoded = decodeFsDoc(docFields);
    return typeof decoded.createdAt === 'number' ? decoded.createdAt : null;
  } catch {
    return null;
  }
}

export async function fsListAllDocPaths(env: Env, collectionPath: string): Promise<string[]> {
  const { accessToken } = await getAdminAccessToken(env);
  const cleanPath = collectionPath.replace(/^\/+/, '');
  const prefix = `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/`;
  const paths: string[] = [];
  let pageToken = '';

  while (true) {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `https://firestore.googleapis.com/v1/${prefix}${cleanPath}?${qs}`;
    const res = await upstreamFetch(
      url,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      'Firestore list',
    );
    if (res.status === 404) break;
    if (!res.ok) throwFirestoreError('list', res.status, await res.text());
    const body = (await res.json()) as { documents?: Array<{ name: string }>; nextPageToken?: string };
    for (const doc of body.documents || []) {
      if (doc.name.startsWith(prefix)) {
        paths.push(doc.name.slice(prefix.length));
      }
    }
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }

  return paths;
}

export async function fsBatchDelete(env: Env, docPaths: string[]): Promise<number> {
  if (!docPaths.length) return 0;
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const chunkSize = 200;
  let deleted = 0;

  for (let i = 0; i < docPaths.length; i += chunkSize) {
    const chunk = docPaths.slice(i, i + chunkSize);
    const writes = chunk.map((p) => ({
      delete: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${p.replace(/^\/+/, '')}`,
    }));
    const res = await upstreamFetch(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes }),
      },
      'Firestore batch delete',
    );
    if (!res.ok) throwFirestoreError('batch delete', res.status, await res.text());
    deleted += chunk.length;
  }
  return deleted;
}

export async function fsBatchWrite(
  env: Env,
  writes: Array<{ docPath: string; data: Record<string, unknown>; createOnly?: boolean }>,
): Promise<void> {
  if (!writes.length) return;
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const formattedWrites = writes.map((w) => ({
    update: {
      name: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${w.docPath.replace(/^\/+/, '')}`,
      fields: encodeFsFields(w.data),
    },
    ...(w.createOnly ? { currentDocument: { exists: false } } : {}),
  }));
  const res = await upstreamFetch(
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: formattedWrites }),
    },
    'Firestore batch commit',
  );
  if (!res.ok) throwFirestoreError('batch commit', res.status, await res.text());
}

export async function fsBatchWriteChunked(
  env: Env,
  writes: Array<{ docPath: string; data: Record<string, unknown>; createOnly?: boolean }>,
): Promise<number> {
  if (!writes.length) return 0;
  let batch: Array<{ docPath: string; data: Record<string, unknown>; createOnly?: boolean }> = [];
  let batchBytes = 0;
  let committed = 0;

  for (const w of writes) {
    const estBytes = w.docPath.length + JSON.stringify(w.data).length * 2;
    if (batch.length >= 25 || (batch.length > 0 && batchBytes + estBytes > 1_500_000)) {
      await fsBatchWrite(env, batch);
      committed += batch.length;
      batch = [];
      batchBytes = 0;
    }
    batch.push(w);
    batchBytes += estBytes;
  }
  if (batch.length > 0) {
    await fsBatchWrite(env, batch);
    committed += batch.length;
  }
  return committed;
}

export class FsTxConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FsTxConflictError';
  }
}

export async function fsBeginTransaction(env: Env): Promise<string> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:beginTransaction`;
  const res = await upstreamFetch(
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ options: { readWrite: {} } }),
    },
    'Firestore beginTransaction',
  );
  if (!res.ok) throwFirestoreError('beginTransaction', res.status, await res.text());
  const body = (await res.json()) as { transaction?: string };
  if (!body.transaction) throw new UpstreamServiceError(503, 'Firestore did not return transaction token.');
  return body.transaction;
}

export async function fsGetDocTx<T = Record<string, any>>(
  env: Env,
  docPath: string,
  transaction: string,
): Promise<(T & { id: string; _updateTime?: string }) | null> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `${docBaseUrl(env, docPath)}?transaction=${encodeURIComponent(transaction)}`;
  const res = await upstreamFetch(
    url,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    'Firestore tx read',
  );
  if (res.status === 404) return null;
  if (!res.ok) throwFirestoreError('tx read', res.status, await res.text());
  const doc = (await res.json()) as { name: string; fields?: Record<string, any>; updateTime?: string };
  const id = doc.name.split('/').pop() || '';
  return { id, _updateTime: doc.updateTime, ...(decodeFsDoc(doc.fields || {}) as T) };
}

export async function fsRollbackTx(env: Env, transaction: string): Promise<void> {
  try {
    const { accessToken } = await getAdminAccessToken(env);
    const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:rollback`;
    await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ transaction }),
    });
  } catch {
    // Non-critical cleanup
  }
}

export async function fsCommitTx(
  env: Env,
  transaction: string,
  writes: Array<{
    docPath: string;
    data: Record<string, unknown>;
    createOnly?: boolean;
    updateTime?: string;
    updateMaskFields?: string[];
  }>,
): Promise<void> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const formattedWrites = writes.map((w) => {
    const writeObj: Record<string, any> = {
      update: {
        name: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${w.docPath.replace(/^\/+/, '')}`,
        fields: encodeFsFields(w.data),
      },
    };
    if (w.updateMaskFields && w.updateMaskFields.length > 0) {
      writeObj.updateMask = { fieldPaths: w.updateMaskFields };
    }
    if (w.createOnly) {
      writeObj.currentDocument = { exists: false };
    } else if (w.updateTime) {
      writeObj.currentDocument = { updateTime: w.updateTime };
    }
    return writeObj;
  });

  const res = await upstreamFetch(
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ transaction, writes: formattedWrites }),
    },
    'Firestore tx commit',
  );
  if (res.status === 409) {
    throw new FsTxConflictError(await res.text());
  }
  if (!res.ok) {
    const errText = await res.text();
    if (errText.includes('ABORTED') || errText.includes('FAILED_PRECONDITION') || errText.includes('ALREADY_EXISTS')) {
      throw new FsTxConflictError(errText);
    }
    throwFirestoreError('tx commit', res.status, errText);
  }
}

// ─── Identity Toolkit Admin User Operations ───────────────────────────────────
export async function adminCreateAuthUser(
  env: Env,
  input: { email: string; password: string; displayName: string },
): Promise<string> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: input.email.trim().toLowerCase(),
      password: input.password,
      displayName: input.displayName,
      emailVerified: false,
    }),
  });
  const body = (await res.json()) as any;
  if (!res.ok || !body.localId) {
    const errMsg = body?.error?.message || 'Could not create user account.';
    throw new Error(errMsg);
  }
  return body.localId as string;
}

export async function adminSetCustomClaims(
  env: Env,
  uid: string,
  claims: Record<string, unknown>,
): Promise<void> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:update`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      localId: uid,
      customAttributes: JSON.stringify(claims),
    }),
  });
  if (!res.ok) throw new Error(`Failed to set custom claims: ${await res.text()}`);
}

export async function adminUpdateUserPasswordAndState(
  env: Env,
  uid: string,
  updates: { password?: string; disableUser?: boolean; revokeTokens?: boolean },
): Promise<void> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:update`;
  const payload: Record<string, unknown> = { localId: uid };
  if (updates.password) payload.password = updates.password;
  if (updates.disableUser !== undefined) payload.disableUser = updates.disableUser;
  if (updates.revokeTokens) payload.validSince = String(Math.floor(Date.now() / 1000));

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Failed to update auth account: ${await res.text()}`);
}

export async function adminLookupAuthByUid(
  env: Env,
  uid: string,
): Promise<{ localId: string; email?: string; disabled?: boolean; validSince?: string; customAttributes?: string } | null> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:lookup`;
  const res = await upstreamFetch(
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ localId: [uid] }),
    },
    'Identity Toolkit lookup',
  );
  if (!res.ok) {
    throw new UpstreamServiceError(
      res.status === 429 ? 429 : 503,
      `Identity Toolkit lookup failed (${res.status})`,
    );
  }
  const body = (await res.json()) as {
    users?: Array<{ localId: string; email?: string; disabled?: boolean; validSince?: string; customAttributes?: string }>;
  };
  return body?.users?.[0] || null;
}

export async function adminLookupAuthByEmail(
  env: Env,
  email: string,
): Promise<{ localId: string; email?: string; disabled?: boolean; validSince?: string; customAttributes?: string } | null> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:lookup`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: [email.trim().toLowerCase()] }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    users?: Array<{ localId: string; email?: string; disabled?: boolean; validSince?: string; customAttributes?: string }>;
  };
  return body?.users?.[0] || null;
}

export async function adminDeleteAuthUser(env: Env, uid: string): Promise<void> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:delete`;
  await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ localId: uid }),
  });
}

export async function adminGeneratePasswordResetLink(
  env: Env,
  email: string,
  continueUrl?: string,
  sendByGoogleFallback = false,
): Promise<{ oobLink?: string; emailNotFound?: boolean }> {
  const { accessToken } = await getAdminAccessToken(env);
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:sendOobCode`;
  const callApi = async (includeContinueUrl: boolean) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requestType: 'PASSWORD_RESET',
        email: email.trim().toLowerCase(),
        returnOobLink: !sendByGoogleFallback,
        ...(includeContinueUrl && continueUrl ? { continueUrl } : {}),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      oobLink?: string;
      error?: { message?: string };
    };
    return { ok: res.ok, status: res.status, data };
  };

  let result = await callApi(Boolean(continueUrl));
  if (!result.ok && continueUrl && String(result.data?.error?.message || '').includes('UNAUTHORIZED_DOMAIN')) {
    result = await callApi(false);
  }
  if (!result.ok) {
    const errCode = String(result.data?.error?.message || '');
    if (errCode.includes('EMAIL_NOT_FOUND') || errCode.includes('USER_NOT_FOUND')) {
      return { emailNotFound: true };
    }
    throw new Error(`Password reset link generation failed (${result.status}): ${errCode || 'Unknown error'}`);
  }
  return { oobLink: result.data.oobLink };
}

export async function sendFcmMessages(
  env: Env,
  tokens: string[],
  notification: { title: string; body: string; url: string; data?: Record<string, string> },
): Promise<number> {
  if (!tokens.length) return 0;
  const { accessToken } = await getAdminAccessToken(env);
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`;
  const results = await Promise.allSettled(
    tokens.map((token) =>
      fetch(fcmUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: notification.title, body: notification.body },
            data: { url: notification.url, ...(notification.data || {}) },
            webpush: {
              fcm_options: { link: notification.url },
              notification: {
                title: notification.title,
                body: notification.body,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
              },
            },
          },
        }),
      }),
    ),
  );
  return results.filter((r) => r.status === 'fulfilled' && r.value.ok).length;
}
