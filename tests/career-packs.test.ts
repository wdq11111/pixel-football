// 规格 career-v1.md 验收 5、6：卡包、战术卡收藏、赢球三选一。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseCard, moveCard, newCareer, ownerOf, squadIds, MAX_SQUAD } from '../src/sim/career';
import type { Career } from '../src/sim/career';
import { cards } from '../src/sim/cards';
import { aiFloorsOk, playerValue } from '../src/sim/market';
import {
  chooseReward, offerReward, openPack, packs, packSlots, prizeValue, rarities, rewardRarity, rollPack, rollReward, unownedTactics,
} from '../src/sim/packs';
import { mix, rngOf } from '../src/sim/season';

const seeds = (n: number, tag: string) => Array.from({ length: n }, (_, i) => mix(99, `${tag}-${i}`));

test('开包：同种子同顺序结果一致；扣钱；钱不够被拒绝', () => {
  const run = () => { const c = newCareer(5, 'arsenal', 'normal'); return [openPack(c, 'standard'), openPack(c, 'premium'), c.money]; };
  assert.deepEqual(run(), run());
  const c = newCareer(5, 'arsenal', 'normal');
  const m = c.money;
  openPack(c, 'standard');
  assert.equal(c.money - c.finance.filter(f => f.kind === 'convert').reduce((a, f) => a + f.amount, 0), m - packs.standard.price);
  c.money = 100;
  assert.throws(() => openPack(c, 'standard'), /经费不足/);
});

test('卡包概率：两种各 20000 包，球员比例与各稀有度与表格相差 ≤ 2 个百分点；高级卡包每包都有金卡以上球员', () => {
  for (const kind of ['standard', 'premium'] as const) {
    const spec = packs[kind];
    let slots = 0, players = 0;
    const r = [0, 0, 0, 0];
    for (const s of seeds(20000, kind)) {
      const { raw, slots: after } = packSlots(kind, rngOf(s), 12);
      for (const x of raw) { slots++; if (x.type === 'player') { players++; r[x.rarity]++; } }
      if (spec.guarantee) assert.ok(after.some(x => x.type === 'player' && x.rarity >= 2));
    }
    assert.ok(Math.abs(players / slots * 100 - spec.player) <= 2, `${kind} 球员比例 ${players / slots}`);
    r.forEach((x, i) => assert.ok(Math.abs(x / players * 100 - spec.rarity[i]) <= 2, `${kind} ${rarities[i]} ${x / players}`));
  }
  // 真实抽卡（固定世界）：高级卡包都有金卡以上球员。
  const c = newCareer(1, 'arsenal', 'normal');
  for (const s of seeds(2000, 'real')) {
    const got = rollPack(c, 'premium', s);
    assert.ok(got.some(p => p.type === 'player' && ['gold', 'legend'].includes(baseCard(p.id)!.rarity)));
    assert.equal(got.length, 3);
    assert.equal(new Set(got.map(p => p.id)).size, 3);
  }
});

test('不会抽到已拥有的战术卡；集齐后只出球员', () => {
  const c = newCareer(2, 'arsenal', 'normal');
  for (const s of seeds(3000, 'tac')) for (const p of rollPack(c, 'standard', s)) {
    if (p.type === 'tactic') assert.ok(!c.tactics.includes(p.id));
  }
  c.tactics = cards.map(x => x.id);
  assert.equal(unownedTactics(c).length, 0);
  for (const s of seeds(500, 'all')) assert.ok(rollPack(c, 'standard', s).every(p => p.type === 'player'));
});

test('名单满时球员卡按身价 50% 折现，不转归属', () => {
  const c = newCareer(3, 'arsenal', 'normal');
  for (const x of ['lens', 'sabah', 'slovan', 'viking', 'lask', 'aek', 'slavia']) {
    const id = squadIds(c, x).at(-1)!;
    if (squadIds(c, c.club).length < MAX_SQUAD) moveCard(c, id, c.club);
  }
  assert.equal(squadIds(c, c.club).length, MAX_SQUAD);
  c.money = 1e6;
  let checked = 0;
  for (let k = 0; k < 10 && !checked; k++) {
    const before = c.money;
    const got = openPack(c, 'premium');
    for (const g of got) if (g.prize.type === 'player') {
      assert.ok(g.converted && g.converted > 0);
      assert.notEqual(ownerOf(c, g.prize.id), c.club);
      assert.equal(g.converted, Math.max(10, Math.floor(playerValue(c, g.prize.id) * 0.5 / 10 + 0.5) * 10));
      checked++;
    }
    assert.ok(c.money > before - packs.premium.price);
  }
  assert.ok(checked > 0);
  assert.equal(squadIds(c, c.club).length, MAX_SQUAD);
});

test('期望价值在价格的 50%–100% 之间', () => {
  const c = newCareer(4, 'arsenal', 'normal');
  for (const kind of ['standard', 'premium'] as const) {
    let v = 0;
    const list = seeds(6000, `ev-${kind}`);
    for (const s of list) for (const p of rollPack(c, kind, s)) v += prizeValue(c, p);
    const ratio = v / list.length / packs[kind].price;
    console.log(`${packs[kind].name} 期望价值 ${(ratio * 100).toFixed(0)}%`);
    assert.ok(ratio >= 0.5 && ratio <= 1, `${kind} ${ratio}`);
  }
});

test('连开 500 包（抽到的人都收下）后所有电脑球队仍满足保底', () => {
  const c = newCareer(6, 'arsenal', 'normal');
  let got = 0;
  for (const s of seeds(500, 'floor')) for (const p of rollPack(c, 'premium', s)) {
    if (p.type === 'player') { moveCard(c, p.id, c.club); got++; } else c.tactics.push(p.id);
  }
  assert.ok(got >= 100, `收下 ${got}`); // 每队 23 人、保底 20 人，可抽走的大约只有 3 × 35 人
  assert.ok(aiFloorsOk(c));
});

test('三选一：3 个选项互不相同；4 个档位各 4000 次比例与表格相差 ≤ 3 个百分点、平均稀有度随对手变强严格上升；淘汰赛升档', () => {
  const c = newCareer(7, 'arsenal', 'normal');
  const avg: number[] = [];
  for (const tier of [4, 3, 2, 1] as const) {
    const r = [0, 0, 0, 0];
    let players = 0;
    for (const s of seeds(4000, `rw-${tier}`)) {
      const opts = rollReward(c, tier, false, s);
      assert.equal(opts.length, 3);
      assert.equal(new Set(opts.map(o => o.id)).size, 3);
      for (const o of opts) if (o.type === 'player') { players++; r[rarities.indexOf(baseCard(o.id)!.rarity)]++; }
    }
    r.forEach((x, i) => assert.ok(Math.abs(x / players * 100 - rewardRarity[tier][i]) <= 3, `档位 ${tier} ${rarities[i]} ${x / players}`));
    avg.push(r.reduce((a, x, i) => a + x * i, 0) / players);
  }
  for (let i = 1; i < 4; i++) assert.ok(avg[i] > avg[i - 1], `平均稀有度 ${avg}`);
  const s = mix(1, 'ko');
  assert.deepEqual(rollReward(c, 3, true, s), rollReward(c, 2, false, s));
  assert.deepEqual(rollReward(c, 1, true, s), rollReward(c, 1, false, s));
});

test('三选一领取：每场一次；选球员归属转移、选战术卡进收藏、折现 +100 万', () => {
  const find = (want: 'player' | 'tactic') => {
    for (let k = 0; k < 200; k++) {
      const c: Career = newCareer(8, 'arsenal', 'normal');
      offerReward(c, `F-${k}`, 'real', false);
      const i = c.pending.reward!.findIndex(p => p.type === want);
      if (i >= 0) return { c, i };
    }
    throw new Error('找不到');
  };
  const a = find('player');
  const id = a.c.pending.reward![a.i].id;
  chooseReward(a.c, a.i);
  assert.equal(ownerOf(a.c, id), 'arsenal');
  assert.equal(a.c.pending.reward, undefined);
  assert.deepEqual(offerReward(a.c, 'F-0', 'real', false).length >= 0, true);
  const b = find('tactic');
  const t = b.c.pending.reward![b.i].id;
  chooseReward(b.c, b.i);
  assert.ok(b.c.tactics.includes(t));
  const c = newCareer(9, 'arsenal', 'normal');
  offerReward(c, 'F-x', 'lens', false);
  assert.deepEqual(offerReward(c, 'F-x', 'lens', false), [], '同一场只给一次');
  const m = c.money;
  chooseReward(c, -1);
  assert.equal(c.money, m + 100);
  assert.throws(() => chooseReward(c, 0));
});
