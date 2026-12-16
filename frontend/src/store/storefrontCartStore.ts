import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import type { Product } from './cartStore';
import { IS_SAAS_ENABLED, getTenantContext } from '../lib/tenantContext';

function getStorefrontCartScope(): string | null {
  if (!IS_SAAS_ENABLED) return 'legacy';
  if (typeof window !== 'undefined') {
    const match = window.location.pathname.match(/^\/s\/([^/]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1]).trim().toLowerCase();
    }
  }
  const slug = getTenantContext()?.slug;
  return slug ? slug.trim().toLowerCase() : null;
}

const storefrontCartStorage: StateStorage = {
  getItem: (name) => {
    try {
      const scope = getStorefrontCartScope();
      if (!scope) return null;
      const key = IS_SAAS_ENABLED ? `${name}::${scope}` : name;
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      const scope = getStorefrontCartScope();
      if (!scope) return;
      const key = IS_SAAS_ENABLED ? `${name}::${scope}` : name;
      localStorage.setItem(key, value);
    } catch {
      // Ignore quota errors
    }
  },
  removeItem: (name) => {
    try {
      const scope = getStorefrontCartScope();
      if (!scope) return;
      const key = IS_SAAS_ENABLED ? `${name}::${scope}` : name;
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  },
};

export interface StorefrontCartItem {
  id: string;
  name: string;
  category: string;
  sellingPrice: number;
  quantity: number;
  unit: string;
  image?: string;
  sku?: string;
  isService?: boolean;
}

export type DeliveryMethod = 'PICKUP' | 'DELIVERY';

interface StorefrontCartState {
  items: StorefrontCartItem[];
  customerName: string;
  customerPhone: string;
  deliveryMethod: DeliveryMethod;
  deliveryAddress: string;
  notes: string;
  agreedToTerms: boolean;

  // Actions
  addItem: (product: Product, quantity?: number) => void;
  removeItem: (id: string) => void;
  updateQuantity: (id: string, quantity: number, maxStock?: number) => void;
  clearCart: () => void;
  setCustomerDetails: (details: {
    customerName?: string;
    customerPhone?: string;
    deliveryMethod?: DeliveryMethod;
    deliveryAddress?: string;
    notes?: string;
    agreedToTerms?: boolean;
  }) => void;
  getSubtotal: () => number;
  getTotal: (deliveryFee?: number) => number;
  getItemCount: () => number;
}

export const useStorefrontCartStore = create<StorefrontCartState>()(
  persist(
    (set, get) => ({
      items: [],
      customerName: '',
      customerPhone: '',
      deliveryMethod: 'PICKUP',
      deliveryAddress: '',
      notes: '',
      agreedToTerms: false,

      addItem: (product: Product, quantity = 1) => {
        set((state) => {
          const existing = state.items.find((i) => i.id === product.id);
          const maxStock = product.isService ? 9999 : Math.max(0, Number(product.stock) || 0);
          if (!product.isService && maxStock <= 0) {
            return state;
          }

          if (existing) {
            const nextQty = Math.min(maxStock, existing.quantity + quantity);
            return {
              items: state.items.map((i) =>
                i.id === product.id ? { ...i, quantity: nextQty } : i
              ),
            };
          }

          const newItem: StorefrontCartItem = {
            id: product.id,
            name: product.name,
            category: product.category,
            sellingPrice: product.sellingPrice,
            quantity: Math.min(maxStock, quantity),
            unit: product.unit || 'pcs',
            image: product.images && product.images.length > 0 ? product.images[0] : undefined,
            sku: product.sku,
            isService: !!product.isService,
          };

          return { items: [...state.items, newItem] };
        });
      },

      removeItem: (id: string) => {
        set((state) => ({
          items: state.items.filter((i) => i.id !== id),
        }));
      },

      updateQuantity: (id: string, quantity: number, maxStock?: number) => {
        set((state) => {
          const capped = maxStock !== undefined ? Math.min(Math.max(0, maxStock), quantity) : quantity;
          return {
            items: state.items
              .map((i) => (i.id === id ? { ...i, quantity: Math.max(0, capped) } : i))
              .filter((i) => i.quantity > 0),
          };
        });
      },

      clearCart: () => {
        set({
          items: [],
          notes: '',
        });
      },

      setCustomerDetails: (details) => {
        set((state) => ({ ...state, ...details }));
      },

      getSubtotal: () => {
        const { items } = get();
        return items.reduce((sum, item) => sum + item.sellingPrice * item.quantity, 0);
      },

      getTotal: (deliveryFee = 0) => {
        const subtotal = get().getSubtotal();
        const fee = get().deliveryMethod === 'DELIVERY' ? deliveryFee : 0;
        return subtotal + fee;
      },

      getItemCount: () => {
        const { items } = get();
        return items.reduce((sum, item) => sum + item.quantity, 0);
      },
    }),
    {
      name: 'msikaflo_customer_cart',
      storage: createJSONStorage(() => storefrontCartStorage),
    }
  )
);
