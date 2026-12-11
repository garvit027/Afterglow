const activeHoldKey = 'afterglow.activePaymentHold';

export function activePaymentHold(userId: string) {
  try {
    const raw = sessionStorage.getItem(activeHoldKey);
    const saved = raw && JSON.parse(raw);
    return saved?.userId === userId && typeof saved.id === 'string' ? saved.id as string : undefined;
  } catch {
    return undefined;
  }
}

export function rememberPaymentHold(userId: string, id: string) {
  try {
    sessionStorage.setItem(activeHoldKey, JSON.stringify({ userId, id }));
  } catch {
    // The checkout still works when browser storage is unavailable.
  }
}

export function forgetPaymentHold(userId: string, id: string) {
  if (activePaymentHold(userId) !== id) return;
  try { sessionStorage.removeItem(activeHoldKey); } catch {
    // The next status lookup can still reconcile the hold.
  }
}
