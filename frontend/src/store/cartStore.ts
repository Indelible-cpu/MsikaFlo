import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  collection,
  doc,
  addDoc,
  deleteDoc,
  updateDoc,
  increment,
  setDoc,
} from 'firebase/firestore';
import { auth, db, safeOnSnapshot, tenantCollection, tenantDoc } from '../lib/firebase';
import {
  IS_SAAS_ENABLED,
  SAAS_API_URL,
  createTenantStorage,
  getActiveTenantId,
  registerTenantResetHandler,
  tenantDocPath,
} from '../lib/tenantContext';
import { getLimit, isWithinLimit } from '../lib/entitlements';
import { validateCartStock } from '../utils/stockValidation';
import { setActiveCartItemCount } from '../utils/appSessionGuard';
import { registerListener } from './authStore';
import { useSyncQueueStore } from './syncQueueStore';
import type { SellingMode } from '../utils/wholesaleUtils';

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
  retailAvailable?: boolean;
  wholesaleAvailable?: boolean;
  wholesalePrice?: number | null;
  minWholesaleQty?: number | null;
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
  updatedAt?: number;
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
        const rawUnsub = safeOnSnapshot(tenantCollection('products'), (snapshot) => {
          if (!snapshot.metadata.fromCache) {
            useSyncQueueStore.getState().setCloudReadError(null);
          }
          const mapped = snapshot.docs.map((d) => {
            const p = d.data();
            return {
              id: d.id,
              name: typeof p.name === 'string' && p.name ? p.name : 'Unnamed Item',
              sku: typeof p.sku === 'string' ? p.sku : String(p.sku || ''),
              category: p.category || p.categoryId || 'General',
              costPrice: Number(p.costPrice) || 0,
              sellingPrice: Number(p.sellingPrice) || 0,
              retailAvailable: p.retailAvailable !== false,
              wholesaleAvailable: p.wholesaleAvailable === true,
              wholesalePrice: typeof p.wholesalePrice === 'number' && Number.isFinite(p.wholesalePrice) ? p.wholesalePrice : null,
              minWholesaleQty: typeof p.minWholesaleQty === 'number' && Number.isFinite(p.minWholesaleQty) && p.minWholesaleQty > 0 ? Math.floor(p.minWholesaleQty) : null,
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
              updatedAt: p.updatedAt,
            };
          });
          set({ products: mapped, isLoading: false });
        }, (err) => {
          console.warn('Failed to load products from Firestore', err);
          currentProductsUnsub = null;
          currentProductsTenant = null;
          useSyncQueueStore.getState().setCloudReadError(err?.message || 'Unable to load inventory from Firestore.');
          set({ isLoading: false });
          if (err?.code === 'permission-denied' && auth.currentUser) {
            auth.currentUser.getIdToken(true).catch(() => {});
          }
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

        const isServiceOrEquip = !!product.isService || !!product.isEquipment;
        const retailAvailable = product.isEquipment ? false : (product.isService ? true : product.retailAvailable !== false);
        const wholesaleAvailable = !isServiceOrEquip && product.wholesaleAvailable === true;
        const wholesalePrice = wholesaleAvailable && typeof product.wholesalePrice === 'number' && Number.isFinite(product.wholesalePrice)
          ? Math.max(0, product.wholesalePrice)
          : null;
        const minWholesaleQty = wholesaleAvailable && typeof product.minWholesaleQty === 'number' && Number.isFinite(product.minWholesaleQty) && product.minWholesaleQty > 1
          ? Math.floor(product.minWholesaleQty)
          : null;

        const payload = {
          name: product.name.trim(),
          sku: product.sku.trim(),
          category: product.category,
          costPrice: product.costPrice,
          sellingPrice: retailAvailable ? product.sellingPrice : 0,
          retailAvailable,
          wholesaleAvailable,
          wholesalePrice,
          minWholesaleQty,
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
          updatedAt: Date.now(),
        };

        if (IS_SAAS_ENABLED && SAAS_API_URL && typeof navigator !== 'undefined' && navigator.onLine && auth.currentUser) {
          try {
            const idToken = await auth.currentUser.getIdToken();
            const res = await fetch(`${SAAS_API_URL}/v1/tenant/products`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify(payload),
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok) return;
            if (res.status >= 400 && res.status < 500) {
              throw new Error(json?.error || 'Could not create product.');
            }
          } catch (err: any) {
            if (err?.message && !err.message.toLowerCase().includes('fetch') && !err.message.toLowerCase().includes('network')) {
              throw err;
            }
          }
        }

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

        const isServiceOrEquip = !!product.isService || !!product.isEquipment;
        const retailAvailable = product.isEquipment ? false : (product.isService ? true : product.retailAvailable !== false);
        const wholesaleAvailable = !isServiceOrEquip && product.wholesaleAvailable === true;
        const wholesalePrice = wholesaleAvailable && typeof product.wholesalePrice === 'number' && Number.isFinite(product.wholesalePrice)
          ? Math.max(0, product.wholesalePrice)
          : (typeof product.wholesalePrice === 'number' && Number.isFinite(product.wholesalePrice) ? Math.max(0, product.wholesalePrice) : null);
        const minWholesaleQty = typeof product.minWholesaleQty === 'number' && Number.isFinite(product.minWholesaleQty) && product.minWholesaleQty > 1
          ? Math.floor(product.minWholesaleQty)
          : null;

        const payload = {
          name: product.name.trim(),
          sku: product.sku.trim(),
          category: product.category,
          costPrice: product.costPrice,
          sellingPrice: retailAvailable ? product.sellingPrice : 0,
          retailAvailable,
          wholesaleAvailable,
          wholesalePrice,
          minWholesaleQty,
          reorderLevel: product.reorderLevel,
          isService: product.isService,
          isEquipment: !!product.isEquipment,
          unit: product.unit,
          stock: product.stock,
          aliases: product.aliases || [],
          mapCoordinates: product.mapCoordinates || null,
          displayLocationText: product.displayLocationText || '',
          images: product.images || [],
          updatedAt: Date.now(),
        };

        updateDoc(tenantDoc('products', product.id), payload).catch((e) => console.warn('Offline write deferred or failed:', e));
      },

      deleteProduct: async (id) => {
        if (IS_SAAS_ENABLED && SAAS_API_URL && typeof navigator !== 'undefined' && navigator.onLine && auth.currentUser) {
          try {
            const idToken = await auth.currentUser.getIdToken();
            const res = await fetch(`${SAAS_API_URL}/v1/tenant/products/${encodeURIComponent(id)}`, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${idToken}` },
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok || res.status === 404) return;
            if (res.status >= 400 && res.status < 500) {
              throw new Error(json?.error || 'Could not delete product.');
            }
          } catch (err: any) {
            if (err?.message && !err.message.toLowerCase().includes('fetch') && !err.message.toLowerCase().includes('network')) {
              throw err;
            }
          }
        }
        deleteDoc(tenantDoc('products', id)).catch((e) => console.warn('Offline write deferred or failed:', e));
      },

      decrementStockOptimistic: (id, qty) => {
        set((state) => ({
          products: state.products.map((p) =>
            p.id === id ? { ...p, stock: Number(((p.stock || 0) - qty).toFixed(4)) } : p,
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
  pricingMode?: SellingMode;
  minWholesaleQty?: number | null;
  materialsConsumed?: { inventoryItemId: string; quantityPerUnit: number; name: string }[];
}

export interface HeldCart {
  id: string;
  name: string;
  items: CartItem[];
  globalDiscount: number;
  sellingMode?: SellingMode;
  timestamp: number;
}

interface CartState {
  items: CartItem[];
  globalDiscount: number;
  sellingMode: SellingMode;
  heldCarts: HeldCart[];
  addItem: (item: CartItem) => { ok: boolean; error?: string };
  updateQuantity: (id: string, quantity: number) => { ok: boolean; error?: string };
  updateItemDiscount: (id: string, discount: number) => void;
  removeItem: (id: string) => void;
  setGlobalDiscount: (discount: number) => void;
  setSellingMode: (mode: SellingMode) => void;
  replaceCartForMode: (items: CartItem[], mode: SellingMode, globalDiscount?: number) => void;
  clearCart: () => void;
  getSubtotal: () => number;
  getTotal: () => number;
  holdCart: (userId: string, name: string) => void;
  restoreCart: (userId: string, id: string) => { ok: boolean; error?: string };
  removeHeldCart: (userId: string, id: string) => void;
  loadHeldCarts: (userId: string) => void;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      globalDiscount: 0,
      sellingMode: 'RETAIL' as SellingMode,
      heldCarts: [],

      addItem: (newItem: CartItem) => {
        const state = get();
        const existing = state.items.find((i: CartItem) => i.id === newItem.id);
        const addQty = Math.max(1, Math.floor(Number(newItem.quantity) || 1));
        const nextItems = existing
          ? state.items.map((i: CartItem) =>
              i.id === newItem.id ? { ...i, quantity: i.quantity + addQty } : i,
            )
          : [...state.items, { ...newItem, quantity: addQty, discount: 0 }];

        const check = validateCartStock(nextItems, useProductStore.getState().products);
        if (!check.ok) {
          return { ok: false, error: check.error };
        }
        set({ items: nextItems });
        setActiveCartItemCount(nextItems.length);
        return { ok: true };
      },

      updateQuantity: (id: string, quantity: number) => {
        const cleanQty = Math.max(1, Math.floor(Number(quantity) || 1));
        const state = get();
        const existing = state.items.find((i: CartItem) => i.id === id);
        if (!existing) return { ok: false, error: 'Item not found in cart.' };

        const nextItems = state.items.map((i: CartItem) =>
          i.id === id ? { ...i, quantity: cleanQty } : i,
        );
        // Always allow decreasing an over-stock item so cashiers can bring it back within stock
        if (cleanQty >= existing.quantity) {
          const check = validateCartStock(nextItems, useProductStore.getState().products);
          if (!check.ok) {
            return { ok: false, error: check.error };
          }
        }
        set({ items: nextItems });
        setActiveCartItemCount(nextItems.length);
        return { ok: true };
      },

      updateItemDiscount: (id: string, discount: number) => set((state: CartState) => ({
        items: state.items.map((i: CartItem) => (i.id === id ? { ...i, discount: Math.max(0, discount) } : i)),
      })),

      removeItem: (id: string) => set((state: CartState) => {
        const nextItems = state.items.filter((i: CartItem) => i.id !== id);
        setActiveCartItemCount(nextItems.length);
        return { items: nextItems };
      }),

      setGlobalDiscount: (discount: number) => set({ globalDiscount: Math.max(0, discount) }),

      setSellingMode: (sellingMode: SellingMode) => set({ sellingMode }),

      replaceCartForMode: (items: CartItem[], sellingMode: SellingMode, globalDiscount?: number) => {
        set((state) => ({
          items,
          sellingMode,
          globalDiscount: globalDiscount !== undefined ? Math.max(0, globalDiscount) : state.globalDiscount,
        }));
        setActiveCartItemCount(items.length);
      },

      clearCart: () => {
        setActiveCartItemCount(0);
        set({ items: [], globalDiscount: 0 });
      },

      getSubtotal: () => {
        return get().items.reduce((sum: number, item: CartItem) => sum + item.unitPrice * item.quantity - item.discount, 0);
      },

      getTotal: () => {
        const subtotal = get().getSubtotal();
        return Math.max(0, subtotal - get().globalDiscount);
      },

      holdCart: async (userId: string, name: string) => {
        const { items, globalDiscount, sellingMode, clearCart } = get();
        if (items.length === 0) return;

        const newHeldCart = {
          id: Date.now().toString(),
          name: name || `Cart ${get().heldCarts.length + 1}`,
          items: [...items],
          globalDiscount,
          sellingMode,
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

      restoreCart: (userId: string, id: string) => {
        const { heldCarts } = get();
        const cartToRestore = heldCarts.find((c) => c.id === id);
        if (!cartToRestore) return { ok: false, error: 'Held cart not found.' };

        const check = validateCartStock(cartToRestore.items, useProductStore.getState().products);
        if (!check.ok) {
          return { ok: false, error: check.error };
        }

        set(() => ({
          items: cartToRestore.items,
          globalDiscount: cartToRestore.globalDiscount,
          sellingMode: cartToRestore.sellingMode === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
        }));
        setActiveCartItemCount(cartToRestore.items.length);

        try {
          deleteDoc(doc(db, tenantDocPath('users', userId), 'heldCarts', id))
            .catch((e) => console.warn('Offline write deferred or failed:', e));
        } catch (error) {
          console.error('Failed to remove restored cart from Firestore', error);
        }
        return { ok: true };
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
          const rawUnsub = safeOnSnapshot(collection(db, tenantDocPath('users', userId), 'heldCarts'), (snapshot) => {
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
      partialize: (state) => ({ items: state.items, globalDiscount: state.globalDiscount, sellingMode: state.sellingMode }),
      onRehydrateStorage: () => (state) => {
        setActiveCartItemCount(state?.items?.length || 0);
      },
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
  useCartStore.setState({ items: [], globalDiscount: 0, sellingMode: 'RETAIL', heldCarts: [] });
  if (nextTenantId) {
    void useProductStore.persist.rehydrate();
    void useCartStore.persist.rehydrate();
  }
});
