// Stackfall entry point: wires game logic, drawing and input together.
import { COLS, ROWS } from './board.js';
import { Game } from './game.js';
import { fitCanvas, drawBoard, drawMini, drawGarbageMeter, drawOpponent, setGhostAlpha } from './render.js';
import { setupInput, setupGestures, setupMouse } from './input.js';
import { Sound } from './audio.js';
import { setupFitBoard } from './layout.js';
import { setupRankUI } from './rank-ui.js';
import { setupVersus } from './versus-ui.js';
import { versusEnabled, SPEED_UP_EVERY_MS } from './versus-net.js';
import { actionText } from './scoring.js';
import { setupSettingsUI, keysText } from './settings.js';

const BEST_KEY = 'stackfall-best';

const $ = (id) => document.getElementById(id);
const boardCanvas = $('board');
const holdCanvas = $('hold');
const nextCanvas = $('next');
const overlay = $('overlay');
const oppCanvases = [...document.querySelectorAll('.opp-board')]; // up to three friends
const actionEl = $('action');

const game = new Game();
const sound = new Sound();
window.__sound = sound; // for debugging in the browser console
window.__game = game;
game.onEvent = (name, detail) => {
  sound.play(name, detail);
  if (name === 'action') showAction(detail);
  if (name === 'garbage') navigator.vibrate?.(30);
};

// Short text over the board for special clears: "T-SPIN DOUBLE", "B2B", "3 COMBO", ...
let actionTimer = null;
function showAction(info) {
  const parts = actionText(info, info.type);
  if (parts.length === 0) return;
  if (info.spin || info.b2b) sound.play('spin');
  if (info.points > 0) parts.push(`+${info.points.toLocaleString()}`);
  actionEl.textContent = parts.join('\n');
  actionEl.classList.remove('show');
  void actionEl.offsetWidth; // restart the CSS animation
  actionEl.classList.add('show');
  clearTimeout(actionTimer);
  actionTimer = setTimeout(() => actionEl.classList.remove('show'), 1400);
}
let state = 'start'; // 'start' | 'playing' | 'over'
let best = Number(localStorage.getItem(BEST_KEY)) || 0;

let boardCtx, holdCtx, nextCtx, cell;
let holdSize, nextSize;
let oppViews = []; // one { ctx, w, h } per opponent canvas (ctx null while hidden)

function resize() {
  const r = boardCanvas.getBoundingClientRect();
  cell = r.width / COLS;
  boardCtx = fitCanvas(boardCanvas, cell * COLS, cell * ROWS);
  const h = holdCanvas.getBoundingClientRect();
  holdSize = { w: h.width, h: h.height };
  holdCtx = fitCanvas(holdCanvas, h.width, h.height);
  const n = nextCanvas.getBoundingClientRect();
  nextSize = { w: n.width, h: n.height };
  nextCtx = fitCanvas(nextCanvas, n.width, n.height);
  oppViews = oppCanvases.map((canvas) => {
    const o = canvas.getBoundingClientRect(); // 0 x 0 outside versus mode / unused seat
    return { ctx: o.width > 0 ? fitCanvas(canvas, o.width, o.height) : null, w: o.width, h: o.height };
  });
}
const sizeWatcher = new ResizeObserver(resize);
sizeWatcher.observe(document.querySelector('.game'));
oppCanvases.forEach((canvas) => sizeWatcher.observe(canvas));
resize();

function showOverlay(title, text, button) {
  $('overlay-title').textContent = title;
  $('overlay-text').textContent = text;
  $('overlay-btn').textContent = button || '';
  $('overlay-btn').hidden = !button; // versus screens bring their own buttons
  $('restart-btn').hidden = true; // only the solo pause screen shows it (togglePause)
  overlay.classList.remove('hidden');
}

const rank = setupRankUI();

// ---------- Versus (2 to 4 friends) ----------
const versusOn = versusEnabled(); // start screen then offers two modes: 혼자 하기 / 친구와 대전
const START_TEXT = () => `가로줄을 채우면 사라져요.${HOW_TO}`;
function showStart() {
  state = 'start';
  showOverlay('Stackfall', START_TEXT(), versusOn ? '혼자 하기' : '시작');
  versus.setOpenVisible(true);
  rank.show();
}
const versus = setupVersus({
  game,
  sound,
  showOverlay(title, text) {
    rank.hide();
    versus.setOpenVisible(false);
    showOverlay(title, text, '');
  },
  // Both players get the same pieces (rng is seeded with the room code + round).
  beginRound(rng) {
    sound.unlock();
    sound.resumeMusic();
    game.rng = rng;
    game.speedUpEveryMs = SPEED_UP_EVERY_MS; // versus: faster with play time, not with lines
    game.reset();
    sound.startMusic(1);
    state = 'playing';
    overlay.classList.add('hidden');
  },
  endRound(won) {
    if (state === 'playing') { game.over = true; if (won) sound.play('win'); else sound.stopMusic(); }
    state = 'over';
  },
  backToSolo() {
    game.rng = Math.random;
    game.speedUpEveryMs = 0; // solo: level goes up every 10 lines again
    game.reset();
    showStart();
  },
});

function startGame() {
  rank.hide();
  versus.setOpenVisible(false);
  sound.unlock(); // runs inside the tap, so iOS allows audio
  sound.resumeMusic();
  game.reset();
  sound.startMusic(1);
  state = 'playing';
  overlay.classList.add('hidden');
}

function togglePause() {
  if (state !== 'playing' || versus.active()) return; // no pausing against a friend
  game.togglePause();
  if (game.paused) {
    sound.pauseMusic();
    showOverlay('일시정지', '', '계속하기');
    $('restart-btn').hidden = false;
  } else {
    sound.resumeMusic();
    overlay.classList.add('hidden');
  }
}

// Enter / R / overlay button (and Space / hard drop while not playing).
// Right after a game over, ignore it for a moment: a player still mashing
// hard drop should see the result instead of instantly starting a new game.
const RESTART_GUARD_MS = 800;
let overAt = 0;
function primary() {
  if (versus.active()) return; // versus screens use their own buttons
  if (state === 'playing' && game.paused) togglePause();
  else if (state === 'over' && performance.now() - overAt < RESTART_GUARD_MS) return;
  else if (state !== 'playing') startGame();
}

$('overlay-btn').addEventListener('click', primary);

// 다시하기: throw away the paused game and start a fresh one (solo only,
// versus has no pause). A score better than the record still counts as best.
function restartGame() {
  if (state !== 'playing' || !game.paused || versus.active()) return;
  if (game.score > best) {
    best = game.score;
    localStorage.setItem(BEST_KEY, String(best));
  }
  startGame();
}
$('restart-btn').addEventListener('click', restartGame);
$('pause-btn').addEventListener('click', togglePause);

// Sound on/off: top bar button or the M key.
const soundBtn = $('sound-btn');
function showSoundState() {
  soundBtn.classList.toggle('off', !sound.enabled);
  soundBtn.setAttribute('aria-label', sound.enabled ? '소리 끄기' : '소리 켜기');
}
function toggleSound() {
  // Don't wake the music up while the game is paused.
  sound.unlock({ resume: !(state === 'playing' && game.paused) });
  sound.setEnabled(!sound.enabled);
  showSoundState();
}
soundBtn.addEventListener('click', toggleSound);
document.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM' && !e.repeat && !e.target.closest?.('input, textarea') && !keyBound('KeyM')) toggleSound();
});
showSoundState();
// Tapping the HOLD box holds the current piece.
const holdPanel = $('hold-panel');
holdPanel.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (state !== 'playing' || game.paused) return;
  holdPanel.classList.add('pressed');
  navigator.vibrate?.(8);
  game.hold();
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
  holdPanel.addEventListener(ev, () => holdPanel.classList.remove('pressed'));
}
holdPanel.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'playing' && !game.paused) togglePause(); // (does nothing in versus)
});

// ---------- Control settings (DAS/ARR, soft drop speed, keys, 180°, ghost) ----------
const isTouch = document.documentElement.classList.contains('touch');
let refit = () => {};
const settings = setupSettingsUI({
  root: $('settings'),
  openButtons: [$('settings-btn')],
  isTouch,
  onOpen: () => { if (state === 'playing' && !game.paused) togglePause(); },
  onChange: (s) => {
    setGhostAlpha(s.ghost / 100);
    const had180 = document.body.classList.contains('btn-180');
    document.body.classList.toggle('btn-180', s.button180);
    if (had180 !== s.button180) refit();
    showKeyHelp(s);
  },
});
function keyBound(code) {
  return Object.values(settings.get().keys).some((list) => list.includes(code));
}
function keyHelp(s) {
  const k = (a) => keysText(s, a);
  return `${k('left')} ${k('right')} 이동 · ${k('down')} 천천히 내리기 · ${k('hardDrop')} 바로 내리기 · ` +
    `${k('rotateCW')} 회전 · ${k('rotateCCW')} 반대 회전 · ${k('rotate180')} 180° 회전 · ${k('hold')} 홀드 · ${k('pause')} 일시정지 · M 소리`;
}
function showKeyHelp(s) {
  $('help-keys').textContent = keyHelp(s);
}

const input = setupInput(game, $('controls'), {
  pause: togglePause,
  primary,
  isPlaying: () => state === 'playing' && !game.paused,
}, () => settings.get());

// Only touch the page when a number actually changed (like checking a flag
// before redrawing an LCD on Arduino, instead of rewriting it every loop).
const statEls = { score: $('score'), level: $('level'), lines: $('lines'), best: $('best') };
const shown = {};
function setStat(key, value) {
  if (shown[key] === value) return;
  shown[key] = value;
  statEls[key].textContent = typeof value === 'number' ? value.toLocaleString() : value;
}
function updateStats() {
  setStat('score', game.score);
  setStat('level', game.level);
  setStat('lines', game.lines);
  setStat('best', Math.max(best, game.score));
}

function drawSide() {
  holdCtx.clearRect(0, 0, holdSize.w, holdSize.h);
  drawMini(holdCtx, game.holdType, 0, 0, holdSize.w, holdSize.h, game.holdUsed);
  nextCtx.clearRect(0, 0, nextSize.w, nextSize.h);
  // Stack the NEXT pieces vertically in a tall box, side by side in a wide box (phone layout)
  const n = game.queue.length;
  if (nextSize.h >= nextSize.w) {
    const slot = nextSize.h / n;
    game.queue.forEach((t, i) => drawMini(nextCtx, t, 0, i * slot, nextSize.w, slot, false));
  } else {
    const slot = nextSize.w / n;
    game.queue.forEach((t, i) => drawMini(nextCtx, t, i * slot, 0, slot, nextSize.h, false));
  }
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(now - last, 100); // avoid a huge jump after a tab switch
  last = now;

  if (state === 'playing') {
    input.update(dt);
    game.update(dt);
    versus.update(now);
    if (game.over && versus.active()) {
      versus.onTopOut(); // -> endRound()
    } else if (game.over) {
      state = 'over';
      overAt = performance.now();
      const isBest = game.score > best;
      if (isBest) {
        best = game.score;
        localStorage.setItem(BEST_KEY, String(best));
      }
      showOverlay('게임 오버', `점수 ${game.score.toLocaleString()}${isBest ? '\n최고 기록!' : ''}`, '다시 시작');
      versus.setOpenVisible(true);
      rank.show({ score: game.score, lines: game.lines, level: game.level });
    }
  }

  drawBoard(boardCtx, game, cell);
  if (versus.active()) {
    drawGarbageMeter(boardCtx, game.pendingGarbage(), cell);
    const opps = versus.opponents();
    oppViews.forEach((v, i) => { if (v.ctx) drawOpponent(v.ctx, opps[i]?.rows ?? null, v.w, v.h, opps[i]?.out ?? false); });
  }
  drawSide();
  updateStats();
  requestAnimationFrame(frame);
}

refit = setupFitBoard();

// ---------- Control mode on phones: 'buttons' or 'gesture' ----------
const MODE_KEY = 'stackfall-control';
const MODE_HELP = {
  buttons: '왼손 HOLD·바로 내리기, 오른손 회전·이동\n◀ ▶ ▼는 누르고 있으면 계속 움직여요.',
  gesture: '좌우로 끌기: 이동 · 탭: 회전\n아래로 끌기: 천천히 · 아래로 튕기기: 바로\n위로 쓸기: 홀드',
};
let controlMode = localStorage.getItem(MODE_KEY) === 'gesture' ? 'gesture' : 'buttons';

function applyMode(mode) {
  controlMode = mode;
  localStorage.setItem(MODE_KEY, mode);
  document.body.classList.toggle('mode-gesture', mode === 'gesture');
  for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('active', b.dataset.mode === mode);
  $('mode-help').textContent = MODE_HELP[mode];
  refit();
}
if (isTouch) {
  $('mode-switch').hidden = false;
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => applyMode(b.dataset.mode));
  applyMode(controlMode);
}
setupGestures(game, boardCanvas, {
  isPlaying: () => state === 'playing' && !game.paused,
  gestureMode: () => controlMode === 'gesture',
});

setupMouse(game, boardCanvas, { isPlaying: () => state === 'playing' && !game.paused });

const s0 = settings.get();
const HOW_TO = isTouch ? '' : `\n\n${keysText(s0, 'left')} ${keysText(s0, 'right')} 이동 · ${keysText(s0, 'rotateCW')} 회전 · ${keysText(s0, 'hardDrop')} 바로 내리기\n${keysText(s0, 'hold')} 홀드 · ${keysText(s0, 'pause')} 일시정지` + '\n마우스: 보드 위에서 움직여 이동 · 클릭 회전\n휠 ↓ 천천히 · 휠 ↑ 홀드 · 휠 클릭 바로 내리기';
showStart();
versus.openInvite(); // ?room=CODE in the address
requestAnimationFrame(frame);

// ---------- Block zoom on phones ----------
// iPhone Safari ignores user-scalable=no, so also cancel its zoom gestures directly.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
let lastTouchEnd = -1000; // (not 0: a tap right after the page opens must still work)
document.addEventListener('touchend', (e) => {
  const now = performance.now();
  if (now - lastTouchEnd < 350) e.preventDefault(); // second tap of a double tap
  lastTouchEnd = now;
}, { passive: false });

// ---------- Install as an app (PWA) ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js'));
}

const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const installBtn = $('install-btn');
let installPrompt = null;

// Android / desktop Chrome: the browser tells us when the app can be installed.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  installBtn.hidden = false;
});
installBtn.addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  installBtn.hidden = true;
});
window.addEventListener('appinstalled', () => { installBtn.hidden = true; });

// iPhone / iPad Safari has no install prompt, so show how to do it by hand.
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (isIOS && !isStandalone) {
  const hint = $('install-hint');
  hint.textContent = '앱으로 설치: Safari 공유 버튼 → 홈 화면에 추가';
  hint.hidden = false;
}
