// 重录引擎金标准 tests/golden-engine.json（规格 polish-v1.md A4：仅在引擎有意改动时使用）。
import { readFileSync, writeFileSync } from 'node:fs';
import { Simulation, hashState } from '../src/sim/index';
import type { Command } from '../src/sim/index';

const file = new URL('../tests/golden-engine.json', import.meta.url);
const golden = JSON.parse(readFileSync(file, 'utf8'));
for (const seed of Object.keys(golden.noCommands)) {
  const sim = new Simulation({ seed: Number(seed) });
  while (sim.step()) { /* run */ }
  golden.noCommands[seed] = hashState(sim.state);
}
const sim = new Simulation({ seed: golden.withCommands.seed });
for (const c of golden.withCommands.commands as Command[]) sim.queueCommand(c);
while (sim.step()) { /* run */ }
golden.withCommands.hash = hashState(sim.state);
writeFileSync(file, JSON.stringify(golden, null, 2) + '\n');
console.log('golden-engine.json 已重录');
