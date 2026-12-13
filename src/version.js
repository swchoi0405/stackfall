// The version of the code this page is running. Keep it equal to CACHE in sw.js
// (tests/sw.test.js checks that), and raise both with every release.
export const VERSION = 'v12';

export function parseVersion(text) {
  const m = /VERSION = '([\w.-]+)'/.exec(String(text));
  return m ? m[1] : null;
}

// Ask the server which version is live right now (this same file, fetched fresh).
// null = could not tell (offline, slow network): the caller then just carries on.
export async function latestVersion(fetchFn = fetch, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(new URL('./version.js', import.meta.url), { cache: 'no-store', signal: ctrl.signal });
    return res.ok ? parseVersion(await res.text()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
