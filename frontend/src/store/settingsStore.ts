import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { setDoc } from 'firebase/firestore';
import { safeOnSnapshot, tenantDoc } from '../lib/firebase';
import {
  IS_SAAS_ENABLED,
  createTenantStorage,
  getActiveTenantId,
  getTenantContext,
  registerTenantResetHandler,
} from '../lib/tenantContext';
import { registerListener } from './authStore';
import { createListenerRetryController } from '../lib/retryBackoff';
import { useSyncQueueStore } from './syncQueueStore';

export interface CompanySettings {
  companyName: string;
  companyLogo?: string;
  address: string;
  phone: string;
  email: string;
  taxNumber: string;
  taxRate?: number;
  taxName?: string;
  taxType?: 'INCLUSIVE' | 'EXCLUSIVE';
  currency: string;
  airtelNumber?: string;
  mpambaNumber?: string;
  nbsDetails?: string;
  nbmDetails?: string;
  quickActions?: string[];
  autoLockEnabled?: boolean;
  workTimeStart?: string;
  workTimeEnd?: string;
  idleLockMinutes?: number;
  lastDataClearDate?: number;
  shopMapImage?: string;
  storefrontEnabled?: boolean;
  storefrontWhatsApp?: string;
  storefrontBanner?: string;
  storefrontDeliveryFee?: number;
  storefrontMinOrder?: number;
  storefrontAbout?: string;
  dailySavingsEnabled?: boolean;
  dailySavingsPercentage?: number;
  dailySavingsPurpose?: string;
  servingReminderMinutes?: number;
  servicesEnabled?: boolean;
  stationeryServicesEnabled?: boolean;
  mraTaxEnabled?: boolean;
  wholesaleEnabled?: boolean;
  wholesaleDisabledAt?: number | null;
  updateSettings: (settings: Partial<CompanySettings>) => Promise<void>;
  loadSettings: () => Promise<void>;
}

const getDefaultSettingsValues = (businessName?: string) => ({
  companyName: IS_SAAS_ENABLED ? (businessName || getTenantContext()?.businessName || 'My Business') : 'MsikaFlo Limited',
  companyLogo: '',
  address: IS_SAAS_ENABLED ? 'Malawi' : 'P.O. Box 123, Blantyre, Malawi',
  phone: IS_SAAS_ENABLED ? '' : '+265 999 123 456',
  email: IS_SAAS_ENABLED ? '' : 'info@jefinvestment.com',
  taxNumber: IS_SAAS_ENABLED ? '' : 'TPIN-100234567',
  taxRate: IS_SAAS_ENABLED ? 0 : 16.5,
  taxName: 'VAT',
  taxType: 'EXCLUSIVE' as const,
  currency: 'MWK',
  airtelNumber: IS_SAAS_ENABLED ? '' : '+265 991 234 567',
  mpambaNumber: IS_SAAS_ENABLED ? '' : '+265 881 234 567',
  nbsDetails: IS_SAAS_ENABLED ? '' : 'NBS Bank - 1450001234567 - Blantyre Branch',
  nbmDetails: IS_SAAS_ENABLED ? '' : 'National Bank - 1005678901 - Custom Branch',
  quickActions: ['new-sale', 'add-item', 'print-service', 'tech-service'],
  autoLockEnabled: false,
  workTimeStart: '07:30',
  workTimeEnd: '17:30',
  idleLockMinutes: 10,
  lastDataClearDate: undefined,
  shopMapImage: '',
  storefrontEnabled: true,
  storefrontWhatsApp: IS_SAAS_ENABLED ? '' : '+265 999 123 456',
  storefrontBanner: IS_SAAS_ENABLED
    ? 'Welcome to our Online Store! Order directly on WhatsApp.'
    : '🛍️ Welcome to Jef Investment Online! Buy directly on WhatsApp for fast pickup or delivery.',
  storefrontDeliveryFee: 2500,
  storefrontMinOrder: 0,
  storefrontAbout: IS_SAAS_ENABLED
    ? 'Browse our latest products and prices, then order directly on WhatsApp.'
    : 'Your trusted partner for Stationery, Office Supplies, Printing, Electronics & Tech Services in Malawi.',
  dailySavingsEnabled: true,
  dailySavingsPercentage: 10,
  dailySavingsPurpose: 'Business Reserve & Emergency Fund',
  servingReminderMinutes: 10,
  servicesEnabled: true,
  stationeryServicesEnabled: true,
  mraTaxEnabled: false,
  wholesaleEnabled: false,
  wholesaleDisabledAt: null as number | null,
});

let currentSettingsUnsub: (() => void) | null = null;
let currentSettingsTenant: string | null = null;
const settingsRetryController = createListenerRetryController();

export const useSettingsStore = create<CompanySettings>()(
  persist(
    (set, get) => ({
      ...getDefaultSettingsValues(),
      updateSettings: async (newSettings) => {
        set((state) => ({ ...state, ...newSettings }));
        try {
          await Promise.race([
            setDoc(tenantDoc('settings', 'global'), newSettings, { merge: true }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('OFFLINE_QUEUED')), 6000),
            ),
          ]);
        } catch (err: any) {
          if (err?.message === 'OFFLINE_QUEUED' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            throw new Error('OFFLINE_QUEUED');
          }
          console.error('Failed to sync settings to Firestore', err);
          throw err;
        }
      },
      loadSettings: async () => {
        settingsRetryController.cancelTimer();
        const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
        if (!tenantKey) return;
        if (currentSettingsUnsub && currentSettingsTenant === tenantKey) return;
        if (currentSettingsUnsub) {
          try { currentSettingsUnsub(); } catch {}
          currentSettingsUnsub = null;
        }
        currentSettingsTenant = tenantKey;
        const rawUnsub = safeOnSnapshot(tenantDoc('settings', 'global'), (docSnap) => {
          if (!docSnap.metadata.fromCache) {
            settingsRetryController.reset();
            useSyncQueueStore.getState().setCloudReadError(null);
          }
          if (docSnap.exists()) {
            set((state) => ({ ...state, ...docSnap.data() }));
          }
        }, (error) => {
          console.error('Failed to load settings from Firestore', error);
          currentSettingsUnsub = null;
          currentSettingsTenant = null;
          useSyncQueueStore.getState().setCloudReadError(error?.message || 'Unable to reach Firestore.');
          settingsRetryController.schedule(
            tenantKey,
            () => !IS_SAAS_ENABLED || getActiveTenantId() === tenantKey,
            () => get().loadSettings(),
            error,
          );
        });
        const wrappedUnsub = () => {
          if (currentSettingsUnsub === wrappedUnsub) {
            currentSettingsUnsub = null;
            currentSettingsTenant = null;
          }
          rawUnsub();
        };
        currentSettingsUnsub = wrappedUnsub;
        registerListener(wrappedUnsub);
      },
    }),
    {
      name: 'msikaflo-settings-cache',
      storage: createJSONStorage(() => createTenantStorage()),
    },
  ),
);

registerTenantResetHandler((nextTenantId) => {
  settingsRetryController.reset();
  if (currentSettingsUnsub) {
    try { currentSettingsUnsub(); } catch {}
    currentSettingsUnsub = null;
    currentSettingsTenant = null;
  }
  useSettingsStore.setState(getDefaultSettingsValues());
  if (nextTenantId) {
    void useSettingsStore.persist.rehydrate();
  }
});
