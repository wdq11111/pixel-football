// 在线对战的确定性锁步（规格 online-v1.md B 节）。不碰 DOM、不用随机数和时间函数（时间由调用方传入），Node 可测。
// 两边各跑一份同样的 Match，只互传「哪一队在第几 tick 下了什么指令」。
import { Match, hashMatch } from '../sim/match';
import type { MatchCommand, MatchOptions } from '../sim/match';
import { GAME_RULES } from '../sim/index';
import { presetDecks } from '../sim/cards';
import { strHash } from '../sim/roster';
import type { Team } from '../sim/types';

/** 协议版本：消息格式或比赛规则不兼容时改它。 */
export const NET_VERSION = 'pf-net-1';
/** 输入延迟（tick）：本地指令排在 当前 tick + DELAY 执行。 */
export const DELAY = 6;
export const HASH_EVERY = 100;
export const PING_MS = 1000;
export const TIMEOUT_MS = 10_000;

/** 不带队号和 tick 的指令（界面层发出的样子）。 */
export type Cmd = MatchCommand extends infer C ? C extends MatchCommand ? Omit<C, 'team' | 'tick'> : never : never;

/** 两端之间的消息。 */
export type NetMsg =
  | { k: 'hello'; v: string; fp: string; club: string; lineup: unknown; team: unknown; deck: string[] }
  | { k: 'start'; seed: number }
  | { k: 'ready'; stage: number }
  | { k: 'c'; t: number; cmd: Cmd }
  | { k: 's'; u: number }
  | { k: 'h'; t: number; h: number }
  | { k: 'p' }
  | { k: 'bye' };

export type NetError = 'desync' | 'timeout' | 'left' | 'closed' | 'protocol';

/** 引擎指纹：固定种子空跑 200 tick 的状态哈希。两边引擎或数据不同就对不上。 */
export function engineFingerprint(): string {
  const m = new Match({ seed: 20261208, decks: [presetDecks.normal, presetDecks.hard], coaches: [null, null], boost: [false, false], rules: GAME_RULES });
  for (let i = 0; i < 200; i++) m.step();
  return strHash(hashMatch(m)).toString(36);
}

/** 联机比赛的 Match 选项：两边都是玩家，不加难度。 */
export function onlineOptions(seed: number, teams: NonNullable<MatchOptions['teams']>, decks: MatchOptions['decks']): MatchOptions {
  return { seed, teams, decks, coaches: [null, null], boost: [false, false], rules: GAME_RULES };
}

/** 锁步的一端。send 由连接层提供（可靠、有序）。 */
export class Lockstep {
  readonly match: Match;
  /** 本端执教的队：房主 0，客人 1。 */
  readonly me: Team;
  readonly delay: number;
  /** 我方已封口到的 tick（≤ 它的指令都已发出）。 */
  sealed: number;
  /** 对方已封口到的 tick。 */
  remoteSealed: number;
  error: NetError | null = null;
  /** 不同步时的 tick。 */
  errorTick = -1;
  private readonly pending: [Map<number, MatchCommand[]>, Map<number, MatchCommand[]>] = [new Map(), new Map()];
  private readonly myHashes = new Map<number, number>();
  private readonly theirHashes = new Map<number, number>();
  private readonly readyMine = new Set<number>();
  private readonly readyTheirs = new Set<number>();
  private lastHeard: number;
  private lastSent: number;

  constructor(options: MatchOptions, me: Team, private readonly send: (msg: NetMsg) => void, now = 0, delay = DELAY) {
    this.match = new Match(options);
    this.me = me;
    this.delay = delay;
    this.sealed = this.remoteSealed = delay - 1;
    this.lastHeard = this.lastSent = now;
  }

  get them(): Team { return this.me === 0 ? 1 : 0; }
  get end() { return this.match.sim.state.halfTicks * 2; }

  /** 本地下指令：排到 当前 tick + delay，立刻发给对方。返回排好的 tick；比赛快结束排不下时返回 -1。 */
  local(cmd: Cmd, now = this.lastSent): number {
    if (this.error || this.match.finished) return -1;
    const t = Math.max(this.match.tick + this.delay, this.sealed + 1);
    if (t >= this.end) return -1;
    this.queue(this.me, t, cmd);
    this.out({ k: 'c', t, cmd }, now);
    return t;
  }

  /** 收到对方消息。 */
  receive(msg: NetMsg, now = this.lastHeard) {
    this.lastHeard = now;
    if (this.error) return;
    switch (msg.k) {
      case 'c':
        if (!Number.isInteger(msg.t) || msg.t <= this.remoteSealed || msg.t < this.match.tick || msg.t >= this.end) {
          this.fail('protocol');
          return;
        }
        this.queue(this.them, msg.t, msg.cmd);
        break;
      case 's':
        if (Number.isInteger(msg.u) && msg.u > this.remoteSealed) this.remoteSealed = msg.u;
        break;
      case 'h':
        this.theirHashes.set(msg.t, msg.h);
        this.compare(msg.t);
        break;
      case 'ready':
        this.readyTheirs.add(msg.stage);
        break;
      case 'bye':
        this.fail('left');
        break;
      default:
        break;
    }
  }

  /** 准备好了（0 = 开球前，1 = 中场后）。 */
  ready(stage: number, now = this.lastSent) {
    if (this.readyMine.has(stage)) return;
    this.readyMine.add(stage);
    this.out({ k: 'ready', stage }, now);
  }
  isReady(stage: number, who: 'me' | 'them' | 'both' = 'both') {
    const a = this.readyMine.has(stage), b = this.readyTheirs.has(stage);
    return who === 'me' ? a : who === 'them' ? b : a && b;
  }
  /** 现在停在哪个「准备」关口：0 开球前、1 中场、-1 没有。 */
  get gate(): number {
    if (this.match.tick === 0 && !this.isReady(0)) return 0;
    if (this.match.sim.state.phase === 'interval' && !this.isReady(1)) return 1;
    return -1;
  }

  /** 下一 tick 能不能走：没出错、没结束、过了准备关口、对方已封口到这一 tick。 */
  canStep() {
    return !this.error && !this.match.finished && this.gate < 0 && this.remoteSealed >= this.match.tick;
  }
  /** 卡在等对方（不是准备关口、不是结束）。 */
  get waiting() {
    return !this.error && !this.match.finished && this.gate < 0 && this.remoteSealed < this.match.tick;
  }

  /** 走一 tick。调用前先 canStep()。 */
  step(now = this.lastSent): boolean {
    if (!this.canStep()) return false;
    const t = this.match.tick;
    for (const team of [0, 1] as const) {
      const list = this.pending[team].get(t);
      if (!list) continue;
      for (const c of list) this.match.submit(c);
      this.pending[team].delete(t);
    }
    this.match.step();
    const sealed = Math.min(this.end - 1, this.match.tick + this.delay - 1);
    if (sealed > this.sealed) {
      this.sealed = sealed;
      this.out({ k: 's', u: sealed }, now);
    }
    const tick = this.match.tick;
    if (tick % HASH_EVERY === 0 || this.match.finished) {
      const h = strHash(hashMatch(this.match));
      this.myHashes.set(tick, h);
      this.out({ k: 'h', t: tick, h }, now);
      this.compare(tick);
    }
    return true;
  }

  /** 定时调用：没发过消息超过 1 秒发心跳；10 秒没收到对方消息判掉线。返回当前错误。 */
  pulse(now: number): NetError | null {
    if (this.error) return this.error;
    if (now - this.lastSent >= PING_MS) this.out({ k: 'p' }, now);
    if (now - this.lastHeard > TIMEOUT_MS) this.fail('timeout');
    return this.error;
  }

  /** 主动离开。 */
  leave(now = this.lastSent) {
    if (!this.error) this.out({ k: 'bye' }, now);
    this.fail('left');
  }

  fail(error: NetError) { if (!this.error) this.error = error; }

  private queue(team: Team, t: number, cmd: Cmd) {
    const full = { ...cmd, team, tick: t } as MatchCommand;
    const map = this.pending[team];
    const list = map.get(t);
    if (list) list.push(full); else map.set(t, [full]);
  }

  private compare(t: number) {
    const a = this.myHashes.get(t), b = this.theirHashes.get(t);
    if (a === undefined || b === undefined) return;
    this.myHashes.delete(t);
    this.theirHashes.delete(t);
    if (a !== b) { this.errorTick = t; this.fail('desync'); }
  }

  private out(msg: NetMsg, now: number) {
    this.lastSent = now;
    this.send(msg);
  }
}
