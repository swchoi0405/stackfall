// Online leaderboard using the Firestore REST API (plain fetch, no SDK).
// Python analogy: requests.post(url, json=...) and reading .json().
import { FIREBASE } from './config.js';

export const NAME_MAX = 12;
const COLLECTION = 'scores';
const TIMEOUT_MS = 8000; // give up on a slow / dead connection instead of waiting forever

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

function baseUrl() {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE.projectId)}/databases/(default)/documents`;
}

// Trim, collapse spaces, drop control characters, cut to NAME_MAX characters.
export function cleanName(raw) {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, NAME_MAX).join('');
}

// Firestore stores typed values: { stringValue }, { integerValue } (as a string), ...
export function toFields({ name, score, lines, level }, now = new Date()) {
  return {
    name: { stringValue: name },
    score: { integerValue: String(Math.floor(score)) },
    lines: { integerValue: String(Math.floor(lines)) },
    level: { integerValue: String(Math.floor(level)) },
    createdAt: { timestampValue: now.toISOString() },
  };
}

export function fromDocument(doc) {
  const f = doc.fields || {};
  return {
    name: f.name?.stringValue ?? '?',
    score: Number(f.score?.integerValue ?? 0),
    lines: Number(f.lines?.integerValue ?? 0),
    level: Number(f.level?.integerValue ?? 1),
  };
}

export async function submitScore(entry) {
  const res = await fetchWithTimeout(`${baseUrl()}/${COLLECTION}?key=${encodeURIComponent(FIREBASE.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFields(entry) }),
  });
  if (!res.ok) throw new Error(`submit failed: ${res.status}`);
}

export async function fetchTop(limit = 10) {
  const res = await fetchWithTimeout(`${baseUrl()}:runQuery?key=${encodeURIComponent(FIREBASE.apiKey)}`, {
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
