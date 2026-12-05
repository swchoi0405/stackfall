import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanName, toFields, fromDocument, NAME_MAX, plausibleScore, getAuth, submitScore,
} from '../src/leaderboard.js';
import { Game } from '../src/game.js';

test('cleanName trims, collapses spaces and limits length', () => {
  assert.equal(cleanName('  승우   최 '), '승우 최');
  assert.equal(cleanName('a\u0000b\tc'), 'abc');
  assert.equal([...cleanName('가'.repeat(30))].length, NAME_MAX);
  assert.equal(cleanName(undefined), '');
});

test('score entry round-trips through Firestore fields (createdAt comes from the server)', () => {
  const fields = toFields({ name: '승우', score: 1234.7, lines: 12, level: 2 });
  assert.equal(fields.score.integerValue, '1234');
  assert.equal(fields.createdAt, undefined);
  assert.deepEqual(fromDocument({ fields }), { name: '승우', score: 1234, lines: 12, level: 2, createdAt: 0 });
});

test('plausibleScore rejects impossible results', () => {
  assert.equal(plausibleScore({ score: 10_000_000, lines: 0, level: 1 }), false); // audit example
  assert.equal(plausibleScore({ score: 1200, lines: 12, level: 9 }), false);      // level does not match
  assert.equal(plausibleScore({ score: 20_000, lines: 12, level: 2 }), false);
  assert.equal(plausibleScore({ score: 1200, lines: 12, level: 2 }), true);
  assert.equal(plausibleScore({ score: 120, lines: 0, level: 1 }), true);
});

// Seeded random numbers so a failure can be reproduced (like random.seed in Python).
function rng(seed) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

test('real games always pass plausibleScore (random bot, 300 games)', () => {
  for (let g = 0; g < 300; g++) {
    const r = rng(g + 1);
    const game = new Game(r);
    for (let step = 0; step < 5000 && !game.over; step++) {
      // Try to score as many drop points as possible: soft drop, hold, then hard drop.
      const k = r();
      if (k < 0.3) game.rotate(r() < 0.5 ? 1 : -1);
      else if (k < 0.55) game.moveLeft();
      else if (k < 0.8) game.moveRight();
      else if (k < 0.9) { while (game.softDrop()); game.hold(); }
      else game.hardDrop();
    }
    const result = { score: game.score, lines: game.lines, level: game.level };
    if (result.score > 0) assert.ok(plausibleScore(result), `game ${g}: ${JSON.stringify(result)}`);
  }
});

test('best-case line clears at high level stay under the limit', () => {
  // 4-line clears all the way: 800 x level per 4 lines = 200 x level per line.
  let score = 0, lines = 0, level = 1;
  while (lines < 200) {
    score += 800 * level + 4 * 66; // + generous drop points for those 4 lines' pieces
    lines += 4;
    level = 1 + Math.floor(lines / 10);
  }
  assert.ok(plausibleScore({ score, lines, level }));
});

// ---- network code with a fake fetch and fake localStorage -----------------
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
}
function fakeFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    for (const [pattern, reply] of routes) {
      if (url.includes(pattern)) {
        const { status = 200, body = {} } = typeof reply === 'function' ? reply(url, opts) : reply;
        return { ok: status < 300, status, json: async () => body };
      }
    }
    throw new Error('unexpected fetch ' + url);
  };
  return calls;
}

test('getAuth signs up once, then reuses and refreshes the token', async () => {
  const storage = fakeStorage();
  const calls = fakeFetch([
    ['accounts:signUp', { body: { localId: 'u1', idToken: 't1', refreshToken: 'r1', expiresIn: '3600' } }],
    ['securetoken', { body: { user_id: 'u1', id_token: 't2', refresh_token: 'r2', expires_in: '3600' } }],
  ]);
  const a = await getAuth(storage, 0);
  assert.equal(a.uid, 'u1');
  const b = await getAuth(storage, 1000); // still valid: no network
  assert.equal(b.idToken, 't1');
  assert.equal(calls.length, 1);
  const c = await getAuth(storage, 3_600_000); // expired: refresh, same uid
  assert.equal(c.uid, 'u1');
  assert.equal(c.idToken, 't2');
  assert.equal(calls.length, 2);
});

test('submitScore writes my own document with a server timestamp', async () => {
  const storage = fakeStorage();
  const calls = fakeFetch([
    ['accounts:signUp', { body: { localId: 'u1', idToken: 't1', refreshToken: 'r1', expiresIn: '3600' } }],
    ['/scores/u1?', { status: 404 }],
    [':commit', { body: {} }],
  ]);
  const r = await submitScore({ name: '승우', score: 1200, lines: 12, level: 2 }, { storage, now: 0 });
  assert.equal(r.status, 'saved');
  const commit = calls.find((c) => c.url.includes(':commit'));
  assert.equal(commit.opts.headers.Authorization, 'Bearer t1');
  const w = JSON.parse(commit.opts.body).writes[0];
  assert.match(w.update.name, /\/scores\/u1$/);
  assert.deepEqual(w.updateTransforms, [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }]);
});

test('submitScore skips a score lower than my best, and waits 10 s between submits', async () => {
  const storage = fakeStorage();
  const mine = (score, createdAt) => ({ body: { fields: {
    name: { stringValue: '승우' }, score: { integerValue: String(score) },
    lines: { integerValue: '12' }, level: { integerValue: '2' }, createdAt: { timestampValue: createdAt },
  } } });
  let calls = fakeFetch([
    ['accounts:signUp', { body: { localId: 'u1', idToken: 't1', refreshToken: 'r1', expiresIn: '3600' } }],
    ['/scores/u1?', mine(5000, '1970-01-01T00:00:00Z')],
  ]);
  assert.deepEqual(await submitScore({ name: '승우', score: 1200, lines: 12, level: 2 }, { storage, now: 0 }),
    { status: 'notBest', best: 5000 });
  assert.ok(!calls.some((c) => c.url.includes(':commit')));
  calls = fakeFetch([['/scores/u1?', mine(800, '1970-01-01T00:00:10Z')]]);
  assert.deepEqual(await submitScore({ name: '승우', score: 1200, lines: 12, level: 2 }, { storage, now: 15_000 }),
    { status: 'tooSoon', waitMs: 6_000 });
  assert.ok(!calls.some((c) => c.url.includes(':commit')));
});

// ---- token refresh: temporary errors must not replace the saved account ----
const savedExpired = (storage) => storage.setItem('stackfall-auth',
  JSON.stringify({ uid: 'old', idToken: 'x', refreshToken: 'r-old', expiresAt: 0 }));
const noWait = async () => {};

for (const [label, reply] of [
  ['429 too many requests', { status: 429, body: { error: { message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } } }],
  ['503 server error', { status: 503 }],
  ['403 (API key website restriction)', { status: 403 }],
  ['400 without a dead-token reason', { status: 400, body: { error: { message: 'SOMETHING_ELSE' } } }],
]) {
  test(`token refresh ${label}: retries 3 times, keeps the old account, never signs up`, async () => {
    const storage = fakeStorage();
    savedExpired(storage);
    const calls = fakeFetch([
      ['securetoken', reply],
      ['accounts:signUp', { body: { localId: 'NEW', idToken: 't', refreshToken: 'r', expiresIn: '3600' } }],
    ]);
    await assert.rejects(getAuth(storage, 10_000_000, { wait: noWait }));
    assert.equal(calls.filter((c) => c.url.includes('securetoken')).length, 3);
    assert.ok(!calls.some((c) => c.url.includes('signUp')));
    assert.equal(JSON.parse(storage.getItem('stackfall-auth')).uid, 'old');
  });
}

test('token refresh network error: keeps the old account', async () => {
  const storage = fakeStorage();
  savedExpired(storage);
  let signUps = 0;
  globalThis.fetch = async (url) => {
    if (url.includes('signUp')) signUps++;
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(getAuth(storage, 10_000_000, { wait: noWait }));
  assert.equal(signUps, 0);
  assert.equal(JSON.parse(storage.getItem('stackfall-auth')).uid, 'old');
});

test('token refresh recovers on the 2nd try with the same account', async () => {
  const storage = fakeStorage();
  savedExpired(storage);
  let n = 0;
  const waits = [];
  fakeFetch([['securetoken', () => (++n === 1 ? { status: 503 }
    : { body: { user_id: 'old', id_token: 't2', refresh_token: 'r2', expires_in: '3600' } })]]);
  const a = await getAuth(storage, 10_000_000, { wait: async (ms) => waits.push(ms) });
  assert.equal(a.uid, 'old');
  assert.deepEqual(waits, [500]);
});

test('dead refresh token (INVALID_REFRESH_TOKEN) is the only case that makes a new account', async () => {
  const storage = fakeStorage();
  savedExpired(storage);
  const calls = fakeFetch([
    ['securetoken', { status: 400, body: { error: { message: 'INVALID_REFRESH_TOKEN' } } }],
    ['accounts:signUp', { body: { localId: 'NEW', idToken: 't', refreshToken: 'r', expiresIn: '3600' } }],
  ]);
  const a = await getAuth(storage, 10_000_000, { wait: noWait });
  assert.equal(a.uid, 'NEW');
  assert.equal(calls.filter((c) => c.url.includes('securetoken')).length, 1);
});

// ---- two tabs signing in at the same time -----------------------------------
// A fake Web Locks manager shared by "tabs": runs callbacks one at a time (a mutex).
function fakeLocks() {
  let tail = Promise.resolve();
  return {
    request(name, fn) {
      const run = tail.then(() => fn());
      tail = run.catch(() => {});
      return run;
    },
  };
}
function slowSignUp() {
  let signUps = 0;
  globalThis.fetch = async (url) => {
    if (!url.includes('signUp')) throw new Error('unexpected ' + url);
    const id = 'u' + (++signUps);
    await new Promise((r) => setTimeout(r, 20)); // network delay, so the calls overlap
    return { ok: true, status: 200, json: async () => ({ localId: id, idToken: 't' + id, refreshToken: 'r' + id, expiresIn: '3600' }) };
  };
  return () => signUps;
}

test('two tabs signing in together: one sign-up, same uid (Web Locks)', async () => {
  const storage = fakeStorage(); // localStorage is shared by tabs of the same site
  const locks = fakeLocks();     // so is navigator.locks
  const count = slowSignUp();
  const [tabA, tabB] = await Promise.all([
    getAuth(storage, 0, { locks }),
    getAuth(storage, 0, { locks }),
  ]);
  assert.equal(count(), 1);
  assert.equal(tabA.uid, tabB.uid);
  assert.equal(JSON.parse(storage.getItem('stackfall-auth')).uid, tabA.uid);
});

test('without a real lock the race would create two accounts (shows what the lock fixes)', async () => {
  const storage = fakeStorage();
  const noLock = { request: (name, fn) => fn() };
  const count = slowSignUp();
  const [a, b] = await Promise.all([getAuth(storage, 0, { locks: noLock }), getAuth(storage, 0, { locks: noLock })]);
  assert.equal(count(), 2);
  assert.notEqual(a.uid, b.uid);
});

test('browser without Web Locks: two calls in one tab share one sign-up', async () => {
  const storage = fakeStorage();
  const count = slowSignUp();
  const [a, b] = await Promise.all([getAuth(storage, 0, { locks: null }), getAuth(storage, 0, { locks: null })]);
  assert.equal(count(), 1);
  assert.equal(a.uid, b.uid);
});
