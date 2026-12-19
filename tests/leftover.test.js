import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TypingSession } from '../site/js/game.js';
import { LeftoverFilter } from '../site/js/leftover.js';

test('repeated characters across question boundaries need no deletion or retyping', () => {
  const session = new TypingSession([{ reading: 'それでいい' }, { reading: 'いち' }, { reading: 'ちから' }]);
  const filter = new LeftoverFilter();
  let now = 1000;
  const type = (raw) => {
    const result = session.input(filter.extract(raw), (now += 100));
    if (result.advanced) filter.nextQuestion(raw);
    return result;
  };

  assert.equal(type('それでいい').advanced, true);
  // compositionend と後続の input が同じ値を通知しても、次問の文字には数えない。
  assert.equal(type('それでいい').judge.typed, '');
  assert.equal(type('それでいい').judge.typed, '');
  assert.equal(type('それでいいい').judge.typed, 'い');
  assert.equal(type('それでいいいち').advanced, true);
  assert.equal(type('それでいいいち').judge.typed, '');
  assert.equal(type('それでいいいちち').judge.typed, 'ち');
  type('それでいいいちちか');

  const last = type('それでいいいちちから');
  assert.equal(last.finished, true);
  assert.equal(session.misses, 0);
  assert.equal(session.result().typedChars, 10);
  assert.equal(session.result().accuracy, 1);
});

test('a completed question that is also the next reading prefix stays consumed', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('がく');
  assert.equal(filter.extract('がく'), '');
  assert.equal(filter.extract('がくが'), 'が');
  assert.equal(filter.extract('がくがく'), 'がく');
  assert.equal(filter.extract('がくがくしゅう'), 'がくしゅう');
});

test('the boundary includes skipped input across compositionend and a repeated next initial', () => {
  const session = new TypingSession([{ reading: 'ひかり' }, { reading: 'りんご' }]);
  const filter = new LeftoverFilter();
  let now = 0;
  const type = (raw, composing = true) => {
    const options = { composing };
    const change = session.input(filter.extract(raw, options), ++now, options);
    if (change.advanced) filter.nextQuestion(raw, options);
    return change;
  };

  assert.equal(type('ひ').hits, 1);
  assert.equal(type('ひむ').missed, true);
  assert.equal(type('ひむか').hits, 1);
  assert.equal(type('ひむかり').advanced, true);
  assert.equal(type('ひむかり', false).judge.typed, '');
  assert.equal(type('ヒムカリ', false).hits, 0);
  assert.equal(type('ひむかりり').hits, 1);
  assert.equal(type('ひむかりりんこ').judge.pendingIndex, 2);
  assert.equal(type('ひむかりりんご').finished, true);
  assert.equal(session.misses, 1);
  assert.equal(session.result().typedChars, 6);
  assert.equal(session.result().perfect, 1);
});

test('backspacing into completed text adjusts the boundary without dropping new input', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('がく');
  assert.equal(filter.extract('がくゆ'), 'ゆ');
  assert.equal(filter.extract('がく'), '');
  assert.equal(filter.extract('が'), '');
  assert.equal(filter.extract('がゆ'), 'ゆ');
  assert.equal(filter.extract(''), '');
  assert.equal(filter.leftover, '');
  assert.equal(filter.extract('ゆめ'), 'ゆめ');
});

test('normalization changes during an IME commit do not shift the boundary', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('ｶﾞｸ。 ');
  assert.equal(filter.extract('がく'), '');
  assert.equal(filter.extract('カ\u3099ク、カ'), 'か');
  assert.equal(filter.extract('ガク、ガ'), 'が');
});

test('a later candidate or commit cannot turn an already cleared quote into next-question input', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('がくしゅう', { composing: true });
  assert.equal(filter.extract('学習', { composing: true }), '');
  assert.equal(filter.extract('がくしゅうが', { composing: true }), 'が');
  assert.equal(filter.extract('学習'), '');
  assert.equal(filter.extract('学習'), '');
  assert.equal(filter.extract('学習がくしゅう'), 'がくしゅう');
});

test('dakuten and small kana stay pending and real mistakes remain mistakes after advancing', () => {
  const session = new TypingSession([{ reading: 'いきる' }, { reading: 'がっき' }]);
  const filter = new LeftoverFilter();
  let now = 1000;
  const type = (raw) => session.input(filter.extract(raw), (now += 100));
  assert.equal(type('いきる').advanced, true);
  filter.nextQuestion('いきる');

  assert.equal(type('いきるか').judge.pendingIndex, 0);
  assert.equal(type('いきるがつ').judge.pendingIndex, 1);
  assert.equal(type('いきるがっ').judge.correctCount, 2);
  assert.equal(session.misses, 0);
  assert.equal(type('いきるがっる').judge.missIndex, 2);
  assert.equal(session.misses, 1);
  type('いきるがっ');
  assert.equal(type('いきるがっき').finished, true);
});

test('a new session does not strip text from the previous session', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('それでいい');
  filter.reset();
  assert.equal(filter.extract('それでいい'), 'それでいい');
});
