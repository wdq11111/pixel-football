// 欧冠赛季（规格 season-v1.md）：抽签、排赛程、积分榜、后台模拟、点球大战、淘汰赛、赛季推进、存档。
// 纯逻辑，遵守 src/sim 的确定性禁令（不碰 DOM、不用随机数和时间函数、不用三角/指数函数）。
import { GAME_RULES, Simulation, hashState } from './index';
import { clamp, random } from './model';
import { strHash } from './roster';
import type { Rules, State, Team, TeamSetup } from './types';

// ———————————————————————— 抽签（B1、B2） ————————————————————————

export interface DrawTeam { id: string; pot: number; country: string }
/** 联赛阶段一场比赛（未排轮次前 round = 0）。 */
export interface LeagueGame { home: string; away: string; round: number }

type Rng = { rng: number };
export const rngOf = (seed: number): Rng => ({ rng: (seed >>> 0) || 0x9e3779b9 });
export const mix = (seed: number, text: string) => (strHash(`${seed >>> 0}:${text}`) >>> 0) || 1;
function shuffle<T>(list: T[], rng: Rng): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random(rng) * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

class Budget extends Error {}

/** 一次带种子的回溯搜索；回退超过 limit 步抛 Budget。返回 [主队下标, 客队下标][]。 */
function drawOnce(teams: readonly DrawTeam[], rng: Rng, limit: number): [number, number][] {
  const n = teams.length;
  const pots = [...new Set(teams.map(t => t.pot))].sort((a, b) => a - b);
  const P = pots.length;
  const potOf = teams.map(t => pots.indexOf(t.pot));
  const members = pots.map((_, p) => teams.map((_, i) => i).filter(i => potOf[i] === p));
  const hostOf = teams.map(() => new Array<number>(P).fill(-1)); // hostOf[i][q] = i 主场接待的 q 档球队
  const awayOf = teams.map(() => new Array<number>(P).fill(-1)); // awayOf[j][p] = j 客场去的 p 档球队
  const plays = teams.map(() => new Set<number>());
  const countryCount = teams.map(() => new Map<string, number>());
  let steps = 0;

  const ok = (i: number, j: number) => {
    if (i === j || plays[i].has(j)) return false;
    const ci = teams[i].country, cj = teams[j].country;
    if (ci === cj) return false;
    return (countryCount[i].get(cj) ?? 0) < 2 && (countryCount[j].get(ci) ?? 0) < 2;
  };
  const set = (i: number, j: number, on: boolean) => {
    const q = potOf[j], p = potOf[i];
    hostOf[i][q] = on ? j : -1;
    awayOf[j][p] = on ? i : -1;
    const d = on ? 1 : -1;
    if (on) { plays[i].add(j); plays[j].add(i); } else { plays[i].delete(j); plays[j].delete(i); }
    const ci = teams[i].country, cj = teams[j].country;
    countryCount[i].set(cj, (countryCount[i].get(cj) ?? 0) + d);
    countryCount[j].set(ci, (countryCount[j].get(ci) ?? 0) + d);
  };
  // 空位：主场位 (i, q) 或客场位 (j, p)；选候选最少的。
  const slots: [kind: 0 | 1, team: number, pot: number][] = [];
  for (let i = 0; i < n; i++) for (let q = 0; q < P; q++) slots.push([0, i, q], [1, i, q]);
  shuffle(slots, rng);

  function candidates(kind: 0 | 1, t: number, p: number): number[] {
    const out: number[] = [];
    if (kind === 0) { for (const j of members[p]) if (awayOf[j][potOf[t]] < 0 && ok(t, j)) out.push(j); }
    else for (const i of members[p]) if (hostOf[i][potOf[t]] < 0 && ok(i, t)) out.push(i);
    return out;
  }
  function solve(left: number): boolean {
    if (left === 0) return true;
    let best: number[] | null = null; let bk: 0 | 1 = 0; let bt = 0;
    for (const [kind, t, p] of slots) {
      if ((kind === 0 ? hostOf[t][p] : awayOf[t][p]) >= 0) continue;
      const c = candidates(kind, t, p);
      if (!best || c.length < best.length) { best = c; bk = kind; bt = t; if (c.length <= 1) break; }
    }
    if (!best || best.length === 0) return false;
    for (const x of shuffle(best, rng)) {
      const [i, j] = bk === 0 ? [bt, x] : [x, bt];
      set(i, j, true);
      if (solve(left - 1)) return true;
      set(i, j, false);
      if (++steps > limit) throw new Budget();
    }
    return false;
  }
  if (!solve(n * P)) throw new Budget();
  const games: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let q = 0; q < P; q++) games.push([i, hostOf[i][q]]);
  return games;
}

/** 把 144 场排进 8 轮：每轮每队正好 1 场，不出现连续 3 个主场或客场。跨轮回溯。 */
function scheduleOnce(n: number, games: [number, number][], rounds: number, rng: Rng, limit: number): number[] {
  const roundOf = new Array<number>(games.length).fill(-1);
  const byTeam = Array.from({ length: n }, () => [] as number[]);
  games.forEach(([h, a], g) => { byTeam[h].push(g); byTeam[a].push(g); });
  const venue = Array.from({ length: n }, () => new Array<number>(rounds).fill(0)); // 1 主 −1 客
  let steps = 0;
  const streakOk = (t: number, r: number, v: number) =>
    !(r >= 2 && venue[t][r - 1] === v && venue[t][r - 2] === v);

  const place = (r: number, left: number): boolean => {
    if (left === 0) return r + 1 === rounds || place(r + 1, n);
    let bt = -1; let opts: number[] = [];
    for (let t = 0; t < n; t++) {
      if (venue[t][r] !== 0) continue;
      const o = byTeam[t].filter(g => roundOf[g] < 0 && venue[games[g][0]][r] === 0 && venue[games[g][1]][r] === 0
        && streakOk(games[g][0], r, 1) && streakOk(games[g][1], r, -1));
      if (bt < 0 || o.length < opts.length) { bt = t; opts = o; if (o.length <= 1) break; }
    }
    if (opts.length === 0) return false;
    for (const g of shuffle(opts, rng)) {
      const [h, a] = games[g];
      roundOf[g] = r; venue[h][r] = 1; venue[a][r] = -1;
      if (place(r, left - 2)) return true;
      roundOf[g] = -1; venue[h][r] = venue[a][r] = 0;
      if (++steps > limit) throw new Budget();
    }
    return false;
  };
  if (!place(0, n)) throw new Budget();
  return roundOf;
}

/** 联赛阶段抽签 + 排赛程（规格 B 节）。同种子永远同结果。 */
export function leagueDraw(teams: readonly DrawTeam[], seed: number): LeagueGame[] {
  for (let attempt = 0; attempt < 50; attempt++) {
    const rng = rngOf(mix(seed, `draw-${attempt}`));
    let games: [number, number][];
    try { games = drawOnce(teams, rng, 20000); } catch (e) { if (e instanceof Budget) { continue; } throw e; }
    for (let s = 0; s < 20; s++) {
      try {
        const rounds = scheduleOnce(teams.length, games, 8, rngOf(mix(seed, `sched-${attempt}-${s}`)), 20000);
        return games.map(([h, a], g) => ({ home: teams[h].id, away: teams[a].id, round: rounds[g] + 1 }))
          .sort((x, y) => x.round - y.round || teams.findIndex(t => t.id === x.home) - teams.findIndex(t => t.id === y.home));
      } catch (e) { if (!(e instanceof Budget)) throw e; }
    }
  }
  throw new Error('抽签失败');
}

// ———————————————————————— 比赛结果与积分榜（C 节） ————————————————————————

export interface Result {
  /** [主队, 客队] */
  score: [number, number];
  yellows: [number, number];
  reds: [number, number];
  /** 进球人卡片 id（第 6 步用），[主队, 客队]。 */
  scorers: [string[], string[]];
  /** 点球大战（只在需要时有）：每脚是否罚进，[主队, 客队]。 */
  pens?: { kicks: [boolean[], boolean[]]; first: 0 | 1 };
  /** 玩家球队明细（规格 career-v1.md B 节，只在需要时有）。 */
  detail?: Detail;
}
/** 一队的赛果明细：side = 这队在 Result 里是主（0）还是客（1）。键都是卡片 id。 */
export interface Detail {
  side: 0 | 1;
  /** 上场过的人（首发 + 换上的）。 */
  played: string[];
  started: string[];
  /** 上场过的人终场体能 ×100（取整）。 */
  energy: Record<string, number>;
  yellows: Record<string, number>;
  reds: string[];
  /** 被犯规次数。 */
  fouled: Record<string, number>;
  /** 第 8 步：比赛中受伤的人（规则开时总有这个字段，可能为空）。 */
  injured?: string[];
}
export interface Row {
  id: string; played: number; won: number; drawn: number; lost: number; gf: number; ga: number; gd: number; pts: number;
  awayGf: number; awayWon: number; oppPts: number; oppGd: number; oppGf: number; discipline: number;
}
/** 11 条排名规则的字段与方向（1 = 大者在前，−1 = 小者在前）；最后一条系数由 rank 决定。 */
export const tiebreaks: readonly [keyof Row, 1 | -1][] = [
  ['pts', 1], ['gd', 1], ['gf', 1], ['awayGf', 1], ['won', 1], ['awayWon', 1],
  ['oppPts', 1], ['oppGd', 1], ['oppGf', 1], ['discipline', -1],
];

/** 积分榜：teams 全部球队 id，games 联赛阶段比赛（没有 result 的不计），rank(id) 越小系数越高。 */
export function standings(teams: readonly string[], games: readonly { home: string; away: string; result?: Result }[],
  rank: (id: string) => number): Row[] {
  const rows = new Map<string, Row>(teams.map(id => [id, {
    id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, pts: 0,
    awayGf: 0, awayWon: 0, oppPts: 0, oppGd: 0, oppGf: 0, discipline: 0,
  }]));
  const opps = new Map<string, string[]>(teams.map(id => [id, []]));
  for (const g of games) {
    if (!g.result) continue;
    const { score, yellows, reds } = g.result;
    ([[g.home, 0], [g.away, 1]] as const).forEach(([id, side]) => {
      const r = rows.get(id)!;
      const f = score[side], a = score[1 - side];
      r.played++; r.gf += f; r.ga += a;
      if (f > a) r.won++; else if (f === a) r.drawn++; else r.lost++;
      if (side === 1) { r.awayGf += f; if (f > a) r.awayWon++; }
      r.discipline += yellows[side] + 3 * reds[side];
      opps.get(id)!.push(side === 0 ? g.away : g.home);
    });
  }
  for (const r of rows.values()) { r.gd = r.gf - r.ga; r.pts = 3 * r.won + r.drawn; }
  for (const r of rows.values()) for (const o of opps.get(r.id)!) {
    const x = rows.get(o)!;
    r.oppPts += x.pts; r.oppGd += x.gd; r.oppGf += x.gf;
  }
  return [...rows.values()].sort((a, b) => {
    for (const [k, dir] of tiebreaks) if (a[k] !== b[k]) return ((b[k] as number) - (a[k] as number)) * dir;
    return rank(a.id) - rank(b.id);
  });
}

// ———————————————————————— 点球大战（D4） ————————————————————————

export interface Shootout { kicks: [boolean[], boolean[]]; first: 0 | 1 }
export const penaltyChance = (shooting: number, goalkeeping: number) => clamp(0.76 + (shooting - goalkeeping) / 250, 0.6, 0.9);
export const shootoutScore = (s: Shootout): [number, number] =>
  [s.kicks[0].filter(Boolean).length, s.kicks[1].filter(Boolean).length];

/** 点球大战：takers[t] = 该队罚球人射门属性（已排好顺序），keepers[t] = 该队门将扑救。 */
export function shootout(seed: number, takers: readonly [readonly number[], readonly number[]],
  keepers: readonly [number, number]): Shootout {
  const rng = rngOf(mix(seed, 'pens'));
  const first: 0 | 1 = random(rng) < 0.5 ? 0 : 1;
  const order: [Team, Team] = [first, first === 0 ? 1 : 0];
  const kicks: [boolean[], boolean[]] = [[], []];
  const goals = [0, 0];
  const kick = (t: Team) => {
    const list = takers[t];
    const ok = random(rng) < penaltyChance(list[kicks[t].length % list.length], keepers[t === 0 ? 1 : 0]);
    kicks[t].push(ok);
    if (ok) goals[t]++;
  };
  // 前 5 轮：一方已不可能追上就结束。
  const decided = () => {
    const left = (t: Team) => 5 - kicks[t].length;
    return goals[0] > goals[1] + left(1) || goals[1] > goals[0] + left(0);
  };
  for (let round = 0; round < 5; round++) {
    for (const t of order) { kick(t); if (decided()) return { kicks, first }; }
  }
  while (goals[0] === goals[1]) { kick(order[0]); kick(order[1]); }
  return { kicks, first };
}

/** 从终场状态取罚球人和门将（D4）：场上未罚下的人按射门从高到低，门将最后；两队人数取少者。 */
export function shootoutFromState(state: State): Shootout {
  const side = (t: Team) => state.players.filter(p => p.team === t && p.onPitch && !p.sentOff);
  const lists = ([0, 1] as const).map(t => side(t).sort((a, b) =>
    Number(a.goalkeeper) - Number(b.goalkeeper) || b.attributes.shooting - a.attributes.shooting || a.id - b.id));
  const n = Math.min(lists[0].length, lists[1].length);
  const keeper = (t: Team) => {
    const on = side(t);
    const gk = on.find(p => p.goalkeeper) ?? [...on].sort((a, b) => b.attributes.goalkeeping - a.attributes.goalkeeping)[0];
    return gk?.attributes.goalkeeping ?? 0;
  };
  return shootout(state.seed,
    [lists[0].slice(0, n).map(p => p.attributes.shooting), lists[1].slice(0, n).map(p => p.attributes.shooting)],
    [keeper(0), keeper(1)]);
}

// ———————————————————————— 单场结果（E1、E2） ————————————————————————

/** 由终场引擎状态生成结果。ids[t] = 引擎 t 队 18 人的卡片 id；home = 哪个引擎队是主队；
 *  pens(score) 返回 true 时（两回合总比分平、决赛打平）追加点球大战。 */
export function resultFromState(state: State, ids: readonly [readonly string[], readonly string[]], home: Team,
  pens?: (score: [number, number]) => boolean, detailTeam?: Team): Result {
  const h = home, a: Team = home === 0 ? 1 : 0;
  const count = (type: string, t: Team) => state.events.filter(e => e.type === type && e.team === t).length;
  const scorers = (t: Team) => state.events.filter(e => e.type === 'goal' && e.team === t && e.player !== undefined)
    .map(e => ids[t][e.player! % 18] ?? '');
  const result: Result = {
    score: [state.score[h], state.score[a]],
    yellows: [count('yellow', h), count('yellow', a)],
    reds: [count('red', h), count('red', a)],
    scorers: [scorers(h), scorers(a)],
  };
  if (pens?.(result.score)) {
    const s = shootoutFromState(state);
    result.pens = { kicks: [s.kicks[h], s.kicks[a]], first: s.first === h ? 0 : 1 };
  }
  if (detailTeam !== undefined) result.detail = detailFromState(state, ids[detailTeam], detailTeam, detailTeam === home ? 0 : 1);
  return result;
}

/** 一队的赛果明细（规格 career-v1.md B 节）。 */
export function detailFromState(state: State, ids: readonly string[], t: Team, side: 0 | 1): Detail {
  const card = (pid: number) => ids[pid % 18] ?? '';
  const mine = state.players.filter(p => p.team === t && p.used);
  const d: Detail = { side, played: [], started: [], energy: {}, yellows: {}, reds: [], fouled: {},
    ...(state.rules?.injuries ? { injured: [] } : {}) };
  for (const p of mine) {
    const id = card(p.id);
    d.played.push(id);
    if (p.id % 18 < 11) d.started.push(id);
    d.energy[id] = Math.floor(p.energy * 100 + 0.5);
  }
  for (const e of state.events) {
    if (e.player === undefined) continue;
    if (e.type === 'yellow' && e.team === t) { const id = card(e.player); d.yellows[id] = (d.yellows[id] ?? 0) + 1; }
    if (e.type === 'red' && e.team === t) d.reds.push(card(e.player));
    if (e.type === 'foul' && e.team !== t && e.other !== undefined && Math.floor(e.other / 18) === t) {
      const id = card(e.other); d.fouled[id] = (d.fouled[id] ?? 0) + 1;
    }
    if (e.type === 'injury' && e.team === t) d.injured?.push(card(e.player));
  }
  return d;
}

/** 后台模拟一场（E2）：0 队 = 主队，不出牌、不下指令。 */
/** 第 7 步主场优势（规格 polish-v1.md B2）：主队全部引擎属性（体能除外）+HOME_BOOST，上限 99。 */
export const HOME = { boost: 3 };
export function withHome(setup: TeamSetup, boost = HOME.boost): TeamSetup {
  if (!boost) return setup;
  return {
    ...setup,
    players: setup.players.map(p => {
      const attributes = { ...p.attributes };
      for (const k of Object.keys(attributes) as (keyof typeof attributes)[]) {
        if (k !== 'stamina') attributes[k] = clamp(attributes[k] + boost, 0, 99);
      }
      return { ...p, attributes };
    }),
  };
}
/** 一场赛季比赛的两队设置（0 = 主队）：决赛中立场地不加主场优势。 */
export const fixtureSetups = (f: Pick<Fixture, 'round'>, home: TeamSetup, away: TeamSetup): [TeamSetup, TeamSetup] =>
  [stageOf(f.round) === 'final' ? home : withHome(home), away];

/** 玩家亲自踢的那场（引擎 0 队 = 玩家）：主场优势加在真正的主队身上，与后台模拟同一规则。 */
export function playerSetups(f: Pick<Fixture, 'round'>, playerHome: boolean, player: TeamSetup, opponent: TeamSetup): [TeamSetup, TeamSetup] {
  const [h, a] = fixtureSetups(f, playerHome ? player : opponent, playerHome ? opponent : player);
  return playerHome ? [h, a] : [a, h];
}

/** 第 8 步：游戏里的后台/自动模拟都开点球和伤病，没有教练所以由引擎自动换伤员。 */
export const BACKGROUND_RULES: Rules = { ...GAME_RULES, autoSub: [true, true] };
export function simulateGame(seed: number, setups: readonly [TeamSetup, TeamSetup],
  ids: readonly [readonly string[], readonly string[]], pens?: (score: [number, number]) => boolean, detailTeam?: Team,
  rules: Rules | null = BACKGROUND_RULES) {
  const sim = new Simulation({ seed, teams: setups, ...(rules ? { rules } : {}) });
  while (sim.state.phase !== 'finished') sim.step();
  return { result: resultFromState(sim.state, ids, 0, pens, detailTeam), hash: hashState(sim.state) };
}

// ———————————————————————— 赛季（D、E3、E4） ————————————————————————

export type Stage = 'league' | 'playoff' | 'r16' | 'qf' | 'sf' | 'final';
export type SeasonLevel = 'easy' | 'normal' | 'hard';
export const ROUNDS = 17;
export const stageOf = (round: number): Stage =>
  round <= 8 ? 'league' : round <= 10 ? 'playoff' : round <= 12 ? 'r16' : round <= 14 ? 'qf' : round <= 16 ? 'sf' : 'final';
export const stageName: Record<Stage, string> = { league: '联赛阶段', playoff: '附加赛', r16: '16 强', qf: '8 强', sf: '半决赛', final: '决赛' };
/** 轮次名：「联赛阶段第 3 轮」「16 强 第二回合」「决赛」。 */
export function roundName(round: number): string {
  const st = stageOf(round);
  if (st === 'league') return `联赛阶段第 ${round} 轮`;
  if (st === 'final') return '决赛';
  return `${stageName[st]} ${round % 2 === 1 ? '第一回合' : '第二回合'}`;
}
const firstRound: Record<Exclude<Stage, 'league'>, number> = { playoff: 9, r16: 11, qf: 13, sf: 15, final: 17 };

export interface Fixture { id: string; round: number; home: string; away: string; tie?: string; result?: Result }
/** 淘汰赛一对：hi = 联赛排名靠前的一方（第二回合主场），lo = 另一方。 */
export interface Tie { id: string; stage: Exclude<Stage, 'league'>; slot: number; hi: string; lo: string; winner?: string }
export interface Season {
  version: 1; seed: number; club: string; level: SeasonLevel;
  fixtures: Fixture[]; ties: Tie[];
  /** 联赛阶段最终排名（第 8 轮后）。 */
  league?: string[];
  /** 16 强第 k 场：hi = 联赛前 8 的球队，from = 附加赛第几对的胜者（第 8 轮后抽签）。 */
  r16?: { hi: string; from: number }[];
  champion?: string;
}

/** 赛季要用到的球队信息（由调用方从 src/data 传入，测试可替换）。 */
export interface SeasonClub { id: string; tier: number; country: string }

export function newSeason(clubsIn: readonly SeasonClub[], seed: number, club: string, level: SeasonLevel): Season {
  const draw = leagueDraw(clubsIn.map(c => ({ id: c.id, pot: c.tier, country: c.country })), seed);
  return {
    version: 1, seed: seed >>> 0, club, level, ties: [],
    fixtures: draw.map(g => ({ id: `L-${g.home}-${g.away}`, round: g.round, home: g.home, away: g.away })),
  };
}

export const fixtureSeed = (s: Season, f: Fixture) => mix(s.seed, f.id);
export function currentRound(s: Season): number | null {
  let r: number | null = null;
  for (const f of s.fixtures) if (!f.result && (r === null || f.round < r)) r = f.round;
  return r;
}
export const pending = (s: Season) => { const r = currentRound(s); return s.fixtures.filter(f => f.round === r && !f.result); };
export const playerFixture = (s: Season) => pending(s).find(f => f.home === s.club || f.away === s.club) ?? null;
export const leagueFixtures = (s: Season) => s.fixtures.filter(f => f.round <= 8);
export const tieById = (s: Season, id: string) => s.ties.find(t => t.id === id);
export const clubRank = (clubsIn: readonly SeasonClub[]) => {
  const order = [...clubsIn].sort((a, b) => a.tier - b.tier || clubsIn.indexOf(a) - clubsIn.indexOf(b)).map(c => c.id);
  return (id: string) => order.indexOf(id);
};
export const table = (s: Season, clubsIn: readonly SeasonClub[]) =>
  standings(clubsIn.map(c => c.id), leagueFixtures(s), clubRank(clubsIn));

/** 一对淘汰赛两回合（决赛一场）的总比分 [hi, lo] 与点球。 */
export function aggregate(s: Season, tie: Tie) {
  const legs = s.fixtures.filter(f => f.tie === tie.id);
  const total: [number, number] = [0, 0];
  let pens: [number, number] | null = null;
  for (const f of legs) {
    if (!f.result) continue;
    const hiHome = f.home === tie.hi;
    total[0] += f.result.score[hiHome ? 0 : 1];
    total[1] += f.result.score[hiHome ? 1 : 0];
    if (f.result.pens) {
      const p = shootoutScore(f.result.pens);
      pens = hiHome ? p : [p[1], p[0]];
    }
  }
  return { legs, total, pens, done: legs.length > 0 && legs.every(f => f.result) };
}

/** 这场打完后是否要点球（D3）：决赛打平，或第二回合后总比分平。 */
export function needsPens(s: Season, f: Fixture): (score: [number, number]) => boolean {
  const tie = f.tie ? tieById(s, f.tie) : undefined;
  if (!tie) return () => false;
  if (tie.stage === 'final') return score => score[0] === score[1];
  const first = s.fixtures.find(x => x.tie === tie.id && x.id !== f.id);
  if (!first || f.round < first.round || !first.result) return () => false;
  return score => {
    const g = (club: string) => (first.home === club ? first.result!.score[0] : first.result!.score[1])
      + (f.home === club ? score[0] : score[1]);
    return g(tie.hi) === g(tie.lo);
  };
}

function addTie(s: Season, stage: Tie['stage'], slot: number, x: string, y: string) {
  const league = s.league!;
  const [hi, lo] = league.indexOf(x) < league.indexOf(y) ? [x, y] : [y, x];
  const id = `${stage}${slot}`;
  s.ties.push({ id, stage, slot, hi, lo });
  const r = firstRound[stage];
  if (stage === 'final') s.fixtures.push({ id: `${id}`, round: r, home: hi, away: lo, tie: id });
  else s.fixtures.push(
    { id: `${id}-1`, round: r, home: lo, away: hi, tie: id },
    { id: `${id}-2`, round: r + 1, home: hi, away: lo, tie: id });
}
const winnerOf = (s: Season, stage: Tie['stage'], slot: number) => s.ties.find(t => t.stage === stage && t.slot === slot)!.winner!;

/** 一轮全部赛完后推进（E3）：决出晋级、生成下一阶段对阵，必要时抽签。 */
function advance(s: Season, clubsIn: readonly SeasonClub[]) {
  for (;;) {
    const done = s.fixtures.filter(f => f.result).reduce((m, f) => Math.max(m, f.round), 0);
    if (currentRound(s) !== null || s.champion) return;
    // 决出已完成的淘汰赛对。
    for (const t of s.ties) if (!t.winner) {
      const a = aggregate(s, t);
      if (!a.done) continue;
      const [x, y] = a.pens && a.total[0] === a.total[1] ? a.pens : a.total;
      t.winner = x > y ? t.hi : t.lo;
    }
    const rng = rngOf(mix(s.seed, `ko-${done}`));
    if (done === 8) {
      s.league = table(s, clubsIn).map(r => r.id);
      const at = (pos: number) => s.league![pos - 1];
      // 附加赛（D1）：组 k = [9+2k, 10+2k] 对 [24−2k, 23−2k]，组内谁对谁抽签；第 k 组占第 2k、2k+1 对。
      for (let k = 0; k < 4; k++) {
        const hi = [at(9 + 2 * k), at(10 + 2 * k)];
        const lo = shuffle([at(23 - 2 * k), at(24 - 2 * k)], rng);
        addTie(s, 'playoff', 2 * k, hi[0], lo[0]);
        addTie(s, 'playoff', 2 * k + 1, hi[1], lo[1]);
      }
      // 16 强（D2）：前 8 名每组两队抽上/下半区，附加赛对应组的两对抽给它们。
      // 半区内顺序 [1/2 组, 7/8 组, 3/4 组, 5/6 组]；1/2 组对附加赛第 3 组（15/16 对 17/18），依此类推。
      const order = [0, 3, 1, 2];
      const halves: { hi: string; from: number }[][] = [[], []];
      for (const g of order) {
        const tops = shuffle([at(1 + 2 * g), at(2 + 2 * g)], rng);
        const po = 3 - g;
        const froms = shuffle([2 * po, 2 * po + 1], rng);
        halves[0].push({ hi: tops[0], from: froms[0] });
        halves[1].push({ hi: tops[1], from: froms[1] });
      }
      s.r16 = [...halves[0], ...halves[1]];
    } else if (done === 10) {
      s.r16!.forEach((m, k) => addTie(s, 'r16', k, m.hi, winnerOf(s, 'playoff', m.from)));
    } else if (done === 12) {
      for (let k = 0; k < 4; k++) addTie(s, 'qf', k, winnerOf(s, 'r16', 2 * k), winnerOf(s, 'r16', 2 * k + 1));
    } else if (done === 14) {
      for (let k = 0; k < 2; k++) addTie(s, 'sf', k, winnerOf(s, 'qf', 2 * k), winnerOf(s, 'qf', 2 * k + 1));
    } else if (done === 16) {
      addTie(s, 'final', 0, winnerOf(s, 'sf', 0), winnerOf(s, 'sf', 1));
    } else if (done === 17) {
      s.champion = winnerOf(s, 'final', 0);
      return;
    } else return;
  }
}

/** 记录一场结果并推进赛季。 */
export function record(s: Season, clubsIn: readonly SeasonClub[], fixtureId: string, result: Result) {
  const f = s.fixtures.find(x => x.id === fixtureId);
  if (!f) throw new RangeError(`没有这场比赛：${fixtureId}`);
  if (f.result) throw new RangeError(`已经赛过：${fixtureId}`);
  if (f.round !== currentRound(s)) throw new RangeError(`不是当前轮次：${fixtureId}`);
  f.result = result;
  advance(s, clubsIn);
}

/** 玩家的赛季成绩；还没结束（仍在比赛中）返回 null。 */
export function playerOutcome(s: Season): string | null {
  if (s.champion === s.club) return '冠军';
  const lost = [...s.ties].reverse().find(t => t.winner && t.winner !== s.club && (t.hi === s.club || t.lo === s.club));
  if (lost) return lost.stage === 'final' ? '亚军' : `${stageName[lost.stage]}出局`;
  if (s.league) {
    const pos = s.league.indexOf(s.club) + 1;
    if (pos > 24) return `联赛阶段第 ${pos} 名出局`;
  }
  return null;
}

// —— 存档（E4） ——
export const serializeSeason = (s: Season) => JSON.stringify(s);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isPair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(x => isInt(x) && x >= 0);
function validResult(r: unknown): boolean {
  if (r === undefined) return true;
  if (!r || typeof r !== 'object') return false;
  const x = r as Result;
  if (!isPair(x.score) || !isPair(x.yellows) || !isPair(x.reds)) return false;
  if (!Array.isArray(x.scorers) || x.scorers.length !== 2 || !x.scorers.every(a => Array.isArray(a) && a.every(v => typeof v === 'string'))) return false;
  if (x.pens !== undefined && !(x.pens && (x.pens.first === 0 || x.pens.first === 1) && Array.isArray(x.pens.kicks)
    && x.pens.kicks.length === 2 && x.pens.kicks.every(k => Array.isArray(k) && k.every(b => typeof b === 'boolean')))) return false;
  if (x.detail !== undefined) {
    const d = x.detail;
    const strs = (v: unknown) => Array.isArray(v) && v.every(isStr);
    const nums = (v: unknown) => !!v && typeof v === 'object' && Object.values(v as object).every(isInt);
    if (!d || (d.side !== 0 && d.side !== 1) || !strs(d.played) || !strs(d.started) || !strs(d.reds)
      || !nums(d.energy) || !nums(d.yellows) || !nums(d.fouled) || (d.injured !== undefined && !strs(d.injured))) return false;
  }
  return true;
}
/** 读档：版本、结构不对就返回 null（不抛错）。 */
export function deserializeSeason(text: string | null, clubIds: readonly string[]): Season | null {
  if (!text) return null;
  let s: Season;
  try { s = JSON.parse(text) as Season; } catch { return null; }
  if (!s || typeof s !== 'object' || s.version !== 1 || !isInt(s.seed) || !clubIds.includes(s.club)) return null;
  if (!['easy', 'normal', 'hard'].includes(s.level) || !Array.isArray(s.fixtures) || !Array.isArray(s.ties)) return null;
  for (const f of s.fixtures) {
    if (!f || !isStr(f.id) || !isInt(f.round) || f.round < 1 || f.round > ROUNDS) return null;
    if (!clubIds.includes(f.home) || !clubIds.includes(f.away) || !validResult(f.result)) return null;
    if (f.tie !== undefined && !isStr(f.tie)) return null;
  }
  if (s.fixtures.filter(f => f.round <= 8).length !== 144) return null;
  for (const t of s.ties) {
    if (!t || !isStr(t.id) || !clubIds.includes(t.hi) || !clubIds.includes(t.lo) || !isInt(t.slot)) return null;
    if (t.winner !== undefined && t.winner !== t.hi && t.winner !== t.lo) return null;
  }
  if (s.league !== undefined && !(Array.isArray(s.league) && s.league.length === clubIds.length)) return null;
  if (s.r16 !== undefined && !(Array.isArray(s.r16) && s.r16.length === 8)) return null;
  if (s.champion !== undefined && !clubIds.includes(s.champion)) return null;
  return s;
}
