// 规格 season-v1.md 验收 1（抽签）与验收 2（赛程）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clubInfo } from '../src/data/clubs';
import { leagueDraw } from '../src/sim/season';
import type { LeagueGame } from '../src/sim/season';

const teams = clubInfo.map(c => ({ id: c.id, pot: c.tier, country: c.country }));
const info = new Map(teams.map(t => [t.id, t]));
const SEEDS = 200;
const draws: LeagueGame[][] = [];
let total = 0, slowest = 0;
for (let s = 1; s <= SEEDS; s++) {
  const t0 = performance.now();
  draws.push(leagueDraw(teams, s));
  const ms = performance.now() - t0;
  total += ms; slowest = Math.max(slowest, ms);
}

test('验收 1：每份抽签满足 B1 全部规则', () => {
  for (const [k, games] of draws.entries()) {
    assert.equal(games.length, 144, `种子 ${k + 1}`);
    const pairs = new Set<string>();
    for (const g of games) {
      const key = [g.home, g.away].sort().join('|');
      assert.ok(!pairs.has(key), `种子 ${k + 1} 重复对阵 ${key}`);
      pairs.add(key);
    }
    for (const t of teams) {
      const mine = games.filter(g => g.home === t.id || g.away === t.id);
      assert.equal(mine.length, 8);
      const opps = mine.map(g => (g.home === t.id ? g.away : g.home));
      assert.equal(new Set(opps).size, 8, `${t.id} 对手重复`);
      for (let pot = 1; pot <= 4; pot++) {
        const inPot = mine.filter(g => info.get(g.home === t.id ? g.away : g.home)!.pot === pot);
        assert.equal(inPot.length, 2, `${t.id} 第 ${pot} 档对手数`);
        assert.equal(inPot.filter(g => g.home === t.id).length, 1, `${t.id} 第 ${pot} 档主场数`);
      }
      assert.equal(mine.filter(g => g.home === t.id).length, 4);
      const countries = new Map<string, number>();
      for (const o of opps) {
        const c = info.get(o)!.country;
        assert.notEqual(c, t.country, `${t.id} 碰到同协会 ${o}`);
        countries.set(c, (countries.get(c) ?? 0) + 1);
      }
      for (const [c, n] of countries) assert.ok(n <= 2, `${t.id} 对 ${c} ${n} 队`);
    }
  }
});

test('验收 1：同种子一致、不同种子各异、速度', () => {
  assert.deepEqual(leagueDraw(teams, 7), draws[6]);
  const distinct = new Set(draws.map(d => JSON.stringify(d.map(g => [g.home, g.away]).sort()))).size;
  assert.ok(distinct >= 190, `只有 ${distinct} 份不同`);
  assert.ok(total / SEEDS < 200, `平均 ${(total / SEEDS).toFixed(1)} ms`);
  assert.ok(slowest < 2000, `最慢 ${slowest.toFixed(0)} ms`);
});

test('验收 2：8 轮 × 18 场，每队每轮 1 场，无连续 3 主或 3 客', () => {
  for (const games of draws) {
    for (let r = 1; r <= 8; r++) {
      const round = games.filter(g => g.round === r);
      assert.equal(round.length, 18);
      assert.equal(new Set(round.flatMap(g => [g.home, g.away])).size, 36);
    }
    for (const t of teams) {
      const seq = [...games].filter(g => g.home === t.id || g.away === t.id).sort((a, b) => a.round - b.round)
        .map(g => (g.home === t.id ? 'H' : 'A')).join('');
      assert.ok(!/HHH|AAA/.test(seq), `${t.id} ${seq}`);
    }
  }
});
