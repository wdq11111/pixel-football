// 规格 iso-pixel-v1.md 验收 5：动画器（真实比赛逐 tick 检查）。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Animator } from '../src/render/anim';
import { project } from '../src/render/iso';
import { actionSpecs, actions } from '../src/render/sprites';
import type { Action } from '../src/render/sprites';
import { presetDecks } from '../src/sim/cards';
import type { CardId } from '../src/sim/cards';
import { Match } from '../src/sim/match';

const higher: Record<string, Action[]> = {
  pass: ['pass', 'shoot', 'tackle', 'fall', 'save'], shoot: ['shoot', 'tackle', 'fall', 'save'],
  tackle: ['tackle', 'fall', 'save'], fall: ['fall', 'save'], save: ['save'],
};

function run(seed: number, check: boolean) {
  const m = new Match({ seed, decks: [presetDecks.hard as CardId[], presetDecks.hard as CardId[]], coaches: ['hard', 'hard'] });
  const anim = new Animator(m.sim.state);
  const digest = createHash('sha256');
  const seen = new Set<Action>();
  const counts = { pass: 0, shoot: 0, save: 0, foul: 0, goal: 0, tackle: 0 };
  let facing = 0, moving = 0;
  let cursor = m.sim.state.events.length;
  let lastFlight: object | null = m.sim.state.ball.flight;
  let prevOwner = m.sim.state.ball.owner;
  const expectations: { id: number; actions: Action[]; until: number; what: string }[] = [];
  while (!m.finished) {
    m.step();
    const s = m.sim.state;
    anim.update(s);
    if (!check) {
      for (const p of s.players) if (p.onPitch) { const q = anim.pose(p.id); digest.update(`${q.action}${q.dir}${q.frame}${+q.mirror}|`); }
      continue;
    }
    const expect = (id: number, action: Action, what: string) => {
      const spec = actionSpecs[action];
      const now = anim.pose(id).action;
      if (now !== action && (higher[action] ?? []).includes(now)) return; // 被更高优先级动作挡住
      expectations.push({ id, actions: higher[action] ?? [action], until: s.tick + Math.ceil(spec.frames * spec.ticks * 0.6), what });
    };
    const f = s.ball.flight;
    if (f && f !== lastFlight) { expect(f.from, f.kind === 'shot' ? 'shoot' : 'pass', `出脚 ${f.kind}`); counts[f.kind === 'shot' ? 'shoot' : 'pass']++; }
    lastFlight = f;
    const owner = s.ball.owner;
    if (owner >= 0 && prevOwner >= 0 && owner !== prevOwner && s.players[owner].team !== s.players[prevOwner].team) { expect(owner, 'tackle', '抢断'); counts.tackle++; }
    prevOwner = owner;
    for (; cursor < s.events.length; cursor++) {
      const e = s.events[cursor];
      if (e.type === 'save') { expect(e.player!, 'save', '扑救'); counts.save++; }
      if (e.type === 'foul') { expect(e.player!, 'tackle', '犯规'); expect(e.other!, 'fall', '被犯规'); counts.foul++; }
      if (e.type === 'goal') {
        counts.goal++;
        if (s.players[e.player!].team === e.team) assert.equal(anim.pose(e.player!).action, 'celebrate', '进球人庆祝');
      }
    }
    for (let i = expectations.length - 1; i >= 0; i--) {
      const x = expectations[i];
      if (s.tick >= x.until) { expectations.splice(i, 1); continue; }
      if (!s.players[x.id].onPitch) continue;
      const pose = anim.pose(x.id);
      assert(x.actions.includes(pose.action), `tick ${s.tick} ${x.what}：球员 ${x.id} 是 ${pose.action}`);
    }
    for (const p of s.players) {
      if (!p.onPitch) continue;
      const pose = anim.pose(p.id);
      assert(actions.includes(pose.action) && pose.frame >= 0 && pose.frame < actionSpecs[pose.action].frames && pose.dir >= 0 && pose.dir < 8);
      seen.add(pose.action);
      if (pose.action === 'run' && Math.hypot(p.vx, p.vy) > 1.5) {
        moving++;
        const v = project(p.vx, p.vy);
        const va = Math.atan2(v.y, v.x), da = pose.dir * Math.PI / 4;
        const diff = Math.abs(((va - da + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        if (diff <= Math.PI / 4 + 1e-9) facing++;
      }
    }
  }
  return { digest: digest.digest('hex'), seen, counts, facing: facing / Math.max(1, moving), score: m.sim.state.score };
}

test('验收 5：真实比赛逐 tick：动作合法、事件触发对应动作、8 种动作都出现、跑动朝向 ≥ 90% 对齐', () => {
  const r = run(3, true); // 种子 3：hard 对 hard 3-1，含进球、扑救、犯规
  console.log(`比分 ${r.score.join('-')}，出脚 ${r.counts.pass}/${r.counts.shoot}，抢断 ${r.counts.tackle}，扑救 ${r.counts.save}，犯规 ${r.counts.foul}，进球 ${r.counts.goal}；朝向对齐 ${(r.facing * 100).toFixed(1)}%；动作 ${[...r.seen].join(',')}`);
  assert(r.counts.goal > 0 && r.counts.save > 0 && r.counts.foul > 0, '这场比赛覆盖了进球、扑救、犯规');
  assert.deepEqual([...r.seen].sort(), [...actions].sort());
  assert(r.facing >= 0.9);
});

test('验收 5：同一场跑两次 pose 序列哈希一致', () => {
  assert.equal(run(7, false).digest, run(7, false).digest);
});
