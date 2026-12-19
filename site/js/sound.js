// 効果音と BGM。効果音はその場で波形を組み合わせる。BGM は音源ファイルを継ぎ目なく繰り返し、
// 読み込めないときだけ、その場で作る短い伴奏に切り替える。

// scripts/bgm/render_bgm.py で作った曲と、その中の配置（秒）。
export const BGM_TRACK = {
  url: new URL('../audio/kotoba-beam.mp3', import.meta.url).href,
  duration: 80.5,
  // 0〜8 秒のイントロのあと、ここを繰り返す。
  loop: [8.25, 72.25],
  // ノーミスが続いたときと、壁が迫ったときに重ねる音。本編と同じ拍で繰り返す。
  streak: [73, 77],
  urgent: [78, 80],
  volume: 0.26,
};

// 効果音の間だけ BGM を少し下げる（下げる割合、戻し始めるまでの秒）。
const DUCK = { type: [0.8, 0.05], miss: [0.7, 0.12], clear: [0.65, 0.3] };

export const TYPE = 'type';
export const MISS = 'miss';
export const CLEAR = 'clear';
export const VICTORY = 'victory';
export const TIMEOUT = 'timeout';

// 保留中のミスと次の正解が同時に分かることもある。長い貼り付けは3連射まで。
export function inputCues({ hits, missed, advanced, finished }, wallMode) {
  const cues = [];
  if (missed) cues.push(MISS);
  for (let i = 0; i < Math.min(hits, 3); i += 1) cues.push(TYPE);
  if (advanced) cues.push(finished && wallMode ? VICTORY : CLEAR);
  return cues;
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
    note({ type: 'triangle', from: 1568, to: 392, start: t, duration: 0.105, volume: 0.16 });
  },
  [MISS](note, t) {
    note({ type: 'triangle', from: 233, to: 196, start: t, duration: 0.075, volume: 0.17 });
    note({ type: 'triangle', from: 196, to: 156, start: t + 0.08, duration: 0.1, volume: 0.17 });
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

// 音源ファイルを読み込めないときの、4 小節の短い伴奏。声や主旋律を重ねず、低い弦と柔らかい和音だけで進む。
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

function defaultFetchTrack() {
  return globalThis.fetch ? (url) => globalThis.fetch(url) : null;
}

// 古い Safari は Promise を返さず、コールバックだけで結果を知らせる。
function decodeAudio(ctx, bytes) {
  return new Promise((resolve, reject) => {
    const result = ctx.decodeAudioData(bytes, resolve, reject);
    result?.then?.(resolve, reject);
  });
}

// status: idle（まだ鳴らしていない）、ready（鳴らせる）、unsupported（このブラウザでは使えない）、error（鳴らせなかった）
// trackState: none（音源ファイルなし）、idle、loading、ready、failed（読み込めないので短い伴奏で代わりにする）
export class SoundPlayer {
  constructor({
    enabled = true,
    musicEnabled = true,
    createContext = defaultCreateContext(),
    onStatus = () => {},
    track = null,
    fetchTrack = defaultFetchTrack(),
  } = {}) {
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
    this.track = track;
    this.fetchTrack = fetchTrack;
    this.trackState = track ? 'idle' : 'none';
    this.trackBytes = null;
    this.trackBuffer = null;
    this.trackNodes = null;
    // 次に BGM を鳴らし始める位置（秒）。止めた位置を覚えておき、復帰したら続きから鳴らす。
    this.trackOffset = 0;
    // 開始のタップの前に読み込みを始めておく（鳴らすのはタップの後）。
    if (musicEnabled && this.status !== 'unsupported') this.prefetchTrack();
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
    else {
      this.prefetchTrack();
      this.loadTrack();
    }
  }

  stopMusic() {
    stopVoices(this.music);
    this.nextStepAt = null;
    this.stopTrack();
  }

  reset() {
    stopVoices(this.effects);
    this.stopMusic();
    this.step = 0;
    this.trackOffset = 0;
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
      if (this.musicEnabled) this.loadTrack();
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

  play(cue, streak = 0, delayMs = 0) {
    if (!cue || !this.enabled || !this.visible || !this.ctx) return;
    try {
      // 止まっている間に予約すると、再開したときにまとめて鳴ってしまうので、その音は鳴らさない。
      if (this.ctx.state !== 'running') {
        this.resume();
        return;
      }
      const start = this.ctx.currentTime + 0.005 + delayMs / 1000;
      SOUNDS[cue]((options) => tone(this.ctx, this.effects, options), start, streak);
      if (this.trackNodes && DUCK[cue]) this.duck(start, ...DUCK[cue]);
    } catch {
      this.setStatus('error');
    }
  }

  duck(at, level, hold) {
    const { gain } = this.trackNodes.duck;
    gain.cancelScheduledValues(at);
    gain.setTargetAtTime(level, at, 0.01);
    gain.setTargetAtTime(1, at + hold, 0.1);
  }

  prefetchTrack() {
    if (this.trackState === 'none' || this.trackBytes || !this.fetchTrack) return;
    try {
      this.trackBytes = Promise.resolve(this.fetchTrack(this.track.url)).then((response) => {
        if (!response.ok) throw new Error(`BGM: ${response.status}`);
        return response.arrayBuffer();
      });
    } catch (error) {
      this.trackBytes = Promise.reject(error);
    }
    // 失敗は loadTrack で受け取る。ここでは未処理のエラーにしない。
    this.trackBytes.catch(() => {});
  }

  // 音源の解読には AudioContext が要るので、最初のタップの後に始める。
  loadTrack() {
    if (this.trackState !== 'idle' || !this.ctx) return;
    this.prefetchTrack();
    if (!this.trackBytes) {
      this.trackState = 'failed';
      return;
    }
    this.trackState = 'loading';
    const ctx = this.ctx;
    this.trackBytes
      .then((bytes) => decodeAudio(ctx, bytes))
      .then((buffer) => {
        if (buffer.duration + 0.05 < this.track.duration) throw new Error('BGM: too short');
        this.trackBuffer = buffer;
        this.trackState = 'ready';
      })
      .catch(() => {
        this.trackState = 'failed';
      });
  }

  updateMusic({ streak, urgent }) {
    if (!this.musicEnabled || !this.visible || this.ctx?.state !== 'running') return;
    if (this.trackState !== 'none' && this.trackState !== 'failed') {
      // 読み込み中は鳴らさずに待つ。途中で別の伴奏に切り替わらないようにする。
      this.loadTrack();
      if (this.trackState === 'ready') this.playTrack(streak, urgent);
      return;
    }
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

  playTrack(streak, urgent) {
    try {
      if (!this.trackNodes) this.trackNodes = this.startTrack();
      const nodes = this.trackNodes;
      const now = this.ctx.currentTime;
      const streakOn = streak >= 2;
      if (nodes.streakOn !== streakOn) {
        nodes.streakOn = streakOn;
        nodes.streak.gain.setTargetAtTime(streakOn ? 1 : 0, now, streakOn ? 0.25 : 0.4);
      }
      if (nodes.urgentOn !== urgent) {
        nodes.urgentOn = urgent;
        nodes.urgent.gain.setTargetAtTime(urgent ? 1 : 0, now, urgent ? 0.08 : 0.3);
      }
    } catch {
      this.stopTrack();
      this.trackState = 'failed';
    }
  }

  // 本編と、重ねる2つの音を同じ時刻に始め、同じ拍の位置から鳴らす。
  startTrack() {
    const ctx = this.ctx;
    const { loop, streak, urgent, volume } = this.track;
    const at = ctx.currentTime + 0.03;
    const offset = this.trackOffset;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, at);
    out.gain.exponentialRampToValueAtTime(volume, at + (offset > 0 ? 0.6 : 0.03));
    out.connect(ctx.destination);
    const duck = ctx.createGain();
    duck.connect(out);
    const layer = () => {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(duck);
      return gain;
    };
    const streakGain = layer();
    const urgentGain = layer();
    const sources = [
      this.loopSource(loop, duck, at, offset),
      this.loopSource(streak, streakGain, at, streak[0] + (offset % (streak[1] - streak[0]))),
      this.loopSource(urgent, urgentGain, at, urgent[0] + (offset % (urgent[1] - urgent[0]))),
    ];
    sources[0].onended = () => out.disconnect();
    return { out, duck, streak: streakGain, urgent: urgentGain, sources, startedAt: at, offset, streakOn: false, urgentOn: false };
  }

  loopSource([start, end], destination, at, offset) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.trackBuffer;
    source.loop = true;
    source.loopStart = start;
    source.loopEnd = end;
    source.connect(destination);
    source.start(at, offset);
    return source;
  }

  // イントロの後はループの中を回るので、経った時間をループの中の位置に直す。
  trackPosition({ offset, startedAt }, now) {
    const [start, end] = this.track.loop;
    const position = offset + Math.max(0, now - startedAt);
    return position < end ? position : start + ((position - start) % (end - start));
  }

  stopTrack() {
    const nodes = this.trackNodes;
    if (!nodes) return;
    this.trackNodes = null;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.trackOffset = this.trackPosition(nodes, now);
    let end = 0;
    // 鳴っている途中で切ると「プツッ」と鳴るので、短くしぼってから止める。
    if (ctx.state === 'running') {
      const { gain } = nodes.out;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(0, now + 0.08);
      end = now + 0.09;
    }
    for (const source of nodes.sources) source.stop(end);
  }
}
