import {
  validateCartStock,
  getRemainingStockForProduct,
  getMaxAllowedQuantityForCartItem,
  canIncrementCartItem,
} from './stockValidation.ts';

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

const products = [
  { id: 'p5', name: 'Notebook A5', sku: 'NB-5', category: 'Stationery', costPrice: 500, sellingPrice: 1000, stock: 5, reorderLevel: 2, isService: false, unit: 'pcs' },
  { id: 'p0', name: 'Stapler', sku: 'ST-0', category: 'Office', costPrice: 1000, sellingPrice: 2000, stock: 0, reorderLevel: 1, isService: false, unit: 'pcs' },
  { id: 'pNeg', name: 'Legacy Negative Item', sku: 'LN-1', category: 'Office', costPrice: 100, sellingPrice: 200, stock: -2, reorderLevel: 1, isService: false, unit: 'pcs' },
  { id: 'svc1', name: 'Binding Service', sku: 'SVC-1', category: 'Services', costPrice: 0, sellingPrice: 500, stock: 0, reorderLevel: 0, isService: true, unit: 'job' },
];

const mkItem = (id: string, quantity: number, isService = false, materialsConsumed?: any[]) => ({
  id, name: id, sku: id, unitPrice: 100, quantity, discount: 0, isService, materialsConsumed,
});

// Core stock boundary matrix from audit spec
assertEqual(validateCartStock([mkItem('p5', 5)], products).ok, true, 'Available 5, requested 5 should Allow');
assertEqual(validateCartStock([mkItem('p5', 4)], products).ok, true, 'Available 5, requested 4 should Allow');
assertEqual(validateCartStock([mkItem('p5', 6)], products).ok, false, 'Available 5, requested 6 should Reject');
assertEqual(validateCartStock([mkItem('p5', 10)], products).ok, false, 'Available 5, requested 10 should Reject');
assertEqual(validateCartStock([mkItem('p0', 1)], products).ok, false, 'Available 0, requested 1 should Reject');
assertEqual(validateCartStock([mkItem('pNeg', 1)], products).ok, false, 'Negative stock should Reject');
assertEqual(validateCartStock([mkItem('svc1', 20, true)], products).ok, true, 'Pure service without physical materials should Allow');

// Shared material + direct product cumulative check (2 Notebooks direct + 4 via stationery material = 6 > 5 -> Reject)
const mixed = [
  mkItem('p5', 2),
  mkItem('stationery_print', 2, true, [{ inventoryItemId: 'p5', quantityPerUnit: 2, name: 'Notebook A5' }]),
];
assertEqual(validateCartStock(mixed, products).ok, false, 'Combined direct + stationery material demand > 5 should Reject');
assertEqual(getRemainingStockForProduct(products[0], [mkItem('p5', 3)]), 2, 'Remaining stock helper mismatch');

// 5=5 and 7>5 increment/cap checks
const atExactStock = [mkItem('p5', 5)];
assertEqual(getMaxAllowedQuantityForCartItem(atExactStock[0], atExactStock, products), 5, 'Max allowed for stock 5 should be 5');
assertEqual(canIncrementCartItem(atExactStock[0], atExactStock, products), false, 'When 5=5, increment must be disabled');

const belowStock = [mkItem('p5', 4)];
assertEqual(canIncrementCartItem(belowStock[0], belowStock, products), true, 'When 4<5, increment should be allowed');

const overStock = [mkItem('p5', 7)];
assertEqual(canIncrementCartItem(overStock[0], overStock, products), false, 'When 7>5, increment must be disabled');
assertEqual(validateCartStock(overStock, products).ok, false, 'When 7>5, sale validation must reject');

// Shared material cap (1 direct p5 + 2 stationery services * 2 each = 5 total)
const exactShared = [
  mkItem('p5', 1),
  mkItem('stationery_print', 2, true, [{ inventoryItemId: 'p5', quantityPerUnit: 2, name: 'Notebook A5' }]),
];
assertEqual(validateCartStock(exactShared, products).ok, true, 'Exact 5=5 combined demand should Allow');
assertEqual(canIncrementCartItem(exactShared[0], exactShared, products), false, 'Direct item at combined 5=5 must not increment');
assertEqual(canIncrementCartItem(exactShared[1], exactShared, products), false, 'Stationery item at combined 5=5 must not increment');

console.log('ALL STOCK VALIDATION UNIT TESTS PASSED (16/16)');
