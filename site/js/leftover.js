// 前の問題で打った文字が入力欄の先頭に残ったとき、その部分を今の問題の入力から外す。
// スマホのキーボードは、変換中の文字を次の入力欄にまとめて送り直すことがある。
import { judge } from './judge.js';

function commonPrefixLength(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

function isClean(result) {
  return result.missIndex < 0 && !result.overflow && !result.hasNonKana;
}

export class LeftoverFilter {
  constructor() {
    this.reset();
  }

  reset() {
    // 入力欄の先頭にある、前の問題の残り。
    this.leftover = '';
    // 前の問題を打ち終えたときの入力欄の値。この末尾が、後から入力欄に紛れ込むことがある。
    this.previous = '';
  }

  // 次の問題へ進むとき。current は、次の問題で使う入力欄に今入っている値。
  nextQuestion(finishedValue, current = '') {
    this.previous = finishedValue;
    this.leftover = current;
  }

  // 入力欄から前の問題の残りを消したとき。
  cleared() {
    this.leftover = '';
  }

  // 入力欄の値から、今の問題の入力だけを取り出す。
  extract(reading, raw) {
    let text = raw;
    if (this.leftover) {
      // 残りの部分を消したり書き換えたりしたら、その位置から後ろを今の問題の入力とみなす。
      const n = commonPrefixLength(raw, this.leftover);
      this.leftover = raw.slice(0, n);
      text = raw.slice(n);
    } else if (this.previous && !isClean(judge(reading, raw))) {
      for (let k = Math.min(raw.length, this.previous.length); k > 0; k -= 1) {
        if (this.previous.endsWith(raw.slice(0, k))) {
          this.leftover = raw.slice(0, k);
          text = raw.slice(k);
          break;
        }
      }
    }
    // 今の問題を正しく打ち始めたら、それ以降は前の問題の文字が紛れ込んだとみなさない。
    if (this.previous && text && isClean(judge(reading, text))) this.previous = '';
    return text;
  }
}
