import { QUOTES } from './quotes.js';
import { PRACTICE, WALL, TypingSession, pickRandom, pickWeak, rankWeakChars, shuffle } from './game.js';
import { LeftoverFilter } from './leftover.js';
import { MONSTERS } from './monsters.js';
import { shardPolygons } from './shatter.js';
import { SoundPlayer, TYPE, inputCue } from './sound.js';
import { BEST_LIMIT, createStore } from './storage.js';

const WALL_COUNT = 10;
const PRACTICE_COUNT = 5;
const WEAK_HIGHLIGHT_COUNT = 10;

// styles.css の .stage の perspective と同じ値にする。
const STAGE_PERSPECTIVE = 450;
// 壁が最初に見える大きさ（手前に着いたときを 1 とする）。
const WALL_FAR_SCALE = 0.4;
const DANGER_PROGRESS = 0.8;
const MONSTER_SWAP_MS = 600;
const SHATTER_MS = 900;
const END_PAUSE_MS = 1400;

const $ = (id) => document.getElementById(id);
const store = createStore();
const sound = new SoundPlayer({ enabled: store.load().sound, onStatus: renderSound });

const screens = {
  home: $('screen-home'),
  play: $('screen-play'),
  result: $('screen-result'),
  weak: $('screen-weak'),
};

const input = $('typing-input');
const stage = $('stage');
const wall = $('wall');
const shatter = $('shatter');
const monsterEl = $('monster');
const leftover = new LeftoverFilter();

let session = null;
let lastMode = WALL;
let weakChars = new Set();
let monsterOrder = MONSTERS;
let frameId = null;
let shownTime = '';
const timers = new Set();

function show(name) {
  for (const [key, node] of Object.entries(screens)) node.hidden = key !== name;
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

function later(fn, ms) {
  const id = setTimeout(() => {
    timers.delete(id);
    fn();
  }, ms);
  timers.add(id);
}

function clearLater() {
  for (const id of timers) clearTimeout(id);
  timers.clear();
}

// アニメーションを最初からやり直す。
function restartClass(node, className, remove = []) {
  node.classList.remove(className, ...remove);
  void node.offsetWidth;
  node.classList.add(className);
}

// ---- ホーム ----

function defeatedLabel(record) {
  const total = record.total ?? WALL_COUNT;
  return record.defeated >= total ? `全${total}体撃破` : `${record.defeated}体撃破`;
}

function renderHome() {
  const { best } = store.load();
  $('best-list').replaceChildren(
    ...best.map((record) => {
      const date = new Date(record.date);
      const day = Number.isNaN(date.getTime()) ? '' : ` ・ ${date.getMonth() + 1}/${date.getDate()}`;
      return el(
        'li',
        '',
        `${defeatedLabel(record)} ・ ${formatSeconds(record.timeMs)} ・ 正確さ ${formatPercent(record.accuracy)}${day}`,
      );
    }),
  );
  $('best-empty').hidden = best.length > 0;
}

function renderSound() {
  const unsupported = sound.status === 'unsupported';
  const button = $('btn-sound');
  button.disabled = unsupported;
  button.setAttribute('aria-checked', String(sound.enabled && !unsupported));
  $('sound-state').textContent = unsupported ? '使えません' : sound.enabled ? 'オン' : 'オフ';
  let note = '';
  if (unsupported) note = 'このブラウザでは効果音を鳴らせません。ゲームはそのまま遊べます。';
  else if (sound.enabled && sound.status === 'error') note = '効果音を鳴らせませんでした。ゲームはそのまま遊べます。';
  const noteEl = $('sound-note');
  noteEl.textContent = note;
  noteEl.hidden = !note;
}

function toggleSound() {
  const on = !sound.enabled;
  sound.setEnabled(on);
  store.setSound(on);
  // オンにしたら、鳴ることが分かるように入力音を1回鳴らす。
  if (on) sound.unlock().then(() => sound.play(TYPE));
  renderSound();
}

// ---- プレイ ----

function startSession(mode) {
  clearLater();
  // スマホは操作の中でしか音を始められないので、開始のタップで準備する。
  sound.unlock();
  lastMode = mode;
  const { charStats } = store.load();
  const questions = mode === PRACTICE ? pickWeak(QUOTES, charStats, PRACTICE_COUNT) : pickRandom(QUOTES, WALL_COUNT);
  weakChars =
    mode === PRACTICE ? new Set(rankWeakChars(charStats, WEAK_HIGHLIGHT_COUNT).map((item) => item.char)) : new Set();
  monsterOrder = shuffle(MONSTERS);
  session = new TypingSession(questions, mode, { now: performance.now() });

  input.value = '';
  leftover.reset();
  shownTime = '';
  $('play-mode').textContent = mode === PRACTICE ? '苦手練習' : '名言の壁';
  screens.play.classList.toggle('wall-mode', mode === WALL);
  resetStage();
  show('play');
  syncViewport();
  renderQuestion();
  if (mode === WALL) summonMonster();
  // iOS ではタップの処理の中で同期的にフォーカスしないとキーボードが出ない。
  input.focus({ preventScroll: true });
  startLoop();
}

function resetStage() {
  stage.classList.remove('crashed', 'cleared');
  wall.style.transition = '';
  wall.classList.add('waiting');
  wall.classList.remove('danger');
  shatter.replaceChildren();
  $('stage-message').className = 'stage-message';
}

function renderQuestion() {
  const quote = session.current;
  $('play-progress').textContent = `${session.index + 1} / ${session.questions.length}`;
  $('play-author').textContent = `${quote.author}（${lifespan(quote)}）`;
  $('play-text').textContent = quote.text;
  $('wall-text').textContent = quote.text;
  $('wall-author').textContent = `― ${quote.author}`;
  renderJudge(session.lastJudge);
  if (session.mode === WALL) renderWall(performance.now());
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

function showMessage(text, kind = '') {
  const node = $('stage-message');
  node.textContent = text;
  node.className = 'stage-message';
  void node.offsetWidth;
  node.className = `stage-message show ${kind}`.trim();
}

// ---- 名言の壁とモンスター ----

function summonMonster() {
  const monster = monsterOrder[session.index % monsterOrder.length];
  monsterEl.innerHTML = monster.svg;
  monsterEl.setAttribute('aria-label', monster.name);
  restartClass(monsterEl, 'appear', ['defeated']);
  showMessage(`${monster.name}が名言を放ってきた！`, 'small');
}

// 遠くの壁を奥に置き、CSS の perspective で手前に迫ってくるように見せる。
function renderWall(now) {
  const progress = session.wallProgress(now);
  const scale = WALL_FAR_SCALE + (1 - WALL_FAR_SCALE) * progress;
  const z = STAGE_PERSPECTIVE * (1 - 1 / scale);
  wall.style.transform = `translateZ(${z.toFixed(1)}px)`;
  wall.classList.toggle('waiting', now < session.wallStartedAt);
  wall.classList.toggle('danger', progress >= DANGER_PROGRESS);
}

function breakWall() {
  shatter.style.height = `${wall.offsetHeight}px`;
  shatter.style.transform = wall.style.transform;
  const pieces = shardPolygons().map(({ points, cx, cy }) => {
    const piece = wall.cloneNode(true);
    piece.removeAttribute('id');
    for (const node of piece.querySelectorAll('[id]')) node.removeAttribute('id');
    piece.className = 'wall shard';
    piece.style.transform = '';
    piece.style.clipPath = `polygon(${points.map(([x, y]) => `${x.toFixed(1)}% ${y.toFixed(1)}%`).join(', ')})`;
    piece.style.transformOrigin = `${cx.toFixed(1)}% ${cy.toFixed(1)}%`;
    piece.style.setProperty('--dx', `${((cx - 50) * (2 + Math.random() * 2)).toFixed(0)}px`);
    piece.style.setProperty('--dy', `${((cy - 50) * (1.5 + Math.random()) + 60 + Math.random() * 60).toFixed(0)}px`);
    piece.style.setProperty('--rot', `${((Math.random() - 0.5) * 140).toFixed(0)}deg`);
    return piece;
  });
  shatter.replaceChildren(...pieces);
  wall.classList.add('waiting');
  wall.classList.remove('danger');
  restartClass(monsterEl, 'defeated', ['appear']);
  showMessage('撃破！');
  later(() => shatter.replaceChildren(), SHATTER_MS);
}

function crash() {
  stopLoop();
  updateTime(performance.now());
  wall.classList.remove('waiting');
  wall.style.transition = 'transform 0.25s ease-in';
  wall.style.transform = `translateZ(${STAGE_PERSPECTIVE * 0.25}px)`;
  stage.classList.add('crashed');
  showMessage('壁に追いつかれた！', 'stay');
  later(finishSession, END_PAUSE_MS);
}

function clearAll() {
  stopLoop();
  updateTime(performance.now());
  stage.classList.add('cleared');
  showMessage(`全${session.questions.length}体 撃破！`, 'stay');
  later(finishSession, END_PAUSE_MS);
}

// ---- 入力 ----

function handleInput(event) {
  if (!session || session.finished) return;
  const text = leftover.extract(input.value);
  const prevJudge = session.lastJudge;
  const prevMisses = session.misses;
  const { judge, advanced, finished } = session.input(text, performance.now());
  if (session.failed) {
    crash();
    return;
  }
  sound.play(inputCue(prevJudge, judge, {
    advanced,
    newMiss: session.misses > prevMisses,
    inputType: event.inputType,
  }));
  if (advanced && session.mode === WALL) breakWall();
  if (finished) {
    if (session.mode === WALL) clearAll();
    else finishSession();
  } else if (advanced) {
    nextQuestion();
  } else {
    renderJudge(judge);
  }
}

function nextQuestion() {
  leftover.nextQuestion(input.value);
  renderQuestion();
  if (session.mode === WALL) later(summonMonster, MONSTER_SWAP_MS);
}

function moveCaretToEnd() {
  input.setSelectionRange(input.value.length, input.value.length);
}

function tick() {
  frameId = requestAnimationFrame(tick);
  const now = performance.now();
  updateTime(now);
  if (session?.mode === WALL && !session.finished) {
    if (session.checkWall(now)) crash();
    else renderWall(now);
  }
}

function startLoop() {
  stopLoop();
  tick();
}

function stopLoop() {
  if (frameId !== null) cancelAnimationFrame(frameId);
  frameId = null;
}

function updateTime(now) {
  if (!session) return;
  const text = formatSeconds(session.elapsed(now));
  if (text === shownTime) return;
  shownTime = text;
  $('play-time').textContent = text;
}

function leavePlay() {
  stopLoop();
  clearLater();
  input.blur();
  input.value = '';
  leftover.reset();
}

function quitSession() {
  // 壁に追いつかれた後やクリアの後なら、そのまま結果を見せる。
  if (session?.finished) {
    finishSession();
    return;
  }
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
  if (session.mode === WALL && result.defeated > 0) {
    rank = store.addBest({
      defeated: result.defeated,
      total: result.total,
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

function quoteItem(quote, escaped = false) {
  const li = el('li', escaped ? 'escaped' : '');
  if (escaped) li.append(el('p', 'q-tag', '打ち破れなかった名言'));
  li.append(el('p', 'q-text', quote.text));
  li.append(el('p', 'q-meta', `${quote.author}（${lifespan(quote)}）／${quote.source}`));
  if (quote.original) li.append(el('p', 'q-original', `原文：${quote.original}`));
  li.append(el('p', 'q-note', quote.note));
  return li;
}

function renderResult(result, rank) {
  const isWall = result.mode === WALL;
  $('result-title').textContent = isWall ? '名言の壁の結果' : '苦手練習の結果';
  let rankText = '';
  if (isWall && rank === 0) rankText = '新記録！ベスト1です';
  else if (isWall && rank > 0) rankText = `ベスト${BEST_LIMIT}に入りました（${rank + 1}位）`;
  $('result-rank').textContent = rankText;

  let summary = '';
  if (isWall && result.failed) summary = `${result.defeated + 1}体目の壁に追いつかれました`;
  else if (isWall) summary = `全${result.total}体を撃破！クリアです`;
  $('result-summary').textContent = summary;
  $('stat-defeated').hidden = !isWall;
  $('result-defeated').textContent = `${result.defeated} / ${result.total}体`;

  $('result-time').textContent = formatSeconds(result.timeMs);
  $('result-accuracy').textContent = formatPercent(result.accuracy);
  $('result-cpm').textContent = `${Math.round(result.charsPerMinute)}文字`;
  $('result-misses').textContent = `${result.misses}回`;
  $('btn-retry').textContent = isWall ? 'もう一度挑む' : 'もう一度練習';

  const missed = $('result-missed');
  if (result.missedChars.length === 0) missed.replaceChildren(el('span', '', 'ミスなし！すばらしい！'));
  else missed.replaceChildren(...result.missedChars.map(({ char, count }) => el('span', 'chip', `${char} ×${count}`)));

  const items = result.quotes.map((quote) => quoteItem(quote));
  if (result.failedQuote) items.push(quoteItem(result.failedQuote, true));
  $('result-quotes').replaceChildren(...items);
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

input.addEventListener('compositionend', handleInput);
input.addEventListener('input', handleInput);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
});
input.addEventListener('blur', () => {
  if (session && !session.finished) setHint('画面をタップすると入力を再開できます', 'info');
});
input.addEventListener('focus', () => {
  moveCaretToEnd();
  if (session && !session.finished) renderJudge(session.lastJudge);
});
input.addEventListener('click', () => {
  moveCaretToEnd();
  // 電話などで音が止まった後も、画面をタップすれば鳴らせるようにする。
  sound.unlock();
});

$('btn-sound').addEventListener('click', toggleSound);
$('btn-wall').addEventListener('click', () => startSession(WALL));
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
renderSound();
