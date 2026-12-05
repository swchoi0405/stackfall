// Keyboard, on-screen button and touch gesture controls.
// Keyboard and buttons go through the same press()/release() so holding a button
// behaves exactly like holding a key (auto-repeat for left/right/down).
import { COLS } from './board.js';

const DAS_MS = 160; // delay before a held left/right starts repeating
const ARR_MS = 45; // repeat interval while held
const SOFT_MS = 40; // soft drop repeat interval

// Keyboard key -> action name
const KEY_ACTION = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowDown: 'down',
  ArrowUp: 'rotateCW',
  KeyX: 'rotateCW',
  KeyZ: 'rotateCCW',
  Space: 'hardDrop',
  KeyC: 'hold',
  ShiftLeft: 'hold',
  ShiftRight: 'hold',
  KeyP: 'pause',
  Escape: 'pause',
  KeyR: 'primary',
  Enter: 'primary',
};

export function setupInput(game, buttonsEl, actions) {
  const held = new Set(); // actions currently held down
  let dir = 0; // -1 left, +1 right, 0 none
  let dasTimer = 0;
  let arrTimer = 0;
  let softTimer = 0;

  const move = (d) => (d < 0 ? game.moveLeft() : game.moveRight());

  function press(action) {
    if (held.has(action)) return;
    held.add(action);

    if (!actions.isPlaying()) {
      if (action === 'pause') actions.pause();
      if (action === 'primary' || action === 'hardDrop') actions.primary();
      return;
    }

    switch (action) {
      case 'left':
      case 'right':
        dir = action === 'left' ? -1 : 1;
        dasTimer = 0;
        arrTimer = 0;
        move(dir);
        break;
      case 'down': game.softDrop(); softTimer = 0; break;
      case 'rotateCW': game.rotate(1); break;
      case 'rotateCCW': game.rotate(-1); break;
      case 'hardDrop': game.hardDrop(); break;
      case 'hold': game.hold(); break;
      case 'pause': actions.pause(); break;
      case 'primary': actions.primary(); break;
    }
  }

  function release(action) {
    held.delete(action);
    if (action === 'left' && dir === -1) dir = held.has('right') ? 1 : 0;
    if (action === 'right' && dir === 1) dir = held.has('left') ? -1 : 0;
  }

  // ---------- Keyboard ----------
  window.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return; // typing a nickname, not playing
    const action = KEY_ACTION[e.code];
    if (!action) return;
    e.preventDefault();
    if (!e.repeat) press(action);
  });
  window.addEventListener('keyup', (e) => {
    const action = KEY_ACTION[e.code];
    if (action) release(action);
  });
  window.addEventListener('blur', () => {
    held.clear();
    dir = 0;
  });

  // ---------- On-screen buttons (phone) ----------
  // Each button has data-action="left" etc.
  for (const btn of buttonsEl.querySelectorAll('[data-action]')) {
    const action = btn.dataset.action;
    const down = (e) => {
      e.preventDefault();
      btn.setPointerCapture?.(e.pointerId);
      btn.classList.add('pressed');
      navigator.vibrate?.(8);
      press(action);
    };
    const up = () => {
      btn.classList.remove('pressed');
      release(action);
    };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
    btn.addEventListener('contextmenu', (e) => e.preventDefault()); // no long-press menu
  }

  // Called every frame to repeat held moves.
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
    if (held.has('down')) {
      softTimer += dt;
      while (softTimer >= SOFT_MS) {
        softTimer -= SOFT_MS;
        game.softDrop();
      }
    }
  }

  return { update };
}

// ---------- Gesture mode (phone) ----------
// Drag left/right: the piece follows your finger, one column per cell width.
// Drag down: soft drop.   Quick flick down: hard drop.
// Tap: rotate (left third of the board = counter-clockwise).   Swipe up: hold.
export function setupGestures(game, boardEl, actions) {
  let t = null;

  boardEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !actions.isPlaying() || !actions.gestureMode()) return;
    e.preventDefault();
    boardEl.setPointerCapture(e.pointerId);
    t = { id: e.pointerId, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, time: performance.now(), moved: false };
  });

  boardEl.addEventListener('pointermove', (e) => {
    if (!t || e.pointerId !== t.id) return;
    const cellPx = boardEl.getBoundingClientRect().width / COLS;
    const dxTotal = Math.abs(e.clientX - t.sx);
    const dyTotal = e.clientY - t.sy;
    // Horizontal: move one column each time the finger passes one cell width
    while (e.clientX - t.lx >= cellPx) { game.moveRight(); t.lx += cellPx; t.moved = true; }
    while (t.lx - e.clientX >= cellPx) { game.moveLeft(); t.lx -= cellPx; t.moved = true; }
    // Vertical: soft drop only while the drag is mostly downward
    if (dyTotal > dxTotal) {
      while (e.clientY - t.ly >= cellPx) { game.softDrop(); t.ly += cellPx; t.moved = true; }
    } else {
      t.ly = e.clientY;
    }
  });

  const end = (e) => {
    if (!t || e.pointerId !== t.id) return;
    const rect = boardEl.getBoundingClientRect();
    const cellPx = rect.width / COLS;
    const dx = e.clientX - t.sx;
    const dy = e.clientY - t.sy;
    const dt = performance.now() - t.time;
    if (e.type === 'pointerup') {
      if (dy > cellPx * 2 && dt < 250 && Math.abs(dx) < dy) {
        game.hardDrop(); // quick flick down
      } else if (-dy > cellPx * 2.5 && Math.abs(dx) < -dy) {
        game.hold(); // swipe up
      } else if (!t.moved && Math.abs(dx) < 12 && Math.abs(dy) < 12 && dt < 300) {
        game.rotate(e.clientX - rect.left < rect.width / 3 ? -1 : 1); // tap
      }
    }
    t = null;
  };
  boardEl.addEventListener('pointerup', end);
  boardEl.addEventListener('pointercancel', end);
}
