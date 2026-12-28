import { SignJWT, jwtVerify } from 'jose';
import type { BillingCycle, Env, LicenceType, PackageEntitlements, PackageId, SubscriptionStatus } from './types';

export interface OfflineLeasePayload {
  tenantId: string;
  packageId: PackageId;
  billingCycle?: BillingCycle;
  licenceType?: LicenceType;
  isLifetime?: boolean;
  subscriptionStatus: SubscriptionStatus;
  entitlements: PackageEntitlements;
  serverNow: number;
  leaseExpiresAt: number;
  graceEndsAt: number;
}

const OFFLINE_MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function getLeaseSecretKey(env: Env): Uint8Array {
  const secret = String(env.OFFLINE_LEASE_SECRET || '').trim();
  if (secret.length < 16) {
    throw new Error('Server configuration error: OFFLINE_LEASE_SECRET must be set (min 16 characters).');
  }
  return new TextEncoder().encode(secret);
}

export async function signOfflineLease(
  env: Env,
  input: {
    tenantId: string;
    packageId: PackageId;
    billingCycle?: BillingCycle;
    licenceType?: LicenceType;
    isLifetime?: boolean;
    subscriptionStatus: SubscriptionStatus;
    entitlements: PackageEntitlements;
    graceEndsAt: number;
  },
): Promise<{ token: string; payload: OfflineLeasePayload }> {
  const nowMs = Date.now();
  const maxAllowed = input.subscriptionStatus === 'suspended'
    ? nowMs
    : input.isLifetime
      ? nowMs + OFFLINE_MAX_WINDOW_MS
      : Math.min(nowMs + OFFLINE_MAX_WINDOW_MS, Math.max(nowMs + 24 * 60 * 60 * 1000, input.graceEndsAt));

  const payload: OfflineLeasePayload = {
    tenantId: input.tenantId,
    packageId: input.packageId,
    ...(input.billingCycle ? { billingCycle: input.billingCycle } : {}),
    ...(input.licenceType ? { licenceType: input.licenceType } : {}),
    isLifetime: Boolean(input.isLifetime),
    subscriptionStatus: input.subscriptionStatus,
    entitlements: input.entitlements,
    serverNow: nowMs,
    leaseExpiresAt: maxAllowed,
    graceEndsAt: input.graceEndsAt,
  };

  const secretKey = getLeaseSecretKey(env);
  const token = await new SignJWT(payload as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime(Math.floor(maxAllowed / 1000) + 60)
    .sign(secretKey);

  return { token, payload };
}

export async function verifyOfflineLease(env: Env, token: string): Promise<OfflineLeasePayload> {
  const secretKey = getLeaseSecretKey(env);
  const { payload } = await jwtVerify(token, secretKey);
  return payload as unknown as OfflineLeasePayload;
}
