// Game rules: falling piece, gravity, lock, line clear, score, level, hold.
// No DOM code here, so the logic can be tested with Node.
import { COLS, HIDDEN, createBoard, collides, merge, clearLines } from './board.js';
import { SHAPES, TYPE_ID, getKicks, createBag } from './pieces.js';
import { scoreFor, attackFor } from './scoring.js';

export const GARBAGE_ID = 8; // gray rows sent by the opponent (versus)
const GARBAGE_PER_LOCK = 8; // at most this many garbage rows rise per piece
const LINES_PER_LEVEL = 10;
const LOCK_DELAY_MS = 500;
const MAX_LOCK_RESETS = 15;
const NEXT_COUNT = 3;
const MAX_LEVEL_BY_TIME = 20; // gravityMs() stops getting faster here

// Time (ms) for a piece to fall one row at a given level.
export function gravityMs(level) {
  const l = Math.min(level, 20);
  return Math.pow(0.8 - (l - 1) * 0.007, l - 1) * 1000;
}

export class Game {
  constructor(rng = Math.random) {
    this.rng = rng;
    // Called with (name, detail) for sounds/effects: 'move', 'rotate', 'hardDrop', 'hold',
    // 'lock', 'clear' (lines), 'levelUp' (level), 'gameOver',
    // 'action' (clear info: spin / b2b / combo, for the text popup), 'attack' (lines sent),
    // 'garbage' (rows that rose).
    this.onEvent = () => {};
    // Versus: when > 0 the level (fall speed) goes up by 1 every this many ms of play time,
    // instead of every 10 lines. Both players then speed up at the same moment.
    this.speedUpEveryMs = 0;
    this.reset();
  }

  reset() {
    this.board = createBoard();
    this.nextPiece = createBag(this.rng);
    this.queue = Array.from({ length: NEXT_COUNT }, () => this.nextPiece());
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.elapsed = 0; // ms of play time this game (stops while paused or over)
    this.holdType = null;
    this.holdUsed = false;
    this.over = false;
    this.paused = false;
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lastClear = 0;
    this.combo = -1; // -1: last piece cleared nothing. 0: first clear. 1+: combo
    this.b2b = false; // last line clear was a 4-line clear or a spin
    this.lastRotate = null; // kick index of the last move if it was a rotation, else null
    this.incoming = []; // versus: garbage waiting to rise, [{ lines, hole }]
    this.sent = 0; // versus: garbage lines sent this game (after cancelling)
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
    this.lastRotate = null;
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
    this.lastRotate = null; // the piece moved after rotating: not a spin any more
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
    const kicks = getKicks(this.piece.type, from, to);
    for (let k = 0; k < kicks.length; k++) {
      const [dx, dy] = kicks[k];
      const nx = this.piece.x + dx;
      const ny = this.piece.y + dy;
      if (!this.collidesAt(nx, ny, to)) {
        this.piece.x = nx;
        this.piece.y = ny;
        this.piece.rot = to;
        this.lastRotate = k;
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

  // Was the piece spun into place? Checked just before it locks.
  // T piece: 3 of the 4 corners around its center are filled (walls count).
  //   'T' if both corners on the pointy side are filled (or the last, biggest kick was used), else 'mini'.
  // Other pieces (S, Z, J, L, I): it can't move left, right or up = stuck in place -> 'spin'.
  // Only counts if the last thing the player did was a rotation.
  detectSpin() {
    if (this.lastRotate === null || this.piece.type === 'O') return null;
    const { type, x, y, rot } = this.piece;
    if (type === 'T') {
      const filled = (c, r) => {
        const bx = x + c, by = y + r;
        return bx < 0 || bx >= COLS || by >= this.board.length || Boolean(this.board[by][bx]);
      };
      const corners = [[0, 0], [2, 0], [2, 2], [0, 2]].map(([c, r]) => filled(c, r)); // TL, TR, BR, BL
      if (corners.filter(Boolean).length < 3) return null;
      const front = [[0, 1], [1, 2], [2, 3], [3, 0]][rot]; // the two corners the T points at
      return (corners[front[0]] && corners[front[1]]) || this.lastRotate === 4 ? 'T' : 'mini';
    }
    const stuck = this.collidesAt(x - 1, y, rot) && this.collidesAt(x + 1, y, rot) && this.collidesAt(x, y - 1, rot);
    return stuck ? 'spin' : null;
  }

  // Versus: the opponent sent `lines` garbage rows (one hole column per attack).
  receiveGarbage(lines, rng = Math.random) {
    if (lines > 0) this.incoming.push({ lines, hole: Math.floor(rng() * COLS) });
  }

  pendingGarbage() {
    return this.incoming.reduce((n, g) => n + g.lines, 0);
  }

  // Push garbage rows up from the bottom. Returns false if the stack was pushed off the top.
  riseGarbage() {
    let budget = GARBAGE_PER_LOCK;
    while (budget > 0 && this.incoming.length) {
      const g = this.incoming[0];
      const n = Math.min(g.lines, budget);
      g.lines -= n;
      budget -= n;
      if (g.lines === 0) this.incoming.shift();
      if (this.board.slice(0, n).some((row) => row.some(Boolean))) return false;
      this.board.splice(0, n);
      for (let i = 0; i < n; i++) {
        const row = Array(COLS).fill(GARBAGE_ID);
        row[g.hole] = 0;
        this.board.push(row);
      }
      this.onEvent('garbage', n);
    }
    return true;
  }

  lock() {
    const spin = this.detectSpin();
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
      const hard = cleared === 4 || spin !== null; // "difficult" clear: keeps back-to-back going
      const b2b = hard && this.b2b;
      this.b2b = hard;
      this.combo++;
      const perfect = this.board.every((row) => row.every((v) => !v));
      const info = { lines: cleared, spin, b2b, combo: this.combo, perfect, type: this.piece.type };
      info.points = scoreFor(info, this.level);
      // Attack first cancels garbage that is waiting to rise, the rest goes to the opponent.
      let attack = attackFor(info);
      while (attack > 0 && this.incoming.length) {
        const g = this.incoming[0];
        const n = Math.min(g.lines, attack);
        g.lines -= n;
        attack -= n;
        if (g.lines === 0) this.incoming.shift();
      }
      info.sent = attack;
      this.sent += attack;
      this.score += info.points;
      this.lines += cleared;
      const level = this.speedUpEveryMs > 0 ? this.level : 1 + Math.floor(this.lines / LINES_PER_LEVEL);
      this.onEvent('clear', cleared);
      this.onEvent('action', info);
      if (attack > 0) this.onEvent('attack', attack);
      if (level > this.level) this.onEvent('levelUp', level);
      this.level = level;
    } else {
      this.combo = -1;
      if (spin) this.onEvent('action', { type: this.piece.type, lines: 0, spin, b2b: false, combo: -1, perfect: false, points: 0, sent: 0 });
      this.onEvent('lock');
      if (!this.riseGarbage()) {
        this.over = true;
        this.onEvent('gameOver');
        return;
      }
    }
    this.holdUsed = false;
    this.spawn(this.takeNext());
  }

  // Advance time by dt milliseconds.
  update(dt) {
    if (!this.canAct()) return;
    this.elapsed += dt;
    if (this.speedUpEveryMs > 0) {
      const level = Math.min(MAX_LEVEL_BY_TIME, 1 + Math.floor(this.elapsed / this.speedUpEveryMs));
      if (level > this.level) { this.level = level; this.onEvent('levelUp', level); }
    }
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
