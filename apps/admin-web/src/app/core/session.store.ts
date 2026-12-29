import { Injectable, computed, inject, signal } from '@angular/core';
import type { Lang } from '@webshopify-one/i18n';
import { ApiError, ApiService } from './api.service';
import { I18nService } from './i18n.service';
import { OrgContext } from './org-context';

export interface SessionUser {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  preferredLanguage: Lang | string;
}

export interface Membership {
  orgId: string;
  role: string;
  branchScope: string[];
  tradeName: string;
  tradeNameTa: string | null;
}

interface MeResponse {
  user: SessionUser;
  memberships: Membership[];
  selectedOrgId: string | null;
}

/** Signed-in state for the admin app: the person, their organisations and the selected one. */
@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly api = inject(ApiService);
  private readonly org = inject(OrgContext);
  private readonly i18n = inject(I18nService);

  readonly user = signal<SessionUser | null>(null);
  readonly memberships = signal<Membership[]>([]);
  readonly loaded = signal(false);
  readonly selectedOrgId = this.org.selectedOrgId;
  readonly selected = computed<Membership | null>(() => {
    const id = this.selectedOrgId();
    return this.memberships().find((m) => m.orgId === id) ?? null;
  });

  /** Load `/auth/me`; returns whether someone is signed in. Fixes the organisation selection if stale. */
  async load(): Promise<boolean> {
    try {
      const me = await this.api.get<MeResponse>('/auth/me');
      this.user.set(me.user);
      this.memberships.set(me.memberships);
      const current = this.org.selectedOrgId();
      if (!current || !me.memberships.some((m) => m.orgId === current)) {
        this.org.select(me.memberships[0]?.orgId ?? null);
      }
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        this.clear();
        return false;
      }
      throw error;
    } finally {
      this.loaded.set(true);
    }
  }

  select(orgId: string): void {
    if (this.memberships().some((m) => m.orgId === orgId)) this.org.select(orgId);
  }

  /** Display name of a membership in the current language. */
  nameOf(m: Membership): string {
    return this.i18n.lang() === 'ta' && m.tradeNameTa ? m.tradeNameTa : m.tradeName;
  }

  async signOut(): Promise<void> {
    try {
      await this.api.post('/auth/logout');
    } finally {
      this.clear();
    }
  }

  private clear(): void {
    this.user.set(null);
    this.memberships.set([]);
    this.org.select(null);
  }
}
