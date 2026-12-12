// 第 8 步验收 1–3、5（规格 injury-penalty-v1.md F 节）：引擎 v1.2 点球与比赛中伤病。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GAME_RULES, INJURY, PENALTY, Simulation, X, hashState, replay } from '../src/sim/index';
import { clubSetup } from './helpers/polishengine';
import { injuryPenStats } from './helpers/injurypen';

test('验收 1：不给 rules 时没有点球、伤病、坠球，state 里也没有新字段', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const sim = new Simulation({ seed, teams: [clubSetup('real'), clubSetup('arsenal')] });
    while (sim.step()) {}
    const s = sim.state;
    assert.equal(s.rules, undefined);
    assert.equal(s.rng2, undefined);
    assert.ok(!s.events.some(e => e.type === 'penalty' || e.type === 'injury' || e.type === 'drop_ball' || e.reason === 'penalty'));
    assert.ok(!s.players.some(p => 'injured' in p));
  }
});

test('验收 2、3：规则开 200 场：点球 0.2–0.4、命中 65–90%、站位合规；伤病 0.15–0.3、autoSub 同 tick 换下', () => {
  const r = injuryPenStats(200);
  const pens = r.penalties / r.n, conv = r.penGoals / r.penalties, inj = r.injuries / r.n;
  console.log(`# 200 场：点球 ${pens.toFixed(2)}/场（进 ${r.penGoals}、扑 ${r.penSaves}、偏 ${r.penMisses}，命中 ${(conv * 100).toFixed(1)}%）、` +
    `超时开罚 ${r.penTimeouts}、站位违规 ${r.boxViolations}；伤病 ${inj.toFixed(3)}/场（犯规 ${r.foulInjuries}）、自动换下 ${r.autoSubs}、` +
    `漏换 ${r.autoSubMissed}；场均进球 ${(r.goals / r.n).toFixed(2)}、平局 ${(r.draws * 100 / r.n).toFixed(1)}%；单场最慢 ${r.maxTicksMs.toFixed(0)} ms`);
  assert.ok(pens >= 0.2 && pens <= 0.4, `点球 ${pens}`);
  assert.ok(conv >= 0.65 && conv <= 0.9, `命中 ${conv}`);
  assert.equal(r.penGoals + r.penSaves + r.penMisses, r.penalties);
  assert.equal(r.boxViolations, 0);
  assert.ok(r.penTimeouts <= r.penalties * 0.1, `超时 ${r.penTimeouts}`);
  assert.ok(inj >= 0.15 && inj <= 0.3, `伤病 ${inj}`);
  assert.ok(r.foulInjuries < r.injuries, '要有非接触伤病');
  assert.equal(r.autoSubMissed, 0);
  assert.ok(r.maxTicksMs < 400);
});

test('点球在点球点罚、门将在门线；伤员属性 −20；没有 autoSub 时伤员留在场上', () => {
  let checked = 0, hurt = 0;
  for (let seed = 1; seed <= 60 && (checked < 3 || hurt < 3); seed++) {
    const sim = new Simulation({ seed, teams: [clubSetup('bayern'), clubSetup('sabah')], rules: GAME_RULES });
    const s = sim.state;
    let seen = 0;
    while (sim.step()) for (; seen < s.events.length; seen++) {
      const e = s.events[seen];
      if (e.type === 'shot' && e.reason === 'penalty') {
        assert.ok(Math.abs(Math.abs(e.x!) - (X - PENALTY.spot)) < 0.01 && Math.abs(e.y!) < 0.01, `点球位置 ${e.x},${e.y}`);
        const gk = s.players.find(p => p.onPitch && p.team !== e.team && p.role === 'GK')!;
        assert.ok(X - Math.abs(gk.x) < 2, `门将离门线 ${X - Math.abs(gk.x)}`);
        checked++;
      }
      if (e.type === 'injury') {
        const p = s.players[e.player!];
        assert.ok(p.onPitch && p.injured);
        const rating = (sim as unknown as { rating(p: unknown, k: string): number }).rating(p, 'pace');
        assert.equal(rating, Math.max(0, Math.min(99, p.attributes.pace - INJURY.penalty)));
        hurt++;
      }
    }
  }
  assert.ok(checked >= 3 && hurt >= 3, `点球 ${checked}、伤病 ${hurt}`);
});

test('验收 5：规则开时同种子两次一致、getReplay 重放一致', () => {
  for (const seed of [7, 8, 9]) {
    const opts = { seed, teams: [clubSetup('inter'), clubSetup('porto')] as const, rules: { ...GAME_RULES, autoSub: [true, false] as const } };
    const a = new Simulation(opts), b = new Simulation(opts);
    a.queueCommand({ type: 'setTactic', team: 0, targetTick: 300, field: 'pressing', value: 'high' });
    b.queueCommand({ type: 'setTactic', team: 0, targetTick: 300, field: 'pressing', value: 'high' });
    while (a.step()) {}
    while (b.step()) {}
    assert.equal(hashState(a.state), hashState(b.state));
    const { options, commands } = a.getReplay();
    assert.deepEqual(options.rules, opts.rules);
    const c = replay(options, commands);
    while (c.step()) {}
    assert.equal(hashState(c.state), hashState(a.state));
  }
});
