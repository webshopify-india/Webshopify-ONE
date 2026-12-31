import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import type { NavigationError } from '@angular/router';

/** The address that could not be opened: the line was lost, or the server did not answer. Without a word on it the page would stay empty. */
@Injectable({ providedIn: 'root' })
export class LostPage {
  readonly url = signal<string | null>(null);
  /** Signing out did not reach the server: the person is still signed in, and must know it on a shared computer. */
  readonly stillSignedIn = signal(false);
}

export function onNavigationError(e: NavigationError): void {
  if (isPlatformBrowser(inject(PLATFORM_ID))) inject(LostPage).url.set(e.url);
}
