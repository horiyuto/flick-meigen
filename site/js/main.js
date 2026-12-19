import { QUOTES } from './quotes.js';
import { DAILY, PRACTICE, WALL, TypingSession, dailyChallenge, pickRandom, pickWeak, rankWeakChars, shuffle, wallLimitMs } from './game.js';
import { LeftoverFilter } from './leftover.js';
import { MONSTERS } from './monsters.js';
import { shardPolygons } from './shatter.js';
import { BGM_TRACK, SoundPlayer, TIMEOUT, TYPE, inputCues } from './sound.js';
import { BEST_LIMIT, createStore } from './storage.js';

const WALL_COUNT = 10;
const FIRST_STREAK_GOAL = 2;
const PRACTICE_COUNT = 5;
const WEAK_HIGHLIGHT_COUNT = 10;

// styles.css の .stage の perspective と同じ値にする。
const STAGE_PERSPECTIVE = 450;
// 壁が最初に見える大きさ（手前に着いたときを 1 とする）。
const WALL_FAR_SCALE = 0.7;
const DANGER_PROGRESS = 0.8;
const SHOT_GAP_MS = 45;
const MONSTER_SWAP_MS = 600;
const SHATTER_MS = 900;
const END_PAUSE_MS = 1400;

const $ = (id) => document.getElementById(id);
const store = createStore();
const settings = store.load();
const sound = new SoundPlayer({
  enabled: settings.sound,
  musicEnabled: settings.music,
  onStatus: renderSound,
  track: BGM_TRACK,
});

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
const shots = $('shots');
const monsterEl = $('monster');
const leftover = new LeftoverFilter();

let session = null;
let lastMode = WALL;
let challengeDay;
let weakChars = new Set();
let monsterOrder = MONSTERS;
let frameId = null;
let shownTime = '';
let composing = false;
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

function stars(count) {
  return '★'.repeat(count) + '☆'.repeat(3 - count);
}

function renderHome() {
  const { best, daily, wallStreak } = store.load();
  const count = daily?.day === dailyChallenge(QUOTES).day ? daily.stars : 0;
  $('daily-stars').textContent = stars(count);
  $('daily-stars').setAttribute('aria-label', `今日の最高記録は星${count}個`);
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
  const goal = Math.max(FIRST_STREAK_GOAL, wallStreak + 1);
  $('best-streak').textContent = wallStreak >= WALL_COUNT
    ? `ノーミス連続 ${wallStreak}問（全問達成！）`
    : `ノーミス連続 ${wallStreak}問 ・ 次の目標 ${goal}問`;
}

function renderSound() {
  const unsupported = sound.status === 'unsupported';
  for (const [id, enabled] of [['sound', sound.enabled], ['music', sound.musicEnabled]]) {
    const button = $(`btn-${id}`);
    button.disabled = unsupported;
    button.setAttribute('aria-checked', String(enabled && !unsupported));
    $(`${id}-state`).textContent = enabled && !unsupported ? 'オン' : 'オフ';
  }
  let note = '';
  if (unsupported) note = 'このブラウザでは音を鳴らせません。ゲームはそのまま遊べます。';
  else if ((sound.enabled || sound.musicEnabled) && sound.status === 'error') {
    note = '音を鳴らせませんでした。ゲームはそのまま遊べます。';
  }
  const noteEl = $('sound-note');
  noteEl.textContent = note;
  noteEl.hidden = !note;
}

function toggleSound() {
  const on = !sound.enabled;
  sound.setEnabled(on);
  store.setSound(on);
  renderSound();
}

function toggleMusic() {
  const on = !sound.musicEnabled;
  sound.setMusicEnabled(on);
  store.setMusic(on);
  renderSound();
}

// ---- プレイ ----

function startSession(mode) {
  clearLater();
  sound.reset();
  // スマホは操作の中でしか音を始められないので、開始のタップで準備する。
  if (mode !== PRACTICE || sound.enabled) sound.unlock();
  lastMode = mode;
  const { charStats } = store.load();
  let questions;
  if (mode === DAILY) {
    const challenge = dailyChallenge(QUOTES);
    challengeDay = challenge.day;
    questions = challenge.questions;
  } else {
    questions = mode === PRACTICE ? pickWeak(QUOTES, charStats, PRACTICE_COUNT) : pickRandom(QUOTES, WALL_COUNT);
  }
  weakChars =
    mode === PRACTICE ? new Set(rankWeakChars(charStats, WEAK_HIGHLIGHT_COUNT).map((item) => item.char)) : new Set();
  monsterOrder = shuffle(MONSTERS);
  session = new TypingSession(questions, mode, { now: performance.now() });

  input.value = '';
  leftover.reset();
  composing = false;
  shownTime = '';
  $('play-mode').textContent = mode === DAILY ? '今日の3問' : mode === PRACTICE ? '苦手練習' : '名言の壁';
  $('play-streak').hidden = mode !== WALL;
  screens.play.classList.toggle('wall-mode', mode !== PRACTICE);
  resetStage();
  show('play');
  syncViewport();
  renderQuestion();
  if (mode !== PRACTICE) summonMonster();
  // iOS ではタップの処理の中で同期的にフォーカスしないとキーボードが出ない。
  input.focus({ preventScroll: true });
  startLoop();
}

function resetStage() {
  stage.classList.remove('crashed', 'cleared');
  $('stage-message').textContent = '';
  wall.style.transition = '';
  wall.classList.add('waiting');
  wall.classList.remove('danger');
  shatter.replaceChildren();
  shots.replaceChildren();
  $('stage-message').className = 'stage-message';
}

function renderQuestion() {
  const quote = session.current;
  $('play-progress').textContent = `${session.index + 1} / ${session.questions.length}`;
  $('play-author').textContent = `${quote.author}（${lifespan(quote)}）`;
  $('play-text').textContent = quote.text;
  $('wall-text').textContent = quote.text;
  $('wall-author').textContent = `― ${quote.author}`;
  $('play-reading').replaceChildren(...[...quote.reading].map((ch) => el('span', '', ch)));
  renderJudge(session.lastJudge);
  if (session.mode !== PRACTICE) renderWall(performance.now());
}

function renderJudge(result, { reading } = session.current, preview = false) {
  const { correctCount, states } = preview ? session.lastJudge : result;
  const next = reading[correctCount];
  $('char-progress').textContent = `${correctCount} / ${reading.length} 文字`;
  $('play-next').hidden = !next;
  $('next-kana').textContent = next ?? '';
  const chars = $('play-reading').children;
  for (let i = 0; i < reading.length; i += 1) {
    const classes = [states[i]];
    if (i === correctCount) classes.push('next');
    if (weakChars.has(reading[i])) classes.push('weak');
    const name = classes.join(' ');
    if (chars[i].className !== name) chars[i].className = name;
  }

  const pending = preview ? result.typed : result.pending;
  const wrong = !preview && result.wrong;
  const state = pending ? 'pending' : wrong ? 'miss' : correctCount ? 'correct' : 'empty';
  $('typed-line').className = `typed-line ${state}`;
  $('input-status').textContent = { pending: '入力中', miss: '× ミス', correct: '✓ 正解', empty: '入力' }[state];
  const typed = $('play-typed');
  typed.textContent = preview ? '' : reading.slice(0, correctCount);
  if (wrong || pending) typed.append(el('span', wrong ? 'wrong' : 'pending', wrong || pending));

  let hint = '';
  if (preview) hint = '変換中：ひらがなのまま入力してね';
  else if (wrong && result.mistakes.at(-1).nonKana) hint = `消さずに「${next}」をひらがなで入力`;
  else if (wrong) hint = `消さずに「${next}」をそのまま打とう！`;
  else if (pending) hint = `「${next}」に変えるか、続けて「${next}」を入力`;
  else if (!correctCount) hint = '間違えても消さずに続けてOK';
  setHint(hint, wrong ? '' : 'info');
  $('play-miss').textContent = `ミス ${session.misses}`;
  if (session.mode === WALL) {
    $('play-streak').textContent = `ノーミス ${session.streak}連続`;
    $('play-streak').classList.toggle('on-streak', session.streak >= FIRST_STREAK_GOAL);
  }
}

function setHint(text, kind = '') {
  const hint = $('play-hint');
  if (hint.textContent !== text) hint.textContent = text;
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
  const seconds = Math.ceil((1 - progress) * wallLimitMs(session.current.reading) / 1000);
  if ($('remaining').textContent !== String(seconds)) $('remaining').textContent = seconds;
  $('gauge').style.transform = `scaleX(${1 - progress})`;
  stage.classList.toggle('urgent', progress >= DANGER_PROGRESS);
  const scale = WALL_FAR_SCALE + (1 - WALL_FAR_SCALE) * progress;
  const z = STAGE_PERSPECTIVE * (1 - 1 / scale);
  wall.style.transform = `translateZ(${z.toFixed(1)}px)`;
  wall.classList.toggle('waiting', now < session.wallStartedAt);
  wall.classList.toggle('danger', progress >= DANGER_PROGRESS);
  return progress;
}

function fireShots(cues) {
  // 遠近変換後の壁の上端を狙う。壁が出る前はモンスターに直接当てる。
  const waiting = wall.classList.contains('waiting');
  const target = (waiting ? monsterEl : wall).getBoundingClientRect();
  const area = shots.getBoundingClientRect();
  const dy = area.bottom - target.top - (waiting ? target.height * 0.55 : 0);
  const beams = [];
  cues.forEach((cue, i) => {
    if (cue !== TYPE) return;
    const x = target.left + target.width * (waiting ? 0.5 : 0.22 + Math.random() * 0.56);
    const dx = x - (area.left + area.width / 2);
    const shot = el('div', 'shot');
    shot.style.height = `${Math.hypot(dx, dy)}px`;
    shot.style.transform = `rotate(${Math.atan2(dx, dy)}rad)`;
    shot.style.setProperty('--delay', `${i * SHOT_GAP_MS}ms`);
    shot.append(el('span', 'impact'));
    beams.push(shot);
  });
  shots.replaceChildren(...beams);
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
  const suffix = session.mode === DAILY ? ` ${stars(session.perfect)}`
    : session.streak >= FIRST_STREAK_GOAL ? ` ${session.streak}連続！` : '';
  showMessage(`撃破！${suffix}`);
  later(() => shatter.replaceChildren(), SHATTER_MS);
}

function crash() {
  stopLoop();
  sound.stopMusic();
  sound.play(TIMEOUT);
  clearLater();
  renderWall(performance.now());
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
  showMessage(session.mode === DAILY ? `クリア！ ${stars(session.perfect)}` : `全${session.questions.length}体 撃破！`, 'stay');
  later(finishSession, END_PAUSE_MS);
}

// ---- 入力 ----

function handleInput(event) {
  if (!session || session.finished) return;
  const isComposing = event.type !== 'compositionend'
    && (composing || event.isComposing || event.inputType === 'insertCompositionText');
  const deleting = event.inputType?.startsWith('delete') ?? false;
  const options = { composing: isComposing, deleting };
  const text = leftover.extract(input.value, options);
  const question = session.current;
  const change = session.input(text, performance.now(), options);
  if (session.failed) {
    crash();
    return;
  }
  const { judge, advanced, finished, preview } = change;
  const wallMode = session.mode !== PRACTICE;
  const cues = inputCues(change, wallMode);
  if (finished) sound.stopMusic();
  cues.forEach((cue, i) => sound.play(cue, session.streak, i * SHOT_GAP_MS));
  if (change.hits && wallMode) fireShots(cues);
  else if (change.missed) shots.replaceChildren();
  if (advanced && wallMode) {
    clearLater();
    breakWall();
  }
  if (finished) {
    if (wallMode) {
      renderJudge(judge, question);
      clearAll();
    } else finishSession();
  } else if (advanced) {
    nextQuestion(options);
  } else {
    renderJudge(judge, question, preview);
  }
}

function nextQuestion(options) {
  leftover.nextQuestion(input.value, options);
  renderQuestion();
  if (session.mode !== PRACTICE) later(summonMonster, MONSTER_SWAP_MS);
}

function moveCaretToEnd() {
  input.setSelectionRange(input.value.length, input.value.length);
}

function tick() {
  frameId = requestAnimationFrame(tick);
  const now = performance.now();
  updateTime(now);
  if (session && session.mode !== PRACTICE && !session.finished) {
    if (session.checkWall(now)) crash();
    else {
      const progress = renderWall(now);
      sound.updateMusic({ streak: session.streak, urgent: progress >= DANGER_PROGRESS });
    }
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
  composing = false;
  leftover.reset();
}

function quitSession() {
  sound.reset();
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
  if (session.mode === DAILY) store.saveDaily(challengeDay, result.perfect);
  const newStreak = session.mode === WALL && store.saveWallStreak(result.bestStreak);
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
  renderResult(result, rank, newStreak);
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

function renderResult(result, rank, newStreak) {
  const isWall = result.mode !== PRACTICE;
  $('result-title').textContent = result.mode === DAILY ? '今日の3問の結果' : isWall ? '名言の壁の結果' : '苦手練習の結果';
  let rankText = '';
  if (isWall && rank === 0) rankText = '新記録！ベスト1です';
  else if (isWall && rank > 0) rankText = `ベスト${BEST_LIMIT}に入りました（${rank + 1}位）`;
  $('result-rank').textContent = rankText;
  if (result.mode === DAILY) $('result-rank').textContent = `${stars(result.perfect)}　ノーミス ${result.perfect}問`;

  let summary = '';
  if (isWall && result.failed) summary = `${result.defeated + 1}体目の壁に追いつかれました`;
  else if (isWall) summary = `全${result.total}体を撃破！クリアです`;
  $('result-summary').textContent = summary;
  $('stat-defeated').hidden = !isWall;
  $('result-defeated').textContent = `${result.defeated} / ${result.total}体`;
  $('stat-streak').hidden = result.mode !== WALL;
  $('result-streak').textContent = newStreak ? `${result.bestStreak}問（新記録！）` : `${result.bestStreak}問`;

  $('result-time').textContent = formatSeconds(result.timeMs);
  $('result-accuracy').textContent = result.typedChars || result.misses ? formatPercent(result.accuracy) : '—';
  $('result-cpm').textContent = `${Math.round(result.charsPerMinute)}文字`;
  $('result-misses').textContent = `${result.misses}回`;
  $('btn-retry').textContent = isWall ? 'もう一度挑む' : 'もう一度練習';

  const missed = $('result-missed');
  if (!result.typedChars && !result.misses) missed.textContent = '正誤を判定できた文字がありません。';
  else if (result.missedChars.length === 0) missed.replaceChildren(el('span', '', 'ミスなし！すばらしい！'));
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
  document.body.classList.toggle('compact', height < 560);
  document.body.classList.toggle('short', height < 360);
}

// ---- イベント ----

input.addEventListener('compositionstart', () => { composing = true; });
input.addEventListener('compositionend', (event) => {
  composing = false;
  handleInput(event);
});
input.addEventListener('input', handleInput);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !composing && !event.isComposing) event.preventDefault();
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
$('btn-music').addEventListener('click', toggleMusic);
$('btn-wall').addEventListener('click', () => startSession(WALL));
$('btn-daily').addEventListener('click', () => startSession(DAILY));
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

$('cast').innerHTML = [MONSTERS[4], MONSTERS[0], MONSTERS[2]].map((monster) => monster.svg).join('');
document.addEventListener('visibilitychange', () => {
  sound.setVisible(!document.hidden);
  if (!document.hidden && !screens.home.hidden) renderHome();
});
window.addEventListener('pagehide', () => sound.setVisible(false));
window.addEventListener('pageshow', () => sound.setVisible(!document.hidden));
sound.setVisible(!document.hidden);
syncViewport();
renderHome();
renderSound();
