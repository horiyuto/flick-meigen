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
    this.advancedWhileComposing = false;
  }

  nextQuestion(finishedValue, { composing = false } = {}) {
    this.leftover = normalizeInput(finishedValue);
    this.advancedWhileComposing = composing;
  }

  extract(raw, { composing = false } = {}) {
    const text = normalizeInput(raw);
    const n = commonPrefixLength(text, this.leftover);
    if (n !== this.leftover.length && (composing || this.advancedWhileComposing)) {
      // 突破した文を IME が書き換えても、次の問題の入力にはしない。
      if (!composing) {
        this.leftover = text;
        this.advancedWhileComposing = false;
      }
      return '';
    }
    if (!composing) {
      this.leftover = text.slice(0, n);
      this.advancedWhileComposing = false;
    }
    return text.slice(n);
  }
}
