import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

const KEY = 'wso.selectedOrg';

/** The organisation selected for API calls; persisted in the browser. No dependencies, so the HTTP interceptor can read it. */
@Injectable({ providedIn: 'root' })
export class OrgContext {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly selectedOrgId = signal<string | null>(this.read());

  select(orgId: string | null): void {
    this.selectedOrgId.set(orgId);
    if (!this.browser) return;
    if (orgId) localStorage.setItem(KEY, orgId);
    else localStorage.removeItem(KEY);
  }

  private read(): string | null {
    if (!this.browser) return null;
    return localStorage.getItem(KEY);
  }
}
