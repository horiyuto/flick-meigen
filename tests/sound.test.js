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
  return (raw, inputType) => {
    const prevJudge = session.lastJudge;
    const prevMisses = session.misses;
    const { judge, advanced } = session.input(filter.extract(raw), (now += 100));
    if (advanced) filter.nextQuestion(raw);
    return inputCue(prevJudge, judge, { advanced, newMiss: session.misses > prevMisses, inputType });
  };
}

test('each typed or changed char clicks, and dakuten or small kana in progress are not misses', () => {
  const type = player(['がっき', 'ゆめ']);
  assert.equal(type('か'), TYPE);
  assert.equal(type('が'), TYPE);
  assert.equal(type('がつ'), TYPE);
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
  assert.equal(type('さく'), TYPE);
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
    assert.equal(type('さもん'), TYPE);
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
  assert.equal(type('か'), TYPE);
  assert.equal(type('かく'), MISS);
});

test('converting to kanji or typing past the end sounds as a miss', () => {
  const kanji = player(['がく']);
  assert.equal(kanji('が'), TYPE);
  assert.equal(kanji('学'), MISS);

  const overflow = player(['がく']);
  assert.equal(overflow('がくく'), MISS);
});

function fakeAudio({ state = 'suspended', resumes = true } = {}) {
  const log = { contexts: 0, oscillators: 0, resumes: 0 };
  class FakeContext {
    constructor() {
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
      return { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    createOscillator() {
      log.oscillators += 1;
      return { frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} };
    }
    createBiquadFilter() {
      return { frequency: {}, connect() {} };
    }
    createBuffer() {
      return {};
    }
    createBufferSource() {
      return { connect() {}, start() {} };
    }
  }
  return { log, createContext: () => new FakeContext() };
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
  const sound = new SoundPlayer({ enabled: false, createContext });
  assert.equal(await sound.unlock(), false);
  sound.play(CLEAR);
  assert.equal(log.contexts, 0);

  sound.setEnabled(true);
  await sound.unlock();
  sound.setEnabled(false);
  sound.play(CLEAR);
  assert.equal(log.oscillators, 0);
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
