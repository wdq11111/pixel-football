// 欧冠赛季界面（规格 season-v1.md F 节）：主菜单、新赛季、抽签结果、赛季主页、后台模拟进度、本轮比分、赛季结束。
// 赛季逻辑全在 src/sim/season.ts / campaign.ts；这里只管界面、本地存档和把玩家那场交给比赛页。
import { clubById, clubs, defaultLineup } from '../data/index';
import type { Club } from '../data/index';
import { aiLineup, clubIds, seasonClubs, simulateFixture, startSeason } from '../sim/campaign';
import {
  aggregate, currentRound, deserializeSeason, fixtureSeed, needsPens, pending, playerFixture, playerOutcome, record,
  roundName, serializeSeason, shootoutScore, stageName, stageOf, table,
} from '../sim/season';
import type { Fixture, Result, Season, SeasonLevel, Tie } from '../sim/season';
import { lineupOverall } from '../sim/roster';
import { clubButtons, kitSwatch, loadLineup, showStep } from './squad';
import menuArt from '../../assets/pixel/01-主菜单主视觉/02-主菜单主视觉B.png';

/** 交给比赛页的一场赛季比赛。 */
export interface SeasonMatch {
  season: Season; fixture: Fixture; player: Club; opponent: Club;
  /** 场地：玩家主场 / 客场 / 中立（决赛）。 */
  venue: 'home' | 'away' | 'neutral';
  title: string; level: SeasonLevel; seed: number;
  /** 这场打完后要不要点球（传给 resultFromState）。 */
  pens: (score: [number, number]) => boolean;
  /** 比赛页「继续」：记录结果并回赛季主页。 */
  done(result: Result): void;
  /** 比赛页「返回」：不记录，回赛季主页。 */
  back(): void;
}
interface Api {
  play(ctx: SeasonMatch): void;
  openDeck(): void;
  editLineup(club: Club, done: () => void): void;
  friendly(): void;
}

const KEY = 'pf-season';
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const levelName: Record<SeasonLevel, string> = { easy: '简单', normal: '普通', hard: '困难' };
const club = (id: string) => clubById(id)!;
const sc = (r: Result | undefined, flip = false) => (r ? (flip ? `${r.score[1]}–${r.score[0]}` : `${r.score[0]}–${r.score[1]}`) : '–');
const pensText = (r: Result | undefined, flip = false) => {
  if (!r?.pens) return '';
  const [a, b] = shootoutScore(r.pens);
  return `（点球 ${flip ? `${b}–${a}` : `${a}–${b}`}）`;
};
const nextFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export function initSeasonUI(api: Api) {
  let season: Season | null = load();
  let tab: 'table' | 'fixtures' | 'ko' = 'table';
  let busy = false;
  let pick: Club | null = null;
  const progress = { updates: 0, lastMs: 0 };

  function load(): Season | null {
    try { return deserializeSeason(localStorage.getItem(KEY), clubIds); } catch { return null; }
  }
  function save() {
    if (!season) return;
    try { localStorage.setItem(KEY, serializeSeason(season)); } catch { /* 无痕模式 */ }
  }
  const me = () => club(season!.club);

  // ———————— 主菜单 ————————
  byId<HTMLImageElement>('menu-art').src = menuArt;
  function openMenu() {
    season = load();
    const cont = byId<HTMLButtonElement>('menu-continue');
    cont.hidden = !season;
    if (season) {
      const r = currentRound(season);
      byId('menu-continue-sub').textContent = `${me().name} · ${r === null ? '赛季已结束' : roundName(r)}`;
    }
    showStep('step-menu');
  }
  byId('menu-continue').onclick = () => { if (season) { if (currentRound(season) === null) openEnd(); else openHub(); } };
  byId('menu-new').onclick = () => {
    if (season && currentRound(season) !== null) {
      dialog('开始新赛季？', [el('p', '', `当前赛季（${me().name} · ${roundName(currentRound(season)!)}）会被覆盖。`)],
        [['取消', () => {}], ['开始新赛季', () => openNew()]]);
    } else openNew();
  };
  byId('menu-friendly').onclick = () => api.friendly();
  byId('menu-deck').onclick = () => api.openDeck();

  // ———————— 新赛季 ————————
  function openNew(preset?: Club) {
    pick = preset ?? (season ? me() : null);
    if (season) byId<HTMLSelectElement>('new-level').value = season.level;
    renderNew();
    showStep('step-season-new');
  }
  function renderNew() {
    clubButtons(byId('new-grid'), clubs, pick, c => { pick = c; renderNew(); });
    byId<HTMLButtonElement>('new-start').disabled = !pick;
    byId('new-pick').textContent = pick ? `执教：${pick.name}` : '先选一支球队';
  }
  byId('new-back').onclick = () => openMenu();
  byId('new-start').onclick = () => {
    if (!pick) return;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
    newSeason(seed, pick.id, byId<HTMLSelectElement>('new-level').value as SeasonLevel);
  };
  function newSeason(seed: number, id: string, level: SeasonLevel) {
    season = startSeason(seed, id, level);
    save();
    openDraw();
  }

  // ———————— 抽签结果 ————————
  function openDraw() {
    const s = season!;
    byId('draw-title').textContent = `联赛阶段抽签 · ${me().name}`;
    const mine = s.fixtures.filter(f => f.round <= 8 && (f.home === s.club || f.away === s.club));
    const grid = byId('draw-grid');
    grid.classList.add('reveal');
    const cells: HTMLElement[] = [];
    for (let pot = 1; pot <= 4; pot++) {
      const h = el('h2', '', `第 ${pot} 档`);
      cells.push(h);
      const list = mine.filter(f => club(f.home === s.club ? f.away : f.home).tier === pot)
        .sort((a, b) => Number(b.home === s.club) - Number(a.home === s.club));
      for (const f of list) {
        const opp = club(f.home === s.club ? f.away : f.home);
        const home = f.home === s.club;
        const card = el('div', 'draw-card');
        card.dataset.club = opp.id;
        card.dataset.venue = home ? 'home' : 'away';
        card.style.animationDelay = `${cells.length * 0.18}s`;
        const nm = el('b', '', opp.name);
        const meta = el('span', '', `第 ${f.round} 轮 · ${home ? '主场' : '客场'} · ${lineupOverall(opp.squad, defaultLineup(opp)).toFixed(1)}`);
        card.append(kitSwatch(opp), nm, meta);
        cells.push(card);
      }
    }
    grid.replaceChildren(...cells);
    showStep('step-draw');
  }
  byId('draw-skip').onclick = () => byId('draw-grid').classList.remove('reveal');
  byId('draw-go').onclick = () => openHub();

  // ———————— 赛季主页 ————————
  function openHub() {
    showStep('step-hub');
    renderHub();
    // 刷新页面后接着把本轮其他场次跑完（玩家那场已记录但本轮没跑完）。
    const s = season!;
    if (!busy && currentRound(s) !== null && !playerFixture(s) && playerOutcome(s) === null) void runRound(ranks());
  }
  const ranks = () => new Map(table(season!, seasonClubs).map((r, i) => [r.id, i + 1]));
  function renderHub() {
    const s = season!;
    const r = currentRound(s);
    const outcome = playerOutcome(s);
    byId('hub-title').textContent = me().name;
    byId('hub-round').textContent = r === null ? '赛季结束' : `${roundName(r)}${r <= 8 ? `（${r}/8）` : ''}`;
    const rank = ranks().get(s.club)!;
    byId('hub-rank').textContent = s.league ? `联赛阶段第 ${s.league.indexOf(s.club) + 1} 名` : `排名 第 ${rank}`;
    byId('hub-level').textContent = `难度 ${levelName[s.level]}`;
    renderNext(r, outcome);
    for (const b of document.querySelectorAll<HTMLButtonElement>('#hub-tabs [data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    const pane = byId('hub-pane');
    pane.replaceChildren(...(tab === 'table' ? renderTable() : tab === 'fixtures' ? renderFixtures() : renderKO()));
    for (const b of document.querySelectorAll<HTMLButtonElement>('#step-hub button')) if (b.dataset.tab === undefined && b.id !== 'hub-menu') b.disabled = busy;
  }
  function renderNext(r: number | null, outcome: string | null) {
    const s = season!;
    const box = byId('hub-next');
    const f = playerFixture(s);
    const nodes: HTMLElement[] = [];
    if (f) {
      const home = f.home === s.club;
      const opp = club(home ? f.away : f.home);
      nodes.push(el('h2', '', `下一场 · ${roundName(f.round)}`));
      const vs = el('div', 'vs');
      const side = (c: Club, tag: string) => { const d = el('div', 'side'); d.append(kitSwatch(c), el('b', '', c.short), el('small', '', tag)); return d; };
      const venue = stageOf(f.round) === 'final' ? '中立' : '';
      vs.append(side(club(f.home), venue || '主'), el('span', 'v', 'vs'), side(club(f.away), venue || '客'));
      nodes.push(vs);
      const tie = f.tie ? s.ties.find(t => t.id === f.tie) : undefined;
      const first = tie ? s.fixtures.find(x => x.tie === tie.id && x.id !== f.id && x.result) : undefined;
      nodes.push(el('p', 'meta', first ? `首回合 ${club(first.home).short} ${sc(first.result)} ${club(first.away).short}` :
        `${home ? '主场' : '客场'}对 ${opp.name}（首发均分 ${lineupOverall(opp.squad, aiLineup(opp.id)).toFixed(1)}）`));
      const actions = el('div', 'actions');
      const btn = (id: string, text: string, cls = '') => { const b = el('button', cls, text); b.id = id; return b; };
      const play = btn('hub-play', '开始比赛', 'primary');
      const auto = btn('hub-auto', '自动模拟本场');
      play.onclick = () => playMatch(f);
      auto.onclick = () => autoMatch(f);
      actions.append(play, auto);
      nodes.push(actions);
    } else if (r === null) {
      nodes.push(el('h2', '', '赛季结束'));
      const b = el('button', 'primary', '查看结果'); b.id = 'hub-end'; b.onclick = () => openEnd();
      nodes.push(b);
    } else if (outcome) {
      nodes.push(el('h2', '', `本季成绩：${outcome}`));
      nodes.push(el('p', 'meta', `比赛还在继续：${roundName(r)}`));
      const b = el('button', 'primary', '模拟剩余赛程'); b.id = 'hub-rest'; b.onclick = () => void runRest();
      nodes.push(b);
    } else nodes.push(el('h2', '', `${roundName(r)}：模拟其他比赛…`));
    const bar = el('div', 'progress'); bar.id = 'sim-progress'; bar.hidden = !busy;
    const fill = el('i'); fill.id = 'sim-fill';
    const txt = el('span'); txt.id = 'sim-text';
    bar.append(fill, txt);
    nodes.push(bar);
    box.replaceChildren(...nodes);
  }
  function renderTable(): HTMLElement[] {
    const s = season!;
    const rows = table(s, seasonClubs);
    const t = el('table', 'standings');
    const head = el('tr');
    for (const [h, cls] of [['#', ''], ['球队', 'tl'], ['赛', ''], ['胜', ''], ['平', ''], ['负', ''], ['进', 'gx'], ['失', 'gx'], ['净', ''], ['分', '']]) head.append(el('th', cls, h));
    t.append(head);
    rows.forEach((r, i) => {
      const tr = el('tr', i < 8 ? 'z1' : i < 24 ? 'z2' : 'z3');
      if (r.id === s.club) tr.classList.add('me');
      tr.dataset.club = r.id;
      const name = el('td', 'tl');
      name.append(kitSwatch(club(r.id)), el('span', '', club(r.id).short));
      tr.append(el('td', '', String(i + 1)), name);
      for (const [v, cls] of [[r.played, ''], [r.won, ''], [r.drawn, ''], [r.lost, ''], [r.gf, 'gx'], [r.ga, 'gx'], [r.gd > 0 ? `+${r.gd}` : r.gd, ''], [r.pts, 'pts']] as const) {
        tr.append(el('td', cls, String(v)));
      }
      t.append(tr);
    });
    return [el('p', 'legend', '1–8 名直接进 16 强 · 9–24 名打附加赛 · 25–36 名出局'), t];
  }
  function renderFixtures(): HTMLElement[] {
    const s = season!;
    const list = el('div', 'fixtures');
    for (const f of s.fixtures.filter(x => x.home === s.club || x.away === s.club).sort((a, b) => a.round - b.round)) {
      const home = f.home === s.club;
      const opp = club(home ? f.away : f.home);
      const row = el('div', 'fx');
      const r = f.result;
      const mine = r ? r.score[home ? 0 : 1] : 0, theirs = r ? r.score[home ? 1 : 0] : 0;
      if (r) row.classList.add(mine > theirs ? 'w' : mine < theirs ? 'l' : 'd');
      row.append(el('span', 'rd', roundName(f.round)), el('span', 'ha', stageOf(f.round) === 'final' ? '中' : home ? '主' : '客'));
      const nm = el('span', 'op'); nm.append(kitSwatch(opp), el('span', '', opp.name));
      row.append(nm, el('b', 'res', r ? `${mine}–${theirs}${pensText(r, !home)}` : '未赛'));
      list.append(row);
    }
    return [list];
  }
  function tieRow(s: Season, t: Tie): HTMLElement {
    const a = aggregate(s, t);
    const row = el('div', 'tie');
    row.dataset.tie = t.id;
    const name = (id: string) => { const sp = el('span', t.winner === id ? 'win' : t.winner ? 'lose' : ''); sp.append(kitSwatch(club(id)), el('span', '', club(id).short)); if (id === s.club) sp.classList.add('me'); return sp; };
    const legs = a.legs.map(f => (f.result ? `${club(f.home).short} ${sc(f.result)} ${club(f.away).short}${pensText(f.result)}` : `${club(f.home).short} – ${club(f.away).short}`)).join('；');
    const total = a.legs.some(f => f.result) ? `总比分 ${a.total[0]}–${a.total[1]}${a.pens ? `（点球 ${a.pens[0]}–${a.pens[1]}）` : ''}` : '未赛';
    row.append(name(t.hi), el('span', 'agg', t.stage === 'final' ? (a.done ? sc(a.legs[0].result) + pensText(a.legs[0].result) : '未赛') : total), name(t.lo), el('small', 'legs', legs));
    return row;
  }
  function renderKO(): HTMLElement[] {
    const s = season!;
    if (!s.ties.length) return [el('p', 'legend', '联赛阶段 8 轮打完后抽签：9–24 名打附加赛，前 8 名在 16 强等附加赛胜者。')];
    const out: HTMLElement[] = [];
    for (const st of ['playoff', 'r16', 'qf', 'sf', 'final'] as const) {
      const ties = s.ties.filter(t => t.stage === st).sort((a, b) => a.slot - b.slot);
      if (!ties.length && !(st === 'r16' && s.r16)) continue;
      out.push(el('h3', '', stageName[st]));
      if (ties.length) for (const t of ties) out.push(tieRow(s, t));
      else s.r16!.forEach(m => {
        const row = el('div', 'tie');
        const sp = el('span'); sp.append(kitSwatch(club(m.hi)), el('span', '', club(m.hi).short));
        row.append(sp, el('span', 'agg', '待定'), el('span', '', `附加赛第 ${m.from + 1} 对胜者`));
        out.push(row);
      });
    }
    return out;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('#hub-tabs [data-tab]')) {
    b.onclick = () => { tab = b.dataset.tab as typeof tab; renderHub(); };
  }
  byId('hub-menu').onclick = () => { if (!busy) openMenu(); };
  byId('hub-lineup').onclick = () => api.editLineup(me(), () => openHub());
  byId('hub-deck').onclick = () => api.openDeck();

  // ———————— 踢玩家那场 ————————
  function contextFor(f: Fixture): SeasonMatch {
    const s = season!;
    const home = f.home === s.club;
    const before = ranks();
    return {
      season: s, fixture: f, player: me(), opponent: club(home ? f.away : f.home),
      venue: stageOf(f.round) === 'final' ? 'neutral' : home ? 'home' : 'away',
      title: roundName(f.round), level: s.level, seed: fixtureSeed(s, f), pens: needsPens(s, f),
      done: result => { finish(f, result, before); },
      back: () => openHub(),
    };
  }
  function playMatch(f: Fixture) { if (!busy) api.play(contextFor(f)); }
  function autoMatch(f: Fixture) {
    if (busy) return;
    const before = ranks();
    finish(f, simulateFixture(season!, f, loadLineup(me())), before);
  }
  function finish(f: Fixture, result: Result, before: Map<string, number>) {
    const s = season!;
    const round = f.round;
    record(s, seasonClubs, f.id, result);
    save();
    openHubOnly();
    if (currentRound(s) === round) void runRound(before);
    else summary(round, before);
  }
  function openHubOnly() { showStep('step-hub'); renderHub(); }

  // ———————— 后台模拟 ————————
  async function simulateList(list: Fixture[], label: (i: number, n: number) => string) {
    busy = true;
    renderHub();
    const started = performance.now();
    progress.updates = 0;
    for (let i = 0; i < list.length; i++) {
      const fill = document.getElementById('sim-fill'), txt = document.getElementById('sim-text');
      if (fill) fill.style.width = `${(i / list.length) * 100}%`;
      if (txt) txt.textContent = label(i, list.length);
      progress.updates++;
      await nextFrame();
      const f = list[i];
      if (!f.result && currentRound(season!) === f.round) {
        record(season!, seasonClubs, f.id, simulateFixture(season!, f, loadLineup(me())));
        save();
      }
    }
    progress.lastMs = performance.now() - started;
    busy = false;
  }
  async function runRound(before: Map<string, number>) {
    if (busy) return;
    const s = season!;
    const round = currentRound(s);
    if (round === null) return;
    const list = pending(s);
    await simulateList(list, (i, n) => `模拟其他比赛 ${i}/${n}`);
    summary(round, before);
  }
  async function runRest() {
    if (busy) return;
    const s = season!;
    while (currentRound(s) !== null) {
      const r = currentRound(s)!;
      await simulateList(pending(s), (i, n) => `${roundName(r)} ${i}/${n}`);
    }
    renderHub();
    openEnd();
  }

  // ———————— 本轮比分 + 阶段提示 ————————
  function summary(round: number, before: Map<string, number>) {
    const s = season!;
    const list = el('div', 'round-list');
    const isMine = (f: Fixture) => f.home === s.club || f.away === s.club;
    for (const f of s.fixtures.filter(x => x.round === round).sort((a, b) => Number(isMine(b)) - Number(isMine(a)))) {
      const row = el('div', 'rr');
      if (f.home === s.club || f.away === s.club) row.classList.add('me');
      row.append(el('span', 'h', club(f.home).short), el('b', '', sc(f.result)), el('span', 'a', club(f.away).short), el('small', '', pensText(f.result)));
      list.append(row);
    }
    const notes: HTMLElement[] = [];
    if (round <= 8) {
      const now = ranks();
      const a = before.get(s.club)!, b = now.get(s.club)!;
      notes.push(el('p', 'note', round === 1 ? `排名 第 ${b}` : `排名 ${a} → ${b}${a === b ? '' : a > b ? `（↑${a - b}）` : `（↓${b - a}）`}`));
    }
    const msg = stageMessage(round);
    if (msg) notes.push(el('p', 'stage-msg', msg));
    dialog(`${roundName(round)} · 比分`, [...notes, list], [['好', () => {
      if (currentRound(s) === null) openEnd(); else openHub();
    }]]);
  }
  function stageMessage(round: number): string {
    const s = season!;
    if (round === 8 && s.league) {
      const pos = s.league.indexOf(s.club) + 1;
      if (pos <= 8) return `联赛阶段第 ${pos} 名，直接晋级 16 强！`;
      if (pos <= 24) {
        const t = s.ties.find(x => x.stage === 'playoff' && (x.hi === s.club || x.lo === s.club))!;
        return `联赛阶段第 ${pos} 名，进入附加赛，对手 ${club(t.hi === s.club ? t.lo : t.hi).name}。`;
      }
      return `联赛阶段第 ${pos} 名，止步联赛阶段。`;
    }
    if (round >= 10 && round % 2 === 0 || round === 17) {
      const st = stageOf(round);
      const t = s.ties.find(x => x.stage === st && (x.hi === s.club || x.lo === s.club));
      if (!t && round === 10) {
        const r16 = s.ties.find(x => x.stage === 'r16' && (x.hi === s.club || x.lo === s.club));
        if (r16) return `附加赛结束，16 强对手：${club(r16.hi === s.club ? r16.lo : r16.hi).name}。`;
      }
      if (!t?.winner) return round === 17 && s.champion ? `${club(s.champion).name} 夺得冠军！` : '';
      if (t.winner !== s.club) return st === 'final' ? '决赛告负，获得亚军。' : `${stageName[st]}出局。`;
      if (st === 'final') return '恭喜！夺得欧冠冠军！';
      const next = s.ties.find(x => x.stage !== st && (x.hi === s.club || x.lo === s.club) && !x.winner);
      return next ? `晋级${stageName[next.stage]}，对手 ${club(next.hi === s.club ? next.lo : next.hi).name}。` : `晋级下一轮。`;
    }
    return '';
  }

  // ———————— 赛季结束 ————————
  function openEnd() {
    const s = season!;
    const champ = club(s.champion!);
    const fin = s.ties.find(t => t.stage === 'final')!;
    const runner = club(fin.winner === fin.hi ? fin.lo : fin.hi);
    const finalFx = s.fixtures.find(f => f.tie === fin.id)!;
    const big = el('div', 'champion');
    big.append(kitSwatch(champ), el('b', '', champ.name));
    byId('end-body').replaceChildren(
      el('p', 'label', '2026/27 欧冠冠军'), big,
      el('p', '', `决赛：${club(finalFx.home).short} ${sc(finalFx.result)} ${club(finalFx.away).short}${pensText(finalFx.result)}`),
      el('p', '', `亚军：${runner.name}`),
      el('p', 'mine', `${me().name}：${playerOutcome(s) ?? ''}`),
    );
    showStep('step-end');
  }
  byId('end-again').onclick = () => openNew(me());
  byId('end-menu').onclick = () => openMenu();

  // ———————— 通用弹窗 ————————
  function dialog(title: string, body: HTMLElement[], buttons: [string, () => void][]) {
    const d = byId<HTMLDialogElement>('season-dialog');
    byId('season-dialog-title').textContent = title;
    byId('season-dialog-body').replaceChildren(...body);
    byId('season-dialog-actions').replaceChildren(...buttons.map(([text, fn], i) => {
      const b = el('button', i === buttons.length - 1 ? 'primary' : '', text);
      b.onclick = () => { d.close(); fn(); };
      return b;
    }));
    if (!d.open) { d.showModal?.(); d.open || d.setAttribute('open', ''); }
  }

  return {
    openMenu, openHub,
    season: () => season,
    busy: () => busy,
    progress,
    /** 测试钩子：用指定种子开新赛季（跳过随机种子）。 */
    newSeason,
    /** 测试钩子：同步把赛季跑到结束（玩家场次也自动模拟）。 */
    simulateToEnd() {
      const s = season!;
      while (currentRound(s) !== null) for (const f of pending(s)) record(s, seasonClubs, f.id, simulateFixture(s, f, loadLineup(me())));
      save();
      openEnd();
    },
    /** 测试钩子：同步模拟到第 round 轮之前（玩家场次也自动模拟）。 */
    simulateUntil(round: number) {
      const s = season!;
      while ((currentRound(s) ?? 99) < round) for (const f of pending(s)) record(s, seasonClubs, f.id, simulateFixture(s, f, loadLineup(me())));
      save();
      openHub();
    },
  };
}
