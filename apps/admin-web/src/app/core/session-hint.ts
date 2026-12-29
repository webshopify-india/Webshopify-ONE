import { Injectable, PLATFORM_ID, afterNextRender, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

const KEY = 'wso.signedIn';

/**
 * A hint, kept in the browser, that someone signed in here. The public pages
 * use it to offer "Open my shop" without calling the API for every visitor.
 * It grants nothing: the application still checks the session. It is read
 * after the first render so a prerendered page and the browser start alike.
 */
@Injectable({ providedIn: 'root' })
export class SessionHint {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly signedIn = signal(false);

  constructor() {
    afterNextRender(() => this.signedIn.set(localStorage.getItem(KEY) === '1'));
  }

  mark(signedIn: boolean): void {
    this.signedIn.set(signedIn);
    if (!this.browser) return;
    if (signedIn) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  }
}
