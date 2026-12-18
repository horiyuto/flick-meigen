import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TypingSession } from '../site/js/game.js';
import { LeftoverFilter } from '../site/js/leftover.js';
import { CLEAR, MISS, SoundPlayer, TYPE, VICTORY, inputCue } from '../site/js/sound.js';

// main.js の handleInput と同じ手順で、入力欄の値ごとに鳴る音を返す。
function player(readings) {
  const session = new TypingSession(readings.map((reading) => ({ reading })));
  const filter = new LeftoverFilter();
  let now = 1000;
  return (raw, inputType, composing = false) => {
    const options = { composing, deleting: inputType?.startsWith('delete') };
    const prevJudge = session.lastJudge;
    const prevMisses = session.misses;
    const prevCorrect = session.maxCorrect;
    const { judge, advanced } = session.input(filter.extract(raw, options), (now += 100), options);
    if (advanced) filter.nextQuestion(raw, options);
    return inputCue(prevJudge, judge, {
      ...options,
      advanced,
      newMiss: session.misses > prevMisses,
      newCorrect: session.maxCorrect > prevCorrect,
    });
  };
}

test('new correct chars click, but pending dakuten and small kana stay silent', () => {
  const type = player(['がっき', 'ゆめ']);
  assert.equal(type('か'), null);
  assert.equal(type('が'), TYPE);
  assert.equal(type('がつ'), null);
  assert.equal(type('がっ'), TYPE);
  assert.equal(type('がっき'), CLEAR);
});

test('duplicate notifications, commits and deletions make no sound', () => {
  const type = player(['がくもん', 'ゆめ']);
  assert.equal(type('が'), TYPE);
  // compositionend と input が同じ値を続けて通知する。
  assert.equal(type('が'), null);
  // 確定でカタカナや全角になっても、読みとしては同じ。
  assert.equal(type('ガ'), null);
  assert.equal(type('がく'), TYPE);
  assert.equal(type('が'), null);
  assert.equal(type(''), null);
  assert.equal(type('がく'), null);
  assert.equal(type('がくもん'), CLEAR);
  // 前の問題の入力を残したまま次の問題に進むので、同じ値の通知では鳴らない。
  assert.equal(type('がくもん'), null);
  assert.equal(type('がくもんゆ'), TYPE);
  // 前の問題の分まで消しても鳴らない。
  assert.equal(type('がくもん'), null);
  assert.equal(type('がくも'), null);
});

test('a miss sounds once while it remains, and again when it is retyped wrong', () => {
  const type = player(['がく']);
  assert.equal(type('さ'), MISS);
  assert.equal(type('さ'), null);
  assert.equal(type('さく'), null);
  assert.equal(type('さ'), null);
  assert.equal(type(''), null);
  assert.equal(type('さ'), MISS);
  assert.equal(type(''), null);
  assert.equal(type('が'), TYPE);
  assert.equal(type('がく'), CLEAR);
});

test('deleting in the middle makes no sound while the same miss remains', () => {
  for (const inputType of ['deleteContentBackward', 'deleteContentForward', 'deleteByCut']) {
    const type = player(['がくもん']);
    assert.equal(type('さくも'), MISS);
    assert.equal(type('さも', inputType), null, inputType);
    assert.equal(type('さも'), null);
    assert.equal(type('さもん'), null);
  }
});

test('deleting a correct middle char makes no sound even when the remaining text becomes wrong', () => {
  const type = player(['あいうえお']);
  assert.equal(type('あいうえ'), TYPE);
  assert.equal(type('あうえ', 'deleteContentBackward'), null);
  assert.equal(type('あうえ'), null);
});

test('deleting an extra middle char still plays the clear sound when it completes the quote', () => {
  const type = player(['がく', 'ゆめ']);
  assert.equal(type('がさく'), MISS);
  assert.equal(type('がく', 'deleteContentForward'), CLEAR);
  assert.equal(type('がく'), null);
  assert.equal(type('がくゆ'), TYPE);
});

test('a same-key char sounds as a miss when the next char shows it was wrong', () => {
  const type = player(['がく']);
  assert.equal(type('か'), null);
  assert.equal(type('かく'), MISS);
});

test('converting to kanji or typing past the end sounds as a miss', () => {
  const kanji = player(['がく']);
  assert.equal(kanji('が'), TYPE);
  assert.equal(kanji('学'), MISS);

  const overflow = player(['がく']);
  assert.equal(overflow('がくく'), MISS);
});

test('romaji and conversion candidates make no sound before a real commit or clear', () => {
  const type = player(['がく', 'ゆめ']);
  assert.equal(type('g', 'insertCompositionText', true), null);
  assert.equal(type('学', 'insertCompositionText', true), null);
  assert.equal(type('がく', 'insertCompositionText', true), CLEAR);
  assert.equal(type('学', 'insertCompositionText', true), null);
  assert.equal(type('学'), null);
  assert.equal(type('学'), null);
  assert.equal(type('学ゆ'), TYPE);
});

function fakeAudio({ state = 'suspended', resumes = true } = {}) {
  const log = { contexts: 0, oscillators: 0, resumes: 0, notes: [] };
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
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };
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
      return { connect() {}, start() {} };
    }
  }
  return { log, createContext: () => new FakeContext(), clock: (now) => { context.currentTime = now; } };
}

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
