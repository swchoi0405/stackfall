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
