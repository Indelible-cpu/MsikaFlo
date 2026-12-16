import {
  beginTransactionWork,
  endTransactionWork,
  isTransactionInFlight,
  setActiveCartItemCount,
  setFormDirty,
  isInteractiveWorkBusy,
  onIdleForUpdate,
} from './appSessionGuard.ts';

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

assertEqual(isInteractiveWorkBusy(), false, 'Initially idle');

let idleFired = 0;
const unsub = onIdleForUpdate(() => {
  idleFired += 1;
});

beginTransactionWork();
assertEqual(isTransactionInFlight(), true, 'Transaction in flight');
assertEqual(isInteractiveWorkBusy(), true, 'Busy during transaction');

setActiveCartItemCount(2);
setFormDirty('settings', true);

endTransactionWork();
assertEqual(isTransactionInFlight(), false, 'Transaction finished');
assertEqual(isInteractiveWorkBusy(), true, 'Still busy due to cart and dirty form');
assertEqual(idleFired, 0, 'Idle listener must not fire while cart/form busy');

setActiveCartItemCount(0);
assertEqual(isInteractiveWorkBusy(), true, 'Still busy due to dirty form');
assertEqual(idleFired, 0, 'Idle listener still deferred');

setFormDirty('settings', false);
assertEqual(isInteractiveWorkBusy(), false, 'Idle after all tasks finish');
assertEqual(idleFired, 1, 'Idle listener fires once completely idle');

unsub();
console.log('ALL APP SESSION GUARD UNIT TESTS PASSED (6/6)');
