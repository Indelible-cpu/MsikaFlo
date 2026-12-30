import type { CartItem, Product } from '../store/cartStore.ts';
import {
  getMinWholesaleQty,
  getProductPriceForMode,
  getProductValuationUnitPrice,
  isProductRetailAvailable,
  isProductWholesaleAvailable,
  normalizeSellingMode,
  previewModeSwitch,
  validateCartForSellingMode,
} from './wholesaleUtils.ts';

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

const legacyRetailOnly: Product = {
  id: 'p_legacy',
  name: 'Legacy Sugar 1kg',
  sku: 'SUG-1',
  category: 'General',
  costPrice: 1200,
  sellingPrice: 1500,
  stock: 50,
  reorderLevel: 5,
  isService: false,
  unit: 'pcs',
};

const dualProduct: Product = {
  id: 'p_oil',
  name: 'Cooking Oil 1L',
  sku: 'OIL-1L',
  category: 'General',
  costPrice: 3500,
  sellingPrice: 5000,
  retailAvailable: true,
  wholesaleAvailable: true,
  wholesalePrice: 4500,
  minWholesaleQty: 12,
  stock: 100,
  reorderLevel: 10,
  isService: false,
  unit: 'pcs',
};

const wholesaleOnlyProduct: Product = {
  id: 'p_carton',
  name: 'Soap Carton (24pcs)',
  sku: 'SOAP-CTN',
  category: 'General',
  costPrice: 18000,
  sellingPrice: 0,
  retailAvailable: false,
  wholesaleAvailable: true,
  wholesalePrice: 22000,
  minWholesaleQty: null, // No minimum restriction
  stock: 20,
  reorderLevel: 2,
  isService: false,
  unit: 'box',
};

const serviceItem: Product = {
  id: 'svc_print',
  name: 'Color Printing',
  sku: 'SVC-PRT',
  category: 'Services',
  costPrice: 100,
  sellingPrice: 500,
  stock: 0,
  reorderLevel: 0,
  isService: true,
  unit: 'page',
};

const products: Product[] = [legacyRetailOnly, dualProduct, wholesaleOnlyProduct, serviceItem];

// 1. Backward compatibility & normalization
assertEqual(normalizeSellingMode(undefined), 'RETAIL', 'Missing sellingMode must default to RETAIL');
assertEqual(normalizeSellingMode('wholesale'), 'WHOLESALE', 'Lowercase wholesale normalizes cleanly');
assertEqual(isProductRetailAvailable(legacyRetailOnly), true, 'Legacy product without retailAvailable must default to retail available');
assertEqual(isProductWholesaleAvailable(legacyRetailOnly), false, 'Legacy product without wholesaleAvailable must not be wholesale available');

// 2. Retail-only, Wholesale-only, Both pricing resolution
assertEqual(getProductPriceForMode(dualProduct, 'RETAIL'), 5000, 'Dual product retail price');
assertEqual(getProductPriceForMode(dualProduct, 'WHOLESALE'), 4500, 'Dual product wholesale price');
assertEqual(getProductPriceForMode(legacyRetailOnly, 'WHOLESALE'), null, 'Retail-only product must return null in wholesale mode');
assertEqual(getProductPriceForMode(wholesaleOnlyProduct, 'RETAIL'), null, 'Wholesale-only product must return null in retail mode');
assertEqual(getProductPriceForMode(wholesaleOnlyProduct, 'WHOLESALE'), 22000, 'Wholesale-only product wholesale price');
assertEqual(getProductPriceForMode(serviceItem, 'WHOLESALE'), null, 'Services are strictly Retail-only');

// 3. Valuation fallback for wholesale-only products
assertEqual(getProductValuationUnitPrice(wholesaleOnlyProduct), 22000, 'Wholesale-only product should value at wholesalePrice');
assertEqual(getProductValuationUnitPrice(dualProduct), 5000, 'Dual product should value at retail sellingPrice');

// 4. Minimum wholesale quantity enforcement
assertEqual(getMinWholesaleQty(dualProduct), 12, 'Dual product min wholesale qty is 12');
assertEqual(getMinWholesaleQty(wholesaleOnlyProduct), 1, 'Null minWholesaleQty means no minimum (1)');

const makeCartItem = (p: Product, qty: number, unitPrice?: number): CartItem => ({
  id: p.id,
  name: p.name,
  sku: p.sku,
  unitPrice: unitPrice ?? p.sellingPrice,
  quantity: qty,
  discount: 0,
  isService: p.isService,
});

// Disabled wholesale check
assertEqual(
  validateCartForSellingMode([makeCartItem(dualProduct, 12, 4500)], products, 'WHOLESALE', false).ok,
  false,
  'Wholesale cart must be rejected when wholesaleEnabled is false',
);

// Below minimum wholesale qty check
assertEqual(
  validateCartForSellingMode([makeCartItem(dualProduct, 5, 4500)], products, 'WHOLESALE', true).ok,
  false,
  'Qty 5 < min 12 must fail wholesale validation',
);

// Qualifying wholesale qty + wholesale-only without min restriction
assertEqual(
  validateCartForSellingMode(
    [makeCartItem(dualProduct, 12, 4500), makeCartItem(wholesaleOnlyProduct, 1, 22000)],
    products,
    'WHOLESALE',
    true,
  ).ok,
  true,
  'Qualifying dual product (12) + unrestricted wholesale-only product (1) should pass',
);

// Retail-only product rejected in wholesale
assertEqual(
  validateCartForSellingMode([makeCartItem(legacyRetailOnly, 20, 1500)], products, 'WHOLESALE', true).ok,
  false,
  'Retail-only product must be rejected in wholesale mode',
);

// Service rejected in wholesale
assertEqual(
  validateCartForSellingMode([makeCartItem(serviceItem, 5, 500)], products, 'WHOLESALE', true).ok,
  false,
  'Service item must be rejected in wholesale mode',
);

// Wholesale-only product rejected in retail
assertEqual(
  validateCartForSellingMode([makeCartItem(wholesaleOnlyProduct, 2, 0)], products, 'RETAIL', true).ok,
  false,
  'Wholesale-only product must be rejected in retail mode',
);

// 5. Mode switching recalculation
const retailCart: CartItem[] = [
  makeCartItem(dualProduct, 10, 5000),
  makeCartItem(legacyRetailOnly, 2, 1500),
  makeCartItem(serviceItem, 1, 500),
];
const switchPreview = previewModeSwitch(retailCart, products, 'WHOLESALE', 0);
assertEqual(switchPreview.eligibleItems.length, 1, 'Only dualProduct is wholesale-eligible');
assertEqual(switchPreview.eligibleItems[0].unitPrice, 4500, 'Dual product price recalculated to 4500');
assertEqual(switchPreview.ineligibleItems.length, 2, 'Retail-only product and service flagged as ineligible');
assertEqual(switchPreview.belowMinQtyItems.length, 1, 'Dual product qty 10 < 12 flagged in switch preview');
assertEqual(switchPreview.nextTotalAllCompatible, 45000, 'Recalculated total = 10 * 4500');

console.log('ALL WHOLESALE & DUAL PRICING UNIT TESTS PASSED (20/20)');
