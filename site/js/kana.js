// かなの正規化と、フリック入力のキー（あかさたな…）の対応表。

const KEY_ROWS = {
  あ: 'あいうえおぁぃぅぇぉゔ',
  か: 'かきくけこがぎぐげご',
  さ: 'さしすせそざじずぜぞ',
  た: 'たちつてとだぢづでどっ',
  な: 'なにぬねの',
  は: 'はひふへほばびぶべぼぱぴぷぺぽ',
  ま: 'まみむめも',
  や: 'やゆよゃゅょ',
  ら: 'らりるれろ',
  わ: 'わをんーゎ',
};

const KEY_OF = new Map();
for (const [key, chars] of Object.entries(KEY_ROWS)) {
  for (const ch of chars) KEY_OF.set(ch, key);
}

// 句読点や記号は入力判定に含めないので、入力から取り除く。
const IGNORED = /[\s、。，．,.!！?？「」『』（）()・…‥〜~"'“”‘’:：;；]/gu;

export function toHiragana(text) {
  return text.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

export function normalizeInput(text) {
  return toHiragana(text.normalize('NFKC')).replace(IGNORED, '');
}

export function commonPrefixLength(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

export function flickKeyOf(ch) {
  return KEY_OF.get(ch) ?? null;
}

// 同じキーの文字は、濁点・小さい文字・トグル入力でまだ変わる途中かもしれない。
export function isSameFlickKey(a, b) {
  const key = flickKeyOf(a);
  return key !== null && key === flickKeyOf(b);
}

export function isReadingChar(ch) {
  return KEY_OF.has(ch);
}
