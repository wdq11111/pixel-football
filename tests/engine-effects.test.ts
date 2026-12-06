// 规格 command-cards-v1.md：验收 1（引擎不回退）+ E 节加成键与一次性触发的单元测试。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Simulation, hashState } from '../src/sim/index';
import type { Command, Effects, Team } from '../src/sim/index';
import { Recorder, aggregate } from './helpers/metrics';

const golden = JSON.parse(readFileSync(new URL('./golden-engine.json', import.meta.url), 'utf8'));

test('验收 1：不出牌时 hashState 与改引擎前的金标准一致', () => {
  for (const [seed, expected] of Object.entries(golden.noCommands)) {
    const sim = new Simulation({ seed: Number(seed) });
    while (sim.step()) { /* run */ }
    assert.equal(hashState(sim.state), expected, `seed ${seed}`);
  }
  const sim = new Simulation({ seed: golden.withCommands.seed });
  for (const c of golden.withCommands.commands as Command[]) sim.queueCommand(c);
  while (sim.step()) { /* run */ }
  assert.equal(hashState(sim.state), golden.withCommands.hash, 'v1 命令（含旧 modifier）');
});

function window(mods: [Team, Effects][], seeds = 30) {
  const list = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const sim = new Simulation({ seed });
    for (const [team, effects] of mods) {
      sim.queueCommand({ type: 'addModifier', team, targetTick: 600, modifier: { id: 'k', durationTicks: 600, effects } });
    }
    while (sim.state.tick < 600) sim.step();
    const r = new Recorder(0);
    r.begin(sim.state);
    while (sim.state.tick < 1200) { sim.step(); r.sample(sim.state); }
    list.push(r.end(sim.state));
  }
  return aggregate(list);
}

test('E 节：每个加成键都让对应指标朝规定方向变化（30 场快检；阈值检查在 cards.test.ts）', () => {
  const base = window([]);
  const cases: [string, [Team, Effects][], string, 1 | -1][] = [
    ['line+', [[0, { line: 6 }]], 'dfX', 1],
    ['line-', [[0, { line: -8 }]], 'dfX', -1],
    ['width+', [[0, { width: 0.3 }]], 'spread', 1],
    ['width-', [[0, { width: -0.3 }]], 'spread', -1],
    ['mentality', [[0, { mentality: 2 }]], 'teamX', 1],
    ['drain', [[0, { drain: -0.5 }]], 'energyUsed', -1],
    ['passLength-', [[0, { passLength: -1 }]], 'passDist', -1],
    ['passLength+', [[0, { passLength: 1 }]], 'passDist', 1],
    ['longShot', [[0, { longShot: 1 }]], 'longShots', 1],
    ['counter', [[0, { counter: 1 }]], 'burstSpeed', 1],
    ['wide', [[0, { wide: 1 }]], 'wideShare', 1],
    ['trap', [[0, { trap: 2 }]], 'oppOffsides', 1],
    ['keeper', [[0, { keeper: 1 }]], 'gkX', 1],
    ['secondBall', [[0, { secondBall: 1 }]], 'recoveries', 1],
    ['stall', [[0, { stall: 1 }]], 'deadTicks', 1],
    ['fullbacks', [[0, { fullbacks: 1 }]], 'fbX', 1],
    ['falseNine', [[0, { falseNine: 2 }]], 'fwX', -1], // v1.1 定位球多了，falseNine 只在本队控球且球在本方半场时生效，30 场里信号弱，用 2
    ['halfSpace', [[0, { halfSpace: 1 }]], 'mfX', 1],
    ['cross', [[0, { cross: 1 }]], 'boxPasses', 1],
  ];
  for (const [name, mods, key, sign] of cases) {
    const r = window(mods);
    assert.ok((r[key] - base[key]) * sign > 0, `${name}: ${key} ${base[key]} -> ${r[key]}`);
  }
  // beatTrap 克制 trap：对方开越位陷阱时，本队越位次数下降。
  const trapped = window([[1, { trap: 2 }]]);
  const beaten = window([[1, { trap: 2 }], [0, { beatTrap: 1.5 }]]);
  assert.ok(trapped.ownOffsides > 0 && beaten.ownOffsides < trapped.ownOffsides,
    `beatTrap: ${trapped.ownOffsides} -> ${beaten.ownOffsides}`);
});

test('一次性触发：待命不生效、对方定位球不触发、本队定位球触发后按时长移除', () => {
  const sim = new Simulation({ seed: 3 });
  sim.queueCommand({ type: 'addModifier', team: 0, targetTick: 0,
    modifier: { id: 'set', durationTicks: 120, effects: { passing: 10 }, trigger: ['goal_kick'] } });
  sim.step();
  const m = sim.state.modifiers[0][0];
  assert.equal(m.armed, true);
  assert.deepEqual(sim.state.bonuses[0], {});
  let triggeredAt = -1;
  while (sim.state.phase !== 'finished' && triggeredAt < 0) {
    const before = sim.state.restart;
    sim.step();
    const now = sim.state.modifiers[0][0];
    if (before && !sim.state.restart && before.team === 1) assert.equal(now?.armed, true, '对方定位球不应触发');
    if (now && !now.armed) {
      triggeredAt = sim.state.tick - 1;
      assert.equal(before?.team, 0);
      assert.equal(before?.kind, 'goal_kick');
      assert.equal(sim.state.bonuses[0].passing, 10);
      assert.equal(now.expires, triggeredAt + 120);
    }
  }
  assert.ok(triggeredAt > 0, '本场应触发');
  while (sim.state.tick < triggeredAt + 120) sim.step();
  assert.equal(sim.state.modifiers[0].length, 1);
  sim.step();
  assert.equal(sim.state.modifiers[0].length, 0);
  assert.deepEqual(sim.state.bonuses[0], {});
});

test('addModifier 校验：未知键、非法 trigger 被拒', () => {
  const sim = new Simulation({ seed: 1 });
  const bad: Command[] = [
    { type: 'addModifier', team: 0, targetTick: 0, modifier: { id: 'a', durationTicks: 10, effects: { nope: 1 } as Effects } },
    { type: 'addModifier', team: 0, targetTick: 0, modifier: { id: 'b', durationTicks: 10, effects: {}, trigger: [] } },
    { type: 'addModifier', team: 0, targetTick: 0, modifier: { id: 'c', durationTicks: 10, effects: {}, trigger: ['penalty' as 'corner'] } },
  ];
  for (const c of bad) sim.queueCommand(c);
  sim.queueCommand({ type: 'addModifier', team: 0, targetTick: 0, modifier: { id: 'ok', durationTicks: 10, effects: { line: 3, setPlay: 1 } } });
  sim.step();
  assert.equal(sim.state.events.filter(e => e.type === 'command_rejected').length, 3);
  assert.deepEqual(sim.state.bonuses[0], { line: 3, setPlay: 1 });
});
