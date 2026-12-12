import {
  BAR, DT, POST, X, Y, buildTeam, clamp, defaults, direction, formations, generateTeam,
  length, opponent, random, shape, square, totals,
} from './model';
import { attributes, tacticEffects } from './types';
import type {
  Attribute, Command, Effects, EventType, Level, MatchEvent, Options, Player,
  RestartKind, Rules, State, Team, TacticEffect,
} from './types';
export { DT, X, Y, POST, direction, formations, generateTeam, hashState } from './model';
export type * from './types';

const level = { low: 0, mid: 1, high: 2 };
const instructions = ['forward_run', 'drop_deep', 'man_mark', 'hold_position'];
const validTactic = {
  pressing: ['low', 'mid', 'high'], defensiveLine: ['low', 'mid', 'high'],
  width: ['narrow', 'normal', 'wide'], mentality: [-2, -1, 0, 1, 2],
  style: ['possession', 'counter', 'direct'],
};
const effectKeys = [...attributes, ...tacticEffects] as const;
const restartKinds: RestartKind[] = ['kickoff', 'throw_in', 'goal_kick', 'corner', 'free_kick', 'indirect_free_kick'];  // 点球、坠球不触发战术卡
const GRAVITY = 9.81;
const FRICTION = 3.5;
const fatigue = (p: Player) => 0.78 + 0.22 * Math.min(1, p.energy * 2);
// 引擎 v1.1 定位球（规格 polish-v1.md A1、A2）：扑出/封堵出底线 → 角球，边线附近抢断/受压解围出边线 → 界外球。
// A3：进球后至少等 GOAL_PAUSE tick 再开球，最多再等 KICKOFF_WAIT tick 让球员回到本方半场。
export const GOAL_PAUSE = 60;
export const KICKOFF_WAIT = 140;
// 引擎 v1.2（规格 injury-penalty-v1.md）：只在 Options.rules 打开时生效。
// PENALTY.boxFoul = 禁区内对抗犯规概率倍数；spot = 点球点离底线；wait = 清空禁区最多再等的 tick。
export const PENALTY = { boxFoul: 2, spot: 11, wait: 100, xg: 0.76, saveShare: 0.7 };
// INJURY.foul = 被犯规受伤概率；base = 非接触每次检查的基础概率（× (1.5 − 体能)）；penalty = 伤员属性下降；treat = 治疗停表 tick。
export const INJURY = { foul: 0.06, base: 0.00008, penalty: 20, treat: 50, every: 20 };
/** 游戏里所有比赛用的规则（玩家那场由比赛层/教练换人，后台比赛加 autoSub）。 */
export const GAME_RULES: Rules = { penalties: true, injuries: true, motion: true };
// 引擎 v1.3 跑位（规格 motion-v1.md）：只在 Options.rules.motion 打开时生效。
// focus = 阵型跟随平滑球点的速率（每 tick）；sticky = 换追球人要近出的米数；passerRest = 传球人多少 tick 内不追自己的传球；
// stand = 站定的距离；walk/jog = 非紧急跑位速度 = min(全速×0.67, walk + 距离×jog)。
export const MOTION = { focus: 0.06, sticky: 1.5, passerRest: 30, stand: 0.7, walk: 0.8, jog: 0.42 };
const BOX = { depth: 16.5, half: 20.16 };
export const SET_PIECE = { parryOut: 0.6, blockOut: 0.5, boxOut: 0.5, wideTouch: 0.45, tackleOut: 0.8, interceptOut: 0.7, passOut: 1, clearOut: 0.35, wing: 16 };

export class Simulation {
  readonly state: State;
  private readonly initial: Options;
  private readonly queue = new Map<number, Command[]>();
  private readonly log: Command[] = [];
  private readonly first = [-1, -1];
  private readonly second = [-1, -1];
  private readonly firstDistance = [0, 0];
  private readonly secondDistance = [0, 0];

  constructor(options: Options) {
    const { seed, minutes = 6, means = [65, 65], teams, rules } = options;
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 8) throw new RangeError('Invalid duration');
    const home = teams ? buildTeam(teams[0], 0) : generateTeam(seed, 0, means[0]);
    const away = teams ? buildTeam(teams[1], 1) : generateTeam(seed, 1, means[1]);
    this.initial = copy({ seed, minutes, means, ...(teams ? { teams } : {}), ...(rules ? { rules } : {}) });
    this.state = {
      seed, halfTicks: Math.floor(minutes * 600 + 0.5), tick: 0, clock: 0,
      rng: (seed ^ 0x78d478a9) >>> 0 || 1, phase: 'first', players: [...home, ...away],
      ball: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, availableAt: 0, flight: null },
      tactics: [
        { ...defaults(), ...(teams ? { formation: teams[0].formation } : {}) },
        { ...defaults(), ...(teams ? { formation: teams[1].formation } : {}) },
      ], bonuses: [{}, {}], modifiers: [[], []],
      score: [0, 0], totals: [totals(), totals()], events: [], restart: null,
      entry: null, gainTick: 0, controlTeam: null, opens: 0, nextDuel: 0,
    };
    if (rules) {
      this.state.rules = copy(rules);
      this.state.rng2 = (seed ^ 0x2545f491) >>> 0 || 1;
      if (rules.motion) {
        this.state.focus = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
        this.state.chaser = [-1, -1];
      }
    }
    this.state.opens = random(this.state) < 0.5 ? 0 : 1;
    this.kickoff(this.state.opens);
  }

  queueCommand(command: Command) {
    const { targetTick, team } = command;
    if (team !== 0 && team !== 1) throw new RangeError('Invalid team');
    if (!Number.isInteger(targetTick) || targetTick < this.state.tick || targetTick >= this.state.halfTicks * 2) {
      throw new RangeError('Invalid command tick');
    }
    const accepted = copy(command);
    const pending = this.queue.get(targetTick);
    if (pending) pending.push(accepted);
    else this.queue.set(targetTick, [accepted]);
    this.log.push(accepted);
  }

  getCommandLog(): Command[] { return copy(this.log); }
  getReplay() { return { options: copy(this.initial), commands: this.getCommandLog() }; }

  getSnapshot() {
    const { tick, clock, phase, score, players, ball, restart } = this.state;
    return {
      tick, clock, phase, score: [...score],
      players: players.filter(p => p.onPitch).map(({ id, number, team, role, x, y, energy, yellows }) =>
        ({ id, number, team, role, x, y, energy, yellows })),
      ball: { x: ball.x, y: ball.y, z: ball.z, owner: ball.owner },
      restart: restart?.kind ?? null,
    };
  }

  getStats() {
    const stats = this.state.totals;
    const control = stats[0].possessionTicks + stats[1].possessionTicks;
    return stats.map(t => ({
      ...t,
      possession: control ? t.possessionTicks * 100 / control : 50,
      passingAccuracy: t.passes ? t.completed * 100 / t.passes : 0,
      meanDefenderX: t.defenderSamples ? t.defenderX / t.defenderSamples : 0,
    }));
  }

  private emit(type: EventType, detail: Omit<MatchEvent, 'type' | 'tick' | 'clock'> = {}) {
    const { tick, clock } = this.state;
    this.state.events.push({ type, tick, clock, ...detail });
  }

  private rating(p: Player, key: Attribute) {
    const s = this.state;
    const counter = s.bonuses[p.team].counter;
    // counter：抢回球后 85 + 60·counter tick 内全队冲刺（pace/acceleration +15·counter）。
    const burst = counter && (key === 'pace' || key === 'acceleration') && s.controlTeam === p.team &&
      s.tick - s.gainTick < 85 + 60 * counter ? 15 * counter : 0;
    return clamp(p.attributes[key] + (s.bonuses[p.team][key] ?? 0) + burst - (p.injured ? INJURY.penalty : 0), 0, 99);
  }

  /** v1.2 第二随机数流：点球结果和伤病只用它，主随机数流在第一次点球/伤病前不受影响。 */
  private rand2() {
    const s = this.state;
    if (s.rng2 === undefined) return random(s);
    const source = { rng: s.rng2 };
    const value = random(source);
    s.rng2 = source.rng;
    return value;
  }

  /** p 是否在自己进攻方向的对方禁区里。 */
  private inBox(p: Player, team: Team = p.team) {
    const side = direction(team, this.state);
    return X - p.x * side < BOX.depth && Math.abs(p.y) < BOX.half;
  }

  /** 比赛中受伤（C 节）：标记、记事件；autoSub 时马上换下（每队最多 5 次）。 */
  private injure(p: Player) {
    const s = this.state;
    if (p.injured || !p.onPitch) return;
    p.injured = true;
    this.emit('injury', { team: p.team, player: p.id });
    if (!s.rules?.autoSub?.[p.team]) return;
    if (s.events.filter(e => e.type === 'substitution' && e.team === p.team).length >= 5) return;
    const keeper = p.role === 'GK';
    const value = (q: Player) => keeper ? q.attributes.goalkeeping
      : attributes.reduce((a, k) => a + (k === 'goalkeeping' ? 0 : q.attributes[k]), 0);
    let best: Player | undefined;
    for (const q of s.players) {
      if (q.team !== p.team || q.used || q.onPitch || q.sentOff || q.goalkeeper !== keeper) continue;
      if (!best || value(q) > value(best)) best = q;
    }
    if (best) this.apply({ type: 'substitute', team: p.team, targetTick: s.tick, outPlayerId: p.id, inPlayerId: best.id });
  }

  /** 非接触伤病（C1）：每 INJURY.every tick 轮到一次，受伤就停表、坠球给持球方。返回是否停了表。 */
  private strain(): boolean {
    const s = this.state;
    for (const p of s.players) {
      if (!p.onPitch || p.injured || (s.tick + p.id) % INJURY.every !== 0) continue;
      if (this.rand2() >= INJURY.base * (1.5 - p.energy)) continue;
      const team = s.controlTeam ?? opponent(p.team);
      this.injure(p);
      this.place('drop_ball', team, clamp(s.ball.x, -X, X), clamp(s.ball.y, -Y, Y), INJURY.treat);
      return true;
    }
    return false;
  }

  /** B1/B3：判点球，罚球人 = 场上非门将射门最高（同分号码小）。 */
  private awardPenalty(team: Team) {
    const s = this.state;
    let taker: Player | undefined;
    for (const q of s.players) {
      if (!q.onPitch || q.team !== team || q.role === 'GK' || q.injured) continue;
      if (!taker || q.attributes.shooting > taker.attributes.shooting ||
          (q.attributes.shooting === taker.attributes.shooting && q.number < taker.number)) taker = q;
    }
    this.place('penalty', team, direction(team, s) * (X - PENALTY.spot), 0, 40, taker?.id);
  }

  /** B4：除罚球人和防守门将外，所有人都出了禁区（或已超时）。 */
  private boxClear(at: number) {
    const s = this.state;
    const r = s.restart!;
    if (s.tick >= at + PENALTY.wait) return true;
    for (const q of s.players) {
      if (!q.onPitch || q.id === r.taker || (q.role === 'GK' && q.team !== r.team)) continue;
      if (this.inBox(q, r.team)) return false;
    }
    return true;
  }

  /** B5：罚点球，结果先用第二随机数流定好，球再按结果飞。 */
  private penaltyKick(p: Player) {
    const s = this.state;
    const side = direction(p.team, s);
    const gk = s.players.find(q => q.team !== p.team && q.onPitch && q.role === 'GK');
    const shooting = this.rating(p, 'shooting') * fatigue(p);
    const keeping = gk ? this.rating(gk, 'goalkeeping') * fatigue(gk) : 0;
    const chance = clamp(0.76 + (shooting - keeping) / 250, 0.6, 0.9);
    const u = this.rand2();
    const outcome = u < chance ? 'goal' : u < chance + (1 - chance) * PENALTY.saveShare ? 'save' : 'miss';
    s.totals[p.team].shots++;
    s.totals[p.team].xg += PENALTY.xg;
    this.emit('shot', { team: p.team, player: p.id, x: p.x, y: p.y, xg: PENALTY.xg, reason: 'penalty' });
    const sign = this.rand2() < 0.5 ? -1 : 1;
    let aim: number;
    let height: number;
    if (outcome === 'miss' && this.rand2() < 0.5) {
      aim = sign * (POST + 0.4 + this.rand2() * 1.2);
      height = 0.3 + this.rand2() * 1.2;
    } else if (outcome === 'miss') {
      aim = sign * this.rand2() * POST * 0.8;
      height = BAR + 0.5 + this.rand2() * 0.8;
    } else {
      aim = sign * (0.35 + this.rand2() * 0.5) * POST;
      height = 0.2 + this.rand2() * 1.4;
    }
    const speed = 22 + shooting * 0.06;
    const time = length(side * X - p.x, aim - p.y) / speed;
    this.kick(p, 'shot', side * X, aim, speed, (height - 0.12) / Math.max(DT, time) + GRAVITY * time / 2);
    s.ball.flight!.pen = outcome;
  }

  private bonus(team: Team, key: TacticEffect) {
    return this.state.bonuses[team][key] ?? 0;
  }

  private mentality(team: Team) {
    return clamp(this.state.tactics[team].mentality + this.bonus(team, 'mentality'), -3, 3);
  }

  private trigger(team: Team, kind: RestartKind) {
    const s = this.state;
    let changed = false;
    for (const m of s.modifiers[team]) if (m.armed && m.trigger!.includes(kind)) {
      m.armed = false;
      m.expires = s.tick + m.durationTicks;
      changed = true;
    }
    if (changed) this.refresh(team);
  }

  private press(team: Team) {
    const s = this.state;
    return clamp(level[s.tactics[team].pressing] + (s.bonuses[team].pressing ?? 0), 0, 2);
  }

  private refresh(team: Team) {
    const merged: Effects = {};
    for (const { effects, armed } of this.state.modifiers[team]) {
      if (armed) continue;
      for (const key of effectKeys) if (effects[key] !== undefined) {
        merged[key] = (merged[key] ?? 0) + effects[key]!;
      }
    }
    this.state.bonuses[team] = merged;
  }

  private apply(command: Command): boolean {
    const s = this.state;
    const { team } = command;
    const t = s.tactics[team];
    switch (command.type) {
      case 'setTactic':
        if (!Object.hasOwn(validTactic, command.field) ||
            !(validTactic[command.field] as readonly unknown[]).includes(command.value)) return false;
        Object.assign(t, { [command.field]: command.value });
        return true;
      case 'setFormation':
        if (!formations.includes(command.formation)) return false;
        t.formation = command.formation;
        for (const p of s.players) if (p.team === team && p.onPitch) p.role = shape[t.formation][p.slot].role;
        return true;
      case 'playerInstruction': {
        const p = s.players[command.playerId];
        if (!p?.onPitch || p.team !== team) return false;
        if (command.kind === null) {
          p.instruction = null;
          return true;
        }
        if (!instructions.includes(command.kind)) return false;
        const mark = command.targetPlayerId === undefined ? null : s.players[command.targetPlayerId];
        if (command.kind === 'man_mark' && (!mark?.onPitch || mark.team === team)) return false;
        p.instruction = { kind: command.kind, mark: mark?.id ?? null, x: p.x, y: p.y };
        return true;
      }
      case 'substitute': {
        const from = s.players[command.outPlayerId];
        const to = s.players[command.inPlayerId];
        if (!from?.onPitch || from.team !== team || !to || to.team !== team || to.used ||
            to.onPitch || to.sentOff || (from.role === 'GK' && !to.goalkeeper)) return false;
        this.leave(from);
        Object.assign(to, {
          slot: from.slot, role: from.role, x: from.x, y: from.y, tx: from.x, ty: from.y,
          vx: 0, vy: 0, onPitch: true, used: true, instruction: null,
        });
        this.emit('substitution', { team, player: from.id, other: to.id });
        return true;
      }
      case 'addModifier': {
        const m = command.modifier;
        if (!m || typeof m.id !== 'string' || !m.id || !Number.isSafeInteger(m.durationTicks) ||
            m.durationTicks <= 0 || m.durationTicks > Number.MAX_SAFE_INTEGER - s.tick || !m.effects ||
            Object.keys(m.effects).some(key => !effectKeys.includes(key as typeof effectKeys[number])) ||
            effectKeys.some(key => m.effects[key] !== undefined &&
              (!Number.isFinite(m.effects[key]) || Math.abs(m.effects[key]!) > 99)) ||
            (m.trigger !== undefined && (!Array.isArray(m.trigger) || !m.trigger.length ||
              m.trigger.some(kind => !restartKinds.includes(kind))))) return false;
        const effects: Effects = {};
        for (const key of effectKeys) if (m.effects[key] !== undefined) effects[key] = m.effects[key];
        s.modifiers[team] = s.modifiers[team].filter(active => active.id !== m.id);
        s.modifiers[team].push(m.trigger
          ? { id: m.id, durationTicks: m.durationTicks, effects, trigger: [...m.trigger], expires: -1, armed: true }
          : { id: m.id, durationTicks: m.durationTicks, effects, expires: s.tick + m.durationTicks });
        this.refresh(team);
        return true;
      }
    }
  }

  private leave(p: Player) {
    const s = this.state;
    p.onPitch = false;
    p.instruction = null;
    for (const q of s.players) if (q.instruction?.mark === p.id) q.instruction = null;
    if (s.ball.owner === p.id) {
      s.ball.owner = -1;
      s.ball.availableAt = s.tick + 1;
      s.entry = null;
    }
  }

  private place(kind: RestartKind, team: Team, x: number, y: number, delay: number, taker?: number) {
    const s = this.state;
    this.finishPass(-1);
    Object.assign(s.ball, { x, y, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, availableAt: 0, flight: null });
    const stall = kind === 'kickoff' ? 0 : this.bonus(team, 'stall');
    s.restart = { kind, team, x, y, at: s.tick + (stall ? delay + Math.floor(40 * stall) : delay),
      ...(taker === undefined ? {} : { taker }) };
    s.controlTeam = null;
    s.entry = null;
    this.emit(kind, { team, x, y, ...(taker === undefined ? {} : { player: taker }) });
  }

  private kickoff(team: Team) {
    const s = this.state;
    if (s.focus) for (const f of s.focus) f.x = f.y = 0;
    let taker: Player | undefined;
    let best = Infinity;
    for (const p of s.players) {
      if (!p.onPitch) continue;
      const anchor = shape[s.tactics[p.team].formation][p.slot];
      const side = direction(p.team, s);
      p.x = Math.min(-1.5, anchor.x) * side;
      p.y = anchor.y * side;
      p.tx = p.x;
      p.ty = p.y;
      p.vx = 0;
      p.vy = 0;
      if (p.team !== team || p.role === 'GK') continue;
      const d = square(anchor.x, anchor.y);
      if (d < best) { best = d; taker = p; }
    }
    if (taker) {
      taker.x = -0.4 * direction(team, s);
      taker.y = 0;
      taker.tx = taker.x;
      taker.ty = 0;
    }
    this.place('kickoff', team, 0, 0, 13);
  }

  /** A3：所有人都在本方半场，或已经等够 KICKOFF_WAIT。 */
  private settled(at: number) {
    const s = this.state;
    if (s.tick >= at + KICKOFF_WAIT) return true;
    const taker = this.first[s.restart!.team];
    for (const q of s.players) if (q.onPitch && q.id !== taker && q.x * direction(q.team, s) > 0) return false;
    return true;
  }

  private ranks() {
    const s = this.state;
    const owner = s.players[s.ball.owner];
    this.firstDistance.fill(Infinity);
    this.secondDistance.fill(Infinity);
    this.first.fill(-1);
    this.second.fill(-1);
    for (const p of s.players) {
      if (!p.onPitch || p.id === owner?.id || (p.role === 'GK' && owner)) continue;
      const { team } = p;
      const d = square(p.x - s.ball.x, p.y - s.ball.y);
      if (d < this.firstDistance[team]) {
        this.secondDistance[team] = this.firstDistance[team];
        this.second[team] = this.first[team];
        this.firstDistance[team] = d;
        this.first[team] = p.id;
      } else if (d < this.secondDistance[team]) {
        this.secondDistance[team] = d;
        this.second[team] = p.id;
      }
    }
    if (!s.chaser) return;
    // v1.3：追球人不来回换——原追球人只要不比最近的人远出 sticky 米就继续追。
    for (const team of [0, 1] as const) {
      const prev = s.players[s.chaser[team]];
      if (prev && prev.onPitch && prev.id !== this.first[team] && prev.id !== owner?.id && !(prev.role === 'GK' && owner)) {
        const d = square(prev.x - s.ball.x, prev.y - s.ball.y);
        if (Math.sqrt(d) < Math.sqrt(this.firstDistance[team]) + MOTION.sticky) {
          this.second[team] = this.first[team];
          this.secondDistance[team] = this.firstDistance[team];
          this.first[team] = prev.id;
          this.firstDistance[team] = d;
        }
      }
      s.chaser[team] = this.first[team];
    }
  }

  /** v1.3：每人不同的「懒得挪」距离（站位越好越小，约 1.5–4 米；另按号码错开，确定性）。 */
  private zone(p: Player) { return 1.2 + (99 - this.rating(p, 'positioning')) * 0.04 + ((p.id * 7 + p.number * 3) % 5) * 0.25; }

  /** v1.3：本队传球在飞、接球人能接到时，其他队友（特别是传球人自己）不去追这脚球。 */
  private leaveToReceiver(p: Player) {
    const s = this.state;
    const f = s.ball.flight;
    if (!s.rules?.motion || f?.kind !== 'pass' || f.to < 0 || f.to === p.id) return false;
    const r = s.players[f.to];
    if (!r.onPitch || r.team !== p.team) return false;
    if (f.from === p.id && s.tick - f.at < MOTION.passerRest) return true;
    const mine = length(p.x - s.ball.x, p.y - s.ball.y);
    const theirs = length(r.x - s.ball.x, r.y - s.ball.y);
    return theirs < mine * 1.5 + 3;
  }

  private target(p: Player, pressing: number) {
    const s = this.state;
    const b = s.ball;
    const owner = s.players[b.owner];
    const team = p.team;
    const t = s.tactics[team];
    const d = direction(team, s);
    const bx = b.x * d;
    const own = s.controlTeam === team;
    const anchor = shape[t.formation][p.slot];
    const bonus = (key: TacticEffect) => this.bonus(team, key);
    // v1.3：阵型位置按平滑球点算（fx/fy），追球、逼抢、门将仍看真实球。
    const focus = s.focus?.[team];
    const fx = focus ? focus.x * d : bx;
    const fy = focus ? focus.y : b.y;
    let x = (anchor.x + fx * (p.role === 'DF' ? 0.32 : 0.47) + this.mentality(team) * 2) * d;
    let y = anchor.y * d * ((t.width === 'wide' ? 1.19 : t.width === 'narrow' ? 0.74 : 1) + bonus('width'))
      * (own ? 1 : 0.84) + fy * 0.27;

    if (p.role === 'GK') {
      x = (-49 + clamp((bx + X) / 24, 0, 2.5) + 4 * bonus('keeper')) * d;
      y = clamp(b.y * 3.5 / Math.max(6, bx + X), -4.8, 4.8);
    } else if (p.role === 'DF') {
      x += ((level[t.defensiveLine] - 1) * 7 + bonus('line')) * d;
    } else if (own && (p.role === 'FW' || p.role === 'AM')) {
      x += clamp(7 + fx * 0.24 + (t.style === 'possession' ? 0 : 4), 1, 23) * d;
    }
    if (p.role === 'DM' && bonus('line')) x += bonus('line') * 0.5 * d;
    if (own) {
      const fullbacks = bonus('fullbacks');
      const falseNine = bonus('falseNine');
      const halfSpace = bonus('halfSpace');
      if (fullbacks && p.role === 'DF' && Math.abs(anchor.y) >= 14) x += 14 * fullbacks * d;
      if (falseNine && p.role === 'FW' && bx < 0) x -= 10 * falseNine * d;
      if (halfSpace && (p.role === 'MF' || p.role === 'AM' || p.role === 'DM')) {
        x += 6 * halfSpace * d;
        y += ((anchor.y * d >= 0 ? 13 : -13) - y) * 0.5 * clamp(halfSpace, 0, 1);
      }
    }

    const kickoff = s.restart?.kind === 'kickoff';
    const pen = s.restart?.kind === 'penalty' ? s.restart : null;
    let shaped = false; // v1.3：只是守阵型位置（不是追球、逼抢、定位球、盯人）
    if (pen) {
      // B4：罚球人站到球后，防守门将站门线，其余人退到禁区外。
      const att = direction(pen.team, s);
      if (p.id === pen.taker) {
        x = b.x - 1.2 * att;
        y = b.y;
      } else if (p.role === 'GK' && team !== pen.team) {
        x = (X - 0.3) * att;
        y = 0;
      } else if (x * att > X - BOX.depth - 2.5) x = (X - BOX.depth - 2.5) * att;
    } else if (kickoff && !(s.restart!.team === team && this.first[team] === p.id)) {
      // A3：开球前所有人回到开球站位（本方半场）。
      x = Math.min(-1.5, anchor.x) * d;
      y = anchor.y * d;
    } else if (s.restart) {
      if (s.restart.team === team && this.first[team] === p.id) {
        x = b.x;
        y = b.y;
      } else if (s.restart.team !== team && square(p.x - b.x, p.y - b.y) < 49) {
        x = b.x - 8 * d;
        y = p.y + (p.y < b.y ? -2 : 2);
      } else shaped = true;
    } else if (owner === p) {
      x = s.entry ? b.x : 45 * d;
      y = s.entry ? b.y : p.y * (t.style === 'possession' ? 0.88 : 0.66) * (1 + 0.5 * bonus('wide'));
    } else if (!owner && (this.first[team] === p.id || b.flight?.to === p.id) &&
        (p.role !== 'GK' || bx < -34) && !this.leaveToReceiver(p)) {
      const aimed = b.flight?.to === p.id;
      const look = aimed ? 0 : 0.17;
      x = aimed ? b.flight!.x : b.x + b.vx * look;
      y = aimed ? b.flight!.y : b.y + b.vy * look;
      const v2 = square(b.vx, b.vy);
      if (aimed && s.rules?.motion && b.z < 1 && v2 > 0) {
        // v1.3：接球人迎着球路走到最近的一点去接，不死守传球落点。
        const stop = Math.sqrt(v2) / FRICTION;
        const t = clamp(((p.x - b.x) * b.vx + (p.y - b.y) * b.vy) / v2, 0, stop);
        const travel = (1 - t / (2 * stop));
        x = b.x + b.vx * t * travel;
        y = b.y + b.vy * t * travel;
      }
    } else if (!own && p.role !== 'GK') {
      if (owner && (this.first[team] === p.id || (pressing >= 1.75 && this.second[team] === p.id)) &&
          (bx < -10 + 34 * pressing || square(p.x - b.x, p.y - b.y) < 36)) {
        x = b.x + owner.vx * 0.22;
        y = b.y + owner.vy * 0.22;
      } else if (p.role === 'DF') {
        shaped = true;
        const mark = s.players[opponent(team) * 18 + 8 + p.slot % 3];
        if (mark.onPitch && square(mark.x - x, mark.y - y) < 324) {
          x = x * 0.68 + (mark.x - d * 2) * 0.32;
          y = y * 0.68 + mark.y * 0.32;
        }
      } else shaped = true;
    } else shaped = true;

    const i = p.instruction;
    if (i && owner !== p && !kickoff && !pen && !(s.restart && s.restart.team === team && this.first[team] === p.id)) {
      if (i.kind === 'hold_position') {
        x = i.x;
        y = i.y;
      } else if (i.kind === 'man_mark' && i.mark !== null) {
        shaped = false;
        const mark = s.players[i.mark];
        x = mark.x - d * 1.7;
        y = mark.y;
      } else {
        x += (i.kind === 'forward_run' ? 16 : -13) * d;
      }
    }
    if (shaped && p.role !== 'GK' && s.rules?.motion && square(x - p.tx, y - p.ty) < this.zone(p) ** 2 &&
        square(p.tx - p.x, p.ty - p.y) < 100) {
      // v1.3：阵型位置只挪了一点（2–4 米，人人不同）就不改目标，免得全队跟着球同步画圈。
      return;
    }
    p.tx = clamp(x, -X, X);
    p.ty = clamp(y, -Y, Y);
  }

  private move(p: Player, pressing: number, side: number) {
    const s = this.state;
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const dist = length(dx, dy);
    const close = p.id === this.first[p.team] || p.id === this.second[p.team];
    const motion = !!s.rules?.motion;
    // v1.3：第二近的人只有真的在追/逼抢球时才算紧急，守位置的人按距离走、慢跑或跑。
    const chasing = !motion || square(p.tx - s.ball.x, p.ty - s.ball.y) < 16;
    const urgent = (p.id === s.ball.owner || p.id === s.ball.flight?.to || s.restart?.kind === 'kickoff' ||
      s.restart?.kind === 'penalty' ||
      (close && chasing && (s.controlTeam !== p.team || s.ball.owner < 0)));
    const loose = this.bonus(p.team, 'secondBall');
    const speed = (3.8 + this.rating(p, 'pace') * 0.062) * fatigue(p) *
      (urgent ? 0.86 + pressing * 0.07 : 0.67) * (loose && close && s.ball.owner < 0 ? 1 + 0.06 * loose : 1);
    const desired = !motion || urgent ? Math.min(speed, dist * 2.8)
      : dist < MOTION.stand ? 0 : Math.min(speed, dist * 2.8, (MOTION.walk + dist * MOTION.jog) * speed / 6);
    const ratio = dist > 0 ? desired / dist : 0;
    const ax = dx * ratio - p.vx;
    const ay = dy * ratio - p.vy;
    const difference = length(ax, ay);
    const limit = (4 + this.rating(p, 'acceleration') * 0.096) * DT;
    const scale = difference > limit ? limit / difference : 1;
    p.vx += ax * scale;
    p.vy += ay * scale;
    const x = clamp(p.x + p.vx * DT, -X - 1, X + 1);
    const y = clamp(p.y + p.vy * DT, -Y - 1, Y + 1);
    const traveled = length(x - p.x, y - p.y);
    p.x = x;
    p.y = y;
    const stats = s.totals[p.team];
    const fuel = (traveled * (0.00028 + desired / speed * 0.00013) + DT * pressing * 0.00030)
      * (1.25 - this.rating(p, 'stamina') * 0.005) * (1 + this.bonus(p.team, 'drain'));
    const used = Math.min(p.energy, fuel);
    p.energy -= used;
    stats.energyUsed += used;
    stats.distance += traveled;
    if (p.role === 'DF') {
      stats.defenderX += p.x * side;
      stats.defenderSamples++;
    }
  }

  private take(p: Player, delay = 4) {
    const s = this.state;
    this.finishPass(p.id);
    if (s.controlTeam !== p.team) s.gainTick = s.tick;
    s.controlTeam = p.team;
    s.ball.owner = p.id;
    s.ball.last = p.id;
    s.ball.flight = null;
    s.ball.z = s.ball.vx = s.ball.vy = s.ball.vz = 0;
    s.ball.availableAt = s.tick + delay;
    s.nextDuel = Math.max(s.nextDuel, s.tick + 4);
  }

  private finishPass(receiver: number, reason?: string) {
    const s = this.state;
    const f = s.ball.flight;
    if (f?.kind !== 'pass') return;
    const from = s.players[f.from];
    const success = receiver >= 0 && receiver !== from.id && s.players[receiver].team === from.team;
    if (success) s.totals[from.team].completed++;
    this.emit('pass', { team: from.team, player: from.id, other: receiver >= 0 ? receiver : f.to, success, reason });
    s.ball.flight = null;
  }

  // judged=false 时是传球人的预判：看不到对方越位陷阱（trap）的突然上提。
  private offside(p: Player, q: Player, judged = true) {
    const s = this.state;
    const side = direction(p.team, s);
    const x = q.x * side;
    if (x <= 0 || x <= s.ball.x * side || s.entry === 'goal_kick' || s.entry === 'throw_in' || s.entry === 'corner') {
      return false;
    }
    const beatTrap = this.bonus(p.team, 'beatTrap');
    const level = x - beatTrap;
    const trap = judged || beatTrap > 0 ? this.bonus(opponent(p.team), 'trap') : 0;
    let ahead = 0;
    for (const defender of s.players) {
      if (defender.onPitch && defender.team !== p.team && defender.x * side - trap >= level) ahead++;
    }
    return ahead < 2;
  }

  private lane(p: Player, x: number, y: number, width: number) {
    const dx = x - p.x;
    const dy = y - p.y;
    const divisor = square(dx, dy);
    let risk = 0;
    if (divisor === 0) return risk;
    for (const q of this.state.players) {
      if (!q.onPitch || q.team === p.team || q.role === 'GK') continue;
      const weight = ((q.x - p.x) * dx + (q.y - p.y) * dy) / divisor;
      if (weight <= 0.025 || weight >= 0.98) continue;
      const lateral = square(q.x - p.x - dx * weight, q.y - p.y - dy * weight);
      if (lateral < width * width) risk += (1 - lateral / (width * width)) * (0.6 + q.attributes.defending / 150);
    }
    return risk;
  }

  private kick(p: Player, kind: 'pass' | 'shot' | 'clear', x: number, y: number,
               speed: number, lift: number, to = -1) {
    const s = this.state;
    const b = s.ball;
    const dx = x - p.x;
    const dy = y - p.y;
    const dist = length(dx, dy) || 1;
    Object.assign(b, {
      x: p.x, y: p.y, z: 0.12, vx: dx * speed / dist, vy: dy * speed / dist,
      vz: lift, owner: -1, last: p.id, availableAt: s.tick + 4,
      flight: { kind, from: p.id, to, at: s.tick, x, y, checked: false, ...(s.entry && s.entry !== 'kickoff' ? { set: true as const } : {}) },
    });
    s.entry = null;
  }

  private decide(p: Player) {
    const s = this.state;
    const t = s.tactics[p.team];
    const side = direction(p.team, s);
    const x = p.x * side;
    const px = X - x;
    const distance = length(px, p.y);
    const shooting = this.rating(p, 'shooting') * fatigue(p);
    const passing = this.rating(p, 'passing') * fatigue(p);
    const noise = (100 - this.rating(p, 'vision')) * 0.0020;
    const pressure = this.firstDistance[opponent(p.team)];
    const blockers = x > 15 ? this.lane(p, side * X, 0, 2.3) : 0;
    const angle = clamp(px / Math.max(1, distance), 0.12, 1);
    const quality = clamp((1 - distance / 47) * angle / (1 + blockers * 0.29), 0, 1);
    const xg = clamp(quality * (0.10 + shooting * 0.0030), 0.015, 0.72);
    const perturb = () => (random(s) - 0.5) * noise;
    const restart = s.entry !== null;
    const bonus = (key: TacticEffect) => this.bonus(p.team, key);
    const mentality = this.mentality(p.team);
    const counter = t.style === 'counter' && s.tick - s.gainTick < 85;
    const counterBonus = bonus('counter');
    const breakaway = counterBonus > 0 && s.tick - s.gainTick < 85 + 60 * counterBonus;
    const passLength = bonus('passLength');
    const wide = bonus('wide');
    const setPlay = bonus('setPlay');
    const setPiece = setPlay > 0 && (s.entry === 'corner' || s.entry === 'free_kick' || s.entry === 'indirect_free_kick');
    const cross = Math.abs(p.y) > 14 ? bonus('cross') : 0;
    const safe = bonus('safe');
    let choice: 'carry' | 'pass' | 'shot' | 'clear' = 'carry';
    let best = restart ? -Infinity :
      0.43 + this.rating(p, 'dribbling') * 0.0012 + Math.min(64, pressure) * 0.0018
      - Math.max(0, x - 28) * 0.010 + (t.style === 'possession' ? 0.055 : 0) + perturb() + 0.08 * bonus('stall')
      + (breakaway ? 0.12 * counterBonus : 0);
    let receiver: Player | undefined;
    let tx = 0;
    let ty = 0;

    for (const q of s.players) {
      if (!q.onPitch || q.team !== p.team || q.id === p.id) continue;
      const qx = clamp(q.x + q.vx * 0.65, -X + 1, X - 1);
      const qy = clamp(q.y + q.vy * 0.65, -Y + 1, Y - 1);
      const dist = length(qx - p.x, qy - p.y);
      const advance = (qx - p.x) * side;
      const risk = this.lane(p, qx, qy, dist > 24 ? 1.9 : 2.5);
      const chance = clamp(0.64 + passing * 0.0041 - dist * 0.004 - risk * 0.15, 0.06, 0.99);
      let style = t.style === 'possession' ? (21 - dist) * 0.0044 :
        t.style === 'direct' ? dist * 0.0032 + advance * 0.002 : counter ? advance * 0.0038 : 0;
      if (passLength) style += passLength * (dist - 15) * 0.004;
      if (wide && Math.abs(qy) > 18) style += 0.06 * wide;
      if (setPiece && qx * side > 36) style += 0.15 * setPlay;
      if (cross && qx * side > 36 && Math.abs(qy) < 20) style += 0.22 * cross;
      if (safe) style -= safe * (risk * 0.2 + Math.max(0, dist - 20) * 0.004);
      const score = chance * 0.51 + clamp(advance, -24, 30) * 0.009
        + style + mentality * advance * 0.0006 + (pressure < 12 ? 0.12 : 0)
        - (dist < 3 ? 0.24 : 0) - (q.role === 'GK' ? 0.17 : 0)
        - (this.offside(p, q, false) ? 0.36 : 0) + perturb();
      if (score > best) { best = score; choice = 'pass'; receiver = q; tx = qx; ty = qy; }
    }

    const directFreeKick = setPlay > 0 && s.entry === 'free_kick' && distance < 30;
    if ((!restart || directFreeKick) && p.role !== 'GK') {
      const longShot = bonus('longShot');
      // setPlay 只在本队定位球开出后的 10 秒内有值：这段时间更愿意起脚（v1.1，有了角球后才需要）。
      const score = -0.12 + xg * 2.8 + x * 0.009 + mentality * 0.015 + perturb()
        + 0.10 * longShot + (directFreeKick ? 0.10 * setPlay : 0) + (breakaway ? 0.05 * counterBonus : 0) + 0.3 * setPlay;
      if (score > best && distance < 39 + 8 * longShot + 6 * setPlay) { best = score; choice = 'shot'; }
    }
    if (!restart && x < -22 && pressure < 25) {
      const score = 0.42 + (p.role === 'GK' ? 0.18 : 0) + (t.style === 'direct' ? 0.16 : 0)
        - pressure * 0.009 + perturb();
      if (score > best) choice = 'clear';
    }

    if (choice === 'pass' && receiver) {
      s.totals[p.team].passes++;
      if (this.offside(p, receiver)) {
        this.emit('pass', { team: p.team, player: p.id, other: receiver.id, success: false, reason: 'offside' });
        this.emit('offside', { team: p.team, player: receiver.id, other: p.id, x: receiver.x, y: receiver.y });
        this.place('indirect_free_kick', opponent(p.team), receiver.x, receiver.y, 14);
        return;
      }
      const dist = length(tx - p.x, ty - p.y);
      const error = (1 - passing / 108) * (0.8 + dist * 0.075) * (pressure < 10 ? 1.5 : 1);
      const aimX = clamp(tx + (random(s) * 2 - 1) * error, -X + 0.3, X - 0.3);
      let aimY = ty + (random(s) * 2 - 1) * error;
      // A2：往边路的长传有一定概率传大出边线（传球越差越容易）。
      if (dist > 24 && Math.abs(ty) > SET_PIECE.wing && random(s) < SET_PIECE.passOut * (1 - passing / 100)) {
        aimY = (ty > 0 ? 1 : -1) * (Y + 2 + random(s) * 4);
      }
      const speed = clamp(Math.sqrt(2 * FRICTION * dist + 27) + passing * 0.035, 8, 24);
      this.kick(p, 'pass', aimX, aimY, speed, dist > 24 ? Math.min(6.6, dist * 0.13) : 0, receiver.id);
    } else if (choice === 'shot') {
      s.totals[p.team].shots++;
      s.totals[p.team].xg += xg;
      this.emit('shot', { team: p.team, player: p.id, x: p.x, y: p.y, xg });
      const accuracy = clamp(0.18 + quality * 0.25 + shooting * 0.0034, 0.17, 0.91);
      const aimed = random(s) < accuracy;
      const sign = random(s) < 0.5 ? -1 : 1;
      const aim = sign * (aimed ? (0.30 + random(s) * 0.66) * POST : POST + 0.2 + random(s) * 7);
      const speed = 20 + shooting * 0.11 + random(s) * 3;
      const time = length(side * X - p.x, aim - p.y) / speed;
      const height = 0.30 + random(s) * 1.70;
      this.kick(p, 'shot', side * X, aim, speed, (height - 0.12) / Math.max(DT, time) + GRAVITY * time / 2);
    } else if (choice === 'clear') {
      if (random(s) < SET_PIECE.clearOut) {
        const sy = p.y >= 0 ? 1 : -1;
        this.kick(p, 'clear', clamp(p.x + side * (15 + random(s) * 20), -X + 1, X - 1), sy * (Y + 3), 20 + passing * 0.06, 5);
      } else this.kick(p, 'clear', X * side, (random(s) - 0.5) * 66, 22 + passing * 0.078, 7);
    }
  }

  /** A1：把球弹向底线上门柱外 min–max 米的一点（xy 直线，越线点一定在门柱外），最后触球 = p。 */
  private deflectOut(p: Player, side: number, min: number, max: number) {
    const s = this.state;
    const b = s.ball;
    const sign = b.y > 0 ? 1 : b.y < 0 ? -1 : random(s) < 0.5 ? -1 : 1;
    const ty = sign * (POST + min + random(s) * (max - min));
    const dx = side * X - b.x;
    const dy = ty - b.y;
    const dist = length(dx, dy) || 1;
    const speed = clamp(Math.sqrt(2 * FRICTION * dist) + 4, 7, 16);
    Object.assign(b, { vx: dx * speed / dist, vy: dy * speed / dist, vz: 2, owner: -1, last: p.id,
      availableAt: s.tick + 8, flight: null });
  }

  /** A2：边线附近抢断把球捅出边线，最后触球 = 抢断人 q。 */
  private pokeOut(q: Player, p: Player) {
    const s = this.state;
    const b = s.ball;
    const y = clamp(p.y, -Y, Y);
    const vy = Math.sqrt(2 * FRICTION * (Y - Math.abs(y))) + 2 + random(s) * 2;
    Object.assign(b, { x: clamp(p.x, -X, X), y, z: 0, vx: (random(s) - 0.5) * 4,
      vy: (y > 0 ? 1 : -1) * vy, vz: 0, owner: -1, last: q.id, availableAt: s.tick + 8, flight: null });
    s.entry = null;
    s.nextDuel = Math.max(s.nextDuel, s.tick + 4);
  }

  private duel() {
    const s = this.state;
    const p = s.players[s.ball.owner];
    if (!p || s.entry || s.tick < s.nextDuel) return;
    const q = s.players[this.first[opponent(p.team)]];
    if (!q) return;
    const press = this.press(q.team);
    const front = q.x * direction(q.team, s) > 0;
    const reach = 0.97 + press * 0.25 + this.rating(q, 'defending') * 0.0045;
    if ((front && press < 0.5 && square(p.x - q.x, p.y - q.y) > 0.75) ||
        square(p.x - q.x, p.y - q.y) > reach * reach) return;
    s.nextDuel = s.tick + 16;
    const balance = (this.rating(q, 'tackling') * 0.73 + this.rating(q, 'strength') * 0.27) * fatigue(q)
      - (this.rating(p, 'dribbling') * 0.73 + this.rating(p, 'strength') * 0.27) * fatigue(p);
    const penalty = !!s.rules?.penalties && this.inBox(p);
    if (random(s) < clamp(0.086 - balance * 0.0015 + press * 0.011, 0.025, 0.22) * (penalty ? PENALTY.boxFoul : 1)) {
      s.totals[q.team].fouls++;
      this.emit('foul', { team: q.team, player: q.id, other: p.id, x: p.x, y: p.y });
      if (random(s) < 0.17) {
        q.yellows++;
        this.emit('yellow', { team: q.team, player: q.id });
        if (q.yellows === 2) {
          q.sentOff = true;
          this.leave(q);
          this.emit('red', { team: q.team, player: q.id });
        }
      }
      const hurt = !!s.rules?.injuries && !p.injured && this.rand2() < INJURY.foul;
      if (hurt) this.injure(p);
      if (penalty) this.awardPenalty(p.team);
      else this.place('free_kick', p.team, clamp(p.x, -X, X), clamp(p.y, -Y, Y), hurt ? 15 + INJURY.treat : 15);
    } else if (random(s) < clamp(0.49 + balance * 0.013 + press * 0.048, 0.08, 0.93)) {
      const t = s.totals[q.team];
      t.tackles++;
      if (front) t.attackingHalfTackles++;
      if (Math.abs(p.y) > SET_PIECE.wing && random(s) < SET_PIECE.tackleOut) this.pokeOut(q, p);
      else this.take(q, 7);
    }
  }

  private keeper() {
    const s = this.state;
    const b = s.ball;
    const f = b.flight;
    if (f?.kind !== 'shot' || f.checked) return;
    const shooter = s.players[f.from];
    const side = direction(shooter.team, s);
    if (b.x * side < 47.4 || b.x * side >= X || b.vx * side <= 0) return;
    f.checked = true;
    if (f.pen) {
      // B5：点球结果已定，只有「扑出」要在这里处理。
      const gk = f.pen === 'save' ? s.players.find(p => p.team !== shooter.team && p.onPitch && p.role === 'GK') : undefined;
      if (!gk) return;
      s.totals[shooter.team].onTarget++;
      this.saved(gk, shooter, side, this.rand2() < 0.4);
      return;
    }
    const eta = (side * X - b.x) / b.vx;
    const crossing = b.y + b.vy * eta;
    const height = b.z + b.vz * eta - GRAVITY * eta * eta / 2;
    if (Math.abs(crossing) >= POST || height >= BAR) return;
    const team = opponent(shooter.team);
    const gk = s.players.find(p => p.team === team && p.onPitch && p.role === 'GK');
    if (!gk) return;
    const gap = Math.abs(gk.y - crossing) + Math.abs(49.1 - gk.x * side) * 0.23;
    const power = length(b.vx, b.vy);
    const rating = this.rating(gk, 'goalkeeping') * fatigue(gk);
    const chance = clamp(1.13 + rating * 0.008 - gap * 0.137 - height * 0.075 - power * 0.012
      + 0.12 * this.bonus(team, 'keeper'), 0.08, 0.97);
    if (random(s) >= chance) return;
    s.totals[shooter.team].onTarget++;
    this.saved(gk, shooter, side, random(s) < clamp(0.40 + rating * 0.005 - gap * 0.047, 0.17, 0.92));
  }

  private saved(gk: Player, shooter: Player, side: number, caught: boolean) {
    const s = this.state;
    const b = s.ball;
    this.emit('save', { team: gk.team, player: gk.id, other: shooter.id, success: caught, x: b.x, y: b.y });
    if (caught) this.take(gk, 13);
    else if (random(s) < SET_PIECE.parryOut) this.deflectOut(gk, side, 1.5, 6);
    else {
      b.flight = null;
      b.last = gk.id;
      b.vx = -side * (5 + random(s) * 8);
      b.vy = (random(s) - 0.5) * 14;
      b.vz = 1.7;
      b.availableAt = s.tick + 8;
    }
  }

  private boundary(prevX: number, prevY: number, prevZ: number) {
    const s = this.state;
    const b = s.ball;
    const ex = b.x < 0 ? -X : X;
    const ey = b.y < 0 ? -Y : Y;
    const tx = Math.abs(b.x) > X ? (ex - prevX) / (b.x - prevX) : Infinity;
    const ty = Math.abs(b.y) > Y ? (ey - prevY) / (b.y - prevY) : Infinity;
    if (tx === Infinity && ty === Infinity) return false;
    const last = s.players[b.last]?.team ?? s.opens;
    if (tx <= ty) {
      const y = prevY + tx * (b.y - prevY);
      const z = prevZ + tx * (b.z - prevZ);
      const attack: Team = direction(0, s) * ex > 0 ? 0 : 1;
      const defense = opponent(attack);
      if (Math.abs(y) < POST && z < BAR) {
        s.score[attack]++;
        const scorer = b.last;
        if (b.flight?.kind === 'shot' && last === attack) s.totals[attack].onTarget++;
        this.emit('goal', { team: attack, player: scorer, x: ex, y, ...(b.flight?.pen ? { reason: 'penalty' } : {}) });
        // A3：不再瞬移，球回中圈，所有人走回开球站位，至少 3 秒后开球。
        this.place('kickoff', defense, 0, 0, GOAL_PAUSE);
      } else if (last === defense || (b.flight?.kind === 'shot' && !b.flight.pen && random(s) < SET_PIECE.wideTouch)) {
        // 射偏的球有一部分算擦到防守球员（A1）。
        this.emit('out', { team: attack, x: ex, y, restart: 'corner' });
        this.place('corner', attack, ex, y < 0 ? -Y : Y, 16);
      } else {
        this.emit('out', { team: defense, x: ex, y, restart: 'goal_kick' });
        this.place('goal_kick', defense, ex > 0 ? X - 5.5 : -X + 5.5, clamp(y, -6, 6), 18);
      }
    } else {
      const x = prevX + ty * (b.x - prevX);
      const team = opponent(last);
      this.emit('out', { team, x, y: ey, restart: 'throw_in' });
      this.place('throw_in', team, clamp(x, -X, X), ey, 14);
    }
    return true;
  }

  private integrate() {
    const s = this.state;
    const b = s.ball;
    const { x, y, z } = b;
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    if (b.z > 0 || b.vz > 0) {
      b.z += (b.vz - GRAVITY * DT / 2) * DT;
      b.vz -= GRAVITY * DT;
      if (b.z < 0) {
        b.z = 0;
        b.vz = b.vz < -1.3 ? -b.vz * 0.39 : 0;
        b.vx *= 0.83;
        b.vy *= 0.83;
      }
    } else {
      const speed = length(b.vx, b.vy);
      const factor = speed > 0 ? Math.max(0, 1 - FRICTION * DT / speed) : 0;
      b.vx *= factor;
      b.vy *= factor;
    }
    this.keeper();
    if (b.owner >= 0 || this.boundary(x, y, z) || s.tick < b.availableAt || b.z > 2.3) return;
    const f = b.flight;
    const shot = f?.kind === 'shot';
    let best = Infinity;
    let receiver: Player | undefined;
    const speed = length(b.vx, b.vy);
    for (const p of s.players) {
      if (!p.onPitch || (f?.from === p.id && s.tick - f.at < 18)) continue;
      const intended = f?.to === p.id;
      const hands = p.role === 'GK' && p.x * direction(p.team, s) < -36 && Math.abs(p.y) < 20;
      if (b.z > (hands ? 2.3 : 1.33) || (shot && (p.role === 'GK' || p.team === s.players[f.from].team))) continue;
      const radius = shot ? 0.75 : (intended ? 1.20 : 0.78 + 0.3 * this.bonus(p.team, 'secondBall'))
        + p.attributes.positioning * 0.004 + (hands ? 0.22 + 0.3 * this.bonus(p.team, 'keeper') : 0);
      const dist = square(p.x - b.x, p.y - b.y);
      if (dist < best && dist < radius * radius) { best = dist; receiver = p; }
    }
    if (receiver) {
      const side = shot ? direction(s.players[f!.from].team, s) : 0;
      if (shot && speed > 9 && X - b.x * side < 30 && random(s) < SET_PIECE.blockOut) {
        this.deflectOut(receiver, side, 1, 10);
      } else if (shot && speed > 9) {
        b.flight = null;
        b.last = receiver.id;
        b.vx *= -0.26;
        b.vy = (b.vy + (random(s) - 0.5) * speed) * 0.49;
        b.vz = 2.4;
        b.availableAt = s.tick + 6;
      } else if (f?.kind === 'pass' && receiver.team !== s.players[f.from].team && receiver.role !== 'GK' &&
          !f.set && X + b.x * direction(receiver.team, s) < 16 && Math.abs(b.y) < 20 &&
          this.firstDistance[opponent(receiver.team)] < 16 && random(s) < SET_PIECE.boxOut) {
        // A1：禁区里断下运动战传中，顶出/挡出底线（定位球传中不算，免得角球连角球）。
        this.finishPass(receiver.id);
        this.deflectOut(receiver, -direction(receiver.team, s), 1, 12);
      } else if (f?.kind === 'pass' && receiver.team !== s.players[f.from].team && Math.abs(b.y) > SET_PIECE.wing &&
          this.firstDistance[opponent(receiver.team)] < 16 && random(s) < SET_PIECE.interceptOut) {
        // A2：边路受压（4 米内有对手）断下传球，直接大脚踢出边线。
        this.finishPass(receiver.id);
        const sy = b.y > 0 ? 1 : -1;
        const back = -direction(receiver.team, s);
        b.x = receiver.x;
        b.y = receiver.y;
        this.kick(receiver, 'clear', clamp(receiver.x - back * (5 + random(s) * 15), -X + 1, X - 1), sy * (Y + 4), 18, 4);
      } else {
        const hold = s.tactics[receiver.team].style === 'possession' ? 13 : 5;
        this.take(receiver, hold);
      }
    }
  }

  step() {
    const s = this.state;
    if (s.phase === 'finished') return false;
    for (const team of [0, 1] as const) {
      if (s.modifiers[team].some(m => !m.armed && m.expires <= s.tick)) {
        s.modifiers[team] = s.modifiers[team].filter(m => m.armed || m.expires > s.tick);
        this.refresh(team);
      }
    }
    for (const command of this.queue.get(s.tick) ?? []) {
      if (!this.apply(command)) this.emit('command_rejected', { team: command.team, reason: command.type });
    }
    this.queue.delete(s.tick);
    if (s.phase === 'interval') {
      s.phase = 'second';
      for (const p of s.players) if (p.instruction?.kind === 'hold_position') {
        p.instruction.x *= -1;
        p.instruction.y *= -1;
      }
      s.nextDuel = s.tick;
      this.kickoff(opponent(s.opens));
    }
    const b = s.ball;
    if (s.focus) {
      // v1.3：阵型跟着平滑后的球点移动，不随每脚传球整队来回甩；防守方跟得快一点。
      for (const team of [0, 1] as const) {
        const f = s.focus[team];
        const rate = MOTION.focus * (s.controlTeam === team ? 0.8 : 1.3);
        f.x += (clamp(b.x, -X, X) - f.x) * rate;
        f.y += (clamp(b.y, -Y, Y) - f.y) * rate;
      }
    }
    this.ranks();
    const press = [this.press(0), this.press(1)];
    const side = direction(0, s);
    for (const p of s.players) if (p.onPitch) {
      if ((s.tick + p.id) % 5 === 0) this.target(p, press[p.team]);
      this.move(p, press[p.team], p.team === 0 ? side : -side);
    }
    if (s.restart) {
      const { kind, team, at, taker } = s.restart;
      const assigned = taker === undefined ? undefined : s.players[taker];
      const p = assigned?.onPitch ? assigned : s.players[this.first[team]];
      if (p && s.tick >= at && square(p.x - b.x, p.y - b.y) < 2.56 && (kind !== 'kickoff' || this.settled(at)) &&
          (kind !== 'penalty' || this.boxClear(at))) {
        s.restart = null;
        if (kind === 'kickoff') {
          // 超时还没回到本方半场的人直接放到中线本方一侧。
          for (const q of s.players) if (q.onPitch && q.id !== p.id && q.x * direction(q.team, s) > 0) {
            q.x = q.tx = -1.5 * direction(q.team, s);
            q.vx = 0;
          }
        }
        s.entry = kind;
        p.x = p.tx = b.x;
        p.y = p.ty = b.y;
        p.vx = p.vy = 0;
        this.take(p, 4);
        this.trigger(team, kind);
        if (kind === 'penalty') this.penaltyKick(p);
      }
    } else {
      const owner = s.players[b.owner];
      if (owner) {
        b.x = clamp(owner.x, -X, X);
        b.y = clamp(owner.y, -Y, Y);
        if (!(s.rules?.injuries && this.strain())) this.duel();
        const controller = s.players[b.owner];
        if (controller) {
          s.totals[controller.team].possessionTicks++;
          if (s.tick >= b.availableAt && (s.tick + controller.id) % 5 === 0) this.decide(controller);
        }
      } else {
        this.integrate();
      }
    }
    s.tick++;
    s.clock = s.tick * 2700 / s.halfTicks;
    if (s.tick === s.halfTicks || s.tick === s.halfTicks * 2) {
      this.finishPass(-1, 'period_end');
      s.phase = s.tick === s.halfTicks ? 'interval' : 'finished';
      this.emit(s.phase === 'interval' ? 'half_time' : 'full_time');
    }
    return true;
  }
}

function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }

export function replay(options: Options, commands: readonly Command[]) {
  const sim = new Simulation(options);
  for (const command of commands) sim.queueCommand(command);
  return sim;
}
