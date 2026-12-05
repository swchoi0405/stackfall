import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, toFields, fromDocument, NAME_MAX } from '../src/leaderboard.js';

test('cleanName trims, collapses spaces and limits length', () => {
  assert.equal(cleanName('  승우   최 '), '승우 최');
  assert.equal(cleanName('a\u0000b\tc'), 'abc');
  assert.equal([...cleanName('가'.repeat(30))].length, NAME_MAX);
  assert.equal(cleanName(undefined), '');
});

test('score entry round-trips through Firestore fields', () => {
  const fields = toFields({ name: '승우', score: 1234.7, lines: 12, level: 2 }, new Date('2026-12-06T00:00:00Z'));
  assert.equal(fields.score.integerValue, '1234');
  assert.equal(fields.createdAt.timestampValue, '2026-12-06T00:00:00.000Z');
  assert.deepEqual(fromDocument({ fields }), { name: '승우', score: 1234, lines: 12, level: 2 });
});
