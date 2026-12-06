import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isReadingChar } from '../site/js/kana.js';
import { QUOTES } from '../site/js/quotes.js';

test('名言データは日本と海外が20件ずつで、idが重ならない', () => {
  assert.equal(QUOTES.filter((q) => q.region === 'japan').length, 20);
  assert.equal(QUOTES.filter((q) => q.region === 'world').length, 20);
  assert.equal(new Set(QUOTES.map((q) => q.id)).size, QUOTES.length);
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
    // 没後70年以上たっていること（生没年不詳の古い人物は lifespan で表す）。
    if (quote.died === null) assert.ok(quote.lifespan);
    else assert.ok(Number.isInteger(quote.died) && quote.died <= 1955);
  });
}
