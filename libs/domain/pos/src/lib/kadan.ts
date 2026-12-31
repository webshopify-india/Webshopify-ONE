import type { Person } from './shift';

/**
 * Kadan at a counter (ADR-035). The cloud says what each customer owes; what this counter has added since is added here,
 * so that the figure is right without a line too, as far as this counter can know.
 */
export interface KadanCustomer {
  id: string;
  name: string;
  nameTa: string | null;
  phone: string | null;
  address: string | null;
  gstin?: string | null;
  /** The most they may owe; null: the shop has set none. */
  limitPaise: number | null;
  /** As the cloud last said it. */
  balancePaise: number;
}

/** The customer of a bill as the bill keeps them, with what was owed after it. */
export interface BillCustomer {
  id: string;
  name: string;
  nameTa: string | null;
  owedPaise: number;
}

/** Money a customer paid on their account. */
export interface KadanReceipt {
  id: string;
  number: string;
  type: 'R';
  billDate: string;
  createdAt: string;
  customer: BillCustomer;
  amountPaise: number;
  mode: 'cash' | 'upi' | 'card';
}

/** Someone the counter wrote down for the first time. */
export interface NewCustomer {
  /** Of the message; the customer has an id of their own. */
  id: string;
  createdAt: string;
  customer: Omit<KadanCustomer, 'balancePaise'>;
  by?: Person | null;
}

export type KadanProblem = 'CUSTOMER' | 'KADAN_LIMIT';

/** Is more owed after this than the shop allows? Whoever owes less than before is never over. */
export const overLimit = (limitPaise: number | null, owedPaise: number, addPaise: number): boolean => limitPaise !== null && addPaise > 0 && owedPaise + addPaise > limitPaise;

const plain = (s: string) => s.normalize('NFC').toLowerCase();

/** Those whose name has the text in it, at the start of a word first, or whose number has these digits. */
export function findCustomers<T extends Pick<KadanCustomer, 'name' | 'nameTa' | 'phone'>>(all: readonly T[], text: string, most: number): T[] {
  const wanted = plain(text.trim());
  if (!wanted) return all.slice(0, most);
  const digits = /^[\d\s+-]+$/.test(wanted) ? wanted.replace(/^\+91/, '').replace(/\D/g, '') : '';
  const place = (c: T): number => {
    const names = [c.name, c.nameTa ?? ''].map(plain);
    if (names.some((n) => n.startsWith(wanted))) return 0;
    if (names.some((n) => n.includes(` ${wanted}`))) return 1;
    if (digits && c.phone?.includes(digits)) return 2;
    return names.some((n) => n.includes(wanted)) ? 3 : 4;
  };
  return all.map((c) => ({ c, p: place(c) })).filter((x) => x.p < 4).sort((a, b) => a.p - b.p).slice(0, most).map((x) => x.c);
}
