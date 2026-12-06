// 同じ入力欄を使い続け、打ち終えた問題までの境目を記録する。
// キーボードの変換中の文字列には手を加えず、今の問題の入力だけを取り出す。
import { normalizeInput } from './kana.js';

function commonPrefixLength(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

export class LeftoverFilter {
  constructor() {
    this.reset();
  }

  reset() {
    this.leftover = '';
  }

  nextQuestion(finishedValue) {
    this.leftover = normalizeInput(finishedValue);
  }

  extract(raw) {
    const text = normalizeInput(raw);
    // 戻るキーで前の問題の分まで消した場合は、その分だけ境目も戻す。
    const n = commonPrefixLength(text, this.leftover);
    this.leftover = text.slice(0, n);
    return text.slice(n);
  }
}
