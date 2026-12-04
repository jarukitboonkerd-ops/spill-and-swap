import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decks, legacyBasicQuestions } from '../questions.mjs';
import { createRoomStore } from '../room.mjs';

function fixture({ swap = false } = {}) {
  let now = 1000;
  const rooms = new Map();
  const store = createRoomStore({
    now: () => now,
    shuffle: (answers) => answers.reverse(),
    rooms,
  });
  const { code, token: host } = store.createRoom();
  if (!swap) {
    delete rooms.get(code).swapStarter;
    delete rooms.get(code).basicQuestions;
    delete rooms.get(code).requireLobbyReady;
  }
  const { token: guest } = store.join(code, '1'.repeat(32));
  const state = (token = host) => store.read(code, token);
  const tick = (ms) => { now += ms; };
  const start = () => {
    if (swap) store.setLobbyReady(code, host, true);
    const round = swap ? store.setLobbyReady(code, guest, true) : store.start(code, host);
    tick(3000);
    return round.roundId;
  };
  return { store, rooms, code, host, guest, state, start, tick, expire: () => { now += 60_000; } };
}

test('reveals on last submission and keeps the shuffled order', () => {
  const { store, code, host, guest, state, start } = fixture();
  const id = start();
  store.submit(code, host, id, 'หนึ่ง');
  assert.equal(state(guest).answers, null);
  store.submit(code, guest, id, 'สอง');
  assert.deepEqual(state().answers, ['สอง', 'หนึ่ง']);
  assert.deepEqual(state(guest).answers, state().answers);
});

test('closes on a status read at the deadline with partial or zero answers', () => {
  for (const send of [true, false]) {
    const { store, code, host, state, start, expire } = fixture();
    const id = start();
    assert.equal(state().deadline - state().serverNow, 60_000);
    if (send) store.submit(code, host, id, 'ทัน');
    expire();
    assert.equal(state().phase, 'revealed');
    assert.deepEqual(state().answers, send ? ['ทัน'] : []);
  }
});

test('rejects a submission at the deadline before any status read', () => {
  const { store, code, host, state, start, expire } = fixture();
  const id = start();
  expire();
  assert.throws(() => store.submit(code, host, id, 'สาย'), { status: 409 });
  assert.deepEqual(state().answers, []);
});

test('rejects duplicate, invalid and stale submissions while retaining duplicate text from different people', () => {
  const { store, code, host, guest, state, start } = fixture();
  const id = start();
  for (const invalid of [' ', '🙂'.repeat(501), null]) {
    assert.throws(() => store.submit(code, host, id, invalid), { status: 400 });
  }
  const answer = '🙂'.repeat(500);
  assert.equal(state().submittedCount, 0);
  store.submit(code, host, id, answer);
  assert.throws(() => store.submit(code, host, id, 'ซ้ำ'), { status: 409 });
  store.submit(code, guest, id, answer);
  assert.deepEqual(state().answers, [answer, answer]);
  store.ready(code, host, id, true);
  store.ready(code, guest, id, true);
  assert.equal(state().answers, null);
  assert.equal(state().playerCount, 2);
  assert.notEqual(state().roundId, id);
  assert.throws(() => store.submit(code, guest, id, 'เก่า'), { status: 409 });
  assert.equal(state().submittedCount, 0);
});

test('unanimous readiness advances three starter questions and then locks every mode', () => {
  const { store, code, host, guest, state, start, tick } = fixture({ swap: true });
  assert.deepEqual(state().unlockedModes, ['basic']);
  const questions = new Set();
  let id = start();
  for (let number = 1; number <= 3; number += 1) {
    assert.equal(state().questionNumber, number);
    assert.equal(state().question, decks.basic[number - 1]);
    questions.add(state().question);
    store.submit(code, host, id, 'หนึ่ง');
    store.submit(code, guest, id, 'สอง');
    assert.deepEqual(state().answers, ['สอง']);
    assert.deepEqual(state(guest).answers, ['หนึ่ง']);
    store.ready(code, host, id, true);
    store.ready(code, host, id, true);
    assert.equal(state(guest).readyCount, 1);
    assert.equal(state(guest).isReady, false);
    assert.equal(state().isReady, true);
    store.ready(code, host, id, false);
    store.ready(code, guest, id, true);
    assert.equal(state().phase, 'revealed');
    assert.equal(state().readyCount, 1);
    store.ready(code, host, id, true);
    assert.equal(state().readyCount, 0);
    assert.equal(state().answers, null);
    assert.throws(() => store.ready(code, guest, id, true), { status: 409 });
    id = state().roundId;
    tick(3000);
  }
  assert.equal(questions.size, 3);
  assert.equal(state().phase, 'modes');
  assert.deepEqual(state().unlockedModes, []);
  assert.equal(state().submissionRoster, undefined);
  assert.equal(state().dealStartsAt, undefined);
  assert.throws(() => store.selectMode(code, guest, 'memories'), { status: 403 });
  for (const { id: mode } of state().modes) {
    assert.throws(() => store.selectMode(code, host, mode), { status: 409 });
  }
  assert.equal(state(guest).phase, 'modes');
});

test('rooms created before the swap demo can still select their previously available modes', () => {
  const { store, code, host, guest, state, start, tick, expire } = fixture();
  let id = start();
  for (let number = 1; number <= legacyBasicQuestions.length; number += 1) {
    expire();
    assert.equal(state().phase, 'revealed');
    assert.equal(state().submissionRoster, undefined);
    assert.equal(state().dealStartsAt, undefined);
    store.ready(code, host, id, true);
    const next = store.ready(code, guest, id, true);
    id = next.roundId;
    tick(3000);
  }
  assert.deepEqual(state().unlockedModes, ['basic', 'memories', 'multiverse']);
  store.selectMode(code, host, 'multiverse');
  assert.equal(state(guest).mode, 'multiverse');
  assert.equal(state().questionNumber, 1);
  assert.equal(state().phase, 'answering');
  assert.equal(state().swapRound, undefined);
});

test('an incomplete starter round preserves empty roster slots and deals the submitted answer privately', () => {
  const { store, code, host, guest, state, start, expire } = fixture({ swap: true });
  const id = start();
  store.submit(code, host, id, 'ของโฮสต์');
  assert.equal(state(guest).answers, null);
  expire();
  const revealed = state();
  assert.deepEqual(revealed.answers, []);
  assert.deepEqual(revealed.submissionRoster, [{ name: 'โฮสต์', sealed: true }, { name: 'เพื่อน 1', sealed: false }]);
  assert.equal(revealed.dealStartsAt, revealed.serverNow + 800);
  assert.deepEqual(state(guest).answers, ['ของโฮสต์']);
  assert.equal(state(guest).dealStartsAt, revealed.dealStartsAt);
});

test('reloading a persisted swap reveal preserves its deal time and provides a past start for older rooms', () => {
  const { store, rooms, code, host, guest, start } = fixture({ swap: true });
  const id = start();
  store.submit(code, host, id, 'หนึ่ง');
  const revealed = store.submit(code, guest, id, 'สอง');
  const savedRooms = structuredClone(rooms);
  const restored = createRoomStore({ rooms: savedRooms, now: () => revealed.serverNow + 300 });
  assert.equal(restored.read(code, host).dealStartsAt, revealed.serverNow + 800);
  assert.deepEqual(restored.read(code, host).answers, ['สอง']);

  delete savedRooms.get(code).dealStartsAt;
  const legacyReveal = restored.read(code, host);
  assert.equal(legacyReveal.dealStartsAt, legacyReveal.answerStartsAt);
  assert.ok(legacyReveal.dealStartsAt < legacyReveal.serverNow);
});

test('server reserves three seconds before opening and sixty seconds to answer', () => {
  const { store, code, host, tick } = fixture();
  const round = store.start(code, host);
  assert.equal(round.answerStartsAt, round.serverNow + 3000);
  assert.equal(round.deadline, round.answerStartsAt + 60_000);
  tick(2999);
  assert.throws(() => store.submit(code, host, round.roundId, 'early'), {status: 409});
  tick(1);
  assert.equal(store.submit(code, host, round.roundId, 'on time').hasSubmitted, true);
});

test('lobby readiness updates each player and starts the clock only once with at least two players', () => {
  const store = createRoomStore({ now: () => 1000 });
  const { code, token: host } = store.createRoom();
  assert.equal(store.setLobbyReady(code, host, true).phase, 'lobby');
  const { token: guest } = store.join(code, '1'.repeat(32), 'พลอย');
  assert.deepEqual(store.read(code, guest).lobbyReady, [true, false]);
  assert.throws(() => store.start(code, host), { status: 409 });
  assert.deepEqual(store.setLobbyReady(code, host, false).lobbyReady, [false, false]);
  assert.equal(store.setLobbyReady(code, guest, true).phase, 'lobby');
  const round = store.setLobbyReady(code, host, true);
  assert.equal(round.phase, 'answering');
  assert.equal(round.answerStartsAt, 4000);
  assert.equal(round.readyCount, 0);
  assert.equal(round.lobbyReady, undefined);
  assert.equal(store.setLobbyReady(code, host, true).roundId, round.roundId);
});

test('a stored round without a countdown keeps its original deadline', () => {
  const rooms = new Map();
  const store = createRoomStore({rooms, now: () => 1000});
  const {code, token} = store.createRoom();
  const state = rooms.get(code);
  delete state.requireLobbyReady;
  store.start(code, token);
  state.deadline = 61_000;
  delete state.answerStartsAt;
  delete state.basicQuestions;
  delete state.swapStarter;
  assert.equal(store.read(code, token).answerStartsAt, 1000);
  assert.equal(store.read(code, token).question, legacyBasicQuestions[0]);
  assert.equal(store.submit(code, token, 1, 'existing room').hasSubmitted, true);
});
