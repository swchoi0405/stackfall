// Automated tests for firebase/database.rules.json (versus rooms), run against the
// local Realtime Database emulator. Nothing here touches the real Firebase project.
// Run with: npm run test:rules   (needs Java; first run downloads the emulator)
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, test } from 'node:test';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, set, get, update, remove, serverTimestamp } from 'firebase/database';

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-stackfall',
    database: { rules: readFileSync(new URL('./database.rules.json', import.meta.url), 'utf8'), host: '127.0.0.1', port: 9000 },
  });
});
after(async () => { await env?.cleanup(); });

const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).database();
const me = (over = {}) => ({ name: '승우', round: 1, phase: 'ready', sent: 0, board: '', t: serverTimestamp(), ...over });
const room = (host, over = {}) => ({ host, createdAt: serverTimestamp(), p: { [host]: me() }, ...over });
const seed = (path, data) => env.withSecurityRulesDisabled((ctx) => set(ref(ctx.database(), path), data));

beforeEach(async () => {
  await env.clearDatabase();
  await seed('rooms/ABCD', { host: 'alice', createdAt: Date.now(), p: { alice: { name: 'a', round: 1, phase: 'ready', t: Date.now() } } });
});

describe('allowed', () => {
  test('signed-in player creates a new room', () => assertSucceeds(set(ref(db('bob'), 'rooms/WXYZ'), room('bob'))));
  test('signed-in player reads a room by code', () => assertSucceeds(get(ref(db('bob'), 'rooms/ABCD'))));
  test('second player joins (guest + own state in one update)', () =>
    assertSucceeds(update(ref(db('bob'), 'rooms/ABCD'), { guest: 'bob', 'p/bob': me() })));
  test('players update their own state', async () => {
    await update(ref(db('bob'), 'rooms/ABCD'), { guest: 'bob', 'p/bob': me() });
    await assertSucceeds(update(ref(db('bob'), 'rooms/ABCD/p/bob'), { phase: 'playing', sent: 4, board: '0'.repeat(200), t: serverTimestamp() }));
    await assertSucceeds(update(ref(db('alice'), 'rooms/ABCD/p/alice'), { phase: 'over', t: serverTimestamp() }));
  });
  test('guest leaves (own state, then the guest seat)', async () => {
    await update(ref(db('bob'), 'rooms/ABCD'), { guest: 'bob', 'p/bob': me() });
    await assertSucceeds(remove(ref(db('bob'), 'rooms/ABCD/p/bob')));
    await assertSucceeds(remove(ref(db('bob'), 'rooms/ABCD/guest')));
  });
  test('host deletes the room', () => assertSucceeds(remove(ref(db('alice'), 'rooms/ABCD'))));
  test('a room older than 6 hours can be reused', async () => {
    await seed('rooms/ABCD/createdAt', Date.now() - 7 * 3600_000);
    await assertSucceeds(set(ref(db('bob'), 'rooms/ABCD'), room('bob')));
  });
});

describe('rejected', () => {
  test('not signed in: no read', () => assertFails(get(ref(db(), 'rooms/ABCD'))));
  test('nobody lists all rooms', () => assertFails(get(ref(db('bob'), 'rooms'))));
  test('taking over a room that is in use', () => assertFails(set(ref(db('bob'), 'rooms/ABCD'), room('bob'))));
  test('creating a room for someone else', () => assertFails(set(ref(db('bob'), 'rooms/WXYZ'), room('carol'))));
  test('bad room code', () => assertFails(set(ref(db('bob'), 'rooms/abc!'), room('bob'))));
  test('third player joins a full room', async () => {
    await update(ref(db('bob'), 'rooms/ABCD'), { guest: 'bob', 'p/bob': me() });
    await assertFails(update(ref(db('carol'), 'rooms/ABCD'), { guest: 'carol', 'p/carol': me() }));
  });
  test('host joins as their own guest', () => assertFails(update(ref(db('alice'), 'rooms/ABCD'), { guest: 'alice' })));
  test('writing the other player state', async () => {
    await update(ref(db('bob'), 'rooms/ABCD'), { guest: 'bob', 'p/bob': me() });
    await assertFails(update(ref(db('alice'), 'rooms/ABCD/p/bob'), { phase: 'over' }));
  });
  test('spectator writes state without a seat', () => assertFails(set(ref(db('carol'), 'rooms/ABCD/p/carol'), me())));
  test('guest deletes the room', async () => {
    await update(ref(db('bob'), 'rooms/ABCD'), { guest: 'bob', 'p/bob': me() });
    await assertFails(remove(ref(db('bob'), 'rooms/ABCD')));
  });
  test('extra fields / bad values', async () => {
    const p = ref(db('alice'), 'rooms/ABCD/p/alice');
    await assertFails(update(p, { hack: 1 }));
    await assertFails(update(p, { phase: 'winner' }));
    await assertFails(update(p, { board: 'x'.repeat(10) }));
    await assertFails(update(p, { board: '1'.repeat(221) }));
    await assertFails(update(p, { name: '' }));
    await assertFails(update(p, { t: 123 }));
  });
});

// Up to four players: the host plus the seats guest, g2, g3.
describe('four players', () => {
  const sit = (uid, seat) => update(ref(db(uid), 'rooms/ABCD'), { [seat]: uid, [`p/${uid}`]: me({ board: '2' }) });

  test('second, third and fourth player each take a free seat', async () => {
    await assertSucceeds(sit('bob', 'guest'));
    await assertSucceeds(sit('carol', 'g2'));
    await assertSucceeds(sit('dave', 'g3'));
  });
  test('fifth player finds no seat', async () => {
    await sit('bob', 'guest'); await sit('carol', 'g2'); await sit('dave', 'g3');
    for (const seat of ['guest', 'g2', 'g3']) await assertFails(sit('erin', seat));
    await assertFails(update(ref(db('erin'), 'rooms/ABCD'), { g4: 'erin', 'p/erin': me() }));
  });
  test('one player cannot hold two seats', async () => {
    await sit('bob', 'guest');
    await assertFails(update(ref(db('bob'), 'rooms/ABCD'), { g2: 'bob' }));
    await assertFails(update(ref(db('bob'), 'rooms/ABCD'), { g3: 'bob' }));
    await assertFails(update(ref(db('alice'), 'rooms/ABCD'), { g2: 'alice' })); // nor the host
  });
  test('a seat cannot be given to someone else or taken over', async () => {
    await assertFails(update(ref(db('bob'), 'rooms/ABCD'), { g2: 'carol' }));
    await sit('carol', 'g2');
    await assertFails(update(ref(db('bob'), 'rooms/ABCD'), { g2: 'bob' }));
    await assertFails(remove(ref(db('bob'), 'rooms/ABCD/g2')));
  });
  test('third player updates own state and leaves', async () => {
    await sit('carol', 'g2');
    await assertSucceeds(update(ref(db('carol'), 'rooms/ABCD/p/carol'), { phase: 'playing', board: '0'.repeat(200), t: serverTimestamp() }));
    await assertSucceeds(remove(ref(db('carol'), 'rooms/ABCD/p/carol')));
    await assertSucceeds(remove(ref(db('carol'), 'rooms/ABCD/g2')));
    await assertSucceeds(sit('dave', 'g2')); // the seat is free again
  });
  test('attack numbers per seat', async () => {
    await sit('bob', 'guest');
    const p = ref(db('bob'), 'rooms/ABCD/p/bob');
    await assertSucceeds(update(p, { sent: 6, atk: { host: 4, g2: 2 }, t: serverTimestamp() }));
    await assertSucceeds(update(p, { atk: null, sent: 0, t: serverTimestamp() })); // new round
    await assertFails(update(p, { atk: { carol: 4 }, t: serverTimestamp() }));
    await assertFails(update(p, { atk: { host: -1 }, t: serverTimestamp() }));
    await assertFails(update(p, { atk: { host: 'many' }, t: serverTimestamp() }));
    await assertFails(update(p, { atk: { host: 2000000 }, t: serverTimestamp() }));
    await assertFails(update(p, { atk: 5, t: serverTimestamp() }));
  });
  test('nobody writes another player attack numbers', async () => {
    await sit('bob', 'guest'); await sit('carol', 'g2');
    await assertFails(update(ref(db('carol'), 'rooms/ABCD/p/bob'), { atk: { host: 99 } }));
    await assertFails(set(ref(db('carol'), 'rooms/ABCD/p/bob/atk/host'), 99));
  });
});
