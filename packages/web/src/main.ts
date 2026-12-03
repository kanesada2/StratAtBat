import './style.css';
import {
  CARD_TYPES,
  DIRS,
  DIR_LABEL,
  Game,
  Rng,
  RuleError,
  availableRelievers,
  batterLabel,
  comboPath,
  combosFromHand,
  computeD,
  countCards,
  currentBatter,
  currentPitcher,
  deckCounts,
  deckSize,
  defaultGen,
  defaultRules,
  generateTeam,
  isLegalCombo,
  markerBudget,
  placeMax,
  boardMarkers,
  type Action,
  type Card,
  type Combo,
  type GameEvent,
  type HitRule,
  type Player,
  type Team,
} from '@atbat/core';
import { AI_PRESETS, aiConfig, decide, type AiConfig } from '@atbat/ai';
import { sound, type SoundName } from './sound';
import { howtoHtml } from './howto';

const rules = defaultRules;
const SIZE = rules.gridSize;
const CELLS = SIZE * SIZE;

// ---------------- 状態 ----------------

let game: Game | null = null;
/** 人間が操作するチーム。-1 は観戦（CPU同士） */
let human: 0 | 1 | -1 = 1;
let ai: [AiConfig, AiConfig] = [aiConfig('normal'), aiConfig('normal')];
let aiRng: [Rng, Rng] = [new Rng(1), new Rng(2)];
/** 観戦：一時停止中か、投手の手の内（手札・伏せカード）を見るか */
let paused = false;
let peek = false;
const spectating = () => human < 0;
let busy = false;
let speed = 1;
const DEBUG = new URLSearchParams(location.search).has('debug');

/** 盤面の表示用状態（イベントで更新） */
interface Disp {
  start: number;
  ball: number;
  path: number[];
  markers: number[];
  revealed: (Card | null)[];
  active: boolean;
  stopped: boolean;
  banner: { text: string; sub?: string; kind: string } | null;
  /** 1球の結果（コース上に表示） */
  stamp: { text: string; sub?: string; kind: string } | null;
}
let disp: Disp = freshDisp();
/** めくった直後のカード（めくるアニメーションはこの1回だけ） */
let justFlipped = -1;
let shownBall = '';
const shownDice: number[] = new Array(CELLS).fill(0);
function freshDisp(): Disp {
  return { start: -1, ball: -1, path: [], markers: new Array(CELLS).fill(0), revealed: [null, null], active: false, stopped: false, banner: null, stamp: null };
}

/** 人間の投手操作 */
let selCards: number[] = [];
let selStart = -1;
let hoverCell = -1;
/** 人間の打者操作（確定前のダイス） */
let pendingCells: number[] = [];
let modal: null | 'stamina' | 'change' | 'roster' | 'howto' | 'menu' = null;
const logLines: { text: string; cls?: string }[] = [];

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------------- ユーティリティ ----------------

const CARD_LABEL: Record<Card, string> = { P: '球威', L: '左', R: '右', DR: '右下', DL: '左下', D: '下' };
const CARD_ARROW: Record<Card, string> = { P: '●', L: '←', R: '→', DR: '↘', DL: '↙', D: '↓' };
const RESULT_LABEL: Record<string, string> = { '1B': '単打', '2B': '二塁打', HR: '本塁打', OUT: '凡打', BB: '四球', K: '三振' };

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms / speed));
}
function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
function teamName(i: number) {
  if (spectating()) return i === 0 ? '先攻' : '後攻';
  return i === human ? 'あなた' : 'CPU';
}
function log(text: string, cls?: string) {
  logLines.push({ text, cls });
  if (logLines.length > 300) logLines.shift();
}
function isHumanTurn(): boolean {
  if (!game || busy) return false;
  const p = game.pending();
  return p.phase !== 'over' && p.team === human;
}

// ---------------- 開始 ----------------

function newGame(opts: { side: 'away' | 'home' | 'random' | 'watch'; level: string; level2?: string; seed?: number }) {
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const rng = new Rng(seed);
  human = opts.side === 'watch' ? -1 : opts.side === 'random' ? (rng.next() < 0.5 ? 0 : 1) : opts.side === 'away' ? 0 : 1;
  const teams: [Team, Team] = [generateTeam(rules, defaultGen, rng, '先攻', 'a'), generateTeam(rules, defaultGen, rng, '後攻', 'h')];
  ai = [aiConfig(opts.level), aiConfig(spectating() ? (opts.level2 ?? opts.level) : opts.level)];
  aiRng = [new Rng(seed ^ 0x5bd1e995), new Rng(seed ^ 0x1b873593)];
  paused = false;
  peek = false;
  game = new Game(rules, teams[0], teams[1], seed);
  disp = freshDisp();
  logLines.length = 0;
  selCards = [];
  selStart = -1;
  pendingCells = [];
  modal = null;
  log(
    spectating()
      ? `観戦開始（シード ${seed}）。先攻CPU（${levelLabel(opts.level)}）対 後攻CPU（${levelLabel(opts.level2 ?? opts.level)}）`
      : `試合開始（シード ${seed}）。あなたは${human === 0 ? '先攻' : '後攻'}です。`,
    'sys',
  );
  $('#start').classList.add('hidden');
  $('#app').classList.remove('hidden');
  document.body.classList.add('ingame');
  void playEvents(game.startEvents).then(loop);
}

// ---------------- 進行 ----------------

async function loop() {
  if (!game) return;
  while (game.s.phase !== 'over') {
    const p = game.pending();
    if (p.phase === 'over') break;
    if (p.team === human) {
      // 人間の番：投入できる枚数が0なら自動で進める
      if (p.phase === 'place' && p.max === 0) {
        await doAct({ type: 'place', cells: [] });
        continue;
      }
      render();
      return;
    }
    render();
    await sleep(p.phase === 'pitch' ? 700 : 500);
    while (paused) await new Promise((r) => setTimeout(r, 150));
    const t0 = performance.now();
    const a = decide(game, ai[p.team], aiRng[p.team]);
    if (DEBUG) console.log('ai', p.phase, (performance.now() - t0).toFixed(1), 'ms');
    await doAct(a, false);
  }
  render();
}

async function doAct(a: Action, thenLoop = false) {
  if (!game) return;
  let ev: GameEvent[];
  try {
    ev = game.act(a);
  } catch (e) {
    if (e instanceof RuleError) {
      log(`不正な操作: ${e.message}`, 'err');
      render();
      return;
    }
    throw e;
  }
  await playEvents(ev);
  if (thenLoop) await loop();
}

async function humanAct(a: Action) {
  if (!isHumanTurn()) return;
  sound.unlock();
  await doAct(a, true);
}

// ---------------- イベントの演出 ----------------

const DELAY: Partial<Record<GameEvent['type'], number>> = {
  halfStart: 900,
  pitcherChange: 900,
  fatigue: 900,
  submit: 450,
  markers: 300,
  reveal: 750,
  stop: 250,
  forcedSwing: 500,
  swing: 300,
  take: 300,
  whiff: 500,
  foul: 600,
  dice: 1100,
  call: 450,
  strikeout: 700,
  walk: 700,
  hit: 900,
  out: 500,
  runs: 900,
  halfEnd: 900,
  paEnd: 700,
  gameOver: 300,
};

async function playEvents(events: GameEvent[]) {
  busy = true;
  if (game) renderControls();
  for (const e of events) {
    applyEvent(e);
    renderBoardOnly();
    const d = DELAY[e.type];
    if (d) await sleep(d);
  }
  busy = false;
  render();
}

/** 1球の結果をコース上に出し、置かれたダイスを片付ける */
function setStamp(text: string, kind: string, sub?: string) {
  disp.stamp = { text, kind, sub };
  disp.markers = new Array(CELLS).fill(0);
}

function applyEvent(e: GameEvent) {
  const s = game!.s;
  const snd = (n: SoundName) => sound.play(n);
  switch (e.type) {
    case 'halfStart':
      disp = freshDisp();
      log(`── ${e.inning}回${e.half === 0 ? '表' : '裏'}（${teamName(e.half)}の攻撃） ──`, 'inning');
      disp.banner = { text: `${e.inning}回${e.half === 0 ? '表' : '裏'}`, sub: `${teamName(e.half)}の攻撃`, kind: 'info' };
      snd('inning');
      break;
    case 'paStart': {
      // 打者が替わったら盤面（ボール・ダイス・スタンプ・提出カード）を片付ける
      disp = freshDisp();
      const t = s.teams[e.team];
      log(`打者: ${t.team.players[e.batter].name}`, 'pa');
      break;
    }
    case 'pitcherChange': {
      const t = s.teams[e.team].team;
      log(`${teamName(e.team)} 投手交代: ${t.players[e.from].name} → ${t.players[e.to].name}`, 'sys');
      disp.banner = { text: '投手交代', sub: t.players[e.to].name, kind: 'info' };
      snd('pitcherChange');
      break;
    }
    case 'exhausted':
      log(`${s.teams[e.team].team.players[e.player].name} の山札と手札が尽きた`, 'sys');
      break;
    case 'fatigue':
      log(`${s.teams[e.team].team.players[e.player].name} 続投（${e.cycle + 1}周目：相手打者のダイス総数 +${e.cycle * rules.fatigueBonusPerCycle}）`, 'sys');
      disp.banner = { text: '疲労', sub: `相手打者のダイス総数 +${e.cycle * rules.fatigueBonusPerCycle}`, kind: 'warn' };
      snd('fatigue');
      break;
    case 'submit':
      disp = freshDisp();
      disp.active = true;
      disp.start = disp.ball = e.start;
      disp.path = [e.start];
      snd('submit');
      break;
    case 'markers':
      for (const c of e.cells) disp.markers[c]++;
      if (e.cells.length) snd('marker');
      break;
    case 'reveal':
      disp.revealed[e.index] = e.card;
      justFlipped = e.index;
      if (e.moved) {
        disp.ball = e.ball;
        disp.path.push(e.ball);
      }
      log(`${e.index + 1}枚目: ${CARD_LABEL[e.card]}${e.moved ? ' → ボールが動く' : ''}`);
      snd('reveal');
      if (e.moved) setTimeout(() => sound.play('move'), 120 / speed);
      break;
    case 'stop':
      disp.stopped = true;
      break;
    case 'forcedSwing':
      log('盤上のダイスが規定数に達した → 強制スイング', 'warn');
      disp.banner = { text: '強制スイング', kind: 'warn' };
      break;
    case 'noMarkerTake':
      log('ボールのマスにダイスがないので見逃し');
      break;
    case 'swing':
      snd('swing');
      break;
    case 'take':
      log('見送り');
      break;
    case 'whiff':
      log('空振り');
      setStamp('STRIKE', 'strike', '空振り');
      snd('whiff');
      break;
    case 'foul':
      log('ファウル');
      setStamp('FOUL', 'foul');
      snd('foul');
      break;
    case 'dice':
      log(`ダイス ${e.d}個: [${e.dice.join(', ')}] → ${RESULT_LABEL[e.result]}`);
      disp.banner = { text: e.dice.map((d) => '⚀⚁⚂⚃⚄⚅'[d - 1]).join(''), sub: RESULT_LABEL[e.result], kind: e.result === 'OUT' ? 'bad' : 'good' };
      snd('dice');
      break;
    case 'call':
      log(e.call === 'strike' ? `ストライク（${s.balls}-${Math.min(s.strikes, 2)}）` : `ボール`);
      if (e.call === 'ball') setStamp('BALL', 'ball', '見逃し');
      else if (!disp.stamp) setStamp('STRIKE', 'strike', '見逃し');
      snd(e.call === 'strike' ? 'strike' : 'ball');
      break;
    case 'strikeout':
      log('三振！', 'out');
      disp.banner = { text: '三振', kind: 'bad' };
      snd('strikeout');
      break;
    case 'walk':
      log('四球', 'hit');
      disp.banner = { text: '四球', kind: 'good' };
      snd('walk');
      break;
    case 'hit':
      log(`${RESULT_LABEL[e.kind]}！`, 'hit');
      setStamp('HIT', e.kind === 'HR' ? 'hit hr' : 'hit', RESULT_LABEL[e.kind]);
      snd(e.kind === 'HR' ? 'homerun' : e.kind === '2B' ? 'double' : 'single');
      break;
    case 'out':
      log('凡打（アウト）', 'out');
      setStamp('OUT', 'out', '凡打');
      snd('out');
      break;
    case 'runs':
      log(`${teamName(e.team)} ${e.runs}点！（${s.score[0]} - ${s.score[1]}）`, 'score');
      disp.banner = { text: `${e.runs}点！`, sub: `${s.score[0]} - ${s.score[1]}`, kind: 'good' };
      snd('score');
      break;
    case 'paEnd':
      break;
    case 'halfEnd':
      log('チェンジ');
      break;
    case 'gameOver': {
      const r = e.result;
      const win = spectating() ? r !== 'draw' : (r === 'away' && human === 0) || (r === 'home' && human === 1);
      const text = r === 'draw' ? '引き分け' : spectating() ? `${r === 'away' ? '先攻' : '後攻'}の勝ち` : win ? '勝利！' : '敗戦';
      log(`試合終了 ${s.score[0]} - ${s.score[1]}：${text}${e.walkoff ? '（サヨナラ）' : ''}`, 'inning');
      disp.banner = { text, sub: `${s.score[0]} - ${s.score[1]}${e.walkoff ? ' サヨナラ' : ''}`, kind: r === 'draw' ? 'info' : win ? 'hr' : 'bad' };
      setTimeout(() => sound.play(r === 'draw' ? 'draw' : win ? 'win' : 'lose'), 500 / speed);
      break;
    }
  }
}

// ---------------- 描画 ----------------

function render() {
  if (!game) return;
  renderScore();
  renderBoardOnly();
  renderControls();
  renderInfo();
  renderLog();
  renderModal();
}

function renderScore() {
  const s = game!.s;
  const n = Math.max(rules.innings, s.inning);
  let h = '<table class="line"><tr><th></th>';
  for (let i = 1; i <= n; i++) h += `<th>${i}</th>`;
  h += '<th>計</th></tr>';
  for (const t of [0, 1]) {
    h += `<tr class="${t === human ? 'me' : ''}"><td class="tn">${teamName(t)}</td>`;
    for (let i = 0; i < n; i++) {
      const v = s.line[t][i];
      const cur = s.inning === i + 1 && s.half === t && s.phase !== 'over';
      h += `<td class="${cur ? 'cur' : ''}">${v === undefined ? '' : v}</td>`;
    }
    h += `<td class="tot">${s.score[t]}</td></tr>`;
  }
  h += '</table>';
  const lights = (n: number, max: number, cls: string) =>
    Array.from({ length: max }, (_, i) => `<i class="light ${i < n ? cls : ''}"></i>`).join('');
  const b = s.bases;
  h += `<div class="state">
    <div class="half">${s.inning}回${s.half === 0 ? '表' : '裏'}</div>
    <div class="count">
      <div><span>B</span>${lights(s.balls, rules.ballsForWalk - 1, 'on-b')}</div>
      <div><span>S</span>${lights(s.strikes, rules.strikesForOut - 1, 'on-s')}</div>
      <div><span>O</span>${lights(s.outs, rules.outsPerInning - 1, 'on-o')}</div>
    </div>
    <div class="diamond" aria-label="走者">
      <i class="base b2 ${b[1] >= 0 ? 'on' : ''}"></i><i class="base b3 ${b[2] >= 0 ? 'on' : ''}"></i><i class="base b1 ${b[0] >= 0 ? 'on' : ''}"></i>
    </div>
  </div>
  <div class="tools">
    <button class="tool" data-act="speed" aria-label="速度">x${speed}</button>
    <button class="tool" data-act="openmenu" aria-label="メニュー">☰</button>
  </div>`;
  $('#score').innerHTML = h;
}

function myPitchSelection(): { combo: Combo | null; cards: Card[] } {
  const hand = game!.s.teams[human as 0 | 1].pitcher.hand;
  const cards = selCards.map((i) => hand[i]);
  const combo = cards.length === 2 && isLegalCombo([cards[0], cards[1]]) ? ([cards[0], cards[1]] as Combo) : null;
  return { combo, cards };
}

function renderBoardOnly() {
  if (!game) return;
  const s = game.s;
  const pend = game.pending();
  const humanPitching = !busy && pend.phase === 'pitch' && pend.team === human;
  const humanPlacing = !busy && pend.phase === 'place' && pend.team === human;
  const { combo } = humanPitching ? myPitchSelection() : { combo: null };
  const pathCells = new Set(disp.path);
  // 投球のプレビュー（人間の投手）
  let preview: number[] = [];
  const pvStart = humanPitching ? (selStart >= 0 ? selStart : hoverCell) : -1;
  if (combo && pvStart >= 0) {
    const p = comboPath(s.geo, pvStart, combo);
    if (p) preview = [pvStart, ...p];
  }
  // 登場アニメーションは、ボールが動いた・ダイスが増えたときだけ
  const ballKey = disp.active ? `${disp.ball}:${disp.path.length}` : '';
  const ballMoved = ballKey !== shownBall;
  const pendCount = new Array(CELLS).fill(0);
  for (const c of pendingCells) pendCount[c]++;
  let h = '';
  for (let c = 0; c < CELLS; c++) {
    const zone = s.geo.inZone[c];
    const cls = ['cell', zone ? 'zone' : 'ball-zone'];
    let legal = false;
    if (humanPitching && combo) {
      legal = !!comboPath(s.geo, c, combo);
      cls.push(legal ? 'legal' : 'illegal');
    }
    if (humanPitching && c === selStart) cls.push('sel');
    if (humanPlacing) cls.push('placeable');
    if (pathCells.has(c) && disp.active) cls.push('trail');
    if (preview.includes(c)) cls.push('preview');
    const m = disp.markers[c] + pendCount[c];
    let inner = '';
    if (m > 0) {
      const shown = Math.min(m, 6);
      const fixed = Math.min(disp.markers[c], shown);
      let dice = '';
      const prev = Math.min(shownDice[c], shown);
      for (let k = 0; k < shown; k++) dice += `<i class="die ${k >= fixed ? 'pending' : ''} ${k >= prev ? 'new' : ''}"></i>`;
      inner += `<span class="markers">${dice}${m >= 2 ? `<b>${m}</b>` : ''}</span>`;
    }
    if (disp.active && c === disp.ball) inner += `<span class="ball ${disp.stopped ? 'stopped' : ''} ${ballMoved ? 'pop' : ''}"></span>`;
    else if (disp.active && c === disp.start) inner += `<span class="ball ghost"></span>`;
    if (humanPitching && preview.length && c === preview[preview.length - 1] && c !== pvStart) inner += `<span class="ball target"></span>`;
    if (humanPitching && c === pvStart && preview.length) inner += `<span class="ball ghost"></span>`;
    h += `<button class="${cls.join(' ')}" data-cell="${c}" ${humanPitching && combo && !legal ? 'disabled' : ''}>${inner}</button>`;
  }
  $('#board').innerHTML = h;
  shownBall = ballKey;
  for (let c = 0; c < CELLS; c++) shownDice[c] = Math.min(6, disp.markers[c] + pendCount[c]);
  renderStamp();

  // 提出カード2枠
  const p = s.pitch;
  let slots = '';
  const showOwn = p && (fieldingTeamIdx() === human || (spectating() && peek));
  for (let i = 0; i < 2; i++) {
    const r = disp.revealed[i];
    if (r) slots += cardHtml(r, i === justFlipped ? 'revealed' : '');
    else if (i === 1 && disp.revealed[0] === 'P') slots += cardHtml('P', 'implied', 'title="1枚目が球威なので2枚目も球威で確定"');
    else if (disp.active && p) {
      slots += showOwn ? cardHtml(p.combo[i], 'facedown own') : `<div class="card back"><span>?</span></div>`;
    } else if (disp.active && disp.stopped) {
      slots += `<div class="card empty"><span>—</span></div>`;
    } else slots += `<div class="card empty"></div>`;
  }
  $('#slots').innerHTML = slots;
  justFlipped = -1;
  const banner = $('#banner');
  if (disp.banner) {
    banner.className = `banner show ${disp.banner.kind}`;
    banner.innerHTML = `<div>${esc(disp.banner.text)}</div>${disp.banner.sub ? `<small>${esc(disp.banner.sub)}</small>` : ''}`;
    const b = disp.banner;
    setTimeout(() => {
      if (disp.banner === b) {
        disp.banner = null;
        banner.className = 'banner';
      }
    }, 1400 / speed);
  } else banner.className = 'banner';
}

/** 1球の結果のスタンプ。変わったときだけ描き直す（アニメーションを繰り返さないため） */
let shownStamp: Disp['stamp'] = null;
function renderStamp() {
  const st = disp.stamp;
  if (st === shownStamp) return;
  shownStamp = st;
  const el = $('#stamp');
  if (!st || disp.ball < 0) {
    el.innerHTML = '';
    return;
  }
  // 盤からはみ出しすぎないよう、中心をやや内側に寄せる
  const cx = Math.min(SIZE - 1.3, Math.max(1.3, (disp.ball % SIZE) + 0.5));
  // ボールが隠れないよう、ボールの少し上（上に余裕がなければ下）に出す
  const by = Math.floor(disp.ball / SIZE) + 0.5;
  const cy = by - 0.75 >= 0.45 ? by - 0.75 : by + 0.75;
  el.innerHTML = `<div class="stamp ${st.kind.split(' ').map((k) => 'st-' + k).join(' ')}" style="left:${(cx / SIZE) * 100}%;top:${(cy / SIZE) * 100}%"><span class="st-text">${st.text}</span>${st.sub ? `<span class="st-sub">${esc(st.sub)}</span>` : ''}</div>`;
}

function fieldingTeamIdx() {
  return 1 - game!.s.half;
}

function cardHtml(c: Card, cls = '', attrs = '') {
  const t = c === 'P' ? 'power' : 'break';
  return `<div class="card ${t} ${cls}" ${attrs}><span class="arrow">${CARD_ARROW[c]}</span><span class="lbl">${CARD_LABEL[c]}</span></div>`;
}

function renderControls() {
  const s = game!.s;
  const pend = game!.pending();
  const el = $('#controls');
  if (pend.phase === 'over') {
    el.innerHTML = `<div class="prompt">試合終了</div><div class="row"><button class="primary" data-act="again">もう一度</button><button data-act="menu">設定を変えて始める</button></div>`;
    return;
  }
  if (spectating()) {
    el.innerHTML = `<div class="prompt">${paused ? '一時停止中' : '観戦中'}：${pend.team === 0 ? '先攻' : '後攻'}の${pend.phase === 'pitch' || pend.phase === 'stamina' ? '投手' : '打者'}の番</div>
      ${handHtml(false)}
      <div class="row">
        <button class="primary" data-act="pause">${paused ? '再開' : '一時停止'}</button>
        <button data-act="peek">${peek ? '手の内を隠す' : '投手の手の内を見る'}</button>
        <button data-act="menu">観戦をやめる</button>
      </div>`;
    return;
  }
  if (busy) {
    el.innerHTML = `<div class="prompt wait">…</div>${handHtml(false)}`;
    return;
  }
  if (pend.team !== human) {
    el.innerHTML = `<div class="prompt wait">${pend.phase === 'pitch' || pend.phase === 'stamina' ? 'CPU（投手）が考えています…' : 'CPU（打者）が考えています…'}</div>${handHtml(false)}`;
    return;
  }
  switch (pend.phase) {
    case 'stamina':
      el.innerHTML = `<div class="prompt">山札と手札を使い切りました。続投か交代を選んでください。</div>`;
      modal = 'stamina';
      break;
    case 'pitch': {
      const { combo, cards } = myPitchSelection();
      let msg = '手札から2枚を順番に選んでください<span class="ext">（[球威,球威] / [変化,球威] / [変化,変化(同方向)]）</span>';
      if (cards.length === 1) msg = cards[0] === 'P' ? '2枚目：球威を選んでください（直球）' : `2枚目：球威（1マス変化）か ${CARD_LABEL[cards[0]]}（2マス変化）`;
      if (combo) msg = selStart >= 0 ? '「投げる」で確定<span class="ext">（もう一度マスを押すと変更できます）</span>' : 'ボールの初期位置を盤上で選んでください<span class="ext">（盤外に出る位置は選べません）</span>';
      el.innerHTML = `<div class="prompt">${msg}</div>${handHtml(true)}
        <div class="row">
          <button class="primary" data-act="throw" ${combo && selStart >= 0 ? '' : 'disabled'}>投げる</button>
          <button data-act="clearsel">選び直す</button>
          <button data-act="change" ${availableRelievers(s, human).length ? '' : 'disabled'}>投手交代</button>
        </div>`;
      break;
    }
    case 'place': {
      const T = currentBatter(s).batter.threshold;
      const zc = boardMarkers(s) + pendingCells.length;
      const left = pend.max - pendingCells.length;
      const stageName = ['1回目<span class="ext">（ボールが動く前）</span>', '2回目<span class="ext">（1マス変化した後）</span>', '3回目<span class="ext">（2マス変化した後）</span>'][pend.stage - 1];
      el.innerHTML = `<div class="prompt">${stageName}：マスを押してダイスを置く<span class="ext">（同じマスに重ねてもOK）</span></div>
        <div class="meters">
          <div class="meter"><span>今回置ける<span class="ext">ダイス</span></span><b>${left}</b><small>/ ${pend.max}</small></div>
          <div class="meter ${zc >= T ? 'danger' : zc === T - 1 ? 'warn' : ''}"><span>盤上<span class="ext">のダイス</span></span><b>${zc}</b><small>${zc >= T ? '強制スイング' : `強制まで あと${T - zc}`}<span class="ext">（${T}個以上）</span></small></div>
          <div class="meter"><span>この球の残り</span><b>${markerBudget(s) - (s.pitch?.placed ?? 0) - pendingCells.length}</b><small>/ ${markerBudget(s)}</small></div>
        </div>
        <div class="hint">ボールが止まったマスにダイスがない場合、強制スイングなら空振り、そうでなければ見逃しになります。</div>
        <div class="row">
          <button class="primary" data-act="commit">${pendingCells.length ? `${pendingCells.length}個置いて確定` : '置かずに進む'}</button>
          <button data-act="undo" ${pendingCells.length ? '' : 'disabled'}>1つ戻す</button>
        </div>`;
      break;
    }
    case 'swing': {
      const p = s.pitch!;
      const m = p.markers[p.ball];
      const inZone = s.geo.inZone[p.ball];
      const d = computeD(m, inZone, p.power, rules.outsideZonePenalty);
      const res = m <= 0 || d < rules.foulAt ? '空振り（ストライク）' : d === rules.foulAt ? (s.strikes >= rules.strikesForOut - 1 ? 'ファウル（カウント不変）' : 'ファウル（ストライク）') : `ダイスを${d}個振る`;
      const take = inZone ? 'ストライク' : 'ボール';
      el.innerHTML = `<div class="prompt">スイングしますか？（球威 ${p.power}、ボールは${inZone ? 'ゾーン内' : 'ゾーン外'}）</div>
        <div class="row">
          <button class="primary" data-act="swing">スイング → ${res}</button>
          <button data-act="take">見送る → ${take}</button>
        </div>`;
      break;
    }
  }
}

function handHtml(interactive: boolean): string {
  const s = game!.s;
  const fi = fieldingTeamIdx();
  const watching = spectating() && peek;
  if (fi !== human && !watching) return '';
  const hand = s.teams[fi].pitcher.hand;
  const combos = combosFromHand(hand);
  const canSecond = (c: Card) => {
    if (selCards.length !== 1) return true;
    const f = hand[selCards[0]];
    return isLegalCombo([f, c]);
  };
  const canFirst = (c: Card) => combos.some((k) => k[0] === c);
  let h = '<div class="hand">';
  hand.forEach((c, i) => {
    const order = selCards.indexOf(i);
    let ok = true;
    if (interactive && order < 0) {
      if (selCards.length === 0) ok = canFirst(c);
      else if (selCards.length === 1) ok = canSecond(c);
      else ok = false;
    }
    const cls = `${order >= 0 ? 'picked' : ''} ${interactive && !ok ? 'dim' : ''}`;
    h += interactive
      ? `<button class="cardbtn" data-hand="${i}" ${ok || order >= 0 ? '' : 'disabled'}>${cardHtml(c, cls)}${order >= 0 ? `<em>${order + 1}</em>` : ''}</button>`
      : cardHtml(c, 'small');
  });
  h += '</div>';
  const cap = watching ? `${teamName(fi)}の投手の手札<span class="ext">（観戦者だけに見えています）</span>` : 'あなたの手札<span class="ext">（相手には非公開）</span>';
  return `<div class="handwrap"><div class="cap">${cap}</div>${h}</div>`;
}

/** 安打の条件を、振ったダイスの出目の言葉で表す */
function needText(need: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < need.length; ) {
    let j = i;
    while (j < need.length && need[j] === need[i]) j++;
    const v = need[i];
    const n = j - i;
    parts.push(v === 6 ? `6が${n}つ` : n === 1 ? `${v}以上` : `${v}以上が${n}つ`);
    i = j;
  }
  // 「6が1つと5以上」→「6と5以上」
  if (parts.length > 1 && parts[0] === '6が1つ') parts[0] = '6';
  return parts.join('と');
}
function hitRulesText(hr: HitRule[]): string {
  const order: [HitRule['result'], string][] = [['1B', '単打'], ['2B', '二塁打'], ['HR', '本塁打']];
  return order
    .map(([res, label]) => {
      const rs = hr.filter((r) => r.result === res);
      return `${label}：${rs.length ? rs.map((r) => needText(r.need)).join('、または') : 'なし'}`;
    })
    .join('<br>');
}

function batterHtml(p: Player, bonus: number) {
  const b = p.batter;
  return `<div class="pcard">
    <div class="pname">${esc(p.name)} <small>${batterLabel(p.batterParts)}</small></div>
    <dl class="abil">
      <dt>ダイス総数</dt><dd><b>${b.total}</b>${bonus ? `<span class="tag warn">疲労 +${bonus}</span>` : ''}</dd>
      <dt>置けるダイスの数</dt><dd>1回目 <b>${b.limits[0]}</b> / 2回目 <b>${b.limits[1]}</b> / 3回目 <b>${b.limits[2]}</b></dd>
      <dt>強制スイング</dt><dd>盤上に <b>${b.threshold}</b>個以上</dd>
      <dt>安打の条件</dt><dd>${hitRulesText(b.hitRules)}</dd>
    </dl>
  </div>`;
}

function deckHtml(team: number) {
  const s = game!.s;
  const slot = s.teams[team].pitcher;
  const comp = deckCounts(slot.spec);
  const used = countCards(slot.discard);
  const n = deckSize(slot.spec);
  let rows = '';
  for (const c of CARD_TYPES) {
    if (!comp[c]) continue;
    rows += `<tr><td>${CARD_ARROW[c]} ${CARD_LABEL[c]}</td><td>${comp[c]}</td><td>${used[c]}</td><td><b>${comp[c] - used[c]}</b></td></tr>`;
  }
  return `<div class="deck">
    <div class="cap">山札 ${n}枚（山札残り ${slot.deck.length} / 手札 ${slot.hand.length}）${slot.cycle ? `<span class="tag warn">疲労 ${slot.cycle + 1}周目 打者+${slot.cycle * rules.fatigueBonusPerCycle}</span>` : ''}</div>
    <table><tr><th>種類</th><th>構成</th><th>捨て札</th><th>未使用</th></tr>${rows}</table>
  </div>`;
}

function renderInfo() {
  const s = game!.s;
  const fi = fieldingTeamIdx();
  const bonus = s.teams[fi].pitcher.cycle * rules.fatigueBonusPerCycle;
  const p = currentPitcher(s);
  $('#info').innerHTML = `
    <section><h3>打者（${teamName(s.half)}）</h3>${batterHtml(currentBatter(s), bonus)}</section>
    <section><h3>投手（${teamName(fi)}）: ${esc(p.name)}</h3>${deckHtml(fi)}</section>
    <div class="row"><button data-act="roster">両チームの選手</button><button data-act="howto">あそびかた</button></div>`;
  $('#minfo').innerHTML = miniBatterHtml(currentBatter(s), bonus) + miniPitcherHtml(fi);
}

/** スマホ用の短い表記：安打の条件（例 [6,5] →「6·5↑」） */
function shortHit(hr: HitRule[]): string {
  const order: [HitRule['result'], string][] = [['1B', '単'], ['2B', '二'], ['HR', '本']];
  return order
    .map(([res, label]) => {
      const rs = hr.filter((r) => r.result === res);
      const t = rs.length ? rs.map((r) => r.need.map((v) => (v === 6 ? '6' : `${v}↑`)).join('·')).join('/') : '—';
      return `<span class="hr-item"><i>${label}</i>${t}</span>`;
    })
    .join('');
}

function miniBatterHtml(p: Player, bonus: number) {
  const b = p.batter;
  return `<div class="mi">
    <div class="mh"><span>打者</span><b>${esc(p.name)}</b></div>
    <dl class="ms">
      <dt>ダイス</dt><dd><b>${b.total}</b>${bonus ? `<span class="tag warn">+${bonus}</span>` : ''}</dd>
      <dt>置ける</dt><dd><b>${b.limits[0]}</b>/<b>${b.limits[1]}</b>/<b>${b.limits[2]}</b></dd>
      <dt>強制</dt><dd><b>${b.threshold}</b>個〜</dd>
      <dt>安打</dt><dd class="hits">${shortHit(b.hitRules)}</dd>
    </dl>
  </div>`;
}

function miniPitcherHtml(team: number) {
  const s = game!.s;
  const slot = s.teams[team].pitcher;
  const comp = deckCounts(slot.spec);
  const used = countCards(slot.discard);
  let rows = '';
  for (const c of CARD_TYPES) {
    if (!comp[c]) continue;
    const left = comp[c] - used[c];
    rows += `<div class="${left ? '' : 'out'}"><span>${CARD_ARROW[c]} ${CARD_LABEL[c]}</span><b>${left}</b><small>/${comp[c]}</small></div>`;
  }
  return `<div class="mi">
    <div class="mh"><span>投手</span><b>${esc(s.teams[team].team.players[slot.player].name)}</b>${slot.cycle ? `<span class="tag warn">疲労</span>` : ''}</div>
    <div class="mdeck">${rows}</div>
    <div class="msub">未使用/構成・山札${slot.deck.length} 手札${slot.hand.length}</div>
  </div>`;
}

function renderLog() {
  const el = $('#log');
  el.innerHTML = logLines.map((l) => `<div class="${l.cls ?? ''}">${esc(l.text)}</div>`).join('');
  el.scrollTop = el.scrollHeight;
}

function rosterHtml() {
  const s = game!.s;
  let h = '';
  for (const ti of [0, 1]) {
    const t = s.teams[ti];
    h += `<h3>${teamName(ti)}（${ti === 0 ? '先攻' : '後攻'}）</h3><table class="roster"><tr><th>打順</th><th>名前</th><th>打者</th><th>投手（山札）</th></tr>`;
    t.team.order.forEach((pi, k) => {
      const pl = t.team.players[pi];
      const sp = pl.pitcher;
      const brk = DIRS.filter((d) => sp.breaks[d]).map((d) => `${DIR_LABEL[d]}${sp.breaks[d]}`).join(' ');
      const tag = t.pitcher.player === pi ? '<span class="tag">登板中</span>' : t.used.includes(pi) ? '<span class="tag dim">降板</span>' : '';
      h += `<tr class="${k === t.orderIdx ? 'next' : ''}"><td>${k + 1}</td><td>${esc(pl.name)} ${tag}</td>
        <td>${batterLabel(pl.batterParts)}<br><small>ダイス総数 ${pl.batter.total}／置ける ${pl.batter.limits.join('/')}／強制スイング ${pl.batter.threshold}個以上<br>${hitRulesText(pl.batter.hitRules)}</small></td>
        <td>${deckSize(sp)}枚<br><small>球威${sp.power} ${brk}</small></td></tr>`;
    });
    h += '</table>';
  }
  return h;
}

function renderModal() {
  const el = $('#modal');
  if (modal === 'howto') {
    // あそびかたは試合前（開始画面）からも開ける。開くたびに先頭から
    if (el.classList.contains('hidden') || !el.querySelector('.howto')) {
      el.innerHTML = `<div class="dialog howto-dialog">${howtoHtml(rules)}</div>`;
      el.classList.remove('hidden');
      el.querySelector('.dialog')!.scrollTop = 0;
    }
    return;
  }
  if (!modal || !game) {
    el.classList.add('hidden');
    return;
  }
  const s = game.s;
  el.classList.remove('hidden');
  let h = '';
  if (modal === 'stamina' || modal === 'change') {
    const rel = availableRelievers(s, human);
    h += `<h2>${modal === 'stamina' ? 'スタミナ切れ' : '投手交代'}</h2>`;
    if (modal === 'stamina') {
      const cyc = s.teams[human as 0 | 1].pitcher.cycle + 1;
      h += `<p>続投すると捨て札をシャッフルして山札にします。登板中、相手打者のダイス総数が <b>+${cyc * rules.fatigueBonusPerCycle}</b> になります。</p>
        <button class="primary wide" data-act="continue">続投する</button>`;
    } else h += `<p>交代した投手は再登板できません。</p>`;
    h += '<div class="relievers">';
    for (const i of rel) {
      const pl = s.teams[human as 0 | 1].team.players[i];
      const sp = pl.pitcher;
      const brk = DIRS.filter((d) => sp.breaks[d]).map((d) => `${DIR_LABEL[d]}${sp.breaks[d]}`).join(' ');
      h += `<button class="rel" data-relief="${i}"><b>${esc(pl.name)}</b> 山札${deckSize(sp)}枚（球威${sp.power} ${brk}）</button>`;
    }
    h += '</div>';
    if (modal === 'change') h += `<button class="wide" data-act="close">やめる</button>`;
  } else if (modal === 'menu') {
    h += `<h2>メニュー</h2><div class="menu">
      <button data-act="sound">${sound.muted ? '🔇 音：オフ' : '🔊 音：オン'}</button>
      <button data-act="howto">あそびかた</button>
      <button data-act="roster">両チームの選手</button>
      <button data-act="menu">${spectating() ? '観戦をやめる' : '試合をやめて設定に戻る'}</button>
      <button class="primary" data-act="close">閉じる</button>
    </div>`;
  } else if (modal === 'roster') {
    h += rosterHtml() + `<button class="wide" data-act="close">閉じる</button>`;
  }
  el.innerHTML = `<div class="dialog">${h}</div>`;
}

// ---------------- 入力 ----------------

function onClick(ev: MouseEvent) {
  const t = ev.target as HTMLElement;
  sound.unlock();
  const cellEl = t.closest('[data-cell]') as HTMLElement | null;
  const handEl = t.closest('[data-hand]') as HTMLElement | null;
  const actEl = t.closest('[data-act]') as HTMLElement | null;
  const relEl = t.closest('[data-relief]') as HTMLElement | null;
  if (relEl && game) {
    const player = Number(relEl.dataset.relief);
    const wasStamina = modal === 'stamina';
    modal = null;
    void humanAct(wasStamina ? { type: 'stamina', choice: 'change', player } : { type: 'changePitcher', player });
    selCards = [];
    selStart = -1;
    return;
  }
  const tocEl = t.closest('.howto-toc a') as HTMLAnchorElement | null;
  if (tocEl) {
    ev.preventDefault();
    document.querySelector(tocEl.getAttribute('href')!)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  // モーダルの外側（背景）を押したら、あそびかた・選手一覧は閉じる
  if (t.id === 'modal' && (modal === 'howto' || modal === 'roster' || modal === 'menu')) {
    handleAct('close');
    return;
  }
  if (actEl) {
    handleAct(actEl.dataset.act!);
    return;
  }
  if (!game || !isHumanTurn()) return;
  const pend = game.pending();
  if (handEl && pend.phase === 'pitch') {
    const i = Number(handEl.dataset.hand);
    const k = selCards.indexOf(i);
    if (k >= 0) selCards = selCards.slice(0, k);
    else if (selCards.length < 2) selCards.push(i);
    const { combo } = myPitchSelection();
    if (selStart >= 0 && (!combo || !comboPath(game.s.geo, selStart, combo))) selStart = -1;
    sound.play('click');
    render();
    return;
  }
  if (cellEl) {
    const c = Number(cellEl.dataset.cell);
    if (pend.phase === 'pitch') {
      const { combo } = myPitchSelection();
      if (combo && comboPath(game.s.geo, c, combo)) {
        selStart = c;
        sound.play('click');
        render();
      }
    } else if (pend.phase === 'place') {
      if (pendingCells.length < placeMax(game.s)) {
        pendingCells.push(c);
        sound.play('marker');
        render();
      }
    }
  }
}

function handleAct(a: string) {
  if (a === 'sound') {
    sound.setMuted(!sound.muted);
    syncSoundUi();
    if (modal === 'menu') renderModal();
    return;
  }
  if (a === 'menu') {
    modal = null;
    renderModal();
    $('#start').classList.remove('hidden');
    $('#app').classList.add('hidden');
    document.body.classList.remove('ingame');
    return;
  }
  if (a === 'openmenu') {
    modal = 'menu';
    renderModal();
    return;
  }
  if (a === 'again') {
    startFromForm();
    return;
  }
  if (a === 'pause') {
    paused = !paused;
    renderControls();
    return;
  }
  if (a === 'peek') {
    peek = !peek;
    render();
    return;
  }
  if (a === 'close') {
    modal = null;
    renderModal();
    render();
    return;
  }
  if (a === 'howto') {
    modal = 'howto';
    renderModal();
    return;
  }
  if (a === 'roster') {
    modal = a;
    render();
    return;
  }
  if (a === 'speed') {
    speed = speed === 1 ? 2 : speed === 2 ? 4 : speed === 4 ? 8 : 1;
    $('#speedbtn').textContent = `速度 x${speed}`;
    document.querySelectorAll('.tool[data-act="speed"]').forEach((e) => (e.textContent = `x${speed}`));
    return;
  }
  if (!game || !isHumanTurn()) return;
  switch (a) {
    case 'throw': {
      const { combo } = myPitchSelection();
      if (combo && selStart >= 0) {
        const start = selStart;
        selCards = [];
        selStart = -1;
        void humanAct({ type: 'pitch', combo, start });
      }
      break;
    }
    case 'clearsel':
      selCards = [];
      selStart = -1;
      render();
      break;
    case 'change':
      modal = 'change';
      render();
      break;
    case 'continue':
      modal = null;
      void humanAct({ type: 'stamina', choice: 'continue' });
      break;
    case 'commit': {
      const cells = pendingCells;
      pendingCells = [];
      void humanAct({ type: 'place', cells });
      break;
    }
    case 'undo':
      pendingCells.pop();
      render();
      break;
    case 'swing':
      void humanAct({ type: 'swing', swing: true });
      break;
    case 'take':
      void humanAct({ type: 'swing', swing: false });
      break;
  }
}

function syncSoundUi() {
  $('#soundbtn').textContent = sound.muted ? '🔇 ミュート中' : '🔊 音あり';
  $<HTMLInputElement>('#volume').value = String(Math.round(sound.volume * 100));
}

const LEVEL_LABELS: Record<string, string> = { easy: 'やさしい', normal: 'ふつう', hard: 'つよい', fast: 'はやい（軽量）', random: 'でたらめ' };
function levelLabel(p: string): string {
  return LEVEL_LABELS[p] ?? p;
}

function startFromForm() {
  const side = ($<HTMLSelectElement>('#side').value as 'away' | 'home' | 'random' | 'watch') ?? 'random';
  const level = $<HTMLSelectElement>('#level').value;
  const level2 = $<HTMLSelectElement>('#level2').value;
  const seedStr = $<HTMLInputElement>('#seed').value.trim();
  sound.unlock();
  newGame({ side, level, level2, seed: seedStr ? Number(seedStr) : undefined });
}

function init() {
  const opts = AI_PRESETS.map((p) => `<option value="${p}" ${p === 'normal' ? 'selected' : ''}>${levelLabel(p)}</option>`).join('');
  $<HTMLSelectElement>('#level').innerHTML = opts;
  $<HTMLSelectElement>('#level2').innerHTML = opts;
  const sideSel = $<HTMLSelectElement>('#side');
  const syncSide = () => {
    const w = sideSel.value === 'watch';
    $('#level-label').textContent = w ? '先攻CPUの強さ' : 'CPUの強さ';
    $('#level2-wrap').classList.toggle('hidden', !w);
  };
  sideSel.addEventListener('change', syncSide);
  syncSide();
  document.addEventListener('click', onClick);
  $('#board').addEventListener('mouseover', (e) => {
    const c = (e.target as HTMLElement).closest('[data-cell]') as HTMLElement | null;
    const v = c ? Number(c.dataset.cell) : -1;
    if (v !== hoverCell) {
      hoverCell = v;
      if (game && game.pending().phase === 'pitch' && selStart < 0) renderBoardOnly();
    }
  });
  $('#board').addEventListener('mouseleave', () => {
    hoverCell = -1;
    if (game && game.pending().phase === 'pitch') renderBoardOnly();
  });
  $('#startbtn').addEventListener('click', startFromForm);
  $<HTMLInputElement>('#volume').addEventListener('input', (e) => {
    sound.unlock();
    sound.setVolume(Number((e.target as HTMLInputElement).value) / 100);
    if (sound.muted) sound.setMuted(false);
    syncSoundUi();
    sound.play('click');
  });
  syncSoundUi();
}

init();
