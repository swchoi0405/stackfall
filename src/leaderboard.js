// Online leaderboard using Firebase REST APIs (plain fetch, no SDK).
// Python analogy: requests.post(url, json=...) and reading .json().
//
// Each device (browser) signs in once with Firebase Anonymous Auth (no password, no email)
// and gets a uid. The player's best score lives at scores/{uid}; the rules in
// firebase/firestore.rules let a uid write only its own document, only with a
// higher score, at most once every 10 seconds.
import { FIREBASE } from './config.js';

export const NAME_MAX = 12;
const COLLECTION = 'scores';
const TIMEOUT_MS = 8000; // give up on a slow / dead connection instead of waiting forever
const AUTH_KEY = 'stackfall-auth';
export const RESUBMIT_GAP_MS = 10_000; // must match the 10 s in firestore.rules

// fetch() that throws after TIMEOUT_MS (like a timeout= argument in Python requests).
async function fetchWithTimeout(url, options) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function leaderboardEnabled() {
  return Boolean(FIREBASE.apiKey && FIREBASE.projectId);
}

const key = () => encodeURIComponent(FIREBASE.apiKey);
function docRoot() {
  return `projects/${FIREBASE.projectId}/databases/(default)/documents`;
}
function baseUrl() {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE.projectId)}/databases/(default)/documents`;
}

// Trim, collapse spaces, drop control characters, cut to NAME_MAX characters.
export function cleanName(raw) {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, NAME_MAX).join('');
}

// Same check as validScore() in firebase/firestore.rules: a new level every
// 10 lines, and no more points than the lines (max 1700 x level each: a back-to-back
// T-spin single with a full combo bonus, see MAX_POINTS_PER_LINE in scoring.js) plus
// drop bonuses (at most ~66 per piece, ~2.5 pieces per line + a full board) allow.
export function plausibleScore({ score, lines, level }) {
  return Number.isInteger(score) && Number.isInteger(lines) && Number.isInteger(level)
    && lines >= 0 && lines <= 100000
    && level >= 1 && lines >= (level - 1) * 10 && lines < level * 10
    && score > 0 && score <= lines * (1700 * level + 170) + 4000;
}

// Firestore stores typed values: { stringValue }, { integerValue } (as a string), ...
// createdAt is not sent: the server fills it in (REQUEST_TIME), see submitScore.
export function toFields({ name, score, lines, level }) {
  return {
    name: { stringValue: name },
    score: { integerValue: String(Math.floor(score)) },
    lines: { integerValue: String(Math.floor(lines)) },
    level: { integerValue: String(Math.floor(level)) },
  };
}

export function fromDocument(doc) {
  const f = doc.fields || {};
  return {
    name: f.name?.stringValue ?? '?',
    score: Number(f.score?.integerValue ?? 0),
    lines: Number(f.lines?.integerValue ?? 0),
    level: Number(f.level?.integerValue ?? 1),
    createdAt: f.createdAt?.timestampValue ? Date.parse(f.createdAt.timestampValue) : 0,
  };
}

// ---- Anonymous sign-in (Firebase Auth REST) -------------------------------
// Stored in localStorage: { uid, refreshToken, idToken, expiresAt }.
// The ID token lasts 1 hour; the refresh token gets a new one without a new account.
function loadAuth(storage) {
  try { return JSON.parse(storage.getItem(AUTH_KEY)) || null; } catch { return null; }
}

async function postJson(url, body) {
  const res = await fetchWithTimeout(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`auth failed: ${res.status}`);
  return res.json();
}

// Refresh-token errors that mean "this account can never be used again".
// Anything else (no network, timeout, 429 too many requests, 5xx server trouble,
// 403 from the API-key website restriction) is temporary: keep the account.
const DEAD_TOKEN = /TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|INVALID_GRANT_TYPE|MISSING_REFRESH_TOKEN/;
export const RETRY_DELAYS_MS = [500, 1500]; // wait before the 2nd and 3rd try
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Returns fresh tokens, or null if the refresh token is definitely dead.
// Throws (and leaves the saved account alone) if every try hit a temporary error.
async function refreshTokens(refreshToken, wait) {
  for (let attempt = 0; ; attempt++) {
    let res = null;
    try {
      res = await fetchWithTimeout(`https://securetoken.googleapis.com/v1/token?key=${key()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
      });
    } catch { /* network error or timeout: temporary */ }
    if (res?.ok) {
      const j = await res.json();
      return { uid: j.user_id, idToken: j.id_token, refreshToken: j.refresh_token, expiresIn: j.expires_in };
    }
    if (res && res.status === 400) {
      const j = await res.json().catch(() => ({}));
      if (DEAD_TOKEN.test(j?.error?.message ?? '')) return null;
    }
    if (attempt >= RETRY_DELAYS_MS.length) throw new Error(`token refresh failed: ${res ? res.status : 'network'}`);
    await wait(RETRY_DELAYS_MS[attempt]);
  }
}

// Only one sign-in at a time, across all open tabs of the game.
// Without this, two tabs submitting their first score together would each
// create an account and the second would overwrite the first.
// navigator.locks (Web Locks API) is like a mutex shared by every tab of this
// site (Python: threading.Lock, but across browser tabs). Inside the lock we
// read the saved account again, so a tab that waited reuses the one just made.
// Old browsers without Web Locks still share one sign-in within the same tab.
const AUTH_LOCK = 'stackfall-auth';
let inTab = null; // sign-in already running in this tab

export function getAuth(storage = localStorage, now = Date.now(), { wait = sleep, locks = globalThis.navigator?.locks } = {}) {
  if (locks?.request) return locks.request(AUTH_LOCK, () => getAuthNow(storage, now, wait));
  if (!inTab) inTab = getAuthNow(storage, now, wait).finally(() => { inTab = null; });
  return inTab;
}

async function getAuthNow(storage, now, wait) {
  const saved = loadAuth(storage);
  if (saved?.idToken && saved.expiresAt - 60_000 > now) return saved;
  let auth = null;
  if (saved?.refreshToken) auth = await refreshTokens(saved.refreshToken, wait); // may throw: keeps saved
  if (!auth) {
    // First visit, or the old account is gone for good: make a new anonymous account.
    const j = await postJson(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key()}`, { returnSecureToken: true });
    auth = { uid: j.localId, idToken: j.idToken, refreshToken: j.refreshToken, expiresIn: j.expiresIn };
  }
  const out = { uid: auth.uid, idToken: auth.idToken, refreshToken: auth.refreshToken, expiresAt: now + Number(auth.expiresIn) * 1000 };
  storage.setItem(AUTH_KEY, JSON.stringify(out));
  return out;
}

// ---- Scores ----------------------------------------------------------------
async function fetchMine(uid) {
  const res = await fetchWithTimeout(`${baseUrl()}/${COLLECTION}/${encodeURIComponent(uid)}?key=${key()}`, {});
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`load failed: ${res.status}`);
  return fromDocument(await res.json());
}

// Returns { status: 'saved' } or { status: 'notBest', best } or { status: 'tooSoon', waitMs }.
export async function submitScore(entry, { storage = localStorage, now = Date.now(), wait, locks } = {}) {
  const opts = {};
  if (wait) opts.wait = wait;
  if (locks) opts.locks = locks;
  const auth = await getAuth(storage, now, opts);
  const mine = await fetchMine(auth.uid);
  if (mine && mine.score >= entry.score) return { status: 'notBest', best: mine.score };
  // +1 s margin: the phone's clock and the server's clock can differ slightly.
  const waitMs = mine ? mine.createdAt + RESUBMIT_GAP_MS + 1000 - now : 0;
  if (waitMs > 0) return { status: 'tooSoon', waitMs };
  // :commit lets us ask the server to stamp createdAt with its own clock.
  const res = await fetchWithTimeout(`${baseUrl()}:commit?key=${key()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.idToken}` },
    body: JSON.stringify({
      writes: [{
        update: { name: `${docRoot()}/${COLLECTION}/${auth.uid}`, fields: toFields(entry) },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      }],
    }),
  });
  if (!res.ok) throw new Error(`submit failed: ${res.status}`);
  return { status: 'saved' };
}

export async function fetchTop(limit = 10) {
  const res = await fetchWithTimeout(`${baseUrl()}:runQuery?key=${key()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: COLLECTION }],
        orderBy: [{ field: { fieldPath: 'score' }, direction: 'DESCENDING' }],
        limit,
      },
    }),
  });
  if (!res.ok) throw new Error(`load failed: ${res.status}`);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => fromDocument(r.document));
}
