import type { CartItem, Product } from '../store/cartStore';

export type SellingMode = 'RETAIL' | 'WHOLESALE';

export interface WholesaleCartIssue {
  itemId: string;
  itemName: string;
  reason:
    | 'WHOLESALE_DISABLED'
    | 'SERVICE_RETAIL_ONLY'
    | 'NOT_WHOLESALE_ELIGIBLE'
    | 'NOT_RETAIL_ELIGIBLE'
    | 'BELOW_MIN_WHOLESALE_QTY';
  message: string;
  minQty?: number;
  currentQty?: number;
  canSwitchToRetail?: boolean;
}

export interface ModeValidationResult {
  ok: boolean;
  error?: string;
  issues: WholesaleCartIssue[];
}

export function normalizeSellingMode(mode: unknown): SellingMode {
  return String(mode || '').toUpperCase() === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';
}

export function isProductRetailAvailable(product: Pick<Product, 'isEquipment' | 'isService' | 'retailAvailable' | 'sellingPrice'>): boolean {
  if (product.isEquipment) return false;
  if (product.isService) return true;
  return product.retailAvailable !== false;
}

export function isProductWholesaleAvailable(
  product: Pick<Product, 'isEquipment' | 'isService' | 'wholesaleAvailable' | 'wholesalePrice'>,
): boolean {
  if (product.isEquipment || product.isService) return false;
  if (product.wholesaleAvailable !== true) return false;
  return typeof product.wholesalePrice === 'number' && Number.isFinite(product.wholesalePrice) && product.wholesalePrice >= 0;
}

export function getMinWholesaleQty(product: Pick<Product, 'minWholesaleQty'>): number {
  const raw = Number(product.minWholesaleQty);
  if (!Number.isFinite(raw) || raw <= 1) return 1;
  return Math.floor(raw);
}

export function hasMinWholesaleRestriction(product: Pick<Product, 'minWholesaleQty'>): boolean {
  return getMinWholesaleQty(product) > 1;
}

export function getProductPriceForMode(product: Product, mode: SellingMode): number | null {
  if (mode === 'WHOLESALE') {
    if (!isProductWholesaleAvailable(product)) return null;
    return Number(product.wholesalePrice);
  }
  if (!isProductRetailAvailable(product)) return null;
  return Number(product.sellingPrice) || 0;
}

export function getProductValuationUnitPrice(product: Product): number {
  if (isProductRetailAvailable(product)) {
    return Number(product.sellingPrice) || 0;
  }
  if (isProductWholesaleAvailable(product)) {
    return Number(product.wholesalePrice) || 0;
  }
  return Number(product.sellingPrice) || 0;
}

export function isCartItemServiceOrCustom(item: Pick<CartItem, 'id' | 'isService' | 'isOther'>): boolean {
  return Boolean(
    item.isService ||
      item.isOther ||
      item.id.startsWith('stationery_') ||
      item.id.startsWith('other_'),
  );
}

export function validateCartForSellingMode(
  items: CartItem[],
  products: Product[],
  mode: SellingMode,
  wholesaleEnabled: boolean,
): ModeValidationResult {
  const issues: WholesaleCartIssue[] = [];
  if (mode === 'WHOLESALE' && !wholesaleEnabled) {
    return {
      ok: false,
      error: 'Wholesale selling is currently disabled in Business Settings.',
      issues: [
        {
          itemId: '__mode__',
          itemName: 'Wholesale Mode',
          reason: 'WHOLESALE_DISABLED',
          message: 'Wholesale selling is disabled in Business Settings. Switch to Retail mode to continue.',
        },
      ],
    };
  }

  const productMap = new Map(products.map((p) => [p.id, p]));

  for (const item of items) {
    if (mode === 'WHOLESALE' && isCartItemServiceOrCustom(item)) {
      issues.push({
        itemId: item.id,
        itemName: item.name,
        reason: 'SERVICE_RETAIL_ONLY',
        message: `"${item.name}" is a service/custom item and is only available in Retail mode.`,
        canSwitchToRetail: true,
      });
      continue;
    }

    if (isCartItemServiceOrCustom(item)) continue;

    const product = productMap.get(item.id);
    if (!product) continue;

    if (mode === 'WHOLESALE') {
      if (!isProductWholesaleAvailable(product)) {
        issues.push({
          itemId: item.id,
          itemName: product.name,
          reason: 'NOT_WHOLESALE_ELIGIBLE',
          message: `"${product.name}" does not have wholesale pricing configured (Retail Only).`,
          canSwitchToRetail: isProductRetailAvailable(product),
        });
        continue;
      }

      const minQty = getMinWholesaleQty(product);
      if (item.quantity < minQty) {
        issues.push({
          itemId: item.id,
          itemName: product.name,
          reason: 'BELOW_MIN_WHOLESALE_QTY',
          message: `"${product.name}" requires at least ${minQty} ${product.unit || 'units'} for wholesale pricing (currently ${item.quantity}).`,
          minQty,
          currentQty: item.quantity,
          canSwitchToRetail: isProductRetailAvailable(product),
        });
      }
    } else {
      if (!isProductRetailAvailable(product)) {
        issues.push({
          itemId: item.id,
          itemName: product.name,
          reason: 'NOT_RETAIL_ELIGIBLE',
          message: `"${product.name}" is configured for Wholesale Only and cannot be sold at Retail.`,
          canSwitchToRetail: false,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    error: issues[0]?.message,
    issues,
  };
}

export interface ModeSwitchPreview {
  targetMode: SellingMode;
  eligibleItems: CartItem[];
  ineligibleItems: Array<{ item: CartItem; reason: string }>;
  belowMinQtyItems: Array<{ item: CartItem; minQty: number; availableStock: number; isService: boolean }>;
  priceChangedCount: number;
  currentTotal: number;
  nextTotalEligibleOnly: number;
  nextTotalAllCompatible: number;
}

export function previewModeSwitch(
  items: CartItem[],
  products: Product[],
  targetMode: SellingMode,
  globalDiscount = 0,
): ModeSwitchPreview {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const eligibleItems: CartItem[] = [];
  const ineligibleItems: Array<{ item: CartItem; reason: string }> = [];
  const belowMinQtyItems: Array<{ item: CartItem; minQty: number; availableStock: number; isService: boolean }> = [];
  let priceChangedCount = 0;

  for (const item of items) {
    if (isCartItemServiceOrCustom(item)) {
      if (targetMode === 'WHOLESALE') {
        ineligibleItems.push({
          item,
          reason: 'Services and custom items are Retail Only.',
        });
      } else {
        eligibleItems.push(item);
      }
      continue;
    }

    const product = productMap.get(item.id);
    if (!product) {
      eligibleItems.push(item);
      continue;
    }

    const targetPrice = getProductPriceForMode(product, targetMode);
    if (targetPrice === null) {
      ineligibleItems.push({
        item,
        reason:
          targetMode === 'WHOLESALE'
            ? 'No wholesale price configured (Retail Only).'
            : 'Configured as Wholesale Only.',
      });
      continue;
    }

    if (targetPrice !== item.unitPrice) {
      priceChangedCount += 1;
    }

    const updatedItem: CartItem = {
      ...item,
      unitPrice: targetPrice,
      pricingMode: targetMode,
      minWholesaleQty: targetMode === 'WHOLESALE' ? getMinWholesaleQty(product) : undefined,
    };

    if (targetMode === 'WHOLESALE') {
      const minQty = getMinWholesaleQty(product);
      if (updatedItem.quantity < minQty) {
        belowMinQtyItems.push({
          item: updatedItem,
          minQty,
          availableStock: Math.max(0, Number(product.stock) || 0),
          isService: !!product.isService,
        });
      }
    }

    eligibleItems.push(updatedItem);
  }

  const calcTotal = (list: CartItem[]) =>
    Math.max(
      0,
      list.reduce((sum, i) => sum + i.unitPrice * i.quantity - (i.discount || 0), 0) - globalDiscount,
    );

  return {
    targetMode,
    eligibleItems,
    ineligibleItems,
    belowMinQtyItems,
    priceChangedCount,
    currentTotal: calcTotal(items),
    nextTotalEligibleOnly: calcTotal(
      eligibleItems.filter((item) => !belowMinQtyItems.some((b) => b.item.id === item.id)),
    ),
    nextTotalAllCompatible: calcTotal(eligibleItems),
  };
}
