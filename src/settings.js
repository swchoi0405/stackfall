// Control settings: auto-repeat timing, key bindings, 180° rotation, ghost opacity.
// Saved in localStorage so they stay after closing the app.
// The settings screen is built from plain DOM (no inline scripts/styles, so the CSP still holds).

const STORE_KEY = 'stackfall-settings';

// Actions a key can be bound to, in the order shown on the settings screen.
export const ACTIONS = [
  ['left', '왼쪽 이동'],
  ['right', '오른쪽 이동'],
  ['down', '천천히 내리기'],
  ['hardDrop', '바로 내리기'],
  ['rotateCW', '오른쪽 회전'],
  ['rotateCCW', '왼쪽 회전'],
  ['rotate180', '180° 회전'],
  ['hold', '홀드'],
  ['pause', '일시정지'],
  ['primary', '시작 / 계속'],
];

// Up to 2 keys per action (KeyboardEvent.code values).
export const DEFAULT_KEYS = {
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  down: ['ArrowDown'],
  hardDrop: ['Space'],
  rotateCW: ['ArrowUp', 'KeyX'],
  rotateCCW: ['KeyZ'],
  rotate180: ['KeyA'],
  hold: ['KeyC', 'ShiftLeft'],
  pause: ['KeyP', 'Escape'],
  primary: ['Enter', 'KeyR'],
};

// Sliders: [key, label, min, max, step, default, unit text, text shown at 0]
export const SLIDERS = [
  ['das', 'DAS: 누르고 있을 때 반복 시작까지', 50, 300, 5, 160, 'ms', null],
  ['arr', 'ARR: 반복 간격', 0, 100, 5, 45, 'ms', '0 = 벽까지 바로'],
  ['sdf', '천천히 내리기 간격', 0, 100, 5, 40, 'ms', '0 = 바닥까지 바로'],
  ['ghost', '그림자 블록 진하기', 0, 100, 5, 45, '%', '0 = 안 보임'],
];

const DEFAULTS = {
  ...Object.fromEntries(SLIDERS.map((s) => [s[0], s[5]])),
  keys: DEFAULT_KEYS,
  button180: false, // phone: show a 180° rotate button
};

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// Read saved settings, falling back to defaults for anything missing or broken.
export function loadSettings(storage = globalThis.localStorage) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(STORE_KEY) || '{}') || {}; } catch { saved = {}; }
  const s = { button180: saved.button180 === true, keys: {} };
  for (const [key, , min, max, , def] of SLIDERS) s[key] = clampNum(saved[key], min, max, def);
  for (const [action] of ACTIONS) {
    const list = saved.keys?.[action];
    s.keys[action] = Array.isArray(list) ? list.filter((k) => typeof k === 'string').slice(0, 2) : [...DEFAULT_KEYS[action]];
  }
  return s;
}

export function saveSettings(s, storage = globalThis.localStorage) {
  try { storage?.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* private mode: keep in memory only */ }
}

export function defaultSettings() {
  return JSON.parse(JSON.stringify(DEFAULTS));
}

// code -> action lookup table
export function keyMap(s) {
  const map = {};
  for (const [action] of ACTIONS) for (const code of s.keys[action]) map[code] = action;
  return map;
}

// Bind `code` to `action` in slot 0/1, removing it from any other action first.
export function bindKey(s, action, slot, code) {
  for (const [a] of ACTIONS) s.keys[a] = s.keys[a].filter((k) => k !== code);
  const list = s.keys[action];
  if (slot < list.length) list[slot] = code;
  else list.push(code);
  s.keys[action] = list.slice(0, 2);
}

// "KeyX" -> "X", "ArrowLeft" -> "←"
const KEY_NAMES = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', Escape: 'Esc',
  ShiftLeft: 'L Shift', ShiftRight: 'R Shift', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl',
  AltLeft: 'L Alt', AltRight: 'R Alt', Enter: 'Enter', Tab: 'Tab', Backspace: '⌫',
};
export function keyName(code) {
  if (!code) return '';
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}
export function keysText(s, action) {
  return s.keys[action].map(keyName).join('/') || '없음';
}

// ---------- Settings screen ----------
// onChange(settings) runs after every change. onOpen() runs when the screen opens.
export function setupSettingsUI({ root, openButtons, isTouch, onChange, onOpen }) {
  let s = loadSettings();
  let capture = null; // { action, slot, btn } while waiting for a key
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  const sliderBox = root.querySelector('#set-sliders');
  const keysBox = root.querySelector('#set-keys');
  const b180 = root.querySelector('#set-180');

  function commit() {
    saveSettings(s);
    onChange(s);
  }

  // Sliders
  const sliderEls = {};
  for (const [key, label, min, max, step, , unit, zero] of SLIDERS) {
    const row = el('label', 'set-row');
    const head = el('span', 'set-label', label);
    const val = el('strong', 'set-val');
    const input = el('input');
    Object.assign(input, { type: 'range', min, max, step });
    const show = () => { val.textContent = Number(input.value) === 0 && zero ? zero : `${input.value}${unit}`; };
    input.addEventListener('input', () => { s[key] = Number(input.value); show(); commit(); });
    head.append(val);
    row.append(head, input);
    sliderBox.append(row);
    sliderEls[key] = { input, show };
  }

  // Key bindings (keyboard only, so hidden on touch screens)
  const keyBtns = {};
  for (const [action, label] of ACTIONS) {
    const row = el('div', 'key-row');
    row.append(el('span', 'set-label', label));
    keyBtns[action] = [0, 1].map((slot) => {
      const btn = el('button', 'key-btn');
      btn.type = 'button';
      btn.addEventListener('click', () => startCapture(action, slot, btn));
      row.append(btn);
      return btn;
    });
    keysBox.append(row);
  }
  root.querySelector('#set-keys-wrap').hidden = isTouch;

  b180.addEventListener('change', () => { s.button180 = b180.checked; commit(); });

  function render() {
    for (const [key] of SLIDERS) { sliderEls[key].input.value = s[key]; sliderEls[key].show(); }
    for (const [action] of ACTIONS) {
      keyBtns[action].forEach((btn, slot) => {
        btn.textContent = keyName(s.keys[action][slot]) || '—';
        btn.classList.toggle('empty', !s.keys[action][slot]);
        btn.classList.remove('waiting');
      });
    }
    b180.checked = s.button180;
  }

  function startCapture(action, slot, btn) {
    render();
    capture = { action, slot };
    btn.textContent = '키 입력…';
    btn.classList.add('waiting');
  }

  // Capture phase on window runs before the game's own key handlers,
  // so a key pressed here never also moves a piece or toggles sound.
  window.addEventListener('keydown', (e) => {
    if (root.hidden) return;
    if (!capture) {
      if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
      else e.stopImmediatePropagation(); // sliders/buttons still work, the game ignores the key
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    const { action, slot } = capture;
    capture = null;
    if (e.code === 'Backspace' || e.code === 'Delete') {
      s.keys[action].splice(slot, 1); // clear this slot
    } else if (e.code !== 'Escape') {
      bindKey(s, action, slot, e.code);
    }
    render();
    commit();
  }, true);
  window.addEventListener('keyup', (e) => { if (!root.hidden) e.stopImmediatePropagation(); }, true);

  root.querySelector('#set-reset').addEventListener('click', () => {
    s = defaultSettings();
    capture = null;
    render();
    commit();
  });
  root.querySelector('#set-close').addEventListener('click', () => close());
  root.addEventListener('click', (e) => { if (e.target === root) close(); }); // tap outside the card

  function open() {
    onOpen?.();
    capture = null;
    render();
    root.hidden = false;
  }
  function close() {
    capture = null;
    root.hidden = true;
  }
  for (const b of openButtons) b.addEventListener('click', open);

  render();
  onChange(s);
  return { get: () => s, isOpen: () => !root.hidden };
}
