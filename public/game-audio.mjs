const tracks = {
  home: {
    stepMs: 268,
    bass: [38, 45, 43, 47, 36, 43, 45, 40],
    melody: [
      69, null, 72, 76, null, 77, 74, null,
      69, 71, 74, null, 77, 76, null, 74,
      67, null, 71, 74, null, 76, 79, null,
      76, 73, 70, null, 69, null, 64, 67,
    ],
    chords: [[53, 60, 64], [53, 57, 59], [52, 59, 62], [55, 58, 61]],
  },
  lobby: { stepMs: 480, bass: [48, 45, 41, 43], melody: [
    64, 67, 69, 67, 60, null, 64, 67,
    65, 69, 72, 69, 67, null, 62, 65,
  ] },
  answering: { stepMs: 275, bass: [48, 50, 45, 43], melody: [
    72, null, 67, 69, 74, 72, 69, null,
    76, null, 72, 69, 74, 71, 67, null,
  ] },
};

export function createGameAudio() {
  let context;
  let master;
  let enabled = false;
  let scene;
  let music;
  let timer;
  let lastTick;
  let lastCountdown;

  function tone(note, { duration, level, shape = 'sine', delay = 0, output = master }) {
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.value = 440 * 2 ** ((note - 69) / 12);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(level, start + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  function setScene(next) {
    const active = enabled && !document.hidden && context?.state === 'running' ? next : undefined;
    if (scene === active) return;
    scene = active;
    clearInterval(timer);
    if (music) {
      const fading = music;
      fading.gain.setTargetAtTime(0, context.currentTime, 0.04);
      setTimeout(() => fading.disconnect(), 250);
      music = undefined;
    }
    const track = tracks[active];
    if (!track) return;
    music = context.createGain();
    music.connect(master);
    let index = 0;
    function playStep() {
      if (document.hidden || context.state !== 'running') return;
      const note = track.melody[index];
      const swingDelay = track.chords && index % 2 ? 0.08 : 0;
      if (note !== null) tone(note, {
        duration: track.chords ? 0.38 : 0.30, level: 0.055, shape: 'triangle',
        delay: swingDelay, output: music,
      });
      if (index % 4 === 0) {
        const bass = track.bass[index / 4];
        tone(bass, { duration: 0.55, level: 0.065, output: music });
        if (!track.chords) tone(bass + 7, { duration: 0.40, level: 0.025, output: music });
      }
      if (track.chords && index % 8 === 0) {
        track.chords[index / 8].forEach((note, voice) => {
          tone(note, { duration: 0.83, level: 0.026, shape: 'triangle', delay: voice * 0.022, output: music });
        });
      }
      index = (index + 1) % track.melody.length;
    }
    playStep();
    timer = setInterval(playStep, track.stepMs);
  }

  async function enable({ automatic = false } = {}) {
    if (enabled) return true;
    if (!context) {
      const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Audio) throw new Error('Web Audio unavailable');
      context = new Audio();
      master = context.createGain();
      master.connect(context.destination);
    }
    if (context.state !== 'running') {
      if (automatic && navigator.getAutoplayPolicy?.(context) !== 'allowed') return false;
      await context.resume();
    }
    if (context.state !== 'running') throw new Error('Audio is not running');
    master.gain.setValueAtTime(0.55, context.currentTime);
    enabled = true;
    return true;
  }

  return {
    get enabled() { return enabled; },
    enable,
    async toggle() {
      if (enabled) {
        enabled = false;
        setScene();
        master.gain.setValueAtTime(0, context.currentTime);
        return;
      }
      await enable();
      tone(69, { duration: 0.13, level: 0.10, shape: 'triangle' });
      tone(72, { duration: 0.17, level: 0.075, delay: 0.06 });
    },
    setScene,
    countdown(roundId, seconds) {
      if (!enabled || document.hidden || context.state !== 'running') return;
      if (lastCountdown?.roundId === roundId && seconds >= lastCountdown.seconds) return;
      lastCountdown = { roundId, seconds };
      tone(seconds ? 67 : 79, { duration: seconds ? 0.12 : 0.25, level: 0.085, shape: 'triangle' });
    },
    tick(roundId, seconds) {
      if (!enabled || document.hidden || context.state !== 'running' || seconds < 1 || seconds > 5) return;
      if (lastTick?.roundId === roundId && seconds >= lastTick.seconds) return;
      lastTick = { roundId, seconds };
      tone(seconds % 2 ? 84 : 79, { duration: 0.055, level: 0.12, shape: 'triangle' });
    },
    reveal() {
      if (!enabled || document.hidden || context.state !== 'running') return;
      tone(76, { duration: 0.15, level: 0.11, shape: 'triangle' });
      tone(83, { duration: 0.20, level: 0.085, delay: 0.07 });
    },
  };
}
