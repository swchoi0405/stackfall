import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, GARBAGE_ID } from '../src/game.js';
import { scoreFor, attackFor, actionText, MAX_POINTS_PER_LINE } from '../src/scoring.js';
import { COLS, TOTAL_ROWS } from '../src/board.js';
import { plausibleScore } from '../src/leaderboard.js';

const B = TOTAL_ROWS - 1; // bottom row index

// Board with a T-slot at columns 3-5 near the bottom (a T-spin double setup).
function tsdGame() {
  const g = new Game(() => 0.5);
  g.board[B] = Array(COLS).fill(1); g.board[B][4] = 0;
  g.board[B - 1] = Array(COLS).fill(1); g.board[B - 1][3] = 0; g.board[B - 1][4] = 0; g.board[B - 1][5] = 0;
  g.board[B - 2][3] = 1; // overhang
  g.piece = { type: 'T', rot: 1, x: 3, y: B - 2 };
  g.lastRotate = null;
  return g;
}

test('T-spin double is detected and scored', () => {
  const g = tsdGame();
  const seen = [];
  g.onEvent = (n, d) => { if (n === 'action') seen.push(d); };
  assert.ok(g.rotate(1));
  g.hardDrop();
  assert.equal(g.lastClear, 2);
  assert.equal(seen[0].spin, 'T');
  assert.equal(seen[0].points, 1200);
  assert.equal(g.sent, 4);
  assert.deepEqual(actionText(seen[0], 'T'), ['T-SPIN DOUBLE']);
});

test('moving after the rotation means no spin', () => {
  const g = tsdGame();
  g.piece = { type: 'T', rot: 2, x: 3, y: B - 3 }; // dropped straight in, no rotation
  g.hardDrop();
  assert.equal(g.lastClear, 2);
  assert.equal(g.sent, 1); // plain double: 1 line sent
});

test('incoming garbage is cancelled by an attack first', () => {
  const g = tsdGame();
  g.receiveGarbage(3);
  g.rotate(1);
  g.hardDrop();
  assert.equal(g.pendingGarbage(), 0);
  assert.equal(g.sent, 1); // 4 attack - 3 cancelled
});

test('garbage rises when a piece locks without clearing', () => {
  const g = new Game(() => 0.5);
  g.receiveGarbage(3, () => 0); // hole in column 0
  g.hardDrop();
  for (let r = B; r > B - 3; r--) {
    assert.equal(g.board[r][0], 0);
    assert.ok(g.board[r].slice(1).every((v) => v === GARBAGE_ID));
  }
  assert.equal(g.pendingGarbage(), 0);
});

test('garbage that pushes the stack off the top ends the game', () => {
  const g = new Game(() => 0.5);
  g.board[2][0] = 1; // a block in the top visible row
  g.receiveGarbage(3);
  g.hardDrop();
  assert.equal(g.over, true);
});

test('points and attack tables', () => {
  assert.equal(scoreFor({ lines: 4, spin: null, b2b: false, combo: 0 }, 1), 800);
  assert.equal(scoreFor({ lines: 4, spin: null, b2b: true, combo: 0 }, 2), 2400);
  assert.equal(scoreFor({ lines: 1, spin: null, b2b: false, combo: 3 }, 1), 250);
  assert.equal(scoreFor({ lines: 2, spin: 'spin', b2b: false, combo: 0 }, 1), 400);
  assert.equal(attackFor({ lines: 4, spin: null, b2b: true, combo: 0 }), 5);
  assert.equal(attackFor({ lines: 1, spin: null, b2b: false, combo: 5 }), 2);
  assert.equal(attackFor({ lines: 2, spin: 'spin', b2b: false, combo: 0 }), 2);
  assert.equal(attackFor({ lines: 1, spin: null, b2b: false, combo: 0, perfect: true }), 10);
  assert.equal(attackFor({ lines: 0, spin: 'T' }), 0);
});

test('the biggest bonus per line still passes the leaderboard check', () => {
  // Every clear a back-to-back T-spin single with a full combo, 9 lines at level 1.
  const per = scoreFor({ lines: 1, spin: 'T', b2b: true, combo: 99 }, 1);
  assert.equal(per, MAX_POINTS_PER_LINE);
  assert.ok(plausibleScore({ score: per * 9 + 9 * 170, lines: 9, level: 1 }));
  assert.ok(!plausibleScore({ score: per * 9 + 9 * 170 + 4001, lines: 9, level: 1 }));
});
