// 规格 squad-v1.md 验收 1：引擎可选输入 teams（自定 18 人与开场阵型）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Simulation, hashState } from '../src/sim/index';
import { generateTeam } from '../src/sim/model';
import { presetDecks } from '../src/sim/cards';
import type { CardId } from '../src/sim/cards';
import { Match, hashMatch, replayMatch } from '../src/sim/match';
import type { TeamSetup } from '../src/sim/types';

const setup = (seed: number, team: 0 | 1, formation: TeamSetup['formation'], mean: number): TeamSetup => ({
  formation,
  players: generateTeam(seed, team, mean).map((p, i) => ({
    number: (i * 7 + 3) % 99 + 1, goalkeeper: i === 0 || i === 11, attributes: p.attributes,
  })),
});
const teams = (): [TeamSetup, TeamSetup] => [setup(5, 0, '4-2-3-1', 80), setup(6, 1, '3-5-2', 60)];

test('给定 teams：22 名首发属性、号码、门将标记、开场阵型与输入一致', () => {
  const t = teams();
  const sim = new Simulation({ seed: 9, teams: t });
  for (const team of [0, 1] as const) {
    assert.equal(sim.state.tactics[team].formation, t[team].formation);
    t[team].players.forEach((input, i) => {
      const p = sim.state.players[team * 18 + i];
      assert.deepEqual(p.attributes, input.attributes);
      assert.equal(p.number, input.number);
      assert.equal(p.goalkeeper, input.goalkeeper);
      assert.equal(p.onPitch, i < 11);
    });
    assert.equal(sim.state.players[team * 18].role, 'GK');
  }
  assert.deepEqual(sim.state.players.slice(1, 11).map(p => p.role),
    ['DF', 'DF', 'DF', 'DF', 'DM', 'DM', 'AM', 'AM', 'AM', 'FW']);
  assert.deepEqual(sim.state.players.slice(19, 29).map(p => p.role),
    ['DF', 'DF', 'DF', 'MF', 'MF', 'MF', 'MF', 'MF', 'FW', 'FW']);
});

test('带 teams 的整场确定：两次哈希一致；Match 重放终场 hashMatch 一致；不足 2 秒', () => {
  const run = () => { const s = new Simulation({ seed: 11, teams: teams() }); while (s.state.phase !== "finished") s.step(); return hashState(s.state); };
  const started = performance.now();
  const a = run();
  assert.ok(performance.now() - started < 2000);
  assert.equal(a, run());
  const deck = presetDecks.player as CardId[];
  const m = new Match({ seed: 4, teams: teams(), decks: [deck, presetDecks.normal as CardId[]], coaches: ['hard', 'hard'] });
  while (!m.finished) m.step();
  const { options, commands } = m.getReplay();
  assert.ok(options.teams, '重放信息里包含 teams');
  const r = replayMatch(options, commands);
  while (!r.finished) r.step();
  assert.equal(hashMatch(r), hashMatch(m));
});

test('teams 输入校验：人数、0 号位门将、属性范围', () => {
  const bad = teams();
  assert.throws(() => new Simulation({ seed: 1, teams: [{ ...bad[0], players: bad[0].players.slice(0, 17) }, bad[1]] }));
  const noKeeper = bad[0].players.map((p, i) => i === 0 ? { ...p, goalkeeper: false } : p);
  assert.throws(() => new Simulation({ seed: 1, teams: [{ ...bad[0], players: noKeeper }, bad[1]] }));
  const badAttr = bad[0].players.map((p, i) => i === 3 ? { ...p, attributes: { ...p.attributes, pace: 120 } } : p);
  assert.throws(() => new Simulation({ seed: 1, teams: [{ ...bad[0], players: badAttr }, bad[1]] }));
});
