import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TypingSession } from '../site/js/game.js';
import { LeftoverFilter } from '../site/js/leftover.js';
import { CLEAR, MISS, SoundPlayer, TYPE, VICTORY, inputCues } from '../site/js/sound.js';

// main.js の handleInput と同じ手順で、入力欄の値ごとに鳴る音を返す。
function player(readings, wallMode = false) {
  const session = new TypingSession(readings.map((reading) => ({ reading })));
  const filter = new LeftoverFilter();
  let now = 1000;
  return (raw, inputType, composing = false) => {
    const options = { composing, deleting: inputType?.startsWith('delete') };
    const change = session.input(filter.extract(raw, options), (now += 100), options);
    if (change.advanced) filter.nextQuestion(raw, options);
    return inputCues(change, wallMode);
  };
}

test('new correct kana fire while composing, but pending dakuten and small kana stay silent', () => {
  const type = player(['がっき', 'ゆめ']);
  const flick = (raw) => type(raw, 'insertCompositionText', true);
  assert.deepEqual(flick('か'), []);
  assert.deepEqual(flick('が'), [TYPE]);
  assert.deepEqual(flick('がつ'), []);
  assert.deepEqual(flick('がっ'), [TYPE]);
  assert.deepEqual(flick('がっき'), [TYPE, CLEAR]);
});

test('duplicate notifications, commits and deletions make no sound', () => {
  const type = player(['がくもん', 'ゆめ']);
  assert.deepEqual(type('が', 'insertCompositionText', true), [TYPE]);
  // compositionend と input が同じ値を続けて通知する。
  assert.deepEqual(type('が'), []);
  // 確定でカタカナや全角になっても、読みとしては同じ。
  assert.deepEqual(type('ガ'), []);
  assert.deepEqual(type('がく'), [TYPE]);
  assert.deepEqual(type('が'), []);
  assert.deepEqual(type(''), []);
  assert.deepEqual(type('がく'), []);
  assert.deepEqual(type('がくもん'), [TYPE, TYPE, CLEAR]);
  // 前の問題の入力を残したまま次の問題に進むので、同じ値の通知では鳴らない。
  assert.deepEqual(type('がくもん'), []);
  assert.deepEqual(type('がくもんゆ'), [TYPE]);
  // 前の問題の分まで消しても鳴らない。
  assert.deepEqual(type('がくもん'), []);
  assert.deepEqual(type('がくも'), []);
});

test('a composing miss sounds once per attempt and the very next correct kana fires without a deletion', () => {
  const type = player(['がく'], true);
  assert.deepEqual(type('さ', 'insertCompositionText', true), [MISS]);
  assert.deepEqual(type('さ'), []);
  assert.deepEqual(type('さ'), []);
  assert.deepEqual(type('ささ', 'insertCompositionText', true), [MISS]);
  assert.deepEqual(type('ささか', 'insertCompositionText', true), []);
  assert.deepEqual(type('ささが', 'insertCompositionText', true), [TYPE]);
  assert.deepEqual(type('ささがく', 'insertCompositionText', true), [TYPE, VICTORY]);
});

test('changing a wrong kana on the same flick key does not replay the miss', () => {
  const type = player(['がく']);
  assert.deepEqual(type('さ', 'insertCompositionText', true), [MISS]);
  assert.deepEqual(type('ざ', 'insertCompositionText', true), []);
  assert.deepEqual(type('ざさ', 'insertCompositionText', true), [MISS]);
  assert.deepEqual(type('ざさが', 'insertCompositionText', true), [TYPE]);
});

test('deleting in the middle makes no sound but a fresh mistake does', () => {
  for (const inputType of ['deleteContentBackward', 'deleteContentForward', 'deleteByCut']) {
    const type = player(['がくもん']);
    assert.deepEqual(type('さくも'), [MISS]);
    assert.deepEqual(type('さも', inputType), [], inputType);
    assert.deepEqual(type('さも'), []);
    assert.deepEqual(type('さもん'), [MISS]);
  }
});

test('deleting a correct middle char makes no sound even when the remaining text becomes wrong', () => {
  const type = player(['あいうえお']);
  assert.deepEqual(type('あいうえ'), [TYPE, TYPE, TYPE]);
  assert.deepEqual(type('あうえ', 'deleteContentBackward'), []);
  assert.deepEqual(type('あうえ'), []);
});

test('an extra middle char is skipped and never has to be deleted to clear the quote', () => {
  const type = player(['がく', 'ゆめ']);
  assert.deepEqual(type('が'), [TYPE]);
  assert.deepEqual(type('がさ'), [MISS]);
  assert.deepEqual(type('がさく'), [TYPE, CLEAR]);
  assert.deepEqual(type('がさく'), []);
  assert.deepEqual(type('がさくゆ'), [TYPE]);
});

test('a same-key char can sound as a miss alongside the next correct hit', () => {
  const type = player(['がく']);
  assert.deepEqual(type('か'), []);
  assert.deepEqual(type('かが'), [MISS, TYPE]);
  assert.deepEqual(type('かが'), []);
});

test('committing kanji sounds as a miss', () => {
  const kanji = player(['がく']);
  assert.deepEqual(kanji('が'), [TYPE]);
  assert.deepEqual(kanji('学'), [MISS]);
});

test('romaji and conversion candidates make no sound before a real commit or clear', () => {
  const type = player(['がく', 'ゆめ']);
  assert.deepEqual(type('g', 'insertCompositionText', true), []);
  assert.deepEqual(type('学', 'insertCompositionText', true), []);
  assert.deepEqual(type('がく', 'insertCompositionText', true), [TYPE, TYPE, CLEAR]);
  assert.deepEqual(type('学', 'insertCompositionText', true), []);
  assert.deepEqual(type('学'), []);
  assert.deepEqual(type('学'), []);
  assert.deepEqual(type('学ゆ'), [TYPE]);
});

function fakeAudio({ state = 'suspended', resumes = true, decodes = true } = {}) {
  const log = { contexts: 0, oscillators: 0, resumes: 0, notes: [], sources: [] };
  let context;
  class FakeContext {
    constructor() {
      context = this;
      log.contexts += 1;
      this.state = state;
      this.currentTime = 0;
      this.sampleRate = 44100;
      this.destination = {};
    }
    resume() {
      log.resumes += 1;
      if (!resumes) return Promise.reject(new Error('blocked'));
      this.state = 'running';
      return Promise.resolve();
    }
    createGain() {
      return {
        gain: {
          value: 1,
          targets: [],
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime(value) { this.targets.push(value); },
        },
        connect() {},
        disconnect() {},
      };
    }
    createOscillator() {
      log.oscillators += 1;
      const note = { cancelled: false };
      return {
        frequency: { setValueAtTime(hz) { note.hz = hz; }, exponentialRampToValueAtTime() {} },
        connect() {},
        disconnect() {},
        start(at) { note.at = at; log.notes.push(note); },
        stop(at) { if (at === 0) note.cancelled = true; },
      };
    }
    createBuffer() {
      return {};
    }
    createBufferSource() {
      const source = {
        connect(destination) { source.destination = destination; },
        disconnect() {},
        start(at, offset) {
          Object.assign(source, { at, offset });
          if (source.loop) log.sources.push(source);
        },
        stop(at) { source.stoppedAt = at; },
      };
      return source;
    }
    decodeAudioData() {
      return decodes ? Promise.resolve({ duration: 80.5 }) : Promise.reject(new Error('cannot decode'));
    }
  }
  return { log, createContext: () => new FakeContext(), clock: (now) => { context.currentTime = now; } };
}

const TRACK = { url: 'bgm.mp3', duration: 80.5, loop: [8.25, 72.25], streak: [73, 77], urgent: [78, 80], volume: 0.3 };
const CALM = { streak: 0, urgent: false };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const fetchOk = (urls = []) => async (url) => {
  urls.push(url);
  return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
};
const offsets = (sources) => sources.map(({ offset }) => Math.round(offset * 1000) / 1000);

test('the track is fetched before the first tap, then plays once from the intro with its layers on the same beat', async () => {
  const { log, createContext, clock } = fakeAudio();
  const urls = [];
  const sound = new SoundPlayer({ enabled: false, createContext, track: TRACK, fetchTrack: fetchOk(urls) });
  assert.deepEqual(urls, ['bgm.mp3']);
  assert.equal(log.contexts, 0);

  await sound.unlock();
  await settle();
  clock(1);
  for (let frame = 0; frame < 5; frame += 1) sound.updateMusic(CALM);
  assert.equal(log.oscillators, 0);
  assert.deepEqual(log.sources.map(({ loopStart, loopEnd }) => [loopStart, loopEnd]), [[8.25, 72.25], [73, 77], [78, 80]]);
  assert.deepEqual(offsets(log.sources), [0, 73, 78]);
  assert.ok(log.sources.every(({ at }) => at === log.sources[0].at));

  // 75 秒鳴ったところで隠すと、復帰したときはループの中の 11 秒目から続ける。
  clock(log.sources[0].at + 75);
  sound.setVisible(false);
  assert.ok(log.sources.every(({ stoppedAt }) => stoppedAt !== undefined));
  sound.updateMusic(CALM);
  assert.equal(log.sources.length, 3);
  sound.setVisible(true);
  sound.updateMusic(CALM);
  sound.updateMusic(CALM);
  assert.deepEqual(offsets(log.sources.slice(3)), [11, 76, 79]);

  // もう一度挑むときは、イントロから。
  sound.reset();
  sound.updateMusic(CALM);
  assert.deepEqual(offsets(log.sources.slice(6)), [0, 73, 78]);
  assert.equal(log.sources.filter(({ stoppedAt }) => stoppedAt === undefined).length, 3);
});

test('streaks and a close wall fade their layers in and out, effects dip the track, and muting stops it', async () => {
  const { log, createContext } = fakeAudio();
  const sound = new SoundPlayer({ createContext, track: TRACK, fetchTrack: fetchOk() });
  await sound.unlock();
  await settle();
  sound.updateMusic(CALM);
  const [main, streak, urgent] = log.sources;
  sound.updateMusic({ streak: 2, urgent: false });
  sound.updateMusic({ streak: 3, urgent: true });
  sound.updateMusic(CALM);
  assert.deepEqual(streak.destination.gain.targets, [1, 0]);
  assert.deepEqual(urgent.destination.gain.targets, [1, 0]);
  sound.play(TYPE);
  sound.play(MISS);
  assert.deepEqual(main.destination.gain.targets, [0.8, 1, 0.7, 1]);

  sound.setMusicEnabled(false);
  assert.ok(log.sources.every(({ stoppedAt }) => stoppedAt !== undefined));
  sound.updateMusic(CALM);
  assert.equal(log.sources.length, 3);
  sound.setMusicEnabled(true);
  sound.updateMusic(CALM);
  assert.equal(log.sources.length, 6);
});

test('nothing plays while the track loads, and the synthesized backing takes over if it cannot load', async () => {
  const failures = {
    offline: () => Promise.reject(new Error('offline')),
    missing: async () => ({ ok: false, status: 404 }),
    undecodable: fetchOk(),
  };
  for (const [name, fetchTrack] of Object.entries(failures)) {
    const { log, createContext, clock } = fakeAudio({ decodes: name !== 'undecodable' });
    const sound = new SoundPlayer({ enabled: false, createContext, track: TRACK, fetchTrack });
    await sound.unlock();
    clock(1);
    sound.updateMusic(CALM);
    assert.equal(log.oscillators, 0, name);
    await settle();
    sound.updateMusic(CALM);
    assert.ok(log.oscillators > 0, name);
    assert.equal(log.sources.length, 0, name);
    assert.equal(sound.status, 'ready', name);
  }
});

test('no audio starts before a user action, and sounds play after unlocking', async () => {
  const { log, createContext } = fakeAudio();
  const sound = new SoundPlayer({ createContext });
  sound.play(TYPE);
  assert.equal(log.contexts, 0);

  assert.equal(await sound.unlock(), true);
  assert.equal(sound.status, 'ready');
  sound.play(TYPE);
  sound.play(MISS);
  sound.play(CLEAR);
  sound.play(VICTORY);
  assert.equal(log.oscillators, 1 + 2 + 4 + 6);
  assert.equal(sound.status, 'ready');
});

test('turning sound off stops playback and does not start audio', async () => {
  const { log, createContext } = fakeAudio();
  const sound = new SoundPlayer({ enabled: false, musicEnabled: false, createContext });
  assert.equal(await sound.unlock(), false);
  sound.play(CLEAR);
  assert.equal(log.contexts, 0);

  sound.setEnabled(true);
  await sound.unlock();
  sound.setEnabled(false);
  sound.play(CLEAR);
  assert.equal(log.oscillators, 0);
});

test('the backing track adds a streak accent and low urgency notes without effects enabled', async () => {
  async function phrase(streak, urgent) {
    const { log, createContext, clock } = fakeAudio();
    const sound = new SoundPlayer({ enabled: false, createContext });
    await sound.unlock();
    for (let frame = 0; frame < 135; frame += 1) {
      clock(frame / 60);
      sound.updateMusic({ streak, urgent });
    }
    sound.play(VICTORY);
    return log.notes.map(({ hz }) => hz);
  }
  const basic = await phrase(0, false);
  const streak = await phrase(2, false);
  const urgent = await phrase(2, true);
  assert.ok(basic.length > 0);
  assert.ok(streak.length > basic.length);
  assert.ok(streak.some((hz) => hz > Math.max(...basic)));
  assert.ok(urgent.length > streak.length);
  assert.ok(urgent.includes(185));
});

test('hiding, muting or retrying cancels already scheduled notes independently', async () => {
  const { log, createContext, clock } = fakeAudio();
  const sound = new SoundPlayer({ createContext });
  const mix = { streak: 0, urgent: false };
  sound.updateMusic(mix);
  assert.equal(log.contexts, 0);
  await sound.unlock();
  sound.updateMusic(mix);
  const [bass] = log.notes;
  sound.play(CLEAR);
  sound.setEnabled(false);
  assert.equal(bass.cancelled, false);
  assert.ok(log.notes.slice(1).every((note) => note.cancelled));

  sound.setVisible(false);
  assert.equal(bass.cancelled, true);
  clock(10);
  sound.updateMusic(mix);
  const before = log.notes.length;
  sound.setVisible(true);
  clock(20);
  sound.updateMusic(mix);
  clock(20.27);
  sound.updateMusic(mix);
  sound.updateMusic(mix);
  const resumed = log.notes.slice(before);
  assert.equal(resumed.length, 1);
  assert.ok(resumed[0].at >= 20 && resumed[0].at < 20.35);

  sound.reset();
  assert.equal(resumed[0].cancelled, true);
  sound.updateMusic(mix);
  assert.equal(log.notes.at(-1).hz, bass.hz);
  sound.setMusicEnabled(false);
  assert.equal(log.notes.at(-1).cancelled, true);
  const afterMute = log.notes.length;
  clock(30);
  sound.updateMusic(mix);
  assert.equal(log.notes.length, afterMute);
});

test('sounds are skipped, not queued, while audio is suspended, and failures are reported', async () => {
  const { log, createContext } = fakeAudio({ resumes: false });
  const statuses = [];
  const sound = new SoundPlayer({ createContext, onStatus: (s) => statuses.push(s) });
  assert.equal(await sound.unlock(), false);
  assert.deepEqual(statuses, ['error']);
  sound.play(TYPE);
  assert.equal(log.oscillators, 0);
  assert.equal(log.resumes, 2);
});

test('a browser without Web Audio is reported as unsupported and never throws', async () => {
  const sound = new SoundPlayer({ createContext: null });
  assert.equal(sound.status, 'unsupported');
  assert.equal(await sound.unlock(), false);
  assert.doesNotThrow(() => sound.play(CLEAR));

  const broken = new SoundPlayer({
    createContext: () => {
      throw new Error('no audio device');
    },
  });
  assert.equal(await broken.unlock(), false);
  assert.equal(broken.status, 'error');
});
