// 比赛层（规格 command-cards-v1.md B、C、D、F、G 节）：能量、手牌循环、出牌、指令/战术/换人限制。
// 纯逻辑，遵守 src/sim 的确定性禁令；所有玩家操作都在这里校验后再变成引擎命令。
import { Simulation, hashState } from './index';
import { random, shape } from './model';
import { cardById, validateDeck } from './cards';
import type { Card, CardId } from './cards';
import { coachCommands } from './coach';
import type { CoachLevel } from './coach';
import type { Command, Effects, Formation, Instruction, Mean, Player, Rules, State, Tactics, Team, TeamSetup } from './types';
import { attributes } from './types';

export const ENERGY_UNIT = 200;
export const ENERGY_MAX = 10 * ENERGY_UNIT;
export const ENERGY_START = 4 * ENERGY_UNIT;
export const INSTRUCTION_COOLDOWN = 400;
export const INSTRUCTION_LIMIT = 3;
export const TACTIC_COOLDOWN = 200;
export const SUB_LIMIT = 5;
export const HAND_SIZE = 4;

export interface MatchOptions {
  seed: number; minutes?: number; means?: readonly [Mean, Mean];
  /** 自定两队阵容（规格 squad-v1.md C4），给定时忽略 means。 */
  teams?: readonly [TeamSetup, TeamSetup];
  decks: readonly [readonly CardId[], readonly CardId[]];
  coaches?: readonly [CoachLevel | null, CoachLevel | null];
  /** 第 7 步难度加成（规格 polish-v1.md C2）：哪一队吃电脑难度加成。不给时 = 对面是玩家（coach null）的电脑队。 */
  boost?: readonly [boolean, boolean];
  /** 第 8 步引擎规则（规格 injury-penalty-v1.md）：点球、比赛中伤病。不给时与 v1.1 一致。换伤员由教练/玩家负责，不用 autoSub。 */
  rules?: Rules;
}

/** C2：电脑难度加成（引擎点数，全部属性，体能除外）。 */
export const DIFFICULTY_BOOST: Record<CoachLevel, number> = { easy: -3, normal: -0.75, hard: 3, cardless: 0 };

type TacticField = Exclude<keyof Tactics, 'formation'>;
export type MatchCommand = { team: Team; tick: number } & (
  | { type: 'playCard'; handIndex: number; targetPlayerId?: number }
  | { type: 'instruction'; playerId: number; kind: Instruction | null; targetPlayerId?: number }
  | { type: 'tactic'; field: TacticField; value: Tactics[TacticField] }
  | { type: 'formation'; formation: Formation }
  | { type: 'substitute'; outPlayerId: number; inPlayerId: number }
);

export interface ActiveCard {
  card: CardId; started: number; expires: number; armed?: boolean;
  prevFormation?: Formation | null; marker?: number; target?: number;
}
export interface Side {
  energy: number; hand: CardId[]; queue: CardId[]; active: ActiveCard[];
  instructionReady: Record<string, number>; tacticReady: Record<string, number>;
  subsUsed: number; coachRng: number; plays: number; rejected: number;
}
export type MatchEventType = 'card_played' | 'card_armed' | 'card_triggered' | 'card_expired' | 'rejected' | 'instruction';
export interface MatchEvent2 {
  type: MatchEventType; tick: number; team: Team; card?: CardId; player?: number; reason?: string;
  command?: MatchCommand['type']; source?: 'player' | 'coach';
}
export interface MatchState {
  sides: [Side, Side]; events: MatchEvent2[];
  /** 每 100 tick 记一次双方累计控球 tick，最多留 7 个（教练 AI 用来算近 600 tick 控球率）。 */
  possession: [number, number, number][];
}

const tacticValues: Record<TacticField, readonly unknown[]> = {
  pressing: ['low', 'mid', 'high'], defensiveLine: ['low', 'mid', 'high'],
  width: ['narrow', 'normal', 'wide'], mentality: [-2, -1, 0, 1, 2],
  style: ['possession', 'counter', 'direct'],
};
const instructionKinds: readonly string[] = ['forward_run', 'drop_deep', 'man_mark', 'hold_position'];
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class Match {
  readonly sim: Simulation;
  readonly state: MatchState;
  readonly options: MatchOptions;
  private readonly queue = new Map<number, MatchCommand[]>();
  private readonly log: MatchCommand[] = [];
  private readonly coaches: [CoachLevel | null, CoachLevel | null];

  constructor(options: MatchOptions) {
    validateDeck(options.decks?.[0]);
    validateDeck(options.decks?.[1]);
    const coaches = options.coaches ?? [null, 'normal'];
    for (const c of coaches) if (c !== null && c !== 'easy' && c !== 'normal' && c !== 'hard' && c !== 'cardless') {
      throw new RangeError('Invalid coach');
    }
    this.coaches = [coaches[0], coaches[1]];
    this.options = copy({ ...options, coaches: this.coaches });
    const { seed, minutes, means, teams, rules } = options;
    this.sim = new Simulation({
      seed, ...(minutes === undefined ? {} : { minutes }), ...(means ? { means } : {}), ...(teams ? { teams } : {}),
      ...(rules ? { rules: { ...rules, autoSub: [false, false] as const } } : {}),
    });
    const boost = options.boost ?? [coaches[1] === null, coaches[0] === null];
    for (const team of [0, 1] as const) {
      const level = coaches[team];
      const v = level && boost[team] ? DIFFICULTY_BOOST[level] : 0;
      if (!v) continue;
      const effects: Effects = {};
      for (const k of attributes) if (k !== 'stamina') effects[k] = v;
      this.sim.queueCommand({ type: 'addModifier', team, targetTick: 0,
        modifier: { id: 'difficulty', durationTicks: this.sim.state.halfTicks * 2 + 1, effects } });
    }
    const side = (team: Team): Side => {
      const rng = { rng: (seed ^ (team ? 0x3c6ef372 : 0x9e3779b9)) >>> 0 || 1 };
      const deck = [...options.decks[team]];
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(random(rng) * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      return {
        energy: ENERGY_START, hand: deck.slice(0, HAND_SIZE), queue: deck.slice(HAND_SIZE), active: [],
        instructionReady: {}, tacticReady: {}, subsUsed: 0,
        coachRng: (seed ^ (team ? 0x6a09e667 : 0xbb67ae85)) >>> 0 || 1, plays: 0, rejected: 0,
      };
    };
    this.state = { sides: [side(0), side(1)], events: [], possession: [[0, 0, 0]] };
  }

  get tick() { return this.sim.state.tick; }
  get finished() { return this.sim.state.phase === 'finished'; }

  submit(command: MatchCommand) {
    const { tick, team } = command;
    if (team !== 0 && team !== 1) throw new RangeError('Invalid team');
    if (!Number.isInteger(tick) || tick < this.tick || tick >= this.sim.state.halfTicks * 2) {
      throw new RangeError('Invalid command tick');
    }
    const accepted = copy(command);
    const list = this.queue.get(tick);
    if (list) list.push(accepted); else this.queue.set(tick, [accepted]);
    this.log.push(accepted);
  }

  getReplay() { return { options: copy(this.options), commands: copy(this.log) }; }

  /** 界面预检：现在打出这张手牌会不会被拒。不改状态。 */
  canPlay(team: Team, handIndex: number, targetPlayerId?: number): { ok: boolean; reason?: string } {
    const reason = this.checkCard(team, handIndex, targetPlayerId);
    return reason ? { ok: false, reason } : { ok: true };
  }
  canInstruct(team: Team, playerId: number, kind: Instruction | null, targetPlayerId?: number) {
    const reason = this.checkInstruction(team, playerId, kind, targetPlayerId, new Set());
    return reason ? { ok: false, reason } : { ok: true };
  }
  canTactic(team: Team, field: TacticField | 'formation', value: unknown) {
    const reason = this.checkTactic(team, field, value);
    return reason ? { ok: false, reason } : { ok: true };
  }
  canSubstitute(team: Team, outPlayerId: number, inPlayerId: number) {
    const reason = this.checkSubstitute(team, outPlayerId, inPlayerId, new Set());
    return reason ? { ok: false, reason } : { ok: true };
  }

  /** 本队当前带着玩家指令的球员（不含紧逼核心卡的盯人者）。 */
  instructed(team: Team): number[] {
    const markers = new Set(this.state.sides[team].active.filter(a => a.marker !== undefined).map(a => a.marker));
    return this.sim.state.players.filter(p => p.team === team && p.onPitch && p.instruction && !markers.has(p.id))
      .map(p => p.id);
  }

  /** 紧逼核心的盯人者：DM/MF/AM 中 defending 最高（并列取 id 小），没有则 DF 中最高。 */
  markerFor(team: Team): Player | undefined {
    const pick = (roles: string[]) => {
      let best: Player | undefined;
      for (const p of this.sim.state.players) {
        if (p.team !== team || !p.onPitch || !roles.includes(p.role)) continue;
        if (!best || p.attributes.defending > best.attributes.defending) best = p;
      }
      return best;
    };
    return pick(['DM', 'MF', 'AM']) ?? pick(['DF']);
  }

  private checkCard(team: Team, handIndex: number, targetPlayerId?: number): string | null {
    const side = this.state.sides[team];
    if (this.finished) return 'finished';
    if (!Number.isInteger(handIndex) || handIndex < 0 || handIndex >= side.hand.length) return 'hand';
    const card = cardById[side.hand[handIndex]];
    if (side.energy < card.cost * ENERGY_UNIT) return 'energy';
    if (card.target === 'opponent') {
      const target = targetPlayerId === undefined ? undefined : this.sim.state.players[targetPlayerId];
      if (!target?.onPitch || target.team === team || !this.markerFor(team)) return 'target';
    }
    if (card.kind === 'formation' && this.sim.state.tactics[team].formation === card.formation) return 'noop';
    return null;
  }

  private checkInstruction(team: Team, playerId: number, kind: Instruction | null, targetPlayerId: number | undefined,
                           pending: Set<number>): string | null {
    const s = this.sim.state;
    if (this.finished) return 'finished';
    const p = s.players[playerId];
    if (!p?.onPitch || p.team !== team) return 'player';
    if (kind === null) return null;
    if (!instructionKinds.includes(kind)) return 'kind';
    if (kind === 'man_mark') {
      const mark = targetPlayerId === undefined ? undefined : s.players[targetPlayerId];
      if (!mark?.onPitch || mark.team === team) return 'target';
    }
    if ((this.state.sides[team].instructionReady[playerId] ?? 0) > s.tick) return 'cooldown';
    const current = this.instructed(team);
    if (!current.includes(playerId) && !pending.has(playerId) && current.length + pending.size >= INSTRUCTION_LIMIT) {
      return 'limit';
    }
    return null;
  }

  private checkTactic(team: Team, field: TacticField | 'formation', value: unknown): string | null {
    if (this.finished) return 'finished';
    const t = this.sim.state.tactics[team];
    if (field === 'formation') {
      if (!Object.hasOwn(shape, value as string)) return 'value';
    } else if (!Object.hasOwn(tacticValues, field) || !tacticValues[field].includes(value)) return 'value';
    if (t[field] === value) return 'noop';
    if ((this.state.sides[team].tacticReady[field] ?? 0) > this.tick) return 'cooldown';
    return null;
  }

  private checkSubstitute(team: Team, outId: number, inId: number, pending: Set<number>): string | null {
    const s = this.sim.state;
    if (this.finished) return 'finished';
    if (this.state.sides[team].subsUsed + pending.size >= SUB_LIMIT) return 'subs';
    const from = s.players[outId];
    const to = s.players[inId];
    if (!from?.onPitch || from.team !== team || !to || to.team !== team || to.used || to.onPitch || to.sentOff ||
        (from.role === 'GK' && !to.goalkeeper) || pending.has(outId) || pending.has(inId)) return 'player';
    return null;
  }

  private event(e: Omit<MatchEvent2, 'tick'>) { this.state.events.push({ tick: this.tick, ...e }); }

  private engine(command: Record<string, unknown> & { type: Command['type']; team: Team }) {
    this.sim.queueCommand({ ...command, targetTick: this.tick } as Command);
  }

  private playCard(team: Team, handIndex: number, targetPlayerId: number | undefined, source: 'player' | 'coach') {
    const side = this.state.sides[team];
    const id = side.hand[handIndex];
    const card: Card = cardById[id];
    const tick = this.tick;
    side.energy -= card.cost * ENERGY_UNIT;
    side.queue.push(id);
    side.hand[handIndex] = side.queue.shift()!;
    side.plays++;
    this.event({ type: 'card_played', team, card: id, source, ...(targetPlayerId === undefined ? {} : { player: targetPlayerId }) });
    if (card.kind === 'formation') {
      side.active = side.active.filter(a => a.card !== id);
      side.active.push({ card: id, started: tick, expires: tick + card.durationTicks,
        prevFormation: this.sim.state.tactics[team].formation });
      this.engine({ type: 'setFormation', team, formation: card.formation! });
    } else if (card.target === 'opponent') {
      const old = side.active.find(a => a.card === id);
      if (old) this.endMark(team, old);
      side.active = side.active.filter(a => a.card !== id);
      const marker = this.markerFor(team)!;
      side.active.push({ card: id, started: tick, expires: tick + card.durationTicks, marker: marker.id, target: targetPlayerId! });
      this.engine({ type: 'playerInstruction', team, playerId: marker.id, kind: 'man_mark', targetPlayerId });
      if (Object.keys(card.effects).length) {
        this.engine({ type: 'addModifier', team, modifier: { id: card.id, durationTicks: card.durationTicks, effects: card.effects } });
      }
    } else {
      const modifierId = card.group ?? card.id;
      side.active = side.active.filter(a => (cardById[a.card].group ?? a.card) !== modifierId);
      const armed = card.kind === 'oneshot';
      side.active.push({ card: id, started: tick, expires: armed ? -1 : tick + card.durationTicks, ...(armed ? { armed } : {}) });
      this.engine({ type: 'addModifier', team, modifier: {
        id: modifierId, durationTicks: card.durationTicks, effects: card.effects,
        ...(card.trigger ? { trigger: card.trigger } : {}),
      } });
      if (armed) this.event({ type: 'card_armed', team, card: id });
    }
  }

  private endMark(team: Team, a: ActiveCard) {
    const p = this.sim.state.players[a.marker!];
    if (p.onPitch && p.instruction?.kind === 'man_mark' && p.instruction.mark === a.target) {
      this.engine({ type: 'playerInstruction', team, playerId: p.id, kind: null });
    }
  }

  private execute(cmd: MatchCommand, source: 'player' | 'coach', pending: [Set<number>, Set<number>],
                  subs: [Set<number>, Set<number>]) {
    const { team } = cmd;
    const side = this.state.sides[team];
    let reason: string | null = null;
    switch (cmd.type) {
      case 'playCard':
        reason = this.checkCard(team, cmd.handIndex, cmd.targetPlayerId);
        if (!reason) this.playCard(team, cmd.handIndex, cmd.targetPlayerId, source);
        break;
      case 'instruction':
        reason = this.checkInstruction(team, cmd.playerId, cmd.kind, cmd.targetPlayerId, pending[team]);
        if (!reason) {
          if (cmd.kind !== null) {
            side.instructionReady[cmd.playerId] = this.tick + INSTRUCTION_COOLDOWN;
            if (!this.instructed(team).includes(cmd.playerId)) pending[team].add(cmd.playerId);
          }
          // 玩家改了盯人者的指令：紧逼核心提前结束（同步阶段会移除）。
          this.engine({ type: 'playerInstruction', team, playerId: cmd.playerId, kind: cmd.kind,
            ...(cmd.kind === 'man_mark' ? { targetPlayerId: cmd.targetPlayerId } : {}) });
          this.event({ type: 'instruction', team, player: cmd.playerId, source, reason: cmd.kind ?? 'cancel' });
        }
        break;
      case 'tactic':
      case 'formation': {
        const field = cmd.type === 'formation' ? 'formation' : cmd.field;
        const value = cmd.type === 'formation' ? cmd.formation : cmd.value;
        reason = this.checkTactic(team, field, value);
        if (!reason) {
          side.tacticReady[field] = this.tick + TACTIC_COOLDOWN;
          if (cmd.type === 'formation') {
            for (const a of side.active) if (a.prevFormation) a.prevFormation = null; // 手动改过阵型就不再改回
            this.engine({ type: 'setFormation', team, formation: cmd.formation });
          } else this.engine({ type: 'setTactic', team, field: cmd.field, value: cmd.value });
        }
        break;
      }
      case 'substitute':
        reason = this.checkSubstitute(team, cmd.outPlayerId, cmd.inPlayerId, subs[team]);
        if (!reason) {
          subs[team].add(cmd.outPlayerId).add(cmd.inPlayerId);
          side.subsUsed++;
          this.engine({ type: 'substitute', team, outPlayerId: cmd.outPlayerId, inPlayerId: cmd.inPlayerId });
        }
        break;
      default:
        reason = 'type';
    }
    if (reason) {
      side.rejected++;
      this.event({ type: 'rejected', team, reason, command: (cmd as MatchCommand).type, source });
    }
  }

  /** 到期回退：变阵改回、紧逼核心取消。 */
  private expire(team: Team) {
    const side = this.state.sides[team];
    const s = this.sim.state;
    side.active = side.active.filter(a => {
      const card = cardById[a.card];
      if (card.kind === 'formation') {
        if (s.tick < a.expires) return true;
        if (a.prevFormation && s.tactics[team].formation === card.formation) {
          this.engine({ type: 'setFormation', team, formation: a.prevFormation });
        }
      } else if (card.target === 'opponent') {
        const p = s.players[a.marker!];
        const holding = p.onPitch && p.instruction?.kind === 'man_mark' && p.instruction.mark === a.target;
        if (holding && s.tick < a.expires) return true;
        if (holding) this.engine({ type: 'playerInstruction', team, playerId: p.id, kind: null });
      } else return true;
      this.event({ type: 'card_expired', team, card: a.card });
      return false;
    });
  }

  /** sim.step 之后：按引擎 modifier 同步持续卡/一次性卡的状态。 */
  private sync(team: Team) {
    const side = this.state.sides[team];
    const mods = this.sim.state.modifiers[team];
    side.active = side.active.filter(a => {
      const card = cardById[a.card];
      if (card.kind === 'formation' || card.target === 'opponent') return true;
      const m = mods.find(x => x.id === (card.group ?? card.id));
      if (!m) {
        this.event({ type: 'card_expired', team, card: a.card });
        return false;
      }
      if (a.armed && !m.armed) {
        delete a.armed;
        a.expires = m.expires;
        this.event({ type: 'card_triggered', team, card: a.card });
      }
      return true;
    });
  }

  step(): boolean {
    const s = this.sim.state;
    if (s.phase === 'finished') return false;
    for (const team of [0, 1] as const) this.expire(team);
    const pending: [Set<number>, Set<number>] = [new Set(), new Set()];
    const subs: [Set<number>, Set<number>] = [new Set(), new Set()];
    for (const team of [0, 1] as const) {
      const level = this.coaches[team];
      if (level) for (const cmd of coachCommands(this, team, level)) this.execute(cmd, 'coach', pending, subs);
    }
    for (const cmd of this.queue.get(s.tick) ?? []) this.execute(cmd, 'player', pending, subs);
    this.queue.delete(s.tick);
    this.sim.step();
    for (const team of [0, 1] as const) {
      this.sync(team);
      const side = this.state.sides[team];
      side.energy = Math.min(ENERGY_MAX, side.energy + 1);
    }
    if (s.tick % 100 === 0) {
      this.state.possession.push([s.tick, s.totals[0].possessionTicks, s.totals[1].possessionTicks]);
      if (this.state.possession.length > 7) this.state.possession.shift();
    }
    if (s.phase === 'interval') {
      for (const side of this.state.sides) { side.instructionReady = {}; side.tacticReady = {}; }
    }
    return true;
  }
}

export function hashMatch(match: Match): string {
  return hashState(match.sim.state) + hashState(match.state as unknown as State);
}

export function replayMatch(options: MatchOptions, commands: readonly MatchCommand[]) {
  const match = new Match(options);
  for (const c of commands) match.submit(c);
  return match;
}
