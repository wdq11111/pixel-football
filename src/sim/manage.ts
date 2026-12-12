// 赛后经营更新（规格 career-v1.md B、C 节）：体能、状态、伤病、停赛、成长、可用性、奖金；经营档里的赛季推进。
// 纯逻辑，遵守 src/sim 的确定性禁令。
import { clubById } from '../data/index';
import { random } from './model';
import { autoLineup, validateLineup, lineupErrors } from './roster';
import type { Lineup } from './roster';
import {
  currentRound, fixtureSeed, fixtureSetups, needsPens, pending, record, rngOf, simulateGame,
} from './season';
import type { Detail, Fixture, Result, SeasonLevel } from './season';
import { seasonClubs } from './campaign';
import { addMoney, careerSeed, careerTeam, cardIn, squadIds, squadOf } from './career';
import type { Career, PlayerState } from './career';

// ———————————————————————— 奖金（C 节） ————————————————————————

export const PRIZE = { win: 210, draw: 70, r16: 1100, qf: 1250, sf: 1500, final: 1850, champion: 650 } as const;
const stagePrizeName = { r16: '进 16 强', qf: '进 8 强', sf: '进半决赛', final: '进决赛', champion: '夺冠' } as const;

// ———————————————————————— 状态规则（B 节） ————————————————————————

export const RECOVERY = 0.75;
export const MAX_LEVEL = 5;
export const xpNeed = (level: number) => 10 + 5 * (level - 1);
const clampForm = (v: number) => Math.max(-2, Math.min(2, v));
/** 第 8 步：规则开（明细带 injured）时赛后体检概率乘这个系数。 */
export const POST_MATCH_INJURY = 0.5;
/** 受伤概率（B3）。 */
export const injuryChance = (fouled: number, endEnergy: number) => 0.015 + 0.02 * fouled + (endEnergy < 20 ? 0.02 : 0);
/** 受伤场数（B3）：r、r2 为 [0,1) 随机数。 */
export const injuryLength = (r: number, r2: number) => (r < 0.55 ? 1 : r < 0.85 ? 2 : r2 < 0.5 ? 3 : 4);
/** 第 n 张累计黄牌是否停赛（B4）：第 3 张，之后第 5、7、9… 张。 */
export const yellowBan = (n: number) => n === 3 || (n >= 5 && n % 2 === 1);

export type Unavailable = 'injury' | 'ban' | null;
export function unavailable(st: PlayerState | undefined): Unavailable {
  if (!st) return null;
  return st.injury > 0 ? 'injury' : st.ban > 0 ? 'ban' : null;
}

/** 可用人数不够时临时放行的伤病球员（B6）：按剩余场数从少到多，直到可用 ≥ 18 且门将 ≥ 2。 */
export function forcedPlayers(c: Career): string[] {
  const squad = squadOf(c, c.club);
  const ok = squad.filter(p => !unavailable(c.players[p.id]));
  const enough = (list: typeof squad) => list.length >= 18 && list.filter(p => p.pos === 'GK').length >= 2;
  if (enough(ok)) return [];
  const injured = squad.filter(p => unavailable(c.players[p.id]) === 'injury')
    .sort((a, b) => c.players[a.id].injury - c.players[b.id].injury || a.number - b.number);
  const banned = squad.filter(p => unavailable(c.players[p.id]) === 'ban');
  const forced: string[] = [];
  const gkShort = () => [...ok].filter(p => p.pos === 'GK').length + forced.filter(id => cardIn(c, id).pos === 'GK').length < 2;
  // 先补门将，再按场数补人；伤病放完仍不够才放停赛的（极端情况，保证能开赛）。
  for (const list of [injured, banned]) {
    for (const p of list) if (gkShort() && p.pos === 'GK') forced.push(p.id);
    for (const p of list) {
      if (ok.length + forced.length >= 18 && !gkShort()) break;
      if (!forced.includes(p.id) && p.pos !== 'GK') forced.push(p.id);
    }
    if (ok.length + forced.length >= 18 && !gkShort()) break;
  }
  return forced;
}

/** 阵容问题（B6）：不合法或用了伤停球员时返回提示，否则 null。 */
export function lineupProblem(c: Career, lineup: Lineup = c.lineup): string | null {
  const squad = squadOf(c, c.club);
  const err = validateLineup(squad, lineup);
  if (err) return lineupErrors[err];
  const forced = forcedPlayers(c);
  for (const id of [...lineup.starters, ...lineup.bench]) {
    const why = unavailable(c.players[id]);
    if (why && !forced.includes(id)) {
      const p = cardIn(c, id);
      return `${p.short} ${why === 'injury' ? `受伤（还要缺席 ${c.players[id].injury} 场）` : `停赛 ${c.players[id].ban} 场`}`;
    }
  }
  return null;
}

/** 自动选阵（避开伤停）：沿用当前阵型。 */
export function autoCareerLineup(c: Career, formation = c.lineup.formation): Lineup {
  const forced = new Set(forcedPlayers(c));
  const exclude = squadIds(c, c.club).filter(id => unavailable(c.players[id]) && !forced.has(id));
  return autoLineup(squadOf(c, c.club), formation, exclude);
}

/** 玩家球队这场的赛后更新（B、C 节）。返回赛后报告行。同一场只结算一次。 */
export function applyMatch(c: Career, f: Fixture, result: Result): string[] {
  const key = `match-${f.id}`;
  if (c.done.includes(key)) return [];
  c.done.push(key);
  const lines: string[] = [];
  const side = f.home === c.club ? 0 : 1;
  const [gf, ga] = side === 0 ? result.score : [result.score[1], result.score[0]];
  const won = gf > ga;
  if (f.round <= 8) {
    if (won) { addMoney(c, PRIZE.win, 'prize', `联赛阶段第 ${f.round} 轮胜`); lines.push(`胜场奖金 +${PRIZE.win} 万`); }
    else if (gf === ga) { addMoney(c, PRIZE.draw, 'prize', `联赛阶段第 ${f.round} 轮平`); lines.push(`平局奖金 +${PRIZE.draw} 万`); }
  }
  if (c.leak) delete c.leak;
  const d: Detail | undefined = result.detail;
  const ids = squadIds(c, c.club);
  // 1. 赛前已经伤停的人「服刑」一场。
  const wasOut = new Set<string>();
  for (const id of ids) {
    const st = c.players[id];
    if (unavailable(st)) wasOut.add(id);
    const healed = st.injury === 1;
    if (st.injury > 0) st.injury--;
    if (st.ban > 0) st.ban--;
    if (healed) lines.push(`${cardIn(c, id).short} 伤愈`);
  }
  if (!d) return lines; // 旧档没有明细：只发奖金。
  const played = new Set(d.played), started = new Set(d.started);
  const goals = new Map<string, number>();
  for (const id of result.scorers[side]) goals.set(id, (goals.get(id) ?? 0) + 1);
  const rng = rngOf(careerSeed(c, `injury-${f.id}`));
  for (const id of ids) {
    const st = c.players[id];
    const p = cardIn(c, id);
    const g = goals.get(id) ?? 0;
    const before = st.form;
    if (played.has(id)) {
      st.apps++; st.goals += g;
      // 体能（B1）。
      st.fitness = d.energy[id] ?? st.fitness;
      // 状态（B2）。
      if (g > 0) st.form = clampForm(st.form + 1);
      if (started.has(id)) {
        st.starts++; st.idle = 0;
        if (st.starts >= 4 && (st.starts - 4) % 3 === 0) st.form = clampForm(st.form - 1);
      } else { st.starts = 0; st.idle = 0; }
      // 成长（B5）。
      st.xp += 1 + (started.has(id) ? 1 : 0) + Math.min(3, g) + (won ? 1 : 0);
      // 伤病（B3）：每个上场的人按名单顺序各抽 3 个数（是否受伤、场数两个），保证同一场结果固定。
      // 第 8 步（injury-penalty-v1.md D）：比赛中受伤必定缺席，场数 +1（2–5 场）；其余人赛后体检概率减半。
      const r0 = random(rng), r1 = random(rng), r2 = random(rng);
      if (d.injured?.includes(id)) {
        st.injury = Math.max(st.injury, Math.min(5, injuryLength(r1, r2) + 1));
        lines.push(`${p.short} 比赛中受伤，缺席 ${st.injury} 场`);
      } else if (r0 < injuryChance(d.fouled[id] ?? 0, d.energy[id] ?? 100) * (d.injured ? POST_MATCH_INJURY : 1)) {
        st.injury = Math.max(st.injury, injuryLength(r1, r2));
        lines.push(`${p.short} 受伤，缺席 ${st.injury} 场`);
      }
      // 停赛（B4）。
      if (d.reds.includes(id)) { st.ban++; lines.push(`${p.short} 红牌，停赛 1 场`); }
      else for (let k = 0; k < (d.yellows[id] ?? 0); k++) {
        st.yellows++;
        if (yellowBan(st.yellows)) { st.ban++; lines.push(`${p.short} 累计 ${st.yellows} 张黄牌，停赛 1 场`); }
      }
    } else {
      st.starts = 0;
      if (!wasOut.has(id)) {
        st.idle++;
        if (st.idle === 1 && st.form < 0) st.form = clampForm(st.form + 1);
        if (st.idle % 3 === 0) st.form = clampForm(st.form - 1);
      }
    }
    // 恢复（B1）：上场的人恢复缺口的 75%，没上场的回满。
    st.fitness = played.has(id) ? st.fitness + Math.floor(RECOVERY * (100 - st.fitness) + 0.5) : 100;
    lines.push(...levelUp(c, id));
    if (st.form !== before) lines.push(`${p.short} 状态 ${st.form > before ? '↑' : '↓'}（${st.form > 0 ? '+' : ''}${st.form}）`);
  }
  return lines;
}

/** 经验够了就升级（B5），返回报告行。 */
export function levelUp(c: Career, id: string): string[] {
  const st = c.players[id], lines: string[] = [];
  while (st.level < MAX_LEVEL && st.xp >= xpNeed(st.level)) {
    st.xp -= xpNeed(st.level); st.level++;
    lines.push(`${cardIn(c, id).short} 升到 ${st.level} 级`);
  }
  if (st.level >= MAX_LEVEL) st.xp = Math.min(st.xp, 99);
  return lines;
}

/** 赛季推进后的结算（C、B4 节）：晋级奖金各发一次；8 强打完黄牌清零。返回报告行。 */
export function settle(c: Career): string[] {
  const s = c.season, lines: string[] = [];
  const once = (key: string) => { if (c.done.includes(key)) return false; c.done.push(key); return true; };
  for (const stage of ['r16', 'qf', 'sf', 'final'] as const) {
    if (s.ties.some(t => t.stage === stage && (t.hi === c.club || t.lo === c.club)) && once(`prize-${stage}`)) {
      addMoney(c, PRIZE[stage], 'prize', stagePrizeName[stage]);
      lines.push(`${stagePrizeName[stage]}奖金 +${PRIZE[stage]} 万`);
    }
  }
  if (s.champion === c.club && once('prize-champion')) {
    addMoney(c, PRIZE.champion, 'prize', stagePrizeName.champion);
    lines.push(`夺冠奖金 +${PRIZE.champion} 万`);
  }
  const qfDone = s.fixtures.some(f => f.round === 14) && s.fixtures.filter(f => f.round === 14).every(f => f.result);
  if (qfDone && once('yellow-reset')) for (const st of Object.values(c.players)) st.yellows = 0;
  return lines;
}

// ———————————————————————— 经营档里的比赛 ————————————————————————

const levels: SeasonLevel[] = ['easy', 'normal', 'hard'];
/** 下一场对手教练难度（事件 58B 升一档）。 */
export const opponentLevel = (c: Career): SeasonLevel =>
  c.leak ? levels[Math.min(2, levels.indexOf(c.season.level) + 1)] : c.season.level;

/** 后台模拟一场（玩家球队用经营档阵容、体能；玩家那场带明细）。 */
export function careerSimulate(c: Career, f: Fixture): Result {
  const h = careerTeam(c, f.home), a = careerTeam(c, f.away);
  const detailTeam = f.home === c.club ? 0 : f.away === c.club ? 1 : undefined;
  return simulateGame(fixtureSeed(c.season, f), fixtureSetups(f, h.setup, a.setup), [h.ids, a.ids], needsPens(c.season, f), detailTeam).result;
}

/** 记录一场并做经营结算。返回报告行（玩家那场的赛后更新 + 晋级奖金）。 */
export function careerRecord(c: Career, fixtureId: string, result: Result): string[] {
  const f = c.season.fixtures.find(x => x.id === fixtureId);
  if (!f) throw new RangeError(`没有这场比赛：${fixtureId}`);
  record(c.season, seasonClubs, fixtureId, result);
  const lines = f.home === c.club || f.away === c.club ? applyMatch(c, f, result) : [];
  return [...lines, ...settle(c)];
}

/** 模拟当前轮次所有未赛场次（玩家那场先踢，用自动选阵避开伤停）。 */
export function careerRound(c: Career): number {
  const list = pending(c.season);
  const mine = list.find(f => f.home === c.club || f.away === c.club);
  if (mine && lineupProblem(c)) c.lineup = autoCareerLineup(c);
  const order = mine ? [mine, ...list.filter(f => f !== mine)] : list;
  for (const f of order) careerRecord(c, f.id, careerSimulate(c, f));
  return order.length;
}
export function careerToEnd(c: Career) { while (currentRound(c.season) !== null) careerRound(c); }
export const tierOf = (club: string) => clubById(club)!.tier;
