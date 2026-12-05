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
  query, orderBy, limit, Timestamp,
} from 'firebase/firestore';

let env;
const now = () => Timestamp.now();
const minutesFromNow = (m) => Timestamp.fromMillis(Date.now() + m * 60_000);
const good = (over = {}) => ({ name: '승우', score: 1200, lines: 10, level: 2, createdAt: now(), ...over });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-stackfall',
    firestore: { rules: readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  // Seed one existing score, written with rules turned off (like an admin would).
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'scores/existing'), good({ name: 'old', score: 500 }));
  });
});

// The game never signs in, so every test uses an unauthenticated visitor.
const db = () => env.unauthenticatedContext().firestore();
const scores = () => collection(db(), 'scores');

describe('allowed', () => {
  test('read one score', () => assertSucceeds(getDoc(doc(db(), 'scores/existing'))));
  test('top-10 query the game runs', () =>
    assertSucceeds(getDocs(query(scores(), orderBy('score', 'desc'), limit(10)))));
  test('valid new score', () => assertSucceeds(addDoc(scores(), good())));
  test('12-character name (max)', () => assertSucceeds(addDoc(scores(), good({ name: 'abcdefghijkl' }))));
  test('createdAt 9 minutes off is still accepted', () =>
    assertSucceeds(addDoc(scores(), good({ createdAt: minutesFromNow(9) }))));
});

describe('rejected: changing or deleting existing scores', () => {
  test('update score', () => assertFails(updateDoc(doc(db(), 'scores/existing'), { score: 9_999_999 })));
  test('overwrite with setDoc', () => assertFails(setDoc(doc(db(), 'scores/existing'), good({ score: 9_999_999 }))));
  test('delete', () => assertFails(deleteDoc(doc(db(), 'scores/existing'))));
});

describe('rejected: bad new scores', () => {
  const bad = {
    'empty name': { name: '' },
    '13-character name': { name: 'abcdefghijklm' },
    'name is a number': { name: 123 },
    'score 0': { score: 0 },
    'negative score': { score: -5 },
    'score over 10,000,000': { score: 10_000_001 },
    'score is a float': { score: 12.5 },
    'score is a string': { score: '1200' },
    'negative lines': { lines: -1 },
    'lines over 100,000': { lines: 100_001 },
    'level 0': { level: 0 },
    'level over 10,000': { level: 10_001 },
    'createdAt is a string': { createdAt: new Date().toISOString() },
    'createdAt 11 minutes in the past': { createdAt: minutesFromNow(-11) },
    'createdAt 11 minutes in the future': { createdAt: minutesFromNow(11) },
    'extra field (isAdmin)': { isAdmin: true },
  };
  for (const [label, over] of Object.entries(bad)) {
    test(label, () => assertFails(addDoc(scores(), good(over))));
  }
  test('missing field (no level)', () => {
    const { level, ...rest } = good();
    return assertFails(addDoc(scores(), rest));
  });
});

describe('rejected: any other path', () => {
  test('read another collection', () => assertFails(getDoc(doc(db(), 'users/someone'))));
  test('write another collection', () => assertFails(setDoc(doc(db(), 'users/someone'), { admin: true })));
  test('write a subcollection under a score', () =>
    assertFails(setDoc(doc(db(), 'scores/existing/notes/x'), { text: 'hi' })));
});
