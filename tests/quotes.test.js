import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isReadingChar } from '../site/js/kana.js';
import { QUOTES } from '../site/js/quotes.js';

// 没後70年に満たない人や存命の人（現代の人）かどうか。生没年不詳の古い人物は含まない。
function isModern(quote) {
  return quote.born !== null && (quote.died === null || quote.died > 1955);
}

// 今使う言葉の入力を練習するので、古語・文語・漢文調の言い回しは入れない。
// 代表的な言い回しだけを見る（すべてを見分けられるわけではない）。
const ARCHAIC = /べし|べから|ざれ|ずして|けり|[哉此]|則ち|以て|為[さしすせ]|[せめ]よ。?$|なり。?$/;

test('名言データは日本と海外が50件ずつで、idが重ならない', () => {
  assert.equal(QUOTES.filter((q) => q.region === 'japan').length, 50);
  assert.equal(QUOTES.filter((q) => q.region === 'world').length, 50);
  assert.equal(new Set(QUOTES.map((q) => q.id)).size, QUOTES.length);
});

test('名言は古語・文語・漢文調の言い回しを使わない', () => {
  assert.deepEqual(QUOTES.filter((q) => ARCHAIC.test(q.text)).map((q) => q.id), []);
});

test('名言データには昔の人と現代の人の両方が入っている', () => {
  for (const region of ['japan', 'world']) {
    const quotes = QUOTES.filter((q) => q.region === region);
    assert.ok(quotes.some(isModern), `${region} に現代の人がいない`);
    assert.ok(quotes.some((q) => !isModern(q)), `${region} に昔の人がいない`);
  }
});

for (const quote of QUOTES) {
  test(`名言データ ${quote.id}`, () => {
    for (const key of ['text', 'reading', 'author', 'source', 'note']) {
      assert.ok(typeof quote[key] === 'string' && quote[key].trim(), `${key} がない`);
    }
    const bad = [...quote.reading].filter((ch) => !isReadingChar(ch));
    assert.deepEqual(bad, [], '読みにフリックで打てない文字がある');
    const length = [...quote.reading].length;
    assert.ok(length >= 10 && length <= 40, `読みの長さ ${length}`);
    if (quote.region === 'world') assert.ok(quote.original?.trim(), '海外の名言には原文が必要');
    // 存命の人や生没年不詳の人は lifespan で表す。
    assert.ok(quote.born === null || Number.isInteger(quote.born));
    if (quote.died === null) assert.ok(quote.lifespan, '没年がないときは lifespan が必要');
    else assert.ok(Number.isInteger(quote.died));
    // 現代の人の言葉は短い一文に限り、いつの言葉か分かる出典を付ける。
    if (isModern(quote)) {
      assert.match(quote.source, /\d{4}年/, '現代の人の名言には年の入った出典が必要');
      assert.ok([...quote.text].length <= 45, '現代の人の名言は短い一文にする');
    }
  });
}
