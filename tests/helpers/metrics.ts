// 卡牌/加成键 A/B 用的窗口指标：逐 tick 读引擎状态统计，不改引擎。
import { X, direction } from '../../src/sim/index';
import type { State, Team } from '../../src/sim/index';
import { shape } from '../../src/sim/model';

export interface Metrics {
  ticks: number;
  dfX: number; teamX: number; spread: number; gkX: number;
  fbX: number; fwX: number; mfX: number;
  atkTackles: number; oppTackles: number; possTicks: number; energyUsed: number; possession: number;
  passes: number; completed: number; passAcc: number; passDist: number; wideShare: number;
  shots: number; longShots: number; ownOffsides: number; oppOffsides: number;
  deadTicks: number; recoveries: number; counterAdvance: number; counterShots: number; transition: number; burstSpeed: number; boxPasses: number; setShots: number; markDist: number;
}

type Acc = Record<string, [number, number]>;

export class Recorder {
  private acc: Acc = {};
  private count: Record<string, number> = {};
  private startTotals?: { t: State['totals'] };
  private eventsFrom = 0;
  private prevOwner = -1;
  private prevFlight: State['ball']['flight'] = null;
  private prevRestart = false;
  private prevEntry: State['entry'] = null;
  private setPieceAt = -1e9;
  private passDistSum = 0; private passN = 0; private wide = 0;
  private advSum = 0; private advN = 0;
  private ticks = 0;
  private prevControl: State['controlTeam'] = null;
  private gain: { tick: number; x: number } | null = null;
  constructor(readonly team: Team, readonly mark?: { marker: number; target: number }) {}

  private add(key: string, value: number) {
    const a = this.acc[key] ??= [0, 0];
    a[0] += value; a[1]++;
  }
  private inc(key: string, n = 1) { this.count[key] = (this.count[key] ?? 0) + n; }

  begin(s: State) {
    this.startTotals = { t: JSON.parse(JSON.stringify(s.totals)) };
    this.eventsFrom = s.events.length;
    this.prevOwner = s.ball.owner;
    this.prevFlight = s.ball.flight ? { ...s.ball.flight } : null;
    this.prevRestart = !!s.restart;
    this.prevEntry = s.entry;
  }

  /** 每次 sim.step() 之后调用。 */
  sample(s: State) {
    const team = this.team;
    const side = direction(team, s);
    this.ticks++;
    const own = s.controlTeam === team;
    const formation = s.tactics[team].formation;
    for (const p of s.players) {
      if (!p.onPitch || p.team !== team) continue;
      const x = p.x * side;
      if (p.role === 'GK') { this.add('gkX', x); continue; }
      this.add('teamX', x);
      this.add('spread', Math.abs(p.y));
      if (p.role === 'DF') this.add('dfX', x);
      if (own && s.tick - s.gainTick < 145) this.add('burstSpeed', Math.hypot(p.vx, p.vy));
      if (own) {
        if (p.role === 'DF' && Math.abs(shape[formation][p.slot].y) >= 14) this.add('fbX', x);
        if (p.role === 'FW') this.add('fwX', x);
        if (p.role === 'MF' || p.role === 'AM' || p.role === 'DM') this.add('mfX', x);
      }
    }
    if (s.restart && s.restart.team === team) this.inc('deadTicks');
    // 转换推进：本队抢回球权后 60 tick 内球向前推进的米数（期间丢球则不计）。
    if (s.controlTeam === team && this.prevControl !== team && !s.restart && !s.entry) this.gain = { tick: s.tick, x: s.ball.x * side };
    if (this.gain && s.controlTeam !== team) this.gain = null;
    if (this.gain && s.tick - this.gain.tick === 60) { this.add('transition', s.ball.x * side - this.gain.x); this.gain = null; }
    this.prevControl = s.controlTeam;
    // 新出脚的传球：flight 在上一 tick 产生，球仍在出脚点。
    const f = s.ball.flight;
    if (f && f.kind === 'pass' && f.at === s.tick - 1 && s.players[f.from].team === team) {
      const dist = Math.hypot(f.x - s.ball.x, f.y - s.ball.y);
      this.passDistSum += dist; this.passN++;
      if (Math.abs(f.y) > 18) this.wide++;
      if (f.x * side > 36 && Math.abs(f.y) < 20 && !f.set) this.inc('boxPasses'); // 只算运动战传中（v1.1 有了角球）
      if (s.tick - 1 - s.gainTick < 145 && s.controlTeam === team) { this.advSum += (f.x - s.ball.x) * side; this.advN++; }
    }
    // 抢到无主球：上一 tick 无人控球、非定位球，且不是本队队友传给本队的球。
    if (this.prevOwner < 0 && s.ball.owner >= 0 && s.players[s.ball.owner].team === team && !this.prevRestart) {
      const pf = this.prevFlight;
      const ownPass = pf && pf.kind === 'pass' && s.players[pf.from].team === team;
      if (!ownPass) this.inc('recoveries');
    }
    // 定位球射门只算任意球和角球之后（引擎 v1.1 有了大量界外球和球门球，规格 polish-v1.md A）。
    if (s.entry && s.entry !== this.prevEntry && s.controlTeam === team &&
        (s.entry === 'corner' || s.entry === 'free_kick' || s.entry === 'indirect_free_kick')) this.setPieceAt = s.tick;
    if (this.mark) {
      const a = s.players[this.mark.marker], b = s.players[this.mark.target];
      if (a.onPitch && b.onPitch) this.add('markDist', Math.hypot(a.x - b.x, a.y - b.y));
    }
    for (let i = this.eventsFrom; i < s.events.length; i++) {
      const e = s.events[i];
      if (e.type === 'shot' && e.team === team) {
        this.inc('shots');
        if (Math.hypot(side * X - e.x!, e.y!) > 25) this.inc('longShots');
        if (e.tick - this.setPieceAt <= 200) this.inc('setShots');
        if (e.tick - s.gainTick < 145) this.inc('counterShots');
      }
      if (e.type === 'pass' && e.team === team && e.success) this.inc('completed');
      if (e.type === 'offside') this.inc(e.team === team ? 'ownOffsides' : 'oppOffsides');
    }
    this.eventsFrom = s.events.length;
    this.prevOwner = s.ball.owner;
    this.prevFlight = s.ball.flight ? { ...s.ball.flight } : null;
    this.prevRestart = !!s.restart;
    this.prevEntry = s.entry;
  }

  end(s: State): Metrics {
    const t0 = this.startTotals!.t;
    const me = s.totals[this.team], them = s.totals[1 - this.team];
    const m0 = t0[this.team], o0 = t0[1 - this.team];
    const mean = (k: string) => { const a = this.acc[k]; return a && a[1] ? a[0] / a[1] : 0; };
    const passes = me.passes - m0.passes;
    const completed = this.count.completed ?? 0;
    const poss = me.possessionTicks - m0.possessionTicks;
    const opp = them.possessionTicks - o0.possessionTicks;
    return {
      ticks: this.ticks,
      dfX: mean('dfX'), teamX: mean('teamX'), spread: mean('spread'), gkX: mean('gkX'),
      fbX: mean('fbX'), fwX: mean('fwX'), mfX: mean('mfX'),
      atkTackles: me.attackingHalfTackles - m0.attackingHalfTackles,
      oppTackles: them.tackles - o0.tackles, possTicks: poss,
      energyUsed: me.energyUsed - m0.energyUsed,
      possession: poss + opp ? poss / (poss + opp) : 0.5,
      passes, completed, passAcc: passes ? completed / passes : 0,
      passDist: this.passN ? this.passDistSum / this.passN : 0,
      wideShare: this.passN ? this.wide / this.passN : 0,
      shots: this.count.shots ?? 0, longShots: this.count.longShots ?? 0,
      ownOffsides: this.count.ownOffsides ?? 0, oppOffsides: this.count.oppOffsides ?? 0,
      deadTicks: this.count.deadTicks ?? 0, recoveries: this.count.recoveries ?? 0,
      counterAdvance: this.advN ? this.advSum / this.advN : 0, counterShots: this.count.counterShots ?? 0, transition: mean('transition'), burstSpeed: mean('burstSpeed'), boxPasses: this.count.boxPasses ?? 0,
      setShots: this.count.setShots ?? 0, markDist: mean('markDist'),
    };
  }
}

/** 多场汇总：计数类求和，均值类按场平均。 */
export function aggregate(list: Metrics[]) {
  const sumKeys = ['atkTackles', 'oppTackles', 'possTicks', 'energyUsed', 'passes', 'completed', 'shots', 'longShots',
    'ownOffsides', 'oppOffsides', 'deadTicks', 'recoveries', 'setShots', 'counterShots', 'boxPasses'] as const;
  const out: Record<string, number> = {};
  for (const key of Object.keys(list[0]) as (keyof Metrics)[]) {
    const values = list.map(m => m[key]);
    out[key] = (sumKeys as readonly string[]).includes(key)
      ? values.reduce((a, b) => a + b, 0)
      : values.reduce((a, b) => a + b, 0) / values.length;
  }
  out.passAcc = out.passes ? out.completed / out.passes : 0;
  // 每 1000 tick 本队控球被对方抢断的次数（规格 polish-v1.md：控球多了抢断次数也会多，用比率才公平）。
  out.oppTackleRate = out.possTicks ? out.oppTackles * 1000 / out.possTicks : 0;
  return out;
}
