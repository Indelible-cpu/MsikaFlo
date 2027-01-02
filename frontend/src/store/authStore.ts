import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  signInWithEmailAndPassword,
  signInWithCustomToken,
  signOut,
  createUserWithEmailAndPassword,
  updatePassword,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromCache,
  setDoc,
  deleteDoc,
  updateDoc,
  arrayUnion,
  arrayRemove,
} from 'firebase/firestore';
import { auth, db, safeOnSnapshot, secondaryAuth, tenantCollection, tenantDoc } from '../lib/firebase';
import {
  IS_SAAS_ENABLED,
  SAAS_API_URL,
  createTenantStorage,
  getActiveTenantId,
  getSessionScopeId,
  getTenantContext,
  setTenantContext,
  type TenantSessionContext,
} from '../lib/tenantContext';
import { removePushToken } from '../utils/pushNotifications';
import { createListenerRetryController } from '../lib/retryBackoff';
import { clearAllTenantMediaCache } from '../services/mediaService';
import { toast } from 'sonner';

// ─── Offline Credential Cache (PBKDF2-HMAC-SHA256 + per-entry random salt) ────
const OFFLINE_CACHE_KEY = 'jef-offline-credential-cache';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

async function derivePasswordVerifier(password: string, saltHex?: string): Promise<string> {
  const saltBytes = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const usedSaltHex = saltHex || bytesToHex(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return `pbkdf2:${usedSaltHex}:${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPasswordVerifier(password: string, storedVerifier: string): Promise<boolean> {
  if (!storedVerifier || !storedVerifier.startsWith('pbkdf2:')) return false;
  const parts = storedVerifier.split(':');
  if (parts.length !== 3) return false;
  const derived = await derivePasswordVerifier(password, parts[1]);
  if (derived.length !== storedVerifier.length) return false;
  let diff = 0;
  for (let i = 0; i < derived.length; i++) {
    diff |= derived.charCodeAt(i) ^ storedVerifier.charCodeAt(i);
  }
  return diff === 0;
}

function saveOfflineCache(email: string, passwordHash: string, user: any, tenantCtx: TenantSessionContext | null) {
  try {
    const cache = JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '{}');
    cache[email.trim().toLowerCase()] = { passwordHash, user, tenantCtx, savedAt: Date.now() };
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(cache));
  } catch { /* ignore */ }
}

async function checkOfflineCache(email: string, password: string): Promise<{ user: any; tenantCtx?: TenantSessionContext | null } | null> {
  try {
    const cache = JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '{}');
    const entry = cache[email.trim().toLowerCase()];
    if (!entry) return null;
    // Expire offline cached logins older than 7 days to match server lease window
    if (entry.savedAt && Date.now() - Number(entry.savedAt) > 7 * 24 * 60 * 60 * 1000) {
      return null;
    }
    const ok = await verifyPasswordVerifier(password, String(entry.passwordHash || ''));
    if (ok) return { user: entry.user, tenantCtx: entry.tenantCtx || null };
  } catch { /* ignore */ }
  return null;
}

function clearOfflineCache() {
  try {
    localStorage.removeItem(OFFLINE_CACHE_KEY);
  } catch { /* ignore */ }
}

// Global registry of all active Firestore listeners — unsubscribed on logout
const activeListeners: Array<() => void> = [];
let currentProfileUnsub: (() => void) | null = null;
let currentProfileUid: string | null = null;
let currentUsersUnsub: (() => void) | null = null;
let currentUsersTenant: string | null = null;
const usersRetryController = createListenerRetryController();
let lastPresenceWriteAt = 0;
const PRESENCE_WRITE_THROTTLE_MS = 120_000;
let currentPasswordReqsUnsub: (() => void) | null = null;
let currentPasswordReqsTenant: string | null = null;
let currentTenantStatusUnsub: (() => void) | null = null;
let currentTenantStatusId: string | null = null;

export function registerListener(unsub: () => void) {
  activeListeners.push(unsub);
}
export function unsubscribeAllListeners() {
  usersRetryController.reset();
  lastPresenceWriteAt = 0;
  while (activeListeners.length > 0) {
    const unsub = activeListeners.pop();
    if (unsub) unsub();
  }
  currentProfileUnsub = null;
  currentProfileUid = null;
  currentUsersUnsub = null;
  currentUsersTenant = null;
  currentPasswordReqsUnsub = null;
  currentPasswordReqsTenant = null;
  currentTenantStatusUnsub = null;
  currentTenantStatusId = null;
}

async function syncTenantSessionFromFirebaseUser(firebaseUser: import('firebase/auth').User): Promise<{
  tenantId: string | null;
  isSuperAdmin: boolean;
  tenantCtx: TenantSessionContext | null;
}> {
  if (!IS_SAAS_ENABLED) {
    return { tenantId: null, isSuperAdmin: false, tenantCtx: null };
  }
  let tokenResult: import('firebase/auth').IdTokenResult;
  try {
    tokenResult = await firebaseUser.getIdTokenResult(true);
  } catch {
    tokenResult = await firebaseUser.getIdTokenResult(false);
  }
  const claims = tokenResult.claims || {};
  const isSuperAdmin = claims.isSuperAdmin === true;
  const tenantId = typeof claims.tenantId === 'string' && claims.tenantId ? claims.tenantId : null;

  if (!tenantId && isSuperAdmin) {
    const adminCtx: TenantSessionContext = {
      tenantId: '',
      businessName: 'MsikaFlo',
      slug: 'admin',
      packageId: 'enterprise',
      billingCycle: 'annual',
      subscriptionStatus: 'active',
      trialEndsAt: Number.MAX_SAFE_INTEGER,
      currentPeriodEnd: Number.MAX_SAFE_INTEGER,
      graceEndsAt: Number.MAX_SAFE_INTEGER,
      entitlements: {
        maxBranches: 999,
        maxUsers: 999,
        maxProducts: 999999,
        maxEmployees: 999,
        creditsEnabled: true,
        payrollEnabled: true,
        stationeryEnabled: true,
        storefrontEnabled: true,
        pushNotificationsEnabled: true,
        passkeysEnabled: true,
        aiFinderEnabled: true,
        fullReportsEnabled: true,
      },
      isSuperAdmin: true,
      lastServerSyncAt: Date.now(),
    };
    setTenantContext(adminCtx);
    return { tenantId: null, isSuperAdmin: true, tenantCtx: adminCtx };
  }

  if (!tenantId) {
    throw new Error('Your account is not assigned to any business workspace.');
  }

  let tenantCtx: TenantSessionContext | null = null;
  if (SAAS_API_URL) {
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/tenant/lease`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as any;
        const t = data.tenant;
        const leasePayload = data.leasePayload;
        if (t && t.id === tenantId) {
          const isLifetime = t.isLifetime === true || t.licenceType === 'lifetime' || t.billingCycle === 'lifetime';
          const resolvedLicenceType = isLifetime
            ? 'lifetime'
            : (t.licenceType || (t.subscriptionStatus === 'trial' ? 'trial' : t.billingCycle === 'annual' ? 'annual' : 'monthly'));
          tenantCtx = {
            tenantId: t.id,
            businessName: t.businessName,
            slug: t.slug,
            packageId: t.packageId,
            billingCycle: t.billingCycle,
            licenceType: resolvedLicenceType,
            isLifetime,
            subscriptionStatus: t.subscriptionStatus,
            suspensionReason: typeof t.suspensionReason === 'string' ? t.suspensionReason : '',
            trialEndsAt: Number(t.trialEndsAt || 0),
            currentPeriodEnd: Number(t.currentPeriodEnd || 0),
            graceEndsAt: Number(t.graceEndsAt || 0),
            lifetimeActivatedAt: Number(t.lifetimeActivatedAt || 0) || undefined,
            lifetimePaymentRef: typeof t.lifetimePaymentRef === 'string' ? t.lifetimePaymentRef : undefined,
            lifetimeGatewayRef: typeof t.lifetimeGatewayRef === 'string' ? t.lifetimeGatewayRef : undefined,
            lifetimeAmountPaid: Number(t.lifetimeAmountPaid || 0) || undefined,
            lifetimeCurrency: typeof t.lifetimeCurrency === 'string' ? t.lifetimeCurrency : undefined,
            lifetimeChannel: typeof t.lifetimeChannel === 'string' ? t.lifetimeChannel : undefined,
            lifetimeVerifiedBy: typeof t.lifetimeVerifiedBy === 'string' ? t.lifetimeVerifiedBy : undefined,
            lifetimeVerifiedAt: Number(t.lifetimeVerifiedAt || 0) || undefined,
            entitlements: t.entitlements,
            isSuperAdmin,
            offlineLeaseToken: data.offlineLease,
            leaseExpiresAt: Number(leasePayload?.leaseExpiresAt || 0),
            lastServerSyncAt: Number(leasePayload?.serverNow || Date.now()),
          };
        }
      }
    } catch {
      // Fall back to direct Firestore tenant read
    }
  }

  if (!tenantCtx) {
    let snap: import('firebase/firestore').DocumentSnapshot | null = null;
    try {
      snap = await getDoc(doc(db, 'tenants', tenantId));
    } catch {
      snap = await getDocFromCache(doc(db, 'tenants', tenantId)).catch(() => null);
    }

    if (snap?.exists()) {
      const t = snap.data() as any;
      const isLifetime = t.isLifetime === true || t.licenceType === 'lifetime' || t.billingCycle === 'lifetime';
      const resolvedLicenceType = isLifetime
        ? 'lifetime'
        : (t.licenceType || (t.subscriptionStatus === 'trial' ? 'trial' : t.billingCycle === 'annual' ? 'annual' : 'monthly'));
      tenantCtx = {
        tenantId,
        businessName: t.businessName || 'MsikaFlo Business',
        slug: t.slug || tenantId,
        packageId: t.packageId || 'basic',
        billingCycle: t.billingCycle || 'monthly',
        licenceType: resolvedLicenceType,
        isLifetime,
        subscriptionStatus: t.subscriptionStatus || 'trial',
        suspensionReason: typeof t.suspensionReason === 'string' ? t.suspensionReason : '',
        trialEndsAt: Number(t.trialEndsAt || 0),
        currentPeriodEnd: Number(t.currentPeriodEnd || 0),
        graceEndsAt: Number(t.graceEndsAt || 0),
        lifetimeActivatedAt: Number(t.lifetimeActivatedAt || 0) || undefined,
        lifetimePaymentRef: typeof t.lifetimePaymentRef === 'string' ? t.lifetimePaymentRef : undefined,
        lifetimeGatewayRef: typeof t.lifetimeGatewayRef === 'string' ? t.lifetimeGatewayRef : undefined,
        lifetimeAmountPaid: Number(t.lifetimeAmountPaid || 0) || undefined,
        lifetimeCurrency: typeof t.lifetimeCurrency === 'string' ? t.lifetimeCurrency : undefined,
        lifetimeChannel: typeof t.lifetimeChannel === 'string' ? t.lifetimeChannel : undefined,
        lifetimeVerifiedBy: typeof t.lifetimeVerifiedBy === 'string' ? t.lifetimeVerifiedBy : undefined,
        lifetimeVerifiedAt: Number(t.lifetimeVerifiedAt || 0) || undefined,
        entitlements: t.entitlements,
        isSuperAdmin,
        lastServerSyncAt: Date.now(),
      };
    } else if (snap && !snap.exists()) {
      throw new Error('Business workspace not found.');
    } else {
      // Network/offline error: only reuse cached context belonging strictly to THIS exact tenantId
      const existingCtx = getTenantContext();
      if (existingCtx && existingCtx.tenantId === tenantId) {
        tenantCtx = existingCtx;
      } else {
        try {
          const emailKey = (firebaseUser.email || '').trim().toLowerCase();
          const cache = JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '{}');
          const cachedTenantCtx = cache?.[emailKey]?.tenantCtx as TenantSessionContext | undefined;
          if (cachedTenantCtx && cachedTenantCtx.tenantId === tenantId) {
            tenantCtx = cachedTenantCtx;
          }
        } catch {
          // ignore
        }
      }
      if (!tenantCtx) {
        throw new Error('Network unavailable while loading your business workspace. Please check your connection and try again.');
      }
    }
  }

  setTenantContext(tenantCtx);
  return { tenantId, isSuperAdmin, tenantCtx };
}

export interface User {
  id: string;
  name: string;
  email?: string;
  role: 'ADMIN' | 'CASHIER' | 'MANAGER';
  tenantId?: string;
  isSuperAdmin?: boolean;
  branchId?: string | null;
  branchName?: string;
  profilePic?: string;
  lastActiveAt?: number;
  requiresPasswordChange?: boolean;
  warnings?: string[];
}

export interface UserAccount extends User {
  isActive?: boolean;
  isSuspended?: boolean;
  warnings?: string[];
}

export interface LoginResult {
  success: boolean;
  error?: string;
  isNetworkError?: boolean;
}

export interface PasswordChangeRequest {
  id: string;
  userId: string;
  userName: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedAt: number;
}

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  authReady: boolean;
  needsOnlineReauth: boolean;
  users: UserAccount[];
  isLoading: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  passkeyLogin: (customToken: string) => Promise<LoginResult>;
  completeRegistrationLogin: (customToken: string) => Promise<LoginResult>;
  refreshTenantSession: () => Promise<void>;
  logout: () => void;
  updateProfile: (name: string, profilePic?: string) => Promise<void>;
  loadProfile: () => Promise<void>;
  loadTenantStatus: () => void;
  resetPassword: (userId: string, newPassword: string) => Promise<void>;
  addUser: (user: { name: string; email: string; password: string; role: string; branchId?: string }) => Promise<void>;
  deleteUser: (userId: string) => Promise<void>;
  updateUser: (userId: string, data: Partial<Pick<UserAccount, 'name' | 'role' | 'branchId' | 'isActive' | 'isSuspended'>>) => Promise<void>;
  warnUser: (userId: string, message: string) => Promise<void>;
  dismissWarning: (userId: string, warningText: string) => Promise<void>;
  clearAllWarnings: (userId: string) => Promise<void>;
  loadUsers: () => Promise<void>;

  isTemporarilyUnlocked: boolean;
  lastActiveTime: number;
  unlockTemporarily: () => void;
  lockSystem: () => void;
  updateActivity: () => void;

  passwordRequests: PasswordChangeRequest[];
  loadPasswordRequests: () => Promise<void>;
  submitPasswordRequest: (userId: string, userName: string, reason: string) => Promise<string>;
  approvePasswordRequest: (requestId: string) => Promise<void>;
  rejectPasswordRequest: (requestId: string) => Promise<void>;
  clearPasswordChangeFlag: (userId: string) => Promise<void>;
  refreshOfflineCachePassword: (email: string, newPassword: string) => Promise<void>;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isAuthenticated: false,
      authReady: false,
      needsOnlineReauth: false,
      users: [],
      passwordRequests: [],
      isLoading: false,

      isTemporarilyUnlocked: false,
      lastActiveTime: Date.now(),

      unlockTemporarily: () => {
        set({ isTemporarilyUnlocked: true, lastActiveTime: Date.now() });
      },
      lockSystem: () => {
        set({ isTemporarilyUnlocked: false });
      },
      updateActivity: () => {
        const state = get();
        const now = Date.now();
        const isOnlineAndVisible =
          (typeof navigator === 'undefined' || navigator.onLine) &&
          (typeof document === 'undefined' || document.visibilityState === 'visible');
        if (
          state.user &&
          !state.user.id.startsWith('local-') &&
          !(IS_SAAS_ENABLED && state.user.isSuperAdmin && !state.user.tenantId) &&
          isOnlineAndVisible &&
          now - lastPresenceWriteAt >= PRESENCE_WRITE_THROTTLE_MS
        ) {
          lastPresenceWriteAt = now;
          updateDoc(tenantDoc('users', state.user.id), { lastActiveAt: now }).catch(() => {});
        }
        set({ lastActiveTime: now });
      },

      refreshTenantSession: async () => {
        if (!IS_SAAS_ENABLED || !auth.currentUser) return;
        try {
          await syncTenantSessionFromFirebaseUser(auth.currentUser);
        } catch (err) {
          console.warn('Failed to refresh tenant lease:', err);
        }
      },

      login: async (email, password) => {
        set({ isLoading: true });
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

        const performOfflineLogin = async () => {
          const cached = await checkOfflineCache(email, password);
          if (cached) {
            if (IS_SAAS_ENABLED && cached.tenantCtx) {
              setTenantContext(cached.tenantCtx);
            }
            const onlineNow = typeof navigator !== 'undefined' && navigator.onLine;
            set({
              token: 'offline-cached-token',
              user: cached.user,
              isAuthenticated: true,
              isLoading: false,
              needsOnlineReauth: IS_SAAS_ENABLED && onlineNow,
            });
            return { success: true };
          }
          return null;
        };

        if (isOffline) {
          const offlineResult = await performOfflineLogin();
          if (offlineResult) return offlineResult;
          set({ isLoading: false });
          return { success: false, error: 'No internet connection. Your credentials were not recognised offline.', isNetworkError: true };
        }

        try {
          const trimmedEmail = email.trim();
          let userCredential;

          try {
            userCredential = await Promise.race([
              signInWithEmailAndPassword(auth, trimmedEmail, password),
              new Promise<never>((_, reject) => setTimeout(() => reject(new Error('NETWORK_TIMEOUT')), 12000)),
            ]);
          } catch (raceErr: any) {
            if (raceErr.message === 'NETWORK_TIMEOUT' || raceErr.code?.includes('network')) {
              const offlineResult = await performOfflineLogin();
              if (offlineResult) return offlineResult;
            }
            throw raceErr;
          }

          const firebaseUser = userCredential.user;
          const { tenantId, isSuperAdmin, tenantCtx } = await syncTenantSessionFromFirebaseUser(firebaseUser);
          const token = await firebaseUser.getIdToken();

          if (IS_SAAS_ENABLED && isSuperAdmin && !tenantId) {
            const adminUser: User = {
              id: firebaseUser.uid,
              name: firebaseUser.displayName || 'Indelible Super Admin',
              email: firebaseUser.email || trimmedEmail,
              role: 'ADMIN',
              isSuperAdmin: true,
              branchId: 'main',
              branchName: 'Platform HQ',
            };
            set({ token, user: adminUser, isAuthenticated: true, isLoading: false, authReady: true, needsOnlineReauth: false });
            return { success: true };
          }

          const userDocRef = tenantDoc('users', firebaseUser.uid, tenantId || undefined);
          let userDoc;
          try {
            userDoc = await getDoc(userDocRef);
          } catch {
            userDoc = await getDocFromCache(userDocRef).catch(() => null);
            if (!userDoc) throw new Error('Network error while loading user profile.');
          }
          let userData: any = { role: 'CASHIER', name: email.split('@')[0] };

          if (userDoc.exists()) {
            userData = userDoc.data();
          } else if (!IS_SAAS_ENABLED) {
            await setDoc(userDocRef, userData);
          } else {
            await signOut(auth);
            setTenantContext(null);
            set({ isLoading: false });
            return { success: false, error: 'User profile not found in this business workspace.' };
          }

          if (userData.isSuspended === true) {
            await signOut(auth);
            setTenantContext(null);
            set({ isLoading: false });
            return { success: false, error: 'Your account has been suspended. Please contact an administrator.' };
          }
          if (userData.isActive === false) {
            await signOut(auth);
            setTenantContext(null);
            set({ isLoading: false });
            return { success: false, error: 'Your account has been deactivated. Please contact an administrator.' };
          }

          const userObj: User = {
            id: firebaseUser.uid,
            name: userData.name || email.split('@')[0],
            email: userData.email || email,
            role: userData.role as 'ADMIN' | 'CASHIER' | 'MANAGER',
            ...(tenantId ? { tenantId } : {}),
            isSuperAdmin,
            branchId: userData.branchId || 'main',
            branchName: userData.branchName || 'Main Branch',
            profilePic: userData.profilePic || '',
            requiresPasswordChange: userData.requiresPasswordChange === true,
            warnings: Array.isArray(userData.warnings) ? userData.warnings : [],
          };

          const pwHash = await derivePasswordVerifier(password);
          saveOfflineCache(email, pwHash, userObj, tenantCtx);

          updateDoc(userDocRef, {
            lastActiveAt: Date.now(),
            email: trimmedEmail,
          }).catch(() => {});

          set({
            token,
            user: userObj,
            isAuthenticated: true,
            isLoading: false,
          });
          return { success: true };
        } catch (err: any) {
          console.error('Firebase Auth Login Error:', err);
          setTenantContext(null);

          set({ isLoading: false });
          const errCode = err?.code || '';
          const errMsg = (err?.message || '').toLowerCase();
          const isNetworkErr =
            errCode === 'auth/network-request-failed' ||
            errCode === 'auth/timeout' ||
            errCode === 'auth/unavailable' ||
            errMsg.includes('network') ||
            errMsg.includes('offline') ||
            errMsg.includes('failed to fetch') ||
            errMsg.includes('connection') ||
            (typeof navigator !== 'undefined' && !navigator.onLine);

          if (isNetworkErr) {
            const offlineResult = await performOfflineLogin();
            if (offlineResult) return offlineResult;
            return {
              success: false,
              error: 'Poor or unstable network connection. Please check your internet connection and try again.',
              isNetworkError: true,
            };
          }
          return {
            success: false,
            error: err?.message?.includes('workspace')
              ? err.message
              : 'Invalid username or password. Please check your credentials.',
            isNetworkError: false,
          };
        }
      },

      passkeyLogin: async (customToken) => {
        return get().completeRegistrationLogin(customToken);
      },

      completeRegistrationLogin: async (customToken) => {
        set({ isLoading: true });
        try {
          const credential = await signInWithCustomToken(auth, customToken);
          const firebaseUser = credential.user;
          const { tenantId, isSuperAdmin } = await syncTenantSessionFromFirebaseUser(firebaseUser);
          const token = await firebaseUser.getIdToken();

          if (IS_SAAS_ENABLED && isSuperAdmin && !tenantId) {
            const adminUser: User = {
              id: firebaseUser.uid,
              name: firebaseUser.displayName || 'Indelible Super Admin',
              email: firebaseUser.email || '',
              role: 'ADMIN',
              isSuperAdmin: true,
              branchId: 'main',
              branchName: 'Platform HQ',
            };
            set({ token, user: adminUser, isAuthenticated: true, isLoading: false });
            return { success: true };
          }

          const userDocRef = tenantDoc('users', firebaseUser.uid, tenantId || undefined);
          let userDoc;
          try {
            userDoc = await getDoc(userDocRef);
          } catch {
            userDoc = await getDocFromCache(userDocRef).catch(() => null);
          }
          if (!userDoc || !userDoc.exists()) {
            await signOut(auth);
            setTenantContext(null);
            set({ isLoading: false });
            return { success: false, error: 'Your MsikaFlo profile could not be found.' };
          }
          const userData = userDoc.data();
          if (userData.isSuspended === true || userData.isActive === false) {
            await signOut(auth);
            setTenantContext(null);
            set({ isLoading: false });
            return {
              success: false,
              error: userData.isSuspended === true
                ? 'Your account has been suspended. Please contact an administrator.'
                : 'Your account has been deactivated. Please contact an administrator.',
            };
          }
          const email = firebaseUser.email || userData.email || '';
          const userObj: User = {
            id: firebaseUser.uid,
            name: userData.name || email.split('@')[0],
            email,
            role: userData.role as 'ADMIN' | 'CASHIER' | 'MANAGER',
            ...(tenantId ? { tenantId } : {}),
            isSuperAdmin,
            branchId: userData.branchId || 'main',
            branchName: userData.branchName || 'Main Branch',
            profilePic: userData.profilePic || '',
            requiresPasswordChange: userData.requiresPasswordChange === true,
            warnings: Array.isArray(userData.warnings) ? userData.warnings : [],
          };
          updateDoc(userDocRef, { lastActiveAt: Date.now(), email }).catch(() => {});
          set({ token, user: userObj, isAuthenticated: true, isLoading: false, authReady: true, needsOnlineReauth: false });
          return { success: true };
        } catch (err: any) {
          console.error('Firebase Token Login Error:', err);
          setTenantContext(null);
          set({ isLoading: false });
          return { success: false, error: err?.message || 'Sign-in failed.' };
        }
      },

      logout: async () => {
        const currentUserId = get().user?.id;
        const prevScope = getSessionScopeId();
        if (currentUserId) {
          removePushToken(currentUserId).catch(() => {});
        }
        unsubscribeAllListeners();
        try {
          await signOut(auth);
        } catch (e) {
          console.warn('Sign out failed', e);
        }
        setTenantContext(null);
        set({
          user: null,
          token: null,
          isAuthenticated: false,
          needsOnlineReauth: false,
          users: [],
          passwordRequests: [],
          isTemporarilyUnlocked: false,
        });
        clearOfflineCache();
        clearAllTenantMediaCache().catch(() => {});
        try {
          localStorage.removeItem('jef-auth-storage');
          if (prevScope) {
            localStorage.removeItem(`jef-auth-storage::${prevScope}`);
          }
        } catch (e) {
          console.warn('Error clearing storage on logout', e);
        }
      },

      updateProfile: async (name, profilePic) => {
        const state = get();
        if (!state.user) return;
        const isStandaloneSuperAdmin = IS_SAAS_ENABLED && state.user.isSuperAdmin && !state.user.tenantId;
        if (isStandaloneSuperAdmin) {
          if (SAAS_API_URL && auth.currentUser) {
            const idToken = await auth.currentUser.getIdToken();
            const res = await fetch(`${SAAS_API_URL}/v1/admin/profile`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                name,
                ...(profilePic !== undefined && { profilePic }),
              }),
            });
            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              throw new Error(errData.error || 'Could not update Super Admin profile.');
            }
          }
          set((s) => ({
            user: s.user ? { ...s.user, name, ...(profilePic !== undefined && { profilePic }) } : null,
          }));
          return;
        }
        try {
          await updateDoc(tenantDoc('users', state.user.id), {
            name,
            ...(profilePic !== undefined && { profilePic }),
          });
        } catch (err) {
          console.warn('Failed to sync profile to Firestore, saving locally only', err);
        }
        set((state) => ({
          user: state.user ? { ...state.user, name, ...(profilePic !== undefined && { profilePic }) } : null,
        }));
      },

      loadProfile: async () => {
        const state = get();
        if (!state.user || state.user.id.startsWith('local-')) return;
        if (IS_SAAS_ENABLED && state.user.isSuperAdmin && !state.user.tenantId) return;
        const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
        if (!tenantKey) return;
        const profileKey = `${tenantKey}:${state.user.id}`;
        if (currentProfileUnsub && currentProfileUid === profileKey) return;
        if (currentProfileUnsub) {
          try { currentProfileUnsub(); } catch {}
          currentProfileUnsub = null;
        }

        try {
          currentProfileUid = profileKey;
          const rawUnsub = safeOnSnapshot(tenantDoc('users', state.user.id), (userDoc) => {
            const isFromCache = userDoc.metadata.fromCache;
            if (!userDoc.exists()) {
              if (!isFromCache) {
                toast.error('Account or workspace removed. Signing out...');
                void get().logout();
              }
              return;
            }
            const data = userDoc.data();
            if (data.isSuspended === true || data.isActive === false) {
              get().logout();
              return;
            }
            const current = get().user;
            const nextRole = (data.role as User['role']) || current?.role;
            const nextBranchId = data.branchId !== undefined ? (data.branchId || 'main') : current?.branchId;
            const roleOrBranchChanged =
              Boolean(current) &&
              (current?.role !== nextRole || (current?.branchId || 'main') !== (nextBranchId || 'main'));
            if (roleOrBranchChanged && auth.currentUser) {
              auth.currentUser.getIdToken(true).catch(() => {});
            }
            set((state) => ({
              user: state.user ? {
                ...state.user,
                ...(data.name && { name: data.name }),
                ...(data.profilePic !== undefined && { profilePic: data.profilePic || '' }),
                ...(data.role && { role: data.role as User['role'] }),
                ...(data.branchId !== undefined && { branchId: data.branchId || 'main' }),
                ...(data.branchName !== undefined && { branchName: data.branchName || 'Main Branch' }),
                requiresPasswordChange: data.requiresPasswordChange === true,
                warnings: Array.isArray(data.warnings) ? data.warnings : [],
              } : null,
            }));
          }, (err) => {
            console.warn('Failed to load profile from Firestore', err);
            currentProfileUnsub = null;
            currentProfileUid = null;
          });
          const wrappedUnsub = () => {
            if (currentProfileUnsub === wrappedUnsub) {
              currentProfileUnsub = null;
              currentProfileUid = null;
            }
            rawUnsub();
          };
          currentProfileUnsub = wrappedUnsub;
          registerListener(wrappedUnsub);
        } catch (err) {
          console.warn('Failed to set up profile listener', err);
        }
      },

      loadTenantStatus: () => {
        if (!IS_SAAS_ENABLED) return;
        const state = get();
        if (!state.user || state.user.id.startsWith('local-')) return;
        if (state.user.isSuperAdmin && !state.user.tenantId) return;
        const tenantKey = getActiveTenantId();
        if (!tenantKey) return;
        if (currentTenantStatusUnsub && currentTenantStatusId === tenantKey) return;
        if (currentTenantStatusUnsub) {
          try { currentTenantStatusUnsub(); } catch {}
          currentTenantStatusUnsub = null;
        }
        try {
          currentTenantStatusId = tenantKey;
          const rawUnsub = safeOnSnapshot(doc(db, 'tenants', tenantKey), (tenantSnap) => {
            const isFromCache = tenantSnap.metadata.fromCache;
            if (!tenantSnap.exists()) {
              if (!isFromCache) {
                toast.error('Business workspace removed or deleted.', {
                  description: 'Contact Indelible Technologies if you need assistance.',
                });
                void get().logout();
              }
              return;
            }
            const t = tenantSnap.data() as any;
            const prevCtx = getTenantContext();
            if (!prevCtx || prevCtx.tenantId !== tenantKey) return;

            const nextStatus = (t.subscriptionStatus || prevCtx.subscriptionStatus) as TenantSessionContext['subscriptionStatus'];
            const nextReason = typeof t.suspensionReason === 'string' ? t.suspensionReason : '';
            const nextPkg = t.packageId || prevCtx.packageId;
            const nextCycle = t.billingCycle || prevCtx.billingCycle;
            const nextIsLifetime = t.isLifetime === true || t.licenceType === 'lifetime' || nextCycle === 'lifetime';
            const nextLicenceType = nextIsLifetime
              ? 'lifetime'
              : (t.licenceType || (nextStatus === 'trial' ? 'trial' : nextCycle === 'annual' ? 'annual' : 'monthly'));
            const nextTrialEnd = Number(t.trialEndsAt ?? prevCtx.trialEndsAt);
            const nextPeriodEnd = Number(t.currentPeriodEnd ?? prevCtx.currentPeriodEnd);
            const nextGraceEnd = Number(t.graceEndsAt ?? prevCtx.graceEndsAt);
            const nextLifetimeActivatedAt = Number(t.lifetimeActivatedAt || 0) || undefined;
            const nextEntitlements = t.entitlements || prevCtx.entitlements;

            const changed =
              prevCtx.subscriptionStatus !== nextStatus ||
              (prevCtx.suspensionReason || '') !== nextReason ||
              prevCtx.packageId !== nextPkg ||
              prevCtx.billingCycle !== nextCycle ||
              Boolean(prevCtx.isLifetime) !== nextIsLifetime ||
              prevCtx.licenceType !== nextLicenceType ||
              prevCtx.trialEndsAt !== nextTrialEnd ||
              prevCtx.currentPeriodEnd !== nextPeriodEnd ||
              prevCtx.graceEndsAt !== nextGraceEnd ||
              prevCtx.lifetimeActivatedAt !== nextLifetimeActivatedAt ||
              JSON.stringify(prevCtx.entitlements) !== JSON.stringify(nextEntitlements);

            if (changed) {
              setTenantContext({
                ...prevCtx,
                packageId: nextPkg,
                billingCycle: nextCycle,
                licenceType: nextLicenceType,
                isLifetime: nextIsLifetime,
                subscriptionStatus: nextStatus,
                suspensionReason: nextReason,
                trialEndsAt: nextTrialEnd,
                currentPeriodEnd: nextPeriodEnd,
                graceEndsAt: nextGraceEnd,
                lifetimeActivatedAt: nextLifetimeActivatedAt,
                lifetimePaymentRef: typeof t.lifetimePaymentRef === 'string' ? t.lifetimePaymentRef : undefined,
                lifetimeGatewayRef: typeof t.lifetimeGatewayRef === 'string' ? t.lifetimeGatewayRef : undefined,
                lifetimeAmountPaid: Number(t.lifetimeAmountPaid || 0) || undefined,
                lifetimeCurrency: typeof t.lifetimeCurrency === 'string' ? t.lifetimeCurrency : undefined,
                lifetimeChannel: typeof t.lifetimeChannel === 'string' ? t.lifetimeChannel : undefined,
                lifetimeVerifiedBy: typeof t.lifetimeVerifiedBy === 'string' ? t.lifetimeVerifiedBy : undefined,
                lifetimeVerifiedAt: Number(t.lifetimeVerifiedAt || 0) || undefined,
                entitlements: nextEntitlements,
                lastServerSyncAt: Date.now(),
              });

              if (nextStatus === 'suspended' && prevCtx.subscriptionStatus !== 'suspended') {
                toast.warning('Workspace Locked', {
                  description: nextReason || 'Your subscription has ended. Please renew to unlock full access.',
                });
              } else if (prevCtx.subscriptionStatus === 'suspended' && nextStatus !== 'suspended') {
                toast.success('Workspace Unlocked', {
                  description: 'Full workspace access has been restored.',
                });
                void get().refreshTenantSession();
              } else if (!prevCtx.isLifetime && nextIsLifetime) {
                toast.success('Lifetime Licence Active', {
                  description: 'You have purchased MsikaFlo permanently. No recurring subscription payment is required.',
                });
                void get().refreshTenantSession();
              }
            }
          }, (err) => {
            console.warn('Tenant status listener notice:', err);
            currentTenantStatusUnsub = null;
            currentTenantStatusId = null;
            if (err?.code === 'permission-denied' && auth.currentUser) {
              auth.currentUser.reload().catch((reloadErr: any) => {
                const code = reloadErr?.code || '';
                if (code === 'auth/user-not-found' || code === 'auth/user-disabled' || code === 'auth/user-token-expired') {
                  toast.error('Account or workspace has been removed.');
                  void get().logout();
                }
              });
            }
          });
          const wrappedUnsub = () => {
            if (currentTenantStatusUnsub === wrappedUnsub) {
              currentTenantStatusUnsub = null;
              currentTenantStatusId = null;
            }
            rawUnsub();
          };
          currentTenantStatusUnsub = wrappedUnsub;
          registerListener(wrappedUnsub);
        } catch (err) {
          console.warn('Failed to set up tenant status listener', err);
        }
      },

      resetPassword: async (userId, newPassword) => {
        if (get().user?.id === userId && auth.currentUser) {
          await updatePassword(auth.currentUser, newPassword);
          return;
        }
        if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch(`${SAAS_API_URL}/v1/tenant/users/${encodeURIComponent(userId)}/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ newPassword }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Failed to reset user password.');
          return;
        }
        throw new Error('Firebase Security: Cannot change another user\'s password directly. Please delete the account and recreate it with the EXACT same Name.');
      },

      addUser: async (userData) => {
        if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch(`${SAAS_API_URL}/v1/tenant/users`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(userData),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Failed to add user.');
          await get().loadUsers();
          return;
        }

        try {
          const trimmedEmail = userData.email.trim();
          const res = await createUserWithEmailAndPassword(secondaryAuth, trimmedEmail, userData.password);
          await setDoc(tenantDoc('users', res.user.uid), {
            name: userData.name,
            email: trimmedEmail,
            role: userData.role,
            branchId: userData.branchId || null,
            isActive: true,
            requiresPasswordChange: true,
          });
          await signOut(secondaryAuth);
          await get().loadUsers();
        } catch (error: any) {
          console.error('Failed to add user:', error);
          const msg = (error?.message || '').toLowerCase();
          const isInternalNoise =
            msg.includes('database connection is closing') ||
            msg.includes('idbdatabase') ||
            msg.includes('the database is not open') ||
            error?.name === 'InvalidStateError';
          if (!isInternalNoise) throw error;
        }
      },

      deleteUser: async (userId) => {
        if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch(`${SAAS_API_URL}/v1/tenant/users/${encodeURIComponent(userId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || 'Failed to delete user.');
          }
          set((state) => ({ users: state.users.filter((u) => u.id !== userId) }));
          return;
        }
        try {
          await deleteDoc(tenantDoc('users', userId));
          set((state) => ({ users: state.users.filter((u) => u.id !== userId) }));
        } catch (e) {
          console.error('Failed to delete user', e);
        }
      },

      updateUser: async (userId, data) => {
        if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch(`${SAAS_API_URL}/v1/tenant/users/${encodeURIComponent(userId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(data),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body.error || 'Failed to update user.');
          set((state) => ({
            users: state.users.map((u) => (u.id === userId ? { ...u, ...data } : u)),
          }));
          return;
        }
        try {
          await updateDoc(tenantDoc('users', userId), data as Record<string, unknown>);
          set((state) => ({
            users: state.users.map((u) => (u.id === userId ? { ...u, ...data } : u)),
          }));
        } catch (e) {
          console.error('Failed to update user', e);
          throw e;
        }
      },

      warnUser: async (userId, message) => {
        try {
          const timestamped = `[${new Date().toLocaleString()}] ${message}`;
          await updateDoc(tenantDoc('users', userId), {
            warnings: arrayUnion(timestamped),
          });
          set((state) => ({
            users: state.users.map((u) =>
              u.id === userId ? { ...u, warnings: [...(u.warnings || []), timestamped] } : u,
            ),
          }));
        } catch (e) {
          console.error('Failed to warn user', e);
          throw e;
        }
      },

      dismissWarning: async (userId, warningText) => {
        try {
          await updateDoc(tenantDoc('users', userId), { warnings: arrayRemove(warningText) });
          set((state) => ({
            user: state.user?.id === userId
              ? { ...state.user, warnings: (state.user.warnings || []).filter((w) => w !== warningText) }
              : state.user,
            users: state.users.map((u) =>
              u.id === userId ? { ...u, warnings: (u.warnings || []).filter((w) => w !== warningText) } : u,
            ),
          }));
        } catch (e) {
          console.warn('Failed to dismiss warning from Firestore', e);
          set((state) => ({
            user: state.user?.id === userId
              ? { ...state.user, warnings: (state.user.warnings || []).filter((w) => w !== warningText) }
              : state.user,
          }));
        }
      },

      clearAllWarnings: async (userId) => {
        try {
          await updateDoc(tenantDoc('users', userId), { warnings: [] });
          set((state) => ({
            user: state.user?.id === userId ? { ...state.user, warnings: [] } : state.user,
            users: state.users.map((u) => (u.id === userId ? { ...u, warnings: [] } : u)),
          }));
        } catch (e) {
          console.warn('Failed to clear warnings from Firestore', e);
          set((state) => ({
            user: state.user?.id === userId ? { ...state.user, warnings: [] } : state.user,
          }));
        }
      },

      loadUsers: async () => {
        usersRetryController.cancelTimer();
        const tenantKey = IS_SAAS_ENABLED ? getTenantContext()?.tenantId : 'legacy';
        if (!tenantKey) return;
        if (currentUsersUnsub && currentUsersTenant === tenantKey) return;
        if (currentUsersUnsub) {
          try { currentUsersUnsub(); } catch {}
          currentUsersUnsub = null;
        }
        try {
          currentUsersTenant = tenantKey;
          const rawUnsub = safeOnSnapshot(tenantCollection('users'), (snapshot) => {
            if (!snapshot.metadata.fromCache) {
              usersRetryController.reset();
            }
            const loadedUsers: UserAccount[] = [];
            snapshot.forEach((d) => {
              const data = d.data();
              loadedUsers.push({
                id: d.id,
                name: data.name || '',
                email: data.email || data.username || '',
                role: data.role || 'CASHIER',
                branchId: data.branchId || 'main',
                isActive: data.isActive !== false,
                isSuspended: data.isSuspended === true,
                warnings: Array.isArray(data.warnings) ? data.warnings : [],
                lastActiveAt: data.lastActiveAt || 0,
                requiresPasswordChange: data.requiresPasswordChange,
              });
            });
            set({ users: loadedUsers });
          }, (err) => {
            console.warn('Failed to load users', err);
            currentUsersUnsub = null;
            currentUsersTenant = null;
            usersRetryController.schedule(
              tenantKey,
              () => !IS_SAAS_ENABLED || getActiveTenantId() === tenantKey,
              () => get().loadUsers(),
              err,
            );
          });
          const wrappedUnsub = () => {
            if (currentUsersUnsub === wrappedUnsub) {
              currentUsersUnsub = null;
              currentUsersTenant = null;
            }
            rawUnsub();
          };
          currentUsersUnsub = wrappedUnsub;
          registerListener(wrappedUnsub);
        } catch (e) {
          console.warn('Failed to set up users listener', e);
        }
      },

      loadPasswordRequests: async () => {
        const tenantKey = IS_SAAS_ENABLED ? getTenantContext()?.tenantId : 'legacy';
        if (!tenantKey) return;
        if (currentPasswordReqsUnsub && currentPasswordReqsTenant === tenantKey) return;
        if (currentPasswordReqsUnsub) {
          try { currentPasswordReqsUnsub(); } catch {}
          currentPasswordReqsUnsub = null;
        }
        try {
          currentPasswordReqsTenant = tenantKey;
          const rawUnsub = safeOnSnapshot(tenantCollection('passwordRequests'), (snapshot) => {
            const reqs: PasswordChangeRequest[] = [];
            snapshot.forEach((d) => {
              const data = d.data();
              reqs.push({
                id: d.id,
                userId: data.userId,
                userName: data.userName,
                reason: data.reason,
                status: data.status,
                requestedAt: data.requestedAt,
              });
            });
            reqs.sort((a, b) => b.requestedAt - a.requestedAt);
            set({ passwordRequests: reqs });
          }, (err) => {
            console.warn('Failed to load password requests', err);
          });
          const wrappedUnsub = () => {
            if (currentPasswordReqsUnsub === wrappedUnsub) {
              currentPasswordReqsUnsub = null;
              currentPasswordReqsTenant = null;
            }
            rawUnsub();
          };
          currentPasswordReqsUnsub = wrappedUnsub;
          registerListener(wrappedUnsub);
        } catch (e) {
          console.warn('Failed to set up password requests listener', e);
        }
      },

      submitPasswordRequest: async (userId, userName, reason) => {
        const reqRef = doc(tenantCollection('passwordRequests'));
        await setDoc(reqRef, {
          userId,
          userName,
          reason,
          status: 'PENDING',
          requestedAt: Date.now(),
        });
        return reqRef.id;
      },

      approvePasswordRequest: async (requestId) => {
        await updateDoc(tenantDoc('passwordRequests', requestId), { status: 'APPROVED' });
      },

      rejectPasswordRequest: async (requestId) => {
        await updateDoc(tenantDoc('passwordRequests', requestId), { status: 'REJECTED' });
      },

      clearPasswordChangeFlag: async (userId) => {
        if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser) {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch(`${SAAS_API_URL}/v1/tenant/me/password-changed`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            throw new Error(errBody.error || 'Failed to update password requirement status.');
          }
        } else {
          await updateDoc(tenantDoc('users', userId), { requiresPasswordChange: false });
        }
        const state = get();
        if (state.user && state.user.id === userId) {
          const updatedUser = { ...state.user, requiresPasswordChange: false };
          set({ user: updatedUser });
          try {
            const cache = JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '{}');
            const key = (updatedUser.email || '').trim().toLowerCase();
            if (cache[key]) {
              cache[key].user = updatedUser;
              localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(cache));
            }
          } catch { /* ignore */ }
        }
      },

      refreshOfflineCachePassword: async (email, newPassword) => {
        try {
          const hash = await derivePasswordVerifier(newPassword);
          const cache = JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '{}');
          const key = email.trim().toLowerCase();
          if (cache[key]) {
            cache[key].passwordHash = hash;
            if (cache[key].user) cache[key].user.requiresPasswordChange = false;
            localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(cache));
          }
        } catch { /* ignore */ }
      },
    }),
    {
      name: 'jef-auth-storage',
      storage: createJSONStorage(() => createTenantStorage({ includeSuperAdminScope: true })),
      partialize: (state) => ({
        user: state.user,
        token: state.token,
        isAuthenticated: state.isAuthenticated,
        isTemporarilyUnlocked: state.isTemporarilyUnlocked,
        lastActiveTime: state.lastActiveTime,
      }),
    },
  ),
);

const withAuthTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);

if (typeof window !== 'undefined') {
  setTimeout(() => {
    if (!useAuthStore.getState().authReady) {
      useAuthStore.setState({ authReady: true });
    }
  }, 6000);
}

onAuthStateChanged(auth, async (firebaseUser) => {
  if (!firebaseUser) {
    const state = useAuthStore.getState();
    if (state.token === 'offline-cached-token' && state.isAuthenticated) {
      const isOnlineNow = typeof navigator !== 'undefined' && navigator.onLine;
      useAuthStore.setState({
        authReady: true,
        needsOnlineReauth: IS_SAAS_ENABLED && isOnlineNow,
      });
      return;
    }
    if (
      state.isAuthenticated &&
      state.token !== 'offline-cached-token' &&
      !state.user?.id?.startsWith('local-')
    ) {
      await Promise.resolve(state.logout()).catch(() => {});
    }
    useAuthStore.setState({ authReady: true, needsOnlineReauth: false });
    return;
  }
  try {
    const token = await withAuthTimeout(firebaseUser.getIdToken(), 8000, 'getIdToken');
    useAuthStore.setState({ token, needsOnlineReauth: false });

    if (!IS_SAAS_ENABLED) {
      useAuthStore.setState({ authReady: true });
      return;
    }
    const tokenResult = await withAuthTimeout(firebaseUser.getIdTokenResult(false), 8000, 'getIdTokenResult');
    const claims = tokenResult.claims || {};
    const claimTenantId = typeof claims.tenantId === 'string' && claims.tenantId ? claims.tenantId : null;
    const claimIsSuperAdmin = claims.isSuperAdmin === true;

    const existingCtx = getTenantContext();
    const mismatch =
      (claimTenantId && existingCtx?.tenantId !== claimTenantId) ||
      (!claimTenantId && claimIsSuperAdmin && !existingCtx?.isSuperAdmin) ||
      (!claimTenantId && !claimIsSuperAdmin);

    if (!existingCtx || mismatch) {
      await withAuthTimeout(syncTenantSessionFromFirebaseUser(firebaseUser), 10000, 'syncTenantSession').catch((err) => {
        console.warn('Auto-sync tenant context on auth restore notice:', err);
      });
    }

    const currentState = useAuthStore.getState();
    if (!currentState.isAuthenticated || !currentState.user) {
      if (claimIsSuperAdmin && !claimTenantId) {
        useAuthStore.setState({
          token,
          isAuthenticated: true,
          needsOnlineReauth: false,
          user: {
            id: firebaseUser.uid,
            name: firebaseUser.displayName || 'Indelible Super Admin',
            email: firebaseUser.email || '',
            role: 'ADMIN',
            isSuperAdmin: true,
            branchId: 'main',
            branchName: 'Platform HQ',
          },
        });
      } else if (claimTenantId) {
        const userDocRef = tenantDoc('users', firebaseUser.uid, claimTenantId);
        let userDoc = await getDoc(userDocRef).catch(() => null);
        if (!userDoc) userDoc = await getDocFromCache(userDocRef).catch(() => null);
        if (userDoc?.exists()) {
          const userData = userDoc.data();
          if (userData.isSuspended !== true && userData.isActive !== false) {
            useAuthStore.setState({
              token,
              isAuthenticated: true,
              needsOnlineReauth: false,
              user: {
                id: firebaseUser.uid,
                name: userData.name || (firebaseUser.email || '').split('@')[0] || 'Staff',
                email: userData.email || firebaseUser.email || '',
                role: (userData.role as User['role']) || 'CASHIER',
                tenantId: claimTenantId,
                isSuperAdmin: claimIsSuperAdmin,
                branchId: userData.branchId || 'main',
                branchName: userData.branchName || 'Main Branch',
                profilePic: userData.profilePic || '',
                requiresPasswordChange: userData.requiresPasswordChange === true,
                warnings: Array.isArray(userData.warnings) ? userData.warnings : [],
              },
            });
          }
        }
      }
    }
  } catch {
    // Ignore transient token restore errors
  } finally {
    useAuthStore.setState({ authReady: true });
  }
});
