// Versus (1:1 with a friend): lobby, room sync, garbage exchange, win / lose, rematch.
// main.js owns the game loop; this file tells it when a round starts and ends.
import { Room, versusEnabled, cleanCode, validCode, encodeBoard, decodeBoard, seededRng, clockText } from './versus-net.js';
import { cleanName } from './leaderboard.js';
import { HIDDEN } from './board.js';
import { SHAPES, TYPE_ID } from './pieces.js';
import { VERSION, latestVersion } from './version.js';

const NAME_KEY = 'stackfall-name'; // same nickname as the leaderboard
const RELOADED_KEY = 'stackfall-reloaded-for'; // sessionStorage: version we already reloaded for
const RESUME_KEY = 'stackfall-versus-resume'; // sessionStorage: reopen the lobby after that reload
const SEND_GAP_MS = 150; // send my board at most this often
const HEARTBEAT_MS = 2000; // ... and at least this often while playing
const LOST_AFTER_MS = 15000; // no news from the opponent for this long = disconnected
const COUNT_STEP_MS = 800;
const MAX_ATTACK = 30; // biggest single attack accepted from the other player
const $ = (id) => document.getElementById(id);

// app = { game, sound, showOverlay(title, text), beginRound(rng), endRound(), backToSolo() }
export function setupVersus(app) {
  const openBtn = $('vs-open');
  const none = { active: () => false, playing: () => false, update() {}, onTopOut() {}, opponentBoard: () => null, setOpenVisible() {}, openInvite() {} };
  if (!versusEnabled()) return none;

  const box = $('vs');
  const lobby = $('vs-lobby');
  const nameInput = $('vs-name');
  const codeInput = $('vs-code');
  const roomLabel = $('vs-room');
  const status = $('vs-status');
  const shareBtn = $('vs-share');
  const rematchBtn = $('vs-rematch');
  const leaveBtn = $('vs-leave');
  const oppName = $('opp-name');
  const sentEl = $('vs-sent');
  const timeEl = $('vs-time');
  const scoreEl = $('vs-score');
  nameInput.value = localStorage.getItem(NAME_KEY) || '';

  let view = 'closed'; // 'closed' | 'lobby' | 'waiting' | 'countdown' | 'playing' | 'result'
  let room = null;
  let round = 1;
  let busy = false;
  let timer = null; // countdown
  let oppSentSeen = 0; // opponent's "sent" total already turned into garbage for me
  let oppSeenAt = 0; // last time anything arrived from the opponent
  let oppBoard = null;
  let oppBoardText = '';
  let lastSendAt = 0;
  let lastSent = { board: null, sent: -1 };
  let wins = 0;
  let losses = 0;
  let result = null; // 'won' | 'lost' | 'draw' in the result view
  let oppId = null;

  const { game, sound } = app;

  function show({ title, text = '', showLobby = false, code = '', note = '', rematch = false, leave = '나가기' }) {
    shareBtn.hidden = !code;
    app.showOverlay(title, text);
    box.hidden = false;
    lobby.hidden = !showLobby;
    roomLabel.hidden = !code;
    roomLabel.textContent = code;
    status.textContent = note;
    rematchBtn.hidden = !rematch;
    rematchBtn.disabled = false;
    leaveBtn.hidden = !leave;
    leaveBtn.textContent = leave || '';
  }

  const tally = () => (wins + losses > 0 ? `\n나 ${wins} : ${losses} ${room?.opponent?.name ?? '상대'}` : '');

  function showLobby(note = '') {
    view = 'lobby';
    document.body.classList.add('versus');
    show({ title: '친구와 대전', text: '한 명이 방을 만들고, 다른 한 명이 방 코드를 입력해요.', showLobby: true, note, leave: '돌아가기' });
    showScore();
  }

  function showWaiting(note) {
    view = 'waiting';
    const alone = !room.opponent;
    show({
      title: alone ? '방 코드' : '대전 준비',
      text: alone ? '친구에게 초대 링크를 보내거나\n이 코드를 알려 주세요.' : '',
      code: alone ? room.code : '',
      note: note ?? (alone ? '친구를 기다리는 중…' : '상대를 기다리는 중…'),
    });
  }

  function showScore() {
    oppName.textContent = room?.opponent?.name ?? '상대';
    scoreEl.textContent = `${wins} : ${losses}`;
    sentEl.textContent = String(view === 'playing' || view === 'result' ? game.sent : 0);
    showTime();
  }

  // Play time of this round as m:ss. Only touches the page when the second changes.
  function showTime() {
    const text = clockText(view === 'playing' || view === 'result' ? game.elapsed : 0);
    if (timeEl.textContent !== text) timeEl.textContent = text;
  }

  function readName() {
    const name = cleanName(nameInput.value);
    if (!name) { status.textContent = '닉네임을 입력해 주세요.'; nameInput.focus(); return null; }
    localStorage.setItem(NAME_KEY, name);
    return name;
  }

  // A page left open since before an update would play by the old rules against a friend
  // who has the new ones (like two Arduinos with different firmware on one bus).
  // So before entering versus: if a newer version is live, reload into it and reopen the lobby.
  let reloading = false;
  async function reloadIfStale() {
    const latest = await latestVersion();
    if (reloading) return true;
    if (!latest || latest === VERSION || view !== 'lobby') return false;
    try {
      if (sessionStorage.getItem(RELOADED_KEY) === latest) return false; // tried already: no reload loop
      sessionStorage.setItem(RELOADED_KEY, latest);
      sessionStorage.setItem(RESUME_KEY, cleanCode(codeInput.value) || '-');
    } catch { return false; }
    reloading = true;
    location.reload();
    return true;
  }

  async function enter(make) {
    if (busy) return;
    const name = readName();
    if (!name) return;
    busy = true;
    status.textContent = '연결 중…';
    try {
      if (await reloadIfStale()) return;
      const r = await make(name);
      if (view !== 'lobby') { r.leave(); return; } // went back while connecting
      room = r;
      wins = 0; losses = 0; oppId = null;
      room.onChange = sync;
      oppBoard = null; oppBoardText = '';
      view = 'waiting';
      show({ title: '연결 중…', note: '' });
      nameInput.blur(); codeInput.blur();
      await room.listen();
    } catch (e) {
      status.textContent = e.reason === 'missing' ? '그 코드의 방이 없어요. 코드를 다시 확인해 주세요.'
        : e.reason === 'own' ? '내가 만든 방이에요. 친구가 이 코드로 들어와야 해요.'
        : e.reason === 'full' ? '이미 두 명이 들어가 있는 방이에요.'
        : '연결하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.';
    } finally {
      busy = false;
    }
  }

  // My board as the opponent should see it: locked cells + the falling piece.
  function boardText() {
    const rows = game.board.slice(HIDDEN).map((r) => r.slice());
    if (!game.over && game.piece) {
      const { type, rot, x, y } = game.piece;
      SHAPES[type][rot].forEach((line, r) => line.forEach((v, c) => {
        const row = rows[y + r - HIDDEN];
        if (v && row) row[x + c] = TYPE_ID[type];
      }));
    }
    return encodeBoard(rows);
  }

  function startCountdown() {
    view = 'countdown';
    clearInterval(timer);
    let n = 3;
    const tick = () => {
      if (n === 0) { clearInterval(timer); startRound(); return; }
      show({ title: String(n), text: `${room.opponent?.name ?? '상대'} 님과 대전!${tally()}`, leave: '' });
      sound.play('count', 0);
      n--;
    };
    sound.unlock?.();
    tick();
    timer = setInterval(tick, COUNT_STEP_MS);
  }

  function startRound() {
    view = 'playing';
    result = null;
    oppSentSeen = 0;
    oppSeenAt = performance.now();
    lastSent = { board: null, sent: -1 };
    box.hidden = true;
    sound.play('count', 1);
    app.beginRound(seededRng(`${room.code}:${round}`));
    room.write({ round, phase: 'playing', sent: 0, board: boardText() });
    showScore();
  }

  function finish(won, why = '') {
    clearInterval(timer);
    view = 'result';
    result = won ? 'won' : 'lost';
    if (won) wins++; else losses++;
    app.endRound(won);
    room.write({ phase: won ? 'won' : 'over', sent: game.sent, board: boardText() });
    showResult(why);
    showScore();
  }

  function showResult(note = '') {
    show({
      title: result === 'won' ? '승리!' : result === 'draw' ? '무승부' : '패배',
      text: `보낸 방해줄 ${game.sent}줄${tally()}`,
      note,
      rematch: true,
    });
    rematchBtn.textContent = room?.opponent ? '재대결' : '이 방에서 새 친구 기다리기';
    rematchBtn.hidden = !room?.opponent && !room?.isHost;
  }

  // Called for every change in the room (and with null when the room is gone).
  function sync(data) {
    if (!room || view === 'closed' || view === 'lobby') return;
    if (!data || !data.host) {
      // The host closed the room.
      const wasPlaying = view === 'playing';
      clearInterval(timer);
      room.closed = true; room.source?.close(); room = null;
      if (wasPlaying) app.endRound(true);
      showLobby('방이 닫혔어요. (상대가 나갔어요)');
      return;
    }
    const opp = room.opponent;
    if (opp) oppSeenAt = performance.now();
    if (opp?.board !== undefined && opp.board !== oppBoardText) {
      oppBoardText = opp.board;
      oppBoard = decodeBoard(opp.board);
    }
    if (!opp) { oppBoard = null; oppBoardText = ''; }

    if (view === 'playing') {
      if (!opp) { finish(true, '상대가 나갔어요.'); return; }
      if (opp.round !== round) return;
      const delta = (opp.sent ?? 0) - oppSentSeen;
      if (delta > 0) {
        oppSentSeen = opp.sent;
        game.receiveGarbage(Math.min(delta, MAX_ATTACK)); // never trust a huge number from the network
        sound.play('warn');
        navigator.vibrate?.(15);
      }
      if (opp.phase === 'over') finish(true);
    } else if (view === 'countdown') {
      if (!opp) { clearInterval(timer); nextRound('상대가 나갔어요. 새 친구를 기다리는 중…'); }
    } else if (view === 'waiting') {
      if (opp && opp.phase === 'ready' && opp.round === round && room.me?.phase === 'ready' && room.me.round === round) startCountdown();
      else showWaiting(opp && opp.round < round ? '상대의 재대결 수락을 기다리는 중…' : undefined);
    } else if (view === 'result') {
      if (!opp) {
        showResult('상대가 나갔어요.');
      } else {
        if (result === 'lost' && opp.phase === 'over' && opp.round === round) { result = 'draw'; losses--; showResult(); }
        rematchBtn.textContent = '재대결';
        rematchBtn.hidden = false;
        if (opp.phase === 'ready' && opp.round === round + 1) status.textContent = '상대가 재대결을 원해요!';
      }
    }
    // A different friend took the seat: start the win count again.
    if (room.opponentId && room.opponentId !== oppId) {
      if (oppId) { wins = 0; losses = 0; }
      oppId = room.opponentId;
    }
    showScore();
  }

  // Get ready for the next round (rematch, or waiting for a new friend).
  function nextRound(note) {
    round += 1;
    room.write({ round, phase: 'ready', sent: 0, board: '' });
    oppBoard = null; oppBoardText = '';
    showWaiting(note);
    // sync() runs again when my own write comes back from the server.
  }

  async function leave() {
    clearInterval(timer);
    const r = room;
    const wasPlaying = view === 'playing';
    room = null;
    if (wasPlaying) app.endRound(false);
    if (view === 'lobby') {
      view = 'closed';
      box.hidden = true;
      document.body.classList.remove('versus');
      app.backToSolo();
      return;
    }
    showLobby();
    await r?.leave();
  }

  // Invite link: the game's own address + ?room=CODE.
  const inviteUrl = (code) => `${location.origin}${location.pathname}?room=${code}`;
  async function share() {
    if (!room) return;
    const link = inviteUrl(room.code);
    const text = `Stackfall에서 1:1 대전하자! 방 코드 ${room.code}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Stackfall 대전', text, url: link }); // the phone's share sheet
        return;
      }
      await navigator.clipboard.writeText(link);
      status.textContent = '초대 링크를 복사했어요. 친구에게 붙여 넣어 보내세요.';
    } catch (e) {
      if (e?.name === 'AbortError') return; // closed the share sheet
      status.textContent = `링크를 복사하지 못했어요. 코드 ${room.code}를 직접 알려 주세요.`;
    }
  }
  shareBtn.addEventListener('click', share);

  // Opened from an invite link: go straight to the lobby with the code filled in.
  // (One tap on "참가" is still needed: phones only allow sound after a tap.)
  function openInvite() {
    let resumed = null;
    try { resumed = sessionStorage.getItem(RESUME_KEY); sessionStorage.removeItem(RESUME_KEY); } catch { /* private mode */ }
    const code = cleanCode(new URLSearchParams(location.search).get('room'));
    if (!validCode(code)) {
      if (resumed === null) return;
      // Back from the automatic reload into a newer version: continue where the player was.
      showLobby('새 버전으로 업데이트했어요. 다시 눌러 주세요.');
      if (validCode(resumed)) codeInput.value = resumed;
      return;
    }
    const clean = new URL(location.href);
    clean.searchParams.delete('room');
    history.replaceState(null, '', clean); // a reload should not join again
    showLobby('초대받은 방이에요. 닉네임을 확인하고 참가를 눌러 주세요.');
    codeInput.value = code;
  }

  openBtn.hidden = false;
  openBtn.addEventListener('click', () => { sound.unlock?.(); showLobby(); reloadIfStale(); });
  $('vs-create').addEventListener('click', () => enter(async (name) => {
    const r = await Room.create(name);
    round = 1;
    return r;
  }));
  $('vs-join').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = cleanCode(codeInput.value);
    if (!validCode(code)) { status.textContent = '방 코드 4글자를 입력해 주세요.'; codeInput.focus(); return; }
    enter(async (name) => {
      const r = await Room.join(code, name);
      round = r.round;
      return r;
    });
  });
  codeInput.addEventListener('input', () => { codeInput.value = cleanCode(codeInput.value); });
  rematchBtn.addEventListener('click', () => { if (view === 'result' && room) nextRound(); });
  leaveBtn.addEventListener('click', leave);
  window.addEventListener('pagehide', () => { room?.leave(); });

  return {
    active: () => view !== 'closed',
    playing: () => view === 'playing',
    opponentBoard: () => oppBoard,
    setOpenVisible(on) { openBtn.hidden = !on; },
    openInvite,
    // Every frame while a round is running.
    update(now) {
      if (view !== 'playing' || !room) return;
      showTime();
      if (now - oppSeenAt > LOST_AFTER_MS) { finish(true, '상대의 연결이 끊겼어요.'); return; }
      if (now - lastSendAt < SEND_GAP_MS) return;
      const board = boardText();
      if (board === lastSent.board && game.sent === lastSent.sent && now - lastSendAt < HEARTBEAT_MS) return;
      lastSendAt = now;
      lastSent = { board, sent: game.sent };
      room.write({ board, sent: game.sent });
      sentEl.textContent = String(game.sent);
    },
    // My stack reached the top.
    onTopOut() { if (view === 'playing') finish(false); },
  };
}
