import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, saveSettings, bindKey, keyMap, keyName, DEFAULT_KEYS } from '../src/settings.js';
import { Game } from '../src/game.js';
import { setupInput } from '../src/input.js';

function memoryStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

test('settings: defaults when nothing or garbage is saved', () => {
  for (const raw of [undefined, 'not json', '{"das":"x","arr":999,"keys":{"left":"oops"}}']) {
    const s = loadSettings(memoryStorage(raw === undefined ? {} : { 'stackfall-settings': raw }));
    assert.equal(s.das, 160);
    assert.ok(s.arr === 45 || s.arr === 100); // 999 is clamped to the slider max
    assert.deepEqual(s.keys.left, DEFAULT_KEYS.left);
    assert.equal(s.button180, false);
  }
});

test('settings: save then load keeps values', () => {
  const store = memoryStorage();
  const s = loadSettings(store);
  s.das = 100; s.arr = 0; s.sdf = 0; s.ghost = 20; s.button180 = true;
  saveSettings(s, store);
  const back = loadSettings(store);
  assert.deepEqual([back.das, back.arr, back.sdf, back.ghost, back.button180], [100, 0, 0, 20, true]);
});

test('settings: binding a key moves it away from its old action', () => {
  const s = loadSettings(memoryStorage());
  bindKey(s, 'hardDrop', 0, 'KeyX'); // X was rotate CW
  const map = keyMap(s);
  assert.equal(map.KeyX, 'hardDrop');
  assert.deepEqual(s.keys.rotateCW, ['ArrowUp']);
  assert.equal(map.Space, undefined);
  assert.equal(keyName('KeyX'), 'X');
  assert.equal(keyName('ArrowLeft'), '←');
});

test('180° rotation turns a T piece upside down, also next to a wall', () => {
  const g = new Game(() => 0.5);
  g.piece = { type: 'T', rot: 0, x: 3, y: 5 };
  assert.ok(g.rotate(2));
  assert.equal(g.piece.rot, 2);
  g.piece = { type: 'I', rot: 1, x: -2, y: 5 }; // vertical I hugging the left wall
  assert.ok(g.rotate(2));
  assert.equal(g.piece.rot, 3);
});

// Run the input auto-repeat with fake timing settings (no DOM: stub window/buttons).
function inputWith(settings) {
  const listeners = {};
  globalThis.window = { addEventListener: (n, f) => { listeners[n] = f; } };
  const g = new Game(() => 0.5);
  const input = setupInput(g, { querySelectorAll: () => [] }, { isPlaying: () => true }, () => settings);
  const key = (type, code) => listeners[type]({ code, repeat: false, target: {}, preventDefault() {} });
  return { g, input, key };
}

test('ARR 0 slides to the wall once DAS has passed', () => {
  const { g, input, key } = inputWith({ das: 100, arr: 0, sdf: 40, keys: DEFAULT_KEYS });
  key('keydown', 'ArrowLeft');
  const afterTap = g.piece.x;
  input.update(50);
  assert.equal(g.piece.x, afterTap); // still inside DAS
  input.update(60);
  assert.equal(g.tryMove(-1, 0), false); // at the wall
});

test('soft drop interval 0 drops to the floor without locking', () => {
  const { g, input, key } = inputWith({ das: 160, arr: 45, sdf: 0, keys: DEFAULT_KEYS });
  const type = g.piece.type;
  key('keydown', 'ArrowDown');
  input.update(16);
  assert.ok(g.onGround());
  assert.equal(g.piece.type, type);
});

test('remapped key drives the game', () => {
  const keys = { ...DEFAULT_KEYS, hardDrop: ['KeyW'] };
  const { g, key } = inputWith({ das: 160, arr: 45, sdf: 40, keys });
  const first = g.piece.type;
  key('keydown', 'Space');
  assert.equal(g.piece.type, first); // Space no longer hard drops
  key('keydown', 'KeyW');
  assert.ok(g.board.some((row) => row.some(Boolean)));
});
