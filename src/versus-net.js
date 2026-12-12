// Versus rooms on Firebase Realtime Database, using its REST API (plain fetch, no SDK).
//
// rooms/{CODE} = { host: uid, guest: uid, createdAt, p: { uid: playerState, ... } }
// playerState = { name, round, phase: 'ready'|'playing'|'over'|'won', sent, board, t }
// Each player writes only their own p/{uid}; firebase/database.rules.json enforces that.
//
// Live updates: EventSource (Server-Sent Events). The server keeps the connection open
// and pushes every change as a 'put' or 'patch' event (like reading lines from a
// serial port on Arduino, instead of asking again and again).
import { FIREBASE } from './config.js';
import { getAuth } from './leaderboard.js';

export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1 (easy to mix up)
export const CODE_LEN = 4;
const TIMEOUT_MS = 8000;
// Versus speed: the pieces fall one level faster every 30 s of play time (level 20 after 9.5 min).
export const SPEED_UP_EVERY_MS = 30000;

// 83456 ms -> "1:23"
export function clockText(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function versusEnabled() {
  return Boolean(FIREBASE.apiKey && FIREBASE.databaseURL);
}

export function cleanCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN);
}

export function validCode(code) {
  return code.length === CODE_LEN && [...code].every((c) => CODE_CHARS.includes(c));
}

export function randomCode(rng = Math.random) {
  return Array.from({ length: CODE_LEN }, () => CODE_CHARS[Math.floor(rng() * CODE_CHARS.length)]).join('');
}

// Board -> short text for the other player: visible rows only, one digit per cell.
export function encodeBoard(rows) {
  return rows.map((r) => r.join('')).join('');
}
export function decodeBoard(text, cols = 10) {
  const rows = [];
  for (let i = 0; i + cols <= text.length; i += cols) rows.push([...text.slice(i, i + cols)].map(Number));
  return rows;
}

// databaseURL may carry ?ns=... (local emulator); keep it and add our own params.
function url(path, params = {}) {
  const u = new URL(FIREBASE.databaseURL);
  u.pathname = `${u.pathname.replace(/\/$/, '')}/${path}.json`;
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

async function request(method, path, body, { keepalive = false } = {}) {
  const auth = await getAuth();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url(path, { auth: auth.idToken }), {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
      keepalive,
    });
    if (!res.ok) {
      const err = new Error(`${method} ${path}: ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

const SERVER_TIME = { '.sv': 'timestamp' };

// Set obj[path] = value, where path is like "p/abc/board". null deletes.
export function setAt(root, path, value) {
  const keys = path.split('/').filter(Boolean);
  if (keys.length === 0) return value ?? null;
  const out = root && typeof root === 'object' ? root : {};
  let node = out;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!node[keys[i]] || typeof node[keys[i]] !== 'object') node[keys[i]] = {};
    node = node[keys[i]];
  }
  const last = keys[keys.length - 1];
  if (value === null || value === undefined) delete node[last];
  else node[last] = value;
  return out;
}

export class Room {
  // onChange(data) is called with the whole room (or null when the room is gone).
  constructor(code, uid, onChange) {
    this.code = code;
    this.uid = uid;
    this.onChange = onChange;
    this.data = null;
    this.source = null;
    this.closed = false;
    this.pending = null; // fields waiting to be written
    this.writing = false;
  }

  static async create(name, { tries = 6 } = {}) {
    const auth = await getAuth();
    for (let i = 0; i < tries; i++) {
      const code = randomCode();
      try {
        await request('PUT', `rooms/${code}`, {
          host: auth.uid,
          createdAt: SERVER_TIME,
          p: { [auth.uid]: { name, round: 1, phase: 'ready', sent: 0, board: '', t: SERVER_TIME } },
        });
        return new Room(code, auth.uid);
      } catch (e) {
        if (e.status !== 401 && e.status !== 403) throw e; // 401/403 = code in use, try another
      }
    }
    throw new Error('no free room code');
  }

  // Returns a Room, or throws Error with .reason = 'missing' | 'full'.
  static async join(code, name) {
    const auth = await getAuth();
    const data = await request('GET', `rooms/${code}`);
    const fail = (reason) => Object.assign(new Error(reason), { reason });
    if (!data || !data.host) throw fail('missing');
    if (data.host === auth.uid) throw fail('own'); // my own room, opened twice on this device
    if (data.guest && data.guest !== auth.uid) throw fail('full');
    // Join the round the host is waiting for (the next one if the host just finished a game).
    const hostState = data.p?.[data.host];
    const round = Math.max(1, (hostState?.round ?? 1) + (hostState && hostState.phase !== 'ready' ? 1 : 0));
    try {
      await request('PATCH', `rooms/${code}`, {
        guest: auth.uid,
        [`p/${auth.uid}`]: { name, round, phase: 'ready', sent: 0, board: '', t: SERVER_TIME },
      });
    } catch (e) {
      if (e.status === 401 || e.status === 403) throw fail('full'); // someone else got the seat first
      throw e;
    }
    return Object.assign(new Room(code, auth.uid), { round });
  }

  get isHost() { return this.data?.host === this.uid; }
  get me() { return this.data?.p?.[this.uid] ?? null; }
  get opponentId() {
    if (!this.data) return null;
    return this.data.host === this.uid ? this.data.guest ?? null : this.data.host;
  }
  get opponent() {
    const id = this.opponentId;
    return id ? this.data?.p?.[id] ?? null : null;
  }

  async listen() {
    if (this.closed) return;
    const auth = await getAuth();
    if (this.closed) return;
    this.source?.close();
    const es = new EventSource(url(`rooms/${this.code}`, { auth: auth.idToken }));
    this.source = es;
    const apply = (kind) => (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (!msg || typeof msg.path !== 'string') return;
      if (kind === 'put') {
        this.data = setAt(this.data, msg.path, msg.data);
      } else if (msg.data && typeof msg.data === 'object') {
        for (const [k, v] of Object.entries(msg.data)) {
          this.data = setAt(this.data, `${msg.path.replace(/\/$/, '')}/${k}`, v);
        }
      }
      this.onChange?.(this.data);
    };
    es.addEventListener('put', apply('put'));
    es.addEventListener('patch', apply('patch'));
    // Token expired (after 1 hour): reconnect with a fresh one.
    es.addEventListener('auth_revoked', () => { es.close(); this.listen(); });
    // Read permission lost (room deleted / replaced): stop.
    es.addEventListener('cancel', () => { es.close(); this.data = null; this.onChange?.(null); });
    // Network hiccups: EventSource reconnects by itself.
  }

  // Merge fields into my own state. Only one write at a time; newer fields replace older ones.
  write(fields) {
    if (this.closed) return;
    this.pending = { ...this.pending, ...fields };
    this.flush();
  }

  async flush() {
    if (this.writing || !this.pending || this.closed) return;
    const fields = { ...this.pending, t: SERVER_TIME };
    this.pending = null;
    this.writing = true;
    try {
      await request('PATCH', `rooms/${this.code}/p/${this.uid}`, fields);
    } catch {
      // keep going: the next write carries the newest state anyway
      if (!this.pending) this.pending = Object.fromEntries(Object.entries(fields).filter(([k]) => k !== 't'));
      await new Promise((r) => setTimeout(r, 1000));
    } finally {
      this.writing = false;
    }
    this.flush();
  }

  // Leave the room. Host: delete the room. Guest: free the seat.
  // keepalive lets the request finish even while the page is closing.
  async leave() {
    if (this.closed) return;
    this.closed = true;
    this.source?.close();
    const opts = { keepalive: true };
    try {
      if (this.data?.host === this.uid) {
        await request('DELETE', `rooms/${this.code}`, undefined, opts);
      } else {
        await request('DELETE', `rooms/${this.code}/p/${this.uid}`, undefined, opts);
        await request('DELETE', `rooms/${this.code}/guest`, undefined, opts);
      }
    } catch { /* the room is cleaned up / reused later anyway */ }
  }
}

// Same pieces for both players: a small seeded random generator (mulberry32).
export function seededRng(text) {
  let h = 1779033703;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 3432918353), h = (h << 13) | (h >>> 19);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
