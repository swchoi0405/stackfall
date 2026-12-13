// Runs sw.js in a fake service-worker environment (Node's vm = a sandboxed global scope).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { VERSION, parseVersion, latestVersion } from '../src/version.js';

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

test('page version and service worker cache name move together', () => {
  const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.equal(src.match(/const CACHE = '([^']+)'/)[1], `stackfall-${VERSION}`);
  assert.ok(src.includes("'./src/version.js'"));
  const own = readFileSync(new URL('../src/version.js', import.meta.url), 'utf8');
  assert.equal(parseVersion(own), VERSION);
});

test('latestVersion reads the live version, and gives null when it cannot', async () => {
  const ok = async () => ({ ok: true, text: async () => "export const VERSION = 'v99';" });
  assert.equal(await latestVersion(ok), 'v99');
  assert.equal(await latestVersion(async () => ({ ok: false, text: async () => '' })), null);
  assert.equal(await latestVersion(async () => { throw new Error('offline'); }), null);
  assert.equal(await latestVersion(async () => ({ ok: true, text: async () => '<html>404</html>' })), null);
});
