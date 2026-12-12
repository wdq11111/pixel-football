// 规格 season-v1.md 验收 4（淘汰赛）、验收 6 后半（整季确定、存读档接着跑一致、速度）、验收 8（赛季流程与存档）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clubIds, playRound, seasonClubs, simulateToEnd, startSeason } from '../src/sim/campaign';
import {
  aggregate, currentRound, deserializeSeason, needsPens, playerFixture, playerOutcome, roundName, serializeSeason,
  shootoutScore, stageOf,
} from '../src/sim/season';
import type { Season, Tie } from '../src/sim/season';

const t0 = performance.now();
const full = startSeason(5, 'arsenal', 'normal');
simulateToEnd(full);
const fullMs = performance.now() - t0;
const pos = (s: Season, id: string) => s.league!.indexOf(id) + 1;

test('验收 6：一整季 < 40 秒，共 189 场', () => {
  assert.equal(full.fixtures.length, 144 + 16 + 16 + 8 + 4 + 1);
  assert.ok(full.fixtures.every(f => f.result));
  assert.ok(fullMs < 40000, `${(fullMs / 1000).toFixed(1)} 秒`);
});

test('验收 4：附加赛与 16 强配对、第二回合主场、对阵树', () => {
  const s = full;
  const ties = (stage: Tie['stage']) => s.ties.filter(t => t.stage === stage).sort((a, b) => a.slot - b.slot);
  const po = ties('playoff');
  assert.equal(po.length, 8);
  po.forEach((t, slot) => {
    const k = Math.floor(slot / 2);
    assert.ok([9 + 2 * k, 10 + 2 * k].includes(pos(s, t.hi)), `${t.id} 种子 ${pos(s, t.hi)}`);
    assert.ok([23 - 2 * k, 24 - 2 * k].includes(pos(s, t.lo)), `${t.id} 非种子 ${pos(s, t.lo)}`);
  });
  const r16 = ties('r16');
  assert.equal(r16.length, 8);
  const groupOrder = [0, 3, 1, 2]; // 半区内：1/2、7/8、3/4、5/6 组
  r16.forEach((t, slot) => {
    const g = groupOrder[slot % 4];
    assert.ok([1 + 2 * g, 2 + 2 * g].includes(pos(s, t.hi)), `${t.id} 种子 ${pos(s, t.hi)}`);
    const from = po.find(p => p.winner === t.lo)!;
    assert.equal(Math.floor(from.slot / 2), 3 - g, `${t.id} 对手来自附加赛第 ${from.slot} 对`);
  });
  const half = (id: string) => Math.floor(r16.findIndex(t => t.hi === id) / 4);
  assert.notEqual(half(s.league![0]), half(s.league![1]), '第 1、2 名同一半区');
  const qf = ties('qf'), sf = ties('sf'), fin = ties('final');
  qf.forEach((t, k) => assert.deepEqual(new Set([t.hi, t.lo]), new Set([r16[2 * k].winner, r16[2 * k + 1].winner])));
  sf.forEach((t, k) => assert.deepEqual(new Set([t.hi, t.lo]), new Set([qf[2 * k].winner, qf[2 * k + 1].winner])));
  assert.deepEqual(new Set([fin[0].hi, fin[0].lo]), new Set([sf[0].winner, sf[1].winner]));
  for (const t of s.ties) {
    const legs = s.fixtures.filter(f => f.tie === t.id).sort((a, b) => a.round - b.round);
    assert.ok(pos(s, t.hi) < pos(s, t.lo));
    if (t.stage === 'final') { assert.equal(legs.length, 1); continue; }
    assert.equal(legs.length, 2);
    assert.equal(legs[1].home, t.hi, `${t.id} 第二回合主场`);
    assert.equal(legs[0].home, t.lo);
  }
  assert.equal(s.champion, fin[0].winner);
});

test('验收 4：总比分与点球决定晋级（整季每一对 + 构造用例）', () => {
  let pensTies = 0;
  for (const t of full.ties) {
    const a = aggregate(full, t);
    const level = a.total[0] === a.total[1];
    const last = a.legs[a.legs.length - 1];
    assert.equal(!!last.result!.pens, level, `${t.id} 点球与总比分`);
    if (level) pensTies++;
    const [x, y] = level ? a.pens! : a.total;
    assert.equal(t.winner, x > y ? t.hi : t.lo, t.id);
    for (const f of a.legs.slice(0, -1)) assert.equal(f.result!.pens, undefined);
  }
  // 构造：首回合 lo 主场 2–1，次回合 hi 主场 1–0 → 总比分 2–2 → 点球；2–0 → 不点球。
  const s: Season = structuredClone(full);
  const tie = s.ties.find(t => t.stage === 'qf')!;
  const [l1, l2] = s.fixtures.filter(f => f.tie === tie.id).sort((a, b) => a.round - b.round);
  l1.result = { score: [2, 1], yellows: [0, 0], reds: [0, 0], scorers: [[], []] };
  assert.equal(needsPens(s, l2)([1, 0]), true);
  assert.equal(needsPens(s, l2)([2, 0]), false);
  assert.equal(needsPens(s, l2)([0, 0]), false);
  assert.equal(needsPens(s, l1)([1, 1]), false);
  const fin = s.fixtures.find(f => f.round === 17)!;
  assert.equal(needsPens(s, fin)([1, 1]), true);
  assert.equal(needsPens(s, fin)([2, 1]), false);
  const league = s.fixtures.find(f => f.round === 1)!;
  assert.equal(needsPens(s, league)([0, 0]), false);
  l2.result = { score: [1, 0], yellows: [0, 0], reds: [0, 0], scorers: [[], []], pens: { kicks: [[true, false, true], [false, false, false]], first: 1 } };
  const ag = aggregate(s, tie);
  assert.deepEqual(ag.total, [2, 2]);
  assert.deepEqual(ag.pens, shootoutScore(l2.result.pens!));
});

test('验收 6：同种子整季一致；中途存档读档接着跑结果一致', () => {
  const s = startSeason(5, 'arsenal', 'normal');
  while ((currentRound(s) ?? 99) <= 5) playRound(s);
  const loaded = deserializeSeason(serializeSeason(s), clubIds)!;
  assert.deepEqual(loaded, s);
  simulateToEnd(loaded);
  assert.equal(serializeSeason(loaded), serializeSeason(full));
});

test('验收 8：玩家每轮一场直到出局；轮次名；存档校验', () => {
  const s = full;
  const outcome = playerOutcome(s)!;
  assert.ok(outcome, '赛季结束应有成绩');
  const mine = s.fixtures.filter(f => f.home === s.club || f.away === s.club);
  for (let r = 1; r <= 17; r++) assert.ok(mine.filter(f => f.round === r).length <= 1);
  for (let r = 1; r <= 8; r++) assert.equal(mine.filter(f => f.round === r).length, 1);
  const lastRound = Math.max(...mine.map(f => f.round));
  // 联赛前 8 名直接进 16 强，不踢第 9、10 轮附加赛。
  const direct = s.league!.indexOf(s.club) < 8;
  for (let r = 9; r <= lastRound; r++) {
    assert.equal(mine.filter(f => f.round === r).length, direct && r <= 10 ? 0 : 1, `第 ${r} 轮`);
  }
  const expect: Record<string, number> = { 冠军: 17, 亚军: 17, 半决赛出局: 16, '8 强出局': 14, '16 强出局': 12, 附加赛出局: 10 };
  if (outcome in expect) assert.equal(lastRound, expect[outcome]); else assert.equal(lastRound, 8);
  // 推进中途：未出局时当前轮次一定有玩家那场。
  const p = startSeason(11, 'sabah', 'easy');
  for (let i = 0; i < 17 && currentRound(p) !== null; i++) {
    const alive = playerOutcome(p) === null;
    assert.equal(!!playerFixture(p), alive, `第 ${currentRound(p)} 轮`);
    playRound(p);
  }
  assert.equal(currentRound(p), null);
  assert.ok(p.champion && playerOutcome(p));
  const names = Array.from({ length: 17 }, (_, i) => roundName(i + 1));
  assert.deepEqual(names, [
    ...Array.from({ length: 8 }, (_, i) => `联赛阶段第 ${i + 1} 轮`),
    '附加赛 第一回合', '附加赛 第二回合', '16 强 第一回合', '16 强 第二回合',
    '8 强 第一回合', '8 强 第二回合', '半决赛 第一回合', '半决赛 第二回合', '决赛',
  ]);
  assert.equal(stageOf(17), 'final');
  // 坏档一律返回 null，不抛错。
  const good = serializeSeason(s);
  assert.deepEqual(deserializeSeason(good, clubIds), s);
  const bad = [null, '', 'oops', '{}', good.replace('"version":1', '"version":2'), good.replace('"club":"arsenal"', '"club":"nobody"'),
    JSON.stringify({ ...s, fixtures: s.fixtures.slice(10) }), JSON.stringify({ ...s, fixtures: [{ ...s.fixtures[0], result: { score: [1] } }, ...s.fixtures.slice(1)] })];
  for (const b of bad) assert.equal(deserializeSeason(b, clubIds), null, String(b).slice(0, 40));
  assert.equal(seasonClubs.length, 36);
});
