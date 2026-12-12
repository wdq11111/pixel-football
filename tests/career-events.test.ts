// 规格 career-v1.md 验收 7（事件卡）与经营流程（赢球才有三选一、本轮结束掷事件、阻塞项）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { newCareer, squadIds } from '../src/sim/career';
import type { Career } from '../src/sim/career';
import { autoResolve, coreOf, eventById, events, eventView, resolveEvent, rollEvent, sponsorBonus, agentCost } from '../src/sim/events';
import { opponentLevel, applyMatch } from '../src/sim/manage';
import { autoRound, blockers, startCareer } from '../src/sim/flow';
import { pending } from '../src/sim/season';

test('16 张事件都有插图文件，编号 45–60 各一张', () => {
  assert.equal(events.length, 16);
  assert.deepEqual(events.map(e => e.id), Array.from({ length: 16 }, (_, i) => 45 + i));
  for (const e of events) assert.ok(existsSync(`assets/pixel/06-事件卡插图/${e.art}`), e.art);
});

test('触发：2000 个间隔触发率 45%–55%；任意连续 4 张不重复；同种子一致', () => {
  const c = newCareer(1, 'arsenal', 'normal');
  let hit = 0;
  const seq: number[] = [];
  for (let i = 0; i < 2000; i++) {
    const ev = rollEvent(c, `gap-${i}`);
    if (ev) { hit++; seq.push(ev.id); autoResolve(c); }
    for (const st of Object.values(c.players)) { st.injury = 0; st.fitness = 100; }
  }
  const rate = hit / 2000;
  console.log(`事件触发率 ${(rate * 100).toFixed(1)}%`);
  assert.ok(rate >= 0.45 && rate <= 0.55, `${rate}`);
  for (let i = 0; i + 3 < seq.length; i++) assert.equal(new Set(seq.slice(i, i + 4)).size, 4, `第 ${i} 张起重复`);
  assert.equal(rollEvent(c, 'gap-0'), null, '同一间隔只掷一次');
  const a = newCareer(3, 'arsenal', 'normal'), b = newCareer(3, 'arsenal', 'normal');
  assert.deepEqual(rollEvent(a, 'k'), rollEvent(b, 'k'));
});

/** 强制一张事件（构造用例）。 */
function force(id: number, target?: string, seed = 1): Career {
  const c = newCareer(seed, 'arsenal', 'normal');
  c.pending.event = { id, ...(target ? { target } : {}) };
  return c;
}
const anyStarter = (c: Career) => c.lineup.starters[4];

test('每张事件每个选项的效果', () => {
  let c = force(45, 'x'); const s45 = anyStarter(c); c.pending.event!.target = s45;
  resolveEvent(c, 0); assert.equal(c.players[s45].form, -2);
  c = force(45, anyStarter(newCareer(1, 'arsenal', 'normal'))); let m = c.money; resolveEvent(c, 1); assert.equal(c.money, m - 200);
  c = newCareer(1, 'arsenal', 'normal'); const core = coreOf(c);
  c.pending.event = { id: 46, target: core }; resolveEvent(c); assert.equal(c.players[core].form, 2);
  c = force(47, anyStarter(newCareer(1, 'arsenal', 'normal'))); resolveEvent(c, 0); assert.equal(c.players[anyStarter(c)].injury, 2);
  c = force(47, anyStarter(newCareer(1, 'arsenal', 'normal'))); m = c.money; resolveEvent(c, 1);
  assert.equal(c.players[anyStarter(c)].injury, 1); assert.equal(c.money, m - 150);
  c = force(48); m = c.money; resolveEvent(c); assert.equal(c.money, m + sponsorBonus(1)); assert.equal(sponsorBonus(1), 600);
  c = force(49); for (const st of Object.values(c.players)) st.fitness = 95; resolveEvent(c);
  assert.ok(Object.values(c.players).every(st => st.fitness === 100));
  c = force(50, coreOf(newCareer(1, 'arsenal', 'normal'))); m = c.money; resolveEvent(c, 0); assert.equal(c.money, m - 100);
  c = force(50, coreOf(newCareer(1, 'arsenal', 'normal'))); resolveEvent(c, 1); assert.equal(c.players[coreOf(c)].form, -1);
  c = force(51); resolveEvent(c); assert.ok(Object.values(c.players).every(st => st.fitness === 92));
  c = force(52); m = c.money; resolveEvent(c); assert.equal(c.money, m + 300);
  c = newCareer(1, 'arsenal', 'normal');
  const low = squadIds(c, 'arsenal').filter(id => !id.includes('x')).sort()[0];
  c.pending.event = { id: 53, target: low }; resolveEvent(c);
  assert.equal(c.players[low].level, 3); assert.equal(c.players[low].form, 1);
  c = force(54, anyStarter(newCareer(1, 'arsenal', 'normal'))); resolveEvent(c); assert.equal(c.players[anyStarter(c)].form, -1);
  c = force(54); assert.equal(resolveEvent(c), '无事');
  c = newCareer(1, 'arsenal', 'normal'); const k = coreOf(c);
  c.pending.event = { id: 55, target: k }; m = c.money; const cost = agentCost(c, k); resolveEvent(c, 0);
  assert.equal(c.money, m - cost); assert.equal(c.players[k].form, 1); assert.ok(cost >= 100);
  c = force(55, k); resolveEvent(c, 1); assert.equal(c.players[k].form, -2);
  c = force(56); resolveEvent(c, 0);
  assert.ok(Object.values(c.players).every(st => st.xp === 3 && st.fitness === 85));
  c = force(56); resolveEvent(c, 1); assert.ok(Object.values(c.players).every(st => st.xp === 0 && st.fitness === 100));
  c = force(57); resolveEvent(c); assert.ok(Object.values(c.players).every(st => st.fitness === 90));
  c = force(58); m = c.money; resolveEvent(c, 0); assert.equal(c.money, m - 150); assert.equal(c.leak, undefined);
  c = force(59); const ids = Object.keys(c.players);
  c.players[ids[0]].form = -2; c.players[ids[1]].form = 1; resolveEvent(c);
  assert.equal(c.players[ids[0]].form, 0); assert.equal(c.players[ids[1]].form, 1);
  c = force(60); c.players[ids[2]].injury = 3; c.players[ids[3]].injury = 1; for (const st of Object.values(c.players)) st.fitness = 70;
  m = c.money; resolveEvent(c, 0);
  assert.equal(c.players[ids[2]].injury, 1); assert.equal(c.players[ids[3]].injury, 0); assert.equal(c.players[ids[4]].fitness, 90); assert.equal(c.money, m - 300);
  c = force(60); m = c.money; resolveEvent(c, 1); assert.equal(c.money, m);
  // 每张直接型 / 二选一都处理完后清掉待处理。
  for (const e of events) { const x = force(e.id, anyStarter(newCareer(1, 'arsenal', 'normal'))); resolveEvent(x, 0); assert.equal(x.pending.event, undefined); }
});

test('钱不够的选项被拒绝并在弹窗里禁用；二选一都至少有一个不花钱的选项', () => {
  for (const e of events.filter(x => x.options)) {
    const c = force(e.id, coreOf(newCareer(1, 'arsenal', 'normal')));
    c.money = 0;
    const v = eventView(c);
    assert.ok(v.options!.some(o => o.enabled), `${e.name} 至少一个能选`);
    v.options!.forEach((o, i) => { if (!o.enabled) assert.throws(() => resolveEvent(c, i as 0 | 1), /经费不足/); });
  }
  assert.equal(eventById(58).name, '战术泄露');
});

test('战术泄露 B：下一场对手难度升一档，再下一场恢复', () => {
  const c = force(58);
  resolveEvent(c, 1);
  assert.equal(opponentLevel(c), 'hard');
  applyMatch(c, { id: 'X', round: 1, home: 'arsenal', away: 'real' }, { score: [0, 0], yellows: [0, 0], reds: [0, 0], scorers: [[], []] });
  assert.equal(opponentLevel(c), 'normal');
  const h = force(58); h.season.level = 'hard'; resolveEvent(h, 1); assert.equal(opponentLevel(h), 'hard');
});

test('经营流程：赢球才有三选一；本轮结束掷事件；有待处理时阻塞', () => {
  let rewards = 0, wins = 0, eventsSeen = 0;
  for (const seed of [1, 2, 3]) {
    const c = startCareer(seed, 'arsenal', 'normal');
    for (let r = 0; r < 6; r++) {
      const mine = pending(c.season).find(f => f.home === 'arsenal' || f.away === 'arsenal')!;
      autoRound(c);
      const side = mine.home === 'arsenal' ? 0 : 1;
      const res = c.season.fixtures.find(f => f.id === mine.id)!.result!;
      const won = res.score[side] > res.score[1 - side];
      if (won) wins++;
      assert.equal(!!c.pending.reward, won, `第 ${r + 1} 轮 赢=${won}`);
      if (c.pending.reward) rewards++;
      if (c.pending.event) eventsSeen++;
      if (c.pending.reward || c.pending.event) assert.ok(blockers(c).length > 0);
    }
  }
  assert.equal(rewards, wins);
  assert.ok(eventsSeen > 0);
});
