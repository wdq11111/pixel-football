// 欧冠赛季（规格 season-v1.md）：抽签、排赛程、积分榜、后台模拟、点球大战、淘汰赛、赛季推进、存档。
// 纯逻辑，遵守 src/sim 的确定性禁令（不碰 DOM，不用 Math.random、Date、三角/指数函数）。
import { random } from './model';
import { strHash } from './roster';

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
