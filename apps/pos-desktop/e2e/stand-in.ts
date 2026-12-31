import type { CounterBill, CounterCustomer, CounterGap, CounterHello, CounterItem, CounterPerson, CounterReturn } from '@webshopify-one/contracts';
import { spkiOf } from '@webshopify-one/pos/rescue';
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Stands in for the cloud on this machine: a shop with one counter, and whatever a test wants to go wrong. */
export async function standIn() {
  const cloud = {
    code: 'ABCD2345', secret: 'the-secret-of-this-counter',
    /** The secret of a counter that was removed: it is never let in again, whoever joins after it. */
    retired: '', up: true, known: true, removed: false,
    /** By how many milliseconds the cloud's clock is before the PC's; the PC's is the one that is wrong. */
    ahead: 0, discountPercent: 0, people: [] as CounterPerson[], lockMinutes: 10, shiftRequired: false, shifts: [] as Array<Record<string, unknown>>, credits: [] as Array<Record<string, unknown>>, receipts: [] as Array<Record<string, unknown>>, customers: new Map<string, CounterCustomer & { changed: number }>(),
    /** Entries on accounts, as the real cloud adds them up. */
    owe(id: string, paise: number, name = 'Unknown') {
      const c = cloud.customers.get(id) ?? { id, name, nameTa: null, phone: null, address: null, gstin: null, limitPaise: null, balancePaise: 0, changed: 0 };
      cloud.customers.set(id, { ...c, balancePaise: c.balancePaise + paise, changed: ++cloud.clock });
    }, id: '00000000-0000-4000-8000-000000000001', letter: 'K1', key: generateKeyPairSync('x25519'), counterKey: '', gaps: [] as CounterGap[], clock: 1,
    items: new Map<string, { item: CounterItem; changed: number }>(), wrong: [] as string[], versions: [] as string[],
    /** Bills by id, each with how often it came; the answer to the next so many batches is lost on the line. */
    bills: new Map<string, { number: string; times: number; shop: string; by?: string; approvedBy?: string; customer?: string }>(), lose: 0, refuse: '',
    put(n: number, over: Partial<CounterItem> = {}) {
      const variantId = `v${n}`;
      cloud.items.set(variantId, { item: { variantId, name: `Tea ${n}`, nameTa: `தேயிலை ${n}`, hsnCode: '0902', unit: 'PCS', pricePaise: 10_000, mrpPaise: null, taxClass: 'GST5', barcodes: [`77${n}`], ...over }, changed: ++cloud.clock });
    },
    /** Bills of other counters, and what came back of this one's elsewhere. */
    turnover: { hsnDigits: 4, eInvoice: false } as CounterHello['turnover'],
    others: [] as CounterBill[], gone: [] as string[], returnedElsewhere: [] as CounterReturn[],
    address: '',
    stop: () => Promise.resolve() as Promise<unknown>,
  };
  const body = async (request: IncomingMessage) => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    return JSON.parse(Buffer.concat(parts).toString() || '{}') as Record<string, string>;
  };
  const server = createServer((request, response) => {
    void (async () => {
      const say = (status: number, value: object) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      const sent = await body(request);
      if (!cloud.up) return response.destroy();
      const url = new URL(request.url ?? '/', 'http://x');
      if (url.pathname === '/api/v1/terminals/register') {
        if (sent['code'] !== cloud.code || !sent['devicePublicKey']?.startsWith('ed25519:')) return say(401, {});
        cloud.code = 'used';
        cloud.counterKey = sent['devicePublicKey'].slice(8);
        return say(200, { terminalId: cloud.id, deviceToken: cloud.secret });
      }
      if (request.headers.authorization !== `Device ${cloud.secret}`) cloud.wrong.push(String(request.headers.authorization));
      if (!cloud.known || (cloud.retired && request.headers.authorization === `Device ${cloud.retired}`)) return say(401, cloud.removed ? { code: 'COUNTER_REMOVED' } : {});
      if (url.pathname === '/api/v1/counter/messages') {
        const { messages } = sent as unknown as { messages: Array<{ key: string; body: { id: string; number: string; shop: { name: string }; by?: { name: string }; approvedBy?: { name: string }; customer?: { id: string; name: string }; payments?: Array<{ mode: string; amountPaise: number }> } }> };
        const known = (id: string) => [...cloud.shifts, ...cloud.credits, ...cloud.receipts].some((s) => s['id'] === id);
        const answers = messages.map(({ key, body: b }) => {
          if (!key.endsWith(':BillCreated:1')) {
            const had = known(b.id);
            const sent = b as unknown as { id: string; customer: { id: string; name: string; phone: string | null; limitPaise: number | null }; amountPaise: number; grandPaise: number; mode: string; against?: { id: string } };
            if (had) return { key, status: 'duplicate' };
            if (key.endsWith(':ShiftClosed:1')) cloud.shifts.push(b);
            else if (key.endsWith(':CreditNoteCreated:1')) {
              cloud.credits.push(b);
              const of = cloud.bills.get(sent.against?.id ?? '')?.customer;
              if (sent.mode === 'kadan' && of) cloud.owe(of, -sent.grandPaise);
            } else {
              cloud.receipts.push(b);
              if (key.endsWith(':KadanReceived:1')) cloud.owe(sent.customer.id, -sent.amountPaise, sent.customer.name);
              else cloud.customers.set(sent.customer.id, { ...sent.customer, nameTa: null, address: null, gstin: null, balancePaise: 0, changed: ++cloud.clock });
            }
            return { key, status: had ? 'duplicate' : 'applied' };
          }
          if (b.number.endsWith(cloud.refuse || 'none')) return { key, status: 'refused', reason: 'NUMBER_IN_USE' };
          const had = cloud.bills.get(b.id);
          cloud.bills.set(b.id, { number: b.number, times: (had?.times ?? 0) + 1, shop: b.shop.name, by: b.by?.name, approvedBy: b.approvedBy?.name, customer: b.customer?.id });
          if (!had && b.customer) cloud.owe(b.customer.id, (b.payments ?? []).filter((p) => p.mode === 'kadan').reduce((n, p) => n + p.amountPaise, 0), b.customer.name);
          return { key, status: had ? 'duplicate' : 'applied' };
        });
        return cloud.lose-- > 0 ? response.destroy() : say(200, { answers });
      }
      if (url.pathname === '/api/v1/counter/hello') cloud.versions.push(String(sent['appVersion']));
      if (url.pathname === '/api/v1/counter/hello')
        return say(200, {
          rescueKey: spkiOf(cloud.key.publicKey), returnedElsewhere: cloud.returnedElsewhere, turnover: cloud.turnover,
          hasLast: !sent['lastBill'] || cloud.bills.has(sent['lastBill']) || [...cloud.shifts, ...cloud.credits, ...cloud.receipts].some((s) => s['id'] === sent['lastBill']),
          terminalId: cloud.id, branchCode: 'KAN', counterCode: cloud.letter, counterName: 'Front', branchName: 'Karur', gaps: cloud.gaps, discountPercent: cloud.discountPercent, people: cloud.people, lockMinutes: cloud.lockMinutes, shiftRequired: cloud.shiftRequired, now: new Date(Date.now() + cloud.ahead).toISOString(),
          shop: { name: 'Kannan Stores', nameTa: 'கண்ணன் ஸ்டோர்ஸ்', address: '4, Car Street, Karur 639001', state: 'Tamil Nadu', stateCode: '33', taxMode: 'regular', gstin: '33AAAAA0000A1Z0', fssai: null },
          rates: [{ taxClassCode: 'GST5', ratePercent: 5, cessPercent: 0, effectiveFrom: '2017-07-01', effectiveTo: null }, { taxClassCode: 'NIL', ratePercent: 0, cessPercent: 0, effectiveFrom: '2017-07-01', effectiveTo: null }],
        });
      if (url.pathname === '/api/v1/counter/bills') return say(200, { bills: cloud.others.filter((b) => b.number.includes(url.searchParams.get('number') ?? '')) });
      const from = Number(url.searchParams.get('since') ?? 0);
      if (url.pathname === '/api/v1/counter/customers') return say(200, { whole: from === 0, customers: [...cloud.customers.values()].filter((c) => c.changed >= from), gone: [], after: null, bookmark: String(cloud.clock + 1) });
      return say(200, { whole: from === 0, items: [...cloud.items.values()].filter((i) => i.changed >= from).map((i) => i.item).filter((i) => !cloud.gone.includes(i.variantId)), gone: cloud.gone, after: null, bookmark: String(cloud.clock + 1) });
    })();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cloud.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cloud.stop = () => new Promise((done) => {
    server.closeAllConnections();
    server.close(done);
  });
  return cloud;
}
