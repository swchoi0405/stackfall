import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanCode, validCode, randomCode, encodeBoard, decodeBoard, setAt, seededRng, CODE_CHARS } from '../src/versus-net.js';
import { Game } from '../src/game.js';

test('room codes: 4 easy-to-read characters', () => {
  for (let i = 0; i < 200; i++) assert.ok(validCode(randomCode()));
  assert.ok(!/[IO01]/.test(CODE_CHARS));
  assert.equal(cleanCode(' ab-3k9 '), 'AB3K');
  assert.equal(validCode('AB3'), false);
  assert.equal(validCode('AB10'), false); // 1 and 0 are never used
});

test('board survives the trip to the other player', () => {
  const rows = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 0], [8, 8, 8, 0, 8, 8, 8, 8, 8, 8]];
  assert.deepEqual(decodeBoard(encodeBoard(rows)), rows);
  assert.deepEqual(decodeBoard(''), []);
});

test('setAt applies stream updates (put / patch paths)', () => {
  let d = setAt(null, '/', { host: 'a', p: { a: { sent: 0 } } });
  d = setAt(d, '/p/a/sent', 4);
  d = setAt(d, '/p/b', { sent: 1 });
  d = setAt(d, '/guest', 'b');
  assert.deepEqual(d, { host: 'a', guest: 'b', p: { a: { sent: 4 }, b: { sent: 1 } } });
  d = setAt(d, '/p/b', null);
  assert.deepEqual(d.p, { a: { sent: 4 } });
  assert.equal(setAt(d, '/', null), null);
});

test('both players get the same pieces from the same room + round', () => {
  const a = new Game(seededRng('ABCD:1'));
  const b = new Game(seededRng('ABCD:1'));
  const c = new Game(seededRng('ABCD:2'));
  const take = (g) => Array.from({ length: 30 }, () => g.takeNext()).join('');
  const seqA = take(a);
  assert.equal(seqA, take(b));
  assert.notEqual(seqA, take(c));
});
