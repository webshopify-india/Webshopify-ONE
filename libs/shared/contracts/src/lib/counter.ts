/** What passes between a billing counter and the cloud (ADR-026). Both sides are typed by this file. */

/** What the shop has to fill in before a counter may bill for it: a bill without these is not one (rules 46 and 49). */
export type CounterGap = 'ADDRESS' | 'GSTIN' | 'STATE' | 'COUNTER_CODE' | 'BRANCH_CLOSED';

/** Someone who may stand at this counter, with the slow hash of their PIN. */
export interface CounterPerson {
  /** Their membership in the shop. */
  id: string;
  name: string;
  role: 'owner' | 'manager' | 'cashier' | 'accountant' | 'staff';
  pin: string;
}

export interface CounterHello {
  terminalId: string;
  /** The parts of every bill number: branch and counter. */
  branchCode: string;
  counterCode: string;
  counterName: string;
  branchName: string;
  shop: {
    name: string;
    nameTa: string | null;
    address: string;
    state: string;
    stateCode: string;
    taxMode: 'regular' | 'composition' | 'unregistered';
    gstin: string | null;
    fssai: string | null;
  };
  gaps: CounterGap[];
  /** The most the counter may take off a line or a bill, in percent: the owner's word (`bills.discount_percent`). */
  discountPercent: number;
  /** Those with a PIN who work at this branch. None: the counter asks nobody who they are. */
  people: CounterPerson[];
  /** After so many minutes without a touch the counter asks again. */
  lockMinutes: number;
  /** No bill without an open shift. */
  shiftRequired: boolean;
  /** Every rate with its days, so that a counter without a line changes over on the right one. */
  rates: CounterRate[];
  /** The cloud's clock. */
  now: string;
  /** Does the cloud have the bill the counter named as the last it handed over? False: it lost some, as after a restored backup. */
  hasLast: boolean;
  /** The cloud's key for the second copy of bills that have not reached it (ADR-028). */
  rescueKey: string;
}

export interface CounterRate {
  taxClassCode: string;
  ratePercent: number;
  cessPercent: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface CounterItem {
  variantId: string;
  name: string;
  nameTa: string | null;
  hsnCode: string | null;
  unit: string;
  pricePaise: number;
  mrpPaise: number | null;
  taxClass: string;
  barcodes: string[];
}

export interface CounterItems {
  /** The bookmark sent was of no use here (another database): this is the beginning of the whole list, and what is not on it is gone. */
  whole: boolean;
  items: CounterItem[];
  gone: string[];
  /** Ask again with this to go on; null at the end. */
  after: string | null;
  /** To be kept from the first page and sent the next time. */
  bookmark: string;
}

/** Something that happened at the counter. The key is the same however often it is sent. */
export interface CounterMessage {
  key: string;
  type: string;
  body: unknown;
}

export interface CounterAnswer {
  key: string;
  status: 'applied' | 'duplicate' | 'refused';
  reason?: string;
}

export interface CounterCustomer {
  id: string;
  name: string;
  nameTa: string | null;
  phone: string | null;
  address: string | null;
  gstin: string | null;
  /** The most they may owe; null: no limit was set. */
  limitPaise: number | null;
  /** What they owe by all the cloud has. */
  balancePaise: number;
}

/** Customers, read as the items are. */
export interface CounterCustomers {
  whole: boolean;
  customers: CounterCustomer[];
  gone: string[];
  after: string | null;
  bookmark: string;
}
