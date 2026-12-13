import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore';
import { tenantCollection, tenantDoc } from '../lib/firebase';
import { getActiveTenantId, tenantStorageKey } from '../lib/tenantContext';
import { registerListener } from './authStore';

export interface MaterialEntry {
  inventoryItemId: string;
  quantityPerUnit: number;
}

export interface StationeryService {
  id: string;
  serviceName: string;
  sellingPrice: number;
  laborCost: number;
  electricityCost: number;
  otherOverheadCost: number;
  equipmentCostPerUnit?: number;
  unit?: string;
  materialsUsed: MaterialEntry[];
}

interface StationeryState {
  services: StationeryService[];
  loadStationeryServices: () => void;
  addStationeryService: (svc: Omit<StationeryService, 'id'>) => Promise<void>;
  updateStationeryService: (id: string, svc: Partial<Omit<StationeryService, 'id'>>) => Promise<void>;
  deleteStationeryService: (id: string) => Promise<void>;
}

let currentStationeryUnsub: (() => void) | null = null;
let currentStationeryTenant: string | null = null;

export const useStationeryStore = create<StationeryState>()(
  persist(
    (set, get) => ({
      services: [],

      loadStationeryServices: () => {
        const tenantKey = getActiveTenantId() || 'legacy';
        if (currentStationeryUnsub && currentStationeryTenant === tenantKey) return;
        if (currentStationeryUnsub) {
          try { currentStationeryUnsub(); } catch {}
          currentStationeryUnsub = null;
        }
        currentStationeryTenant = tenantKey;
        const rawUnsub = onSnapshot(tenantCollection('stationeryServices'), (snapshot) => {
          const mapped = snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              serviceName: d.serviceName || '',
              sellingPrice: Number(d.sellingPrice) || 0,
              laborCost: Number(d.laborCost) || 0,
              electricityCost: Number(d.electricityCost) || 0,
              otherOverheadCost: Number(d.otherOverheadCost) || 0,
              equipmentCostPerUnit: Number(d.equipmentCostPerUnit) || 0,
              unit: d.unit || 'page',
              materialsUsed: Array.isArray(d.materialsUsed) ? d.materialsUsed : [],
            } as StationeryService;
          });
          set({ services: mapped });
        }, (err) => {
          console.warn('Failed to load stationery services', err);
        });
        const wrappedUnsub = () => {
          if (currentStationeryUnsub === wrappedUnsub) {
            currentStationeryUnsub = null;
            currentStationeryTenant = null;
          }
          rawUnsub();
        };
        currentStationeryUnsub = wrappedUnsub;
        registerListener(wrappedUnsub);
      },

      addStationeryService: async (svc) => {
        const currentServices = get().services;
        const nameLower = svc.serviceName.trim().toLowerCase();
        const existing = currentServices.find((s) => s.serviceName.trim().toLowerCase() === nameLower);
        if (existing) {
          throw new Error(`Stationery service "${svc.serviceName.trim()}" already exists.`);
        }

        addDoc(tenantCollection('stationeryServices'), {
          ...svc,
          serviceName: svc.serviceName.trim(),
          createdAt: Date.now(),
        }).catch((e) => console.warn('Offline write deferred or failed:', e));
      },

      updateStationeryService: async (id, svc) => {
        if (svc.serviceName) {
          const currentServices = get().services;
          const nameLower = svc.serviceName.trim().toLowerCase();
          const existing = currentServices.find((s) => s.id !== id && s.serviceName.trim().toLowerCase() === nameLower);
          if (existing) {
            throw new Error(`Stationery service "${svc.serviceName.trim()}" already exists.`);
          }
        }

        const payload = {
          ...svc,
          ...(svc.serviceName ? { serviceName: svc.serviceName.trim() } : {}),
        };

        updateDoc(tenantDoc('stationeryServices', id), payload).catch((e) => console.warn('Offline write deferred or failed:', e));
      },

      deleteStationeryService: async (id) => {
        deleteDoc(tenantDoc('stationeryServices', id)).catch((e) => console.warn('Offline write deferred or failed:', e));
      },
    }),
    {
      name: tenantStorageKey('msikaflo-stationery-cache'),
      partialize: (state) => ({ services: state.services }),
    },
  ),
);
