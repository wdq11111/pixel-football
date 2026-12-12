// 欧冠赛季 + 俱乐部经营界面（规格 season-v1.md F 节、career-v1.md K 节）：主菜单、新经营、抽签、赛季主页（6 个分页）、
// 后台模拟、本轮比分与赛后报告、三选一、事件卡、开卡包、赛季结束与下一季、存档导出导入。
// 逻辑全在 src/sim（season / career / manage / market / packs / events / flow）；这里只管界面和本地存档。
import { sfx } from './audio';
import { rollNumber } from './motion';
import { clubById, clubs } from '../data/index';
import type { Club } from '../data/index';
import { clubIds, seasonClubs } from '../sim/campaign';
import {
  aggregate, currentRound, deserializeSeason, fixtureSeed, needsPens, pending, playerFixture, playerOutcome,
  roundName, shootoutScore, stageName, stageOf, table,
  playerSetups,
} from '../sim/season';
import type { Fixture, Result, Season, SeasonLevel, Tie } from '../sim/season';
import {
  aiLineupOf, baseCard, cardIn, careerFromSeason, careerTeam, deserializeCareer, exportCareer, exportName, importCareer,
  moneyText, playerClub, serializeCareer, squadIds, squadOf,
} from '../sim/career';
import type { Career, Prize } from '../sim/career';
import { autoCareerLineup, careerSimulate, lineupProblem, opponentLevel, unavailable } from '../sim/manage';
import {
  acceptOffer, buy, buyProblem, marketList, nextWindowText, playerValue, quickSellPrice, rejectOffer, sellNow, sellProblem,
  syncMarket, windowName, windowOf,
} from '../sim/market';
import { chooseReward, openPack, packs, SKIP_REWARD, unownedTactics } from '../sim/packs';
import type { Gained, PackKind } from '../sim/packs';
import { autoResolve, eventView, resolveEvent } from '../sim/events';
import { blockers, nextSeason, recordCareer, startCareer } from '../sim/flow';
import { lineupOverall, posName, rarityName } from '../sim/roster';
import type { Lineup, PlayerCard } from '../sim/roster';
import type { CardId } from '../sim/cards';
import type { TeamSetup } from '../sim/types';
import { cardElement, clubButtons, formArrow, kitSwatch, showStep } from './squad';
import type { CardStatus, CareerLineupOptions } from './squad';
import menuArt from '../../assets/pixel/01-主菜单主视觉/02-主菜单主视觉B.png';
import eventFrame from '../../assets/pixel/03-卡牌边框/16-事件卡边框.png';
import glowArt from '../../assets/pixel/08-卡包与开包光效/65-开包光效底图.png';
const eventArts = import.meta.glob('../../assets/pixel/06-事件卡插图/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const packArts = import.meta.glob('../../assets/pixel/08-卡包与开包光效/6[34]-*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const artUrl = (all: Record<string, string>, file: string) => Object.entries(all).find(([k]) => k.endsWith('/' + file))?.[1] ?? '';

/** 交给比赛页的一场赛季比赛。 */
export interface SeasonMatch {
  season: Season; fixture: Fixture; player: Club; opponent: Club;
  /** 场地：玩家主场 / 客场 / 中立（决赛）。 */
  venue: 'home' | 'away' | 'neutral';
  title: string; level: SeasonLevel; seed: number;
  /** 两队阵容与引擎设置（玩家队带体能、等级、状态）、玩家卡组。 */
  lineups: [Lineup, Lineup]; teams: [TeamSetup, TeamSetup]; deck: CardId[];
  /** 这场打完后要不要点球（传给 resultFromState）。 */
  pens: (score: [number, number]) => boolean;
  /** 比赛页「继续」：记录结果并回赛季主页。 */
  done(result: Result): void;
  /** 比赛页「返回」：不记录，回赛季主页。 */
  back(): void;
  /** 赛前浮层「卡组」：经营卡组编辑。 */
  openDeck?(): void;
}
interface Api {
  play(ctx: SeasonMatch): void;
  openDeck(): void;
  openCareerDeck(owned: string[], current: CardId[], save: (d: CardId[]) => void): void;
  tacticCard(id: string): HTMLElement;
  editLineup(club: Club, done: () => void, options?: CareerLineupOptions): void;
  friendly(): void;
}

const KEY = 'pf-career';
const OLD_KEY = 'pf-season';
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const button = (text: string, cls = '', onclick?: () => void, id = '') => {
  const b = el('button', cls, text);
  if (onclick) b.onclick = onclick;
  if (id) b.id = id;
  return b;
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
type Tab = 'table' | 'fixtures' | 'ko' | 'team' | 'market' | 'packs';

export function initSeasonUI(api: Api) {
  let career: Career | null = load();
  let tab: Tab = 'table';
  let busy = false;
  let pick: Club | null = null;
  const progress = { updates: 0, lastMs: 0 };
  const market = { pos: 'all', rarity: 'all', tier: 'all', sort: 'overall' };

  function load(): Career | null {
    try {
      const c = deserializeCareer(localStorage.getItem(KEY));
      if (c) return c;
      // 第 5 步旧档自动升级（I 节）。
      const old = deserializeSeason(localStorage.getItem(OLD_KEY), clubIds);
      if (old) {
        const up = careerFromSeason(old);
        syncMarket(up);
        localStorage.setItem(KEY, serializeCareer(up));
        localStorage.removeItem(OLD_KEY);
        return up;
      }
    } catch { /* 无痕模式 */ }
    return null;
  }
  function save() {
    if (!career) return;
    try { localStorage.setItem(KEY, serializeCareer(career)); } catch { /* 无痕模式 */ }
  }
  const S = () => career!.season;
  const me = () => club(career!.club);
  const mine = () => playerClub(career!);
  const clubIn = (id: string): Club => (id === career!.club ? mine() : { ...club(id), squad: squadOf(career!, id) });
  const status = (id: string): CardStatus => {
    const st = career!.players[id];
    if (!st) return {};
    const why = unavailable(st);
    return { fitness: st.fitness, form: st.form, level: st.level, locked: !!why,
      tag: why === 'injury' ? `伤${st.injury}` : why === 'ban' ? `停${st.ban}` : undefined };
  };
  const ovr = (p: PlayerCard) => p.overall + (career!.players[p.id]?.level ?? 1) - 1;

  // ———————— 主菜单 ————————
  byId<HTMLImageElement>('menu-art').src = menuArt;
  function openMenu() {
    career = load();
    const cont = byId<HTMLButtonElement>('menu-continue');
    cont.hidden = !career;
    byId('menu-export').hidden = !career;
    if (career) {
      const r = currentRound(S());
      byId('menu-continue-sub').textContent = `${me().name} · 第 ${career.seasonNo} 季 · ${r === null ? '赛季已结束' : roundName(r)} · 经费 ${moneyText(career.money)}`;
    }
    showStep('step-menu');
  }
  byId('menu-continue').onclick = () => { if (career) { if (currentRound(S()) === null) openEnd(); else openHub(); } };
  byId('menu-new').onclick = () => {
    if (career) {
      dialog('开始新经营？', [el('p', '', `当前经营（${me().name} · 第 ${career.seasonNo} 季）会被覆盖。`)],
        [['取消', () => {}], ['开始新经营', () => openNew()]]);
    } else openNew();
  };
  byId('menu-friendly').onclick = () => api.friendly();
  byId('menu-deck').onclick = () => api.openDeck();
  // 导出 / 导入（I 节）。
  byId('menu-export').onclick = () => {
    if (!career) return;
    const blob = new Blob([exportCareer(career)], { type: 'application/json' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = exportName(career);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const fileInput = byId<HTMLInputElement>('menu-file');
  byId('menu-import').onclick = () => { fileInput.value = ''; fileInput.click(); };
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    importText(await file.text());
  };
  function importText(text: string) {
    const c = importCareer(text);
    if (!c) { dialog('导入失败', [el('p', '', '存档文件无效，本地存档没有改动。')], [['好', () => {}]]); return false; }
    const apply = () => { career = c; save(); if (currentRound(S()) === null) openEnd(); else openHub(); };
    if (load()) dialog('导入存档？', [el('p', '', `会覆盖当前存档，换成「${club(c.club).name} · 第 ${c.seasonNo} 季」。`)], [['取消', () => {}], ['覆盖并导入', apply]]);
    else apply();
    return true;
  }

  // ———————— 新经营 ————————
  function openNew(preset?: Club) {
    pick = preset ?? (career ? me() : null);
    if (career) byId<HTMLSelectElement>('new-level').value = S().level;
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
    career = startCareer(seed, id, level);
    tab = 'table';
    save();
    openDraw();
  }

  // ———————— 抽签结果 ————————
  function openDraw() {
    const s = S();
    byId('draw-title').textContent = `第 ${career!.seasonNo} 季联赛阶段抽签 · ${me().name}`;
    const list0 = s.fixtures.filter(f => f.round <= 8 && (f.home === s.club || f.away === s.club));
    const grid = byId('draw-grid');
    grid.classList.add('reveal');
    const cells: HTMLElement[] = [];
    for (let pot = 1; pot <= 4; pot++) {
      cells.push(el('h2', '', `第 ${pot} 档`));
      const list = list0.filter(f => club(f.home === s.club ? f.away : f.home).tier === pot)
        .sort((a, b) => Number(b.home === s.club) - Number(a.home === s.club));
      for (const f of list) {
        const opp = clubIn(f.home === s.club ? f.away : f.home);
        const home = f.home === s.club;
        const card = el('div', 'draw-card');
        card.dataset.club = opp.id;
        card.dataset.venue = home ? 'home' : 'away';
        card.style.animationDelay = `${cells.length * 0.18}s`;
        const meta = el('span', '', `第 ${f.round} 轮 · ${home ? '主场' : '客场'} · ${lineupOverall(opp.squad, aiLineupOf(career!, opp.id)).toFixed(1)}`);
        card.append(kitSwatch(opp), el('b', '', opp.name), meta);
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
    const s = S();
    if (!busy && currentRound(s) !== null && !playerFixture(s) && playerOutcome(s) === null) void runRound(ranks());
    else afterRound();
  }
  const ranks = () => new Map(table(S(), seasonClubs).map((r, i) => [r.id, i + 1]));
  function renderHub() {
    const s = S();
    const r = currentRound(s);
    const outcome = playerOutcome(s);
    byId('hub-title').textContent = me().name;
    byId('hub-round').textContent = r === null ? `第 ${career!.seasonNo} 季结束` : `${roundName(r)}${r <= 8 ? `（${r}/8）` : ''}`;
    const rank = ranks().get(s.club)!;
    byId('hub-rank').textContent = s.league ? `联赛阶段第 ${s.league.indexOf(s.club) + 1} 名` : `排名 第 ${rank}`;
    byId('hub-level').textContent = `难度 ${levelName[s.level]}`;
    rollNumber(byId('hub-money'), career!.money, v => `经费 ${moneyText(v)}`);
    renderNext(r, outcome);
    for (const b of document.querySelectorAll<HTMLButtonElement>('#hub-tabs [data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    const pane = byId('hub-pane');
    const scroll = pane.scrollTop;
    pane.replaceChildren(...(tab === 'table' ? renderTable() : tab === 'fixtures' ? renderFixtures() : tab === 'ko' ? renderKO()
      : tab === 'team' ? renderTeam() : tab === 'market' ? renderMarket() : renderPacks()));
    pane.scrollTop = scroll;
    for (const id of ['hub-lineup', 'hub-deck']) byId<HTMLButtonElement>(id).disabled = busy;
  }
  function renderNext(r: number | null, outcome: string | null) {
    const s = S(), c = career!;
    const box = byId('hub-next');
    const f = playerFixture(s);
    const nodes: HTMLElement[] = [];
    if (f) {
      const home = f.home === s.club;
      const opp = clubIn(home ? f.away : f.home);
      nodes.push(el('h2', '', `下一场 · ${roundName(f.round)}`));
      const vs = el('div', 'vs');
      const side = (x: Club, tag: string) => { const d = el('div', 'side'); d.append(kitSwatch(x), el('b', '', x.short), el('small', '', tag)); return d; };
      const venue = stageOf(f.round) === 'final' ? '中立' : '';
      vs.append(side(club(f.home), venue || '主'), el('span', 'v', 'vs'), side(club(f.away), venue || '客'));
      nodes.push(vs);
      const tie = f.tie ? s.ties.find(t => t.id === f.tie) : undefined;
      const first = tie ? s.fixtures.find(x => x.tie === tie.id && x.id !== f.id && x.result) : undefined;
      nodes.push(el('p', 'meta', first ? `首回合 ${club(first.home).short} ${sc(first.result)} ${club(first.away).short}` :
        `${home ? '主场' : '客场'}对 ${opp.name}（首发均分 ${lineupOverall(opp.squad, aiLineupOf(c, opp.id)).toFixed(1)}）`));
      // 伤停与体能（K 节 3）。
      const out = squadIds(c, c.club).filter(id => unavailable(c.players[id]));
      const fit = c.lineup.starters.reduce((a, id) => a + c.players[id].fitness, 0) / 11;
      nodes.push(el('p', 'meta', `首发平均体能 ${fit.toFixed(0)} · 伤停 ${out.length} 人${opponentLevel(c) !== s.level ? ' · 对手难度升一档（战术泄露）' : ''}`));
      const block = blockers(c);
      if (block.length) {
        const warn = el('div', 'blockers');
        warn.id = 'hub-blockers';
        for (const b of block) warn.append(el('p', '', b));
        if (c.pending.reward) warn.append(button('领取奖励', '', () => openReward(), 'hub-reward'));
        if (c.pending.event) warn.append(button('处理事件', '', () => openEvent(), 'hub-event'));
        if (lineupProblem(c)) warn.append(button('自动选阵（避开伤停）', '', () => { c.lineup = autoCareerLineup(c); save(); renderHub(); }, 'hub-autofix'));
        nodes.push(warn);
      }
      const actions = el('div', 'actions');
      const play = button('开始比赛', 'primary', () => playMatch(f), 'hub-play');
      const auto = button('自动模拟本场', '', () => autoMatch(f), 'hub-auto');
      play.disabled = auto.disabled = block.length > 0 || busy;
      actions.append(play, auto);
      nodes.push(actions);
    } else if (r === null) {
      nodes.push(el('h2', '', '赛季结束'));
      nodes.push(button('查看结果', 'primary', () => openEnd(), 'hub-end'));
    } else if (outcome) {
      nodes.push(el('h2', '', `本季成绩：${outcome}`));
      nodes.push(el('p', 'meta', `比赛还在继续：${roundName(r)}`));
      const b = button('模拟剩余赛程', 'primary', () => void runRest(), 'hub-rest');
      b.disabled = busy || !!career!.pending.reward || !!career!.pending.event;
      if (career!.pending.reward) nodes.push(button('领取奖励', '', () => openReward(), 'hub-reward'));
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
    const s = S();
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
    const s = S();
    const list = el('div', 'fixtures');
    for (const f of s.fixtures.filter(x => x.home === s.club || x.away === s.club).sort((a, b) => a.round - b.round)) {
      const home = f.home === s.club;
      const opp = club(home ? f.away : f.home);
      const row = el('div', 'fx');
      const r = f.result;
      const a = r ? r.score[home ? 0 : 1] : 0, b = r ? r.score[home ? 1 : 0] : 0;
      if (r) row.classList.add(a > b ? 'w' : a < b ? 'l' : 'd');
      row.append(el('span', 'rd', roundName(f.round)), el('span', 'ha', stageOf(f.round) === 'final' ? '中' : home ? '主' : '客'));
      const nm = el('span', 'op'); nm.append(kitSwatch(opp), el('span', '', opp.name));
      row.append(nm, el('b', 'res', r ? `${a}–${b}${pensText(r, !home)}` : '未赛'));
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
    const s = S();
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

  // ———————— 球队分页（K 节 2） ————————
  function renderTeam(): HTMLElement[] {
    const c = career!;
    const w = windowOf(c);
    const t = el('table', 'squad-table');
    const head = el('tr');
    for (const [h, cls] of [['号', ''], ['球员', 'tl'], ['位置', 'px'], ['年龄', 'px'], ['总评', ''], ['状态', ''], ['体能', ''], ['', ''], ['出场', 'px'], ['进球', 'px'], ['黄牌', 'px'], ['身价', ''], ['', '']]) head.append(el('th', cls, h));
    t.append(head);
    const squad = squadOf(c, c.club).sort((a, b) => ['GK', 'DF', 'MF', 'FW'].indexOf(a.pos) - ['GK', 'DF', 'MF', 'FW'].indexOf(b.pos) || ovr(b) - ovr(a));
    for (const p of squad) {
      const st = c.players[p.id];
      const tr = el('tr');
      tr.dataset.id = p.id;
      const why = unavailable(st);
      const fit = el('td', 'fitcell');
      const bar = el('i'); const fill = el('b'); fill.style.width = st.fitness + '%';
      fill.style.background = st.fitness >= 80 ? '#63AE18' : st.fitness >= 60 ? '#F9D930' : '#F63226';
      bar.append(fill); fit.append(bar, el('span', '', String(st.fitness)));
      tr.append(el('td', '', String(p.number)), el('td', 'tl', p.name), el('td', 'px', posName[p.pos]), el('td', 'px age', String(p.age ?? '')),
        el('td', '', st.level > 1 ? `${p.overall}+${st.level - 1}` : String(p.overall)),
        el('td', st.form > 0 ? 'up' : st.form < 0 ? 'down' : '', formArrow(st.form)), fit,
        el('td', 'tag', why === 'injury' ? `伤 ${st.injury}` : why === 'ban' ? `停 ${st.ban}` : ''),
        el('td', 'px', String(st.apps)), el('td', 'px', String(st.goals)), el('td', 'px', String(st.yellows)),
        el('td', '', moneyText(playerValue(c, p.id))));
      const act = el('td');
      if (w) {
        const problem = sellProblem(c, p.id);
        const b = button(`出售 ${moneyText(quickSellPrice(c, p.id))}`, 'sell', () => confirmSell(p), '');
        b.dataset.sell = p.id;
        b.disabled = !!problem || busy;
        if (problem) b.title = problem;
        act.append(b);
      }
      tr.append(act);
      t.append(tr);
    }
    const fin = el('div', 'finance');
    fin.append(el('h3', '', '财务记录'));
    for (const f of c.finance.slice(0, 20)) fin.append(el('p', f.amount > 0 ? 'in' : f.amount < 0 ? 'out' : '', `${f.amount > 0 ? '+' : ''}${f.amount ? moneyText(f.amount) : ''} ${f.note}`));
    const hist = el('div', 'finance');
    if (c.history.length) {
      hist.append(el('h3', '', '历届成绩'));
      for (const h of c.history) hist.append(el('p', '', `第 ${h.seasonNo} 季：${h.outcome}（冠军 ${club(h.champion).short}）`));
    }
    return [el('p', 'legend', `名单 ${squad.length}/30 · ${nextWindowText(c)}${w ? ' · 立即出售 = 身价 × 0.75' : ''}`), t, fin, hist];
  }
  function confirmSell(p: PlayerCard) {
    const c = career!;
    dialog(`出售 ${p.name}？`, [el('p', '', `立即出售给其他球队，收入 ${moneyText(quickSellPrice(c, p.id))}。`)], [['取消', () => {}], ['确认出售', () => {
      try { sellNow(c, p.id); save(); sfx.play('coin'); } catch (e) { toast((e as Error).message); }
      renderHub();
    }]]);
  }

  // ———————— 转会分页（K 节 2、D 节） ————————
  function renderMarket(): HTMLElement[] {
    const c = career!;
    const w = windowOf(c);
    const nodes: HTMLElement[] = [el('p', 'legend', `${nextWindowText(c)} · 经费 ${moneyText(c.money)} · 名单 ${squadIds(c, c.club).length}/30 · 首发球员要价 ×1.3`)];
    if (c.pending.offers.length) {
      nodes.push(el('h3', '', `${w ? windowName[w] : ''}报价`));
      for (const o of c.pending.offers) {
        const row = el('div', 'offer');
        row.dataset.offer = o.id;
        const p = cardIn(c, o.player);
        row.append(el('span', '', `${club(o.club).short} 出价 ${moneyText(o.amount)} 求购 ${p.name}（身价 ${moneyText(playerValue(c, o.player))}）`));
        const yes = button('接受', 'primary', () => { try { acceptOffer(c, o.id); save(); sfx.play('coin'); } catch (e) { toast((e as Error).message); } renderHub(); });
        const no = button('拒绝', '', () => { const hurt = rejectOffer(c, o.id); save(); if (hurt) toast(`${p.short} 心思被打乱，状态 −1`); renderHub(); });
        yes.disabled = !!sellProblem(c, o.player);
        row.append(yes, no);
        nodes.push(row);
      }
    }
    const filters = el('div', 'filters');
    const sel = (key: keyof typeof market, opts: [string, string][]) => {
      const s = el('select');
      s.dataset.filter = key;
      for (const [v, t] of opts) s.append(new Option(t, v));
      s.value = market[key];
      s.onchange = () => { market[key] = s.value; renderHub(); };
      return s;
    };
    filters.append(
      sel('pos', [['all', '全部位置'], ['GK', '门将'], ['DF', '后卫'], ['MF', '中场'], ['FW', '前锋']]),
      sel('rarity', [['all', '全部稀有度'], ['legend', '传奇卡'], ['gold', '金卡'], ['silver', '银卡'], ['bronze', '铜卡']]),
      sel('tier', [['all', '全部档位'], ['1', '第 1 档'], ['2', '第 2 档'], ['3', '第 3 档'], ['4', '第 4 档']]),
      sel('sort', [['overall', '按总评'], ['price', '按要价'], ['cheap', '要价从低到高'], ['young', '年龄从小到大']]),
    );
    nodes.push(filters);
    let list = marketList(c).filter(e => (market.pos === 'all' || e.card.pos === market.pos)
      && (market.rarity === 'all' || e.card.rarity === market.rarity) && (market.tier === 'all' || String(club(e.club).tier) === market.tier));
    list = list.sort((a, b) => market.sort === 'overall' ? b.card.overall - a.card.overall || a.price - b.price
      : market.sort === 'young' ? (a.card.age ?? 0) - (b.card.age ?? 0) || b.card.overall - a.card.overall
      : market.sort === 'price' ? b.price - a.price : a.price - b.price);
    const t = el('table', 'squad-table market');
    const head = el('tr');
    for (const [h, cls] of [['球员', 'tl'], ['球队', ''], ['位置', 'px'], ['年龄', 'px'], ['总评', ''], ['稀有度', 'px'], ['要价', ''], ['', '']]) head.append(el('th', cls, h));
    t.append(head);
    for (const e of list.slice(0, 60)) {
      const tr = el('tr');
      tr.dataset.id = e.card.id;
      const problem = buyProblem(c, e.card.id);
      const b = button('买入', 'buy', () => confirmBuy(e.card.id, e.price));
      b.dataset.buy = e.card.id;
      b.disabled = !!problem || busy;
      if (problem) b.title = problem;
      tr.append(el('td', 'tl', e.card.name), el('td', '', club(e.club).short), el('td', 'px', posName[e.card.pos]), el('td', 'px age', String(e.card.age ?? '')),
        el('td', '', String(e.card.overall)), el('td', 'px', rarityName[e.card.rarity]), el('td', '', `${moneyText(e.price)}${e.starter ? ' ★' : ''}`));
      const act = el('td'); act.append(b); tr.append(act);
      t.append(tr);
    }
    nodes.push(t);
    if (list.length > 60) nodes.push(el('p', 'legend', `共 ${list.length} 人，只列前 60 个；用上面的筛选缩小范围。`));
    return nodes;
  }
  function confirmBuy(id: string, price: number) {
    const c = career!;
    const p = cardIn(c, id);
    dialog(`买入 ${p.name}？`, [el('p', '', `${club(p.club).name} · ${posName[p.pos]} · ${p.age} 岁 · 总评 ${p.overall} · 要价 ${moneyText(price)}`)], [['取消', () => {}], ['确认买入', () => {
      try { buy(c, id); save(); toast(`签下 ${p.name}`); } catch (e) { toast((e as Error).message); }
      renderHub();
    }]]);
  }

  // ———————— 卡包分页（E、H 节） ————————
  function renderPacks(): HTMLElement[] {
    const c = career!;
    const grid = el('div', 'packs');
    for (const kind of ['standard', 'premium'] as PackKind[]) {
      const spec = packs[kind];
      const box = el('div', 'pack');
      box.dataset.pack = kind;
      const img = el('img'); img.src = artUrl(packArts, spec.art); img.alt = spec.name;
      const r = spec.rarity;
      box.append(img, el('b', '', spec.name), el('span', '', `${spec.cards} 张 · ${moneyText(spec.price)}`),
        el('small', '', `每张 ${spec.player}% 球员卡（铜 ${r[0]}% / 银 ${r[1]}% / 金 ${r[2]}% / 传奇 ${r[3]}%），其余为未拥有的战术卡${spec.guarantee ? '；保底 1 张金卡以上球员' : ''}`));
      const b = button(`购买并打开`, 'primary', () => buyPack(kind));
      b.dataset.buyPack = kind;
      b.disabled = c.money < spec.price || busy;
      box.append(b);
      grid.append(box);
    }
    const owned = el('div', 'owned');
    owned.append(el('h3', '', `战术卡收藏 ${c.tactics.length}/24`));
    const row = el('div', 'tactic-row');
    for (const id of c.tactics) row.append(api.tacticCard(id));
    owned.append(row);
    if (unownedTactics(c).length) owned.append(el('p', 'legend', `还差 ${unownedTactics(c).length} 张：开卡包或赢球三选一获得。`));
    return [el('p', 'legend', `经费 ${moneyText(c.money)} · 卡包随时能开 · 名单满 30 人时抽到的球员按身价 50% 折现`), grid, owned];
  }
  function prizeElement(p: Prize): HTMLElement {
    if (p.type === 'tactic') return api.tacticCard(p.id);
    return cardElement(cardIn(career!, p.id));
  }
  function buyPack(kind: PackKind) {
    const c = career!;
    let got: Gained[];
    try { got = openPack(c, kind); } catch (e) { toast((e as Error).message); return; }
    save();
    renderHub();
    showPack(kind, got);
  }
  /** 开包动画（E 节）：光效旋转，卡依次翻开，可点跳过。 */
  function showPack(kind: PackKind, got: Gained[]) {
    const stage = el('div', 'pack-stage');
    const glow = el('img', 'glow'); glow.src = glowArt; glow.alt = '';
    const row = el('div', 'pack-cards');
    got.forEach((g, i) => {
      const slot = el('div', 'pack-slot');
      const rarity = g.prize.type === 'player' ? baseCard(g.prize.id)!.rarity : 'tactic';
      slot.dataset.rarity = rarity;
      slot.style.animationDelay = `${0.4 + i * 0.6}s`;
      slot.append(prizeElement(g.prize));
      const note = g.prize.type === 'player'
        ? (g.converted ? `名单已满，折现 ${moneyText(g.converted)}` : `签下 ${baseCard(g.prize.id)!.name}（${club(baseCard(g.prize.id)!.club).short}）`)
        : (g.converted ? `重复，折现 ${moneyText(g.converted)}` : '新战术卡');
      slot.append(el('small', '', note));
      row.append(slot);
    });
    stage.append(glow, row);
    // 音效：每翻一张响一次，传奇卡多一层高音（与 flipIn 动画的延时对齐）。
    const timers = got.map((g, i) => window.setTimeout(() => sfx.play('pack', {
      legend: g.prize.type === 'player' && baseCard(g.prize.id)!.rarity === 'legend' }), (0.4 + i * 0.6) * 1000));
    stage.onclick = () => { stage.classList.add('skip'); timers.forEach(t => clearTimeout(t)); };
    dialog(`${packs[kind].name} · 开包`, [stage], [['好', () => renderHub()]]);
  }

  // ———————— 三选一（F 节） ————————
  function openReward(after?: () => void) {
    const c = career!;
    const list = c.pending.reward;
    if (!list) { after?.(); return; }
    let chosen = -1;
    const row = el('div', 'reward-row');
    const slots = list.map((p, i) => {
      const slot = el('div', 'reward-slot');
      slot.dataset.index = String(i);
      const card = prizeElement(p);
      const label = p.type === 'player'
        ? `${baseCard(p.id)!.name} · ${posName[baseCard(p.id)!.pos]} · ${rarityName[baseCard(p.id)!.rarity]}（${club(baseCard(p.id)!.club).short}）`
        : '战术卡（新）';
      slot.append(card, el('small', '', label));
      slot.onclick = () => { chosen = i; for (const s of slots) s.classList.toggle('chosen', s === slot); confirm.disabled = false; };
      return slot;
    });
    row.append(...slots);
    const confirm = button('选这张', 'primary', () => {
      if (chosen < 0) return;
      const g = chooseReward(c, chosen);
      save(); closeDialog();
      if (g?.converted) toast(`名单已满，折现 ${moneyText(g.converted)}`);
      renderHub(); (after ?? (() => openEvent()))();
    }, 'reward-pick');
    confirm.disabled = true;
    const skip = button(`都不要，折现 ${moneyText(SKIP_REWARD)}`, '', () => { chooseReward(c, -1); save(); sfx.play('coin'); closeDialog(); renderHub(); (after ?? (() => openEvent()))(); }, 'reward-skip');
    dialogRaw('赢球奖励 · 三选一', [el('p', 'note', '对手越强，奖励稀有度越高。'), row], [skip, confirm]);
  }

  // ———————— 事件卡（G 节） ————————
  function openEvent(after?: () => void) {
    const c = career!;
    if (!c.pending.event) { after?.(); return; }
    const v = eventView(c);
    const card = el('div', 'event-card');
    card.dataset.event = String(v.id);
    const frame = el('img', 'frame'); frame.src = eventFrame; frame.alt = '';
    const art = el('img', 'art'); art.src = artUrl(eventArts, v.art); art.alt = v.name;
    card.append(frame, art, el('b', '', v.name));
    const text = el('p', 'event-text', v.text);
    const done = (choice: 0 | 1) => {
      let out = '';
      try { out = resolveEvent(c, choice); } catch (e) { toast((e as Error).message); return; }
      save(); closeDialog(); toast(`${v.name}：${out}`); renderHub(); after?.();
    };
    const buttons = v.options
      ? v.options.map((o, i) => { const b = button(`${o.label}：${o.text}`, i === 1 ? 'primary' : '', () => done(i as 0 | 1)); b.dataset.choice = String(i); b.disabled = !o.enabled; return b; })
      : [button('好的', 'primary', () => done(0))];
    dialogRaw('事件卡', [card, text], buttons);
  }

  // ———————— 组阵、卡组（经营模式） ————————
  const lineupOptions = (): CareerLineupOptions => ({
    lineup: career!.lineup,
    save: l => { career!.lineup = l; save(); },
    status,
    auto: formation => autoCareerLineup(career!, formation),
    problem: l => lineupProblem(career!, l),
  });
  const careerDeck = () => api.openCareerDeck(career!.tactics, career!.deck, d => { career!.deck = d; save(); });
  for (const b of document.querySelectorAll<HTMLButtonElement>('#hub-tabs [data-tab]')) {
    b.onclick = () => { tab = b.dataset.tab as Tab; renderHub(); };
  }
  byId('hub-menu').onclick = () => { if (!busy) openMenu(); };
  byId('hub-lineup').onclick = () => { if (!busy) api.editLineup(mine(), () => openHub(), lineupOptions()); };
  byId('hub-deck').onclick = () => careerDeck();

  // ———————— 踢玩家那场 ————————
  function contextFor(f: Fixture): SeasonMatch {
    const s = S(), c = career!;
    const home = f.home === s.club;
    const before = ranks();
    const oppId = home ? f.away : f.home;
    const a = careerTeam(c, c.club), b = careerTeam(c, oppId);
    return {
      season: s, fixture: f, player: mine(), opponent: clubIn(oppId),
      venue: stageOf(f.round) === 'final' ? 'neutral' : home ? 'home' : 'away',
      title: roundName(f.round), level: opponentLevel(c), seed: fixtureSeed(s, f), pens: needsPens(s, f),
      lineups: [a.lineup, b.lineup], teams: playerSetups(f, home, a.setup, b.setup), deck: [...c.deck],
      done: result => { finish(f, result, before); },
      back: () => openHub(),
      openDeck: careerDeck,
    };
  }
  function playMatch(f: Fixture) { if (!busy && !blockers(career!).length) api.play(contextFor(f)); }
  function autoMatch(f: Fixture) {
    if (busy || blockers(career!).length) return;
    const before = ranks();
    finish(f, careerSimulate(career!, f), before);
  }
  function finish(f: Fixture, result: Result, before: Map<string, number>) {
    const s = S();
    const round = f.round;
    recordCareer(career!, f.id, result);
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
      if (!f.result && currentRound(S()) === f.round) {
        recordCareer(career!, f.id, careerSimulate(career!, f));
        save();
      }
    }
    progress.lastMs = performance.now() - started;
    busy = false;
  }
  async function runRound(before: Map<string, number>) {
    if (busy) return;
    const s = S();
    const round = currentRound(s);
    if (round === null) return;
    await simulateList(pending(s), (i, n) => `模拟其他比赛 ${i}/${n}`);
    summary(round, before);
  }
  async function runRest() {
    if (busy) return;
    const s = S();
    while (currentRound(s) !== null) {
      const r = currentRound(s)!;
      await simulateList(pending(s), (i, n) => `${roundName(r)} ${i}/${n}`);
    }
    renderHub();
    openEnd();
  }

  // ———————— 本轮比分 + 赛后报告 + 阶段提示 ————————
  function summary(round: number, before: Map<string, number>) {
    const s = S(), c = career!;
    const list = el('div', 'round-list');
    const isMine = (f: Fixture) => f.home === s.club || f.away === s.club;
    for (const f of s.fixtures.filter(x => x.round === round).sort((a, b) => Number(isMine(b)) - Number(isMine(a)))) {
      const row = el('div', 'rr');
      if (isMine(f)) row.classList.add('me');
      row.append(el('span', 'h', club(f.home).short), el('b', '', sc(f.result)), el('span', 'a', club(f.away).short), el('small', '', pensText(f.result)));
      list.append(row);
    }
    const notes: HTMLElement[] = [];
    if (round <= 8) {
      const now = ranks();
      const a = before.get(s.club)!, b = now.get(s.club)!;
      const rank = el('p', 'note', round === 1 ? `排名 第 ${b}` : `排名 ${a} → ${b}`);
      if (round !== 1 && a !== b) rank.append(el('span', `rank-arrow ${a > b ? 'up' : 'down'}`, a > b ? `（↑${a - b}）` : `（↓${b - a}）`));
      notes.push(rank);
    }
    const msg = stageMessage(round);
    if (msg) notes.push(el('p', 'stage-msg', msg));
    // 赛后报告（K 节 4）。
    if (c.pending.report?.length) {
      const rep = el('div', 'report');
      rep.id = 'match-report';
      rep.append(el('h3', '', '赛后报告'));
      for (const line of c.pending.report) rep.append(el('p', /受伤|红牌|停赛|↓/.test(line) ? 'bad' : /奖金|升到|伤愈|↑/.test(line) ? 'good' : '', line));
      notes.push(rep);
      delete c.pending.report;
      save();
    }
    dialog(`${roundName(round)} · 比分`, [...notes, list], [['好', () => {
      if (currentRound(s) === null) { openEnd(); return; }
      openHub();
    }]]);
  }
  /** 本轮结束回到主页后：依次弹出三选一、事件卡。 */
  function afterRound() {
    if (busy || byId<HTMLDialogElement>('season-dialog').open) return;
    const c = career!;
    if (c.pending.reward) openReward(() => openEvent());
    else if (c.pending.event) openEvent();
  }
  function stageMessage(round: number): string {
    const s = S();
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

  // ———————— 赛季结束（J 节） ————————
  function openEnd() {
    const s = S(), c = career!;
    const champ = club(s.champion!);
    const fin = s.ties.find(t => t.stage === 'final')!;
    const runner = club(fin.winner === fin.hi ? fin.lo : fin.hi);
    const finalFx = s.fixtures.find(f => f.tie === fin.id)!;
    const big = el('div', 'champion');
    big.append(kitSwatch(champ), el('b', '', champ.name));
    byId('end-body').replaceChildren(
      el('p', 'label', `第 ${c.seasonNo} 季欧冠冠军`), big,
      el('p', '', `决赛：${club(finalFx.home).short} ${sc(finalFx.result)} ${club(finalFx.away).short}${pensText(finalFx.result)}`),
      el('p', '', `亚军：${runner.name}`),
      el('p', 'mine', `${me().name}：${playerOutcome(s) ?? ''}`),
      el('p', '', `经费 ${moneyText(c.money)} · 名单 ${squadIds(c, c.club).length} 人 · 战术卡 ${c.tactics.length}/24`),
    );
    if (c.pending.reward) openReward(() => {});
    showStep('step-end');
  }
  byId('end-next').onclick = () => {
    const c = career!;
    if (c.pending.reward) chooseReward(c, -1);
    const aging = nextSeason(c);
    tab = 'table';
    save();
    // 第 9 步（age-v1.md E）：新赛季先看退役与青训、成长与下滑，再看抽签。
    const lines = aging.lines.length ? aging.lines : ['本队没有人退役。'];
    const rep = el('div', 'report');
    rep.id = 'aging-report';
    for (const line of lines) rep.append(el('p', /退役|↓/.test(line) ? 'bad' : /青训|↑/.test(line) ? 'good' : '', line));
    dialog(`第 ${c.seasonNo} 季 · 退役与青训`, [el('p', 'note', `全世界本季 ${aging.retired} 人退役，各队用青训新人补上。球员都长了一岁。`), rep], [['看抽签', () => openDraw()]]);
  };
  byId('end-again').onclick = () => openNew(me());
  byId('end-menu').onclick = () => openMenu();

  // ———————— 通用弹窗与提示 ————————
  function dialog(title: string, body: HTMLElement[], buttons: [string, () => void][]) {
    dialogRaw(title, body, buttons.map(([text, fn], i) => {
      const b = el('button', i === buttons.length - 1 ? 'primary' : '', text);
      b.onclick = () => { closeDialog(); fn(); };
      return b;
    }));
  }
  function dialogRaw(title: string, body: HTMLElement[], buttons: HTMLElement[]) {
    const d = byId<HTMLDialogElement>('season-dialog');
    byId('season-dialog-title').textContent = title;
    byId('season-dialog-body').replaceChildren(...body);
    byId('season-dialog-actions').replaceChildren(...buttons);
    if (!d.open) { d.showModal?.(); d.open || d.setAttribute('open', ''); }
  }
  function closeDialog() { byId<HTMLDialogElement>('season-dialog').close(); }
  function toast(text: string) {
    const t = byId('career-toast');
    t.textContent = text;
    t.hidden = false;
    t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
    clearTimeout((toast as unknown as { timer?: number }).timer);
    (toast as unknown as { timer?: number }).timer = window.setTimeout(() => { t.hidden = true; }, 2600);
  }

  return {
    openMenu, openHub,
    career: () => career,
    season: () => career?.season ?? null,
    busy: () => busy,
    progress,
    save,
    render: () => renderHub(),
    /** 测试钩子：用指定种子开新经营（跳过随机种子）。 */
    newSeason,
    /** 测试钩子：导入存档文本（等同于选了文件）。 */
    importText,
    /** 测试钩子：导出文本。 */
    exportText: () => (career ? exportCareer(career) : ''),
    /** 测试钩子：同步把赛季跑到结束（玩家场次也自动模拟，奖励折现、事件选不花钱的）。 */
    simulateToEnd() {
      const c = career!;
      while (currentRound(c.season) !== null) {
        clearAll();
        for (const f of pending(c.season)) recordCareer(c, f.id, careerSimulate(c, f));
      }
      clearAll();
      save();
      openEnd();
    },
    /** 测试钩子：同步模拟到第 round 轮之前。 */
    simulateUntil(round: number) {
      const c = career!;
      while ((currentRound(c.season) ?? 99) < round) {
        clearAll();
        for (const f of pending(c.season)) recordCareer(c, f.id, careerSimulate(c, f));
      }
      clearAll();
      save();
      openHub();
    },
    /** 测试钩子：强制一张事件卡。 */
    forceEvent(id: number, target?: string) { career!.pending.event = { id, ...(target ? { target } : {}) }; save(); renderHub(); },
    /** 测试钩子：让某球员受伤 n 场。 */
    injure(id: string, n: number) { career!.players[id].injury = n; save(); },
  };
  /** 测试钩子用：奖励折现、事件选不花钱的选项、阵容避开伤停。 */
  function clearAll() {
    const c = career!;
    if (c.pending.reward) chooseReward(c, -1);
    if (c.pending.event) autoResolve(c);
    delete c.pending.report;
    if (lineupProblem(c)) c.lineup = autoCareerLineup(c);
  }
}
