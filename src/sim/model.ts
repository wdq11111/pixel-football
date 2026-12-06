import { attributes } from './types';
import type { Attributes, Formation, Mean, Player, Role, State, Tactics, Team, TeamSetup, Totals } from './types';

export const DT = 0.05;
export const X = 52.5;
export const Y = 34;
export const POST = 3.66;
export const BAR = 2.44;
export const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
export const square = (x: number, y: number) => x * x + y * y;
export const length = (x: number, y: number) => Math.sqrt(square(x, y));
export const opponent = (team: Team): Team => team === 0 ? 1 : 0;
export const direction = (team: Team, state: State) =>
  (team === 0 ? 1 : -1) * (state.phase === 'second' || state.phase === 'finished' ? -1 : 1);

export function random(source: { rng: number }) {
  let n = source.rng;
  n ^= n << 13;
  n ^= n >>> 17;
  n ^= n << 5;
  source.rng = n >>> 0;
  return source.rng / 4294967296;
}

const rows: Record<Formation, [Role, number, number][]> = {
  '4-3-3': [['DF', 4, -28], ['MF', 3, -6], ['FW', 3, 17]],
  '4-2-3-1': [['DF', 4, -28], ['DM', 2, -14], ['AM', 3, 4], ['FW', 1, 22]],
  '4-4-2': [['DF', 4, -28], ['MF', 4, -5], ['FW', 2, 19]],
  '3-5-2': [['DF', 3, -29], ['MF', 5, -5], ['FW', 2, 18]],
  '5-3-2': [['DF', 5, -29], ['MF', 3, -7], ['FW', 2, 18]],
};
export const formations = Object.keys(rows) as Formation[];
export const shape = Object.fromEntries(formations.map(formation => [
  formation,
  [{ role: 'GK' as Role, x: -49, y: 0 }, ...rows[formation].flatMap(([role, count, x]) =>
    Array.from({ length: count }, (_, lane) => ({
      role, x, y: count === 1 ? 0 : (lane / (count - 1) - 0.5) * (role === 'DF' ? 44 : 49),
    })))],
])) as Record<Formation, { role: Role; x: number; y: number }[]>;

export const defaults = (): Tactics => ({
  formation: '4-3-3', style: 'counter', defensiveLine: 'mid', pressing: 'mid', width: 'normal', mentality: 0,
});
export const totals = (): Totals => ({
  possessionTicks: 0, shots: 0, onTarget: 0, xg: 0, passes: 0, completed: 0, tackles: 0,
  attackingHalfTackles: 0, fouls: 0, distance: 0, energyUsed: 0, defenderX: 0, defenderSamples: 0,
});

export function generateTeam(seed: number, team: Team, mean: Mean = 65): Player[] {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Invalid seed');
  for (const key of attributes) {
    const value = typeof mean === 'number' ? mean : mean[key] ?? 65;
    if (!Number.isFinite(value) || value < 0 || value > 99) throw new RangeError('Invalid attribute mean');
  }
  const source = { rng: (seed ^ (team === 0 ? 0xa026a001 : 0x5ca1ab1e)) >>> 0 || 1 };
  return Array.from({ length: 18 }, (_, number) => {
    const ratings = {} as Attributes;
    for (const key of attributes) {
      const center = typeof mean === 'number' ? mean : mean[key] ?? 65;
      ratings[key] = clamp(Math.floor(center + (random(source) + random(source) - 1) * 18 + 0.5), 0, 99);
    }
    const slot = number < 11 ? number : -1;
    return {
      id: team * 18 + number, team, number: number + 1, attributes: ratings, slot,
      role: shape['4-3-3'][number % 11].role, goalkeeper: number === 0 || number === 11,
      onPitch: slot >= 0, sentOff: false, used: slot >= 0, yellows: 0, energy: 1,
      x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, instruction: null,
    };
  });
}

/** 按自定球队生成 18 名球员（规格 squad-v1.md C4）。 */
export function buildTeam(setup: TeamSetup, team: Team): Player[] {
  if (!setup || !formations.includes(setup.formation)) throw new RangeError('Invalid formation');
  if (!Array.isArray(setup.players) || setup.players.length !== 18) throw new RangeError('Team needs 18 players');
  return setup.players.map((input, index) => {
    const ratings = {} as Attributes;
    for (const key of attributes) {
      const value = input.attributes?.[key];
      if (!Number.isFinite(value) || value < 0 || value > 99) throw new RangeError('Invalid attribute');
      ratings[key] = value;
    }
    if (!Number.isInteger(input.number) || input.number < 1 || input.number > 99) throw new RangeError('Invalid number');
    const slot = index < 11 ? index : -1;
    const role: Role = slot >= 0 ? shape[setup.formation][slot].role : input.goalkeeper ? 'GK' : 'MF';
    if (slot === 0 && !input.goalkeeper) throw new RangeError('Slot 0 must be a goalkeeper');
    const energy = input.energy ?? 1;
    if (!Number.isFinite(energy) || energy < 0.3 || energy > 1) throw new RangeError('Invalid energy');
    return {
      id: team * 18 + index, team, number: input.number, attributes: ratings, slot,
      role, goalkeeper: !!input.goalkeeper,
      onPitch: slot >= 0, sentOff: false, used: slot >= 0, yellows: 0, energy,
      x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, instruction: null,
    };
  });
}

export function hashState(state: State): string {
  // Queue arrival time is external input. Applied commands are reflected in this state.
  const data = JSON.stringify(state);
  let low = 2166136261;
  let high = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    const code = data.charCodeAt(i);
    low = ((low ^ code) * 65599) >>> 0;
    high = ((high ^ code) * 131071 + i) >>> 0;
  }
  return high.toString(16).padStart(8, '0') + low.toString(16).padStart(8, '0');
}
