// Keyboard, on-screen button and touch gesture controls.
// Keyboard and buttons go through the same press()/release() so holding a button
// behaves exactly like holding a key (auto-repeat for left/right/down).
import { COLS } from './board.js';

// Timing comes from the control settings (src/settings.js); these are only the fallbacks.
// das: delay before a held left/right starts repeating, arr: repeat interval (0 = slide to the wall),
// sdf: soft drop repeat interval (0 = straight to the floor). All in ms.
const DEFAULT_TIMING = { das: 160, arr: 45, sdf: 40 };
// getSettings() returns { das, arr, sdf, keys } and is read on every use, so changes apply at once.
// keys = { action: [code, ...] } -> { code: action }; falls back to the default layout.
function buildKeyMap(keys) {
  if (!keys) return KEY_ACTION;
  const map = {};
  for (const [action, codes] of Object.entries(keys)) for (const c of codes) map[c] = action;
  return map;
}

export function setupInput(game, buttonsEl, actions, getSettings = () => DEFAULT_TIMING) {
  let keyMapCache = null;
  let keyMapFor = null;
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
      case 'rotate180': game.rotate(2); break;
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
  const actionFor = (code) => {
    const s = getSettings();
    if (keyMapFor !== s.keys) { keyMapFor = s.keys; keyMapCache = buildKeyMap(s.keys); }
    return keyMapCache[code];
  };
  window.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return; // typing a nickname, not playing
    const action = actionFor(e.code);
    if (!action) return;
    e.preventDefault();
    if (!e.repeat) press(action);
  });
  window.addEventListener('keyup', (e) => {
    const action = actionFor(e.code);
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
    const { das, arr, sdf } = { ...DEFAULT_TIMING, ...getSettings() };
    if (dir !== 0) {
      dasTimer += dt;
      if (dasTimer >= das) {
        if (arr <= 0) {
          while (move(dir)); // ARR 0: slide all the way to the wall
        } else {
          arrTimer += dt;
          while (arrTimer >= arr) {
            arrTimer -= arr;
            if (!move(dir)) break;
          }
        }
      }
    }
    if (held.has('down')) {
      if (sdf <= 0) {
        while (game.softDrop()); // straight to the floor (no lock, unlike hard drop)
      } else {
        softTimer += dt;
        while (softTimer >= sdf) {
          softTimer -= sdf;
          game.softDrop();
        }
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

// ---------- Mouse (PC) ----------
// Move the mouse over the board: the piece follows the cursor's column.
// Left click: rotate.  Right click: rotate the other way.  Wheel down: soft drop.
// Wheel up: hold.  Middle click (wheel button): hard drop.
// Only reacts to a real mouse on the board itself, so clicks on buttons, the
// HOLD box or the overlay never turn into game moves; touch and pen are left
// to setupGestures.
const WHEEL_STEP = 50; // wheel distance (px) per soft drop row
const WHEEL_HOLD_GAP_MS = 400; // one hold per wheel-up flick

export function setupMouse(game, boardEl, actions) {
  let wheelAcc = 0;
  let lastHold = -Infinity;
  const isMouse = (e) => e.pointerType === 'mouse';

  const colAt = (e) => {
    const r = boardEl.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * COLS;
  };

  boardEl.addEventListener('pointermove', (e) => {
    if (!isMouse(e) || !actions.isPlaying()) return;
    game.moveToward(colAt(e));
  });

  boardEl.addEventListener('pointerdown', (e) => {
    if (!isMouse(e) || !actions.isPlaying()) return;
    e.preventDefault(); // no text selection / middle-click autoscroll
    if (e.button === 0) game.rotate(1);
    else if (e.button === 2) game.rotate(-1);
    else if (e.button === 1) game.hardDrop();
  });
  // Some browsers start autoscroll on middle mousedown even after pointerdown
  boardEl.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  boardEl.addEventListener('auxclick', (e) => e.preventDefault());
  boardEl.addEventListener('contextmenu', (e) => e.preventDefault()); // right click = rotate, not a menu

  boardEl.addEventListener('wheel', (e) => {
    if (!actions.isPlaying()) return;
    e.preventDefault(); // don't scroll the page while playing
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    if ((px > 0) !== (wheelAcc > 0)) wheelAcc = 0; // direction changed
    wheelAcc += px;
    while (wheelAcc >= WHEEL_STEP) {
      wheelAcc -= WHEEL_STEP;
      game.softDrop();
    }
    if (wheelAcc <= -WHEEL_STEP) {
      wheelAcc = 0;
      const now = performance.now();
      if (now - lastHold > WHEEL_HOLD_GAP_MS) game.hold();
      lastHold = now; // a long touchpad swipe keeps extending the gap
    }
  }, { passive: false });
}
