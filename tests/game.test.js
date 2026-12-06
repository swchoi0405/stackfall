import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, gravityMs } from '../src/game.js';
import { SHAPES, PIECE_TYPES, createBag } from '../src/pieces.js';
import { createBoard, clearLines, collides, COLS, TOTAL_ROWS, HIDDEN } from '../src/board.js';

// Deterministic RNG for repeatable tests
function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

test('every piece has 4 cells in every rotation', () => {
  for (const t of PIECE_TYPES) {
    for (const m of SHAPES[t]) {
      assert.equal(m.flat().filter(Boolean).length, 4, t);
    }
  }
});

test('rotation states are correct', () => {
  // T state 1 (R) points right, state 2 points down
  assert.deepEqual(SHAPES.T[1], [[0, 1, 0], [0, 1, 1], [0, 1, 0]]);
  assert.deepEqual(SHAPES.T[2], [[0, 0, 0], [1, 1, 1], [0, 1, 0]]);
  // I state 1 is vertical in column 2
  assert.deepEqual(SHAPES.I[1].map((r) => r[2]), [1, 1, 1, 1]);
});

test('7-bag gives each type once per 7 pieces', () => {
  const next = createBag(seeded(42));
  for (let round = 0; round < 5; round++) {
    const seen = Array.from({ length: 7 }, next).sort();
    assert.deepEqual(seen, [...PIECE_TYPES].sort());
  }
});

test('clearLines removes full rows and shifts down', () => {
  const b = createBoard();
  b[TOTAL_ROWS - 1].fill(1);
  b[TOTAL_ROWS - 2][0] = 5;
  assert.equal(clearLines(b), 1);
  assert.equal(b[TOTAL_ROWS - 1][0], 5);
  assert.ok(b[TOTAL_ROWS - 2].every((v) => v === 0));
});

test('new piece spawns visible and centered', () => {
  const g = new Game(seeded(1));
  assert.equal(g.over, false);
  assert.equal(g.piece.y, 1);
  assert.ok(g.piece.x >= 3 && g.piece.x <= 4);
});

test('piece cannot move through the wall', () => {
  const g = new Game(seeded(1));
  for (let i = 0; i < 20; i++) g.moveLeft();
  const m = g.matrix();
  const minCol = Math.min(...m.flatMap((row) => row.map((v, c) => (v ? c : 99))));
  assert.equal(g.piece.x + minCol, 0);
});

test('hard drop locks the piece at the bottom and adds score', () => {
  const g = new Game(seeded(1));
  const type = g.piece.type;
  const dist = g.hardDrop();
  assert.ok(dist > 0);
  assert.equal(g.score, dist * 2);
  assert.ok(g.board[TOTAL_ROWS - 1].some((v) => v !== 0));
  assert.notEqual(g.piece, null);
  assert.equal(typeof type, 'string');
});

test('clearing a line gives 100 x level points', () => {
  const g = new Game(seeded(1));
  g.board[TOTAL_ROWS - 1] = Array(COLS).fill(2);
  g.board[TOTAL_ROWS - 1][0] = 0;
  // Force an I piece placed vertically in column 0
  g.piece = { type: 'I', rot: 1, x: -2, y: 0 };
  const before = g.score;
  const dist = g.hardDrop();
  assert.equal(g.lines, 1);
  assert.equal(g.score - before, dist * 2 + 100);
});

test('gravity drops the piece over time and lock delay locks it', () => {
  const g = new Game(seeded(1));
  const y0 = g.piece.y;
  g.update(gravityMs(1) + 1);
  assert.equal(g.piece.y, y0 + 1);
  for (let i = 0; i < 200; i++) g.update(100);
  assert.ok(g.board.some((row) => row.some((v) => v !== 0)));
});

test('hold swaps once per piece', () => {
  const g = new Game(seeded(1));
  const first = g.piece.type;
  assert.equal(g.hold(), true);
  assert.equal(g.holdType, first);
  assert.equal(g.hold(), false);
});

test('T rotates next to a wall using a kick', () => {
  const g = new Game(seeded(1));
  g.piece = { type: 'T', rot: 1, x: -1, y: 10 }; // R state, stem touching left wall
  assert.equal(g.rotate(1), true);
  assert.equal(g.piece.rot, 2);
});

test('stack reaching the top ends the game', () => {
  const g = new Game(seeded(1));
  for (let y = HIDDEN; y < TOTAL_ROWS; y++) {
    g.board[y] = Array(COLS).fill(3);
    g.board[y][y % COLS] = 0; // keep rows from clearing
  }
  for (let i = 0; i < 5 && !g.over; i++) g.hardDrop();
  assert.equal(g.over, true);
});

test('level speeds up gravity', () => {
  assert.ok(gravityMs(1) === 1000);
  assert.ok(gravityMs(5) < gravityMs(1));
  assert.ok(gravityMs(15) < gravityMs(10));
});

test('cells above the board count as a collision (ceiling)', () => {
  const b = createBoard();
  const dot = [[1]];
  assert.equal(collides(b, dot, 0, 0), false); // top hidden row is inside the board
  assert.equal(collides(b, dot, 0, -1), true);
  assert.equal(collides(b, dot, 0, TOTAL_ROWS), true); // floor
  assert.equal(collides(b, dot, -1, 0), true); // left wall
  assert.equal(collides(b, dot, COLS, 0), true); // right wall
});

test('nearly full board never throws, the game just ends', () => {
  // Seeded stress test: stack up to the top of the visible area, then mash random inputs.
  for (let s = 1; s <= 300; s++) {
    const rnd = seeded(s);
    const g = new Game(seeded(s + 7));
    const top = HIDDEN + Math.floor(rnd() * 4);
    for (let y = top; y < TOTAL_ROWS; y++) {
      g.board[y] = Array.from({ length: COLS }, () => (rnd() < 0.8 ? 3 : 0));
      g.board[y][Math.floor(rnd() * COLS)] = 0; // one hole per row so nothing clears
    }
    g.spawn(g.piece.type);
    for (let i = 0; i < 40 && !g.over; i++) {
      const a = Math.floor(rnd() * 7);
      if (a === 0) g.moveLeft();
      else if (a === 1) g.moveRight();
      else if (a === 2) g.rotate(1);
      else if (a === 3) g.rotate(-1);
      else if (a === 4) g.softDrop();
      else if (a === 5) g.update(600);
      else g.hardDrop();
    }
  }
});

test('emits events for sound effects', () => {
  const g = new Game(() => 0);
  const events = [];
  g.onEvent = (name, detail) => events.push([name, detail]);
  g.rotate(1);
  g.hardDrop();
  assert.ok(events.some(([n]) => n === 'rotate'));
  assert.ok(events.some(([n]) => n === 'hardDrop'));
  assert.ok(events.some(([n]) => n === 'lock' || n === 'clear'));
});

test('I piece rotates off the right wall using a kick', () => {
  const g = new Game(seeded(1));
  g.piece = { type: 'I', rot: 1, x: 7, y: 10 }; // vertical, in the last column
  assert.equal(g.rotate(1), true);
  assert.equal(g.piece.rot, 2);
  assert.equal(g.collidesAt(g.piece.x, g.piece.y, g.piece.rot), false);
});

test('clearing four lines gives 800 x level points', () => {
  const g = new Game(seeded(1));
  for (let k = 1; k <= 4; k++) {
    g.board[TOTAL_ROWS - k] = Array(COLS).fill(2);
    g.board[TOTAL_ROWS - k][0] = 0;
  }
  g.piece = { type: 'I', rot: 1, x: -2, y: 0 };
  const before = g.score;
  const dist = g.hardDrop();
  assert.equal(g.lines, 4);
  assert.equal(g.score - before, dist * 2 + 800);
});

test('tenth line raises the level and emits levelUp', () => {
  const g = new Game(seeded(1));
  const events = [];
  g.onEvent = (name, detail) => events.push([name, detail]);
  g.lines = 9;
  g.board[TOTAL_ROWS - 1] = Array(COLS).fill(2);
  g.board[TOTAL_ROWS - 1][0] = 0;
  g.piece = { type: 'I', rot: 1, x: -2, y: 0 };
  g.hardDrop();
  assert.equal(g.level, 2);
  assert.deepEqual(events.find(([n]) => n === 'levelUp'), ['levelUp', 2]);
});

test('paused game ignores input and gravity', () => {
  const g = new Game(seeded(1));
  g.togglePause();
  const { x, y } = g.piece;
  assert.equal(g.moveLeft(), false);
  assert.equal(g.rotate(1), false);
  g.update(5000);
  assert.deepEqual([g.piece.x, g.piece.y], [x, y]);
  g.togglePause();
  assert.equal(g.moveLeft(), true);
});

test('moveToward slides the piece to the mouse column and stops at walls', () => {
  const g = new Game(seeded(3));
  g.piece = { type: 'O', rot: 0, x: 4, y: 5 }; // O fills board cols 4,5
  assert.equal(g.centerX(), 5);
  g.moveToward(5.3); // under half a cell away: stay
  assert.equal(g.centerX(), 5);
  g.moveToward(7.4); // nearest whole position is 7
  assert.equal(g.centerX(), 7);
  g.moveToward(8.1);
  assert.equal(g.centerX(), 8);
  g.moveToward(100); // far right: stops at the wall
  assert.equal(g.centerX(), COLS - 1);
  g.moveToward(-5);
  assert.equal(g.centerX(), 1);
  g.paused = true;
  assert.equal(g.moveToward(9), 0);
});
