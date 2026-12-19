import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAILY, dailyChallenge, PRACTICE, pickWeak, rankWeakChars, TypingSession, WALL, WALL_DELAY_MS, wallLimitMs } from '../site/js/game.js';
import { shardPolygons } from '../site/js/shatter.js';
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

test('backspacing to an already judged same-key kana does not charge it twice', () => {
  const session = new TypingSession(quotes);
  typeAll(session, ['か', 'かさ']);
  assert.equal(session.misses, 2);
  session.input('か', 1300, { deleting: true });
  const change = session.input('かが', 1400);
  assert.equal(change.hits, 1);
  assert.equal(change.missed, false);
  assert.equal(session.misses, 2);
});

test('each wrong attempt counts against the expected kana, including mistakes skipped on the last hit', () => {
  const session = new TypingSession([quotes[0], quotes[1], quotes[0]], WALL);
  session.input('がく', 100);
  typeAll(session, ['さ', 'さ', 'さな', 'さなゆ', 'さなゆめ']);
  assert.equal(session.streak, 0);
  const last = session.input('がすく', 1800);
  assert.equal(last.finished, true);
  assert.equal(session.misses, 3);
  assert.deepEqual(session.charStats.ゆ, { seen: 1, miss: 2 });
  assert.deepEqual(session.charStats.く, { seen: 2, miss: 1 });
  assert.equal(session.result().accuracy, 6 / 9);
  assert.equal(session.result().perfect, 1);
  assert.equal(session.result().bestStreak, 1);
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

test('store ranks wall records by defeated count, then time, and merges char stats', () => {
  const memory = new Map();
  const backend = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) };
  const store = createStore(backend);
  const records = [
    { defeated: 3, timeMs: 5000 },
    { defeated: 10, timeMs: 90000 },
    { defeated: 3, timeMs: 4000 },
    { defeated: 10, timeMs: 80000 },
    { defeated: 1, timeMs: 1000 },
    { defeated: 5, timeMs: 30000 },
  ];
  for (const record of records) store.addBest(record);
  assert.deepEqual(
    store.load().best.map((r) => `${r.defeated}:${r.timeMs}`),
    ['10:80000', '10:90000', '5:30000', '3:4000', '3:5000'],
  );
  assert.equal(store.addBest({ defeated: 10, timeMs: 85000 }), 1);
  assert.equal(store.addBest({ defeated: 1, timeMs: 500 }), -1);

  store.mergeCharStats({ が: { seen: 1, miss: 2 } });
  store.mergeCharStats({ が: { seen: 3, miss: 0 } });
  assert.deepEqual(store.load().charStats, { が: { seen: 4, miss: 2 } });
  store.clearCharStats();
  assert.deepEqual(store.load().charStats, {});
  assert.equal(store.load().best.length, 5);
});

test('store drops old time attack records', () => {
  const memory = new Map([
    ['flick-meigen:v1', JSON.stringify({ best: [{ timeMs: 1000 }, { defeated: 2, timeMs: 9000 }], charStats: {} })],
  ]);
  const store = createStore({ getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) });
  assert.deepEqual(store.load().best, [{ defeated: 2, timeMs: 9000 }]);
});

test('the wall reaches the player after its time limit and ends the run', () => {
  const session = new TypingSession(quotes, WALL, { now: 0 });
  const limit = wallLimitMs('がく');
  assert.equal(session.wallProgress(WALL_DELAY_MS), 0);
  assert.equal(session.wallProgress(WALL_DELAY_MS + limit / 2), 0.5);
  assert.equal(session.checkWall(WALL_DELAY_MS + limit - 1), false);

  const late = session.input('がく', WALL_DELAY_MS + limit);
  assert.equal(late.advanced, false);
  assert.equal(session.failed, true);
  assert.equal(session.finished, true);
  const result = session.result();
  assert.equal(result.defeated, 0);
  assert.equal(result.failedQuote.id, 'a');
  assert.deepEqual(result.quotes, []);
});

test('breaking a wall gives the next wall a fresh delay', () => {
  const session = new TypingSession(quotes, WALL, { now: 0 });
  session.input('がく', 5000);
  assert.equal(session.index, 1);
  assert.equal(session.wallStartedAt, 5000 + WALL_DELAY_MS);
  assert.equal(session.wallProgress(5000 + WALL_DELAY_MS), 0);

  session.input('ゆめ', 5000 + WALL_DELAY_MS + 100);
  const result = session.result();
  assert.equal(result.failed, false);
  assert.equal(result.defeated, 2);
  assert.equal(result.total, 2);
  assert.equal(result.failedQuote, null);
});

test('daily questions are distinct and change at local midnight', () => {
  const pool = Array.from({ length: 100 }, (_, i) => i);
  const today = dailyChallenge(pool, new Date(2026, 11, 31));
  assert.equal(new Set(today.questions).size, 3);
  assert.deepEqual(dailyChallenge(pool, new Date(2026, 11, 31, 23, 59)), today);
  assert.notDeepEqual(dailyChallenge(pool, new Date(2027, 0, 1)).questions, today.questions);
});

test('daily stars count only completed questions without mistakes before timeout', () => {
  const session = new TypingSession([...quotes, quotes[0]], DAILY);
  typeAll(session, ['か', 'がく', 'ね', '', 'ゆめ']);
  assert.equal(session.checkWall(session.wallStartedAt + wallLimitMs('がく')), true);
  assert.equal(session.result().perfect, 1);
});

test('only completed clean walls extend a streak, and timeout preserves its peak', () => {
  const session = new TypingSession(Array(5).fill(quotes[0]), WALL);
  session.input('がく', 100);
  session.input('がく', 200);
  assert.equal(session.streak, 2);

  session.input('さ', 300);
  assert.equal(session.streak, 0);
  typeAll(session, ['', 'が', '', 'が', 'がく']);
  session.input('がく', 1800);
  assert.equal(session.streak, 1);
  assert.equal(session.result(1800).typedChars, 8);

  assert.equal(session.checkWall(session.wallStartedAt + wallLimitMs('がく')), true);
  assert.equal(session.result().perfect, 3);
  assert.equal(session.result().bestStreak, 2);
});

test('IME kana count immediately but conversion candidates and deletions do not add misses or repeat progress', () => {
  const session = new TypingSession([{ reading: 'がくもん' }], DAILY);
  assert.equal(session.input('g', 100, { composing: true }).judge.pendingIndex, 0);
  assert.equal(session.input('学', 200, { composing: true }).judge.hasNonKana, true);
  session.input('がく', 300, { composing: true });
  assert.equal(session.typedChars, 2);
  session.input('学', 350, { composing: true });
  assert.equal(session.lastJudge.correctCount, 2);
  assert.equal(session.misses, 0);
  session.input('がくも', 400);
  session.input('がも', 500, { deleting: true });
  session.input('がも', 600);
  assert.equal(session.misses, 0);
  session.input('がくも', 700);
  const result = session.input('がくもん', 800, { composing: true });
  assert.equal(result.advanced, true);
  assert.equal(session.result().typedChars, 4);
  assert.equal(session.result().timeMs, 700);
  assert.equal(session.result().perfect, 1);
  assert.equal(session.result().bestStreak, 1);
});

test('a committed non-kana mistake does not block new composing kana', () => {
  const session = new TypingSession(quotes);
  session.input('学', 100, { composing: true });
  assert.equal(session.misses, 0);
  session.input('学', 200);
  assert.equal(session.input('学が', 300, { composing: true }).hits, 1);
  assert.equal(session.input('学がく', 400, { composing: true }).advanced, true);
  assert.equal(session.misses, 1);
  assert.equal(session.perfect, 0);
});

test('daily best survives weaker attempts and resets the next day without changing wall records', () => {
  const memory = new Map();
  const store = createStore({ getItem: k => memory.get(k), setItem: (k, v) => memory.set(k, v) });
  store.addBest({ defeated: 7, timeMs: 30000 });
  store.saveDaily(1, 3);
  store.saveDaily(1, 2);
  assert.deepEqual(store.load().daily, { day: 1, stars: 3 });
  store.saveDaily(2, 1);
  assert.deepEqual(store.load().daily, { day: 2, stars: 1 });
  assert.equal(store.load().best[0].defeated, 7);
});

test('practice has no wall', () => {
  const session = new TypingSession(quotes, PRACTICE, { now: 0 });
  assert.equal(session.wallProgress(10 ** 9), 0);
  assert.equal(session.checkWall(10 ** 9), false);
  session.input('がく', 10 ** 9);
  assert.equal(session.index, 1);
});

test('wall shards cover the whole wall without overlapping', () => {
  const triangleArea = ([[x1, y1], [x2, y2], [x3, y3]]) => ((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1)) / 2;
  const sequences = [() => 0, () => 0.999, () => 0.5];
  let toggle = 0;
  sequences.push(() => (toggle++ % 2 ? 0 : 0.999));
  for (const rng of sequences) {
    const shards = shardPolygons(4, 3, rng);
    assert.equal(shards.length, 24);
    const areas = shards.map((shard) => triangleArea(shard.points));
    const sign = Math.sign(areas[0]);
    assert.ok(areas.every((area) => Math.sign(area) === sign));
    const total = areas.reduce((sum, area) => sum + Math.abs(area), 0);
    assert.ok(Math.abs(total - 10000) < 1e-6);
    for (const { points } of shards) {
      for (const [x, y] of points) assert.ok(x >= 0 && x <= 100 && y >= 0 && y <= 100);
    }
  }
});

test('store survives broken or missing storage', () => {
  const broken = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } };
  const store = createStore(broken);
  assert.deepEqual(store.load(), { best: [], charStats: {}, sound: true, music: true, wallStreak: 0 });
  assert.doesNotThrow(() => store.addBest({ timeMs: 1 }));
  assert.doesNotThrow(() => store.setSound(false));
  assert.deepEqual(createStore(null).load(), { best: [], charStats: {}, sound: true, music: true, wallStreak: 0 });
});

test('old records and mute survive independent settings and stronger wall streaks', () => {
  const saved = {
    best: [{ defeated: 2, timeMs: 9000 }],
    charStats: { が: { seen: 1, miss: 1 } },
    daily: { day: 123, stars: 2 },
    sound: false,
  };
  const memory = new Map([['flick-meigen:v1', JSON.stringify(saved)]]);
  const store = createStore({ getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) });
  assert.deepEqual(store.load(), { ...saved, music: false, wallStreak: 0 });

  store.setMusic(true);
  assert.deepEqual(store.load(), { ...saved, music: true, wallStreak: 0 });
  assert.equal(store.saveWallStreak(3), true);
  assert.equal(store.saveWallStreak(2), false);
  store.addBest({ defeated: 3, timeMs: 8000 });
  store.mergeCharStats({ が: { seen: 1, miss: 0 } });
  store.clearCharStats();
  assert.equal(store.load().sound, false);
  assert.equal(store.load().best.length, 2);

  store.setSound(true);
  const reopened = createStore({ getItem: (k) => memory.get(k) }).load();
  assert.equal(reopened.sound, true);
  assert.equal(reopened.music, true);
  assert.equal(reopened.wallStreak, 3);
  assert.deepEqual(reopened.daily, saved.daily);
});
