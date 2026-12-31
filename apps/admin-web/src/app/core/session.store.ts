import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { isLang, type Lang } from '@webshopify-one/i18n';
import type { AccountView } from './account.types';
import { ApiError, ApiService } from './api.service';
import { I18nService } from './i18n.service';
import { OrgContext } from './org-context';
import { LostPage } from './lost';
import { SessionHint } from './session-hint';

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
  defaultLanguage?: Lang | string;
}

interface MeResponse {
  user: SessionUser;
  memberships: Membership[];
  selectedOrgId: string | null;
}

/** Signed-in state for the application: the person, their organisations, the selected one and its plan. */
@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly api = inject(ApiService);
  private readonly org = inject(OrgContext);
  private readonly i18n = inject(I18nService);
  private readonly hint = inject(SessionHint);
  private readonly lost = inject(LostPage);

  readonly user = signal<SessionUser | null>(null);
  readonly memberships = signal<Membership[]>([]);
  readonly loaded = signal(false);
  readonly selectedOrgId = this.org.selectedOrgId;
  readonly selected = computed<Membership | null>(() => {
    const id = this.selectedOrgId();
    return this.memberships().find((m) => m.orgId === id) ?? null;
  });
  /** Whether cost prices are shown to this person: the API sends them to no one else (`catalogue.cost.view`). */
  readonly seesCost = computed(() => ['owner', 'manager', 'accountant'].includes(this.selected()?.role ?? ''));
  /** The selected organisation's plan and what the account may do right now (ADR-012). */
  readonly account = signal<AccountView | null>(null);

  constructor() {
    // The language chosen on this device becomes the account's preference, so another device starts the same way.
    effect(() => {
      const user = this.user();
      const choice = this.i18n.choice();
      if (!user || !choice || user.preferredLanguage === choice) return;
      untracked(() => void this.savePreferredLanguage(choice));
    });
  }

  /** Load `/auth/me`; returns whether someone is signed in. Fixes the organisation selection if stale. */
  async load(): Promise<boolean> {
    try {
      const me = await this.api.get<MeResponse>('/auth/me');
      // No choice on this device yet: start in the language the account prefers.
      if (!this.i18n.chosen() && isLang(me.user.preferredLanguage)) this.i18n.set(me.user.preferredLanguage);
      this.user.set(me.user);
      this.memberships.set(me.memberships);
      const current = this.org.selectedOrgId();
      if (!current || !me.memberships.some((m) => m.orgId === current)) {
        this.org.select(me.memberships[0]?.orgId ?? null);
      }
      this.hint.mark(true);
      await this.refreshAccount();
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
    if (!this.memberships().some((m) => m.orgId === orgId)) return;
    this.org.select(orgId);
    void this.refreshAccount();
  }

  /** Fetch the selected organisation's plan and state; called after loading, switching shops and paying. */
  async refreshAccount(): Promise<void> {
    if (!this.org.selectedOrgId()) {
      this.account.set(null);
      return;
    }
    try {
      this.account.set(await this.api.get<AccountView>('/subscription'));
    } catch {
      this.account.set(null);
    }
  }

  /** Display name of a membership in the current language. */
  nameOf(m: Membership): string {
    return this.i18n.lang() === 'ta' && m.tradeNameTa ? m.tradeNameTa : m.tradeName;
  }

  /** False: the server was not reached, and the person is still signed in. */
  async signOut(): Promise<boolean> {
    try {
      await this.api.post('/auth/logout');
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        this.lost.stillSignedIn.set(true);
        return false;
      }
    }
    this.lost.stillSignedIn.set(false);
    this.clear();
    return true;
  }

  private async savePreferredLanguage(lang: Lang): Promise<void> {
    try {
      const updated = await this.api.patch<SessionUser>('/auth/me', { preferredLanguage: lang });
      this.user.update((u) => (u ? { ...u, preferredLanguage: updated.preferredLanguage } : u));
    } catch {
      // The device keeps its choice; the account catches up on the next change.
    }
  }

  private clear(): void {
    this.user.set(null);
    this.memberships.set([]);
    this.account.set(null);
    this.org.select(null);
    this.hint.mark(false);
  }
}
