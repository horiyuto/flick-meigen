// 出題、タイマー、ミスの記録、結果の計算。
import { judge } from './judge.js';
import { commonPrefixLength, isSameFlickKey } from './kana.js';

export const WALL = 'wall';
export const DAILY = 'daily';
export const PRACTICE = 'practice';

// 名言の壁が手前まで来るまでの時間。読みが長いほど長くなるが、進んでも速くはならない。
export const WALL_BASE_MS = 6000;
export const WALL_MS_PER_CHAR = 1400;
// モンスターが現れてから壁が動き出すまでの間。
export const WALL_DELAY_MS = 1000;

export function wallLimitMs(reading) {
  return WALL_BASE_MS + reading.length * WALL_MS_PER_CHAR;
}

export function shuffle(items, rng = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function pickRandom(quotes, count, rng = Math.random) {
  return shuffle(quotes, rng).slice(0, count);
}

// 端末の現地日付で固定。日付をまたいでも開始時の組み合わせで採点する。
export function dailyChallenge(quotes, date = new Date()) {
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  let seed = day;
  const questions = pickRandom(quotes, 3, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  return { day, questions };
}

export function missRate({ seen = 0, miss = 0 }) {
  return seen + miss === 0 ? 0 : miss / (seen + miss);
}

export function rankWeakChars(charStats, limit = Infinity) {
  return Object.entries(charStats)
    .map(([char, stat]) => ({ char, seen: stat.seen ?? 0, miss: stat.miss ?? 0, rate: missRate(stat) }))
    .filter((item) => item.miss > 0)
    .sort((a, b) => b.rate - a.rate || b.miss - a.miss || a.char.localeCompare(b.char, 'ja'))
    .slice(0, limit);
}

// 苦手な文字を多く含む名言を優先して選ぶ。毎回同じにならないよう、上位の候補からランダムに選ぶ。
export function pickWeak(quotes, charStats, count, rng = Math.random) {
  const rates = new Map(rankWeakChars(charStats).map((item) => [item.char, item.rate]));
  if (rates.size === 0) return pickRandom(quotes, count, rng);
  const ranked = shuffle(quotes, rng)
    .map((quote) => ({
      quote,
      score: [...new Set(quote.reading)].reduce((sum, ch) => sum + (rates.get(ch) ?? 0), 0),
    }))
    .sort((a, b) => b.score - a.score);
  const withWeak = ranked.filter((item) => item.score > 0).length;
  const pool = ranked.slice(0, Math.max(count, Math.min(withWeak, count * 2)));
  return shuffle(pool, rng).slice(0, count).map((item) => item.quote);
}

export class TypingSession {
  constructor(questions, mode = PRACTICE, { now = 0 } = {}) {
    this.questions = questions;
    this.mode = mode;
    this.index = 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.failed = false;
    this.wallStartedAt = now + WALL_DELAY_MS;
    this.misses = 0;
    this.perfect = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.typedChars = 0;
    this.charStats = {};
    this.missedChars = {};
    this.resetQuestion();
  }

  get current() {
    return this.questions[this.index] ?? null;
  }

  get finished() {
    return this.finishedAt !== null;
  }

  resetQuestion() {
    this.missesAtStart = this.misses;
    this.judgedLength = 0;
    this.maxCorrect = 0;
    this.lastJudge = judge(this.current?.reading ?? '', '');
  }

  stat(ch) {
    this.charStats[ch] ??= { seen: 0, miss: 0 };
    return this.charStats[ch];
  }

  // 今の壁がどこまで迫っているか（0 = 奥、1 = 手前に着いた）。苦手練習には壁がない。
  wallProgress(now) {
    if (this.mode === PRACTICE || !this.current) return 0;
    return Math.min(1, Math.max(0, (now - this.wallStartedAt) / wallLimitMs(this.current.reading)));
  }

  // 壁が手前に着いていたら、そこで終わりにする。終わったときだけ true を返す。
  checkWall(now) {
    if (this.finished || this.wallProgress(now) < 1) return false;
    this.failed = true;
    this.finishedAt = now;
    return true;
  }

  input(rawInput, now, { composing = false, deleting = false } = {}) {
    const quote = this.current;
    if (!quote || this.finished || this.checkWall(now)) {
      return { judge: this.lastJudge, advanced: false, finished: this.finished, hits: 0, missed: false };
    }

    const result = judge(quote.reading, rawInput);
    if (this.startedAt === null && result.typed.length > 0) this.startedAt = now;
    const change = { judge: result, advanced: false, finished: false, hits: 0, missed: false };
    const prev = this.lastJudge;
    if (result.typed === prev.typed) return change;

    // 未確定のかなもその場で判定する。同じ誤字に濁点を付けても別のミスにはしない。
    let firstNew = Math.min(commonPrefixLength(prev.typed, result.typed), this.judgedLength);
    if (prev.wrong && firstNew === prev.typed.length - 1 && isSameFlickKey(prev.wrong, result.typed[firstNew])) {
      firstNew += 1;
    }
    const mistakes = result.mistakes.filter(({ offset }) => offset >= firstNew);
    if (composing && mistakes.some(({ nonKana }) => nonKana)) return { ...change, preview: true };
    // 削除で判定済みの文字が再び末尾の「入力中」に戻っても、数え直さない。
    this.judgedLength = Math.max(firstNew, result.typed.length - result.pending.length);

    // 同じ位置を打ち直しても、正解した文字は1回だけ数える。
    for (let i = this.maxCorrect; i < result.correctCount; i += 1) this.stat(quote.reading[i]).seen += 1;
    if (result.correctCount > this.maxCorrect) {
      const added = result.correctCount - this.maxCorrect;
      if (!deleting) change.hits = added;
      this.typedChars += added;
      this.maxCorrect = result.correctCount;
    }

    if (!deleting && mistakes.length) {
      change.missed = true;
      this.misses += mistakes.length;
      this.streak = 0;
      for (const { index } of mistakes) {
        const ch = quote.reading[index];
        this.stat(ch).miss += 1;
        this.missedChars[ch] = (this.missedChars[ch] ?? 0) + 1;
      }
    }
    this.lastJudge = result;

    if (!result.complete) return change;

    if (this.misses === this.missesAtStart) {
      this.perfect += 1;
      this.streak += 1;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
    }
    this.index += 1;
    this.wallStartedAt = now + WALL_DELAY_MS;
    if (this.index >= this.questions.length) this.finishedAt = now;
    this.resetQuestion();
    return { ...change, advanced: true, finished: this.finished };
  }

  elapsed(now) {
    if (this.startedAt === null) return 0;
    return (this.finishedAt ?? now) - this.startedAt;
  }

  result(now = this.finishedAt) {
    const timeMs = this.elapsed(now);
    const attempts = this.typedChars + this.misses;
    return {
      mode: this.mode,
      defeated: this.index,
      perfect: this.perfect,
      bestStreak: this.bestStreak,
      total: this.questions.length,
      failed: this.failed,
      failedQuote: this.failed ? this.current : null,
      timeMs,
      typedChars: this.typedChars,
      misses: this.misses,
      accuracy: attempts === 0 ? 1 : this.typedChars / attempts,
      charsPerMinute: timeMs > 0 ? (this.typedChars / timeMs) * 60000 : 0,
      missedChars: Object.entries(this.missedChars)
        .map(([char, count]) => ({ char, count }))
        .sort((a, b) => b.count - a.count || a.char.localeCompare(b.char, 'ja')),
      quotes: this.questions.slice(0, this.index),
    };
  }
}
