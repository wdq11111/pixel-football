// 经营流程（规格 career-v1.md B–G 节串起来）：记录一场 → 赛后更新 → 赢球三选一 → 本轮结束掷事件 → 窗口同步；
// 开赛前的阻塞项；自动经理（测试、经济报告用）。纯逻辑，遵守 src/sim 的确定性禁令。
import { seasonAging } from './aging';
import { currentRound, pending, playerOutcome } from './season';
import type { Result } from './season';
import { addMoney, newCareer, PARTICIPATION, squadIds, tierBudget } from './career';
import { clubById, clubs } from '../data/index';
import { mix, newSeason } from './season';
import type { Career } from './career';
import { autoCareerLineup, careerRecord, careerSimulate, lineupProblem } from './manage';
import { syncMarket } from './market';
import { chooseReward, offerReward, prizeValue } from './packs';
import { autoResolve, rollEvent } from './events';
import type { SeasonLevel } from './season';

/** 新经营：建档并打开夏窗（生成 AI 报价）。 */
export function startCareer(seed: number, club: string, level: SeasonLevel): Career {
  const c = newCareer(seed, club, level);
  syncMarket(c);
  return c;
}

const involves = (c: Career, f: { home: string; away: string }) => f.home === c.club || f.away === c.club;

/** 记录一场（玩家的或后台的）并跑完经营流程。返回本场新增的报告行。 */
export function recordCareer(c: Career, fixtureId: string, result: Result): string[] {
  const f = c.season.fixtures.find(x => x.id === fixtureId);
  if (!f) throw new RangeError(`没有这场比赛：${fixtureId}`);
  const lines = careerRecord(c, fixtureId, result);
  if (involves(c, f)) {
    const side = f.home === c.club ? 0 : 1;
    if (result.score[side] > result.score[1 - side]) {
      // 赢球三选一（F 节），淘汰赛升一档。
      offerReward(c, f.id, side === 0 ? f.away : f.home, f.round > 8);
    }
  }
  if (lines.length) c.pending.report = [...(c.pending.report ?? []), ...lines];
  // 本轮全部赛完、玩家这轮踢过、赛季没结束且玩家没出局：掷事件（G 节）。
  const r = f.round;
  const roundDone = c.season.fixtures.filter(x => x.round === r).every(x => x.result);
  const played = c.season.fixtures.some(x => x.round === r && involves(c, x));
  if (roundDone && played && currentRound(c.season) !== null && !playerOutcome(c.season)) rollEvent(c, `event-R${r}`);
  syncMarket(c);
  return lines;
}
/** 开始下一场之前必须处理的事（K 节 3）。 */
export function blockers(c: Career): string[] {
  const out: string[] = [];
  if (c.pending.reward) out.push('有 1 个奖励待领取');
  if (c.pending.event) out.push('有 1 张事件卡待处理');
  const problem = lineupProblem(c);
  if (problem) out.push(`阵容问题：${problem}`);
  return out;
}

export interface AutoPolicy { reward?: (c: Career) => number; event?: (c: Career) => void; between?: (c: Career) => void }
/** 默认：三选一选价值最高的；事件选不花钱的选项。 */
export const defaultPolicy: Required<Omit<AutoPolicy, 'between'>> = {
  reward: c => {
    const list = c.pending.reward!;
    let best = 0;
    list.forEach((p, i) => { if (prizeValue(c, p) > prizeValue(c, list[best])) best = i; });
    return best;
  },
  event: c => { autoResolve(c); },
};
/** 处理全部阻塞项。 */
export function clearBlockers(c: Career, policy: AutoPolicy = {}) {
  if (c.pending.reward) chooseReward(c, (policy.reward ?? defaultPolicy.reward)(c));
  if (c.pending.event) (policy.event ?? defaultPolicy.event)(c);
  if (lineupProblem(c)) c.lineup = autoCareerLineup(c);
  delete c.pending.report;
}
/** 自动经理推进一轮：先清阻塞，玩家那场先踢，再踢其他场次。返回场数。 */
export function autoRound(c: Career, policy: AutoPolicy = {}): number {
  policy.between?.(c);
  clearBlockers(c, policy);
  const list = pending(c.season);
  const mine = list.find(f => involves(c, f));
  const order = mine ? [mine, ...list.filter(f => f !== mine)] : list;
  for (const f of order) recordCareer(c, f.id, careerSimulate(c, f));
  return order.length;
}
export function autoSeason(c: Career, policy: AutoPolicy = {}) {
  while (currentRound(c.season) !== null) autoRound(c, policy);
  clearBlockers(c, policy);
}

// ———————————————————————— 多赛季（J 节） ————————————————————————

/** 赛季结束后进入下一季：保留名单、等级、经验、状态、经费、收藏、世界归属；清伤停黄牌、体能回满；发下季经费；重新抽签。 */
export function nextSeason(c: Career) {
  const s = c.season;
  if (!s.champion) throw new RangeError('赛季还没结束');
  c.history.push({ seasonNo: c.seasonNo, outcome: playerOutcome(s) ?? '—', champion: s.champion });
  // 第 9 步（age-v1.md B）：成长衰退、退役、青训补人（年龄按刚结束的赛季算）。
  const aging = seasonAging(c);
  for (const id of squadIds(c, c.club)) {
    const st = c.players[id];
    Object.assign(st, { fitness: 100, injury: 0, ban: 0, yellows: 0, starts: 0, idle: 0, apps: 0, goals: 0 });
  }
  c.seasonNo++;
  const seed = mix(c.seed, `season-${c.seasonNo}`);
  c.season = newSeason(clubs.map(x => ({ id: x.id, tier: x.tier, country: x.country })), seed, c.club, s.level);
  c.done = [];
  c.pending = { offers: [] };
  c.recentEvents = [];
  delete c.leak;
  addMoney(c, PARTICIPATION, 'prize', `第 ${c.seasonNo} 季欧冠参赛奖金`);
  addMoney(c, Math.floor(tierBudget[clubById(c.club)!.tier] / 2), 'budget', `第 ${c.seasonNo} 季预算`);
  if (lineupProblem(c)) c.lineup = autoCareerLineup(c);
  syncMarket(c);
  return aging;
}
