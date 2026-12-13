import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanCode, validCode, randomCode, encodeBoard, decodeBoard, setAt, seededRng, CODE_CHARS, clockText, SPEED_UP_EVERY_MS, Room, SEATS, MAX_PLAYERS, READY_MARK, hangulToKeys } from '../src/versus-net.js';
import { Game } from '../src/game.js';

test('room codes: 4 easy-to-read characters', () => {
  for (let i = 0; i < 200; i++) assert.ok(validCode(randomCode()));
  assert.ok(!/[IO01]/.test(CODE_CHARS));
  assert.equal(cleanCode(' ab-3k9 '), 'AB3K');
  assert.equal(validCode('AB3'), false);
  assert.equal(validCode('AB10'), false); // 1 and 0 are never used
});

test('board survives the trip to the other player', () => {
  const rows = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 0], [8, 8, 8, 0, 8, 8, 8, 8, 8, 8]];
  assert.deepEqual(decodeBoard(encodeBoard(rows)), rows);
  assert.deepEqual(decodeBoard(''), []);
});

test('setAt applies stream updates (put / patch paths)', () => {
  let d = setAt(null, '/', { host: 'a', p: { a: { sent: 0 } } });
  d = setAt(d, '/p/a/sent', 4);
  d = setAt(d, '/p/b', { sent: 1 });
  d = setAt(d, '/guest', 'b');
  assert.deepEqual(d, { host: 'a', guest: 'b', p: { a: { sent: 4 }, b: { sent: 1 } } });
  d = setAt(d, '/p/b', null);
  assert.deepEqual(d.p, { a: { sent: 4 } });
  assert.equal(setAt(d, '/', null), null);
});

test('both players get the same pieces from the same room + round', () => {
  const a = new Game(seededRng('ABCD:1'));
  const b = new Game(seededRng('ABCD:1'));
  const c = new Game(seededRng('ABCD:2'));
  const take = (g) => Array.from({ length: 30 }, () => g.takeNext()).join('');
  const seqA = take(a);
  assert.equal(seqA, take(b));
  assert.notEqual(seqA, take(c));
});

test('versus speed: the level follows play time, one step every 30 s', () => {
  const events = [];
  const g = new Game(seededRng('ABCD:1'));
  g.onEvent = (name, detail) => events.push([name, detail]);
  g.speedUpEveryMs = SPEED_UP_EVERY_MS;
  g.reset();
  assert.equal(g.elapsed, 0);
  g.update(16);
  assert.equal(g.level, 1);
  g.elapsed = SPEED_UP_EVERY_MS - 10;
  g.update(16);
  assert.equal(g.level, 2);
  assert.deepEqual(events.find(([n]) => n === 'levelUp'), ['levelUp', 2]);
  g.elapsed = 2.5 * 60 * 1000; // 2:30 -> 5 steps
  g.update(16);
  assert.equal(g.level, 6);
  g.elapsed = 60 * 60 * 1000; // stops at the fastest gravity
  g.update(16);
  assert.equal(g.level, 20);
});

test('versus speed: lines do not change the level, pause stops the clock', () => {
  const g = new Game(seededRng('ABCD:1'));
  g.speedUpEveryMs = SPEED_UP_EVERY_MS;
  g.reset();
  for (let i = 0; i < 12; i++) {
    const y = g.board.length - 1;
    g.board[y] = g.board[y].map(() => 1); // a full bottom row, cleared by the next lock
    g.hardDrop();
  }
  assert.ok(g.lines >= 12);
  assert.equal(g.level, 1);
  const before = g.elapsed;
  g.paused = true;
  g.update(5000);
  assert.equal(g.elapsed, before);
});

test('solo keeps the old rule: time alone never raises the level', () => {
  const g = new Game(seededRng('ABCD:1'));
  g.elapsed = 10 * 60 * 1000;
  g.update(16);
  assert.equal(g.level, 1);
  assert.equal(g.speedUpEveryMs, 0);
});

test('clockText shows m:ss', () => {
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(83456), '1:23');
  assert.equal(clockText(600000), '10:00');
});

test('a room has four seats; others() lists the seated players that are present', () => {
  assert.equal(MAX_PLAYERS, 4);
  assert.deepEqual(SEATS, ['host', 'guest', 'g2', 'g3']);
  const room = new Room('ABCD', 'carol');
  assert.deepEqual(room.seats(), []);
  assert.deepEqual(room.others(), []);
  const state = (name) => ({ name, round: 1, phase: 'ready', board: READY_MARK });
  room.data = {
    host: 'alice', guest: 'bob', g2: 'carol', g3: 'dave',
    p: { alice: state('a'), carol: state('c'), dave: state('d') }, // bob has a seat but wrote nothing yet
  };
  assert.equal(room.isHost, false);
  assert.equal(room.mySeat, 'g2');
  assert.deepEqual(room.seats().map((x) => x.seat), ['host', 'guest', 'g2', 'g3']);
  assert.deepEqual(room.others().map((o) => [o.seat, o.id, o.s.name]), [['host', 'alice', 'a'], ['g3', 'dave', 'd']]);
  assert.equal(room.hostState.name, 'a');
  assert.equal(room.me.name, 'c');
});

test('the ready mark fits the board rule on the server (digits only) and is not a board', () => {
  assert.match(READY_MARK, /^[0-9]{1,9}$/);
  assert.deepEqual(decodeBoard(READY_MARK), []);
});

test('room code typed with the keyboard in Korean mode', () => {
  assert.equal(hangulToKeys('ㅏㅡ27'), 'km27'); // K M 2 7
  assert.equal(hangulToKeys('가나'), 'rksk'); // R K S K
  assert.equal(hangulToKeys('닭'), 'ekfr'); // two last consonants = two keys
  assert.equal(hangulToKeys('뷁'), 'qnpfr'); // compound vowel + compound last consonant
  assert.equal(hangulToKeys('ㄲㅃ'), 'RQ'); // shift letters
  assert.equal(hangulToKeys('AB12'), 'AB12');
  assert.equal(cleanCode('ㅏㅡ27'), 'KM27');
  assert.equal(cleanCode('가나'), 'RKSK');
  assert.equal(cleanCode('ㅎㅗㄹ7'), 'GHF7');
  assert.equal(cleanCode('홅'), 'GHFX');
  assert.ok(validCode(cleanCode('ㅎㅗㄹ7')));
  // every key of the Korean layout maps to a single Latin letter
  const keys = 'qwertyuiopasdfghjklzxcvbnm';
  const hangul = 'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ';
  assert.equal(hangulToKeys(hangul), keys);
  assert.equal(hangulToKeys('ㅃㅉㄸㄲㅆㅒㅖ'), 'QWERTOP');
});
