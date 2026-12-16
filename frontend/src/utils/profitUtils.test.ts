import { calcSaleProfit, calcDailyRealizedProfit, isSalaryAdvanceExpense } from './profitUtils.ts';
import type { SaleRecord, Expense } from '../store/dataStore.ts';

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

// 1. Gross sale profit calculation
assertEqual(
  calcSaleProfit({
    items: [
      { quantity: 2, unitPrice: 1500, costPrice: 900 },
      { quantity: 1, unitPrice: 500, costPrice: 200 },
    ],
    discount: 100,
  }),
  1400,
  'calcSaleProfit should compute revenue - cost - discount',
);

// 2. Salary advance classification excludes normal salary settlements
assertEqual(
  isSalaryAdvanceExpense({ title: 'Salary Advance: John Banda', category: 'Salary / Advance Pay' }),
  true,
  'Explicit salary advance should be classified as advance',
);
assertEqual(
  isSalaryAdvanceExpense({ title: 'Salary Payment: John Banda', category: 'Salary / Advance Pay' }),
  false,
  'Net salary settlement must not be misclassified as advance',
);

// 3. Daily realized financial reconciliation across cash, MoMo, credit initial deposit, repayments, and void exclusions
const sales: SaleRecord[] = [
  {
    id: 's1',
    invoiceNumber: 'INV-1',
    date: '2026-12-15',
    time: '09:00',
    cashier: 'Alice',
    items: [{ name: 'Paper', quantity: 2, unitPrice: 5000, costPrice: 3000 }],
    subtotal: 10000,
    discount: 0,
    taxAmount: 0,
    total: 10000,
    paymentMethod: 'CASH',
    amountPaid: 10000,
    status: 'completed',
    syncStatus: 'synced',
  },
  {
    id: 's2',
    invoiceNumber: 'INV-2',
    date: '2026-12-15',
    time: '10:00',
    cashier: 'Alice',
    items: [{ name: 'Toner', quantity: 1, unitPrice: 20000, costPrice: 12000 }],
    subtotal: 20000,
    discount: 0,
    taxAmount: 0,
    total: 20000,
    paymentMethod: 'CREDIT',
    amountPaid: 5000, // 5,000 initial deposit -> realized profit margin 40% => 2,000 realized profit; 15,000 unpaid credit
    isCredit: true,
    status: 'completed',
    syncStatus: 'synced',
  },
  {
    id: 's3_older_credit_repaid_today',
    invoiceNumber: 'INV-0',
    date: '2026-12-01',
    time: '12:00',
    cashier: 'Alice',
    items: [{ name: 'Printer', quantity: 1, unitPrice: 10000, costPrice: 5000 }], // 50% margin
    subtotal: 10000,
    discount: 0,
    taxAmount: 0,
    total: 10000,
    paymentMethod: 'CREDIT',
    amountPaid: 0,
    isCredit: true,
    repayments: [
      { amount: 4000, method: 'MOMO_AIRTEL', date: '2026-12-15T14:00:00.000Z', cashier: 'Alice' },
    ],
    status: 'completed',
    syncStatus: 'synced',
  },
  {
    id: 's4_voided',
    invoiceNumber: 'INV-4',
    date: '2026-12-15',
    time: '11:00',
    cashier: 'Alice',
    items: [{ name: 'Paper', quantity: 5, unitPrice: 5000, costPrice: 3000 }],
    subtotal: 25000,
    discount: 0,
    taxAmount: 0,
    total: 25000,
    paymentMethod: 'CASH',
    amountPaid: 25000,
    status: 'voided',
    syncStatus: 'synced',
  },
];

const expenses: Expense[] = [
  { id: 'e1', date: '2026-12-15', category: 'Utilities', description: 'Electricity', loggedBy: 'Admin', amount: 1500 },
  { id: 'e2_deleted', date: '2026-12-15', category: 'Misc', description: 'Deleted', loggedBy: 'Admin', amount: 9000, isDeleted: true },
  { id: 'e3_adv', date: '2026-12-15', category: 'Salary / Advance Pay', title: 'Salary Advance: Staff', description: 'Advance', loggedBy: 'Admin', amount: 3000, isSalaryAdvance: true },
];

const report = calcDailyRealizedProfit('2026-12-15', sales, expenses, 10, true);
assertEqual(report.cashRevenue, 15000, 'Cash revenue = 10,000 direct + 5,000 credit initial deposit');
assertEqual(report.transferRevenue, 4000, 'Transfer revenue = 4,000 MoMo credit repayment');
assertEqual(report.totalRealizedRevenue, 19000, 'Total realized revenue mismatch');
assertEqual(report.newCreditIssued, 15000, 'Uncollected credit issued today = 15,000');
// Realized gross profit: 4,000 (s1) + 2,000 (s2 initial 5000 * 0.4) + 2,000 (s3 repayment 4000 * 0.5) = 8,000
assertEqual(report.realizedGrossProfit, 8000, 'Realized gross profit mismatch');
// Operating expenses: 1,500 (excludes deleted 9,000 and advance 3,000)
assertEqual(report.totalExpenses, 1500, 'Operating expenses must exclude soft-deleted & advances');
assertEqual(report.salaryAdvancesPaid, 3000, 'Salary advances paid tracked separately');
assertEqual(report.realizedNetProfit, 6500, 'Realized net profit = 8,000 - 1,500');
assertEqual(report.dailySavingsTarget, 650, 'Daily savings target = 10% of 6,500');
assertEqual(report.completedSalesCount, 2, 'Voided sale excluded from today completed sales count');
assertEqual(report.repaymentsCount, 1, 'Repayments count mismatch');

console.log('ALL PROFIT & ACCOUNTING UNIT TESTS PASSED (14/14)');
