// Automated tests for firebase/firestore.rules, run against the local Firestore emulator.
// Nothing here touches the real Firebase project: "demo-" project IDs are offline-only.
// Run with: npm run test:rules   (needs Java; first run downloads the emulator)
//
// Python analogy: like pytest checking that a function raises PermissionError
// for every bad input, and returns normally for good input.
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, test } from 'node:test';
import {
  initializeTestEnvironment, assertFails, assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs,
  query, orderBy, limit, serverTimestamp, Timestamp,
} from 'firebase/firestore';

let env;
const ago = (sec) => Timestamp.fromMillis(Date.now() - sec * 1000);
// A real game result: 12 lines -> level 2, 1200 points.
const good = (over = {}) => ({ name: '승우', score: 1200, lines: 12, level: 2, createdAt: serverTimestamp(), ...over });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-stackfall',
    firestore: { rules: readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

// Put a document in place with rules turned off (like an admin would).
const seed = (path, data) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), path), data));

beforeEach(async () => {
  await env.clearFirestore();
  await seed('scores/bob', { ...good({ name: 'bob', score: 500 }), createdAt: ago(3600) });
});

const anon = () => env.unauthenticatedContext().firestore();       // not signed in
const as = (uid) => env.authenticatedContext(uid).firestore();     // signed in (anonymous auth uid)
const mine = (uid = 'alice') => doc(as(uid), `scores/${uid}`);

describe('allowed', () => {
  test('anyone reads one score', () => assertSucceeds(getDoc(doc(anon(), 'scores/bob'))));
  test('anyone runs the top-10 query', () =>
    assertSucceeds(getDocs(query(collection(anon(), 'scores'), orderBy('score', 'desc'), limit(10)))));
  test('signed-in player creates their own score', () => assertSucceeds(setDoc(mine(), good())));
  test('12-character name (max)', () => assertSucceeds(setDoc(mine(), good({ name: 'abcdefghijkl' }))));
  test('level 1 game with 0 lines and drop points only', () =>
    assertSucceeds(setDoc(mine(), good({ score: 120, lines: 0, level: 1 }))));
  test('higher score after 30 s replaces your own best', async () => {
    await seed('scores/alice', { ...good({ score: 800 }), createdAt: ago(60) });
    await assertSucceeds(setDoc(mine(), good({ score: 1500 })));
  });
});

describe('rejected: forged or impossible scores', () => {
  const bad = {
    '10,000,000 points with 0 lines (audit example)': { score: 10_000_000, lines: 0, level: 1 },
    'score too high for the lines played': { score: 20_000, lines: 12, level: 2 },
    'level does not match lines (level 9 with 12 lines)': { level: 9 },
    'level too low for lines (level 1 with 12 lines)': { level: 1 },
    'empty name': { name: '' },
    '13-character name': { name: 'abcdefghijklm' },
    'name is a number': { name: 123 },
    'score 0': { score: 0 },
    'negative score': { score: -5 },
    'score is a float': { score: 12.5 },
    'score is a string': { score: '1200' },
    'negative lines': { lines: -1, level: 1 },
    'level 0': { level: 0, lines: 0 },
    'createdAt chosen by the client': { createdAt: Timestamp.now() },
    'extra field (isAdmin)': { isAdmin: true },
  };
  for (const [label, over] of Object.entries(bad)) {
    test(label, () => assertFails(setDoc(mine(), good(over))));
  }
  test('missing field (no level)', () => {
    const { level, ...rest } = good();
    return assertFails(setDoc(mine(), rest));
  });
});

describe('rejected: identity and duplicates', () => {
  test('not signed in', () => assertFails(setDoc(doc(anon(), 'scores/alice'), good())));
  test('writing someone else\'s document', () => assertFails(setDoc(doc(as('alice'), 'scores/bob'), good())));
  test('random document id (old style addDoc)', () => assertFails(addDoc(collection(as('alice'), 'scores'), good())));
  test('lower score cannot overwrite your best', async () => {
    await seed('scores/alice', { ...good({ score: 1200 }), createdAt: ago(60) });
    await assertFails(setDoc(mine(), good({ score: 900 })));
  });
  test('same score again (duplicate) is rejected', async () => {
    await seed('scores/alice', { ...good({ score: 1200 }), createdAt: ago(60) });
    await assertFails(setDoc(mine(), good({ score: 1200 })));
  });
  test('second submit within 30 s is rejected (rate limit)', async () => {
    await seed('scores/alice', { ...good({ score: 800 }), createdAt: ago(10) });
    await assertFails(setDoc(mine(), good({ score: 1500 })));
  });
  test('only changing the name is rejected', async () => {
    await seed('scores/alice', { ...good(), createdAt: ago(60) });
    await assertFails(updateDoc(mine(), { name: 'hacker', createdAt: serverTimestamp() }));
  });
  test('delete your own score', async () => {
    await seed('scores/alice', { ...good(), createdAt: ago(60) });
    await assertFails(deleteDoc(mine()));
  });
  test('delete someone else\'s score', () => assertFails(deleteDoc(doc(as('alice'), 'scores/bob'))));
});

describe('rejected: any other path', () => {
  test('read another collection', () => assertFails(getDoc(doc(as('alice'), 'users/someone'))));
  test('write another collection', () => assertFails(setDoc(doc(as('alice'), 'users/alice'), { admin: true })));
  test('write a subcollection under your score', () =>
    assertFails(setDoc(doc(as('alice'), 'scores/alice/notes/x'), { text: 'hi' })));
});
