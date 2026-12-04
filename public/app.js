import { createGameAudio } from './game-audio.mjs?v=demo-table';
import { answerLimit, countCharacters, nicknameLimit } from './text-limits.mjs';

const $ = (id) => document.getElementById(id);
const audio = createGameAudio();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const dealDuration = 1200;
let code = location.pathname.match(/^\/room\/([0-9a-f]{16})$/)?.[1];
let storageKey = 'friends:' + code;
let roomPath = '/api/rooms/' + code;
const screens = ['home', 'join-screen', 'lobby', 'answering', 'revealed', 'modes'];
let token = code ? sessionStorage.getItem(storageKey) : null;
let recoveryKey = code ? location.hash.match(/^#seat=([0-9a-f]{32})$/)?.[1] : undefined;
if (recoveryKey) history.replaceState(null, '', location.pathname + location.search);
let state;
let pending = false;
let reading = false;
let revision = 0;
let checkingSubmission = false;
let pollTimer;
let endsAt = 0;
let opensAt = 0;
let suppressRevealAnimation = false;
let openingInvite = false;
const muteKey = 'spill-and-swap:muted';
let soundMuted = false;
try { soundMuted = localStorage.getItem(muteKey) === 'true'; } catch {}

function syncAudio() {
  const button = $('audio-toggle');
  button.setAttribute('aria-pressed', String(audio.enabled));
  button.title = audio.enabled ? 'ปิดเสียง' : 'เปิดเสียง';
  if (state?.phase === 'answering') updateClock();
  else audio.setScene($('home').hidden ? state?.phase : 'home');
}

async function startOpeningMusic(automatic = false) {
  if (soundMuted || document.hidden || audio.enabled) return;
  try {
    if (await audio.enable({ automatic })) syncAudio();
  } catch {
    // The sound button remains available if this browser declines playback.
  }
}

function show(screen) {
  for (const id of screens) $(id).hidden = id !== screen;
  $('guide-launch').hidden = !['home', 'lobby', 'join-screen'].includes(screen);
  if ($('guide-launch').hidden && $('game-guide').open) $('game-guide').close();
}

function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function focusGame(target) {
  if (document.hidden || !target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest' });
}

async function request(path, { method = 'GET', data } = {}) {
  const headers = {};
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(path, {
    method,
    headers,
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error);
    error.status = response.status;
    throw error;
  }
  return result;
}

function updateDraft() {
  const draft = $('draft');
  const length = countCharacters(draft.value.trim());
  const count = length + ' / ' + answerLimit;
  if ($('length').textContent !== count) $('length').textContent = count;
  const tooLong = length > answerLimit;
  fieldMessage(draft, $('draft-error'), tooLong ? 'คำตอบยาวเกิน ' + answerLimit + ' ตัวอักษร' : '');
  $('send').disabled = pending || checkingSubmission || length === 0 || tooLong;
}

function updateClock() {
  if (state?.phase !== 'answering') return;
  const now = performance.now();
  const lead = Math.max(0, Math.ceil((opensAt - now) / 1000));
  const remaining = Math.max(0, Math.min(60, (endsAt - now) / 1000));
  const stage = $('round-stage');
  if (!lead && stage.classList.contains('round-counting') && state.roundId === 1 && !document.hidden) {
    stage.classList.add('round-opening');
    audio.countdown(state.roundId, 0);
  }
  stage.classList.toggle('round-counting', lead > 0);
  $('round-intro').hidden = !lead;
  $('round-envelope').hidden = !lead && (state.roundId !== 1 || state.hasSubmitted);
  const digit = state.roundId === 1 ? $('round-number') : $('round-intro');
  const countdown = state.roundId === 1 ? String(lead) : 'ข้อถัดไป · ' + lead;
  if (lead && digit.textContent !== countdown) digit.textContent = countdown;
  $('clock').hidden = lead > 0 || state.hasSubmitted;
  const clock = Math.ceil(remaining) + ' วินาที';
  if ($('clock').textContent !== clock) $('clock').textContent = clock;
  $('time-bar').hidden = lead > 0 || state.hasSubmitted;
  $('time-bar').value = remaining;
  const questionWasHidden = $('question').hidden;
  $('question').hidden = lead > 0;
  $('answer-form').hidden = lead > 0 || state.hasSubmitted;
  $('answer-status').hidden = lead > 0;
  $('answer-seals').hidden = lead > 0 || !state.submissionRoster?.length;
  audio.setScene(remaining > 0 ? 'answering' : undefined);
  if (lead && state.roundId === 1) audio.countdown(state.roundId, lead);
  else if (!state.hasSubmitted) audio.tick(state.roundId, Math.ceil(remaining));
  if (!lead && questionWasHidden) focusGame($('question'));
}

function renderModes(next, id, canSelect) {
  const list = $(id);
  const key = [canSelect, ...next.unlockedModes].join(':');
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  const visibleModes = next.modes.filter(({id: mode}) => {
    if (id === 'lobby-modes') return true;
    if (!next.unlockedModes.length && mode === 'basic') return false;
    return next.unlockedModes.includes(mode) === (id === 'mode-options');
  });
  list.replaceChildren(...visibleModes.map(({ id: mode, label, example }) => {
    const item = document.createElement('li');
    const unlocked = next.unlockedModes.includes(mode);
    if (unlocked && canSelect) {
      const button = document.createElement('button');
      button.textContent = label;
      button.onclick = () => mutate(button, async () => {
        render(await request(roomPath + '/mode', { method: 'POST', data: { mode } }));
      });
      item.append(button);
    } else {
      item.textContent = label + (unlocked ? ' · เล่นได้' : ' · ล็อก');
      if (!unlocked) item.className = 'locked';
    }
    if (unlocked && example && mode !== 'basic') {
      item.classList.add('mode-card');
      const sample = document.createElement('p');
      sample.textContent = example;
      item.append(sample);
    }
    return item;
  }));
}

async function drawInviteQr(url, animate) {
  const envelope = $('invite-envelope');
  const image = $('invite-qr-image');
  try {
    const { default: qrCode } = await import('/qr-encoder.mjs');
    const qr = qrCode(0, 'M');
    qr.addData(url);
    qr.make();
    image.src = qr.createDataURL(6, 24);
    await image.decode();
    envelope.classList.toggle('invite-opening', animate);
    envelope.hidden = false;
  } catch {
    envelope.hidden = true;
  }
}

function syncRevealControls() {
  const swap = state.swapRound;
  const hasAnswers = state.answers.length > 0;
  const opened = Boolean($('answers').querySelector('[aria-expanded="true"]'));
  $('revealed').querySelector('.ready-bar').hidden = swap && hasAnswers && !opened;
  $('conversation-prompt').hidden = !hasAnswers || (swap && !opened);
  $('conversation-prompt').textContent = swap ? 'อ่านให้วงฟัง' : 'อยากฟังเรื่องไหนต่อ? เรียกเลขซองแล้วถามได้เลย';
}

function focusReveal() {
  const answer = $('answers').querySelector('.mail-slot:not([hidden]) .mail-paper');
  focusGame(answer ?? $('answers').querySelector('.mail-envelope') ?? $('empty'));
}

function answerEnvelope(answer, index, swapRound, alreadyReady) {
  const item = $('answer-envelope').content.firstElementChild.cloneNode(true);
  const button = item.querySelector('.mail-envelope');
  const slot = item.querySelector('.mail-slot');
  const paper = slot.firstElementChild;
  slot.id = 'answer-paper-' + (index + 1);
  button.setAttribute('aria-controls', slot.id);
  const number = item.querySelector('.mail-number');
  const envelopeName = 'ซอง ' + String(index + 1).padStart(2, '0');
  number.textContent = envelopeName;
  number.hidden = swapRound;
  const hint = item.querySelector('.mail-open-hint');
  hint.hidden = !swapRound;
  button.setAttribute('aria-label', swapRound ? 'เปิดซองจดหมาย' : 'เปิด' + envelopeName);

  function showPaper() {
    paper.textContent = answer;
    slot.hidden = false;
    hint.hidden = true;
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-disabled', 'true');
    button.tabIndex = -1;
  }

  if (swapRound && alreadyReady) showPaper();
  button.onclick = () => {
    if (!slot.hidden) return;
    showPaper();
    syncRevealControls();
    focusGame(paper);
    if (!reduceMotion.matches && typeof slot.animate === 'function') {
      const rise = slot.getBoundingClientRect().height;
      const timing = { duration: 360, delay: 125, easing: 'cubic-bezier(.22,.65,.25,1)', fill: 'backwards' };
      item.classList.add('mail-opening');
      const slide = slot.animate([{ height: '0px' }, { height: rise + 'px' }], timing);
      paper.animate([{ transform: 'translateY(var(--paper-tuck))' }, { transform: 'none' }], timing);
      void slide.finished.then(() => {
        if (document.activeElement === paper) paper.scrollIntoView({ block: 'nearest' });
      }, () => {});
    }
  };
  return item;
}

function renderSealRoster(list, roster = []) {
  const key = JSON.stringify(roster);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(...roster.map(({ name, sealed }) => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    const status = document.createElement('small');
    item.dataset.sealed = String(sealed);
    label.textContent = name;
    status.textContent = sealed ? 'ปิดซองแล้ว' : list.id === 'deal-seals' ? 'ไม่ได้ส่ง' : 'กำลังตอบ';
    item.append(label, status);
    return item;
  }));
}

function playEnvelopeDeal(next, startAt) {
  const scene = $('mail-shuffle');
  const revealed = $('revealed');
  const roster = $('deal-seals');
  const answers = $('answers');
  const status = $('deal-status');
  const isCurrent = () => state?.phase === 'revealed' && state.roundId === next.roundId;
  revealed.classList.add('is-dealing');
  renderSealRoster(roster, next.submissionRoster);
  roster.hidden = !roster.childElementCount;
  status.textContent = 'เตรียมซองที่ปิดแล้ว';

  setTimeout(() => {
    if (!isCurrent()) return;
    const elapsed = Math.max(0, performance.now() - startAt);
    const reducedMotion = reduceMotion.matches;
    const spreads = [-32, 32, -22, 22, -13, 13];
    const count = reducedMotion ? 1 : next.submittedCount;
    scene.hidden = false;
    const stage = scene.getBoundingClientRect();
    const sources = [...roster.querySelectorAll('[data-sealed="true"]')].map(item =>
      item.firstElementChild.getBoundingClientRect());
    roster.classList.add('seals-gathering');
    status.textContent = 'กำลังสับซอง';
    scene.style.setProperty('--deal-elapsed', `${reducedMotion ? 0 : elapsed}ms`);
    const envelopes = Array.from({ length: count + Number(next.answers.length > 0 && !reducedMotion) }, (_, index) => {
      const spread = spreads[index % spreads.length];
      const source = sources[index];
      const envelope = document.createElement('div');
      envelope.className = 'mail mail-envelope mail-shuffle-piece';
      envelope.classList.toggle('mail-dealt-piece', index === count);
      envelope.style.setProperty('--spread', `${spread}%`);
      envelope.style.setProperty('--turn', `${spread / 2}deg`);
      envelope.style.setProperty('--stack-offset', `${index * 2}px`);
      if (source) {
        envelope.style.setProperty('--source-x', `${source.x + source.width / 2 - stage.x - stage.width / 2}px`);
        envelope.style.setProperty('--source-y', `${source.y - 12 - stage.y - stage.height / 2}px`);
      }
      for (const part of ['mail-flap', 'mail-pocket', 'mail-seal']) {
        const span = document.createElement('span');
        span.className = part;
        envelope.append(span);
      }
      return envelope;
    });
    if (elapsed < dealDuration) {
      scene.replaceChildren(...envelopes);
      audio.shuffle(code + ':' + next.roundId, { elapsedMs: elapsed, reducedMotion });
    }
    const animations = scene.getAnimations?.({ subtree: true }) ?? [];
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (!isCurrent()) return;
      revealed.classList.remove('is-dealing');
      answers.classList.add('just-arrived');
      roster.hidden = true;
      roster.classList.remove('seals-gathering');
      scene.hidden = true;
      scene.replaceChildren();
      status.textContent = next.answers.length ? 'ได้รับซองแล้ว' : 'แจกซองเสร็จแล้ว';
      if (document.activeElement === $('result-question') || document.activeElement === document.body) focusReveal();
    });
  }, Math.max(0, startAt - performance.now()));
}

function render(next) {
  const previous = state;
  state = next;
  if (previous?.roundId !== next.roundId || next.phase === 'lobby') $('draft').value = '';
  $('round').hidden = next.phase === 'lobby' || next.phase === 'modes';
  const modeLabel = next.modes.find((mode) => mode.id === next.mode).label;
  $('round').textContent = modeLabel + ' · ' + next.questionNumber + '/' + next.questionCount;
  show(next.phase);
  if (next.phase !== 'answering') audio.setScene(next.phase);
  if (next.phase === 'revealed' && previous?.phase === 'answering' &&
      previous.roundId === next.roundId && !suppressRevealAnimation && next.answers.length && !next.swapRound) {
    audio.reveal();
  }

  if (next.phase === 'lobby') {
    if (previous?.phase !== 'lobby') {
      $('guide-open-text').textContent = next.swapRound
        ? 'เกมสับแล้วแจกซองให้คนละใบ ผลัดกันอ่านคำตอบออกเสียงแล้วลองเดาว่าใครเขียน เกมเก็บชื่อไว้เป็นความลับ'
        : 'อ่านคำตอบของวงโดยซ่อนชื่อคนเขียน';
      const invite = location.origin + '/room/' + code;
      $('lobby-title').textContent = next.isHost ? 'รอเพื่อนเข้าห้อง' : 'เข้าห้องแล้ว';
      $('invite-toggle').hidden = next.isHost;
      $('invite-toggle').setAttribute('aria-expanded', 'false');
      $('invite-panel').hidden = !next.isHost;
      $('invite').value = invite;
      const seatKey = next.isHost ? null : sessionStorage.getItem(storageKey + ':join');
      $('seat-link-panel').hidden = !seatKey;
      $('seat-link').value = seatKey ? invite + '#seat=' + seatKey : '';
      void drawInviteQr(invite, next.isHost && openingInvite);
      if (openingInvite || previous == null) $('lobby-title').focus({ preventScroll: true });
      openingInvite = false;
    }
    if (previous?.phase !== 'lobby' || previous.playerCount !== next.playerCount) {
      $('players').textContent = 'เข้าห้องแล้ว ' + next.playerCount + ' คน';
      const icons = $('player-icons');
      if (previous?.phase !== 'lobby') icons.replaceChildren();
      const names = next.playerNames ?? Array.from({ length: next.playerCount }, (_, index) =>
        index === 0 ? 'โฮสต์' : 'เพื่อน ' + index);
      names.slice(icons.childElementCount).forEach(name => {
        const item = document.createElement('li');
        const label = document.createElement('span');
        const status = document.createElement('span');
        label.className = 'lobby-player-name';
        label.textContent = name;
        status.className = 'sr-only lobby-player-status';
        item.append(label, status);
        icons.append(item);
      });
    }
    const usesReady = Array.isArray(next.lobbyReady);
    $('start').hidden = usesReady || !next.isHost;
    $('lobby-ready-controls').hidden = !usesReady;
    if (usesReady) {
      next.lobbyReady.forEach((ready, index) => {
        const player = $('player-icons').children[index];
        const value = String(ready);
        if (player.dataset.ready === value) return;
        player.dataset.ready = value;
        player.querySelector('.lobby-player-status').textContent = ready ? 'พร้อมแล้ว' : 'ยังไม่พร้อม';
      });
      const count = next.playerCount < 2
        ? 'รอเพื่อนเข้าห้องอีก 1 คน'
        : 'พร้อม ' + next.readyCount + ' จาก ' + next.playerCount + ' คน';
      if ($('lobby-ready-count').textContent !== count) $('lobby-ready-count').textContent = count;
      $('lobby-ready').textContent = next.isReady ? 'ยกเลิกพร้อม' : 'พร้อม';
      $('lobby-ready').setAttribute('aria-pressed', String(next.isReady));
    }
    $('guest-wait-status').textContent = usesReady ? 'รอทุกคนพร้อม' : 'รอโฮสต์เริ่มเกม';
    $('guest-wait-status').hidden = next.isHost;
    renderModes(next, 'lobby-modes', false);
  } else if (next.phase === 'answering') {
    const entered = previous?.phase !== 'answering' || previous.roundId !== next.roundId;
    if (previous?.roundId !== next.roundId) {
      $('round-stage').className = next.roundId === 1 ? 'round-first' : 'round-compact';
      $('round-intro').textContent = 'กำลังเปิดซองโจทย์';
    }
    if (previous?.roundId !== next.roundId && !document.hidden) suppressRevealAnimation = false;
    endsAt = performance.now() + Math.max(0, next.deadline - next.serverNow);
    opensAt = performance.now() + ((next.answerStartsAt ?? next.deadline - 60_000) - next.serverNow);
    $('question').textContent = next.question;
    $('sent').hidden = !next.hasSubmitted;
    $('answering').classList.toggle('is-submitted', next.hasSubmitted);
    renderSealRoster($('answer-seals'), next.submissionRoster);
    updateClock();
    if (entered) focusGame($('question').hidden ? $('round-intro') : $('question'));
    const waiting = next.playerCount - next.submittedCount;
    const progress = next.hasSubmitted
      ? (waiting ? 'รออีก ' + waiting + ' คนส่งคำตอบ' : 'กำลังเปิดคำตอบพร้อมกัน')
      : 'ส่งแล้ว ' + next.submittedCount + ' จาก ' + next.playerCount + ' คน';
    if ($('progress').textContent !== progress) $('progress').textContent = progress;
    if (!entered && next.hasSubmitted && !previous.hasSubmitted) focusGame($('answer-status'));
    updateDraft();
  } else if (next.phase === 'revealed') {
    $('result-question').textContent = next.question;
    $('answer-timeout').hidden = next.hasSubmitted || next.deadline === null || next.serverNow < next.deadline;
    const entered = previous?.phase !== 'revealed' || previous.roundId !== next.roundId;
    let dealing = false;
    if (entered) {
      $('answers').classList.toggle('is-swap', Boolean(next.swapRound));
      const arrived = previous?.phase === 'answering' && previous.roundId === next.roundId &&
        !document.hidden && !suppressRevealAnimation;
      const startAt = performance.now() + ((next.dealStartsAt ?? next.serverNow) - next.serverNow);
      const canPlay = next.dealStartsAt == null ? arrived : !document.hidden && performance.now() - startAt < dealDuration;
      dealing = canPlay && next.swapRound && next.submittedCount > 0;
      $('revealed').classList.remove('is-dealing');
      $('mail-shuffle').hidden = true;
      $('deal-seals').hidden = true;
      $('deal-seals').classList.remove('seals-gathering');
      $('deal-status').textContent = '';
      $('answers').classList.toggle('just-arrived', arrived && !dealing);
      $('answers').replaceChildren(...next.answers.map((answer, index) => answerEnvelope(answer, index, next.swapRound, next.isReady)));
      if (dealing) playEnvelopeDeal(next, startAt);
      $('empty').textContent = next.swapRound
        ? 'ข้อนี้ไม่มีซองส่งมาถึงคุณ ฟังเพื่อนอ่านแล้วค่อยไปต่อได้เลย'
        : 'รอบนี้ไม่มีคำตอบที่ส่งทัน';
    }
    $('empty').hidden = next.answers.length !== 0;
    syncRevealControls();
    $('ready').textContent = next.isReady ? 'ยกเลิกความพร้อม' : 'พร้อมไปต่อ';
    $('ready').setAttribute('aria-pressed', String(next.isReady));
    const count = next.readyCount + '/' + next.playerCount;
    if ($('ready-count').textContent !== count) $('ready-count').textContent = count;
    const readyStatus = 'พร้อมแล้ว ' + next.readyCount + ' จาก ' + next.playerCount + ' คน';
    if ($('ready-status').textContent !== readyStatus) $('ready-status').textContent = readyStatus;
    if (entered) {
      if (dealing) focusGame($('result-question'));
      else focusReveal();
    }
    suppressRevealAnimation = false;
  } else {
    const complete = next.unlockedModes.length === 0;
    $('modes-title').textContent = complete ? 'จบตัวทดลองแล้ว' : 'เลือกโหมดถัดไป';
    $('mode-instructions').textContent = complete ? 'เล่นครบ 3 ข้อแล้ว โหมดอื่น ๆ ยังล็อกอยู่ในตัวทดลอง'
      : next.isHost ? 'เลือกโหมดให้ทั้งวง' : 'รอคนสร้างห้องเลือกโหมด';
    $('mode-options').hidden = complete;
    $('finish-home').hidden = !complete;
    renderModes(next, 'mode-options', next.isHost);
    renderModes(next, 'locked-modes', false);
    if (previous?.phase !== 'modes') {
      $('other-modes').open = false;
      focusGame($('modes-title'));
    }
  }
}

function pollDelay() {
  if (document.hidden) return 10_000;
  return state?.phase === 'answering' || state?.phase === 'lobby' ? 500 : 2000;
}

async function poll() {
  clearTimeout(pollTimer);
  if (!token || reading) return;
  if (pending) {
    pollTimer = setTimeout(poll, pollDelay());
    return;
  }
  reading = true;
  const readRevision = revision;
  try {
    const next = await request(roomPath);
    if (revision !== readRevision || pending) return;
    checkingSubmission = false;
    render(next);
    notice();
  } catch (error) {
    if (revision !== readRevision || pending) return;
    if (error.status === 403 || error.status === 404) {
      token = null;
      state = undefined;
      audio.setScene();
      sessionStorage.removeItem(storageKey);
      $('round').hidden = true;
      show('join-screen');
      notice(error.message);
    } else {
      notice('กำลังเชื่อมต่อใหม่…');
    }
  } finally {
    reading = false;
    if (token) pollTimer = setTimeout(poll, pollDelay());
  }
}

async function mutate(button, action, { reconcile = false, reportError = notice } = {}) {
  if (pending) return;
  pending = true;
  revision += 1;
  button.disabled = true;
  notice();
  try {
    await action();
  } catch (error) {
    reportError(error.status ? error.message : 'เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง');
    if (reconcile && token) {
      try {
        render(await request(roomPath));
        if (state.hasSubmitted || state.phase !== 'answering') notice();
      } catch {
        checkingSubmission = true;
        notice('กำลังตรวจสอบสถานะคำตอบ…');
      }
    }
  } finally {
    pending = false;
    button.disabled = false;
    updateDraft();
    if (token) void poll();
  }
}

function readNickname(input, reportError) {
  const name = input.value.trim();
  if (name && countCharacters(name) <= nicknameLimit && !/\p{Cc}/u.test(name)) return name;
  reportError('กรอกชื่อเล่นความยาว 1–' + nicknameLimit + ' ตัวอักษร');
  input.focus();
}

function fieldMessage(input, error, message) {
  if (error.textContent !== message) error.textContent = message;
  error.hidden = !message;
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function hostNameError(message = '') {
  fieldMessage($('host-nickname'), $('host-name-error'), message);
}

function joinNameError(message = '') {
  fieldMessage($('nickname'), $('join-name-error'), message);
}

$('host-nickname').addEventListener('input', () => hostNameError());
$('nickname').addEventListener('input', () => joinNameError());
const hostNameDialog = $('host-name-dialog');
$('create').onclick = () => {
  void startOpeningMusic();
  hostNameError();
  hostNameDialog.showModal();
};
$('close-host-name').onclick = () => hostNameDialog.close();
hostNameDialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
$('host-name-form').onsubmit = event => {
  event.preventDefault();
  const name = readNickname($('host-nickname'), hostNameError);
  if (!name || pending) return;
  const button = $('confirm-create');
  hostNameError();
  button.textContent = 'กำลังสร้างห้อง…';
  $('close-host-name').disabled = true;
  void mutate(button, async () => {
    const room = await request('/api/rooms', { method: 'POST', data: { name } });
    openingInvite = true;
    code = room.code;
    storageKey = 'friends:' + code;
    roomPath = '/api/rooms/' + code;
    token = room.token;
    sessionStorage.setItem(storageKey, token);
    history.pushState(null, '', '/room/' + code);
    hostNameDialog.close();
  }, { reportError: hostNameError }).finally(() => {
    button.textContent = 'สร้างห้อง';
    $('close-host-name').disabled = false;
  });
};

$('guide-launch').onclick = () => $('game-guide').showModal();
$('invite-toggle').onclick = () => {
  const panel = $('invite-panel');
  panel.hidden = !panel.hidden;
  $('invite-toggle').setAttribute('aria-expanded', String(!panel.hidden));
};

$('join-form').onsubmit = event => {
  event.preventDefault();
  const name = readNickname($('nickname'), joinNameError);
  if (!name) return;
  joinNameError();
  void startOpeningMusic();
  void mutate($('join'), async () => {
    const keyName = storageKey + ':join';
    let joinKey = sessionStorage.getItem(keyName);
    if (!joinKey) {
      joinKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(keyName, joinKey);
    }
    const room = await request(roomPath + '/join', { method: 'POST', data: { joinKey, name } });
    token = room.token;
    sessionStorage.setItem(storageKey, token);
  });
};

$('recover').onclick = () => {
  if (!recoveryKey) return;
  void startOpeningMusic();
  return mutate($('recover'), async () => {
    const recovered = await request(roomPath + '/recover', { method: 'POST', data: { joinKey: recoveryKey } });
    token = recovered.token;
    sessionStorage.setItem(storageKey, token);
    sessionStorage.setItem(storageKey + ':join', recoveryKey);
    recoveryKey = undefined;
  });
};

$('cancel-recover').onclick = () => {
  if (pending) return;
  recoveryKey = undefined;
  $('recover-seat').hidden = true;
  $('join-form').hidden = false;
  notice();
  $('nickname').focus();
};

$('copy-seat-link').onclick = async () => {
  const field = $('seat-link');
  try {
    await navigator.clipboard.writeText(field.value);
    $('seat-link-status').textContent = 'คัดลอกลิงก์กลับเข้าที่นั่งแล้ว';
    $('copy-seat-link').textContent = 'คัดลอกแล้ว';
  } catch {
    field.focus();
    field.select();
  }
};

$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('invite').value);
    $('copy').textContent = 'คัดลอกแล้ว';
    setTimeout(() => { $('copy').textContent = 'คัดลอก'; }, 1800);
  } catch {
    $('invite').focus();
    $('invite').select();
  }
};

$('start').onclick = () => mutate($('start'), async () => {
  render(await request(roomPath + '/start', { method: 'POST' }));
});

$('lobby-ready').onclick = () => mutate($('lobby-ready'), async () => {
  render(await request(roomPath + '/lobby-ready', {
    method: 'POST', data: { isReady: !state.isReady },
  }));
});

$('ready').onclick = () => {
  if ($('ready').closest('.ready-bar').hidden || $('revealed').classList.contains('is-dealing')) return;
  const data = { roundId: state.roundId, isReady: !state.isReady };
  return mutate($('ready'), async () => {
    render(await request(roomPath + '/ready', { method: 'POST', data }));
  });
};

$('draft').addEventListener('input', updateDraft);
$('answer-form').onsubmit = (event) => {
  event.preventDefault();
  if (!state || state.phase !== 'answering' || state.hasSubmitted || performance.now() < opensAt || $('send').disabled) return;
  const data = { roundId: state.roundId, text: $('draft').value };
  void mutate($('send'), async () => {
    render(await request(roomPath + '/answers', { method: 'POST', data }));
  }, { reconcile: true });
};

$('audio-toggle').onclick = async () => {
  const button = $('audio-toggle');
  button.disabled = true;
  try {
    await audio.toggle();
    soundMuted = !audio.enabled;
    syncAudio();
    try { localStorage.setItem(muteKey, String(soundMuted)); } catch {}
  } catch {
    notice('เปิดเสียงไม่ได้ ลองแตะอีกครั้ง');
  } finally {
    button.disabled = false;
  }
};

window.addEventListener('popstate', () => location.reload());

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    suppressRevealAnimation = true;
    audio.setScene();
  } else {
    syncAudio();
    if (!$('home').hidden) void startOpeningMusic(true);
    void poll();
  }
});
setInterval(updateClock, 200);
if (token) void poll();
else {
  show(code ? 'join-screen' : 'home');
  if (recoveryKey) {
    $('recover-seat').hidden = false;
    $('join-form').hidden = true;
    focusGame($('recover'));
  }
  if (!code) void startOpeningMusic(true);
}
