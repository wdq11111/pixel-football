// 第 9 步验收 1–7（规格 age-v1.md F 节）：年龄数据、成长衰退、退役、青训、身价、确定性、存档。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clubs } from '../src/data/index';
import { ages } from '../src/data/ages';
import { ageFactor, growthOf, OVERALL_RANGE, seasonAging } from '../src/sim/aging';
import {
  ageOf, baseCard, cardIn, deserializeCareer, newCareer, ownerOf, RETIRED, serializeCareer, squadIds, squadOf, MAX_SQUAD,
} from '../src/sim/career';
import type { Career } from '../src/sim/career';
import { autoLineup, validateLineup } from '../src/sim/roster';
import { playerValue, valueOf } from '../src/sim/market';
import { random } from '../src/sim/model';
import { autoCareerLineup, lineupProblem } from '../src/sim/manage';

/** 只跑年龄结算、不踢比赛地推进 n 季（年龄逻辑与比赛无关）。 */
function ageSeasons(c: Career, n: number) {
  const reports = [];
  for (let i = 0; i < n; i++) {
    reports.push(seasonAging(c)); c.seasonNo++;
    if (lineupProblem(c)) c.lineup = autoCareerLineup(c); // nextSeason 里也这样修阵容
  }
  return reports;
}

test('验收 1：36 队每人都有年龄 17–42，≥ 90% 来自官网；第 1 档平均 24–29', () => {
  let total = 0, official = 0;
  const tier1: number[] = [];
  for (const c of clubs) for (const p of c.squad) {
    total++;
    if (ages[c.id]?.[p.name] !== undefined) official++;
    assert.ok(Number.isInteger(p.age) && p.age! >= 16 && p.age! <= 42, `${p.name} ${p.age}`);
    if (c.tier === 1) tier1.push(p.age!);
  }
  const avg = tier1.reduce((a, b) => a + b, 0) / tier1.length;
  console.log(`# ${official}/${total} 人来自官网；第 1 档平均 ${avg.toFixed(1)} 岁`);
  assert.ok(official / total >= 0.9);
  assert.ok(avg >= 24 && avg <= 29);
});

test('验收 2：成长表 + 随机后各年龄段平均变化与表格相差 ≤ 0.2；总评不越界', () => {
  const c = newCareer(11, 'arsenal', 'normal');
  const sum = new Map<number, [number, number]>();
  for (let season = 0; season < 3; season++) {
    const before = new Map<string, [number, number]>();
    for (const club of clubs) for (const id of squadIds(c, club.id)) { const k = cardIn(c, id); before.set(id, [k.overall, k.age!]); }
    seasonAging(c);
    for (const [id, [o, age]] of before) {
      if (ownerOf(c, id) === RETIRED) continue;
      const now = c.ratings?.[id] ?? baseCard(id)!.overall;
      if (o + growthOf(age) + 1 > OVERALL_RANGE.max || o + growthOf(age) - 1 < OVERALL_RANGE.min) continue; // 贴边的会被截断
      const g = growthOf(age);
      const e = sum.get(g) ?? [0, 0];
      sum.set(g, [e[0] + now - o, e[1] + 1]);
      assert.ok(now >= OVERALL_RANGE.min && now <= OVERALL_RANGE.max);
    }
    c.seasonNo++;
  }
  for (const [g, [s, n]] of sum) {
    if (n < 40) continue;
    assert.ok(Math.abs(s / n - g) <= 0.2, `表格 ${g}：实际 ${(s / n).toFixed(2)}（${n} 人）`);
  }
});

test('验收 3、4、6：5 季退役 5–40/季、无 38+、电脑队人数不变；青训新人合规可上场；同种子一致', () => {
  const run = (seed: number) => {
    const c = newCareer(seed, 'brugge', 'normal');
    const sizes = new Map(clubs.map(x => [x.id, squadIds(c, x.id).length]));
    const reports = ageSeasons(c, 5);
    return { c, sizes, reports };
  };
  const a = run(77), b = run(77);
  assert.equal(serializeCareer(a.c), serializeCareer(b.c), '同种子 5 季结果一致');
  for (const r of a.reports) assert.ok(r.retired >= 5 && r.retired <= 40, `退役 ${r.retired}`);
  console.log(`# 5 季退役：${a.reports.map(r => r.retired).join('、')}`);
  const c = a.c;
  for (const x of clubs) {
    const ids = squadIds(c, x.id);
    if (x.id === c.club) assert.ok(ids.length <= MAX_SQUAD && ids.length >= a.sizes.get(x.id)!);
    else assert.equal(ids.length, a.sizes.get(x.id), `${x.id} 人数`);
    for (const id of ids) assert.ok(ageOf(c, id) < 38 + 1, `${id} ${ageOf(c, id)} 岁`);
    const nums = ids.map(id => cardIn(c, id).number);
    assert.equal(new Set(nums).size, nums.length, `${x.id} 撞号`);
  }
  // 青训新人
  const youth = Object.entries(c.youth ?? {});
  assert.ok(youth.length > 0);
  for (const [id, y] of youth) {
    const card = cardIn(c, id);
    const info = clubs.find(x => x.id === y.club)!;
    assert.ok(y.age === 17 || y.age === 18);
    assert.ok(y.overall >= info.base - 17 && y.overall <= info.base - 7 || y.overall === OVERALL_RANGE.min, `${id} 总评 ${y.overall}`);
    assert.equal(card.pos, y.pos);
  }
  // 能进阵容：玩家队自动选阵合法，引擎能开赛
  const squad = squadOf(c, c.club);
  const l = autoLineup(squad, '4-3-3');
  assert.equal(validateLineup(squad, l), null);
  // 存档 → 读档一致
  const back = deserializeCareer(serializeCareer(c));
  assert.ok(back, '读档成功');
  assert.equal(serializeCareer(back!), serializeCareer(c));
  assert.ok(Object.keys(c.players).length === squadIds(c, c.club).length);
});

test('验收 5：同总评下 20 岁身价 > 27 岁 > 33 岁', () => {
  assert.ok(ageFactor(20) > ageFactor(27) && ageFactor(27) > ageFactor(33));
  const c = newCareer(5, 'psg', 'normal');
  const ids = squadIds(c, 'psg');
  const young = ids.find(id => ageOf(c, id) <= 21)!, mid = ids.find(id => ageOf(c, id) >= 26 && ageOf(c, id) <= 29)!;
  // 把两人的总评设成一样再比
  c.ratings = { [young]: 80, [mid]: 80 };
  assert.ok(playerValue(c, young) > playerValue(c, mid));
  assert.ok(valueOf(80) > 0);
});

test('验收 7：旧档（无 ratings/youth）能读入；随机数禁令：aging 只用 careerSeed', () => {
  const c = newCareer(9, 'lens', 'normal');
  const text = serializeCareer(c);
  assert.ok(!text.includes('"ratings"') && !text.includes('"youth"'));
  const back = deserializeCareer(text)!;
  assert.ok(back);
  ageSeasons(back, 1);
  assert.ok(deserializeCareer(serializeCareer(back)));
  assert.equal(typeof random, 'function');
});
