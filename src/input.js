// Keyboard and touch controls.
import { COLS } from './board.js';

const DAS_MS = 160; // delay before a held left/right key starts repeating
const ARR_MS = 45; // repeat interval while held
const SOFT_MS = 40; // soft drop repeat interval

export function setupInput(game, boardEl, actions) {
  // ---------- Keyboard ----------
  const held = new Set();
  let dir = 0; // -1 left, +1 right, 0 none
  let dasTimer = 0;
  let arrTimer = 0;
  let softTimer = 0;

  const move = (d) => (d < 0 ? game.moveLeft() : game.moveRight());

  function startDir(d) {
    dir = d;
    dasTimer = 0;
    arrTimer = 0;
    move(d);
  }

  window.addEventListener('keydown', (e) => {
    const k = e.code;
    const handled = [
      'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Space',
      'KeyX', 'KeyZ', 'KeyC', 'ShiftLeft', 'ShiftRight', 'KeyP', 'Escape', 'KeyR', 'Enter',
    ];
    if (!handled.includes(k)) return;
    e.preventDefault();
    if (e.repeat) return;
    held.add(k);

    if (!actions.isPlaying()) {
      if (k === 'KeyP' || k === 'Escape') actions.pause();
      if (k === 'KeyR' || k === 'Enter' || k === 'Space') actions.primary();
      return;
    }

    switch (k) {
      case 'ArrowLeft': startDir(-1); break;
      case 'ArrowRight': startDir(1); break;
      case 'ArrowDown': game.softDrop(); softTimer = 0; break;
      case 'ArrowUp':
      case 'KeyX': game.rotate(1); break;
      case 'KeyZ': game.rotate(-1); break;
      case 'Space': game.hardDrop(); break;
      case 'KeyC':
      case 'ShiftLeft':
      case 'ShiftRight': game.hold(); break;
      case 'KeyP':
      case 'Escape': actions.pause(); break;
      case 'KeyR':
      case 'Enter': actions.primary(); break;
    }
  });

  window.addEventListener('keyup', (e) => {
    held.delete(e.code);
    if (e.code === 'ArrowLeft' && dir === -1) dir = held.has('ArrowRight') ? 1 : 0;
    if (e.code === 'ArrowRight' && dir === 1) dir = held.has('ArrowLeft') ? -1 : 0;
  });

  window.addEventListener('blur', () => {
    held.clear();
    dir = 0;
  });

  // Called every frame to repeat held keys.
  function update(dt) {
    if (!actions.isPlaying()) return;
    if (dir !== 0) {
      dasTimer += dt;
      if (dasTimer >= DAS_MS) {
        arrTimer += dt;
        while (arrTimer >= ARR_MS) {
          arrTimer -= ARR_MS;
          if (!move(dir)) break;
        }
      }
    }
    if (held.has('ArrowDown')) {
      softTimer += dt;
      while (softTimer >= SOFT_MS) {
        softTimer -= SOFT_MS;
        game.softDrop();
      }
    }
  }

  // ---------- Touch (pointer events) ----------
  // drag left/right: move one column per cell width
  // drag down: soft drop       fast flick down: hard drop
  // tap: rotate (left third of the board = counter-clockwise)
  // swipe up: hold
  let touch = null;

  boardEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !actions.isPlaying()) return;
    e.preventDefault();
    boardEl.setPointerCapture(e.pointerId);
    touch = { id: e.pointerId, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), moved: false };
  });

  boardEl.addEventListener('pointermove', (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    const cellPx = boardEl.getBoundingClientRect().width / COLS;
    while (e.clientX - touch.lx >= cellPx) { game.moveRight(); touch.lx += cellPx; touch.moved = true; }
    while (touch.lx - e.clientX >= cellPx) { game.moveLeft(); touch.lx -= cellPx; touch.moved = true; }
    while (e.clientY - touch.ly >= cellPx) { game.softDrop(); touch.ly += cellPx; touch.moved = true; }
  });

  const endTouch = (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    const rect = boardEl.getBoundingClientRect();
    const cellPx = rect.width / COLS;
    const dx = e.clientX - touch.sx;
    const dy = e.clientY - touch.sy;
    const dt = performance.now() - touch.t;

    if (e.type === 'pointerup') {
      if (dy > cellPx * 2 && dt < 250 && dy / dt > 0.6 && Math.abs(dx) < dy) {
        game.hardDrop();
      } else if (-dy > cellPx * 2.5 && Math.abs(dx) < -dy) {
        game.hold();
      } else if (!touch.moved && Math.abs(dx) < 12 && Math.abs(dy) < 12 && dt < 300) {
        const leftThird = e.clientX - rect.left < rect.width / 3;
        game.rotate(leftThird ? -1 : 1);
      }
    }
    touch = null;
  };
  boardEl.addEventListener('pointerup', endTouch);
  boardEl.addEventListener('pointercancel', endTouch);

  return { update };
}
