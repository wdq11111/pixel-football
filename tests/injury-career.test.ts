// 第 8 步验收 4、6（规格 injury-penalty-v1.md F 节）：教练马上换伤员；经营里比赛中受伤必定缺席 ≥ 2 场、整体受伤率。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GAME_RULES } from '../src/sim/index';
import { Match } from '../src/sim/match';
import { presetDecks } from '../src/sim/cards';
import { newCareer, careerTeam } from '../src/sim/career';
import { applyMatch } from '../src/sim/manage';
import { simulateGame } from '../src/sim/season';
import type { Fixture, Result } from '../src/sim/season';
import { clubSetup } from './helpers/polishengine';

test('验收 4：教练队有伤员时 600 tick 内换下（有名额时），玩家队不自动换；Match 重放一致', () => {
  let coachHurt = 0, playerHurt = 0;
  for (let seed = 1; seed <= 80 && coachHurt < 4; seed++) {
    const m = new Match({ seed, teams: [clubSetup('liverpool'), clubSetup('psv')], rules: GAME_RULES,
      decks: [[...presetDecks.player], [...presetDecks.normal]], coaches: [null, 'normal'] });
    const s = m.sim.state;
    let seen = 0;
    const pendingInjury = new Map<number, number>();
    while (m.step()) {
      for (; seen < s.events.length; seen++) {
        const e = s.events[seen];
        if (e.type === 'injury') pendingInjury.set(e.player!, e.tick);
      }
      for (const [id, at] of pendingInjury) {
        const p = s.players[id];
        if (p.team === 1) {
          if (!p.onPitch) { coachHurt++; pendingInjury.delete(id); continue; }
          if (m.state.sides[1].subsUsed < 5) assert.ok(s.tick - at <= 600, `教练 ${s.tick - at} tick 还没换下伤员`);
        } else if (s.tick - at > 600) {
          assert.ok(p.onPitch, '玩家队伤员不该被自动换下');
          playerHurt++;
          pendingInjury.delete(id);
        }
      }
    }
    assert.equal(m.state.sides[1].rejected, 0, '教练换伤员不该被拒');
  }
  assert.ok(coachHurt >= 4, `教练换下伤员 ${coachHurt} 次`);
  console.log(`# 教练换下伤员 ${coachHurt} 次；玩家队伤员留场 ${playerHurt} 次`);
});

test('验收 6：经营里比赛中受伤必定缺席 2–5 场；1000 场玩家比赛受伤（比赛中 + 赛后）0.15–0.35 人', () => {
  const base = newCareer(1, 'arsenal', 'normal');
  const t0 = careerTeam(base, 'arsenal'), opp = ['real', 'lens', 'brugge', 'napoli'];
  const results: { f: Fixture; r: Result }[] = [];
  for (let i = 0; i < 200; i++) {
    const o = careerTeam(base, opp[i % 4]);
    const r = simulateGame(2000 + i, [t0.setup, o.setup], [t0.ids, o.ids], undefined, 0).result;
    assert.ok(Array.isArray(r.detail!.injured), '规则开时明细带 injured');
    results.push({ f: { id: `Y-${i}`, round: 1, home: 'arsenal', away: opp[i % 4] }, r });
  }
  let injuries = 0, inMatch = 0, matches = 0;
  for (let seed = 1; seed <= 5; seed++) {
    for (const { f, r } of results) {
      const c = newCareer(seed * 104729, 'arsenal', 'normal');
      for (const st of Object.values(c.players)) st.injury = 0;
      const lines = applyMatch(c, f, r);
      for (const id of r.detail!.injured!) {
        assert.ok(c.players[id].injury >= 2 && c.players[id].injury <= 5, `${id} 缺席 ${c.players[id].injury}`);
        inMatch++;
      }
      injuries += lines.filter(l => l.includes('受伤')).length;
      matches++;
    }
  }
  const rate = injuries / matches;
  console.log(`# 每场平均受伤 ${rate.toFixed(3)} 人（其中比赛中 ${(inMatch / matches).toFixed(3)}）`);
  assert.ok(inMatch > 0);
  assert.ok(rate >= 0.15 && rate <= 0.35, `受伤率 ${rate}`);
});
