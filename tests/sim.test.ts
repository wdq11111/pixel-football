import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Simulation, X, Y, direction, generateTeam, hashState, replay } from '../src/sim/index';
import type { Command } from '../src/sim/index';
import { random } from '../src/sim/model';

function finish(sim: Simulation) {
  while (sim.step()) { /* Advance one deterministic tick. */ }
  return hashState(sim.state);
}

test('10 seeds, two complete runs per seed', () => {
  const seeds = [0, 1, 2, 3, 5, 42, 99, 237, 2026, 4294967295];
  for (const seed of seeds) {
    const a = finish(new Simulation({ seed }));
    const b = finish(new Simulation({ seed }));
    assert.equal(a, b);
    console.log(`seed=${seed} tick=7200 runA=${a} runB=${b}`);
  }
});

test('late-arriving commands replay from seed and serialized log at each 600th tick', () => {
  const seed = 23;
  const commands: Command[] = [
    { type: 'setFormation', team: 0, targetTick: 55, formation: '4-2-3-1' },
    { type: 'playerInstruction', team: 0, targetTick: 120, playerId: 6, kind: 'forward_run' },
    { type: 'setTactic', team: 1, targetTick: 500, field: 'pressing', value: 'high' },
    { type: 'addModifier', team: 0, targetTick: 645, modifier: { id: 'pulse', durationTicks: 200, effects: { pressing: 1, passing: 5 } } },
    { type: 'setTactic', team: 1, targetTick: 645, field: 'width', value: 'wide' },
    { type: 'substitute', team: 0, targetTick: 3940, outPlayerId: 6, inPlayerId: 12 },
    { type: 'playerInstruction', team: 1, targetTick: 4780, playerId: 25, kind: 'man_mark', targetPlayerId: 12 },
    { type: 'playerInstruction', team: 1, targetTick: 4890, playerId: 25, kind: null },
  ];
  const live = new Simulation({ seed });
  const samples = new Map([[0, hashState(live.state)]]);
  while (live.state.phase !== 'finished') {
    for (const command of commands) if (command.targetTick === live.state.tick + 7) live.queueCommand(command);
    live.step();
    if (live.state.tick % 600 === 0) samples.set(live.state.tick, hashState(live.state));
  }
  const log = JSON.parse(JSON.stringify(live.getCommandLog())) as Command[];
  assert.deepEqual(log, commands);
  assert.equal(live.state.events.filter(e => e.type === 'command_rejected').length, 0);
  assert.equal(live.state.events.filter(e => e.type === 'substitution').length, 1);
  const rerun = replay({ seed }, log);
  console.log(`replay seed=${seed} commands=${log.length}`);
  for (const [tick, expected] of samples) {
    while (rerun.state.tick < tick) rerun.step();
    const actual = hashState(rerun.state);
    assert.equal(actual, expected);
    console.log(`tick=${tick} live=${expected} replay=${actual}`);
  }
});

test('clock, kickoff, halftime, switching directions and configured duration', () => {
  for (const minutes of [5, 6, 8]) {
    const sim = new Simulation({ seed: 4, minutes });
    assert.equal(sim.state.players.filter(p => p.onPitch).length, 22);
    assert.equal(sim.state.players.length, 36);
    while (sim.state.tick < minutes * 600) sim.step();
    assert.equal(sim.state.clock, 2700);
    assert.equal(sim.state.phase, 'interval');
    const before = direction(0, sim.state);
    sim.step();
    assert.equal(direction(0, sim.state), -before);
    const kicks = sim.state.events.filter(e => e.type === 'kickoff' && (e.tick === 0 || e.tick === minutes * 600));
    assert.equal(kicks.length, 2);
    assert.notEqual(kicks[0].team, kicks[1].team);
    finish(sim);
    assert.equal(sim.state.tick, minutes * 1200);
    assert.equal(sim.state.clock, 5400);
    assert.equal(sim.state.events.at(-1)?.type, 'full_time');
    assert.equal(sim.step(), false);
  }
  assert.deepEqual(generateTeam(42, 0), generateTeam(42, 0, 65));
  assert.equal(generateTeam(42, 0, 99).every(p => Object.values(p.attributes).every(n => n <= 99)), true);
  console.log('durationMinutes=5/6/8 halftimeClock=2700 fulltimeClock=5400 starters=22 roster=36');
});

test('modifiers expire, substitutions inherit the slot and clear instructions', () => {
  const sim = new Simulation({ seed: 3 });
  assert.throws(() => sim.queueCommand({ type: 'setFormation', targetTick: -1, team: 0, formation: '4-4-2' }));
  sim.queueCommand({ type: 'addModifier', targetTick: 0, team: 0,
    modifier: { id: 'short', durationTicks: 2, effects: { pressing: 1, passing: 5 } } });
  sim.queueCommand({ type: 'playerInstruction', targetTick: 0, team: 0, playerId: 2, kind: 'hold_position' });
  sim.queueCommand({ type: 'substitute', targetTick: 2, team: 0, outPlayerId: 2, inPlayerId: 12 });
  sim.step();
  assert.equal(sim.state.bonuses[0].passing, 5);
  assert.equal(sim.state.players[2].instruction?.kind, 'hold_position');
  sim.step();
  assert.equal(sim.state.bonuses[0].passing, 5);
  sim.step();
  assert.equal(sim.state.bonuses[0].passing, undefined);
  assert.equal(sim.state.players[2].onPitch, false);
  assert.equal(sim.state.players[2].instruction, null);
  assert.equal(sim.state.players[12].onPitch, true);
  assert.equal(sim.state.players[12].slot, 2);
  assert.equal(sim.state.players[12].role, 'DF');
  assert.throws(() => sim.queueCommand({ type: 'setFormation', targetTick: 2, team: 0, formation: '4-4-2' }));
});

test('forward_run shifts one midfielder by at least five metres in one half', () => {
  const seed = 42;
  const playerId = 6;
  const plain = new Simulation({ seed });
  const instructed = new Simulation({ seed });
  assert.equal(plain.state.players[playerId].role, 'MF');
  instructed.queueCommand({ type: 'playerInstruction', targetTick: 0, team: 0, playerId, kind: 'forward_run' });
  const average = (sim: Simulation) => {
    let sum = 0;
    for (let t = 0; t < sim.state.halfTicks; t++) {
      sim.step();
      sum += sim.state.players[playerId].x;
    }
    return sum / sim.state.halfTicks;
  };
  const a = average(plain);
  const b = average(instructed);
  console.log(`forward_run seed=${seed} player=${playerId} ticks=3600 baseline=${a.toFixed(3)}m instructed=${b.toFixed(3)}m delta=${(b - a).toFixed(3)}m`);
  assert(b - a >= 5);
});

function fixture(positions: Record<number, [number, number]>) {
  const sim = new Simulation({ seed: 4 });
  const s = sim.state;
  s.restart = null;
  for (const p of s.players) {
    const pos = positions[p.id];
    p.onPitch = pos !== undefined;
    if (pos) Object.assign(p, { x: pos[0], y: pos[1], tx: pos[0], ty: pos[1], vx: 0, vy: 0 });
  }
  return sim;
}

test('touchline, goal line and crossbar rules award the correct restart', () => {
  for (const [x, y, z, vx, vy, last, event, team] of [
    [0, Y - 0.01, 0.5, 0, 8, 0, 'throw_in', 1],
    [X - 0.01, 16, 0.5, 8, 0, 18, 'corner', 0],
    [X - 0.01, 16, 0.5, 8, 0, 0, 'goal_kick', 1],
    [X - 0.01, 0, 3, 8, 0, 0, 'goal_kick', 1],
    [X - 0.01, 0, 1, 8, 0, 0, 'kickoff', 1],
  ] as const) {
    const sim = fixture({ 0: [-49, 0], 18: [49, 0] });
    Object.assign(sim.state.ball, { x, y, z, vx, vy, last });
    sim.step();
    assert.equal(sim.state.events.at(-1)?.type, event);
    assert.equal(sim.state.events.at(-1)?.team, team);
    assert.equal(sim.state.events.at(-2)?.type, event === 'kickoff' ? 'goal' : 'out');
    assert.equal(sim.state.score[0], Number(event === 'kickoff'));
  }
});

test('offside at pass release, level is onside, direct throw is exempt', () => {
  for (const [line, entry, expected] of [
    [22, 'free_kick', true], [25, 'free_kick', false], [22, 'throw_in', false],
  ] as const) {
    const sim = fixture({ 5: [4, 0], 8: [25, 15], 18: [50, 0], 19: [line, 0] });
    Object.assign(sim.state.ball, { x: 4, y: 0, owner: 5, last: 5 });
    sim.state.entry = entry;
    sim.step();
    assert.equal(sim.state.events.some(e => e.type === 'offside'), expected);
    assert.equal(sim.state.restart?.kind, expected ? 'indirect_free_kick' : undefined);
    assert.equal(sim.state.totals[0].passes, 1);
  }
});

test('foul yields a free kick and a second yellow sends the player off', () => {
  const sim = fixture({ 5: [0, 0], 22: [0.35, 0] });
  const s = sim.state;
  s.players[22].yellows = 1;
  sim.state.controlTeam = 0;
  Object.assign(s.ball, { x: 0, y: 0, owner: 5, last: 5 });
  let seed = 1;
  for (;;) {
    const trial = { rng: seed };
    if (random(trial) < 0.025 && random(trial) < 0.17) break;
    seed++;
  }
  s.rng = seed;
  sim.step();
  assert.deepEqual(s.events.slice(-4).map(e => e.type), ['foul', 'yellow', 'red', 'free_kick']);
  assert.equal(s.players[22].onPitch, false);
  assert.equal(s.players[22].sentOff, true);
  assert.equal(s.totals[1].fouls, 1);
});

test('first 100 seeds vary in both scoreline and match statistics', () => {
  const scores = new Set<string>();
  const stats = new Set<string>();
  for (let seed = 1; seed <= 100; seed++) {
    const sim = new Simulation({ seed });
    while (sim.step()) { /* Advance to full time. */ }
    scores.add(sim.state.score.join('-'));
    stats.add(sim.state.totals.map(t => [t.shots, t.onTarget, t.passes, t.completed]).join('|'));
  }
  console.log(`seeds=1..100 distinctScorelines=${scores.size} distinctShotPassProfiles=${stats.size}`);
  assert(scores.size > 1 && stats.size > 1);
});
