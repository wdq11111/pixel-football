import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Simulation, X, Y } from '../src/sim/index';
import type { Command, Level, Tactics } from '../src/sim/index';

const arg = process.argv[2] ?? 'all';
const requested = process.argv[3] === undefined ? undefined : Number(process.argv[3]);
const modes = ['equal', 'strength', 'possession', 'pressing', 'line'];
if ((arg !== 'all' && !modes.includes(arg)) ||
    (requested !== undefined && (!Number.isSafeInteger(requested) || requested < 1))) {
  throw new Error('Usage: npm run batch -- [all|equal|strength|possession|pressing|line] [count per group]');
}
const fixed = (n: number) => n.toFixed(3);
const style = (value: Tactics['style']): Command => ({ team: 0, targetTick: 0, type: 'setTactic', field: 'style', value });
const press = (value: Level): Command => ({ team: 0, targetTick: 0, type: 'setTactic', field: 'pressing', value });
const line = (value: Level): Command => ({ team: 0, targetTick: 0, type: 'setTactic', field: 'defensiveLine', value });

function series(label: string, count: number, means: [number, number], command?: Command, audit = false) {
  const scorelines = new Set<string>();
  const first100 = new Set<string>();
  let wins = 0, draws = 0, goals = 0, maxGoals = 0, outs = 0, maxOver = 0;
  let shotsA = 0, shotsB = 0, xg = 0, passes = 0, completed = 0, onTarget = 0;
  let controlA = 0, tacklesA = 0, fuelA = 0, xA = 0, runtime = 0, maxMs = 0, fouls = 0, distance = 0;
  for (let i = 1; i <= count; i++) {
    const start = performance.now();
    const sim = new Simulation({ seed: i, means });
    if (command) sim.queueCommand(command);
    const { state } = sim;
    while (state.phase !== 'finished') {
      sim.step();
      if (!audit) continue;
      for (const p of state.players) if (p.onPitch) {
        if (!Number.isFinite(p.x + p.y + p.vx + p.vy + p.energy + p.tx + p.ty)) throw new Error(`Player state seed=${i} tick=${state.tick}`);
        maxOver = Math.max(maxOver, Math.abs(p.x) - X, Math.abs(p.y) - Y);
      }
      const b = state.ball;
      if (!Number.isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz)) throw new Error(`Ball state seed=${i} tick=${state.tick}`);
    }
    const ms = performance.now() - start;
    maxMs = Math.max(maxMs, ms);
    runtime += ms;
    const [a, b] = state.score;
    const [home, away] = sim.getStats();
    if (audit) {
      let pending: (typeof state.events)[number] | undefined;
      for (const event of state.events) {
        if (event.type === 'out') {
          assert.equal(pending, undefined, `Previous restart missing seed=${i}`);
          pending = event;
          outs++;
        } else if (pending && event.type === pending.restart) {
          assert.equal(event.tick, pending.tick);
          assert.equal(event.team, pending.team);
          pending = undefined;
        }
      }
      assert.equal(pending, undefined, `Final restart missing seed=${i}`);
      for (const t of [home, away]) {
        assert(Object.values(t).every(Number.isFinite));
        assert(t.completed <= t.passes && t.onTarget <= t.shots);
      }
      assert(maxOver <= 3);
    }
    scorelines.add(`${a}-${b}`);
    if (i <= 100) first100.add(`${a}-${b}`);
    wins += Number(a > b);
    draws += Number(a === b);
    goals += a + b;
    maxGoals = Math.max(maxGoals, a, b);
    shotsA += home.shots;
    shotsB += away.shots;
    xg += home.xg + away.xg;
    onTarget += home.onTarget + away.onTarget;
    passes += home.passes + away.passes;
    completed += home.completed + away.completed;
    controlA += home.possession;
    tacklesA += home.attackingHalfTackles;
    fuelA += home.energyUsed / 11;
    xA += home.meanDefenderX;
    fouls += home.fouls + away.fouls;
    distance += home.distance + away.distance;
  }
  const result = { control: controlA / count, tackles: tacklesA / count, fuel: fuelA / count * 100, x: xA / count };
  console.log(`${label} n=${count} seeds=1..${count} means=${means.join('/')} homeWin=${fixed(wins * 100 / count)}% draw=${fixed(draws * 100 / count)}% distinctScores=${scorelines.size} first${Math.min(100, count)}Distinct=${first100.size}`);
  console.log(`  goals=${fixed(goals / count)} maxTeamGoals=${maxGoals} shotsA/B=${fixed(shotsA / count)}/${fixed(shotsB / count)} combinedOnTarget=${fixed(onTarget / count)} combinedXg=${fixed(xg / count)} passes=${fixed(passes / count)} passAccuracy=${fixed(completed * 100 / Math.max(1, passes))}% fouls=${fixed(fouls / count)} distanceMeters=${fixed(distance / count)}`);
  console.log(`  homePossession=${fixed(result.control)}% homeAttackingHalfTackles=${fixed(result.tackles)} homeEnergyUsed=${fixed(result.fuel)}% homeDefenderX=${fixed(result.x)}m meanMs=${fixed(runtime / count)} maxMs=${fixed(maxMs)}`);
  if (audit) console.log(`  nonFinite=0 exits=0 maxPlayerOverrunMeters=${fixed(maxOver)} matchedOutRestarts=${outs}/${outs}`);
  return result;
}

if (arg === 'all' || arg === 'equal') series('equal', requested ?? 1000, [65, 65], undefined, true);
if (arg === 'all' || arg === 'strength') series('strength', requested ?? 1000, [80, 65]);
if (arg === 'all' || arg === 'possession') {
  const a = series('possession-v-counter', requested ?? 500, [65, 65], style('possession'));
  const b = series('counter-v-counter', requested ?? 500, [65, 65], style('counter'));
  console.log(`  possessionAdvantageHeadToHead=${fixed(a.control * 2 - 100)}pp pairedHomeDifference=${fixed(a.control - b.control)}pp`);
}
if (arg === 'all' || arg === 'pressing') {
  const a = series('press-high', requested ?? 500, [65, 65], press('high'));
  const b = series('press-low', requested ?? 500, [65, 65], press('low'));
  console.log(`  highMinusLowAttackingTackles=${fixed(a.tackles - b.tackles)} energy=${fixed(a.fuel - b.fuel)}pp`);
}
if (arg === 'all' || arg === 'line') {
  const a = series('line-high', requested ?? 500, [65, 65], line('high'));
  const b = series('line-low', requested ?? 500, [65, 65], line('low'));
  console.log(`  highMinusLowDefenderX=${fixed(a.x - b.x)}m`);
}
