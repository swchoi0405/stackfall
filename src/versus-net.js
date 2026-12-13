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
// Room fields that hold a player's uid: the host plus up to three guests.
export const SEATS = ['host', 'guest', 'g2', 'g3'];
export const MAX_PLAYERS = SEATS.length;
// "board" of a player who is ready. Pages from before the 4-player update send '' here,
// which is how a new page notices that somebody still plays by the old rules.
export const READY_MARK = '2';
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

// A Korean keyboard types Hangul on the same keys as the Latin letters (ㄱ on R, ㅏ on K).
// Turn Hangul back into the keys that were pressed, so a room code typed with the
// keyboard in Korean mode still works: "가" -> "rk", "ㅏㅡ" -> "km".
const KEY_CHO = ['r', 'R', 's', 'e', 'E', 'f', 'a', 'q', 'Q', 't', 'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g'];
const KEY_JUNG = ['k', 'o', 'i', 'O', 'j', 'p', 'u', 'P', 'h', 'hk', 'ho', 'hl', 'y', 'n', 'nj', 'np', 'nl', 'b', 'm', 'ml', 'l'];
const KEY_JONG = ['', 'r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'qt', 't', 'T', 'd', 'w', 'c', 'z', 'x', 'v', 'g'];
// Single letters ㄱ(U+3131) .. ㅣ(U+3163), in Unicode order.
const KEY_JAMO = ['r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'E', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'Q', 'qt', 't', 'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g',
  'k', 'o', 'i', 'O', 'j', 'p', 'u', 'P', 'h', 'hk', 'ho', 'hl', 'y', 'n', 'nj', 'np', 'nl', 'b', 'm', 'ml', 'l'];
export const HANGUL = /[\u3131-\u3163\uAC00-\uD7A3]/;
export function hangulToKeys(text) {
  let out = '';
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    if (c >= 0xac00 && c <= 0xd7a3) {
      const i = c - 0xac00; // syllable = first consonant * 588 + vowel * 28 + last consonant
      out += KEY_CHO[Math.floor(i / 588)] + KEY_JUNG[Math.floor((i % 588) / 28)] + KEY_JONG[i % 28];
    } else if (c >= 0x3131 && c <= 0x3163) {
      out += KEY_JAMO[c - 0x3131];
    } else {
      out += ch;
    }
  }
  return out;
}

export function cleanCode(raw) {
  return hangulToKeys(raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN);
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
    // true once the server refused the per-target attack field: its rules are still the
    // 1:1 version. The room then keeps working as 1:1 with the plain "sent" counter.
    this.legacy = false;
  }

  static async create(name, { tries = 6 } = {}) {
    const auth = await getAuth();
    for (let i = 0; i < tries; i++) {
      const code = randomCode();
      try {
        await request('PUT', `rooms/${code}`, {
          host: auth.uid,
          createdAt: SERVER_TIME,
          p: { [auth.uid]: { name, round: 1, phase: 'ready', sent: 0, board: READY_MARK, t: SERVER_TIME } },
        });
        return new Room(code, auth.uid);
      } catch (e) {
        if (e.status !== 401 && e.status !== 403) throw e; // 401/403 = code in use, try another
      }
    }
    throw new Error('no free room code');
  }

  // Returns a Room, or throws Error with .reason = 'missing' | 'full' | 'own'.
  static async join(code, name) {
    const auth = await getAuth();
    const data = await request('GET', `rooms/${code}`);
    const fail = (reason) => Object.assign(new Error(reason), { reason });
    if (!data || !data.host) throw fail('missing');
    if (data.host === auth.uid) throw fail('own'); // my own room, opened twice on this device
    // Join the round the host is waiting for (the next one if a game is running or just ended).
    const hostState = data.p?.[data.host];
    const round = Math.max(1, (hostState?.round ?? 1) + (hostState && hostState.phase !== 'ready' ? 1 : 0));
    const me = { name, round, phase: 'ready', sent: 0, board: READY_MARK, t: SERVER_TIME };
    const mine = SEATS.find((s) => data[s] === auth.uid); // still seated from an earlier visit
    const free = mine ? [mine] : SEATS.slice(1).filter((s) => !data[s]);
    for (const seat of free) {
      try {
        await request('PATCH', `rooms/${code}`, mine ? { [`p/${auth.uid}`]: me } : { [seat]: auth.uid, [`p/${auth.uid}`]: me });
        return Object.assign(new Room(code, auth.uid), { round });
      } catch (e) {
        if (e.status !== 401 && e.status !== 403) throw e; // someone else got that seat first: try the next
      }
    }
    throw fail('full');
  }

  get isHost() { return this.data?.host === this.uid; }
  get me() { return this.data?.p?.[this.uid] ?? null; }
  get mySeat() { return SEATS.find((s) => this.data?.[s] === this.uid) ?? null; }
  // Taken seats in seat order: [{ seat, id }]
  seats() {
    return this.data ? SEATS.filter((s) => this.data[s]).map((seat) => ({ seat, id: this.data[seat] })) : [];
  }
  // The other players that have written their state: [{ seat, id, s }]
  others() {
    return this.seats()
      .filter(({ id }) => id !== this.uid && this.data.p?.[id])
      .map(({ seat, id }) => ({ seat, id, s: this.data.p[id] }));
  }
  get hostState() { return this.data?.p?.[this.data.host] ?? null; }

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
    if (this.legacy && fields.atk) delete fields.atk;
    this.pending = null;
    this.writing = true;
    try {
      await request('PATCH', `rooms/${this.code}/p/${this.uid}`, fields);
    } catch (e) {
      if ((e?.status === 401 || e?.status === 403) && fields.atk) this.legacy = true;
      // keep going: the next write carries the newest state anyway
      this.pending = { ...Object.fromEntries(Object.entries(fields).filter(([k]) => k !== 't')), ...this.pending };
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
        const seat = this.mySeat;
        await request('DELETE', `rooms/${this.code}/p/${this.uid}`, undefined, opts);
        if (seat) await request('DELETE', `rooms/${this.code}/${seat}`, undefined, opts);
      }
    } catch { /* the room is cleaned up / reused later anyway */ }
  }
}

// Same pieces for every player: a small seeded random generator (mulberry32).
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
