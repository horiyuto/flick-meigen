// 効果音: どの入力で鳴らすかの判定と、Web Audio で作る短い音。
// 音のファイルは使わず、その場で波形を組み合わせて鳴らす。

export const TYPE = 'type';
export const MISS = 'miss';
export const CLEAR = 'clear';
export const VICTORY = 'victory';

function isWrong(judge) {
  return judge.missIndex >= 0 || judge.overflow || judge.hasNonKana;
}

// 入力の前と後の判定を比べて、鳴らす音を1つ選ぶ（鳴らさないときは null）。
// newMiss は、この入力でミスの数が増えたかどうか。
export function inputCue(prev, next, { advanced = false, newMiss = false, inputType = '' } = {}) {
  if (advanced) return CLEAR;
  // 途中の文字や選択範囲の削除は、文字列の前方一致だけでは見分けられない。
  if (inputType.startsWith('delete')) return null;
  if (newMiss || (!isWrong(prev) && isWrong(next))) return MISS;
  // 同じ内容の通知（確定や重複したイベント）と、消しただけの入力では鳴らさない。
  if (next.typed === prev.typed || prev.typed.startsWith(next.typed)) return null;
  return TYPE;
}

function tone(ctx, out, { type = 'sine', from, to = from, start, duration, volume, attack = 0.004 }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, start + duration);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(out);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

const SOUNDS = {
  [VICTORY](ctx, out, t) {
    [523, 659, 784, 1047, 1319, 1568].forEach((from, i) => {
      tone(ctx, out, { from, start: t + i * 0.085, duration: 0.55, volume: 0.14 });
    });
  },
  // 小さく高い「コッ」。
  [TYPE](ctx, out, t) {
    tone(ctx, out, { type: 'triangle', from: 1320, to: 990, start: t, duration: 0.05, volume: 0.12 });
  },
  // 低くこもった「ブブッ」。入力音より低く、長く、2回鳴る。スマホのスピーカーでも聞こえる高さにする。
  [MISS](ctx, out, t) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1600;
    filter.connect(out);
    tone(ctx, filter, { type: 'square', from: 233, to: 196, start: t, duration: 0.09, volume: 0.09 });
    tone(ctx, filter, { type: 'square', from: 196, to: 156, start: t + 0.11, duration: 0.13, volume: 0.09 });
  },
  // 明るく駆け上がる「キラリン」。
  [CLEAR](ctx, out, t) {
    [784, 1047, 1319, 1568].forEach((freq, i) => {
      const last = i === 3;
      tone(ctx, out, { type: 'triangle', from: freq, start: t + i * 0.055, duration: last ? 0.4 : 0.22, volume: 0.13 });
    });
  },
};

function defaultCreateContext() {
  const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Ctor ? () => new Ctor() : null;
}

// status: idle（まだ鳴らしていない）、ready（鳴らせる）、unsupported（このブラウザでは使えない）、error（鳴らせなかった）
export class SoundPlayer {
  constructor({ enabled = true, createContext = defaultCreateContext(), onStatus = () => {} } = {}) {
    this.enabled = enabled;
    this.createContext = createContext;
    this.onStatus = onStatus;
    this.ctx = null;
    this.out = null;
    this.status = createContext ? 'idle' : 'unsupported';
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
  }

  // スマホでは、タップなどの操作の中で始めないと音が出ない。操作の処理の中で呼ぶ。
  // 鳴らせる状態になったかどうかを返す。
  unlock() {
    if (!this.enabled || this.status === 'unsupported') return Promise.resolve(false);
    try {
      if (!this.ctx) {
        this.ctx = this.createContext();
        this.out = this.ctx.createGain();
        this.out.gain.value = 1;
        this.out.connect(this.ctx.destination);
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
    return Promise.resolve(ctx.resume()).then(
      () => {
        const running = ctx.state === 'running';
        if (running) this.setStatus('ready');
        return running;
      },
      () => {
        this.setStatus('error');
        return false;
      },
    );
  }

  play(cue) {
    if (!cue || !this.enabled || !this.ctx) return;
    try {
      // 止まっている間に予約すると、再開したときにまとめて鳴ってしまうので、その音は鳴らさない。
      if (this.ctx.state !== 'running') {
        this.resume();
        return;
      }
      SOUNDS[cue](this.ctx, this.out, this.ctx.currentTime + 0.005);
    } catch {
      this.setStatus('error');
    }
  }
}
