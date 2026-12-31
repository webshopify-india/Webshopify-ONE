import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, REMIND_MS } from './watch-rules.mjs';

const quiet = { problems: {}, restarts: {} };
const down = { problems: { api: 'api is unhealthy' }, restarts: {} };

test('a problem is told at the second look, once, again after twelve hours, and when it is over', () => {
  let r = decide({}, down, 0);
  assert.deepEqual(r.tell, []);
  r = decide(r.memory, down, 1);
  assert.deepEqual(r.tell, ['PROBLEM: api is unhealthy']);
  r = decide(r.memory, down, 2);
  assert.deepEqual(r.tell, []);
  r = decide(r.memory, down, 1 + REMIND_MS);
  assert.deepEqual(r.tell, ['STILL: api is unhealthy']);
  r = decide(r.memory, quiet, 2 + REMIND_MS);
  assert.deepEqual(r.tell, ['OVER: api is unhealthy']);
  assert.deepEqual(decide(r.memory, quiet, 3 + REMIND_MS).tell, []);
});

test('what is gone at the next look is not told at all', () => {
  assert.deepEqual(decide(decide({}, down, 0).memory, quiet, 1).tell, []);
});

test('a restart is told at once; a release and a first look are not', () => {
  const at = (id, count) => ({ problems: {}, restarts: { api: { id, count } } });
  const first = decide({}, at('a', 3), 0);
  assert.deepEqual(first.tell, []);
  assert.deepEqual(decide(first.memory, at('a', 4), 1).tell, ['RESTARTED BY ITSELF: api']);
  assert.deepEqual(decide(first.memory, at('a', 6), 1).tell, ['RESTARTED BY ITSELF: api, 3 times']);
  assert.deepEqual(decide(first.memory, at('b', 0), 1).tell, []);
  // Not seen for a look, then back with one more.
  assert.deepEqual(decide(decide(first.memory, quiet, 1).memory, at('a', 4), 2).tell, ['RESTARTED BY ITSELF: api']);
});
