import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeInput } from '../site/js/kana.js';
import { judge, CORRECT, PENDING, MISS, UNTYPED } from '../site/js/judge.js';

test('normalizes katakana, half-width kana, spaces and punctuation', () => {
  assert.equal(normalizeInput('アリガトウ'), 'ありがとう');
  assert.equal(normalizeInput('ｶﾞﾝﾊﾞﾚ'), 'がんばれ');
  assert.equal(normalizeInput(' てん、は。ひと！ '), 'てんはひと');
  assert.equal(normalizeInput('らーめん'), 'らーめん');
});

test('marks a correct prefix and the rest as untyped', () => {
  const result = judge('しょしん', 'しょ');
  assert.deepEqual(result.states, [CORRECT, CORRECT, UNTYPED, UNTYPED]);
  assert.equal(result.correctCount, 2);
  assert.equal(result.missIndex, -1);
  assert.equal(result.complete, false);
});

test('treats the last char as pending while dakuten or small kana may still change it', () => {
  assert.equal(judge('が', 'か').pendingIndex, 0);
  assert.equal(judge('が', 'か').missIndex, -1);
  assert.equal(judge('ぱ', 'ば').pendingIndex, 0);
  assert.equal(judge('いっぽ', 'いつ').pendingIndex, 1);
  assert.equal(judge('きょう', 'きよ').pendingIndex, 1);
});

test('treats toggle input on the same key as pending', () => {
  assert.equal(judge('う', 'あ').pendingIndex, 0);
  assert.equal(judge('ー', 'わ').pendingIndex, 0);
});

test('counts a wrong key as a miss immediately', () => {
  const result = judge('かき', 'さ');
  assert.equal(result.missIndex, 0);
  assert.deepEqual(result.states, [MISS, UNTYPED]);
});

test('a skipped mistake does not shift the reading or leave later characters red', () => {
  const result = judge('ひかり', 'ひむか');
  assert.equal(result.correctCount, 2);
  assert.equal(result.missIndex, -1);
  assert.equal(result.wrong, '');
  assert.deepEqual(result.states, [CORRECT, CORRECT, UNTYPED]);
  assert.equal(judge('ひかり', 'ひむかみり').complete, true);
});

test('a pending char can become a miss and the next input can be correct in the same step', () => {
  const result = judge('がっこう', 'かがつ');
  assert.deepEqual(result.mistakes.map(({ index }) => index), [0]);
  assert.equal(result.pending, 'つ');
  assert.deepEqual(result.states, [CORRECT, PENDING, UNTYPED, UNTYPED]);
});

test('treats trailing romaji as in progress', () => {
  const result = judge('かき', 'かk');
  assert.deepEqual(result.states, [CORRECT, PENDING]);
  assert.equal(result.missIndex, -1);
  assert.equal(judge('かき', 'kあ').missIndex, 0);
});

test('detects kanji conversion', () => {
  const result = judge('てんは', '天は');
  assert.equal(result.hasNonKana, true);
  assert.equal(result.missIndex, 0);
});

test('completes at the last match, even with punctuation or extra input in the same event', () => {
  assert.equal(judge('せいりょくぜんよう', 'セイリョク、ぜんよう。').complete, true);
  assert.equal(judge('あい', 'あいう').complete, true);
});
