// 规格 career-v1.md 验收 2、3：赛后更新（体能、状态、成长、停赛、伤病）、可用性、奖金。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newCareer, squadIds, careerTeam } from '../src/sim/career';
import type { Career } from '../src/sim/career';
import {
  applyMatch, autoCareerLineup, careerSimulate, forcedPlayers, injuryLength, lineupProblem, PRIZE, settle, xpNeed,
} from '../src/sim/manage';
import { validateLineup } from '../src/sim/roster';
import { squadOf } from '../src/sim/career';
import { simulateGame } from '../src/sim/season';
import type { Detail, Fixture, Result } from '../src/sim/season';

let n = 0;
/** 构造玩家（主队）一场：score [我方, 对方]，played/started 默认 = 阵容首发。 */
function play(c: Career, opts: { score?: [number, number]; round?: number; played?: string[]; started?: string[];
  energy?: Record<string, number>; yellows?: Record<string, number>; reds?: string[]; scorers?: string[] } = {}) {
  const started = opts.started ?? c.lineup.starters;
  const played = opts.played ?? started;
  const energy: Record<string, number> = {};
  for (const id of played) energy[id] = opts.energy?.[id] ?? 40;
  const detail: Detail = { side: 0, played, started, energy, yellows: opts.yellows ?? {}, reds: opts.reds ?? [], fouled: {} };
  const score = opts.score ?? [0, 0];
  const result: Result = { score, yellows: [0, 0], reds: [0, 0], scorers: [opts.scorers ?? [], []], detail };
  const f: Fixture = { id: `T-${n++}`, round: opts.round ?? 1, home: c.club, away: 'real' };
  return applyMatch(c, f, result);
}
/** 关掉伤病随机（构造用例只测确定规则）：把要测的人设成不上场或检查前清掉伤病。 */
const clearInjuries = (c: Career) => { for (const st of Object.values(c.players)) st.injury = 0; };

test('体能：上场 = 终场体能，再恢复缺口 75%；没上场回满', () => {
  const c = newCareer(1, 'arsenal', 'normal');
  const [a, b] = c.lineup.starters;
  const bench = c.lineup.bench[3];
  c.players[bench].fitness = 70;
  play(c, { energy: { [a]: 30, [b]: 0 } });
  assert.equal(c.players[a].fitness, 30 + 53);
  assert.equal(c.players[b].fitness, 75);
  assert.equal(c.players[bench].fitness, 100);
});

test('状态：进球 +1、连续首发第 4/7 场 −1、替补上场清零、休息恢复、闲置第 3/6 场 −1、上下限', () => {
  const c = newCareer(2, 'arsenal', 'normal');
  const s = c.lineup.starters[5], idle = c.lineup.bench[6];
  const forms: number[] = [];
  for (let k = 1; k <= 7; k++) { play(c); clearInjuries(c); forms.push(c.players[s].form); }
  assert.deepEqual(forms, [0, 0, 0, -1, -1, -1, -2]);
  assert.equal(c.players[s].starts, 7);
  // 闲置：第 1 场休息恢复 +1（状态 < 0 时），第 3、6 场 −1。
  assert.equal(c.players[idle].form, -2, '闲置 7 场：第 3、6 场各 −1');
  play(c, { played: [...c.lineup.starters.slice(0, 10), idle, s].filter(x => x !== s).concat([s]), started: c.lineup.starters.filter(x => x !== s) });
  assert.equal(c.players[s].starts, 0, '替补上场：连续首发清零');
  clearInjuries(c);
  const rest = c.lineup.starters[5];
  c.players[rest].form = -1;
  play(c, { started: c.lineup.starters.filter(x => x !== rest), played: c.lineup.starters.filter(x => x !== rest) });
  assert.equal(c.players[rest].form, 0, '休息一场恢复 +1');
  // 进球与上限。
  const striker = c.lineup.starters[10];
  c.players[striker].form = 1;
  play(c, { scorers: [striker, striker], score: [2, 0] });
  assert.equal(c.players[striker].form, 2);
  play(c, { scorers: [striker], score: [1, 0] });
  assert.equal(c.players[striker].form, 2, '上限 +2');
});

test('成长：上场 +1、首发 +1、进球 +1（最多 3）、赢 +1；门槛 10 + 5×(等级−1)，最高 5 级', () => {
  const c = newCareer(3, 'arsenal', 'normal');
  const st = c.lineup.starters[10], sub = c.lineup.bench[2];
  const played = [...c.lineup.starters, sub];
  play(c, { score: [4, 0], scorers: [st, st, st, st], played });
  assert.equal(c.players[st].xp, 1 + 1 + 3 + 1);
  assert.equal(c.players[sub].xp, 1 + 1);
  play(c, { score: [1, 1] });
  assert.equal(c.players[st].level, 1);
  play(c, { score: [1, 1] });
  assert.equal(c.players[st].level, 2);
  assert.equal(c.players[st].xp, 6 + 2 + 2 - 10);
  assert.deepEqual([1, 2, 3, 4].map(xpNeed), [10, 15, 20, 25]);
  for (let k = 0; k < 40; k++) { play(c, { score: [3, 0], scorers: [st, st, st] }); clearInjuries(c); for (const x of Object.values(c.players)) x.ban = 0; }
  assert.equal(c.players[st].level, 5);
});

test('停赛：第 3、5 张黄牌各停 1 场；红牌停 1 场且两黄不计累计；每场递减；8 强后与赛季末清零', () => {
  const c = newCareer(4, 'arsenal', 'normal');
  const p = c.lineup.starters[3];
  const bans: number[] = [];
  for (let k = 1; k <= 5; k++) {
    if (c.players[p].ban > 0) { play(c, { started: c.lineup.starters.filter(x => x !== p), played: c.lineup.starters.filter(x => x !== p) }); }
    clearInjuries(c);
    play(c, { yellows: { [p]: 1 } });
    clearInjuries(c);
    bans.push(c.players[p].ban);
  }
  assert.deepEqual(bans, [0, 0, 1, 0, 1]);
  assert.equal(c.players[p].yellows, 5);
  const q = c.lineup.starters[4];
  play(c, { yellows: { [q]: 2 }, reds: [q] });
  assert.equal(c.players[q].ban, 1);
  assert.equal(c.players[q].yellows, 0, '两黄变红不计累计');
  assert.ok(lineupProblem(c)?.includes('停赛'));
  play(c, { started: c.lineup.starters.filter(x => x !== q), played: c.lineup.starters.filter(x => x !== q) });
  assert.equal(c.players[q].ban, 0, '服刑一场后解禁');
  // 8 强打完清零。
  c.season.fixtures.push({ id: 'qf-x', round: 14, home: 'real', away: 'psg', result: { score: [0, 0], yellows: [0, 0], reds: [0, 0], scorers: [[], []] } });
  settle(c);
  assert.equal(c.players[p].yellows, 0);
});

test('伤停可用性：用了伤病球员的阵容报错；自动选阵避开伤停且合法；不够 18 人时临时放行伤病球员', () => {
  const c = newCareer(5, 'arsenal', 'normal');
  const hurt = c.lineup.starters[2];
  c.players[hurt].injury = 2;
  assert.ok(lineupProblem(c)?.includes('受伤'));
  const fixed = autoCareerLineup(c);
  assert.ok(![...fixed.starters, ...fixed.bench].includes(hurt));
  c.lineup = fixed;
  assert.equal(lineupProblem(c), null);
  // 7 名非门将受伤 → 只剩 16 人可用 → 放行 2 名伤得最轻的。
  const outfield = squadOf(c, c.club).filter(p => p.pos !== 'GK').map(p => p.id).slice(0, 7);
  outfield.forEach((id, i) => { c.players[id].injury = i + 1; });
  const forced = forcedPlayers(c);
  assert.deepEqual(forced, [outfield[0], outfield[1]]);
  c.lineup = autoCareerLineup(c);
  assert.equal(validateLineup(squadOf(c, c.club), c.lineup), null);
  assert.equal(lineupProblem(c), null);
});

test('奖金：联赛阶段 5 胜 2 平 1 负 + 进 8 强 = 手算；每项只发一次', () => {
  const c = newCareer(6, 'arsenal', 'normal');
  const start = c.money;
  const scores: [number, number][] = [[1, 0], [2, 1], [0, 0], [3, 0], [1, 2], [1, 1], [2, 0], [4, 1]];
  scores.forEach((score, i) => { play(c, { score, round: i + 1 }); });
  assert.equal(c.money - start, 5 * PRIZE.win + 2 * PRIZE.draw);
  c.season.ties.push({ id: 'r16x', stage: 'r16', slot: 0, hi: 'arsenal', lo: 'lens' });
  c.season.ties.push({ id: 'qfx', stage: 'qf', slot: 0, hi: 'arsenal', lo: 'psg' });
  settle(c); settle(c);
  assert.equal(c.money - start, 5 * 210 + 2 * 70 + 1100 + 1250);
  // 淘汰赛胜场不发胜场奖金。
  const m = c.money;
  play(c, { score: [2, 0], round: 11 });
  assert.equal(c.money, m);
});

test('伤病：1000 场玩家比赛（200 场真实明细 × 5 个经营种子）每场平均 0.15–0.45 人；场数分布与 B3 相差 ≤ 5 个百分点；同种子一致', () => {
  const base = newCareer(1, 'arsenal', 'normal');
  const results: { f: Fixture; r: Result }[] = [];
  const t0 = careerTeam(base, 'arsenal'), opp = ['real', 'lens', 'brugge', 'napoli'];
  for (let i = 0; i < 200; i++) {
    const o = careerTeam(base, opp[i % 4]);
    const r = simulateGame(1000 + i, [t0.setup, o.setup], [t0.ids, o.ids], undefined, 0).result;
    results.push({ f: { id: `X-${i}`, round: 1, home: 'arsenal', away: opp[i % 4] }, r });
  }
  let injuries = 0, matches = 0;
  for (let seed = 1; seed <= 5; seed++) {
    for (const { f, r } of results) {
      const c = newCareer(seed * 7919, 'arsenal', 'normal');
      const lines = applyMatch(c, f, r);
      injuries += lines.filter(l => l.includes('受伤')).length;
      matches++;
    }
  }
  const rate = injuries / matches;
  console.log(`每场平均受伤 ${rate.toFixed(3)} 人`);
  assert.ok(rate >= 0.15 && rate <= 0.45, `受伤率 ${rate}`);
  const count = [0, 0, 0, 0, 0];
  let k = 0;
  for (let i = 0; i < 20000; i++) { const a = ((i * 7919) % 20000) / 20000, b = ((i * 104729) % 20000) / 20000; count[injuryLength(a, b)]++; k++; }
  const share = count.map(x => x / k);
  assert.ok(Math.abs(share[1] - 0.55) <= 0.05 && Math.abs(share[2] - 0.30) <= 0.05 && Math.abs(share[3] + share[4] - 0.15) <= 0.05);
  // 同种子同明细两次一致。
  const once = () => { const c = newCareer(3, 'arsenal', 'normal'); applyMatch(c, results[0].f, results[0].r); return JSON.stringify(c.players); };
  assert.equal(once(), once());
});

test('careerSimulate：玩家那场带明细，开场体能进引擎', () => {
  const c = newCareer(8, 'arsenal', 'normal');
  const f = c.season.fixtures.find(x => x.round === 1 && (x.home === 'arsenal' || x.away === 'arsenal'))!;
  const r = careerSimulate(c, f);
  assert.ok(r.detail);
  assert.equal(r.detail!.side, f.home === 'arsenal' ? 0 : 1);
  const other = c.season.fixtures.find(x => x.round === 1 && x.home !== 'arsenal' && x.away !== 'arsenal')!;
  assert.equal(careerSimulate(c, other).detail, undefined);
  assert.ok(squadIds(c, 'arsenal').length === 23);
});
