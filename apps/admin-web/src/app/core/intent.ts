/** What the visitor chose on the start page; it survives sign-in and shop setup in this browser tab. */
export type AccountIntent = 'demo' | 'paid';

const KEY = 'wso.intent';

export function rememberIntent(intent: AccountIntent): void {
  try {
    sessionStorage.setItem(KEY, intent);
  } catch {
    // Private browsing without storage: the person simply lands on the dashboard.
  }
}

/** Read the choice once; it is cleared so a later visit starts fresh. */
export function takeIntent(): AccountIntent | null {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return value === 'paid' || value === 'demo' ? value : null;
  } catch {
    return null;
  }
}

/** Where a signed-in person with a shop goes next: the plan page if they asked for a paid plan, otherwise the dashboard. */
export function afterEntryUrl(): string {
  return takeIntent() === 'paid' ? '/app/subscription' : '/app';
}
