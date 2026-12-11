// 球员跑动观察（不在 npm test 里）：npm run motion [场数]
// 用真实球队 + 游戏规则跑无头比赛，统计「看起来怪不怪」的指标：扎堆、追球人数、传完球还跟着球跑、
// 来回折返、画面朝向抖动、速度分布、全队同步平移、阵型长宽。
import { GAME_RULES, Simulation, direction } from '../src/sim/index';
import { clubs } from '../src/data/index';
import { autoLineup, teamSetup } from '../src/sim/roster';
import { Animator } from '../src/render/anim';

const games = Number(process.argv[2] ?? 6);
const t1 = clubs.filter(c => c.tier <= 2);
const m = {
  ticks: 0, crowd10: 0, sameTeam10: 0, chasers: 0, chaseTicks: 0, passerFollow: 0, flights: 0,
  reversals: 0, playerTicks: 0, faceChanges: 0, walk: 0, jog: 0, run: 0, sprint: 0, herd: 0, herdN: 0,
  length: 0, width: 0, shapeN: 0, stopGo: 0, faceIdle: 0, faceBack: 0, runPose: 0, goals: 0, shots: 0, passes: 0, done: 0, dist: 0,
};
for (let g = 0; g < games; g++) {
  const a = t1[g % t1.length], b = t1[(g * 5 + 3) % t1.length];
  const setup = (c: typeof a) => teamSetup(c.squad, autoLineup(c.squad, c.formation));
  const sim = new Simulation({ seed: 100 + g, teams: [setup(a), setup(b)], rules: { ...GAME_RULES, motion: process.env.MOTION !== '0' } });
  const s = sim.state;
  const anim = new Animator(s);
  const hist: { vx: number; vy: number }[][] = s.players.map(() => []);
  const lastDir = s.players.map(() => -1);
  const prevDir = s.players.map(() => -1);
  const changedAt = s.players.map(() => -99);
  const lastSpeed = s.players.map(() => 0);
  while (s.phase !== 'finished') {
    sim.step();
    anim.update(s);
    const live = !s.restart && s.phase !== 'interval';
    for (const p of s.players) {
      if (!p.onPitch) continue;
      const pose = anim.pose(p.id);
      if ((pose.action === 'run' || pose.action === 'idle') && lastDir[p.id] >= 0 && pose.dir !== lastDir[p.id]) {
        m.faceChanges++;
        if (pose.action === 'idle') m.faceIdle++;
        // 1 秒内又转回原来的方向 = 抖
        if (pose.dir === prevDir[p.id] && s.tick - changedAt[p.id] < 20) m.faceBack++;
        prevDir[p.id] = lastDir[p.id];
        changedAt[p.id] = s.tick;
      }
      // 倒着跑：跑步动画的朝向和速度方向差 ≥ 135°
      if (pose.action === 'run') { m.runPose++; }
      lastDir[p.id] = pose.dir;
    }
    if (!live) continue;
    m.ticks++;
    const b = s.ball;
    let crowd = 0;
    const same = [0, 0];
    for (const p of s.players) {
      if (!p.onPitch) continue;
      const sp = Math.hypot(p.vx, p.vy);
      const h = hist[p.id];
      h.push({ vx: p.vx, vy: p.vy });
      if (h.length > 12) h.shift();
      if (h.length === 12) {
        const o = h[0], n = h[11];
        const so = Math.hypot(o.vx, o.vy), sn = Math.hypot(n.vx, n.vy);
        if (so > 1.5 && sn > 1.5 && (o.vx * n.vx + o.vy * n.vy) / (so * sn) < -0.7) { m.reversals++; h.length = 0; }
      }
      // 急停急起：速度在 0.6 秒内从 >4 掉到 <1 再回到 >4
      if (lastSpeed[p.id] > 4 && sp < 1) m.stopGo++;
      lastSpeed[p.id] = sp;
      if (p.role === 'GK') continue;
      m.playerTicks++;
      if (sp < 2) m.walk++; else if (sp < 4.5) m.jog++; else if (sp < 6.5) m.run++; else m.sprint++;
      if (Math.hypot(p.x - b.x, p.y - b.y) < 10) { crowd++; same[p.team]++; }
    }
    m.crowd10 += crowd;
    m.sameTeam10 += Math.max(same[0], same[1]);
    // 追球：目标点离球 3 米内且不是持球人
    let chasers = 0;
    for (const p of s.players) if (p.onPitch && p.id !== b.owner && Math.hypot(p.tx - b.x, p.ty - b.y) < 3 && Math.hypot(p.x - b.x, p.y - b.y) > 3) chasers++;
    m.chasers += chasers; m.chaseTicks++;
    if (b.flight?.kind === 'pass') {
      m.flights++;
      const p = s.players[b.flight.from];
      const dx = b.x - p.x, dy = b.y - p.y, d = Math.hypot(dx, dy) || 1;
      if ((p.vx * dx + p.vy * dy) / d > 2.5 && b.flight.to !== p.id) m.passerFollow++;
    }
    for (const team of [0, 1]) {
      const ps = s.players.filter(p => p.onPitch && p.team === team && p.role !== 'GK');
      const mv = ps.filter(p => Math.hypot(p.vx, p.vy) > 1.5);
      for (let i = 0; i < mv.length; i++) for (let j = i + 1; j < mv.length; j++) {
        const p = mv[i], q = mv[j];
        m.herd += (p.vx * q.vx + p.vy * q.vy) / (Math.hypot(p.vx, p.vy) * Math.hypot(q.vx, q.vy));
        m.herdN++;
      }
      const d = direction(team as 0 | 1, s);
      const xs = ps.map(p => p.x * d), ys = ps.map(p => p.y);
      m.length += Math.max(...xs) - Math.min(...xs);
      m.width += Math.max(...ys) - Math.min(...ys);
      m.shapeN++;
    }
  }
  m.goals += s.score[0] + s.score[1];
  for (const t of s.totals) { m.shots += t.shots; m.passes += t.passes; m.done += t.completed; m.dist += t.distance; }
}
const minutes = m.ticks / 1200; // 每 tick 0.05 秒；按实际比赛时间（引擎 6 分钟一半 ≈ 真实 90 分钟）
const pct = (n: number) => (n * 100 / m.playerTicks).toFixed(1) + '%';
console.log(`场数 ${games}，活球 ${m.ticks} tick`);
console.log(`球 10 米内平均人数（两队，不含门将）: ${(m.crowd10 / m.ticks).toFixed(2)}`);
console.log(`球 10 米内同队最多人数: ${(m.sameTeam10 / m.ticks).toFixed(2)}`);
console.log(`同时冲向球的人数: ${(m.chasers / m.chaseTicks).toFixed(2)}`);
console.log(`传球飞行中，传球人还跟着球跑的比例: ${(m.passerFollow * 100 / Math.max(1, m.flights)).toFixed(1)}%`);
console.log(`0.6 秒内掉头（>135°）次数 / 人 / 活球分钟: ${(m.reversals / 22 / minutes).toFixed(2)}`);
console.log(`急停（>4 → <1 m/s）次数 / 人 / 活球分钟: ${(m.stopGo / 22 / minutes).toFixed(2)}`);
console.log(`画面朝向变化 / 人 / 分钟: ${(m.faceChanges / 22 / minutes).toFixed(2)}（站着转 ${(m.faceIdle / 22 / minutes).toFixed(2)}，1 秒内转回去 ${(m.faceBack / 22 / minutes).toFixed(2)}）`);
console.log(`速度分布 走<2: ${pct(m.walk)}  慢跑2–4.5: ${pct(m.jog)}  跑4.5–6.5: ${pct(m.run)}  冲刺>6.5: ${pct(m.sprint)}`);
console.log(`同队移动中两两速度方向一致度（1=完全同步）: ${(m.herd / m.herdN).toFixed(3)}`);
console.log(`场均进球 ${(m.goals / games).toFixed(2)}，射门 ${(m.shots / games).toFixed(1)}，传球 ${(m.passes / games).toFixed(0)}（成功 ${(m.done * 100 / m.passes).toFixed(1)}%），每人跑动 ${(m.dist / games / 22).toFixed(0)} 米`);
console.log(`阵型 长 ${(m.length / m.shapeN).toFixed(1)} 米 × 宽 ${(m.width / m.shapeN).toFixed(1)} 米`);
