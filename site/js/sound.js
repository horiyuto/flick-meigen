// 効果音と伴奏。音のファイルは使わず、その場で波形を組み合わせる。

export const TYPE = 'type';
export const MISS = 'miss';
export const CLEAR = 'clear';
export const VICTORY = 'victory';
export const TIMEOUT = 'timeout';

function isWrong(judge) {
  return judge.missIndex >= 0 || judge.overflow || judge.hasNonKana;
}

// 入力の前と後の判定を比べて、鳴らす音を1つ選ぶ（鳴らさないときは null）。
export function inputCue(
  prev, next, { advanced = false, composing = false, deleting = false, newMiss = false, newCorrect = false } = {},
) {
  if (advanced) return CLEAR;
  if (composing || deleting || next.typed === prev.typed) return null;
  if (newMiss || (!isWrong(prev) && isWrong(next))) return MISS;
  return newCorrect ? TYPE : null;
}

function tone(ctx, voices, { type = 'sine', from, to = from, start, duration, volume, attack = 0.004 }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, start + duration);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.onended = () => {
    voices.delete(osc);
    osc.disconnect();
    gain.disconnect();
  };
  osc.start(start);
  osc.stop(start + duration + 0.02);
  voices.add(osc);
}

function stopVoices(voices) {
  for (const osc of voices) osc.stop(0);
  voices.clear();
}

const SOUNDS = {
  [VICTORY](note, t) {
    [523, 659, 784, 1047, 1319, 1568].forEach((from, i) => {
      note({ from, start: t + i * 0.085, duration: 0.55, volume: 0.14 });
    });
  },
  [TYPE](note, t) {
    note({ type: 'triangle', from: 1320, to: 990, start: t, duration: 0.05, volume: 0.12 });
  },
  [MISS](note, t) {
    note({ type: 'triangle', from: 233, to: 196, start: t, duration: 0.09, volume: 0.13 });
    note({ type: 'triangle', from: 196, to: 156, start: t + 0.11, duration: 0.13, volume: 0.13 });
  },
  [CLEAR](note, t, streak) {
    const pitches = streak >= 2 ? [784, 1047, 1319, 1568, 2093] : [784, 1047, 1319, 1568];
    pitches.forEach((from, i) => {
      note({ type: 'triangle', from, start: t + i * 0.055, duration: i === pitches.length - 1 ? 0.4 : 0.22, volume: 0.13 });
    });
  },
  [TIMEOUT](note, t) {
    note({ type: 'triangle', from: 330, to: 131, start: t, duration: 0.35, volume: 0.14 });
  },
};

// 4 小節の短い伴奏。声や主旋律を重ねず、低い弦と柔らかい和音だけで進む。
const CHORDS = [[48, 55, 64, 69], [45, 52, 60, 67], [41, 48, 57, 64], [43, 50, 62, 69]];
const BEAT_STEP = 60 / 106 / 2;
const LOOP_STEPS = CHORDS.length * 8;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

function musicStep(note, step, start, streak, urgent) {
  const [root, fifth, third, color] = CHORDS[Math.floor(step / 8)];
  const beat = step % 8;
  if (beat === 0 || beat === 4) {
    note({ type: 'triangle', from: hz(beat === 0 ? root : fifth), start, duration: 0.29, volume: 0.052, attack: 0.016 });
  }
  if (beat === 2 || beat === 5) {
    note({ from: hz(beat === 2 ? third : color), start, duration: 0.21, volume: 0.033, attack: 0.012 });
  }
  if (streak >= 2 && beat === 7) {
    note({ from: hz(third + 12), start, duration: 0.18, volume: 0.027, attack: 0.012 });
  }
  if (urgent && beat % 2 === 1) {
    note({ type: 'triangle', from: 185, to: 115, start, duration: 0.095, volume: 0.040, attack: 0.009 });
  }
}

function defaultCreateContext() {
  const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Ctor ? () => new Ctor() : null;
}

// status: idle（まだ鳴らしていない）、ready（鳴らせる）、unsupported（このブラウザでは使えない）、error（鳴らせなかった）
export class SoundPlayer {
  constructor({ enabled = true, musicEnabled = true, createContext = defaultCreateContext(), onStatus = () => {} } = {}) {
    this.enabled = enabled;
    this.musicEnabled = musicEnabled;
    this.createContext = createContext;
    this.onStatus = onStatus;
    this.ctx = null;
    this.visible = true;
    this.effects = new Set();
    this.music = new Set();
    this.step = 0;
    this.nextStepAt = null;
    this.resuming = null;
    this.status = createContext ? 'idle' : 'unsupported';
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) stopVoices(this.effects);
  }

  setMusicEnabled(enabled) {
    this.musicEnabled = enabled;
    if (!enabled) this.stopMusic();
  }

  stopMusic() {
    stopVoices(this.music);
    this.nextStepAt = null;
  }

  reset() {
    stopVoices(this.effects);
    this.stopMusic();
    this.step = 0;
  }

  setVisible(visible) {
    this.visible = visible;
    if (!visible) {
      stopVoices(this.effects);
      this.stopMusic();
    } else if (this.ctx && (this.enabled || this.musicEnabled)) {
      this.resume();
    }
  }

  // スマホでは、タップなどの操作の中で始めないと音が出ない。操作の処理の中で呼ぶ。
  // 鳴らせる状態になったかどうかを返す。
  unlock() {
    if (!this.visible || (!this.enabled && !this.musicEnabled) || this.status === 'unsupported') {
      return Promise.resolve(false);
    }
    try {
      if (!this.ctx) {
        this.ctx = this.createContext();
        this.ctx.onstatechange = () => {
          if (this.ctx.state !== 'running') {
            stopVoices(this.effects);
            this.stopMusic();
          }
        };
        // 古い iOS では、操作の中で一度鳴らさないと、その後も音が出ない。
        const silent = this.ctx.createBufferSource();
        silent.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        silent.connect(this.ctx.destination);
        silent.start(0);
      }
      return this.resume();
    } catch {
      this.setStatus('error');
      return Promise.resolve(false);
    }
  }

  resume() {
    const ctx = this.ctx;
    if (ctx.state === 'running') {
      this.setStatus('ready');
      return Promise.resolve(true);
    }
    if (this.resuming) return this.resuming;
    this.resuming = ctx.resume().then(
      () => {
        this.resuming = null;
        const running = ctx.state === 'running';
        this.setStatus(running ? 'ready' : 'error');
        return running;
      },
      () => {
        this.resuming = null;
        this.setStatus('error');
        return false;
      },
    );
    return this.resuming;
  }

  play(cue, streak = 0) {
    if (!cue || !this.enabled || !this.visible || !this.ctx) return;
    try {
      // 止まっている間に予約すると、再開したときにまとめて鳴ってしまうので、その音は鳴らさない。
      if (this.ctx.state !== 'running') {
        this.resume();
        return;
      }
      SOUNDS[cue]((options) => tone(this.ctx, this.effects, options), this.ctx.currentTime + 0.005, streak);
    } catch {
      this.setStatus('error');
    }
  }

  updateMusic({ streak, urgent }) {
    if (!this.musicEnabled || !this.visible || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    // 描画が止まっていた間の音は追いかけず、次の拍から再開する。
    if (this.nextStepAt === null || this.nextStepAt < now) this.nextStepAt = now + 0.025;
    if (this.nextStepAt > now + 0.08) return;
    try {
      musicStep((options) => tone(this.ctx, this.music, options), this.step, this.nextStepAt, streak, urgent);
    } catch {
      this.setStatus('error');
    }
    this.nextStepAt += BEAT_STEP;
    this.step = (this.step + 1) % LOOP_STEPS;
  }
}
