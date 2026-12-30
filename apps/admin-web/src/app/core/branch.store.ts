import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, effect, inject, signal, untracked } from '@angular/core';
import { ApiService } from './api.service';
import { I18nService } from './i18n.service';
import { OrgContext } from './org-context';

export interface BranchAddress {
  line1?: string;
  line2?: string;
  city?: string;
  pincode?: string;
}

/** A branch as the API describes it (`GET /branches`, ADR-019). */
export interface BranchView {
  id: string;
  code: string;
  name: string;
  nameTa: string | null;
  address: BranchAddress;
  stateCode: string;
  fssaiNumber: string | null;
  /** The letters that start this branch's bill numbers. */
  invoicePrefix: string;
  status: 'open' | 'closed';
  closedAt: string | null;
  /** Counters at this branch that are not deactivated. */
  counters: number;
  /** The branch made when the shop was set up. */
  first: boolean;
}

export interface BranchLimit {
  /** How many open branches the plan allows; null when it sets no limit. */
  allowed: number | null;
  open: number;
}

interface BranchesView {
  branches: BranchView[];
  /** Open branches in the whole shop: a number only, also for someone who works at one of them. */
  openInShop: number;
  limit: BranchLimit | null;
  can: { manage: boolean; edit: boolean };
}

const KEY = 'wso.branch.';

/**
 * The branches the signed-in person works at in the selected shop, and the one
 * they are working in on this device (ADR-019). Stock, expiry, counts, purchase
 * bills and counters are kept by branch: every screen about them reads the
 * working branch from here, and the API is told the branch in every call. A shop
 * with one branch never sees a choice.
 */
@Injectable({ providedIn: 'root' })
export class BranchStore {
  private readonly api = inject(ApiService);
  private readonly org = inject(OrgContext);
  private readonly i18n = inject(I18nService);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  /** Every branch the person works at, open or closed, the first one first. */
  readonly branches = signal<BranchView[]>([]);
  /** The plan's limit, for whoever may add a branch. */
  readonly limit = signal<BranchLimit | null>(null);
  readonly can = signal<{ manage: boolean; edit: boolean }>({ manage: false, edit: false });
  /** How many branches the shop has open, whether or not this person works at them: stock can move between branches only when there are two. */
  readonly openInShop = signal(0);
  readonly shopHasSeveral = computed(() => this.openInShop() > 1);
  /** True once the selected shop's branches have been read, or could not be. */
  readonly loaded = signal(false);
  private readonly chosen = signal<string | null>(null);

  readonly open = computed(() => this.branches().filter((b) => b.status === 'open'));
  /** The branch being worked in: the one chosen on this device while it is open, otherwise the first open one. */
  readonly current = computed<BranchView | null>(() => {
    const open = this.open();
    return open.find((b) => b.id === this.chosen()) ?? open[0] ?? null;
  });
  /** Its id alone: what a screen watches, so that reading the same branches again is not taken for a change. */
  readonly currentId = computed(() => this.current()?.id ?? null);
  /** More than one open branch: the top bar offers the choice and screens say which branch they are about. */
  readonly several = computed(() => this.open().length > 1);

  constructor() {
    // Another shop has other branches.
    effect(() => {
      const orgId = this.org.selectedOrgId();
      untracked(() => void this.load(orgId));
    });
  }

  /** Read the selected shop's branches. Screens wait for `loaded`. */
  async load(orgId: string | null = this.org.selectedOrgId()): Promise<void> {
    this.loaded.set(false);
    if (!orgId) {
      this.set({ branches: [], openInShop: 0, limit: null, can: { manage: false, edit: false } }, null);
      return;
    }
    await this.read(orgId);
  }

  /** Read them again after a branch was added, changed, closed or opened, without making screens wait. What is on screen stays if the reading fails. */
  async reload(): Promise<void> {
    const orgId = this.org.selectedOrgId();
    if (orgId) await this.read(orgId, true);
  }

  /** Work in another branch from now on; remembered on this device for this shop. */
  select(id: string): void {
    if (!this.open().some((b) => b.id === id)) return;
    this.chosen.set(id);
    const orgId = this.org.selectedOrgId();
    if (this.browser && orgId) localStorage.setItem(KEY + orgId, id);
  }

  /** A branch's name in the reader's language. */
  nameOf(b: { name: string; nameTa: string | null }): string {
    return this.i18n.lang() === 'ta' && b.nameTa ? b.nameTa : b.name;
  }

  private async read(orgId: string, keepOnFailure = false): Promise<void> {
    let view: BranchesView = { branches: [], openInShop: 0, limit: null, can: { manage: false, edit: false } };
    try {
      view = await this.api.get<BranchesView>('/branches');
    } catch {
      // Not signed in, or no connection: screens show nothing by branch and say why when they try.
      if (keepOnFailure) return;
    }
    // The answer of a shop that is no longer the selected one is dropped.
    if (this.org.selectedOrgId() !== orgId) return;
    this.set(view, this.browser ? localStorage.getItem(KEY + orgId) : null);
    this.loaded.set(true);
  }

  private set(view: BranchesView, chosen: string | null): void {
    this.branches.set(view.branches);
    this.openInShop.set(view.openInShop ?? 0);
    this.limit.set(view.limit);
    this.can.set(view.can);
    this.chosen.set(chosen);
  }
}

/**
 * Runs `work` once the working branch is known and again whenever it changes
 * (another branch chosen in the top bar, or another shop). Call it in a
 * constructor. A screen about one branch loads its data here and nowhere else,
 * so it can never show one branch under the name of another.
 */
export function whenBranchChanges(work: (branch: BranchView | null) => void): void {
  const store = inject(BranchStore);
  effect(() => {
    if (!store.loaded()) return;
    // The id, not the branch: every reading brings new objects, and only another branch is a change.
    const id = store.currentId();
    untracked(() => work(id ? store.current() : null));
  });
}
