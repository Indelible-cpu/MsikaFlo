import type { CartItem, Product } from '../store/cartStore';

export interface StockShortage {
  productId: string;
  name: string;
  available: number;
  requested: number;
}

export interface StockValidationResult {
  ok: boolean;
  error?: string;
  shortages: StockShortage[];
}

export function computeCartPhysicalDemand(items: CartItem[]): Map<string, number> {
  const demand = new Map<string, number>();

  const add = (productId: string, qty: number) => {
    const cleanId = String(productId || '').trim();
    if (!cleanId || cleanId.startsWith('other_') || cleanId.startsWith('stationery_')) return;
    if (!Number.isFinite(qty) || qty <= 0) return;
    demand.set(cleanId, (demand.get(cleanId) || 0) + qty);
  };

  for (const item of items) {
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) continue;

    if (item.materialsConsumed && item.materialsConsumed.length > 0) {
      for (const mat of item.materialsConsumed) {
        const perUnit = Number(mat.quantityPerUnit) || 0;
        add(mat.inventoryItemId, perUnit * qty);
      }
    } else if (!item.isService && !item.isOther) {
      add(item.id, qty);
    }
  }

  return demand;
}

export function validateCartStock(items: CartItem[], products: Product[]): StockValidationResult {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const demand = computeCartPhysicalDemand(items);
  const shortages: StockShortage[] = [];

  for (const [productId, requested] of demand.entries()) {
    const prod = productMap.get(productId);
    if (!prod) continue; // Offline custom/legacy item without product doc
    if (prod.isService) continue;

    const rawStock = Number(prod.stock) || 0;
    const available = Math.max(0, rawStock);
    if (rawStock <= 0 || requested > rawStock) {
      shortages.push({
        productId,
        name: prod.name,
        available,
        requested,
      });
    }
  }

  if (shortages.length > 0) {
    const first = shortages[0];
    return {
      ok: false,
      shortages,
      error: `Insufficient stock for "${first.name}". Available: ${first.available}, requested: ${first.requested}.`,
    };
  }

  return { ok: true, shortages: [] };
}

export function getInCartDemandForProduct(productId: string, items: CartItem[]): number {
  return computeCartPhysicalDemand(items).get(productId) || 0;
}

export function getRemainingStockForProduct(product: Product, items: CartItem[]): number {
  if (product.isService) return Number.POSITIVE_INFINITY;
  const available = Math.max(0, Number(product.stock) || 0);
  const used = getInCartDemandForProduct(product.id, items);
  return Math.max(0, available - used);
}

export function getMaxAllowedQuantityForCartItem(
  item: CartItem,
  allItems: CartItem[],
  products: Product[],
): number {
  if (item.isOther) return Number.POSITIVE_INFINITY;
  const productMap = new Map(products.map((p) => [p.id, p]));
  const otherItems = allItems.filter((i) => i.id !== item.id);

  if (item.materialsConsumed && item.materialsConsumed.length > 0) {
    let minAllowed = Number.POSITIVE_INFINITY;
    for (const mat of item.materialsConsumed) {
      const prod = productMap.get(mat.inventoryItemId);
      if (!prod || prod.isService) continue;
      const perUnit = Number(mat.quantityPerUnit) || 0;
      if (perUnit <= 0) continue;
      const available = Math.max(0, Number(prod.stock) || 0);
      const usedByOthers = getInCartDemandForProduct(prod.id, otherItems);
      const remaining = Math.max(0, available - usedByOthers);
      minAllowed = Math.min(minAllowed, Math.floor(remaining / perUnit));
    }
    return minAllowed;
  }

  if (item.isService) return Number.POSITIVE_INFINITY;

  const prod = productMap.get(item.id);
  if (!prod || prod.isService) return Number.POSITIVE_INFINITY;
  const available = Math.max(0, Number(prod.stock) || 0);
  const usedByOthers = getInCartDemandForProduct(prod.id, otherItems);
  return Math.max(0, Math.floor(available - usedByOthers));
}

export function canIncrementCartItem(
  item: CartItem,
  allItems: CartItem[],
  products: Product[],
): boolean {
  const maxAllowed = getMaxAllowedQuantityForCartItem(item, allItems, products);
  return (Number(item.quantity) || 0) < maxAllowed;
}
