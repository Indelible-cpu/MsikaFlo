import { create } from 'zustand';
import {
  setDoc,
  addDoc,
  deleteDoc,
} from 'firebase/firestore';
import { auth, safeOnSnapshot, tenantCollection, tenantDoc } from '../lib/firebase';
import { IS_SAAS_ENABLED, SAAS_API_URL, getActiveTenantId, registerTenantResetHandler } from '../lib/tenantContext';
import { getLimit, isWithinLimit } from '../lib/entitlements';
import { registerListener } from './authStore';

export interface Branch {
  id: string;
  name: string;
  location: string;
  phone?: string;
  managerName?: string;
  isActive: boolean;
  createdAt: number;
}

interface BranchState {
  branches: Branch[];
  isLoading: boolean;
  loadBranches: () => Promise<void>;
  addBranch: (branch: Omit<Branch, 'id' | 'createdAt' | 'isActive'>) => Promise<void>;
  updateBranch: (id: string, data: Partial<Branch>) => Promise<void>;
  deleteBranch: (id: string) => Promise<void>;
}

let currentBranchesUnsub: (() => void) | null = null;
let currentBranchesTenant: string | null = null;

export const useBranchStore = create<BranchState>()((set, get) => ({
  branches: [],
  isLoading: false,

  loadBranches: async () => {
    const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
    if (!tenantKey) return;
    if (currentBranchesUnsub && currentBranchesTenant === tenantKey) return;
    if (currentBranchesUnsub) {
      try { currentBranchesUnsub(); } catch {}
      currentBranchesUnsub = null;
    }
    currentBranchesTenant = tenantKey;
    set({ isLoading: true });
    const q = tenantCollection('branches');
    const unsub = safeOnSnapshot(q, (snapshot) => {
      const mapped: Branch[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: data.name || '',
          location: data.location || '',
          phone: data.phone || '',
          managerName: data.managerName || '',
          isActive: data.isActive !== false,
          createdAt: data.createdAt || 0,
        };
      });
      mapped.sort((a, b) => a.createdAt - b.createdAt);
      set({ branches: mapped, isLoading: false });
    }, (err) => {
      console.warn('Failed to load branches', err);
      set({ isLoading: false });
    });
    const wrappedUnsub = () => {
      if (currentBranchesUnsub === wrappedUnsub) {
        currentBranchesUnsub = null;
        currentBranchesTenant = null;
      }
      unsub();
    };
    currentBranchesUnsub = wrappedUnsub;
    registerListener(wrappedUnsub);
  },

  addBranch: async (branch) => {
    const existingCount = Math.max(1, get().branches.length);
    if (!isWithinLimit('maxBranches', existingCount)) {
      throw new Error(`Branch limit reached (${getLimit('maxBranches')}) for your current plan. Upgrade to add more branches.`);
    }
    if (IS_SAAS_ENABLED && SAAS_API_URL && typeof navigator !== 'undefined' && navigator.onLine && auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(`${SAAS_API_URL}/v1/tenant/branches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(branch),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Could not add branch.');
      }
      return;
    }
    await addDoc(tenantCollection('branches'), {
      ...branch,
      isActive: true,
      createdAt: Date.now(),
    });
  },

  updateBranch: async (id, data) => {
    await setDoc(tenantDoc('branches', id), data, { merge: true });
  },

  deleteBranch: async (id) => {
    await deleteDoc(tenantDoc('branches', id));
  },
}));

registerTenantResetHandler(() => {
  if (currentBranchesUnsub) {
    try { currentBranchesUnsub(); } catch {}
    currentBranchesUnsub = null;
    currentBranchesTenant = null;
  }
  useBranchStore.setState({ branches: [], isLoading: false });
});
