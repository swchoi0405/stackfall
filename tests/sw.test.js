// Runs sw.js in a fake service-worker environment (Node's vm = a sandboxed global scope).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('activate deletes only old stackfall- caches, not other apps on the same origin', async () => {
  const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const current = src.match(/const CACHE = '([^']+)'/)[1];
  const store = new Set(['stackfall-v1', 'stackfall-old', current, 'other-app-v1', 'workbox-precache', 'my-notes']);
  const handlers = {};
  const self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    skipWaiting() {}, clients: { claim() {} }, location: { origin: 'https://swchoi0405.github.io' },
  };
  const caches = {
    keys: async () => [...store],
    delete: async (k) => store.delete(k),
  };
  vm.runInNewContext(src, { self, caches });
  let done;
  handlers.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert.deepEqual([...store].sort(), ['my-notes', 'other-app-v1', 'workbox-precache', current].sort());
});
