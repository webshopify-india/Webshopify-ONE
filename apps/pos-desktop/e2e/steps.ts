import type { Page } from '@playwright/test';

export const spread = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)].toFixed(1);
  return `n ${s.length}, p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, most ${at(1)} ms`;
};

/** Times one key or code inside the window, until what `done` looks for is drawn. */
export async function stepsIn(page: Page) {
  // tsx names the functions it sends into the page with a helper that the page does not have.
  await page.evaluate('globalThis.__name = (f) => f');
  return (text: string, key: string, done: string) =>
    page.evaluate(
      ([t, k, d]) =>
        new Promise<number>((resolve) => {
          const field = document.querySelector('#field') as HTMLInputElement;
          const was = document.querySelectorAll('[data-testid=line]').length;
          const reached = () => (d === 'line' ? document.querySelectorAll('[data-testid=line]').length > was : document.querySelector(d) !== null);
          if (t) {
            field.value = t;
            field.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const from = performance.now();
          const look = () => {
            if (!reached()) return false;
            watch.disconnect();
            requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - from)));
            return true;
          };
          const watch = new MutationObserver(look);
          watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
          field.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
          look();
        }),
      [text, key, done],
    );
}
