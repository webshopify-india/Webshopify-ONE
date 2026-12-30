import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BranchStore, whenBranchChanges, type BranchView } from './branch.store';
import { OrgContext } from './org-context';

const branch = (id: string, name: string, status: 'open' | 'closed' = 'open', first = false): BranchView => ({
  id,
  code: id.toUpperCase(),
  name,
  nameTa: null,
  address: {},
  stateCode: '33',
  fssaiNumber: null,
  invoicePrefix: id.toUpperCase(),
  status,
  closedAt: status === 'closed' ? '2026-12-30T00:00:00.000Z' : null,
  counters: 0,
  first,
});
const MAIN = branch('mn', 'Murugan Stores', 'open', true);
const ANNA = branch('an', 'Anna Nagar');
const KK = branch('kk', 'KK Nagar', 'closed');

describe('BranchStore: the branch being worked in', () => {
  let http: HttpTestingController;
  let org: OrgContext;

  /** Lets the store's own effect and its request start, then answers the request: with new objects every time, as the API does. */
  async function answer(list: BranchView[], manage = true, openInShop = list.filter((b) => b.status === 'open').length): Promise<void> {
    const branches = list.map((b) => ({ ...b }));
    TestBed.tick();
    await Promise.resolve();
    http.expectOne('/api/v1/branches').flush({ branches, openInShop, limit: manage ? { allowed: 3, open: branches.filter((b) => b.status === 'open').length } : null, can: { manage, edit: true } });
    await Promise.resolve();
    await Promise.resolve();
    TestBed.tick();
  }

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    org = TestBed.inject(OrgContext);
    org.select('shop-1');
  });

  afterEach(() => http.verify());

  it('a shop with one branch has nothing to choose', async () => {
    const store = TestBed.inject(BranchStore);
    expect(store.loaded()).toBe(false);
    await answer([MAIN]);
    expect([store.loaded(), store.several(), store.shopHasSeveral(), store.current()?.id]).toEqual([true, false, false, 'mn']);
  });

  it('someone who works at one branch of a shop with three has nothing to choose, and can still move stock between branches', async () => {
    const store = TestBed.inject(BranchStore);
    await answer([ANNA], false, 3);
    expect([store.several(), store.shopHasSeveral(), store.current()?.id, store.limit()]).toEqual([false, true, 'an', null]);
  });

  it('starts in the first open branch, changes on choice and remembers the choice for this shop on this device', async () => {
    const store = TestBed.inject(BranchStore);
    await answer([MAIN, ANNA]);
    expect([store.several(), store.current()?.id]).toEqual([true, 'mn']);
    store.select('an');
    expect(store.current()?.id).toBe('an');
    expect(localStorage.getItem('wso.branch.shop-1')).toBe('an');
    // Read again (a branch was added or changed): the choice stays.
    void store.reload();
    await answer([MAIN, ANNA]);
    expect(store.current()?.id).toBe('an');
  });

  it('never works in a closed branch: a remembered one that has closed gives way to the first open one', async () => {
    localStorage.setItem('wso.branch.shop-1', 'kk');
    const store = TestBed.inject(BranchStore);
    await answer([MAIN, ANNA, KK]);
    expect(store.branches().map((b) => b.id)).toEqual(['mn', 'an', 'kk']);
    expect(store.open().map((b) => b.id)).toEqual(['mn', 'an']);
    expect(store.current()?.id).toBe('mn');
    store.select('kk');
    expect(store.current()?.id).toBe('mn');
    expect(localStorage.getItem('wso.branch.shop-1')).toBe('kk');
  });

  it('keeps what is on screen when reading again fails, and shows nothing by branch when the first reading fails', async () => {
    const store = TestBed.inject(BranchStore);
    await answer([MAIN, ANNA]);
    void store.reload();
    await Promise.resolve();
    http.expectOne('/api/v1/branches').flush('', { status: 500, statusText: 'Server Error' });
    await Promise.resolve();
    await Promise.resolve();
    expect(store.branches().map((b) => b.id)).toEqual(['mn', 'an']);

    org.select('shop-2');
    TestBed.tick();
    await Promise.resolve();
    http.expectOne('/api/v1/branches').flush('', { status: 401, statusText: 'Unauthorized' });
    await Promise.resolve();
    await Promise.resolve();
    expect([store.loaded(), store.branches(), store.current()]).toEqual([true, [], null]);
  });

  it('reads another shop\'s branches when the shop changes and drops a late answer for the shop before', async () => {
    const store = TestBed.inject(BranchStore);
    TestBed.tick();
    await Promise.resolve();
    const late = http.expectOne('/api/v1/branches');
    org.select('shop-2');
    TestBed.tick();
    await Promise.resolve();
    const now = http.expectOne('/api/v1/branches');
    now.flush({ branches: [branch('t1', 'T Nagar', 'open', true)], limit: null, can: { manage: false, edit: false } });
    await Promise.resolve();
    await Promise.resolve();
    late.flush({ branches: [MAIN, ANNA], limit: null, can: { manage: true, edit: true } });
    await Promise.resolve();
    await Promise.resolve();
    expect([store.loaded(), store.branches().map((b) => b.id), store.can().manage]).toEqual([true, ['t1'], false]);
    // No shop selected (signed out): nothing is read and nothing is shown.
    org.select(null);
    TestBed.tick();
    await Promise.resolve();
    expect([store.loaded(), store.branches()]).toEqual([false, []]);
  });

  it('tells a screen once the branch is known and each time it changes, not on every reading', async () => {
    const store = TestBed.inject(BranchStore);
    const seen: Array<string | null> = [];
    TestBed.runInInjectionContext(() => whenBranchChanges((b) => seen.push(b?.id ?? null)));
    TestBed.tick();
    expect(seen).toEqual([]); // not known yet
    await answer([MAIN, ANNA]);
    expect(seen).toEqual(['mn']);
    store.select('an');
    TestBed.tick();
    expect(seen).toEqual(['mn', 'an']);
    // The same branch read again is not a change.
    void store.reload();
    await answer([MAIN, ANNA]);
    expect(seen).toEqual(['mn', 'an']);
    // The branch being worked in closes: work goes on in the first open one.
    void store.reload();
    await answer([MAIN, { ...ANNA, status: 'closed' }]);
    expect(seen).toEqual(['mn', 'an', 'mn']);
  });
});
