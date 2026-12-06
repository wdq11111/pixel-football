/// <reference types="vite/client" />
// 调试观察器 · 第 2 步：实时指挥 + 战术卡（规格 docs/specs/command-cards-v1.md I 节）。
// 所有操作都走 match.submit；我方 = 蓝队（team 0），对手 = 教练 AI（team 1）。
import { DT, X, Y, POST, formations } from '../sim/index';
import type { Formation, Instruction, Tactics } from '../sim/index';
import { cardById, cards, presetDecks, validateDeck } from '../sim/cards';
import type { Card, CardId } from '../sim/cards';
import type { CoachLevel } from '../sim/coach';
import { ENERGY_MAX, ENERGY_UNIT, INSTRUCTION_LIMIT, Match, SUB_LIMIT } from '../sim/match';
import type { MatchCommand } from '../sim/match';
import frameUrl from '../../assets/pixel/03-卡牌边框/15-战术卡边框.png';

type Cmd = MatchCommand extends unknown ? (MatchCommand extends infer C ? C extends MatchCommand ? Omit<C, 'team' | 'tick'> : never : never) : never;
const art = import.meta.glob('../../assets/pixel/05-战术卡插图/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const artFor = (card: Card) => art['../../assets/pixel/05-战术卡插图/' + card.art];

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const canvas = byId<HTMLCanvasElement>('pitch');
const ctx = canvas.getContext('2d')!;
const play = byId<HTMLButtonElement>('play');
const seed = byId<HTMLInputElement>('seed');
const difficulty = byId<HTMLSelectElement>('difficulty');
const wheel = byId('wheel');
const banner = byId('banner');
const ghost = byId<HTMLImageElement>('ghost');
const colors = ['#4c9df5', '#ed756d'];
const names = ['我方', '电脑'];
const eventNames: Record<string, string> = {
  goal: '进球', yellow: '黄牌', red: '红牌', substitution: '换人', half_time: '半场结束', full_time: '全场结束',
  shot: '射门', save: '扑救', foul: '犯规', offside: '越位', free_kick: '任意球', goal_kick: '球门球', kickoff: '开球',
  pass: '传球', out: '出界', corner: '角球', throw_in: '界外球', indirect_free_kick: '间接任意球', command_rejected: '指令未执行',
};
const reasons: Record<string, string> = {
  energy: '能量不够', cooldown: '还在冷却', limit: `同时最多 ${INSTRUCTION_LIMIT} 名球员带指令`, subs: `换人已满 ${SUB_LIMIT} 次`,
  target: '要拖到一名对方球员身上', noop: '已经是这个设置了', player: '这名球员现在不能操作', finished: '比赛已结束',
  hand: '这张卡已不在手里', value: '无效设置', kind: '无效指令',
};
const kindNames: Record<string, string> = { sustained: '持续 30 秒', oneshot: '下次定位球', formation: '变阵 30 秒' };

let deck: CardId[] = loadDeck();
let match = newMatch();
let running = false;
let rate = 1;
let accumulator = 0;
let last = 0;
let slowUntil = 0;
let engineCursor = 0;
let matchCursor = 0;
let intervalAck = false;
let selectedCard = -1;
let pendingCard = false;
let wheelPlayer = -1;
let markFor = -1;
let width = 0, height = 0, scale = 1;
let queuedAt = -1;

function loadDeck(): CardId[] {
  try {
    const saved = JSON.parse(localStorage.getItem('pf-deck') ?? 'null');
    validateDeck(saved);
    return saved;
  } catch { return [...presetDecks.player]; }
}

function newMatch() {
  const level = difficulty.value as CoachLevel;
  const value = Number(seed.value);
  return new Match({
    seed: Number.isInteger(value) && value >= 0 && value <= 0xffffffff ? value : 42,
    decks: [deck, [...presetDecks[level as 'easy' | 'normal' | 'hard']]], coaches: [null, level],
  });
}
(window as unknown as { viewer: object }).viewer = { match: () => match, pick: (x: number, y: number) => nearest(x, y, 0), size: () => [width, height, scale] };

function message(text: string) { byId('message').textContent = text; }
function submit(cmd: Cmd) {
  if (match.finished) return false;
  match.submit({ ...cmd, team: 0, tick: match.tick } as MatchCommand);
  queuedAt = match.tick;
  if (!running) message('已排队，继续播放后执行');
  return true;
}

// ---------- 战术与换人 ----------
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
    const check = match.canTactic(0, field, value);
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
  const t = match.sim.state.tactics[0];
  const ready = match.state.sides[0].tacticReady;
  for (const { field, select, cool } of tacticSelects) {
    const left = Math.max(0, (ready[field] ?? 0) - match.tick);
    cool.textContent = left ? `冷却 ${Math.ceil(left * DT)} 秒` : '';
    select.disabled = match.finished || left > 0;
    if (force || document.activeElement !== select) select.value = String(t[field]);
  }
}

let rosterSignature = '';
function syncRoster() {
  const players = match.sim.state.players.filter(p => p.team === 0);
  const signature = players.map(p => `${p.id}:${p.onPitch}:${p.used}`).join(',') + match.state.sides[0].subsUsed;
  if (signature === rosterSignature) return;
  rosterSignature = signature;
  const out = byId<HTMLSelectElement>('sub-out');
  const into = byId<HTMLSelectElement>('sub-in');
  out.replaceChildren(...players.filter(p => p.onPitch).map(p => new Option(`${p.number} 号 ${p.role}`, String(p.id))));
  into.replaceChildren(...players.filter(p => !p.onPitch && !p.used && !p.sentOff)
    .map(p => new Option(`${p.number} 号${p.goalkeeper ? ' 门将' : ''}`, String(p.id))));
  byId('sub-count').textContent = `${match.state.sides[0].subsUsed}/${SUB_LIMIT}`;
}
byId('sub-send').onclick = () => {
  const out = Number(byId<HTMLSelectElement>('sub-out').value);
  const into = Number(byId<HTMLSelectElement>('sub-in').value);
  const check = match.canSubstitute(0, out, into);
  if (!check.ok) { message(reasons[check.reason!] ?? check.reason!); return; }
  submit({ type: 'substitute', outPlayerId: out, inPlayerId: into });
};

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
  const side = match.state.sides[0];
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

function pitchPoint(clientX: number, clientY: number) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left - canvas.clientLeft;
  const y = clientY - rect.top - canvas.clientTop;
  return { x, y, inside: x >= 0 && y >= 0 && x <= canvas.clientWidth && y <= canvas.clientHeight };
}
function nearest(clientX: number, clientY: number, team?: 0 | 1) {
  resize();
  const { x, y } = pitchPoint(clientX, clientY);
  let best = Infinity, id = -1;
  for (const p of match.sim.state.players) {
    if (!p.onPitch || (team !== undefined && p.team !== team)) continue;
    const dx = x - screenX(p.x), dy = y - screenY(p.y);
    if (Math.abs(dx) > 24 || Math.abs(dy) > 24) continue;
    if (dx * dx + dy * dy < best) { best = dx * dx + dy * dy; id = p.id; }
  }
  return id;
}

function playAt(index: number, clientX: number, clientY: number) {
  const id = match.state.sides[0].hand[index];
  const card = cardById[id];
  if (pendingCard) { message('上一张卡还在排队'); return; }
  let target: number | undefined;
  if (card.target === 'opponent') {
    target = nearest(clientX, clientY, 1);
    if (target < 0) { message(reasons.target); return; }
  }
  const check = match.canPlay(0, index, target);
  if (!check.ok) { message(reasons[check.reason!] ?? check.reason!); return; }
  if (submit({ type: 'playCard', handIndex: index, ...(target === undefined ? {} : { targetPlayerId: target }) })) {
    pendingCard = true;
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
      ghost.src = artFor(cardById[match.state.sides[0].hand[index]]);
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
      if (pitchPoint(e.clientX, e.clientY).inside) playAt(index, e.clientX, e.clientY);
      else message('已取消');
    } else {
      selectedCard = selectedCard === index ? -1 : index;
      if (selectedCard >= 0) message(`点球场打出「${cardById[match.state.sides[0].hand[index]].name}」`);
    }
  };
  el.addEventListener('pointerup', e => end(e, false));
  el.addEventListener('pointercancel', e => end(e, true));
}

// ---------- 指令轮盘 ----------
const wheelItems: [Instruction | null, string, number, number][] = [
  ['forward_run', '前插', 0, -66], ['drop_deep', '回撤接应', 0, 66], ['man_mark', '盯防某人', -96, 0],
  ['hold_position', '坚守位置', 96, 0], [null, '取消指令', 0, 122],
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
        message('点一名红队球员作为盯防目标');
        return;
      }
      const check = match.canInstruct(0, id, kind);
      if (!check.ok) { message(reasons[check.reason!] ?? check.reason!); return; }
      submit({ type: 'instruction', playerId: id, kind });
      closeWheel();
    };
    wheel.append(b);
  }
  const hint = document.createElement('span');
  hint.className = 'hint';
  hint.style.top = '-106px';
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
  const left = Math.max(0, (match.state.sides[0].instructionReady[p.id] ?? 0) - match.tick);
  const full = !match.instructed(0).includes(p.id) && match.instructed(0).length >= INSTRUCTION_LIMIT;
  for (const b of wheel.querySelectorAll<HTMLButtonElement>('button')) {
    if (b.dataset.kind === 'cancel') continue;
    b.disabled = left > 0 || full || match.finished;
    b.textContent = left > 0 ? `${b.dataset.label} ${Math.ceil(left * DT)}秒` : b.dataset.label!;
  }
  wheel.querySelector<HTMLElement>('.hint')!.textContent = `${p.number} 号` +
    (p.instruction ? ' · 当前指令中' : '') + (full ? ' · 名额已满' : '');
  wheel.style.left = Math.min(width - 100, Math.max(100, screenX(p.x))) + 'px';
  wheel.style.top = Math.min(height - 145, Math.max(125, screenY(p.y))) + 'px';
}

document.addEventListener('pointerdown', event => {
  const target = event.target as Node;
  if (wheelPlayer >= 0 && !wheel.contains(target) && target !== canvas) closeWheel();
});
canvas.addEventListener('pointerup', event => {
  if (selectedCard >= 0) {
    const index = selectedCard;
    selectedCard = -1;
    playAt(index, event.clientX, event.clientY);
    return;
  }
  if (markFor >= 0) {
    const target = nearest(event.clientX, event.clientY, 1);
    if (target < 0) { message('没点中红队球员，已取消'); markFor = -1; return; }
    const check = match.canInstruct(0, markFor, 'man_mark', target);
    if (!check.ok) message(reasons[check.reason!] ?? check.reason!);
    else submit({ type: 'instruction', playerId: markFor, kind: 'man_mark', targetPlayerId: target });
    markFor = -1;
    return;
  }
  const id = nearest(event.clientX, event.clientY, 0);
  if (id >= 0) openWheel(id); else closeWheel();
});

// ---------- 卡组 ----------
const dialog = byId<HTMLDialogElement>('deck-dialog');
let draft: CardId[] = [];
function renderDeckGrid() {
  byId('deck-grid').replaceChildren(...cards.map(card => {
    const el = cardElement(card);
    el.setAttribute('aria-pressed', String(draft.includes(card.id)));
    el.onclick = () => {
      draft = draft.includes(card.id) ? draft.filter(c => c !== card.id) : draft.length < 8 ? [...draft, card.id] : draft;
      renderDeckGrid();
    };
    return el;
  }));
  byId('deck-count').textContent = `${draft.length}/8`;
  byId<HTMLButtonElement>('deck-apply').disabled = draft.length !== 8;
}
byId('deck-edit').onclick = () => { draft = [...deck]; renderDeckGrid(); dialog.showModal?.(); dialog.open || dialog.setAttribute('open', ''); };
byId('deck-close').onclick = () => dialog.close();
byId('deck-default').onclick = () => { draft = [...presetDecks.player]; renderDeckGrid(); };
byId('deck-apply').onclick = () => {
  deck = [...draft];
  try { localStorage.setItem('pf-deck', JSON.stringify(deck)); } catch { /* 无痕模式 */ }
  dialog.close();
  restart();
};

// ---------- 播放控制 ----------
play.onclick = () => {
  if (match.finished) return;
  running = !running;
  banner.hidden = true;
  updateControls();
};
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-speed]')) {
  button.onclick = () => {
    rate = Number(button.dataset.speed);
    for (const option of document.querySelectorAll('[data-speed]')) option.setAttribute('aria-pressed', String(option === button));
  };
}
function restart() {
  if (!seed.reportValidity() || seed.value === '') return;
  match = newMatch();
  running = false;
  accumulator = 0;
  engineCursor = matchCursor = 0;
  intervalAck = false;
  selectedCard = -1;
  pendingCard = false;
  slowUntil = 0;
  handSignature = rosterSignature = '';
  closeWheel();
  banner.hidden = true;
  byId('log').replaceChildren();
  message('');
  syncAll(performance.now());
  updateControls();
}
byId('reset').onclick = restart;
difficulty.onchange = restart;

function updateControls() {
  play.disabled = match.finished;
  play.textContent = running ? '暂停' : match.tick ? '继续' : '开始';
  byId<HTMLButtonElement>('sub-send').disabled = match.finished;
}

const time = (seconds: number) => {
  const n = Math.floor(seconds);
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
};
const screenX = (x: number) => width / 2 + x * scale;
const screenY = (y: number) => height / 2 + y * scale;

function resize() {
  if (width === canvas.clientWidth && height === canvas.clientHeight) return;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  scale = Math.min(width / 115, height / 77) || 1;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(resize).observe(canvas);

function dot(x: number, y: number, radius: number, fill: string, border?: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (border) { ctx.strokeStyle = border; ctx.stroke(); }
}
function draw() {
  resize();
  ctx.clearRect(0, 0, width, height);
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 ? '#35754c' : '#3b8252';
    ctx.fillRect(screenX(-X + i * X / 6), screenY(-Y), X * scale / 6 + 0.3, Y * 2 * scale);
  }
  ctx.strokeStyle = '#d5efda';
  ctx.lineWidth = Math.max(1, scale * 0.24);
  ctx.strokeRect(screenX(-X), screenY(-Y), X * 2 * scale, Y * 2 * scale);
  ctx.beginPath(); ctx.moveTo(screenX(0), screenY(-Y)); ctx.lineTo(screenX(0), screenY(Y)); ctx.stroke();
  ctx.beginPath(); ctx.arc(screenX(0), screenY(0), 9.15 * scale, 0, Math.PI * 2); ctx.stroke();
  for (const side of [-1, 1]) {
    const box = (inset: number, radius: number) =>
      ctx.strokeRect(screenX(side === 1 ? X - inset : -X), screenY(-radius), inset * scale, radius * 2 * scale);
    box(16.5, 20.16);
    box(5.5, 9.16);
    ctx.strokeRect(screenX(side === 1 ? X : -X - 2.4), screenY(-POST), 2.4 * scale, POST * 2 * scale);
  }
  const s = match.sim.state;
  const radius = Math.max(6.5, scale * 1.35);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 ' + Math.max(9, radius * 1.3) + 'px system-ui';
  for (const p of s.players) {
    if (!p.onPitch) continue;
    const x = screenX(p.x), y = screenY(p.y);
    if (p.id === wheelPlayer || p.id === markFor) dot(x, y, radius + 5, '#ffe391');
    if (p.team === 0 && p.instruction) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffe391';
      ctx.beginPath(); ctx.arc(x, y, radius + 3, 0, Math.PI * 2); ctx.stroke();
      if (p.instruction.mark !== null) {
        const m = s.players[p.instruction.mark];
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(screenX(m.x), screenY(m.y)); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    dot(x, y, radius, colors[p.team], '#0c251d');
    ctx.fillStyle = '#081b17';
    ctx.fillText(String(p.number), x, y + 0.3);
    if (p.yellows) { ctx.fillStyle = '#ffe391'; ctx.fillRect(x + radius - 1, y - radius - 2, 4, 6); }
  }
  const b = s.ball;
  const r = Math.max(3, scale * 0.51);
  dot(screenX(b.x) + 1 + b.z * scale * .15, screenY(b.y) + 2, r + 1, 'rgba(7,27,15,.53)');
  dot(screenX(b.x), screenY(b.y) - b.z * scale * .82, r, '#fff', '#1a362c');
}

function log(text: string) {
  const line = document.createElement('div');
  line.textContent = text;
  const box = byId('log');
  box.prepend(line);
  while (box.childElementCount > 40) box.lastElementChild!.remove();
}

function syncEvents(now: number) {
  const s = match.sim.state;
  for (; engineCursor < s.events.length; engineCursor++) {
    const e = s.events[engineCursor];
    if (e.type === 'goal' || e.type === 'red' || e.type === 'yellow') slowUntil = now + 2000;
    if (['goal', 'yellow', 'red', 'substitution', 'half_time', 'full_time'].includes(e.type)) {
      log(`${time(e.clock)} ${eventNames[e.type]}${e.team === undefined ? '' : ' · ' + names[e.team]}`);
    }
  }
  for (; matchCursor < match.state.events.length; matchCursor++) {
    const e = match.state.events[matchCursor];
    const clock = time(e.tick * 2700 / s.halfTicks);
    if (e.type === 'card_played') {
      log(`${clock} ${names[e.team]}打出「${cardById[e.card!].name}」`);
      if (e.team === 0) pendingCard = false;
    } else if (e.type === 'card_triggered') log(`${clock} ${names[e.team]}「${cardById[e.card!].name}」生效`);
    else if (e.type === 'rejected' && e.source === 'player') {
      if (e.command === 'playCard') pendingCard = false;
      message('未执行：' + (reasons[e.reason!] ?? e.reason));
    }
  }
}

function syncAll(now: number) {
  const s = match.sim.state;
  syncEvents(now);
  byId('score').textContent = s.score.join('–');
  byId('clock').textContent = time(s.clock);
  byId('phase').textContent = { first: '上半场', interval: '中场休息', second: '下半场', finished: '全场结束' }[s.phase];
  const [a, b] = match.sim.getStats();
  byId('possession').textContent = '控球 ' + a.possession.toFixed(0) + '% / ' + b.possession.toFixed(0) + '%';
  byId('shots').textContent = '射门 ' + a.shots + ' / ' + b.shots;
  const foe = match.state.sides[1];
  byId('foe-energy').textContent = `电脑能量 ${(foe.energy / ENERGY_UNIT).toFixed(1)}`;
  const current = s.events[s.events.length - 1];
  if (current) byId('last-event').textContent = time(current.clock) + ' · ' + (eventNames[current.type] ?? current.type) +
    (current.team === undefined ? '' : ' · ' + names[current.team]);
  const side = match.state.sides[0];
  const energy = side.energy / ENERGY_UNIT;
  const cells = byId('energy-cells');
  if (!cells.childElementCount) for (let i = 0; i < 10; i++) {
    const c = document.createElement('div'); c.className = 'cell'; c.append(document.createElement('i')); cells.append(c);
  }
  [...cells.children].forEach((c, i) => {
    (c.firstElementChild as HTMLElement).style.height = Math.max(0, Math.min(1, energy - i)) * 100 + '%';
  });
  byId('energy-text').textContent = `${energy.toFixed(1)} / ${ENERGY_MAX / ENERGY_UNIT}`;
  const chips = (team: 0 | 1) => match.state.sides[team].active.map(a => {
    const chip = document.createElement('span');
    chip.className = team ? 'chip foe' : 'chip';
    const left = a.armed ? '待命' : Math.max(0, Math.ceil((a.expires - match.tick) * DT)) + ' 秒';
    chip.textContent = (team ? '电脑·' : '') + cardById[a.card].name + ' ' + left;
    return chip;
  });
  byId('active').replaceChildren(...chips(0), ...chips(1));
  const instructed = match.instructed(0).map(id => s.players[id].number + ' 号');
  byId('instructed').textContent = `带指令：${instructed.join('、') || '无'}（${instructed.length}/${INSTRUCTION_LIMIT}）`;
  syncHand();
  syncTactics();
  syncRoster();
  syncWheel();
  byId('slow').hidden = !(running && now < slowUntil);
}

function frame(now: number) {
  const elapsed = last ? Math.min(250, now - last) : 0;
  last = now;
  if (running) {
    accumulator += elapsed * rate * (now < slowUntil ? 0.25 : 1);
    while (accumulator >= DT * 1000 && !match.finished) {
      match.step();
      accumulator -= DT * 1000;
      syncEvents(now);
      if (now < slowUntil) accumulator = Math.min(accumulator, DT * 1000);
      if (match.sim.state.phase === 'interval' && !intervalAck) {
        intervalAck = true;
        running = false;
        accumulator = 0;
        banner.textContent = '中场休息：可以调整战术、换人、出牌，点「继续」开始下半场';
        banner.hidden = false;
        break;
      }
    }
    if (match.finished) {
      running = false;
      banner.textContent = `全场结束 ${match.sim.state.score.join('–')}`;
      banner.hidden = false;
    }
    updateControls();
  }
  if (queuedAt >= 0 && match.tick > queuedAt) {
    queuedAt = -1;
    if (byId('message').textContent!.startsWith('已排队')) message('');
  }
  draw();
  syncAll(now);
  requestAnimationFrame(frame);
}

syncAll(performance.now());
updateControls();
requestAnimationFrame(frame);
