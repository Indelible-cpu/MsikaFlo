import { create } from 'zustand';
import {
  addDoc,
  deleteDoc,
  limit,
  orderBy,
  query,
  updateDoc,
} from 'firebase/firestore';
import { safeOnSnapshot, tenantCollection, tenantDoc } from '../lib/firebase';
import { IS_SAAS_ENABLED, getActiveTenantId, registerTenantResetHandler } from '../lib/tenantContext';
import { registerListener } from './authStore';

export type MraTaxType =
  | 'VAT'
  | 'PAYE'
  | 'TURNOVER_TAX'
  | 'PROVISIONAL_TAX'
  | 'WITHHOLDING_TAX'
  | 'EXCISE'
  | 'OTHER';

export const MRA_TAX_TYPE_LABELS: Record<MraTaxType, string> = {
  VAT: 'Value Added Tax (VAT)',
  PAYE: 'Pay As You Earn (PAYE)',
  TURNOVER_TAX: 'Turnover Tax',
  PROVISIONAL_TAX: 'Provisional / Corporate Tax',
  WITHHOLDING_TAX: 'Withholding Tax (WHT)',
  EXCISE: 'Excise Duty',
  OTHER: 'Other MRA Tax / Penalty',
};

export interface MraPaymentRecord {
  id: string;
  year: number;
  month: number; // 1..12 tax return period month
  periodKey: string; // e.g. '2026-04'
  paymentDate: string; // 'YYYY-MM-DD' actual date paid
  taxType: MraTaxType;
  amount: number;
  paymentMethod: string;
  prnNumber?: string;
  receiptNumber?: string;
  notes?: string;
  loggedBy: string;
  createdAt: number;
  updatedAt: number;
}

export type NewMraPaymentInput = Omit<MraPaymentRecord, 'id' | 'periodKey' | 'createdAt' | 'updatedAt'>;

interface MraPaymentState {
  payments: MraPaymentRecord[];
  isLoading: boolean;
  loadPayments: () => Promise<void>;
  addPayment: (input: NewMraPaymentInput) => Promise<string>;
  updatePayment: (id: string, patch: Partial<NewMraPaymentInput>) => Promise<void>;
  deletePayment: (id: string) => Promise<void>;
}

let currentMraUnsub: (() => void) | null = null;
let currentMraTenant: string | null = null;

export function formatMraPeriodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export const useMraPaymentStore = create<MraPaymentState>()((set, get) => ({
  payments: [],
  isLoading: false,

  loadPayments: async () => {
    const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
    if (!tenantKey) return;
    if (currentMraUnsub && currentMraTenant === tenantKey) return;
    if (currentMraUnsub) {
      try {
        currentMraUnsub();
      } catch {}
      currentMraUnsub = null;
    }
    currentMraTenant = tenantKey;
    set({ isLoading: get().payments.length === 0 });

    const q = query(tenantCollection('mraPayments'), orderBy('paymentDate', 'desc'), limit(200));
    const rawUnsub = safeOnSnapshot(
      q,
      (snap) => {
        const list: MraPaymentRecord[] = snap.docs.map((d) => {
          const data = d.data() as Omit<MraPaymentRecord, 'id'>;
          return {
            id: d.id,
            ...data,
            year: Number(data.year),
            month: Number(data.month),
            amount: Number(data.amount) || 0,
          };
        });
        set({ payments: list, isLoading: false });
      },
      (err) => {
        console.error('Failed to subscribe to MRA payments:', err);
        set({ isLoading: false });
      },
    );

    const wrappedUnsub = () => {
      if (currentMraUnsub === wrappedUnsub) {
        currentMraUnsub = null;
        currentMraTenant = null;
      }
      rawUnsub();
    };
    currentMraUnsub = wrappedUnsub;
    registerListener(wrappedUnsub);
  },

  addPayment: async (input) => {
    const now = Date.now();
    const payload = {
      ...input,
      year: Number(input.year),
      month: Number(input.month),
      amount: Number(input.amount),
      periodKey: formatMraPeriodKey(Number(input.year), Number(input.month)),
      createdAt: now,
      updatedAt: now,
    };
    const ref = await addDoc(tenantCollection('mraPayments'), payload);
    return ref.id;
  },

  updatePayment: async (id, patch) => {
    const current = get().payments.find((p) => p.id === id);
    const nextYear = patch.year !== undefined ? Number(patch.year) : current?.year;
    const nextMonth = patch.month !== undefined ? Number(patch.month) : current?.month;
    const updatePayload: Record<string, unknown> = {
      ...patch,
      updatedAt: Date.now(),
    };
    if (nextYear !== undefined && nextMonth !== undefined) {
      updatePayload.year = nextYear;
      updatePayload.month = nextMonth;
      updatePayload.periodKey = formatMraPeriodKey(nextYear, nextMonth);
    }
    if (patch.amount !== undefined) {
      updatePayload.amount = Number(patch.amount);
    }
    await updateDoc(tenantDoc('mraPayments', id), updatePayload);
  },

  deletePayment: async (id) => {
    await deleteDoc(tenantDoc('mraPayments', id));
  },
}));

registerTenantResetHandler(() => {
  if (currentMraUnsub) {
    try { currentMraUnsub(); } catch {}
    currentMraUnsub = null;
    currentMraTenant = null;
  }
  useMraPaymentStore.setState({ payments: [], isLoading: false });
});
