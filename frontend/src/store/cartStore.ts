import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  collection,
  doc,
  onSnapshot,
  addDoc,
  deleteDoc,
  updateDoc,
  increment,
  setDoc,
} from 'firebase/firestore';
import { db, tenantCollection, tenantDoc } from '../lib/firebase';
import {
  IS_SAAS_ENABLED,
  createTenantStorage,
  getActiveTenantId,
  registerTenantResetHandler,
  tenantDocPath,
} from '../lib/tenantContext';
import { getLimit, isWithinLimit } from '../lib/entitlements';
import { registerListener } from './authStore';
import { useSyncQueueStore } from './syncQueueStore';

const idleProductStorage = createTenantStorage({ debouncedMs: 200 });
const cartStorage = createTenantStorage();

let currentProductsUnsub: (() => void) | null = null;
let currentProductsTenant: string | null = null;
let productsRetryTimer: ReturnType<typeof setTimeout> | null = null;
let currentHeldCartsUnsub: (() => void) | null = null;
let currentHeldCartsKey: string | null = null;

export interface Product {
  id: string;
  name: string;
  sku: string;
  category: string;
  costPrice: number;
  sellingPrice: number;
  stock: number;
  reorderLevel: number;
  isService: boolean;
  isEquipment?: boolean;
  unit: string;
  aliases?: string[];
  mapCoordinates?: { x: number; y: number };
  displayLocationText?: string;
  images?: string[];
  createdAt?: number;
}

interface ProductState {
  products: Product[];
  isLoading: boolean;
  loadProducts: () => Promise<void>;
  setProducts: (products: Product[]) => void;
  addProduct: (product: Product) => Promise<void>;
  updateProduct: (product: Product) => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  decrementStock: (id: string, qty: number) => Promise<void>;
  decrementStockOptimistic: (id: string, qty: number) => void;
}

export const useProductStore = create<ProductState>()(
  persist(
    (set, get) => ({
      products: [],
      isLoading: false,

      loadProducts: async () => {
        if (productsRetryTimer) {
          clearTimeout(productsRetryTimer);
          productsRetryTimer = null;
        }
        const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
        if (!tenantKey) return;
        if (currentProductsUnsub && currentProductsTenant === tenantKey) return;
        if (currentProductsUnsub) {
          try { currentProductsUnsub(); } catch {}
          currentProductsUnsub = null;
        }
        currentProductsTenant = tenantKey;
        set({ isLoading: get().products.length === 0 });
        const rawUnsub = onSnapshot(tenantCollection('products'), (snapshot) => {
          if (!snapshot.metadata.fromCache) {
            useSyncQueueStore.getState().setCloudReadError(null);
          }
          const mapped = snapshot.docs.map((d) => {
            const p = d.data();
            return {
              id: d.id,
              name: p.name,
              sku: p.sku,
              category: p.category || p.categoryId || 'General',
              costPrice: Number(p.costPrice) || 0,
              sellingPrice: Number(p.sellingPrice) || 0,
              stock: p.stock ?? 0,
              reorderLevel: p.reorderLevel || 0,
              isService: !!p.isService,
              isEquipment: !!p.isEquipment,
              unit: p.unit || 'pcs',
              aliases: p.aliases || [],
              mapCoordinates: p.mapCoordinates,
              displayLocationText: p.displayLocationText || '',
              images: p.images || [],
              createdAt: p.createdAt,
            };
          });
          set({ products: mapped, isLoading: false });
        }, (err) => {
          console.warn('Failed to load products from Firestore', err);
          currentProductsUnsub = null;
          currentProductsTenant = null;
          useSyncQueueStore.getState().setCloudReadError(err?.message || 'Unable to load inventory from Firestore.');
          set({ isLoading: false });
          if (!productsRetryTimer && (!IS_SAAS_ENABLED || getActiveTenantId() === tenantKey)) {
            productsRetryTimer = setTimeout(() => {
              productsRetryTimer = null;
              get().loadProducts().catch(() => {});
            }, 8000);
          }
        });
        const wrappedUnsub = () => {
          if (currentProductsUnsub === wrappedUnsub) {
            currentProductsUnsub = null;
            currentProductsTenant = null;
          }
          rawUnsub();
        };
        currentProductsUnsub = wrappedUnsub;
        registerListener(wrappedUnsub);
      },

      setProducts: (products) => set({ products }),

      addProduct: async (product) => {
        const currentProducts = get().products;
        if (!isWithinLimit('maxProducts', currentProducts.length)) {
          throw new Error(`Product catalog limit reached (${getLimit('maxProducts')}) for your current plan. Upgrade to add more items.`);
        }

        const nameLower = product.name.trim().toLowerCase();
        const skuLower = product.sku?.trim().toLowerCase();

        const existingName = currentProducts.find((p) => p.name.trim().toLowerCase() === nameLower);
        if (existingName) {
          throw new Error(`An item named "${product.name.trim()}" already exists.`);
        }

        if (skuLower) {
          const existingSku = currentProducts.find((p) => p.sku.trim().toLowerCase() === skuLower);
          if (existingSku) {
            throw new Error(`SKU "${product.sku.trim()}" is already assigned to "${existingSku.name}".`);
          }
        }

        const payload = {
          name: product.name.trim(),
          sku: product.sku.trim(),
          category: product.category,
          costPrice: product.costPrice,
          sellingPrice: product.sellingPrice,
          reorderLevel: product.reorderLevel,
          isService: product.isService,
          isEquipment: !!product.isEquipment,
          unit: product.unit,
          stock: product.stock,
          aliases: product.aliases || [],
          mapCoordinates: product.mapCoordinates || null,
          displayLocationText: product.displayLocationText || '',
          images: product.images || [],
          createdAt: Date.now(),
        };

        addDoc(tenantCollection('products'), payload).catch((e) => console.warn('Offline write deferred or failed:', e));
      },

      updateProduct: async (product) => {
        const currentProducts = get().products;
        const nameLower = product.name.trim().toLowerCase();
        const skuLower = product.sku?.trim().toLowerCase();

        const existingName = currentProducts.find((p) => p.id !== product.id && p.name.trim().toLowerCase() === nameLower);
        if (existingName) {
          throw new Error(`An item named "${product.name.trim()}" already exists.`);
        }

        if (skuLower) {
          const existingSku = currentProducts.find((p) => p.id !== product.id && p.sku.trim().toLowerCase() === skuLower);
          if (existingSku) {
            throw new Error(`SKU "${product.sku.trim()}" is already assigned to "${existingSku.name}".`);
          }
        }

        const payload = {
          name: product.name.trim(),
          sku: product.sku.trim(),
          category: product.category,
          costPrice: product.costPrice,
          sellingPrice: product.sellingPrice,
          reorderLevel: product.reorderLevel,
          isService: product.isService,
          isEquipment: !!product.isEquipment,
          unit: product.unit,
          stock: product.stock,
          aliases: product.aliases || [],
          mapCoordinates: product.mapCoordinates || null,
          displayLocationText: product.displayLocationText || '',
          images: product.images || [],
        };

        updateDoc(tenantDoc('products', product.id), payload).catch((e) => console.warn('Offline write deferred or failed:', e));
      },

      deleteProduct: async (id) => {
        deleteDoc(tenantDoc('products', id)).catch((e) => console.warn('Offline write deferred or failed:', e));
      },

      decrementStockOptimistic: (id, qty) => {
        set((state) => ({
          products: state.products.map((p) =>
            p.id === id ? { ...p, stock: Math.max(0, (p.stock || 0) - qty) } : p,
          ),
        }));
      },

      decrementStock: async (id, qty) => {
        get().decrementStockOptimistic(id, qty);
        updateDoc(tenantDoc('products', id), {
          stock: increment(-qty),
        }).catch((e) => console.warn('Offline write deferred or failed:', e));
      },
    }),
    {
      name: 'msikaflo-products-cache',
      storage: createJSONStorage(() => idleProductStorage),
      partialize: (state) => ({ products: state.products }),
    },
  ),
);

export interface CartItem {
  id: string;
  name: string;
  sku: string;
  unitPrice: number;
  quantity: number;
  discount: number;
  isService: boolean;
  isOther?: boolean;
  category?: string;
  costPrice?: number;
  materialsConsumed?: { inventoryItemId: string; quantityPerUnit: number; name: string }[];
}

export interface HeldCart {
  id: string;
  name: string;
  items: CartItem[];
  globalDiscount: number;
  timestamp: number;
}

interface CartState {
  items: CartItem[];
  globalDiscount: number;
  heldCarts: HeldCart[];
  addItem: (item: CartItem) => void;
  updateQuantity: (id: string, quantity: number) => void;
  updateItemDiscount: (id: string, discount: number) => void;
  removeItem: (id: string) => void;
  setGlobalDiscount: (discount: number) => void;
  clearCart: () => void;
  getSubtotal: () => number;
  getTotal: () => number;
  holdCart: (userId: string, name: string) => void;
  restoreCart: (userId: string, id: string) => void;
  removeHeldCart: (userId: string, id: string) => void;
  loadHeldCarts: (userId: string) => void;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      globalDiscount: 0,
      heldCarts: [],

      addItem: (newItem: CartItem) => set((state: CartState) => {
        const existing = state.items.find((i: CartItem) => i.id === newItem.id);
        if (existing) {
          return {
            items: state.items.map((i: CartItem) =>
              i.id === newItem.id ? { ...i, quantity: i.quantity + 1 } : i,
            ),
          };
        }
        return { items: [...state.items, { ...newItem, quantity: 1, discount: 0 }] };
      }),

      updateQuantity: (id: string, quantity: number) => set((state: CartState) => ({
        items: state.items.map((i: CartItem) => (i.id === id ? { ...i, quantity: Math.max(1, quantity) } : i)),
      })),

      updateItemDiscount: (id: string, discount: number) => set((state: CartState) => ({
        items: state.items.map((i: CartItem) => (i.id === id ? { ...i, discount: Math.max(0, discount) } : i)),
      })),

      removeItem: (id: string) => set((state: CartState) => ({
        items: state.items.filter((i: CartItem) => i.id !== id),
      })),

      setGlobalDiscount: (discount: number) => set({ globalDiscount: Math.max(0, discount) }),

      clearCart: () => set({ items: [], globalDiscount: 0 }),

      getSubtotal: () => {
        return get().items.reduce((sum: number, item: CartItem) => sum + item.unitPrice * item.quantity - item.discount, 0);
      },

      getTotal: () => {
        const subtotal = get().getSubtotal();
        return Math.max(0, subtotal - get().globalDiscount);
      },

      holdCart: async (userId: string, name: string) => {
        const { items, globalDiscount, clearCart } = get();
        if (items.length === 0) return;

        const newHeldCart = {
          id: Date.now().toString(),
          name: name || `Cart ${get().heldCarts.length + 1}`,
          items: [...items],
          globalDiscount,
          timestamp: Date.now(),
        };

        try {
          setDoc(doc(db, tenantDocPath('users', userId), 'heldCarts', newHeldCart.id), newHeldCart)
            .catch((e) => console.warn('Offline write deferred or failed:', e));
          clearCart();
        } catch (error) {
          console.error('Failed to hold cart in Firestore', error);
        }
      },

      restoreCart: async (userId: string, id: string) => {
        const { heldCarts } = get();
        const cartToRestore = heldCarts.find((c) => c.id === id);
        if (!cartToRestore) return;

        set(() => ({
          items: cartToRestore.items,
          globalDiscount: cartToRestore.globalDiscount,
        }));

        try {
          deleteDoc(doc(db, tenantDocPath('users', userId), 'heldCarts', id))
            .catch((e) => console.warn('Offline write deferred or failed:', e));
        } catch (error) {
          console.error('Failed to remove restored cart from Firestore', error);
        }
      },

      removeHeldCart: async (userId: string, id: string) => {
        try {
          deleteDoc(doc(db, tenantDocPath('users', userId), 'heldCarts', id))
            .catch((e) => console.warn('Offline write deferred or failed:', e));
        } catch (error) {
          console.error('Failed to remove held cart from Firestore', error);
        }
      },

      loadHeldCarts: (userId: string) => {
        if (!userId) return;
        const tenantKey = IS_SAAS_ENABLED ? getActiveTenantId() : 'legacy';
        if (!tenantKey) return;
        const subKey = `${tenantKey}:${userId}`;
        if (currentHeldCartsUnsub && currentHeldCartsKey === subKey) return;
        if (currentHeldCartsUnsub) {
          try { currentHeldCartsUnsub(); } catch {}
          currentHeldCartsUnsub = null;
        }
        try {
          currentHeldCartsKey = subKey;
          const rawUnsub = onSnapshot(collection(db, tenantDocPath('users', userId), 'heldCarts'), (snapshot) => {
            const loadedCarts: HeldCart[] = [];
            snapshot.forEach((document) => {
              loadedCarts.push({ id: document.id, ...document.data() } as HeldCart);
            });
            set({ heldCarts: loadedCarts });
          });
          const wrappedUnsub = () => {
            if (currentHeldCartsUnsub === wrappedUnsub) {
              currentHeldCartsUnsub = null;
              currentHeldCartsKey = null;
            }
            rawUnsub();
          };
          currentHeldCartsUnsub = wrappedUnsub;
          registerListener(wrappedUnsub);
        } catch (error) {
          console.error('Failed to load held carts from Firestore', error);
        }
      },
    }),
    {
      name: 'jef-cart-storage',
      storage: createJSONStorage(() => cartStorage),
      partialize: (state) => ({ items: state.items, globalDiscount: state.globalDiscount }),
    },
  ),
);

registerTenantResetHandler((nextTenantId) => {
  if (productsRetryTimer) {
    clearTimeout(productsRetryTimer);
    productsRetryTimer = null;
  }
  if (currentProductsUnsub) {
    try { currentProductsUnsub(); } catch {}
    currentProductsUnsub = null;
    currentProductsTenant = null;
  }
  if (currentHeldCartsUnsub) {
    try { currentHeldCartsUnsub(); } catch {}
    currentHeldCartsUnsub = null;
    currentHeldCartsKey = null;
  }
  useProductStore.setState({ products: [], isLoading: false });
  useCartStore.setState({ items: [], globalDiscount: 0, heldCarts: [] });
  if (nextTenantId) {
    void useProductStore.persist.rehydrate();
    void useCartStore.persist.rehydrate();
  }
});
