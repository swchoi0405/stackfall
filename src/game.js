// Game rules: falling piece, gravity, lock, line clear, score, level, hold.
// No DOM code here, so the logic can be tested with Node.
import { COLS, HIDDEN, createBoard, collides, merge, clearLines } from './board.js';
import { SHAPES, TYPE_ID, getKicks, createBag } from './pieces.js';

const LINE_SCORES = [0, 100, 300, 500, 800]; // x level
const LINES_PER_LEVEL = 10;
const LOCK_DELAY_MS = 500;
const MAX_LOCK_RESETS = 15;
const NEXT_COUNT = 3;

// Time (ms) for a piece to fall one row at a given level.
export function gravityMs(level) {
  const l = Math.min(level, 20);
  return Math.pow(0.8 - (l - 1) * 0.007, l - 1) * 1000;
}

export class Game {
  constructor(rng = Math.random) {
    this.rng = rng;
    // Called with (name, detail) for sounds/effects: 'move', 'rotate', 'hardDrop', 'hold',
    // 'lock', 'clear' (lines), 'levelUp' (level), 'gameOver'.
    this.onEvent = () => {};
    this.reset();
  }

  reset() {
    this.board = createBoard();
    this.nextPiece = createBag(this.rng);
    this.queue = Array.from({ length: NEXT_COUNT }, () => this.nextPiece());
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.holdType = null;
    this.holdUsed = false;
    this.over = false;
    this.paused = false;
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lastClear = 0;
    this.spawn(this.takeNext());
  }

  takeNext() {
    const type = this.queue.shift();
    this.queue.push(this.nextPiece());
    return type;
  }

  spawn(type) {
    const size = SHAPES[type][0].length;
    this.piece = { type, rot: 0, x: Math.floor((COLS - size) / 2), y: 0 };
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    if (this.collidesAt(this.piece.x, this.piece.y, 0)) {
      this.over = true; // no room to spawn
      this.onEvent('gameOver');
      return;
    }
    this.tryMove(0, 1); // step into view right away
  }

  matrix(rot = this.piece.rot) {
    return SHAPES[this.piece.type][rot];
  }

  collidesAt(x, y, rot) {
    return collides(this.board, this.matrix(rot), x, y);
  }

  onGround() {
    return this.collidesAt(this.piece.x, this.piece.y + 1, this.piece.rot);
  }

  // A successful move or rotation on the ground restarts the lock timer (limited times).
  touchLock() {
    if (this.lockResets < MAX_LOCK_RESETS && this.onGround()) {
      this.lockTimer = 0;
      this.lockResets++;
    }
  }

  tryMove(dx, dy) {
    const { x, y, rot } = this.piece;
    if (this.collidesAt(x + dx, y + dy, rot)) return false;
    this.piece.x += dx;
    this.piece.y += dy;
    return true;
  }

  canAct() {
    return !this.over && !this.paused;
  }

  moveLeft() {
    if (this.canAct() && this.tryMove(-1, 0)) { this.touchLock(); this.onEvent('move'); return true; }
    return false;
  }

  moveRight() {
    if (this.canAct() && this.tryMove(1, 0)) { this.touchLock(); this.onEvent('move'); return true; }
    return false;
  }

  // Horizontal middle of the piece's filled cells, in columns (board left edge = 0).
  // e.g. an O piece filling columns 4 and 5 -> 5.0
  centerX() {
    const m = this.matrix();
    let min = Infinity, max = -Infinity;
    m.forEach((row) => row.forEach((v, c) => { if (v) { min = Math.min(min, c); max = Math.max(max, c); } }));
    return this.piece.x + (min + max + 1) / 2;
  }

  // Slide the piece toward column position `col` (mouse control), stopping at walls/blocks.
  // Moves only when the target is at least half a cell away, so it doesn't jitter.
  moveToward(col) {
    if (!this.canAct()) return 0;
    let moved = 0;
    while (col - this.centerX() >= 0.5 && this.moveRight()) moved++;
    while (this.centerX() - col > 0.5 && this.moveLeft()) moved--;
    return moved;
  }

  // dir = +1 clockwise, -1 counter-clockwise
  rotate(dir) {
    if (!this.canAct()) return false;
    const from = this.piece.rot;
    const to = (from + dir + 4) % 4;
    for (const [dx, dy] of getKicks(this.piece.type, from, to)) {
      const nx = this.piece.x + dx;
      const ny = this.piece.y + dy;
      if (!this.collidesAt(nx, ny, to)) {
        this.piece.x = nx;
        this.piece.y = ny;
        this.piece.rot = to;
        this.touchLock();
        this.onEvent('rotate');
        return true;
      }
    }
    return false;
  }

  softDrop() {
    if (!this.canAct()) return false;
    if (this.tryMove(0, 1)) {
      this.score += 1;
      this.fallTimer = 0;
      return true;
    }
    return false;
  }

  hardDrop() {
    if (!this.canAct()) return 0;
    let dist = 0;
    while (this.tryMove(0, 1)) dist++;
    this.score += dist * 2;
    this.onEvent('hardDrop', dist);
    this.lock();
    return dist;
  }

  hold() {
    if (!this.canAct() || this.holdUsed) return false;
    const current = this.piece.type;
    this.onEvent('hold');
    if (this.holdType) {
      const held = this.holdType;
      this.holdType = current;
      this.spawn(held);
    } else {
      this.holdType = current;
      this.spawn(this.takeNext());
    }
    this.holdUsed = true;
    return true;
  }

  togglePause() {
    if (!this.over) this.paused = !this.paused;
  }

  // Row where the piece would land (for the ghost preview).
  ghostY() {
    let y = this.piece.y;
    while (!this.collidesAt(this.piece.x, y + 1, this.piece.rot)) y++;
    return y;
  }

  lock() {
    const rows = merge(this.board, this.matrix(), this.piece.x, this.piece.y, TYPE_ID[this.piece.type]);
    // Locked completely above the visible area -> game over
    if (rows.every((r) => r < HIDDEN)) {
      this.over = true;
      this.onEvent('gameOver');
      return;
    }
    const cleared = clearLines(this.board);
    this.lastClear = cleared;
    if (cleared > 0) {
      this.score += LINE_SCORES[cleared] * this.level;
      this.lines += cleared;
      const level = 1 + Math.floor(this.lines / LINES_PER_LEVEL);
      this.onEvent('clear', cleared);
      if (level > this.level) this.onEvent('levelUp', level);
      this.level = level;
    } else {
      this.onEvent('lock');
    }
    this.holdUsed = false;
    this.spawn(this.takeNext());
  }

  // Advance time by dt milliseconds.
  update(dt) {
    if (!this.canAct()) return;
    if (this.onGround()) {
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY_MS) this.lock();
      return;
    }
    this.lockTimer = 0;
    this.fallTimer += dt;
    const g = gravityMs(this.level);
    while (this.fallTimer >= g) {
      this.fallTimer -= g;
      if (!this.tryMove(0, 1)) break;
    }
  }
}
