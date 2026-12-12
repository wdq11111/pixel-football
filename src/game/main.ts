/// <reference types="vite/client" />
// 等距像素比赛页（规格 iso-pixel-v1.md G、H 节；squad-v1.md F 节）。所有操作走 match.submit；
// 我方 = 玩家执教的球队（team 0，穿主场），对手 = 教练 AI（team 1）。
import { DT, GAME_RULES, formations } from '../sim/index';
import type { Formation, Instruction, Tactics } from '../sim/index';
import { cardById, cards, presetDecks, validateDeck } from '../sim/cards';
import type { Card, CardId } from '../sim/cards';
import type { CoachLevel } from '../sim/coach';
import { injurySub } from '../sim/coach';
import { ENERGY_MAX, ENERGY_UNIT, INSTRUCTION_LIMIT, Match, SUB_LIMIT, hashMatch } from '../sim/match';
import type { MatchCommand } from '../sim/match';
import { Animator } from '../render/anim';
import { Camera, fitZoom } from '../render/camera';
import type { View } from '../render/camera';
import { Renderer } from './render';
import { initSetup, loadLineup } from './squad';
import { initSeasonUI } from './season-ui';
import type { SeasonMatch } from './season-ui';
import { aiLineup } from '../sim/campaign';
import { resultFromState, shootoutScore } from '../sim/season';
import type { Result } from '../sim/season';
import { clubs, defaultLineup } from '../data/index';
import type { Club } from '../data/index';
import { posName, teamSetup } from '../sim/roster';
import type { Lineup, PlayerCard } from '../sim/roster';
import { kits, matchKits, resolveKits, setMatchKits } from '../render/kits';
import type { DrawState } from './render';
import frameUrl from '../../assets/pixel/03-卡牌边框/15-战术卡边框.png';
import { SOUND_DURATION, renderSound, sfx } from './audio';
import { animate, reducedMotion } from './motion';
import { Lockstep, onlineOptions } from '../net/lockstep';
import type { NetError } from '../net/lockstep';
import type { Link } from '../net/peer';
import { initOnlineUI } from './online-ui';
import type { OnlineStart } from './online-ui';

type Cmd = MatchCommand extends infer C ? C extends MatchCommand ? Omit<C, 'team' | 'tick'> : never : never;
const art = import.meta.glob('../../assets/pixel/05-战术卡插图/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const artFor = (card: Card) => art['../../assets/pixel/05-战术卡插图/' + card.art];

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const canvas = byId<HTMLCanvasElement>('view');
const ctx = canvas.getContext('2d', { alpha: false })!;
const play = byId<HTMLButtonElement>('play');
const seed = byId<HTMLInputElement>('seed');
const difficulty = byId<HTMLSelectElement>('difficulty');
const difficulty2 = byId<HTMLSelectElement>('difficulty2');
const wheel = byId('wheel');
const banner = byId('banner');
const ghost = byId<HTMLImageElement>('ghost');
const drawer = byId('drawer');
const overlay = byId('overlay');
const eventNames: Record<string, string> = {
  goal: '进球', yellow: '黄牌', red: '红牌', substitution: '换人', half_time: '半场结束', full_time: '全场结束',
  penalty: '点球', injury: '受伤',
};
const reasons: Record<string, string> = {
  energy: '能量不够', cooldown: '还在冷却', limit: `同时最多 ${INSTRUCTION_LIMIT} 名球员带指令`, subs: `换人已满 ${SUB_LIMIT} 次`,
  target: '要拖到一名对方球员身上', noop: '已经是这个设置了', player: '这名球员现在不能操作', finished: '比赛已结束',
  hand: '这张卡已不在手里', value: '无效设置', kind: '无效指令',
};
const kindNames: Record<string, string> = { sustained: '持续 30 秒', oneshot: '下次定位球', formation: '变阵 30 秒' };
const GOAL_FREEZE = 2500, SLOW_MS = 2000, LABEL_ZOOM = 2.2;

const renderer = new Renderer();
let deck: CardId[] = loadDeck();
const setup = initSetup(() => { restart(); begin(); });
/** 赛季比赛（规格 season-v1.md E1）；null = 友谊赛。 */
let context: SeasonMatch | null = null;
let seasonResult: Result | null = null;
/** 本场两队：球队、阵容、引擎球员 id → 球员卡。 */
let sides: { club: Club; lineup: Lineup; cards: PlayerCard[] }[] = [];
/** 在线对战（规格 online-v1.md）：null = 单人。我方 me：单人和房主是 0 队，客人是 1 队。 */
let online: { lock: Lockstep; link: Link; start: OnlineStart; ended: boolean } | null = null;
let me: 0 | 1 = 0;
const foe = (): 0 | 1 => (me === 0 ? 1 : 0);
let waitSince = 0;
let match = newMatch();
let animator = new Animator(match.sim.state);
let camera = new Camera(measureView());
let prev = snapshot();
let running = false, started = false;
let rate = 1, accumulator = 0, last = 0, slowUntil = 0, freezeUntil = 0, vclock = 0;
let engineCursor = 0, matchCursor = 0, intervalAck = false;
let selectedCard = -1, pendingCard = false, wheelPlayer = -1, markFor = -1, queuedAt = -1;
let dpr = 1;
renderer.prepare(match.sim.state.players);

function loadDeck(): CardId[] {
  try {
    const saved = JSON.parse(localStorage.getItem('pf-deck') ?? 'null');
    validateDeck(saved);
    return saved;
  } catch { return [...presetDecks.player]; }
}
function newMatch() {
  if (online) {
    const { hellos, clubs: cl } = online.start;
    sides = cl.map((club, i) => {
      const byCard = new Map(club.squad.map(c => [c.id, c]));
      const l = hellos[i].lineup;
      return { club, lineup: l, cards: [...l.starters, ...l.bench].map(id => byCard.get(id)!) };
    });
    setMatchKits(resolveKits(cl[0].id, cl[1].id));
    syncTeams();
    return online.lock.match;
  }
  const level = (context?.level ?? difficulty.value) as CoachLevel;
  const value = context ? context.seed : Number(seed.value);
  const home = context?.player ?? setup.state.club ?? clubs.find(c => c.id === 'arsenal')!;
  const away = context?.opponent ?? (setup.state.opponent.id === home.id ? clubs.find(c => c.id !== home.id)! : setup.state.opponent);
  const lineups = context ? context.lineups : [setup.state.lineup ?? defaultLineup(home), defaultLineup(away)];
  sides = [home, away].map((club, i) => {
    const byCard = new Map(club.squad.map(c => [c.id, c]));
    return { club, lineup: lineups[i], cards: [...lineups[i].starters, ...lineups[i].bench].map(id => byCard.get(id)!) };
  });
  if (context?.venue === 'away') {
    // 玩家（引擎 0 队）是客队：按真实主队做撞色处理，再把两边对调到引擎队号上。
    const k = resolveKits(away.id, home.id);
    setMatchKits({ home: k.away, away: k.home, homeKeeper: k.awayKeeper, awayKeeper: k.homeKeeper });
  } else setMatchKits(resolveKits(home.id, away.id));
  syncTeams();
  return new Match({
    seed: Number.isInteger(value) && value >= 0 && value <= 0xffffffff ? value : 42,
    teams: context ? context.teams : [teamSetup(home.squad, lineups[0]), teamSetup(away.squad, lineups[1])],
    decks: [context ? context.deck : deck, [...presetDecks[level as 'easy' | 'normal' | 'hard']]], coaches: [null, level],
    rules: GAME_RULES,
  });
}
const names = (team: 0 | 1) => sides[team]?.club.short ?? (team ? '电脑' : '我方');
/** 引擎球员 id → 球员卡。 */
const cardOf = (id: number) => sides[id < 18 ? 0 : 1]?.cards[id % 18];
const shortName = (id: number) => {
  const name = cardOf(id)?.short ?? '';
  return name.length > 10 ? name.slice(0, 9) + '…' : name;
};
const who = (id: number) => `${match.sim.state.players[id].number} 号 ${shortName(id)}`;
/** 主客标记：赛季比赛里玩家（0 队）是主还是客。 */
function venueTag(team: 0 | 1) {
  if (online) return team === me ? '你' : '';
  if (!context) return '';
  if (context.venue === 'neutral') return '';
  return (team === 0) === (context.venue === 'home') ? '主' : '客';
}
function syncTeams() {
  const k = matchKits();
  const teams = document.querySelectorAll<HTMLElement>('#hud .team');
  sides.forEach((side, i) => {
    const tag = venueTag(i as 0 | 1);
    teams[i].querySelector('span')!.textContent = tag ? `${side.club.short}（${tag}）` : side.club.short;
    teams[i].querySelector('i')!.style.background = kits[i ? k.away : k.home].shirt[1];
  });
}
function snapshot() {
  const s = match.sim.state;
  return { players: s.players.map(p => ({ x: p.x, y: p.y })), ball: { x: s.ball.x, y: s.ball.y, z: s.ball.z } };
}
function measureView(): View {
  const hud = byId('hud').getBoundingClientRect().height;
  const bar = byId('cardbar').getBoundingClientRect().height;
  return { width: window.innerWidth, height: window.innerHeight, top: hud, bottom: bar };
}

function message(text: string) {
  byId('message').textContent = text;
  const toast = byId('toast');
  toast.textContent = text;
  toast.hidden = !text;
  clearTimeout(toastTimer);
  if (text) toastTimer = window.setTimeout(() => { toast.hidden = true; }, 2200);
}
let toastTimer = 0;
let penaltyShot = false;
let flashTimer = 0;
/** 顶部横幅（复用进球横幅的位置），2.5 秒后收起。 */
function flashBanner(text: string) {
  const gb = byId('goal-banner');
  gb.textContent = text;
  gb.hidden = false;
  animate(gb, [{ opacity: 0, transform: 'translate(-50%, -24px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], 250);
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => { if (gb.textContent === text) gb.hidden = true; }, 2500);
}
let injuredShown = -1;
/** 我方球员受伤：提示 + 建议替补一键换人（同位置体能最高，与电脑教练同一规则）。 */
function showInjury(id: number) {
  const box = byId('injury');
  const cmd = injurySub(match, me);
  const sub = byId<HTMLButtonElement>('injury-sub');
  byId('injury-text').textContent = `${who(id)} 受伤了${cmd ? '' : '（换人名额已用完，只能带伤踢）'}`;
  sub.hidden = !cmd;
  if (cmd && cmd.type === 'substitute') {
    sub.textContent = `换上 ${who(cmd.inPlayerId)}`;
    sub.onclick = () => { submit({ type: 'substitute', outPlayerId: cmd.outPlayerId, inPlayerId: cmd.inPlayerId }); hideInjury(); };
  }
  injuredShown = id;
  box.hidden = false;
}
function hideInjury() { byId('injury').hidden = true; injuredShown = -1; }
let lastWhole = 0;
function submit(cmd: Cmd) {
  if (match.finished) return false;
  if (online) {
    if (online.ended) return false;
    const t = online.lock.local(cmd as never, performance.now());
    if (t < 0) { message('比赛快结束了，来不及执行'); return false; }
    queuedAt = t - 1;
    return true;
  }
  match.submit({ ...cmd, team: me, tick: match.tick } as MatchCommand);
  queuedAt = match.tick;
  if (!running) message('已排队，继续播放后执行');
  return true;
}

// ---------- 战术与换人（抽屉） ----------
type Field = Exclude<keyof Tactics, 'formation'> | 'formation';
const tacticSelects: { field: Field; select: HTMLSelectElement; cool: HTMLElement }[] = [];
function addTactic(field: Field, label: string, options: [string, string][]) {
  const wrap = document.createElement('label');
  const title = document.createElement('span');
  const cool = document.createElement('span');
  cool.className = 'cool';
  title.append(label, ' ', cool);
  const select = document.createElement('select');
  select.dataset.field = field;
  for (const [value, text] of options) select.add(new Option(text, value));
  select.addEventListener('change', () => {
    const raw = select.value;
    const value = field === 'mentality' ? Number(raw) : raw;
    const check = match.canTactic(me, field, value);
    if (!check.ok) { message(reasons[check.reason!] ?? check.reason!); syncTactics(true); return; }
    if (field === 'formation') submit({ type: 'formation', formation: raw as Formation });
    else submit({ type: 'tactic', field, value } as Cmd);
  });
  wrap.append(title, select);
  byId('tactics').append(wrap);
  tacticSelects.push({ field, select, cool });
}
const levels: [string, string][] = [['low', '低'], ['mid', '中'], ['high', '高']];
addTactic('formation', '阵型', formations.map(f => [f, f]));
addTactic('style', '风格', [['possession', '控球'], ['counter', '反击'], ['direct', '直传']]);
addTactic('pressing', '逼抢', levels);
addTactic('defensiveLine', '防线', levels);
addTactic('width', '宽度', [['narrow', '收窄'], ['normal', '正常'], ['wide', '拉宽']]);
addTactic('mentality', '心态', [['-2', '-2 保守'], ['-1', '-1'], ['0', '0'], ['1', '+1'], ['2', '+2 进攻']]);

function syncTactics(force = false) {
  const t = match.sim.state.tactics[me];
  const ready = match.state.sides[me].tacticReady;
  for (const { field, select, cool } of tacticSelects) {
    const left = Math.max(0, (ready[field] ?? 0) - match.tick);
    cool.textContent = left ? `冷却 ${Math.ceil(left * DT)} 秒` : '';
    select.disabled = match.finished || left > 0;
    if (force || document.activeElement !== select) select.value = String(t[field]);
  }
}
let rosterSignature = '';
function syncRoster() {
  const players = match.sim.state.players.filter(p => p.team === me);
  const signature = players.map(p => `${p.id}:${p.onPitch}:${p.used}`).join(',') + match.state.sides[me].subsUsed;
  if (signature === rosterSignature) return;
  rosterSignature = signature;
  const out = byId<HTMLSelectElement>('sub-out');
  const into = byId<HTMLSelectElement>('sub-in');
  out.replaceChildren(...players.filter(p => p.onPitch).map(p => new Option(`${who(p.id)} · ${p.role}`, String(p.id))));
  into.replaceChildren(...players.filter(p => !p.onPitch && !p.used && !p.sentOff)
    .map(p => new Option(`${who(p.id)} · ${cardOf(p.id) ? posName[cardOf(p.id)!.pos] : ''}`, String(p.id))));
  byId('sub-count').textContent = `${match.state.sides[me].subsUsed}/${SUB_LIMIT}`;
}
byId('sub-send').onclick = () => {
  const out = Number(byId<HTMLSelectElement>('sub-out').value);
  const into = Number(byId<HTMLSelectElement>('sub-in').value);
  const check = match.canSubstitute(me, out, into);
  if (!check.ok) { message(reasons[check.reason!] ?? check.reason!); return; }
  submit({ type: 'substitute', outPlayerId: out, inPlayerId: into });
};
function toggleDrawer(open = drawer.hidden) {
  drawer.hidden = !open;
  byId('menu').setAttribute('aria-expanded', String(open));
}
byId('menu').onclick = () => toggleDrawer();

// ---------- 点选球员 ----------
/** 屏幕点附近（以小人身体中心为圆心）最近的场上球员。 */
function nearest(clientX: number, clientY: number, team?: 0 | 1) {
  const radius = Math.max(22, 12 * camera.zoom);
  let best = Infinity, id = -1;
  for (const p of displayPlayers()) {
    if (team !== undefined && p.team !== team) continue;
    const s = camera.toScreen(p.x, p.y, 0.9);
    const d = Math.hypot(clientX - s.x, clientY - s.y);
    if (d <= radius && d < best) { best = d; id = p.id; }
  }
  return id;
}
/** 屏幕点是否落在球场画面上（没被界面挡住）。 */
function onPitch(clientX: number, clientY: number) {
  const el = document.elementFromPoint(clientX, clientY);
  return el === canvas;
}

// ---------- 卡牌 ----------
function cardElement(card: Card, small = false) {
  const el = document.createElement('button');
  el.className = 'card';
  el.style.backgroundImage = `url("${frameUrl}")`;
  el.setAttribute('aria-label', `${card.name}，${card.cost} 费，${card.description}`);
  el.title = card.description;
  const img = document.createElement('img');
  img.src = artFor(card);
  img.alt = '';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = card.name;
  const cost = document.createElement('span');
  cost.className = 'cost';
  cost.textContent = String(card.cost);
  el.append(img, name, cost);
  if (!small) {
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = card.target === 'opponent' ? '拖到对方球员' : kindNames[card.kind];
    el.append(kind);
  }
  return el;
}
let handSignature = '';
let handEls: HTMLButtonElement[] = [];
function syncHand() {
  const side = match.state.sides[me];
  const signature = side.hand.join() + '|' + side.queue[0] + '|' + selectedCard;
  if (signature !== handSignature) {
    handSignature = signature;
    handEls = side.hand.map((id, index) => {
      const el = cardElement(cardById[id]);
      el.dataset.index = String(index);
      el.dataset.card = id;
      if (index === selectedCard) el.classList.add('selected');
      bindDrag(el, index);
      return el;
    });
    byId('hand').replaceChildren(...handEls);
    const next = cardElement(cardById[side.queue[0]], true);
    next.disabled = true;
    byId('next').replaceChildren(next);
  }
  handEls.forEach((el, i) => {
    const poor = side.energy < cardById[side.hand[i]].cost * ENERGY_UNIT || match.finished;
    el.classList.toggle('poor', poor);
    el.setAttribute('aria-disabled', String(poor));
  });
}
function playAt(index: number, clientX: number, clientY: number) {
  const id = match.state.sides[me].hand[index];
  const card = cardById[id];
  if (pendingCard) { message('上一张卡还在排队'); return; }
  let target: number | undefined;
  if (card.target === 'opponent') {
    target = nearest(clientX, clientY, foe());
    if (target < 0) { message(reasons.target); return; }
  }
  const check = match.canPlay(me, index, target);
  if (!check.ok) { message(reasons[check.reason!] ?? check.reason!); return; }
  if (submit({ type: 'playCard', handIndex: index, ...(target === undefined ? {} : { targetPlayerId: target }) })) {
    pendingCard = true;
    flyCard(index, clientX, clientY);
    if (running) message(`打出「${card.name}」`);
  }
}
function bindDrag(el: HTMLButtonElement, index: number) {
  let start: { x: number; y: number; id: number } | null = null;
  let moved = false;
  el.addEventListener('pointerdown', e => {
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    moved = false;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', e => {
    if (!start || e.pointerId !== start.id) return;
    if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) {
      moved = true;
      ghost.src = artFor(cardById[match.state.sides[me].hand[index]]);
      ghost.hidden = false;
    }
    if (moved) { ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; }
  });
  const end = (e: PointerEvent, cancel: boolean) => {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    ghost.hidden = true;
    if (cancel) return;
    if (moved) {
      selectedCard = -1;
      if (onPitch(e.clientX, e.clientY)) playAt(index, e.clientX, e.clientY);
      else message('已取消');
    } else {
      selectedCard = selectedCard === index ? -1 : index;
      if (selectedCard >= 0) message(`点球场打出「${cardById[match.state.sides[me].hand[index]].name}」`);
    }
  };
  el.addEventListener('pointerup', e => end(e, false));
  el.addEventListener('pointercancel', e => end(e, true));
}

// ---------- 指令轮盘 ----------
const wheelItems: [Instruction | null, string, number, number][] = [
  ['forward_run', '前插', 0, -70], ['drop_deep', '回撤接应', 0, 70], ['man_mark', '盯防某人', -104, 0],
  ['hold_position', '坚守位置', 104, 0], [null, '取消指令', 0, 126],
];
let wheelOpened = 0;
function openWheel(id: number) {
  wheelPlayer = id;
  wheelOpened = performance.now();
  markFor = -1;
  wheel.replaceChildren();
  for (const [kind, label, dx, dy] of wheelItems) {
    const b = document.createElement('button');
    b.dataset.kind = kind ?? 'cancel';
    b.dataset.label = label;
    b.style.left = dx + 'px';
    b.style.top = dy + 'px';
    b.textContent = label;
    b.onclick = e => {
      e.stopPropagation();
      if (performance.now() - wheelOpened < 350) return; // 触屏抬手后补发的 click 不算
      if (kind === 'man_mark') {
        markFor = id;
        closeWheel(false);
        message('点一名对方球员作为盯防目标');
        return;
      }
      const check = match.canInstruct(me, id, kind);
      if (!check.ok) { message(reasons[check.reason!] ?? check.reason!); return; }
      submit({ type: 'instruction', playerId: id, kind });
      closeWheel();
    };
    wheel.append(b);
  }
  const hint = document.createElement('span');
  hint.className = 'hint';
  hint.style.top = '-108px';
  wheel.append(hint);
  wheel.hidden = false;
  syncWheel();
}
function closeWheel(clearMark = true) {
  wheel.hidden = true;
  wheelPlayer = -1;
  if (clearMark) markFor = -1;
}
function syncWheel() {
  if (wheelPlayer < 0) return;
  const p = match.sim.state.players[wheelPlayer];
  if (!p.onPitch) { closeWheel(); return; }
  const left = Math.max(0, (match.state.sides[me].instructionReady[p.id] ?? 0) - match.tick);
  const full = !match.instructed(me).includes(p.id) && match.instructed(me).length >= INSTRUCTION_LIMIT;
  for (const b of wheel.querySelectorAll<HTMLButtonElement>('button')) {
    if (b.dataset.kind === 'cancel') continue;
    b.disabled = left > 0 || full || match.finished;
    b.textContent = left > 0 ? `${b.dataset.label} ${Math.ceil(left * DT)}秒` : b.dataset.label!;
  }
  wheel.querySelector<HTMLElement>('.hint')!.textContent = who(p.id) +
    (p.instruction ? ' · 当前指令中' : '') + (full ? ' · 名额已满' : '');
  const d = displayPlayers().find(q => q.id === p.id) ?? p;
  const s = camera.toScreen(d.x, d.y, 0.9);
  const v = camera.view;
  wheel.style.left = Math.min(v.width - 110, Math.max(110, s.x)) + 'px';
  wheel.style.top = Math.min(v.height - v.bottom - 150, Math.max(v.top + 125, s.y)) + 'px';
}
document.addEventListener('pointerdown', event => {
  const target = event.target as Node;
  if (wheelPlayer >= 0 && !wheel.contains(target) && target !== canvas) closeWheel();
});

// ---------- 画面手势：点、拖动、双指缩放、滚轮 ----------
const pointers = new Map<number, { x: number; y: number; sx: number; sy: number }>();
let gesture: 'tap' | 'pan' | 'pinch' | null = null;
let pinchStart = { dist: 1, zoom: 1, mx: 0, my: 0 };
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
  if (pointers.size === 1) gesture = 'tap';
  else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    gesture = 'pinch';
    pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: camera.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
});
canvas.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (gesture === 'tap' && Math.hypot(p.x - p.sx, p.y - p.sy) > 8) gesture = 'pan';
  if (gesture === 'pan' && pointers.size === 1) camera.pan(dx, dy);
  if (gesture === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    camera.pan(mx - pinchStart.mx, my - pinchStart.my);
    pinchStart.mx = mx; pinchStart.my = my;
    camera.zoomAt(mx, my, pinchStart.zoom * Math.hypot(a.x - b.x, a.y - b.y) / pinchStart.dist);
  }
});
const pointerEnd = (e: PointerEvent, cancel: boolean) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if (gesture === 'tap' && !cancel && pointers.size === 0) tapPitch(e.clientX, e.clientY);
  if (pointers.size === 0) gesture = null;
  else if (gesture === 'pinch') gesture = 'pan';
};
canvas.addEventListener('pointerup', e => pointerEnd(e, false));
canvas.addEventListener('pointercancel', e => pointerEnd(e, true));
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  camera.zoomAt(e.clientX, e.clientY, camera.zoom * Math.exp(-e.deltaY * 0.0015));
}, { passive: false });
function tapPitch(x: number, y: number) {
  if (selectedCard >= 0) {
    const index = selectedCard;
    selectedCard = -1;
    playAt(index, x, y);
    return;
  }
  if (markFor >= 0) {
    const target = nearest(x, y, foe());
    if (target < 0) { message('没点中对方球员，已取消'); markFor = -1; return; }
    const check = match.canInstruct(me, markFor, 'man_mark', target);
    if (!check.ok) message(reasons[check.reason!] ?? check.reason!);
    else submit({ type: 'instruction', playerId: markFor, kind: 'man_mark', targetPlayerId: target });
    markFor = -1;
    return;
  }
  const id = nearest(x, y, me);
  if (id >= 0) openWheel(id); else closeWheel();
}
const camButton = byId<HTMLButtonElement>('cam');
camButton.onclick = () => { camera.toggleFull(); syncCamButton(); };
function syncCamButton() { camButton.textContent = camera.mode === 'full' ? '跟球' : '全场'; }

// ---------- 卡组 ----------
const dialog = byId<HTMLDialogElement>('deck-dialog');
let draft: CardId[] = [];
/** 经营卡组（规格 career-v1.md H 节）：只能用拥有的卡，存经营档。null = 友谊赛卡组。 */
let deckMode: { owned: string[]; save(d: CardId[]): void } | null = null;
function renderDeckGrid() {
  byId('deck-grid').replaceChildren(...cards.map(card => {
    const el = cardElement(card);
    el.setAttribute('aria-pressed', String(draft.includes(card.id)));
    el.dataset.card = card.id;
    if (deckMode && !deckMode.owned.includes(card.id)) {
      el.classList.add('locked'); el.disabled = true; el.title = '未拥有：开卡包或赢球三选一获得';
      return el;
    }
    el.onclick = () => {
      draft = draft.includes(card.id) ? draft.filter(c => c !== card.id) : draft.length < 8 ? [...draft, card.id] : draft;
      renderDeckGrid();
    };
    return el;
  }));
  byId('deck-count').textContent = `${draft.length}/8`;
  byId<HTMLButtonElement>('deck-apply').disabled = draft.length !== 8;
}
function showDeckDialog(current: CardId[]) {
  draft = [...current];
  byId('deck-title').textContent = deckMode ? `赛季卡组（8 张，已拥有 ${deckMode.owned.length}/24）` : '选择卡组（8 张，下一场生效）';
  byId('deck-default').hidden = !!deckMode;
  renderDeckGrid(); dialog.showModal?.(); dialog.open || dialog.setAttribute('open', '');
}
const openDeck = () => { deckMode = null; showDeckDialog(context ? context.deck : deck); };
/** 经营卡组编辑。 */
function openCareerDeck(owned: string[], current: CardId[], save: (d: CardId[]) => void) {
  deckMode = { owned, save };
  showDeckDialog(current);
}
byId('deck-edit').onclick = openDeck;
byId('deck-edit2').onclick = openDeck;
byId('deck-close').onclick = () => dialog.close();
byId('deck-default').onclick = () => { draft = [...presetDecks.player]; renderDeckGrid(); };
byId('deck-apply').onclick = () => {
  if (deckMode) {
    deckMode.save([...draft]);
    if (context) context.deck = [...draft];
    dialog.close();
    if (context && !started) restart();
    return;
  }
  deck = [...draft];
  try { localStorage.setItem('pf-deck', JSON.stringify(deck)); } catch { /* 无痕模式 */ }
  dialog.close();
  if (inSeasonScreens()) return; // 赛季主页/菜单里改卡组：下一场生效
  restart();
};

// ---------- 播放控制 ----------
play.onclick = () => {
  if (match.finished) return;
  if (online) {
    if (!started) { begin(); return; }
    const gate = online.lock.gate;
    if (gate >= 0 && !online.lock.isReady(gate, 'me')) {
      online.lock.ready(gate, performance.now());
      running = true;
      banner.hidden = true;
    }
    updateControls();
    return;
  }
  if (!started) { begin(); return; }
  running = !running;
  banner.hidden = true;
  updateControls();
};
function begin() {
  if (online) online.lock.ready(0, performance.now());
  started = true;
  running = true;
  overlay.hidden = true;
  updateControls();
}
byId('again').onclick = () => { restart(); };
byId('season-continue').onclick = () => {
  const ctx = context, result = seasonResult;
  if (!ctx || !result) return;
  context = null; seasonResult = null;
  showSeasonScreens();
  ctx.done(result);
};
byId('prematch-start').onclick = () => begin();
byId('prematch-back').onclick = () => { if (online) { leaveOnline(); return; } const ctx = context; context = null; showSeasonScreens(); ctx?.back(); };
byId('prematch-deck').onclick = () => { if (context?.openDeck) context.openDeck(); else openDeck(); };
/** 赛前浮层显示赛季各页（主菜单、主页等），比赛页面藏在后面。 */
function showSeasonScreens() {
  running = false; started = false;
  byId('prematch').hidden = true;
  byId('outro').hidden = true;
  byId('intro').hidden = false;
  overlay.hidden = false;
  updateControls();
}
const inSeasonScreens = () => !overlay.hidden && !byId('intro').hidden &&
  ['step-menu', 'step-online', 'step-season-new', 'step-draw', 'step-hub', 'step-end'].some(id => !byId(id).hidden);
/** 赛季主页「开始比赛」：建这一场并显示赛前浮层。 */
function playSeason(ctx: SeasonMatch) {
  context = ctx;
  seasonResult = null;
  restart();
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-speed]')) {
  button.onclick = () => {
    rate = Number(button.dataset.speed);
    for (const option of document.querySelectorAll('[data-speed]')) option.setAttribute('aria-pressed', String(option === button));
  };
}
function restart() {
  if (!seed.reportValidity() || seed.value === '') return;
  match = newMatch();
  animator = new Animator(match.sim.state);
  renderer.prepare(match.sim.state.players);
  prev = snapshot();
  camera = new Camera(measureView());
  running = false; started = false;
  accumulator = 0; vclock = 0; freezeUntil = 0; slowUntil = 0;
  engineCursor = matchCursor = 0;
  intervalAck = false;
  selectedCard = -1;
  pendingCard = false;
  handSignature = rosterSignature = '';
  closeWheel();
  banner.hidden = true;
  hideInjury();
  penaltyShot = false;
  byId('log').replaceChildren();
  byId('outro').hidden = true;
  difficulty.disabled = difficulty2.disabled = seed.disabled = !!context || !!online;
  byId('speed').hidden = !!online;
  byId('reset').textContent = online ? '离开对战' : '重新开始';
  byId('prematch-deck').hidden = !!online;
  byId('prematch-back').textContent = online ? '离开' : '‹ 赛季主页';
  if (online) {
    rate = 1;
    const [h, a] = online.start.clubs;
    byId('intro').hidden = true;
    byId('prematch').hidden = false;
    byId('prematch-title').textContent = '在线对战';
    byId('prematch-vs').textContent = `${h.name}（主）对 ${a.name}（客）`;
    byId('prematch-meta').textContent = `你执教 ${online.start.clubs[me].name}，双方都点「开始比赛」后开球`;
  } else if (context) {
    byId('intro').hidden = true;
    byId('prematch').hidden = false;
    byId('prematch-title').textContent = context.title;
    const [h, a] = context.venue === 'away' ? [context.opponent, context.player] : [context.player, context.opponent];
    byId('prematch-vs').textContent = context.venue === 'neutral' ? `${h.name} 对 ${a.name}（中立场地）` : `${h.name}（主）对 ${a.name}（客）`;
    const tie = context.fixture.tie ? context.season.fixtures.find(f => f.tie === context!.fixture.tie && f.id !== context!.fixture.id && f.result) : undefined;
    byId('prematch-meta').textContent = (tie ? `首回合 ${tie.result!.score[0]}–${tie.result!.score[1]}（${tie.home === context.player.id ? context.player.short : context.opponent.short} 主场）· ` : '')
      + `对手难度 ${{ easy: '简单', normal: '普通', hard: '困难' }[context.level]}`;
  } else {
    byId('prematch').hidden = true;
    byId('intro').hidden = false;
    setup.open();
  }
  overlay.hidden = false;
  message('');
  syncAll(performance.now());
  updateControls();
  syncCamButton();
}
byId('reset').onclick = () => { toggleDrawer(false); if (online) leaveOnline(); else restart(); };
difficulty.onchange = () => { difficulty2.value = difficulty.value; restart(); };
difficulty2.onchange = () => { difficulty.value = difficulty2.value; restart(); };

function updateControls() {
  play.disabled = match.finished;
  play.textContent = !started ? '开始' : running ? '暂停' : '继续';
  if (online) {
    const gate = online.lock.gate;
    const mine = gate >= 0 && online.lock.isReady(gate, 'me');
    play.disabled = match.finished || online.ended || !(gate >= 0 && !mine && (gate === 0 || !running));
    play.textContent = !started ? '开始' : gate === 1 && !mine ? '准备好了' : mine ? '等对方…' : '对战中';
  }
  byId<HTMLButtonElement>('sub-send').disabled = match.finished;
}

const time = (seconds: number) => {
  const n = Math.floor(seconds);
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
};

// ---------- 画面 ----------
let alpha = 0;
let frozen = false; // 进球定格：显示进球前一 tick
function displayPlayers() {
  const s = match.sim.state;
  const k = frozen ? 0 : alpha;
  return s.players.filter(p => p.onPitch).map(p => {
    const a = prev.players[p.id];
    const far = Math.abs(p.x - a.x) + Math.abs(p.y - a.y) > 4; // 瞬移（开球、换人）不插值
    return { id: p.id, team: p.team, number: p.number, goalkeeper: p.goalkeeper, label: shortName(p.id), injured: !!p.injured,
      x: far && !frozen ? p.x : a.x + (p.x - a.x) * k, y: far && !frozen ? p.y : a.y + (p.y - a.y) * k };
  });
}
let ballRoll = 0;
function drawState(): DrawState {
  const s = match.sim.state;
  const k = frozen ? 0 : alpha;
  const b = s.ball, pb = prev.ball;
  const jump = Math.abs(b.x - pb.x) + Math.abs(b.y - pb.y) > 6;
  const ball = frozen ? { ...pb } : jump ? { x: b.x, y: b.y, z: b.z } : { x: pb.x + (b.x - pb.x) * k, y: pb.y + (b.y - pb.y) * k, z: pb.z + (b.z - pb.z) * k };
  const players = displayPlayers().map(p => ({ ...p, pose: animator.pose(p.id, vclock) }));
  const instructed = match.instructed(me).map(id => {
    const ins = s.players[id].instruction;
    const m = ins?.mark != null ? players.find(q => q.id === ins.mark) : undefined;
    return { id, mark: m ? { x: m.x, y: m.y } : null };
  });
  const labels = camera.zoom >= LABEL_ZOOM ? players.map(p => p.id)
    : [...new Set([b.owner, wheelPlayer, markFor, ...match.instructed(me)].filter(id => id >= 0))];
  return { players, ball: { ...ball, roll: ballRoll }, selected: wheelPlayer, marking: markFor, instructed, labels };
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  dpr = Math.min(3, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const v = measureView();
  const c = camera.view;
  if (v.width !== c.width || v.height !== c.height || v.top !== c.top || v.bottom !== c.bottom) camera.resize(v);
}
window.addEventListener('resize', resize);

function log(text: string) {
  const line = document.createElement('div');
  line.textContent = text;
  const box = byId('log');
  box.prepend(line);
  while (box.childElementCount > 40) box.lastElementChild!.remove();
}
/** 处理新事件；返回 true 表示进球（要定格）。 */
function syncEvents(now: number) {
  const s = match.sim.state;
  let goal = false;
  for (; engineCursor < s.events.length; engineCursor++) {
    const e = s.events[engineCursor];
    if (e.type === 'goal') {
      goal = true;
      freezeUntil = now + GOAL_FREEZE / Math.max(1, rate / 2);
      camera.highlight(prev.ball.x, prev.ball.y, GOAL_FREEZE / 1000);
    }
    if (e.type === 'red' || e.type === 'yellow') {
      slowUntil = now + SLOW_MS;
      const p = s.players[e.player!];
      camera.highlight(p.x, p.y, SLOW_MS / 1000);
    }
    // 音效（规格 polish-v1.md D2）。
    if (e.type === 'goal') {
      sfx.play('goal');
      // 动效：比分弹跳 + 进球横幅（定格结束滑出）。
      animate(byId('score'), [{ transform: 'scale(1)' }, { transform: 'scale(1.6)' }, { transform: 'scale(.9)' }, { transform: 'scale(1)' }], 600);
      const gb = byId('goal-banner');
      gb.textContent = `${e.reason === 'penalty' ? '点球破门！' : '进球！'} ${names(e.team!)} ${e.player === undefined ? '' : who(e.player)}`;
      gb.hidden = false;
      animate(gb, [{ opacity: 0, transform: 'translate(-50%, -24px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], 250);
    }
    else if (e.type === 'save') sfx.play('save');
    // 第 8 步：点球与伤病（规格 injury-penalty-v1.md E 节）。
    if (e.type === 'penalty') {
      sfx.play('whistle');
      camera.highlight(e.x!, e.y!, 6);
      flashBanner(`点球！ ${names(e.team!)}${e.player === undefined ? '' : ' · 主罚 ' + who(e.player)}`);
    }
    if (e.type === 'shot') penaltyShot = e.reason === 'penalty';
    else if (penaltyShot && (e.type === 'save' || e.type === 'out' || e.type === 'goal')) {
      if (e.type === 'save') message(e.success ? '点球被门将抱住！' : '点球被扑出！');
      if (e.type === 'out') message('点球罚失！');
      penaltyShot = false;
    }
    if (e.type === 'injury') {
      sfx.play('whistle');
      if (e.team === me && s.players[e.player!].onPitch) showInjury(e.player!);
    }
    else if (e.type === 'yellow' || e.type === 'red') sfx.play('foul_card');
    else if (e.type === 'kickoff' || e.type === 'foul' || e.type === 'offside') sfx.play('whistle');
    else if (e.type === 'half_time') sfx.play('whistle_long', { count: 2 });
    else if (e.type === 'full_time') sfx.play('whistle_long', { count: 3 });
    if (e.type in eventNames) log(`${time(e.clock)} ${eventNames[e.type]}${e.team === undefined ? '' : ' · ' + names(e.team)}${e.player === undefined ? '' : ' ' + who(e.player)}`);
  }
  for (; matchCursor < match.state.events.length; matchCursor++) {
    const e = match.state.events[matchCursor];
    const clock = time(e.tick * 2700 / s.halfTicks);
    if (e.type === 'card_played') {
      log(`${clock} ${names(e.team)}打出「${cardById[e.card!].name}」`);
      if (e.team === me) sfx.play('card');
      if (e.team === me) pendingCard = false;
    } else if (e.type === 'card_triggered') log(`${clock} ${names(e.team)}「${cardById[e.card!].name}」生效`);
    else if (e.type === 'rejected' && e.source === 'player') {
      if (e.command === 'playCard') pendingCard = false;
      message('未执行：' + (reasons[e.reason!] ?? e.reason));
    }
  }
  return goal;
}

function syncAll(now: number) {
  const s = match.sim.state;
  if (injuredShown >= 0 && !s.players[injuredShown].onPitch) hideInjury();
  byId('score').textContent = s.score.join('–');
  byId('clock').textContent = time(s.clock);
  byId('phase').textContent = { first: '上半场', interval: '中场休息', second: '下半场', finished: '全场结束' }[s.phase];
  const [a, b] = match.sim.getStats();
  byId('stats').textContent = `控球 ${a.possession.toFixed(0)}% / ${b.possession.toFixed(0)}% · 射门 ${a.shots} / ${b.shots} · ${online ? '对手' : '电脑'}能量 ${(match.state.sides[foe()].energy / ENERGY_UNIT).toFixed(1)}`;
  const side = match.state.sides[me];
  const energy = side.energy / ENERGY_UNIT;
  const cells = byId('energy-cells');
  if (!cells.childElementCount) for (let i = 0; i < 10; i++) {
    const c = document.createElement('div'); c.className = 'cell'; c.append(document.createElement('i')); cells.append(c);
  }
  const whole = Math.floor(energy);
  if (whole > lastWhole && whole > 0) animate(cells.children[whole - 1] as HTMLElement, [{ opacity: 0.4 }, { opacity: 1 }], 300);
  lastWhole = whole;
  [...cells.children].forEach((c, i) => {
    (c.firstElementChild as HTMLElement).style.height = Math.max(0, Math.min(1, energy - i)) * 100 + '%';
  });
  byId('energy-text').textContent = `${energy.toFixed(1)} / ${ENERGY_MAX / ENERGY_UNIT}`;
  const chips = (team: 0 | 1) => match.state.sides[team].active.map(x => {
    const chip = document.createElement('span');
    chip.className = team !== me ? 'chip foe' : 'chip';
    const left = x.armed ? '待命' : Math.max(0, Math.ceil((x.expires - match.tick) * DT)) + ' 秒';
    chip.textContent = (team !== me ? (online ? '对手·' : '电脑·') : '') + cardById[x.card].name + ' ' + left;
    return chip;
  });
  byId('active').replaceChildren(...chips(me), ...chips(foe()));
  const instructed = match.instructed(me).map(id => who(id));
  byId('instructed').textContent = `带指令：${instructed.join('、') || '无'}（${instructed.length}/${INSTRUCTION_LIMIT}）`;
  syncHand();
  syncTactics();
  syncRoster();
  syncWheel();
  byId('slow').hidden = !(running && now < slowUntil);
}

/** 终场浮层；赛季比赛先算结果（含点球大战），「继续」交回赛季主页。 */
function showOutro() {
  running = false;
  const s = match.sim.state;
  byId('final').textContent = `${sides[0].club.short} ${s.score[0]}–${s.score[1]} ${sides[1].club.short}`;
  const [a, b] = match.sim.getStats();
  byId('final-stats').textContent = `控球 ${a.possession.toFixed(0)}% / ${b.possession.toFixed(0)}% · 射门 ${a.shots} / ${b.shots}`;
  const pens = byId('final-pens');
  pens.hidden = true;
  byId('again').hidden = !!context || !!online;
  byId('season-continue').hidden = !context;
  byId('online-exit').hidden = !online;
  byId('outro-title').textContent = online ? '在线对战 · 全场结束' : context ? `${context.title} · 全场结束` : '全场结束';
  if (context) {
    const homeTeam: 0 | 1 = context.fixture.home === context.player.id ? 0 : 1;
    const ids = [sides[0].cards.map(c => c.id), sides[1].cards.map(c => c.id)] as const;
    seasonResult = resultFromState(s, ids, homeTeam, context.pens, 0);
    if (seasonResult.pens) {
      // 换回玩家视角（0 队在左）。
      const mine = homeTeam === 0 ? 0 : 1;
      const k = [seasonResult.pens.kicks[mine], seasonResult.pens.kicks[1 - mine]];
      const [x, y] = homeTeam === 0 ? shootoutScore(seasonResult.pens) : shootoutScore(seasonResult.pens).reverse();
      pens.textContent = `点球大战 ${x}–${y}　${sides[0].club.short} ${k[0].map(v => (v ? '✓' : '✗')).join('')}　${sides[1].club.short} ${k[1].map(v => (v ? '✓' : '✗')).join('')}`;
      pens.hidden = false;
    }
  }
  byId('intro').hidden = true;
  byId('prematch').hidden = true;
  byId('outro').hidden = false;
  overlay.hidden = false;
}

function hideGoalBanner() {
  const gb = byId('goal-banner');
  if (gb.hidden) return;
  const a = animate(gb, [{ opacity: 1, transform: 'translate(-50%, 0)' }, { opacity: 0, transform: 'translate(-50%, -24px)' }], 250);
  if (a) a.onfinish = () => { gb.hidden = true; }; else gb.hidden = true;
}
/** 出牌飞卡：复制卡面从卡栏飞向落点并淡出。 */
function flyCard(index: number, x: number, y: number) {
  if (reducedMotion()) return;
  const src = handEls[index];
  if (!src) return;
  const r = src.getBoundingClientRect();
  const ghost = src.cloneNode(true) as HTMLElement;
  ghost.classList.add('fly-card');
  Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  document.body.append(ghost);
  const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
  const a = animate(ghost, [{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.4)`, opacity: 0 }], 300);
  if (a) a.onfinish = () => ghost.remove(); else ghost.remove();
}
const stats = { frames: 0, drawMs: [] as number[] };
function frame(now: number) {
  const elapsed = last ? Math.min(250, now - last) : 0;
  last = now;
  resize();
  if (running) {
    const slow = now < slowUntil ? 0.25 : 1;
    if (now < freezeUntil) {
      vclock += elapsed / (DT * 1000) * Math.min(rate, 2);
    } else {
      if (frozen) { frozen = false; prev = snapshot(); hideGoalBanner(); }
      accumulator += elapsed * rate * slow;
      vclock += elapsed / (DT * 1000) * rate * slow;
      while (accumulator >= DT * 1000 && !match.finished) {
        if (online && !online.lock.canStep()) { accumulator = Math.min(accumulator, DT * 1000 * 3); break; }
        prev = snapshot();
        if (online) online.lock.step(performance.now()); else match.step();
        const kicked = match.sim.state.ball.flight;
        if (kicked && kicked.at === match.sim.state.tick - 1) sfx.play('kick');
        animator.update(match.sim.state, vclock);
        accumulator -= DT * 1000;
        if (syncEvents(now)) { frozen = true; accumulator = 0; break; }
        if (now < slowUntil) accumulator = Math.min(accumulator, DT * 1000);
        if (match.sim.state.phase === 'interval' && !intervalAck) {
          intervalAck = true;
          running = false;
          accumulator = 0;
          banner.textContent = online ? '中场休息：可以调整战术、换人，点「准备好了」，双方都准备好就开始下半场'
            : '中场休息：可以调整战术、换人、出牌，点「继续」开始下半场';
          banner.hidden = false;
          break;
        }
      }
      alpha = Math.min(1, accumulator / (DT * 1000));
      const b = match.sim.state.ball;
      ballRoll += Math.hypot(b.vx, b.vy) * elapsed / 1000 * rate / 0.35;
    }
    if (match.finished && !frozen) showOutro();
    updateControls();
  } else syncEvents(now);
  if (online) syncOnline(performance.now()); // 联机用真实时钟（收消息也是真实时钟）
  if (queuedAt >= 0 && match.tick > queuedAt) {
    queuedAt = -1;
    if (byId('message').textContent!.startsWith('已排队')) message('');
  }
  const ds = drawState();
  const ball = match.sim.state.ball;
  camera.update(elapsed / 1000, frozen ? { x: prev.ball.x, y: prev.ball.y, vx: 0, vy: 0 } : { x: ds.ball.x, y: ds.ball.y, vx: ball.vx, vy: ball.vy });
  syncCamButton();
  const t0 = performance.now();
  renderer.draw(ctx, camera, ds, dpr);
  stats.drawMs.push(performance.now() - t0);
  if (stats.drawMs.length > 600) stats.drawMs.shift();
  stats.frames++;
  syncAll(now);
  // 氛围声：比赛进行中（没有浮层）才响，球离球门越近越响。
  sfx.ambient(running && !match.finished && overlay.hidden, Math.max(0, (Math.abs(ball.x) - 17.5) / 35));
  requestAnimationFrame(frame);
}

// 测试钩子（tests/game-check.cjs 使用）
(window as unknown as { game: object }).game = {
  match: () => match, camera: () => camera, renderer, stats, sfx, renderSound, soundDuration: SOUND_DURATION, hashMatch: () => hashMatch(match),
  screenOf: (id: number) => { const p = displayPlayers().find(q => q.id === id); return p ? camera.toScreen(p.x, p.y, 0.9) : null; },
  fitZoom: () => fitZoom(camera.view), frozen: () => frozen,
  online: () => online, me: () => me, submit: (cmd: Cmd) => submit(cmd), cardTarget: (id: CardId) => cardById[id].target,
  sides: () => sides, labels: () => renderer.lastLabels, setup: () => setup.state,
  seasonUI: () => seasonUI, context: () => context, seasonResult: () => seasonResult,
  /** 立即把当前比赛跑到终场并显示终场浮层（测试用）。 */
  finishNow: () => {
    if (!started) begin();
    while (!match.finished) match.step();
    engineCursor = match.sim.state.events.length;
    matchCursor = match.state.events.length;
    frozen = false;
    showOutro();
    syncAll(performance.now());
    updateControls();
  },
};

// 声音开关（主菜单 + 比赛抽屉），按钮点击音。
const soundButtons = [byId<HTMLButtonElement>('menu-sound'), byId<HTMLButtonElement>('sound-toggle')];
function syncSound() {
  for (const b of soundButtons) { b.textContent = `声音：${sfx.enabled ? '开' : '关'}`; b.setAttribute('aria-pressed', String(sfx.enabled)); }
}
for (const b of soundButtons) b.onclick = () => { sfx.setEnabled(!sfx.enabled); syncSound(); };
syncSound();
document.addEventListener('click', e => { if ((e.target as Element | null)?.closest?.('button')) sfx.play('click'); }, true);

const seasonUI = initSeasonUI({
  play: playSeason,
  openDeck,
  openCareerDeck,
  tacticCard: (id: string) => cardElement(cardById[id]),
  editLineup: (club, done, options) => { byId('prematch').hidden = true; byId('intro').hidden = false; setup.editLineup(club, done, options); },
  friendly: () => { context = null; restart(); },
});
seasonUI.openMenu();
byId('club-menu').onclick = () => seasonUI.openMenu();

// ---------- 在线对战（规格 online-v1.md） ----------
const onlineUI = initOnlineUI({
  lineupOf: club => loadLineup(club),
  editLineup: (club, done) => setup.editLineup(club, done),
  deck: () => [...deck],
  start: startOnline,
  menu: () => seasonUI.openMenu(),
});
byId('menu-online').onclick = () => onlineUI.open();
/** 握手完成：建锁步比赛，显示赛前浮层。 */
function startOnline(start: OnlineStart) {
  const now = performance.now();
  const [h, g] = start.hellos;
  const lock = new Lockstep(onlineOptions(start.seed, [h.team, g.team], [h.deck, g.deck]), start.role, msg => start.link.send(msg), now);
  online = { lock, link: start.link, start, ended: false };
  me = start.role;
  start.link.onmessage = msg => lock.receive(msg, performance.now());
  start.link.onclose = () => lock.fail('closed');
  context = null;
  seasonResult = null;
  restart();
}
const netErrors: Record<NetError, string> = {
  left: '对方离开了对战', timeout: '对方掉线了（10 秒没有回应）', closed: '和对方的连接断开了',
  desync: '两边比赛不同步，本场作废', protocol: '收到无效数据，本场作废',
};
/** 每帧：心跳、掉线判断、等待提示。 */
function syncOnline(now: number) {
  const o = online!;
  const lock = o.lock;
  const err = lock.pulse(now);
  if (err && !o.ended && (!match.finished || err === 'desync')) netEnded(err);
  const gate = lock.gate;
  const waiting = !o.ended && started && (lock.waiting || (gate >= 0 && lock.isReady(gate, 'me')));
  if (!waiting) waitSince = 0; else if (!waitSince) waitSince = now;
  const box = byId('net-wait');
  box.hidden = !(waitSince && now - waitSince > 1000);
  if (!box.hidden) box.textContent = gate === 0 ? '等对方点「开始比赛」…' : gate === 1 ? '等对方准备好…' : '等待对方…';
  if (gate === 1 && !lock.isReady(1, 'them') && lock.isReady(1, 'me')) banner.hidden = true;
}
/** 联机中断：停赛并显示原因。 */
function netEnded(err: NetError) {
  const o = online!;
  o.ended = true;
  running = false;
  o.link.close();
  byId('net-wait').hidden = true;
  closeWheel();
  hideInjury();
  const s = match.sim.state;
  byId('outro-title').textContent = '对战中断';
  byId('final').textContent = `${sides[0].club.short} ${s.score[0]}–${s.score[1]} ${sides[1].club.short}`;
  byId('final-stats').textContent = netErrors[err];
  byId('final-pens').hidden = true;
  byId('again').hidden = true;
  byId('season-continue').hidden = true;
  byId('online-exit').hidden = false;
  byId('intro').hidden = true;
  byId('prematch').hidden = true;
  byId('outro').hidden = false;
  overlay.hidden = false;
  updateControls();
}
/** 主动离开 / 终场回菜单。 */
function leaveOnline() {
  if (online) {
    if (!online.ended) online.lock.leave(performance.now());
    const link = online.link;
    setTimeout(() => link.close(), 300); // 让「离开」消息先发出去
  }
  online = null;
  me = 0;
  byId('net-wait').hidden = true;
  showSeasonScreens();
  byId('outro').hidden = true;
  restartQuiet();
  seasonUI.openMenu();
}
/** 回到单人状态（不打开友谊赛页）。 */
function restartQuiet() {
  byId('speed').hidden = false;
  byId('reset').textContent = '重新开始';
  byId('prematch-deck').hidden = false;
  byId('prematch-back').textContent = '‹ 赛季主页';
}
byId('online-exit').onclick = () => leaveOnline();
resize();
camera.resize(measureView());
syncAll(performance.now());
updateControls();
requestAnimationFrame(frame);
byId('injury-keep').onclick = () => hideInjury();
