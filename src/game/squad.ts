// 赛前三步（规格 squad-v1.md F 节）：选执教球队 → 组阵 → 选对手。只管界面和本地保存，比赛由 main.ts 创建。
import { clubById, clubs, defaultLineup } from '../data/index';
import type { Club } from '../data/index';
import { formations, shape } from '../sim/model';
import type { Formation } from '../sim/types';
import {
  autoLineup, cardKeyName, faceKeys, fitOf, lineupErrors, lineupOverall, posName, rarityName, rolesOf, slotOverall,
  validateLineup,
} from '../sim/roster';
import type { Lineup, PlayerCard, Rarity, Style } from '../sim/roster';
import { kits } from '../render/kits';

const frameUrls = import.meta.glob('../../assets/pixel/03-卡牌边框/1[1-4]-*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const bustUrls = import.meta.glob('../../assets/pixel/04-位置半身像/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const frameFile: Record<Rarity, string> = { bronze: '11-球员卡边框-铜卡', silver: '12-球员卡边框-银卡', gold: '13-球员卡边框-金卡', legend: '14-球员卡边框-传奇卡' };
const bustFile = { GK: '17-门将', DF: '18-后卫', MF: '19-中场', FW: '20-前锋' } as const;
const frameOf = (r: Rarity) => frameUrls[`../../assets/pixel/03-卡牌边框/${frameFile[r]}.png`];
/** 每种卡框的圆圈中心与名牌中心（占卡面百分比）和名牌底色。 */
const layout: Record<Rarity, { ox: number; oy: number; ny: number; tone: 'light' | 'dark' }> = {
  bronze: { ox: 25, oy: 23, ny: 79.5, tone: 'light' },
  silver: { ox: 23.5, oy: 23.5, ny: 79.5, tone: 'light' },
  gold: { ox: 18.5, oy: 16.5, ny: 81.5, tone: 'dark' },
  legend: { ox: 31, oy: 23.5, ny: 77.5, tone: 'light' },
};
export const styleName: Record<Style, string> = {
  keeper: '门将', stopper: '中卫', fullback: '边卫', ballplayer: '出球中卫', anchor: '后腰', playmaker: '组织',
  box: '全能', attacker: '前腰/边前卫', poacher: '射手', winger: '边锋', target: '中锋', false9: '伪九号',
};
const roleName = { GK: '门将', DF: '后卫', DM: '后腰', MF: '中场', AM: '前腰', FW: '前锋' } as const;

// —— 半身像换成本队球衣色（灰色上衣 → 主场上衣三档色）——
const bustCache = new Map<string, string>();
const bustImages = new Map<string, HTMLImageElement>();
function bustFor(card: PlayerCard, onReady: () => void): string {
  const file = bustFile[card.pos];
  const raw = bustUrls[`../../assets/pixel/04-位置半身像/${file}.png`];
  const kit = kits[`${card.club}.home`];
  if (!kit) return raw;
  const key = `${file}|${card.club}`;
  const hit = bustCache.get(key);
  if (hit) return hit;
  let img = bustImages.get(file);
  if (!img) {
    img = new Image();
    img.src = raw;
    bustImages.set(file, img);
  }
  if (!img.complete || !img.naturalWidth) { img.addEventListener('load', onReady, { once: true }); return raw; }
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const map = new Map<string, number[]>([
    ['148,155,174', hex(kit.shirt[0])], ['127,128,130', hex(kit.shirt[1])],
    ['97,104,130', hex(kit.shirt[2])], ['94,88,84', hex(kit.shirt[2])],
  ]);
  for (let y = Math.floor(c.height * 0.68); y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const i = (y * c.width + x) * 4;
    if (data.data[i + 3] < 255) continue;
    const to = map.get(`${data.data[i]},${data.data[i + 1]},${data.data[i + 2]}`);
    if (to) [data.data[i], data.data[i + 1], data.data[i + 2]] = to;
  }
  g.putImageData(data, 0, 0);
  const url = c.toDataURL();
  bustCache.set(key, url);
  return url;
}

/** 一张球员卡（小卡/大卡同一结构，尺寸由 CSS 变量 --pc-w 决定）。 */
/** 经营状态角标（规格 career-v1.md K 节 8）：体能条、状态箭头、等级、伤停标记。 */
export interface CardStatus { fitness?: number; form?: number; level?: number; tag?: string; locked?: boolean }
export const formArrow = (f: number) => (f >= 2 ? '↑↑' : f === 1 ? '↑' : f === 0 ? '–' : f === -1 ? '↓' : '↓↓');
export function cardElement(card: PlayerCard, opts: { fit?: 'ok' | 'bad' | null; status?: CardStatus } = {}) {
  const el = document.createElement('button');
  const L = layout[card.rarity];
  el.className = `pcard ${L.tone}`;
  el.dataset.id = card.id;
  el.setAttribute('aria-label', `${card.number} 号 ${card.name}，${posName[card.pos]}，总评 ${card.overall}，${rarityName[card.rarity]}`);
  const frame = document.createElement('img');
  frame.className = 'frame'; frame.src = frameOf(card.rarity); frame.alt = ''; frame.draggable = false;
  const bust = document.createElement('img');
  bust.className = 'bust'; bust.alt = ''; bust.draggable = false;
  bust.src = bustFor(card, () => { bust.src = bustFor(card, () => {}); });
  const ovr = document.createElement('b');
  ovr.className = 'ovr'; ovr.textContent = String(card.overall);
  ovr.style.left = L.ox + '%'; ovr.style.top = L.oy + '%';
  const pos = document.createElement('i');
  pos.className = 'pos'; pos.textContent = posName[card.pos];
  const nm = document.createElement('span');
  nm.className = 'nm'; nm.textContent = card.short; nm.style.top = L.ny + '%';
  el.append(frame, bust, ovr, pos, nm);
  if (opts.fit) {
    const f = document.createElement('em');
    f.className = `fit ${opts.fit}`; f.textContent = opts.fit === 'ok' ? '−4' : '−10';
    el.append(f);
  }
  const st = opts.status;
  if (st) {
    if (st.level && st.level > 1) { const lv = document.createElement('u'); lv.className = 'lv'; lv.textContent = `+${st.level - 1}`; el.append(lv); }
    if (st.form !== undefined && st.form !== 0) { const fm = document.createElement('s'); fm.className = `fm ${st.form > 0 ? 'up' : 'down'}`; fm.textContent = formArrow(st.form); el.append(fm); }
    if (st.fitness !== undefined) {
      const fb = document.createElement('q'); fb.className = 'fitbar';
      const fill = document.createElement('i'); fill.style.width = st.fitness + '%';
      fill.style.background = st.fitness >= 80 ? '#63AE18' : st.fitness >= 60 ? '#F9D930' : '#F63226';
      fb.append(fill); el.append(fb);
    }
    if (st.tag) { const t = document.createElement('mark'); t.className = 'tag'; t.textContent = st.tag; el.append(t); }
    if (st.locked) el.classList.add('locked');
    el.dataset.tag = st.tag ?? '';
  }
  return el;
}

// —— 本地保存 ——
const store = {
  get(key: string) { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } },
  set(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 无痕模式 */ } },
};
export function loadLineup(club: Club): Lineup {
  const saved = store.get(`pf-lineup-${club.id}`) as Lineup | null;
  return saved && validateLineup(club.squad, saved) === null ? saved : defaultLineup(club);
}

/** 按档分组的球队按钮（球衣色块、中文名、首发均分）。 */
export const kitSwatch = (club: Club) => {
  const k = kits[`${club.id}.home`];
  const sw = document.createElement('span');
  sw.className = 'kit';
  const top = document.createElement('i'); top.style.background = k.shirt[1];
  const bottom = document.createElement('b'); bottom.style.background = k.shorts[0];
  sw.append(top, bottom);
  return sw;
};
export function clubButtons(container: HTMLElement, list: Club[], current: Club | null, pick: (c: Club) => void) {
  const nodes: HTMLElement[] = [];
  for (const tier of [1, 2, 3, 4]) {
    const h = document.createElement('h2');
    h.textContent = `第 ${tier} 档`;
    nodes.push(h);
    for (const c of list.filter(x => x.tier === tier)) {
      const b = document.createElement('button');
      b.className = 'club';
      b.dataset.club = c.id;
      b.setAttribute('aria-pressed', String(c === current));
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = c.name;
      const ov = document.createElement('span'); ov.className = 'ov'; ov.textContent = lineupOverall(c.squad, defaultLineup(c)).toFixed(1);
      b.append(kitSwatch(c), nm, ov);
      b.onclick = () => pick(c);
      nodes.push(b);
    }
  }
  container.replaceChildren(...nodes);
}

export interface SetupState { club: Club | null; opponent: Club; lineup: Lineup | null }
export interface CareerLineupOptions {
  lineup: Lineup;
  save(l: Lineup): void;
  status(id: string): CardStatus;
  /** 「自动选阵（避开伤停）」。 */
  auto(formation: Formation): Lineup;
  /** 阵容问题（含伤停），null = 没问题。 */
  problem(l: Lineup): string | null;
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
/** 赛前浮层里只显示一个步骤页（友谊赛三步与赛季各页共用）。 */
export function showStep(id: string) {
  for (const el of document.querySelectorAll<HTMLElement>('#intro > .step')) el.hidden = el.id !== id;
}

export function initSetup(onStart: () => void) {
  const state: SetupState = {
    club: clubById(store.get('pf-club') ?? '') ?? null,
    opponent: clubById(store.get('pf-opponent') ?? '') ?? clubs[1],
    lineup: null,
  };
  if (state.club) state.lineup = loadLineup(state.club);
  if (state.club && state.opponent.id === state.club.id) state.opponent = clubs.find(c => c.id !== state.club!.id)!;
  let selected: string | null = null;
  /** 赛季模式进组阵页时：返回/完成都回到赛季主页（规格 season-v1.md F 节）。 */
  let lineupReturn: (() => void) | null = null;
  /** 经营模式（规格 career-v1.md B6、K 节 8）：阵容存经营档，伤停锁在看台。 */
  let career: CareerLineupOptions | null = null;

  function show(step: 'club' | 'lineup' | 'opponent') {
    showStep('step-' + step);
    if (step === 'club') renderClubs();
    if (step === 'lineup') renderLineup();
    if (step === 'opponent') renderOpponents();
  }

  function renderClubs() {
    clubButtons(byId('club-grid'), clubs, state.club, c => {
      state.club = c;
      state.lineup = loadLineup(c);
      if (state.opponent.id === c.id) state.opponent = clubs.find(x => x.id !== c.id)!;
      store.set('pf-club', c.id);
      selected = null;
      show('lineup');
    });
  }
  function renderOpponents() {
    const club = state.club!;
    clubButtons(byId('opponent-grid'), clubs.filter(c => c.id !== club.id), state.opponent, c => {
      state.opponent = c;
      store.set('pf-opponent', c.id);
      renderOpponents();
    });
    const ovr = (c: Club, l: Lineup) => lineupOverall(c.squad, l).toFixed(1);
    byId('versus').textContent = `${club.short} ${ovr(club, state.lineup!)}  对  ${state.opponent.short} ${ovr(state.opponent, defaultLineup(state.opponent))}`;
  }

  // —— 组阵 ——
  const formationSelect = byId<HTMLSelectElement>('lineup-formation');
  formationSelect.replaceChildren(...formations.map(f => new Option(f, f)));
  formationSelect.onchange = () => {
    state.lineup = { ...state.lineup!, formation: formationSelect.value as Formation };
    save(); renderLineup();
  };
  byId('lineup-auto').onclick = () => {
    state.lineup = career ? career.auto(state.lineup!.formation) : autoLineup(state.club!.squad, state.lineup!.formation);
    selected = null; save(); renderLineup();
  };
  byId('lineup-back').onclick = () => { if (lineupReturn) lineupReturn(); else show('club'); };
  byId('lineup-next').onclick = () => {
    if (validateLineup(state.club!.squad, state.lineup!)) return;
    if (career?.problem(state.lineup!)) return;
    if (lineupReturn) lineupReturn(); else show('opponent');
  };
  byId('opponent-back').onclick = () => show('lineup');
  byId('start').onclick = () => onStart();

  const save = () => { if (career) career.save(state.lineup!); else store.set(`pf-lineup-${state.club!.id}`, state.lineup); };
  const reserves = () => state.club!.squad.filter(c => !state.lineup!.starters.includes(c.id) && !state.lineup!.bench.includes(c.id)).map(c => c.id);
  /** 位置标识：s3 = 首发第 3 位，b2 = 替补第 2 位，r0 = 看台第 0 位。 */
  function at(key: string): string {
    const i = Number(key.slice(1));
    return key[0] === 's' ? state.lineup!.starters[i] : key[0] === 'b' ? state.lineup!.bench[i] : reserves()[i];
  }
  function keyOf(id: string): string {
    const l = state.lineup!;
    const s = l.starters.indexOf(id); if (s >= 0) return 's' + s;
    const b = l.bench.indexOf(id); if (b >= 0) return 'b' + b;
    return 'r' + reserves().indexOf(id);
  }
  function swap(a: string, b: string) {
    if (a === b) return;
    const [ka, kb] = [keyOf(a), keyOf(b)];
    // 伤停球员锁在看台：不能换进首发/替补。
    if (career && ((career.status(a).locked && kb[0] !== 'r') || (career.status(b).locked && ka[0] !== 'r'))) return;
    const l = structuredClone(state.lineup!);
    const put = (key: string, id: string) => {
      const i = Number(key.slice(1));
      if (key[0] === 's') l.starters[i] = id; else if (key[0] === 'b') l.bench[i] = id;
    };
    put(ka, b); put(kb, a);
    state.lineup = l;
    save();
  }
  function tap(id: string) {
    if (selected && selected !== id) { swap(selected, id); selected = null; }
    else selected = selected === id ? null : id;
    renderLineup();
  }
  function bindCard(el: HTMLButtonElement, id: string) {
    el.setAttribute('aria-pressed', String(selected === id));
    let start: { x: number; y: number; pid: number } | null = null;
    let ghost: HTMLElement | null = null;
    let over: HTMLElement | null = null;
    el.addEventListener('pointerdown', e => {
      start = { x: e.clientX, y: e.clientY, pid: e.pointerId };
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      if (!start || e.pointerId !== start.pid) return;
      if (!ghost && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) {
        ghost = el.cloneNode(true) as HTMLElement;
        Object.assign(ghost.style, { position: 'fixed', pointerEvents: 'none', zIndex: '20', opacity: '.85', transform: 'translate(-50%, -50%)' });
        document.body.append(ghost);
      }
      if (!ghost) return;
      ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
      const target = (document.elementsFromPoint(e.clientX, e.clientY).find(n => n instanceof HTMLElement && n.classList.contains('pcard') && n !== el && n !== ghost) ?? null) as HTMLElement | null;
      if (target !== over) { over?.classList.remove('drop'); over = target; over?.classList.add('drop'); }
    });
    const end = (e: PointerEvent, cancel: boolean) => {
      if (!start || e.pointerId !== start.pid) return;
      start = null;
      if (ghost) {
        ghost.remove(); ghost = null;
        over?.classList.remove('drop');
        if (!cancel && over?.dataset.id) { swap(id, over.dataset.id); selected = null; renderLineup(); }
        over = null;
      } else if (!cancel) tap(id);
    };
    el.addEventListener('pointerup', e => end(e, false));
    el.addEventListener('pointercancel', e => end(e, true));
  }
  function renderLineup() {
    const club = state.club!;
    const l = state.lineup!;
    const byCard = new Map(club.squad.map(c => [c.id, c]));
    const roles = rolesOf(l.formation);
    byId('lineup-title').textContent = `阵容 · ${club.name}`;
    formationSelect.value = l.formation;
    byId('lineup-ovr').textContent = `首发均分 ${lineupOverall(club.squad, l).toFixed(1)}`;
    const error = validateLineup(club.squad, l);
    const problem = error ? lineupErrors[error] : career?.problem(l) ?? '';
    byId('lineup-error').textContent = problem;
    byId<HTMLButtonElement>('lineup-next').disabled = !!problem;
    byId('lineup-auto').textContent = career ? '自动选阵（避开伤停）' : '自动选阵';
    const board = byId('pitch-board');
    const rect = board.getBoundingClientRect();
    const horizontal = rect.width > rect.height;
    board.classList.toggle('horizontal', horizontal);
    const nodes = l.starters.map((id, i) => {
      const c = byCard.get(id)!;
      const fit = fitOf(roles[i], c.pos);
      const el = cardElement(c, { fit: fit === 'ok' || fit === 'bad' ? fit : null, status: career?.status(id) });
      const { x, y } = shape[l.formation][i];
      const along = (x + 49) / 71; // 0 = 本方球门，1 = 最前
      const across = y / 49; // −0.5…0.5
      if (horizontal) { el.style.left = 8 + along * 84 + '%'; el.style.top = 50 + across * 76 + '%'; }
      else { el.style.top = 92 - along * 82 + '%'; el.style.left = 50 - across * 84 + '%'; }
      el.title = `${roleName[roles[i]]}`;
      bindCard(el, id);
      return el;
    });
    board.replaceChildren(...nodes);
    const row = (ids: string[]) => ids.map(id => { const el = cardElement(byCard.get(id)!, { status: career?.status(id) }); bindCard(el, id); return el; });
    byId('bench-row').replaceChildren(...row(l.bench));
    byId('reserve-row').replaceChildren(...row(reserves()));
    renderDetail(selected ? byCard.get(selected) ?? null : null);
  }
  function renderDetail(card: PlayerCard | null) {
    const box = byId('card-detail');
    if (!card) {
      const p = document.createElement('p');
      p.style.fontSize = '13px'; p.style.color = '#AFBEB6';
      p.textContent = '点一张卡查看详情；再点另一张卡两人交换（首发换位置、首发换替补），也可以把卡拖到另一张上。';
      box.replaceChildren(p);
      return;
    }
    const l = state.lineup!;
    const big = cardElement(card);
    big.tabIndex = -1;
    const info = document.createElement('div');
    info.className = 'info';
    const h = document.createElement('h3');
    h.textContent = `${card.number} · ${card.name}`;
    const meta = document.createElement('div');
    meta.textContent = `${posName[card.pos]} · ${styleName[card.style]}${card.age ? ` · ${card.age} 岁` : ''} · 总评 ${card.overall} · ${rarityName[card.rarity]}`;
    const where = document.createElement('div');
    const si = l.starters.indexOf(card.id);
    if (si >= 0) {
      const role = rolesOf(l.formation)[si];
      const fit = fitOf(role, card.pos);
      where.textContent = `首发：${roleName[role]}` + (fit === 'good' ? '' : `（${fit === 'ok' ? '勉强' : '不适合'}，位置总评 ${slotOverall(card, role)}）`);
      if (fit !== 'good') where.style.color = fit === 'ok' ? '#F9D930' : '#F63226';
    } else where.textContent = l.bench.includes(card.id) ? '替补' : '看台（不进比赛名单）';
    info.append(h, meta, where);
    if (career) {
      const st = career.status(card.id);
      const line = document.createElement('div');
      line.className = 'cstatus';
      line.textContent = `体能 ${st.fitness ?? 100} · 状态 ${formArrow(st.form ?? 0)} · 等级 ${st.level ?? 1}${st.tag ? ` · ${st.tag}` : ''}`;
      if (st.locked) line.style.color = '#F9AF5A';
      info.append(line);
    }
    for (const k of faceKeys(card.pos)) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      const label = document.createElement('span'); label.textContent = cardKeyName[k];
      const track = document.createElement('i'); const fill = document.createElement('b');
      fill.style.width = card.attrs[k] + '%'; track.append(fill);
      const num = document.createElement('span'); num.textContent = String(card.attrs[k]);
      bar.append(label, track, num);
      info.append(bar);
    }
    box.replaceChildren(big, info);
  }

  return {
    state,
    /** 打开赛前浮层：没选过球队从第 1 步开始，否则直接到第 3 步。 */
    open(step?: 'club' | 'lineup' | 'opponent') {
      lineupReturn = null;
      career = null;
      byId('lineup-back').textContent = '‹ 球队';
      byId('lineup-next').textContent = '下一步 ›';
      show(step ?? (state.club ? 'opponent' : 'club'));
    },
    /** 赛季模式：编辑某队阵容，返回/完成时调用 done。 */
    editLineup(club: Club, done: () => void, options?: CareerLineupOptions) {
      career = options ?? null;
      state.club = club;
      state.lineup = options ? options.lineup : loadLineup(club);
      if (!options) store.set('pf-club', club.id);
      selected = null;
      lineupReturn = done;
      byId('lineup-back').textContent = '‹ 返回';
      byId('lineup-next').textContent = '完成';
      show('lineup');
    },
    rerender() { if (!byId('step-lineup').hidden) renderLineup(); },
  };
}
