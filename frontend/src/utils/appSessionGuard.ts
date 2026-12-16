// Coordinates active POS transactions, cart baskets, and dirty forms so
// PWA updates, chunk error reloads, and beforeunload guards behave safely.

type IdleListener = () => void;

let activeTransactions = 0;
let activeCartItems = 0;
const dirtyForms = new Set<string>();
const idleListeners = new Set<IdleListener>();

function notifyIfIdle() {
  if (!isInteractiveWorkBusy()) {
    for (const cb of Array.from(idleListeners)) {
      try {
        cb();
      } catch {
        // Ignore subscriber errors
      }
    }
  }
}

export function beginTransactionWork(): void {
  activeTransactions += 1;
}

export function endTransactionWork(): void {
  activeTransactions = Math.max(0, activeTransactions - 1);
  notifyIfIdle();
}

export function isTransactionInFlight(): boolean {
  return activeTransactions > 0;
}

export function setActiveCartItemCount(count: number): void {
  activeCartItems = Math.max(0, Number(count) || 0);
  notifyIfIdle();
}

export function setFormDirty(formId: string, dirty: boolean): void {
  if (dirty) {
    dirtyForms.add(formId);
  } else {
    dirtyForms.delete(formId);
  }
  notifyIfIdle();
}

export function hasDirtyForm(): boolean {
  return dirtyForms.size > 0;
}

export function isInteractiveWorkBusy(): boolean {
  return activeTransactions > 0 || activeCartItems > 0 || dirtyForms.size > 0;
}

export function onIdleForUpdate(listener: IdleListener): () => void {
  idleListeners.add(listener);
  return () => {
    idleListeners.delete(listener);
  };
}
