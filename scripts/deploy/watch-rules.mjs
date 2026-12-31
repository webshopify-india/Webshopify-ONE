/**
 * What the watcher says and when (scripts/deploy/watch.mjs, ADR-046). No clock, no network: tested by watch-rules.test.mjs.
 *
 * A problem is told when two looks in a row have seen it, once more every twelve hours while it lasts, and once when it is
 * over. A program that was started again by itself is told at once: it is over already, and somebody should know why.
 */
export const REMIND_MS = 12 * 3600 * 1000;

/**
 * @param {{problems?: Record<string, {looks: number, toldAt: number | null, text: string}>, restarts?: Record<string, {id: string, count: number}>}} memory
 * @param {{problems: Record<string, string>, restarts: Record<string, {id: string, count: number}>}} seen
 * @param {number} now
 * @returns {{memory: object, tell: string[]}} what to remember once the messages are out, and the messages
 */
export function decide(memory, seen, now) {
  const tell = [];
  const problems = {};
  for (const [key, text] of Object.entries(seen.problems)) {
    const was = memory.problems?.[key];
    const looks = (was?.looks ?? 0) + 1;
    let toldAt = was?.toldAt ?? null;
    if (looks >= 2 && (toldAt === null || now - toldAt >= REMIND_MS)) {
      tell.push(toldAt === null ? `PROBLEM: ${text}` : `STILL: ${text}`);
      toldAt = now;
    }
    problems[key] = { looks, toldAt, text };
  }
  for (const [key, was] of Object.entries(memory.problems ?? {})) if (!(key in seen.problems) && was.toldAt !== null) tell.push(`OVER: ${was.text}`);
  // Another container under the same name is a release, not a restart.
  for (const [name, { id, count }] of Object.entries(seen.restarts)) {
    const was = memory.restarts?.[name];
    if (was && was.id === id && count > was.count) tell.push(`RESTARTED BY ITSELF: ${name}${count - was.count > 1 ? `, ${count - was.count} times` : ''}`);
  }
  // A container that cannot be seen at this look keeps its count.
  return { memory: { problems, restarts: { ...memory.restarts, ...seen.restarts } }, tell };
}
