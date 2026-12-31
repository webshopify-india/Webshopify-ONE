import type { CounterCustomers } from '@webshopify-one/contracts';
import { findCustomers, type KadanCustomer } from '@webshopify-one/pos';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import type { Vault } from './account';

interface Kept {
  bookmark: string | null;
  customers: KadanCustomer[];
}

/**
 * The shop's customers on this counter (ADR-035): names, numbers and what they owe, in one file that is of no use on
 * another PC or to another person (Security-Architecture §8). Read once, kept in memory, written whole after a change.
 */
export class Customers {
  private kept: Kept = { bookmark: null, customers: [] };

  constructor(
    private readonly file: string,
    private readonly vault: Vault | null,
    /** What this counter wrote on accounts that the cloud's figures do not have yet. */
    private readonly own: () => Map<string, number>,
    /** Whom this counter wrote down and the cloud has not taken yet. */
    private readonly fresh: () => Array<Omit<KadanCustomer, 'balancePaise'>>,
  ) {
    if (!vault || !existsSync(file)) return;
    try {
      this.kept = JSON.parse(vault.open(readFileSync(file, 'utf8'))) as Kept;
    } catch (error) {
      // Damaged or of another PC: the cloud gives all of it again.
      console.error(String(error));
    }
  }

  get bookmark(): string | null {
    return this.kept.bookmark;
  }

  private all(): KadanCustomer[] {
    const known = new Set(this.kept.customers.map((c) => c.id));
    const own = this.own();
    return [...this.fresh().filter((c) => !known.has(c.id)).map((c) => ({ ...c, balancePaise: 0 })), ...this.kept.customers].map((c) => ({ ...c, balancePaise: c.balancePaise + (own.get(c.id) ?? 0) }));
  }

  find(text: string, most: number): KadanCustomer[] {
    return findCustomers(this.all(), text, most);
  }

  byId(id: string): KadanCustomer | null {
    return this.all().find((c) => c.id === id) ?? null;
  }

  byPhone(phone: string): KadanCustomer | null {
    return this.all().find((c) => c.phone === phone) ?? null;
  }

  byGstin(gstin: string): KadanCustomer | null {
    return this.all().find((c) => c.gstin === gstin) ?? null;
  }

  count(): number {
    return this.all().length;
  }

  /** Everything read from the cloud, from the first page to the last. */
  apply(pages: readonly CounterCustomers[]): void {
    const changed = new Map(pages.flatMap((p) => p.customers).map((c) => [c.id, c]));
    const gone = new Set(pages.flatMap((p) => p.gone));
    const before = pages[0].whole ? [] : this.kept.customers.filter((c) => !changed.has(c.id) && !gone.has(c.id));
    // The first page's bookmark: what changed while the others were on their way comes with the next reading.
    const next = { bookmark: pages[0].bookmark, customers: [...before, ...changed.values()].sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)) };
    if (changed.size > 0 || gone.size > 0 || pages[0].whole || !existsSync(this.file)) this.write(next);
    this.kept = next;
  }

  private write(kept: Kept): void {
    if (!this.vault) return;
    const beside = `${this.file}.new`;
    const out = openSync(beside, 'w', 0o600);
    try {
      writeSync(out, this.vault.seal(JSON.stringify(kept)));
      fsyncSync(out);
    } finally {
      closeSync(out);
    }
    renameSync(beside, this.file);
  }
}
