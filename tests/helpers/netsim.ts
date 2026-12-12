// 第 10 步：两个锁步端 + 模拟网络（延迟抖动、不丢不乱序），按 16 ms 一帧推进时钟。
import { Lockstep } from '../../src/net/lockstep';
import type { Cmd, NetMsg } from '../../src/net/lockstep';
import { formations } from '../../src/sim/index';
import type { MatchOptions } from '../../src/sim/match';
import { DT } from '../../src/sim/model';

/** 测试用伪随机（xorshift）。 */
export function prng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}

interface Pipe { queue: { at: number; msg: NetMsg }[]; last: number }

export interface PairOptions {
  options: MatchOptions;
  seed?: number;
  /** 单向延迟范围（毫秒）。 */
  latency?: [number, number];
  /** 每帧下指令的概率。 */
  rate?: number;
  /** 两端各自何时点「准备」（毫秒，相对到达关口的时间）；默认随机 0–2000。 */
  readyDelay?: (side: 0 | 1, stage: number) => number;
  /** 每帧回调（可用来篡改状态）；返回 false 停止。 */
  onFrame?: (now: number, a: Lockstep, b: Lockstep) => boolean | void;
  /** 最长模拟时间（毫秒）。 */
  limit?: number;
}

/** 随机指令：出牌、战术、阵型、球员指令、换人（被拒也没关系，两边一样拒）。 */
export function randomCmd(r: () => number, l: Lockstep): Cmd {
  const m = l.match, team = l.me, s = m.sim.state;
  const mine = s.players.filter(p => p.team === team && p.onPitch);
  const theirs = s.players.filter(p => p.team !== team && p.onPitch);
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const x = r();
  if (x < 0.4) {
    return { type: 'playCard', handIndex: Math.floor(r() * 4), targetPlayerId: pick(theirs)?.id };
  }
  if (x < 0.55) return { type: 'tactic', field: 'mentality', value: pick([-2, -1, 0, 1, 2] as const) };
  if (x < 0.65) return { type: 'tactic', field: 'pressing', value: pick(['low', 'mid', 'high'] as const) };
  if (x < 0.72) return { type: 'formation', formation: pick(formations) };
  if (x < 0.9) {
    const kind = pick(['forward_run', 'drop_deep', 'man_mark', 'hold_position', null] as const);
    return { type: 'instruction', playerId: pick(mine).id, kind, ...(kind === 'man_mark' ? { targetPlayerId: pick(theirs).id } : {}) };
  }
  const bench = s.players.filter(p => p.team === team && !p.onPitch && !p.used && !p.sentOff && !p.goalkeeper);
  const out = pick(mine.filter(p => !p.goalkeeper));
  return { type: 'substitute', outPlayerId: out.id, inPlayerId: bench.length ? pick(bench).id : out.id };
}

export function runPair(o: PairOptions) {
  const r = prng(o.seed ?? 1);
  const [lo, hi] = o.latency ?? [20, 300];
  const pipes: [Pipe, Pipe] = [{ queue: [], last: 0 }, { queue: [], last: 0 }]; // pipes[i]：发往 i 端
  let now = 0;
  const sendTo = (to: 0 | 1) => (msg: NetMsg) => {
    const p = pipes[to];
    const at = Math.max(p.last, now + lo + r() * (hi - lo)); // 有序：不早于上一条
    p.last = at;
    p.queue.push({ at, msg: JSON.parse(JSON.stringify(msg)) as NetMsg });
  };
  const sides = [new Lockstep(o.options, 0, sendTo(1), 0), new Lockstep(o.options, 1, sendTo(0), 0)] as const;
  const acc = [0, 0];
  const gateSeen = [new Map<number, number>(), new Map<number, number>()];
  const sent = [0, 0];
  const readyDelay = o.readyDelay ?? (() => r() * 2000);
  const limit = o.limit ?? 30 * 60_000;
  const frame = 16;
  while (now < limit) {
    now += frame;
    for (const i of [0, 1] as const) {
      const p = pipes[i];
      while (p.queue.length && p.queue[0].at <= now) sides[i].receive(p.queue.shift()!.msg, now);
    }
    if (o.onFrame && o.onFrame(now, sides[0], sides[1]) === false) break;
    for (const i of [0, 1] as const) {
      const l = sides[i];
      l.pulse(now);
      const g = l.gate;
      if (g >= 0) {
        if (!gateSeen[i].has(g)) gateSeen[i].set(g, now + readyDelay(i, g));
        if (now >= gateSeen[i].get(g)!) l.ready(g, now);
      }
      if (!l.match.finished && r() < (o.rate ?? 0.05) && l.local(randomCmd(r, l), now) >= 0) sent[i]++;
      acc[i] += frame;
      while (acc[i] >= DT * 1000 && l.canStep()) { l.step(now); acc[i] -= DT * 1000; }
      if (!l.canStep()) acc[i] = Math.min(acc[i], DT * 1000 * 4); // 卡住时不无限攒
    }
    if (sides.every(l => l.match.finished || l.error)) break;
  }
  // 结束后把剩余消息投递完（最后的哈希）。
  for (const i of [0, 1] as const) for (const { msg } of pipes[i].queue) sides[i].receive(msg, now);
  return { a: sides[0], b: sides[1], now, sent };
}
