import type { CounterAnswer, CounterBills, CounterCustomers, CounterHello, CounterItems } from '@webshopify-one/contracts';
import type { Cloud } from '@webshopify-one/pos';

/** The cloud answered, and the answer is no. */
export class CloudRefused extends Error {
  constructor(
    readonly status: number,
    /** What the cloud calls the reason, where it has a name. */
    readonly code: string | null = null,
  ) {
    super(`the cloud answered ${status}`);
  }
}

const PATIENCE_MS = 20_000;

/** Bills and secrets go over an encrypted line, or no further than this machine. */
export function isServer(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)));
}

async function ask(server: string, method: 'GET' | 'POST', path: string, body?: object, token?: string): Promise<unknown> {
  const answer = await fetch(new URL(`/api/v1${path}`, server), {
    method,
    // A redirect would carry the counter's secret to wherever it points.
    redirect: 'error',
    signal: AbortSignal.timeout(PATIENCE_MS),
    headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Device ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!answer.ok) throw new CloudRefused(answer.status, await answer.json().then((b: { code?: unknown }) => (typeof b?.code === 'string' ? b.code : null), () => null));
  return answer.json();
}

export interface Registered {
  terminalId: string;
  deviceToken: string;
}

export async function register(server: string, code: string, devicePublicKey: string, appVersion: string): Promise<Registered> {
  const r = (await ask(server, 'POST', '/terminals/register', { code, devicePublicKey, appVersion })) as Partial<Registered>;
  // The id becomes a file's name.
  if (typeof r.deviceToken !== 'string' || !/^[0-9a-f-]{36}$/.test(r.terminalId ?? '')) throw new Error('not the answer of a cloud');
  return r as Registered;
}

export function cloudAt(server: string, token: string, appVersion: string): Cloud {
  return {
    async hello(lastBill) {
      const h = (await ask(server, 'POST', '/counter/hello', { appVersion, ...(lastBill ? { lastBill } : {}) }, token)) as CounterHello;
      if (!h.shop?.name || !Array.isArray(h.gaps) || !Array.isArray(h.rates)) throw new Error('not the answer of a cloud');
      return h;
    },
    async send(messages) {
      const { answers } = (await ask(server, 'POST', '/counter/messages', { messages }, token)) as { answers: CounterAnswer[] };
      if (!Array.isArray(answers) || !answers.every((a) => ['applied', 'duplicate', 'refused'].includes(a.status))) throw new Error('not the answer of a cloud');
      return answers;
    },
    async items(since, after) {
      const page = (await ask(server, 'GET', `/counter/items?${new URLSearchParams({ ...(since ? { since } : {}), ...(after ? { after } : {}) })}`, undefined, token)) as CounterItems;
      if (!Array.isArray(page.items) || !Array.isArray(page.gone) || typeof page.bookmark !== 'string') throw new Error('not the answer of a cloud');
      return page;
    },
    async customers(since, after) {
      const page = (await ask(server, 'GET', `/counter/customers?${new URLSearchParams({ ...(since ? { since } : {}), ...(after ? { after } : {}) })}`, undefined, token).catch((error) => {
        if (error instanceof CloudRefused && error.status === 404) return null;
        throw error;
      })) as CounterCustomers | null;
      if (page && (!Array.isArray(page.customers) || !Array.isArray(page.gone) || typeof page.bookmark !== 'string')) throw new Error('not the answer of a cloud');
      return page;
    },
    async bills(number) {
      const found = (await ask(server, 'GET', `/counter/bills?${new URLSearchParams({ number })}`, undefined, token)) as CounterBills;
      if (!Array.isArray(found.bills) || !found.bills.every((b) => typeof b.id === 'string' && Array.isArray(b.lines) && Array.isArray(b.returns))) throw new Error('not the answer of a cloud');
      return found;
    },
  };
}
