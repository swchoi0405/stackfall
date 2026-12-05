// Leaderboard panel on the start / game-over screen.
import { leaderboardEnabled, fetchTop, submitScore, cleanName } from './leaderboard.js';

const NAME_KEY = 'stackfall-name';
const $ = (id) => document.getElementById(id);

export function setupRankUI() {
  const box = $('rank');
  if (!leaderboardEnabled()) return { show() {}, hide() {} };

  const form = $('rank-form');
  const input = $('rank-name');
  const status = $('rank-status');
  const list = $('rank-list');
  input.value = localStorage.getItem(NAME_KEY) || '';

  let pending = null; // the finished game's result waiting to be submitted
  let myEntry = null; // last submitted entry, highlighted in the list
  let busy = false;   // a submit is in flight: ignore extra taps / Enter presses
  let loadId = 0;     // only the newest list request may draw
  let countdown = null; // timer while waiting for the 10 s gap between submits

  function stopCountdown() {
    clearInterval(countdown);
    countdown = null;
  }

  // Show "N초 후 자동 등록" and press the submit button by itself when time is up.
  // (Like a while-loop with time.sleep(1) in Python, but without freezing the page.)
  function startCountdown(waitMs) {
    stopCountdown();
    const button = form.querySelector('button');
    const end = Date.now() + waitMs;
    const tick = () => {
      const left = Math.ceil((end - Date.now()) / 1000);
      if (left <= 0) {
        stopCountdown();
        button.disabled = false;
        form.requestSubmit();
        return;
      }
      button.disabled = true;
      status.textContent = `방금 등록했어요. ${left}초 후 자동으로 등록해요.`;
    };
    tick();
    countdown = setInterval(tick, 250);
  }

  function render(rows) {
    list.replaceChildren(...rows.map((r, i) => {
      const li = document.createElement('li');
      if (myEntry && r.name === myEntry.name && r.score === myEntry.score) li.className = 'me';
      const pos = document.createElement('span'); pos.className = 'pos'; pos.textContent = String(i + 1);
      const who = document.createElement('span'); who.className = 'who'; who.textContent = r.name; // textContent: never HTML
      const pts = document.createElement('span'); pts.className = 'pts'; pts.textContent = r.score.toLocaleString();
      li.append(pos, who, pts);
      return li;
    }));
    if (rows.length === 0) status.textContent = '아직 기록이 없어요. 첫 기록을 남겨 보세요!';
  }

  async function load() {
    const id = ++loadId;
    status.textContent = '불러오는 중…';
    try {
      const rows = await fetchTop(10);
      if (id !== loadId) return;
      status.textContent = '';
      render(rows);
    } catch {
      if (id !== loadId) return;
      status.textContent = '랭킹을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.';
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pending || busy) return;
    const name = cleanName(input.value);
    if (!name) { status.textContent = '닉네임을 입력해 주세요.'; input.focus(); return; }
    localStorage.setItem(NAME_KEY, name);
    const entry = { ...pending, name };
    busy = true;
    form.querySelector('button').disabled = true;
    status.textContent = '등록 중…';
    try {
      const result = await submitScore(entry);
      if (result.status === 'tooSoon') {
        startCountdown(result.waitMs);
        return;
      }
      pending = null;
      form.hidden = true;
      input.blur();
      if (result.status === 'notBest') {
        myEntry = null;
        await load();
        status.textContent = `내 최고 기록(${result.best.toLocaleString()}점)보다 낮아서 등록하지 않았어요.`;
        return;
      }
      myEntry = entry;
      await load();
      status.textContent = '등록했어요! (계정(기기)당 최고 기록 1개만 올라가요)';
    } catch {
      status.textContent = '등록하지 못했어요. 잠시 뒤 다시 눌러 주세요.';
    } finally {
      busy = false;
      if (!countdown) form.querySelector('button').disabled = false;
    }
  });

  return {
    // result = { score, lines, level } after a game over, or null on the start screen
    show(result = null) {
      stopCountdown();
      pending = result && result.score > 0 ? result : null;
      form.hidden = !pending;
      box.hidden = false;
      load();
    },
    hide() { stopCountdown(); box.hidden = true; },
  };
}
