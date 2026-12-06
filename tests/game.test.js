import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickWeak, rankWeakChars, TypingSession } from '../site/js/game.js';
import { createStore } from '../site/js/storage.js';

const quotes = [
  { id: 'a', reading: 'がく' },
  { id: 'b', reading: 'ゆめ' },
];

function typeAll(session, steps, start = 1000) {
  let now = start;
  let last;
  for (const raw of steps) {
    now += 100;
    last = session.input(raw, now);
  }
  return last;
}

test('flick dakuten input finishes without misses', () => {
  const session = new TypingSession(quotes);
  typeAll(session, ['か', 'が', 'がく']);
  assert.equal(session.index, 1);
  assert.equal(session.misses, 0);
  const last = typeAll(session, ['ゆ', 'ゆめ'], 2000);
  assert.equal(last.finished, true);
  const result = session.result();
  assert.equal(result.misses, 0);
  assert.equal(result.accuracy, 1);
  assert.equal(result.typedChars, 4);
  assert.equal(result.timeMs, 1100);
});

test('counts a miss once while it remains, and again after it is retyped wrong', () => {
  const session = new TypingSession(quotes);
  typeAll(session, ['さ', 'さく', 'さ', '', 'さ', '', 'が', 'がく']);
  assert.equal(session.misses, 2);
  assert.deepEqual(session.missedChars, { が: 2 });
  assert.deepEqual(session.charStats.が, { seen: 1, miss: 2 });
  assert.deepEqual(session.charStats.く, { seen: 1, miss: 0 });
  assert.equal(session.index, 1);
});

test('a same-key char becomes a miss when the next char is typed', () => {
  const session = new TypingSession(quotes);
  typeAll(session, ['か', 'かく']);
  assert.equal(session.misses, 1);
  assert.deepEqual(session.missedChars, { が: 1 });
});

test('the timer starts at the first typed char', () => {
  const session = new TypingSession(quotes);
  session.input('', 500);
  assert.equal(session.startedAt, null);
  session.input('が', 800);
  assert.equal(session.startedAt, 800);
});

test('rankWeakChars orders by miss rate', () => {
  const ranked = rankWeakChars({ あ: { seen: 9, miss: 1 }, が: { seen: 1, miss: 1 }, う: { seen: 3, miss: 0 } });
  assert.deepEqual(ranked.map((item) => item.char), ['が', 'あ']);
});

test('pickWeak always includes quotes with weak chars when there are few of them', () => {
  const many = [
    { id: 'weak1', reading: 'ぱぴぷ' },
    { id: 'weak2', reading: 'ぱあい' },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `plain${i}`, reading: 'あいう' })),
  ];
  for (const r of [0, 0.3, 0.6, 0.99]) {
    const picked = pickWeak(many, { ぱ: { seen: 0, miss: 3 } }, 5, () => r);
    assert.equal(picked.length, 5);
    assert.ok(picked.some((q) => q.id === 'weak1'));
    assert.ok(picked.some((q) => q.id === 'weak2'));
  }
});

test('pickWeak picks only weak-char quotes when there are enough of them', () => {
  const many = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `weak${i}`, reading: 'ぱい' })),
    ...Array.from({ length: 10 }, (_, i) => ({ id: `plain${i}`, reading: 'あいう' })),
  ];
  const picked = pickWeak(many, { ぱ: { seen: 1, miss: 1 } }, 5, () => 0.42);
  assert.ok(picked.every((q) => q.id.startsWith('weak')));
});

test('store keeps the fastest records and merges char stats', () => {
  const memory = new Map();
  const backend = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) };
  const store = createStore(backend);
  for (const timeMs of [5000, 3000, 7000, 1000, 9000, 4000]) store.addBest({ timeMs });
  assert.deepEqual(store.load().best.map((r) => r.timeMs), [1000, 3000, 4000, 5000, 7000]);
  assert.equal(store.addBest({ timeMs: 2000 }), 1);
  assert.equal(store.addBest({ timeMs: 99999 }), -1);

  store.mergeCharStats({ が: { seen: 1, miss: 2 } });
  store.mergeCharStats({ が: { seen: 3, miss: 0 } });
  assert.deepEqual(store.load().charStats, { が: { seen: 4, miss: 2 } });
  store.clearCharStats();
  assert.deepEqual(store.load().charStats, {});
  assert.equal(store.load().best.length, 5);
});

test('store survives broken or missing storage', () => {
  const broken = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } };
  const store = createStore(broken);
  assert.deepEqual(store.load(), { best: [], charStats: {} });
  assert.doesNotThrow(() => store.addBest({ timeMs: 1 }));
  assert.deepEqual(createStore(null).load(), { best: [], charStats: {} });
});
