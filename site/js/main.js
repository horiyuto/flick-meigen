import { QUOTES } from './quotes.js';
import { PRACTICE, TIME_ATTACK, TypingSession, pickRandom, pickWeak, rankWeakChars } from './game.js';
import { LeftoverFilter } from './leftover.js';
import { BEST_LIMIT, createStore } from './storage.js';

const TIME_ATTACK_COUNT = 10;
const PRACTICE_COUNT = 5;
const WEAK_HIGHLIGHT_COUNT = 10;

const $ = (id) => document.getElementById(id);
const store = createStore();

const screens = {
  home: $('screen-home'),
  play: $('screen-play'),
  result: $('screen-result'),
  weak: $('screen-weak'),
};

const inputs = [$('input-a'), $('input-b')];
let active = inputs[0];
const leftover = new LeftoverFilter();
let composing = false;
let switchingFocus = false;

let session = null;
let lastMode = TIME_ATTACK;
let weakChars = new Set();
let timerId = null;

function show(name) {
  for (const [key, el] of Object.entries(screens)) el.hidden = key !== name;
  document.body.classList.toggle('playing', name === 'play');
  if (name !== 'play') window.scrollTo(0, 0);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatYear(year) {
  return year < 0 ? `前${-year}` : String(year);
}

function lifespan(quote) {
  return quote.lifespan ?? `${formatYear(quote.born)}–${formatYear(quote.died)}`;
}

function formatSeconds(ms) {
  return `${(ms / 1000).toFixed(1)}秒`;
}

function formatPercent(ratio) {
  return `${(ratio * 100).toFixed(1)}%`;
}

// ---- ホーム ----

function renderHome() {
  const { best } = store.load();
  const list = $('best-list');
  list.replaceChildren(
    ...best.map((record) => {
      const date = new Date(record.date);
      const day = Number.isNaN(date.getTime()) ? '' : ` ・ ${date.getMonth() + 1}/${date.getDate()}`;
      return el('li', '', `${formatSeconds(record.timeMs)} ・ 正確さ ${formatPercent(record.accuracy)}${day}`);
    }),
  );
  $('best-empty').hidden = best.length > 0;
}

// ---- プレイ ----

function setActive(input) {
  active = input;
  for (const item of inputs) {
    const on = item === input;
    item.classList.toggle('is-active', on);
    item.tabIndex = on ? 0 : -1;
  }
}

function startSession(mode) {
  lastMode = mode;
  const { charStats } = store.load();
  const questions =
    mode === PRACTICE ? pickWeak(QUOTES, charStats, PRACTICE_COUNT) : pickRandom(QUOTES, TIME_ATTACK_COUNT);
  weakChars =
    mode === PRACTICE ? new Set(rankWeakChars(charStats, WEAK_HIGHLIGHT_COUNT).map((item) => item.char)) : new Set();
  session = new TypingSession(questions, mode);

  for (const input of inputs) input.value = '';
  leftover.reset();
  composing = false;
  setActive(inputs[0]);
  $('play-mode').textContent = mode === PRACTICE ? '苦手練習' : 'タイムアタック';
  show('play');
  syncViewport();
  renderQuestion();
  // iOS ではタップの処理の中で同期的にフォーカスしないとキーボードが出ない。
  active.focus({ preventScroll: true });
  startTimer();
}

function renderQuestion() {
  const quote = session.current;
  $('play-progress').textContent = `${session.index + 1} / ${session.questions.length}`;
  $('play-author').textContent = `${quote.author}（${lifespan(quote)}）`;
  $('play-text').textContent = quote.text;
  renderJudge(session.lastJudge);
}

function renderJudge(result) {
  const { reading } = session.current;
  const nextIndex = result.missIndex < 0 && result.pendingIndex < 0 ? result.correctCount : -1;
  $('play-reading').replaceChildren(
    ...[...reading].map((ch, i) => {
      const classes = [result.states[i]];
      if (i === nextIndex) classes.push('next');
      if (weakChars.has(ch)) classes.push('weak');
      return el('span', classes.join(' '), ch);
    }),
  );

  const typed = $('play-typed');
  const good = result.typed.slice(0, result.correctCount);
  const rest = result.typed.slice(result.correctCount);
  const wrong = result.missIndex >= 0 || result.overflow || result.hasNonKana;
  typed.replaceChildren(document.createTextNode(good), el('span', wrong ? 'wrong' : '', rest));

  let hint = '';
  if (result.hasNonKana) hint = 'ひらがなのまま入力してね（漢字やローマ字に変換しない）';
  else if (result.missIndex >= 0) hint = '赤い文字から後ろを消して、打ち直してね';
  else if (result.overflow) hint = '余分な文字を消してね';
  setHint(hint);
  $('play-miss').textContent = `ミス ${session.misses}`;
}

function setHint(text, kind = '') {
  const hint = $('play-hint');
  hint.textContent = text;
  hint.className = `hint ${kind}`.trim();
}

function handleInput(event) {
  if (!session || session.finished) return;
  const busy = composing || Boolean(event.isComposing);
  const text = leftover.extract(session.current.reading, active.value);
  // 変換中に値を書き換えると入力が乱れるため、前の問題の残りは変換していないときだけ入力欄から消す。
  if (leftover.leftover && !busy && event.type === 'input') {
    active.value = text;
    leftover.cleared();
  }
  const { judge, advanced, finished } = session.input(text, performance.now());
  if (finished) finishSession();
  else if (advanced) nextQuestion(busy);
  else renderJudge(judge);
}

// 変換途中の値を消すと iOS で入力が乱れることがあるため、もう一方の入力欄にフォーカスを移して次の問題へ進む。
// キーボードが変換中の文字を新しい入力欄に送り直しても、LeftoverFilter が今の問題の入力から外す。
function nextQuestion(busy) {
  const finishedValue = active.value;
  const next = inputs.find((input) => input !== active);
  next.value = '';
  switchingFocus = true;
  next.focus({ preventScroll: true });
  switchingFocus = false;
  if (document.activeElement === next) {
    setActive(next);
    composing = false;
    leftover.nextQuestion(finishedValue, next.value);
  } else if (busy) {
    leftover.nextQuestion(finishedValue, finishedValue);
  } else {
    active.value = '';
    leftover.nextQuestion(finishedValue);
  }
  renderQuestion();
}

function startTimer() {
  stopTimer();
  updateTime();
  timerId = setInterval(updateTime, 100);
}

function stopTimer() {
  if (timerId !== null) clearInterval(timerId);
  timerId = null;
}

function updateTime() {
  if (session) $('play-time').textContent = formatSeconds(session.elapsed(performance.now()));
}

function leavePlay() {
  stopTimer();
  switchingFocus = true;
  active.blur();
  switchingFocus = false;
  for (const input of inputs) input.value = '';
  leftover.reset();
}

function quitSession() {
  if (session && session.startedAt !== null) store.mergeCharStats(session.charStats);
  session = null;
  leavePlay();
  renderHome();
  show('home');
}

function finishSession() {
  const result = session.result();
  store.mergeCharStats(session.charStats);
  let rank = -1;
  if (session.mode === TIME_ATTACK) {
    rank = store.addBest({
      timeMs: result.timeMs,
      accuracy: result.accuracy,
      charsPerMinute: result.charsPerMinute,
      misses: result.misses,
      date: new Date().toISOString(),
    });
  }
  session = null;
  leavePlay();
  renderResult(result, rank);
  show('result');
}

// ---- 結果 ----

function renderResult(result, rank) {
  const isTimeAttack = result.mode === TIME_ATTACK;
  $('result-title').textContent = isTimeAttack ? 'タイムアタックの結果' : '苦手練習の結果';
  let rankText = '';
  if (isTimeAttack && rank === 0) rankText = '新記録！ベスト1です';
  else if (isTimeAttack && rank > 0) rankText = `ベスト${BEST_LIMIT}に入りました（${rank + 1}位）`;
  $('result-rank').textContent = rankText;
  $('result-time').textContent = formatSeconds(result.timeMs);
  $('result-accuracy').textContent = formatPercent(result.accuracy);
  $('result-cpm').textContent = `${Math.round(result.charsPerMinute)}文字`;
  $('result-misses').textContent = `${result.misses}回`;
  $('btn-retry').textContent = isTimeAttack ? 'もう一度タイムアタック' : 'もう一度練習';

  const missed = $('result-missed');
  if (result.missedChars.length === 0) missed.replaceChildren(el('span', '', 'ミスなし！すばらしい！'));
  else missed.replaceChildren(...result.missedChars.map(({ char, count }) => el('span', 'chip', `${char} ×${count}`)));

  $('result-quotes').replaceChildren(
    ...result.quotes.map((quote) => {
      const li = el('li');
      li.append(el('p', 'q-text', quote.text));
      li.append(el('p', 'q-meta', `${quote.author}（${lifespan(quote)}）／${quote.source}`));
      if (quote.original) li.append(el('p', 'q-original', `原文：${quote.original}`));
      li.append(el('p', 'q-note', quote.note));
      return li;
    }),
  );
}

// ---- 苦手な文字 ----

function renderWeak() {
  const ranked = rankWeakChars(store.load().charStats, 30);
  $('weak-body').replaceChildren(
    ...ranked.map(({ char, seen, miss, rate }) => {
      const tr = el('tr');
      tr.append(el('td', '', char), el('td', '', String(miss)), el('td', '', String(seen)), el('td', '', formatPercent(rate)));
      return tr;
    }),
  );
  $('weak-table').hidden = ranked.length === 0;
  $('weak-empty').hidden = ranked.length > 0;
}

function showWeak() {
  renderWeak();
  show('weak');
}

function goHome() {
  renderHome();
  show('home');
}

// ---- 画面の高さ（キーボード表示中は見えている範囲に合わせる） ----

function syncViewport() {
  const viewport = window.visualViewport;
  const height = viewport ? viewport.height : window.innerHeight;
  const top = viewport ? viewport.offsetTop : 0;
  document.documentElement.style.setProperty('--vvh', `${height}px`);
  document.documentElement.style.setProperty('--vvtop', `${top}px`);
  document.body.classList.toggle('compact', height < 460);
}

// ---- イベント ----

for (const input of inputs) {
  input.addEventListener('compositionstart', (event) => {
    if (event.target === active) composing = true;
  });
  input.addEventListener('compositionend', (event) => {
    if (event.target !== active) return;
    composing = false;
    handleInput(event);
  });
  input.addEventListener('input', (event) => {
    if (event.target === active) handleInput(event);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
  });
  input.addEventListener('blur', (event) => {
    if (event.target === active && !switchingFocus && session) setHint('画面をタップすると入力を再開できます', 'info');
  });
  input.addEventListener('focus', (event) => {
    if (event.target === active && session) renderJudge(session.lastJudge);
  });
}

$('btn-time-attack').addEventListener('click', () => startSession(TIME_ATTACK));
$('btn-practice').addEventListener('click', () => startSession(PRACTICE));
$('btn-weak').addEventListener('click', showWeak);
$('btn-quit').addEventListener('click', quitSession);
$('btn-retry').addEventListener('click', () => startSession(lastMode));
$('btn-result-practice').addEventListener('click', () => startSession(PRACTICE));
$('btn-result-home').addEventListener('click', goHome);
$('btn-weak-practice').addEventListener('click', () => startSession(PRACTICE));
$('btn-weak-home').addEventListener('click', goHome);
$('btn-weak-clear').addEventListener('click', () => {
  if (window.confirm('苦手な文字の記録を消しますか？（ベスト記録は消えません）')) {
    store.clearCharStats();
    renderWeak();
  }
});

window.visualViewport?.addEventListener('resize', syncViewport);
window.visualViewport?.addEventListener('scroll', syncViewport);
window.addEventListener('resize', syncViewport);

syncViewport();
renderHome();
