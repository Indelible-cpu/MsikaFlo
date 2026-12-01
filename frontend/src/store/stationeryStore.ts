import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  collection,
  doc,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { registerListener } from './authStore';

// ─── Stationery Service Store ──────────────────────────────────────────────────

export interface MaterialEntry {
  inventoryItemId: string; // product ID from 'products' collection
  quantityPerUnit: number; // how many units of this material per 1 service unit (e.g. 1 sheet per page)
}

export interface StationeryService {
  id: string;
  serviceName: string;
  sellingPrice: number;    // per unit (page/copy/etc.)
  laborCost: number;       // per unit
  electricityCost: number; // per unit
  otherOverheadCost: number; // per unit
  equipmentCostPerUnit?: number; // per unit equipment wear & tear / maintenance allocation
  unit?: string;           // pricing unit label: 'page', 'paper', 'copy', 'piece', etc.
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

export const useStationeryStore = create<StationeryState>()(
  persist(
    (set, get) => ({
      services: [],

  loadStationeryServices: () => {
    if (currentStationeryUnsub) return;
    const rawUnsub = onSnapshot(collection(db, 'stationeryServices'), (snapshot) => {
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
      if (currentStationeryUnsub === wrappedUnsub) currentStationeryUnsub = null;
      rawUnsub();
    };
    currentStationeryUnsub = wrappedUnsub;
    registerListener(wrappedUnsub);
  },

  addStationeryService: async (svc) => {
    const currentServices = get().services;
    const nameLower = svc.serviceName.trim().toLowerCase();
    const existing = currentServices.find(s => s.serviceName.trim().toLowerCase() === nameLower);
    if (existing) {
      throw new Error(`Stationery service "${svc.serviceName.trim()}" already exists.`);
    }

    addDoc(collection(db, 'stationeryServices'), {
      ...svc,
      serviceName: svc.serviceName.trim(),
      createdAt: Date.now(),
    }).catch(e => console.warn('Offline write deferred or failed:', e));
  },

  updateStationeryService: async (id, svc) => {
    if (svc.serviceName) {
      const currentServices = get().services;
      const nameLower = svc.serviceName.trim().toLowerCase();
      const existing = currentServices.find(s => s.id !== id && s.serviceName.trim().toLowerCase() === nameLower);
      if (existing) {
        throw new Error(`Stationery service "${svc.serviceName.trim()}" already exists.`);
      }
    }

    const payload = {
      ...svc,
      ...(svc.serviceName ? { serviceName: svc.serviceName.trim() } : {})
    };

    updateDoc(doc(db, 'stationeryServices', id), payload).catch(e => console.warn('Offline write deferred or failed:', e));
  },

  deleteStationeryService: async (id) => {
    deleteDoc(doc(db, 'stationeryServices', id)).catch(e => console.warn('Offline write deferred or failed:', e));
  },
}),
{
  name: 'msikaflo-stationery-cache',
  partialize: (state) => ({ services: state.services }),
}
));
