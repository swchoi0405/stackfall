// Versus (2 to 4 friends): lobby, room sync, garbage exchange, places, rematch.
// main.js owns the game loop; this file tells it when a round starts and ends.
//
// How a round runs (everyone follows the host's round number):
//   ready    every player waits in the room
//   playing  the host presses 시작 and writes phase 'playing': that is the start signal.
//            Each page counts 3-2-1 and then plays with the same piece order.
//   over     my stack reached the top        won   I am the last one playing
// Attacks: every attack goes to one random opponent who is still playing. I publish how
// many lines I sent to each seat so far ("atk"), each receiver applies the increase.
import { Room, versusEnabled, cleanCode, validCode, encodeBoard, decodeBoard, seededRng, clockText, READY_MARK, MAX_PLAYERS, HANGUL } from './versus-net.js';
import { cleanName } from './leaderboard.js';
import { HIDDEN } from './board.js';
import { SHAPES, TYPE_ID } from './pieces.js';
import { VERSION, latestVersion } from './version.js';

const NAME_KEY = 'stackfall-name'; // same nickname as the leaderboard
const RELOADED_KEY = 'stackfall-reloaded-for'; // sessionStorage: version we already reloaded for
const RESUME_KEY = 'stackfall-versus-resume'; // sessionStorage: reopen the lobby after that reload
const SEND_GAP_MS = 150; // send my board at most this often
const HEARTBEAT_MS = 2000; // ... and at least this often while playing
const LOST_AFTER_MS = 15000; // no news from a playing opponent for this long = disconnected
const START_GRACE_MS = 8000; // an opponent still "ready" this long after my round began is not in it
const COUNT_STEP_MS = 800;
const MAX_ATTACK = 30; // biggest single attack accepted from another player
const $ = (id) => document.getElementById(id);

// app = { game, sound, showOverlay(title, text), beginRound(rng), endRound(), backToSolo() }
export function setupVersus(app) {
  const openBtn = $('vs-open');
  const none = { active: () => false, playing: () => false, update() {}, onTopOut() {}, opponents: () => [], setOpenVisible() {}, openInvite() {} };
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
  const panel = $('opp-panel');
  const slots = [...panel.querySelectorAll('.opp-slot')];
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
  // What I know about each other player, by uid:
  // { t, seenAt, got, boardText, board, modern }  (got = garbage lines already taken from them this round)
  const peers = new Map();
  let roundAt = 0; // when my round began (performance.now())
  let inRound = new Set(); // opponents seen playing this round
  let atk = {}; // seat -> lines I sent there this round
  let atkDirty = false;
  let assigned = 0; // part of game.sent that already has a target
  let lastSendAt = 0;
  let lastSent = { board: null, sent: -1 };
  let wins = 0;
  let losses = 0;
  let result = null; // 'won' | 'lost' | 'draw' in the result view
  let place = 0; // my place this round (1 = winner)
  let total = 0; // players in this round
  let rivalId = null; // the one opponent still playing when I topped out (for a draw)
  let autoStart = false; // host asked for a rematch: start as soon as everyone is ready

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

  const others = () => (room ? room.others() : []);
  function peer(id) {
    let rec = peers.get(id);
    if (!rec) { rec = { t: null, seenAt: performance.now(), got: 0, boardText: '', board: null, modern: false }; peers.set(id, rec); }
    return rec;
  }
  // Still playing my round / about to (counting down on their screen).
  const isAlive = (o, now) => o.s.round === round && o.s.phase === 'playing' && now - peer(o.id).seenAt < LOST_AFTER_MS;
  const isStarting = (o, now) => o.s.round === round && o.s.phase === 'ready' && now - roundAt < START_GRACE_MS;
  const stillIn = (now) => others().filter((o) => isAlive(o, now) || isStarting(o, now));
  // Players waiting for the same round as me, on the same version of the rules.
  const readyOthers = () => others().filter((o) => o.s.phase === 'ready' && o.s.round === round && o.s.board === READY_MARK);
  const outdated = () => others().filter((o) => o.s.phase === 'ready' && o.s.round === round && o.s.board !== READY_MARK);
  // Friends who are still in the middle of a game (and not gone silent).
  // (A page on the old version plays on by itself and does not count.)
  const midGame = (now) => others().filter((o) => o.s.phase === 'playing' && peer(o.id).modern && now - peer(o.id).seenAt < LOST_AFTER_MS);

  function tally() {
    if (wins + losses === 0) return '';
    const list = others();
    return list.length === 1 ? `\n나 ${wins} : ${losses} ${list[0].s.name}` : `\n나 ${wins}승 ${losses}패`;
  }

  function showLobby(note = '') {
    view = 'lobby';
    document.body.classList.add('versus');
    show({ title: '친구와 대전', text: `한 명이 방을 만들고, 다른 사람은 방 코드를 입력해요.\n(최대 ${MAX_PLAYERS}명)`, showLobby: true, note, leave: '돌아가기' });
    showScore();
  }

  function showWaiting(note) {
    view = 'waiting';
    const list = others();
    const alone = list.length === 0;
    const ready = readyOthers();
    const old = outdated();
    const host = room.hostState;
    const busyNow = midGame(performance.now()).length > 0;
    let auto = '';
    if (old.length) auto = `${old[0].s.name} 님은 예전 버전이에요. 새로고침한 뒤 다시 들어와야 해요.`;
    else if (alone) auto = '친구를 기다리는 중…';
    else if (room.isHost && busyNow) auto = '아직 게임 중인 친구가 있어요. 끝나면 시작할 수 있어요.';
    else if (room.isHost) auto = ready.length ? '다 모였으면 시작을 눌러 주세요.' : '친구가 준비하는 중…';
    else if (host && host.phase === 'playing') auto = '게임이 진행 중이에요. 끝나면 함께 시작해요.';
    else if (host && host.phase !== 'ready') auto = '방장의 재대결을 기다리는 중…';
    else auto = '방장이 시작하기를 기다리는 중…';
    const full = list.length + 1 >= MAX_PLAYERS;
    show({
      title: alone ? '방 코드' : '대전 준비',
      text: alone ? `친구에게 초대 링크를 보내거나\n이 코드를 알려 주세요. (최대 ${MAX_PLAYERS}명)`
        : `${[room.me?.name ?? '나', ...list.map((o) => o.s.name)].join(' · ')}\n${list.length + 1} / ${MAX_PLAYERS}명`,
      code: full ? '' : room.code,
      note: note ?? auto,
      rematch: room.isHost && !alone,
    });
    rematchBtn.textContent = `시작 (${ready.length + 1}명)`;
    rematchBtn.disabled = ready.length === 0 || busyNow;
  }

  // The opponent boxes: how many boards, whose they are, my numbers.
  function showScore() {
    const list = others();
    const n = Math.max(1, list.length);
    if (panel.dataset.count !== String(n)) {
      panel.dataset.count = String(n);
      document.body.dataset.opps = String(n);
      slots.forEach((el, i) => { el.hidden = i >= n; });
    }
    slots.forEach((el, i) => { el.lastElementChild.textContent = list[i]?.s.name ?? ''; });
    oppName.textContent = list.length > 1 ? `상대 ${list.length}명` : list[0]?.s.name ?? '상대';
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
      wins = 0; losses = 0; autoStart = false;
      peers.clear();
      room.onChange = sync;
      view = 'waiting';
      show({ title: '연결 중…', note: '' });
      nameInput.blur(); codeInput.blur();
      await room.listen();
    } catch (e) {
      status.textContent = e.reason === 'missing' ? '그 코드의 방이 없어요. 코드를 다시 확인해 주세요.'
        : e.reason === 'own' ? '내가 만든 방이에요. 친구가 이 코드로 들어와야 해요.'
        : e.reason === 'full' ? `방이 가득 찼어요. (최대 ${MAX_PLAYERS}명)`
        : '연결하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.';
    } finally {
      busy = false;
    }
  }

  // My board as the others should see it: locked cells + the falling piece.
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

  const readyFields = () => ({ round, phase: 'ready', sent: 0, atk: null, board: READY_MARK });

  // Host only: start the round for everyone who is ready.
  function hostStart() {
    if (view !== 'waiting' || !room?.isHost || readyOthers().length === 0 || midGame(performance.now()).length) return;
    autoStart = false;
    room.write({ round, phase: 'playing', sent: 0, atk: null, board: '' }); // the start signal
    startCountdown();
  }

  function startCountdown() {
    view = 'countdown';
    clearInterval(timer);
    const list = others().filter((o) => o.s.round === round);
    const title = list.length === 1 ? `${list[0].s.name} 님과 대전!` : `${list.length + 1}명 대전!`;
    let n = 3;
    const tick = () => {
      if (n === 0) { clearInterval(timer); startRound(); return; }
      show({ title: String(n), text: `${title}${tally()}`, leave: '' });
      sound.play('count', 0);
      n--;
    };
    sound.unlock?.();
    tick();
    timer = setInterval(tick, COUNT_STEP_MS);
  }

  function startRound() {
    view = 'playing';
    result = null; place = 0; total = 0; rivalId = null;
    roundAt = performance.now();
    inRound = new Set();
    atk = {}; atkDirty = false; assigned = 0;
    for (const rec of peers.values()) { rec.got = 0; rec.seenAt = roundAt; }
    lastSent = { board: null, sent: -1 };
    box.hidden = true;
    sound.play('count', 1);
    app.beginRound(seededRng(`${room.code}:${round}`));
    room.write({ round, phase: 'playing', sent: 0, atk: null, board: boardText() });
    showScore();
    sync(room.data); // attacks that arrived during my countdown
  }

  // Lines a player has sent to me so far this round.
  function incomingFrom(o) {
    const a = o.s.atk;
    if (a && typeof a === 'object') return Number(a[room.mySeat]) || 0;
    // No per-target numbers: a 1:1 room on a server that still has the 1:1 rules.
    return room.seats().length === 2 ? Number(o.s.sent) || 0 : 0;
  }

  // Give every attack I made a target: one random opponent who is still in the round.
  function assignAttacks(now) {
    const lines = game.sent - assigned;
    if (lines <= 0) return;
    const targets = stillIn(now);
    if (targets.length === 0) return; // kept until somebody can take it
    const to = targets[Math.floor(Math.random() * targets.length)];
    atk[to.seat] = (atk[to.seat] ?? 0) + lines;
    assigned = game.sent;
    atkDirty = true;
  }

  // Am I the last one playing?
  function judge(now) {
    if (view !== 'playing' || !room) return;
    const list = others();
    if (list.some((o) => isAlive(o, now) || isStarting(o, now))) return;
    const mine = list.filter((o) => o.s.round === round);
    const silent = mine.some((o) => o.s.phase === 'playing'); // "playing" but no news for 15 s
    const beaten = mine.some((o) => o.s.phase === 'over');
    finish(true, silent ? '상대의 연결이 끊겼어요.' : beaten ? '' : inRound.size ? '상대가 나갔어요.' : '상대가 시작하지 않았어요.');
  }

  function finish(won, why = '') {
    clearInterval(timer);
    const left = stillIn(performance.now());
    for (const o of left) inRound.add(o.id);
    total = inRound.size + 1;
    place = won ? 1 : Math.max(2, left.length + 1);
    rivalId = !won && left.length === 1 ? left[0].id : null;
    view = 'result';
    result = won ? 'won' : 'lost';
    if (won) wins++; else losses++;
    app.endRound(won);
    room.write({ phase: won ? 'won' : 'over', sent: game.sent, board: boardText() });
    showResult(why);
    showScore();
  }

  let resultWhy = ''; // why the round ended (somebody left / lost connection), kept on the result screen
  function showResult(note = resultWhy) {
    resultWhy = note;
    const many = total >= 3;
    const list = others();
    show({
      title: result === 'won' ? '승리!' : result === 'draw' ? '무승부' : many ? `${place}등` : '패배',
      text: `보낸 방해줄 ${game.sent}줄${many ? `\n${total}명 중 ${place}등` : ''}${tally()}`,
      note,
      rematch: true,
    });
    rematchBtn.textContent = list.length ? '재대결' : '이 방에서 새 친구 기다리기';
    rematchBtn.hidden = !list.length && !room?.isHost;
  }

  // Called for every change in the room (and with null when the room is gone).
  function sync(data) {
    if (!room || view === 'closed' || view === 'lobby') return;
    if (!data || !data.host) {
      // The host closed the room.
      const wasPlaying = view === 'playing';
      clearInterval(timer);
      room.closed = true; room.source?.close(); room = null;
      peers.clear();
      if (wasPlaying) app.endRound(true);
      showLobby('방이 닫혔어요. (방장이 나갔어요)');
      return;
    }
    const now = performance.now();
    const list = others();
    const here = new Set(list.map((o) => o.id));
    for (const id of [...peers.keys()]) if (!here.has(id)) peers.delete(id);
    for (const o of list) {
      const rec = peer(o.id);
      if (o.s.t !== rec.t) { rec.t = o.s.t; rec.seenAt = now; } // they wrote something: still there
      if (o.s.board === READY_MARK) rec.modern = true;
      const text = o.s.board ?? '';
      if (text !== rec.boardText) {
        rec.boardText = text;
        rec.board = text.length >= 10 ? decodeBoard(text) : null;
      }
    }

    if (view === 'playing') {
      for (const o of list) {
        if (o.s.round !== round) continue;
        if (o.s.phase !== 'ready') inRound.add(o.id);
        const rec = peer(o.id);
        const sum = incomingFrom(o);
        if (sum > rec.got) {
          const lines = Math.min(sum - rec.got, MAX_ATTACK); // never trust a huge number from the network
          rec.got = sum;
          game.receiveGarbage(lines);
          sound.play('warn');
          navigator.vibrate?.(15);
        }
      }
      // Somebody already won this round (my page was asleep for a while): I am out.
      if (list.some((o) => o.s.round === round && o.s.phase === 'won')) finish(false);
      else judge(now);
    } else if (view === 'countdown') {
      // Everyone else left during 3-2-1: back to waiting (only the host can still be here then).
      if (!list.some((o) => o.s.round === round)) {
        clearInterval(timer);
        room.write(readyFields());
        showWaiting(list.length ? undefined : '상대가 나갔어요. 새 친구를 기다리는 중…');
      }
    } else if (view === 'waiting') {
      const host = room.hostState;
      const me = room.me;
      if (!room.isHost && host) {
        const starting = host.phase === 'playing' && host.round === round;
        if (starting && me?.phase === 'ready' && me.round === round && peer(data.host).modern) { startCountdown(); showScore(); return; }
        // Follow the host's round number: the one it waits for, or the one after its running game.
        const want = host.phase === 'ready' ? host.round : host.round + 1;
        if (!starting && want !== round) { round = want; room.write(readyFields()); }
      }
      showWaiting();
      if (list.length === 0) autoStart = false; // alone again: the next friend should not start the game by joining
      if (room.isHost && autoStart) {
        const ready = readyOthers();
        if (ready.length > 0 && ready.length === list.length) hostStart();
      }
    } else if (view === 'result') {
      if (list.length === 0) {
        showResult('상대가 나갔어요.');
      } else {
        // The last two topped out at the same moment: nobody won.
        const rival = rivalId && list.find((o) => o.id === rivalId);
        if (result === 'lost' && rival && rival.s.round === round && rival.s.phase === 'over') {
          result = 'draw'; losses--; rivalId = null; showResult('');
        }
        rematchBtn.textContent = '재대결';
        rematchBtn.hidden = false;
        const waiting = list.filter((o) => o.s.phase === 'ready' && o.s.round > round);
        const winner = list.find((o) => o.s.round === round && o.s.phase === 'won');
        const news = waiting.length ? (list.length === 1 ? '상대가 재대결을 원해요!' : `${waiting.length}명이 재대결을 기다려요!`)
          : winner && result === 'lost' ? `${winner.s.name} 님이 이겼어요.` : '';
        status.textContent = [resultWhy, news].filter(Boolean).join(' ');
      }
    }
    showScore();
  }

  // Get ready for the next round (rematch, or waiting for a new friend).
  function nextRound(note) {
    const host = room.hostState;
    round = room.isHost || !host ? round + 1 : host.phase === 'ready' ? host.round : host.round + 1;
    autoStart = room.isHost && others().length > 0;
    room.write(readyFields());
    for (const rec of peers.values()) { rec.board = null; rec.boardText = ''; }
    showWaiting(note);
    showScore();
    // sync() runs again when my own write comes back from the server.
  }

  async function leave() {
    clearInterval(timer);
    const r = room;
    const wasPlaying = view === 'playing';
    room = null;
    peers.clear();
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
    const text = `Stackfall에서 대전하자! 방 코드 ${room.code}`;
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
  // Room codes are Latin letters, but with the keyboard in Korean mode the same keys type Hangul.
  // cleanCode() reads Hangul as the keys that were pressed. The field is rewritten only while
  // no Hangul letter is being put together: changing it in the middle confuses the keyboard.
  let composing = false;
  function tidyCode() {
    if (composing) return;
    const clean = cleanCode(codeInput.value);
    if (codeInput.value !== clean) codeInput.value = clean;
  }
  function codeHint() {
    if (view !== 'lobby') return;
    if (HANGUL.test(codeInput.value)) status.textContent = `한글 자판이어도 괜찮아요. 코드: ${cleanCode(codeInput.value)}`;
    else if (status.textContent.startsWith('한글 자판')) status.textContent = '';
  }
  codeInput.addEventListener('compositionstart', () => { composing = true; });
  codeInput.addEventListener('compositionend', () => { composing = false; setTimeout(() => { tidyCode(); codeHint(); }, 0); });
  codeInput.addEventListener('input', (e) => { if (!e.isComposing) tidyCode(); codeHint(); });
  codeInput.addEventListener('blur', () => { composing = false; tidyCode(); codeHint(); });
  // One button, two jobs: 재대결 on the result screen, 시작 for the host in the room.
  rematchBtn.addEventListener('click', () => {
    if (!room) return;
    if (view === 'result') nextRound();
    else if (view === 'waiting') hostStart();
  });
  leaveBtn.addEventListener('click', leave);
  window.addEventListener('pagehide', () => { room?.leave(); });
  // The room screen only redraws when something changes. A friend who lost the connection
  // mid-game changes nothing, so look again now and then (it unlocks the host's 시작 button).
  setInterval(() => { if (view === 'waiting' && room?.isHost && rematchBtn.disabled && others().length) showWaiting(); }, 5000);

  return {
    active: () => view !== 'closed',
    playing: () => view === 'playing',
    // The other players' boards, in seat order: [{ rows, out }] (out = not playing my round any more).
    opponents() {
      if (!room) return [];
      const now = performance.now();
      const judged = view === 'playing' || view === 'result';
      return others().map((o) => ({
        rows: peer(o.id).board,
        out: judged && !(o.s.round === round && (o.s.phase === 'won' || isAlive(o, now) || isStarting(o, now))),
      }));
    },
    setOpenVisible(on) { openBtn.hidden = !on; },
    openInvite,
    // Every frame while a round is running.
    update(now) {
      if (view !== 'playing' || !room) return;
      showTime();
      assignAttacks(now);
      judge(now);
      if (view !== 'playing') return;
      if (now - lastSendAt < SEND_GAP_MS) return;
      const board = boardText();
      if (board === lastSent.board && game.sent === lastSent.sent && !atkDirty && now - lastSendAt < HEARTBEAT_MS) return;
      lastSendAt = now;
      lastSent = { board, sent: game.sent };
      const fields = { board, sent: game.sent };
      if (atkDirty) { fields.atk = { ...atk }; atkDirty = false; }
      room.write(fields);
      sentEl.textContent = String(game.sent);
    },
    // My stack reached the top.
    onTopOut() { if (view === 'playing') finish(false); },
  };
}
