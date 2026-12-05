// Keyboard and on-screen button controls.
// Both go through the same press()/release() so holding a button
// behaves exactly like holding a key (auto-repeat for left/right/down).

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
