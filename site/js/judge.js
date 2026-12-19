// 入力と読みを比べて、読みの文字ごとの状態を返す。
import { isReadingChar, isSameFlickKey, normalizeInput } from './kana.js';

export const CORRECT = 'correct';
export const PENDING = 'pending';
export const MISS = 'miss';
export const UNTYPED = 'untyped';

export function judge(reading, rawInput) {
  const typed = normalizeInput(rawInput);
  // パソコンのローマ字入力で、かなになる前の英字は入力途中として扱う。
  let pending = typed.match(/[a-z]+$/i)?.[0] ?? '';
  const body = typed.slice(0, typed.length - pending.length);
  const states = new Array(reading.length).fill(UNTYPED);
  const mistakes = [];

  // IME の文字列はそのままに、合ったときだけ読みの位置を進める。
  let offset = 0;
  let correctCount = 0;
  let wrong = '';
  for (const ch of body) {
    if (correctCount === reading.length) break;
    const last = offset + ch.length === typed.length;
    if (ch === reading[correctCount]) {
      states[correctCount] = CORRECT;
      correctCount += 1;
    } else if (last && isSameFlickKey(ch, reading[correctCount])) {
      // 濁点・小さい文字・トグル入力で、末尾はまだ変わるかもしれない。
      pending = ch;
    } else {
      mistakes.push({ offset, index: correctCount, nonKana: !isReadingChar(ch) });
      if (last) wrong = ch;
    }
    offset += ch.length;
  }

  const complete = correctCount === reading.length;
  if (complete) pending = '';
  const pendingIndex = pending ? correctCount : -1;
  const missIndex = wrong ? correctCount : -1;
  if (pendingIndex >= 0) states[pendingIndex] = PENDING;
  if (missIndex >= 0) states[missIndex] = MISS;

  return {
    typed,
    states,
    correctCount,
    mistakes,
    wrong,
    pending,
    missIndex,
    pendingIndex,
    complete,
    hasNonKana: mistakes.some(({ nonKana }) => nonKana),
  };
}
