export type Team = 0 | 1;
export type Formation = '4-3-3' | '4-2-3-1' | '4-4-2' | '3-5-2' | '5-3-2';
export type Level = 'low' | 'mid' | 'high';
export interface Tactics {
  formation: Formation;
  style: 'possession' | 'counter' | 'direct';
  defensiveLine: Level;
  pressing: Level;
  width: 'narrow' | 'normal' | 'wide';
  mentality: -2 | -1 | 0 | 1 | 2;
}
export const attributes = [
  'pace', 'acceleration', 'passing', 'shooting', 'dribbling', 'defending',
  'tackling', 'positioning', 'vision', 'stamina', 'strength', 'goalkeeping',
] as const;
export type Attribute = typeof attributes[number];
export type Attributes = Record<Attribute, number>;
export type Mean = number | Partial<Attributes>;
export type Role = 'GK' | 'DF' | 'DM' | 'MF' | 'AM' | 'FW';
export type Instruction = 'forward_run' | 'drop_deep' | 'man_mark' | 'hold_position';
// 战术加成键（规格 command-cards-v1.md E 节）。全部可选，同队相加；为 0 时引擎行为与 v1 一致。
export const tacticEffects = [
  'pressing', 'line', 'width', 'mentality', 'drain', 'passLength', 'longShot', 'counter', 'wide',
  'trap', 'beatTrap', 'keeper', 'secondBall', 'stall', 'fullbacks', 'falseNine', 'halfSpace', 'setPlay', 'cross', 'safe',
] as const;
export type TacticEffect = typeof tacticEffects[number];
export type Effects = Partial<Record<Attribute | TacticEffect, number>>;
export interface Modifier { id: string; durationTicks: number; effects: Effects; trigger?: RestartKind[] }
type TacticKey = Exclude<keyof Tactics, 'formation'>;
type TacticEdit = {
  [K in TacticKey]: { type: 'setTactic'; field: K; value: Tactics[K] }
}[TacticKey];
export type Command = { team: Team; targetTick: number } & (
  | TacticEdit
  | { type: 'setFormation'; formation: Formation }
  | { type: 'substitute'; outPlayerId: number; inPlayerId: number }
  | { type: 'playerInstruction'; playerId: number; kind: Instruction | null; targetPlayerId?: number }
  | { type: 'addModifier'; modifier: Modifier }
);
/** 自定球队（规格 squad-v1.md C4）：18 人，前 11 为首发（按阵型位置顺序），后 7 为替补。
 *  energy = 开场体能 0.3–1（规格 career-v1.md B1），不给为 1。 */
export interface TeamSetup {
  formation: Formation;
  players: readonly { number: number; goalkeeper: boolean; attributes: Attributes; energy?: number }[];
}
export interface Options { seed: number; minutes?: number; means?: readonly [Mean, Mean]; teams?: readonly [TeamSetup, TeamSetup] }
export interface Vec { x: number; y: number }
export interface Player extends Vec {
  id: number; team: Team; number: number; attributes: Attributes;
  slot: number; role: Role; goalkeeper: boolean; onPitch: boolean; sentOff: boolean;
  used: boolean; yellows: number; energy: number;
  vx: number; vy: number; tx: number; ty: number;
  instruction: { kind: Instruction; mark: number | null; x: number; y: number } | null;
}
export interface Restart extends Vec { kind: RestartKind; team: Team; at: number }
export type RestartKind = 'kickoff' | 'throw_in' | 'goal_kick' | 'corner' | 'free_kick' | 'indirect_free_kick';
export interface Ball extends Vec {
  z: number; vx: number; vy: number; vz: number;
  owner: number; last: number; availableAt: number;
  flight: { kind: 'pass' | 'shot' | 'clear'; from: number; to: number; at: number;
    x: number; y: number; checked: boolean; set?: true } | null;
}
export type EventType = RestartKind | 'pass' | 'shot' | 'save' | 'goal' | 'out' | 'foul'
  | 'yellow' | 'red' | 'offside' | 'substitution' | 'half_time' | 'full_time' | 'command_rejected';
export interface MatchEvent {
  type: EventType; tick: number; clock: number;
  team?: Team; player?: number; other?: number; success?: boolean;
  x?: number; y?: number; xg?: number; restart?: RestartKind; reason?: string;
}
export interface Totals {
  possessionTicks: number; shots: number; onTarget: number; xg: number; passes: number;
  completed: number; tackles: number; attackingHalfTackles: number; fouls: number;
  distance: number; energyUsed: number; defenderX: number; defenderSamples: number;
}
export interface State {
  seed: number; tick: number; clock: number; halfTicks: number; rng: number;
  phase: 'first' | 'interval' | 'second' | 'finished';
  players: Player[]; ball: Ball; score: [number, number]; tactics: [Tactics, Tactics];
  bonuses: [Effects, Effects]; modifiers: [ActiveModifier[], ActiveModifier[]];
  totals: [Totals, Totals]; events: MatchEvent[]; restart: Restart | null;
  entry: RestartKind | null; gainTick: number; controlTeam: Team | null;
  opens: Team; nextDuel: number;
}
export interface ActiveModifier extends Modifier { expires: number; armed?: boolean }
