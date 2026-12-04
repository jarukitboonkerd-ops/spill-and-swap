import { randomBytes, randomInt } from 'node:crypto';

import { answerLimit, countCharacters, nicknameLimit } from './public/text-limits.mjs';
import { decks, legacyBasicQuestions, modes } from './questions.mjs';

export const newRoomCode = () => randomBytes(8).toString('hex');
const ROUND_MS = 60_000;
const SWAP_DEAL_DELAY_MS = 800;

export class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function answerStart(room) {
  return room.deadline === null ? null : room.answerStartsAt ?? room.deadline - ROUND_MS;
}

function questionsFor(room) {
  return room.mode === 'basic' ? room.basicQuestions ?? legacyBasicQuestions : decks[room.mode];
}

function isSwapRound(room) {
  return room.swapStarter === true && room.mode === 'basic';
}

function validateJoinKey(joinKey) {
  if (typeof joinKey !== 'string' || !/^[0-9a-f]{32}$/.test(joinKey)) {
    throw new RoomError(400, 'ข้อมูลเข้าห้องไม่ถูกต้อง');
  }
}

function playerNickname(name) {
  if (name === undefined) return undefined;
  const nickname = typeof name === 'string' ? name.trim() : '';
  if (!nickname || /\p{Cc}/u.test(nickname) || countCharacters(nickname) > nicknameLimit) {
    throw new RoomError(400, `กรอกชื่อเล่นความยาว 1–${nicknameLimit} ตัวอักษร`);
  }
  return nickname;
}

function displayName(room, player, index) {
  return room.playerNames?.get(player) ?? (player === room.host ? 'โฮสต์' : 'เพื่อน ' + index);
}

function shuffleAnswers(answers) {
  for (let i = answers.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [answers[i], answers[j]] = [answers[j], answers[i]];
  }
  return answers;
}

export function createRoomStore({ now = Date.now, shuffle = shuffleAnswers, rooms = new Map() } = {}) {

  function find(code) {
    const room = rooms.get(code);
    if (!room) throw new RoomError(404, 'ไม่พบห้องนี้');
    return room;
  }

  function member(code, token, hostOnly = false) {
    const room = find(code);
    if (!room.players.has(token) || (hostOnly && token !== room.host)) {
      throw new RoomError(403, 'ไม่มีสิทธิ์ทำรายการนี้');
    }
    return room;
  }

  function advance(room, time) {
    if (room.phase !== 'answering') return;
    if (time < room.deadline && room.submissions.size < room.players.size) return;
    if (isSwapRound(room)) {
      room.dealStartsAt = time + SWAP_DEAL_DELAY_MS;
      // Deal around a shuffled circle so no answer returns to its writer.
      const players = shuffle([...room.players]);
      room.swappedAnswers = new Map();
      if (players.length > 1) {
        players.forEach((author, index) => {
          if (room.submissions.has(author)) {
            room.swappedAnswers.set(players[(index + 1) % players.length], room.submissions.get(author));
          }
        });
      }
    } else {
      room.answers = shuffle([...room.submissions.values()]);
    }
    room.phase = 'revealed';
  }

  function clearQuestion(room) {
    room.deadline = null;
    room.answerStartsAt = null;
    room.dealStartsAt = null;
    room.answers = null;
    room.swappedAnswers = null;
    room.submissions.clear();
    room.readyPlayers.clear();
  }

  function beginQuestion(room) {
    clearQuestion(room);
    room.roundId += 1;
    room.phase = 'answering';
    room.answerStartsAt = now() + 3000;
    room.deadline = room.answerStartsAt + ROUND_MS;
  }

  function unlockedModes(room) {
    if (room.swapStarter && room.basicComplete) return [];
    return room.basicComplete ? ['basic', 'memories', 'multiverse'] : ['basic'];
  }

  function read(code, token) {
    const room = member(code, token);
    const serverNow = now();
    advance(room, serverNow);
    const questions = questionsFor(room);
    const swapRound = isSwapRound(room);
    const swappedAnswer = room.swappedAnswers?.get(token);
    const answerStartsAt = answerStart(room);
    return {
      phase: room.phase,
      isHost: room.host === token,
      playerCount: room.players.size,
      ...(room.phase === 'lobby' && {
        playerNames: [...room.players].map((player, index) => displayName(room, player, index)),
        ...(room.requireLobbyReady && {
          lobbyReady: [...room.players].map(player => room.readyPlayers.has(player)),
        }),
      }),
      submittedCount: room.submissions.size,
      hasSubmitted: room.submissions.has(token),
      roundId: room.roundId,
      deadline: room.deadline,
      answerStartsAt,
      serverNow,
      question: questions[room.questionIndex],
      mode: room.mode,
      modes: modes.map(mode => ({
        ...mode,
        ...(room.swapStarter && mode.id === 'basic' && { label: 'คุณรู้จักเพื่อนในวงดีแค่ไหน' }),
        ...(room.phase === 'modes' && {
          example: (mode.id === 'basic' ? room.basicQuestions ?? legacyBasicQuestions : decks[mode.id])?.[0],
        }),
      })),
      unlockedModes: unlockedModes(room),
      questionNumber: room.questionIndex + 1,
      questionCount: questions.length,
      readyCount: room.readyPlayers.size,
      isReady: room.readyPlayers.has(token),
      ...(swapRound && { swapRound }),
      ...(swapRound && (room.phase === 'answering' || room.phase === 'revealed') && {
        submissionRoster: [...room.players].map((player, index) => ({
          name: displayName(room, player, index),
          sealed: room.submissions.has(player),
        })),
      }),
      ...(swapRound && room.phase === 'revealed' && {
        dealStartsAt: room.dealStartsAt ?? answerStartsAt ?? serverNow,
      }),
      answers: swapRound
        ? room.phase === 'revealed' ? (swappedAnswer === undefined ? [] : [swappedAnswer]) : null
        : room.answers && [...room.answers],
    };
  }

  return {
    createRoom(code = newRoomCode(), name) {
      if (rooms.has(code)) throw new RoomError(409, 'รหัสห้องนี้ถูกใช้แล้ว');
      const nickname = playerNickname(name);
      const token = randomBytes(24).toString('hex');
      rooms.set(code, {
        host: token,
        players: new Set([token]),
        playerNames: new Map(nickname ? [[token, nickname]] : []),
        joinKeys: new Map(),
        phase: 'lobby',
        requireLobbyReady: true,
        roundId: 0,
        mode: 'basic',
        basicQuestions: [...decks.basic],
        swapStarter: true,
        questionIndex: 0,
        basicComplete: false,
        readyPlayers: new Set(),
        deadline: null,
        submissions: new Map(),
        answers: null,
      });
      return { code, token };
    },

    join(code, joinKey, name) {
      const room = find(code);
      validateJoinKey(joinKey);
      const existing = room.joinKeys.get(joinKey);
      if (existing) return { code, token: existing };
      if (room.phase !== 'lobby' && room.phase !== 'modes') {
        throw new RoomError(409, 'กำลังเล่นอยู่ ลองเข้าร่วมอีกครั้งเมื่อถึงหน้าเลือกโหมด');
      }
      const nickname = playerNickname(name);
      const token = randomBytes(24).toString('hex');
      room.players.add(token);
      if (nickname) {
        room.playerNames ??= new Map();
        room.playerNames.set(token, nickname);
      }
      room.joinKeys.set(joinKey, token);
      return { code, token };
    },

    recover(code, joinKey) {
      const room = find(code);
      validateJoinKey(joinKey);
      const token = room.joinKeys?.get(joinKey);
      if (!token || token === room.host || !room.players.has(token)) {
        throw new RoomError(403, 'กู้คืนที่นั่งในห้องนี้ไม่ได้');
      }
      return { code, token };
    },

    start(code, token) {
      const room = member(code, token, true);
      if (room.phase !== 'lobby') throw new RoomError(409, 'รอบนี้เริ่มไปแล้ว');
      if (room.requireLobbyReady) throw new RoomError(409, 'เกมจะเริ่มเมื่อทุกคนในห้องกดพร้อม');
      beginQuestion(room);
      return read(code, token);
    },

    setLobbyReady(code, token, isReady) {
      const room = member(code, token);
      if (!room.requireLobbyReady || room.phase !== 'lobby') {
        if (room.requireLobbyReady && room.phase === 'answering' && room.roundId === 1 && isReady) {
          return read(code, token);
        }
        throw new RoomError(409, 'ตอนนี้เปลี่ยนความพร้อมในห้องรอไม่ได้');
      }
      if (isReady) room.readyPlayers.add(token);
      else room.readyPlayers.delete(token);
      if (room.players.size >= 2 && room.readyPlayers.size === room.players.size) {
        beginQuestion(room);
      }
      return read(code, token);
    },

    submit(code, token, roundId, text) {
      const room = member(code, token);
      const time = now();
      if (room.phase !== 'answering' || time < answerStart(room) || time >= room.deadline ||
          room.roundId !== roundId || room.submissions.has(token)) {
        throw new RoomError(409, 'รอบนี้ปิดรับหรือส่งคำตอบไปแล้ว');
      }
      const answer = typeof text === 'string' ? text.trim() : '';
      if (!answer || countCharacters(answer) > answerLimit) {
        throw new RoomError(400, `กรอกคำตอบความยาว 1–${answerLimit} ตัวอักษร`);
      }
      room.submissions.set(token, answer);
      return read(code, token);
    },

    read,

    ready(code, token, roundId, isReady) {
      const room = member(code, token);
      if (room.phase !== 'revealed' || room.roundId !== roundId) {
        throw new RoomError(409, 'คำถามนี้ยังไม่เปิดคำตอบหรือผ่านไปแล้ว');
      }
      if (isReady) room.readyPlayers.add(token);
      else room.readyPlayers.delete(token);

      if (room.readyPlayers.size === room.players.size) {
        if (room.questionIndex + 1 < questionsFor(room).length) {
          room.questionIndex += 1;
          beginQuestion(room);
        } else {
          if (room.mode === 'basic') room.basicComplete = true;
          clearQuestion(room);
          room.phase = 'modes';
        }
      }
      return read(code, token);
    },

    selectMode(code, token, mode) {
      const room = member(code, token, true);
      if (room.phase !== 'modes' || !unlockedModes(room).includes(mode)) {
        throw new RoomError(409, 'ยังเลือกโหมดนี้ไม่ได้');
      }
      room.mode = mode;
      room.questionIndex = 0;
      beginQuestion(room);
      return read(code, token);
    },
  };
}
