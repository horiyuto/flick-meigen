// 入力と読みを比べて、読みの文字ごとの状態を返す。
import { isReadingChar, isSameFlickKey, normalizeInput } from './kana.js';

export const CORRECT = 'correct';
export const PENDING = 'pending';
export const MISS = 'miss';
export const AFTER_MISS = 'after';
export const UNTYPED = 'untyped';

export function judge(reading, rawInput) {
  const typed = normalizeInput(rawInput);
  // パソコンのローマ字入力で、かなになる前の英字は入力途中として扱う。
  const romaji = typed.match(/[a-z]+$/i)?.[0] ?? '';
  const body = typed.slice(0, typed.length - romaji.length);
  const states = new Array(reading.length).fill(UNTYPED);

  let correctCount = 0;
  while (
    correctCount < body.length &&
    correctCount < reading.length &&
    body[correctCount] === reading[correctCount]
  ) {
    states[correctCount] = CORRECT;
    correctCount += 1;
  }

  let missIndex = -1;
  let pendingIndex = -1;
  if (correctCount === body.length) {
    if (romaji && correctCount < reading.length) pendingIndex = correctCount;
  } else if (correctCount < reading.length) {
    // 最後に打った文字は、濁点・小さい文字・トグル入力でまだ変わるかもしれない。
    const isLastTyped = correctCount === body.length - 1 && !romaji;
    if (isLastTyped && isSameFlickKey(body[correctCount], reading[correctCount])) {
      pendingIndex = correctCount;
    } else {
      missIndex = correctCount;
    }
  }

  if (pendingIndex >= 0) states[pendingIndex] = PENDING;
  if (missIndex >= 0) {
    states[missIndex] = MISS;
    const typedEnd = Math.min(typed.length, reading.length);
    for (let i = missIndex + 1; i < typedEnd; i += 1) states[i] = AFTER_MISS;
  }

  const complete = typed === reading;
  return {
    typed,
    states,
    correctCount,
    missIndex,
    pendingIndex,
    complete,
    overflow: !complete && correctCount === reading.length && typed.length > reading.length,
    hasNonKana: [...body].some((ch) => !isReadingChar(ch)),
  };
}
