import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TypingSession } from '../site/js/game.js';
import { LeftoverFilter } from '../site/js/leftover.js';

test('previous text re-sent by the keyboard is not counted as input', () => {
  const session = new TypingSession([{ reading: 'がく' }, { reading: 'ゆめ' }]);
  const filter = new LeftoverFilter();
  let now = 1000;
  const type = (raw) => session.input(filter.extract(session.current.reading, raw), (now += 100));

  type('か');
  type('が');
  assert.equal(type('がく').advanced, true);
  filter.nextQuestion('がく');

  type('がくゆ');
  const last = type('がくゆめ');
  assert.equal(last.finished, true);
  assert.equal(session.misses, 0);
});

test('only the tail of the previous text is stripped', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('がく');
  assert.equal(filter.extract('ゆめ', 'くゆ'), 'ゆ');
  assert.equal(filter.leftover, 'く');
  assert.equal(filter.extract('ゆめ', 'くゆめ'), 'ゆめ');
});

test('leftover kept in the same input is skipped even after the user deletes part of it', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('がく', 'がく');
  assert.equal(filter.extract('ゆめ', 'がくゆ'), 'ゆ');
  assert.equal(filter.extract('ゆめ', 'が'), '');
  assert.equal(filter.extract('ゆめ', 'がゆ'), 'ゆ');
  assert.equal(filter.extract('ゆめ', 'ゆ'), 'ゆ');
  assert.equal(filter.leftover, '');
});

test('correct input that matches the previous tail is kept', () => {
  const filter = new LeftoverFilter();
  filter.nextQuestion('がく');
  assert.equal(filter.extract('くも', 'く'), 'く');
  assert.equal(filter.extract('くも', 'くき'), 'くき');
});
