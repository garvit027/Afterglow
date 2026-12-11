import type { CatalogView } from './catalogModes';
import { kindForView } from './catalogModes';

export type View = CatalogView | 'bookings' | 'manage';
export interface SignInIntent {
  view: View;
  eventCode?: string;
  eventName?: string;
}

const intentKey = 'afterglow.oauthIntent';
const maxIntentAge = 20 * 60 * 1000;

export function knownView(value: unknown): value is View {
  return typeof value === 'string' && (kindForView(value) !== undefined || value === 'bookings' || value === 'manage');
}

export function readView(): View {
  const fragment = window.location.hash.slice(1);
  return knownView(fragment) ? fragment : 'discover';
}

export function oauthCallback() {
  const [path, query] = window.location.hash.slice(1).split('?');
  if (path !== 'oauth') return null;
  return { error: new URLSearchParams(query).get('error') };
}

export function storeSignInIntent(intent: SignInIntent) {
  try {
    sessionStorage.setItem(intentKey, JSON.stringify({ ...intent, createdAt: Date.now() }));
  } catch {
    // The OAuth exchange still works if browser storage is unavailable.
  }
}

export function takeSignInIntent(): SignInIntent {
  try {
    const raw = sessionStorage.getItem(intentKey);
    sessionStorage.removeItem(intentKey);
    const intent = raw && JSON.parse(raw);
    if (intent && knownView(intent.view) && Date.now() - intent.createdAt < maxIntentAge) {
      return {
        view: intent.view,
        eventCode: typeof intent.eventCode === 'string' ? intent.eventCode : undefined,
        eventName: typeof intent.eventName === 'string' ? intent.eventName : undefined,
      };
    }
  } catch {
    // With no usable intent, return to discovery.
  }
  return { view: 'discover' };
}

export function oauthErrorMessage(error: string | null) {
  switch (error) {
    case 'cancelled':
      return 'Google sign-in was cancelled. You can try again or sign in with email.';
    case 'account_exists':
      return 'An account already uses this email. Sign in with your original method.';
    default:
      return 'Google sign-in could not be completed. Please try again.';
  }
}
