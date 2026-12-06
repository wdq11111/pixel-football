// 规格 command-cards-v1.md 验收 2–6、8：比赛层规则。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardById, presetDecks } from '../src/sim/cards';
import type { CardId } from '../src/sim/cards';
import {
  ENERGY_UNIT, INSTRUCTION_COOLDOWN, Match, TACTIC_COOLDOWN, hashMatch, replayMatch,
} from '../src/sim/match';
import type { MatchCommand, MatchOptions } from '../src/sim/match';

// 第 2 步时的玩家默认卡组（第 7 步默认卡组改了，这里的用例仍按原卡组写）。
const deck = ['high_press', 'low_block', 'possession_play', 'long_shots', 'all_out', 'rally_cry', 'set_piece', 'tight_mark'] as CardId[];
const opts = (seed: number, extra: Partial<MatchOptions> = {}): MatchOptions =>
  ({ seed, decks: [deck, presetDecks.normal as CardId[]], coaches: [null, null], ...extra });
const advance = (m: Match, tick: number) => { while (m.tick < tick) m.step(); };
const rejects = (m: Match) => m.state.events.filter(e => e.type === 'rejected');
const handIndexOf = (m: Match, team: 0 | 1, card: CardId) => m.state.sides[team].hand.indexOf(card);
/** 把指定卡转到手牌里（用不扣费的方式：直接改测试用状态）。 */
function force(m: Match, team: 0 | 1, card: CardId) {
  const side = m.state.sides[team];
  if (side.hand.includes(card)) return side.hand.indexOf(card);
  const q = side.queue.indexOf(card);
  [side.hand[0], side.queue[q]] = [side.queue[q], side.hand[0]];
  return 0;
}

test('验收 3：能量开场 4，每 200 tick +1，上限 10；不足被拒且不改任何状态', () => {
  const m = new Match(opts(1));
  assert.equal(m.state.sides[0].energy, 4 * ENERGY_UNIT);
  advance(m, 200);
  assert.equal(m.state.sides[0].energy, 5 * ENERGY_UNIT);
  advance(m, 1400);
  assert.equal(m.state.sides[0].energy, 10 * ENERGY_UNIT);
  advance(m, 1500);
  assert.equal(m.state.sides[0].energy, 10 * ENERGY_UNIT);

  const n = new Match(opts(1));
  const i = force(n, 0, 'all_out'); // 5 费
  const before = JSON.stringify([n.state.sides[0].hand, n.state.sides[0].queue]);
  n.submit({ team: 0, tick: 0, type: 'playCard', handIndex: i });
  n.step();
  assert.equal(rejects(n)[0]?.reason, 'energy');
  assert.equal(n.state.sides[0].energy, 4 * ENERGY_UNIT + 1);
  assert.equal(JSON.stringify([n.state.sides[0].hand, n.state.sides[0].queue]), before);
  assert.equal(n.sim.state.modifiers[0].length, 0);
  // 能量够了再出：扣 5 点
  advance(n, 200);
  n.submit({ team: 0, tick: n.tick, type: 'playCard', handIndex: handIndexOf(n, 0, 'all_out') });
  const e0 = n.state.sides[0].energy;
  n.step();
  assert.equal(n.state.sides[0].energy, e0 - 5 * ENERGY_UNIT + 1);
  assert.equal(n.sim.state.bonuses[0].mentality, 2);
});

test('验收 4：同种子同手牌、不同种子能不同；出牌后卡到队尾、队首补位；卡组非法抛错', () => {
  const a = new Match(opts(7)), b = new Match(opts(7));
  assert.deepEqual(a.state.sides, b.state.sides);
  const hands = new Set<string>();
  for (let seed = 0; seed < 20; seed++) hands.add(new Match(opts(seed)).state.sides[0].hand.join());
  assert.ok(hands.size > 5);
  advance(a, 600);
  const { hand, queue } = a.state.sides[0];
  const i = hand.findIndex(c => c !== 'tight_mark' && c !== 'all_out');
  const played = hand[i], next = queue[0];
  a.submit({ team: 0, tick: a.tick, type: 'playCard', handIndex: i });
  a.step();
  assert.equal(a.state.sides[0].hand[i], next);
  assert.equal(a.state.sides[0].queue.at(-1), played);
  assert.equal(a.state.sides[0].queue.length, 4);
  assert.equal(a.state.events.filter(e => e.type === 'card_played').length, 1);
  assert.throws(() => new Match(opts(1, { decks: [deck.slice(0, 7), deck] })), RangeError);
  assert.throws(() => new Match(opts(1, { decks: [[...deck.slice(0, 7), deck[0]], deck] })), RangeError);
  assert.throws(() => new Match(opts(1, { decks: [[...deck.slice(0, 7), 'nope'], deck] })), RangeError);
});

test('验收 5：指令每人 400 tick 冷却、每队最多 3 人、取消随时可下并腾名额、中场清零', () => {
  const m = new Match(opts(2));
  advance(m, 10);
  const mids = m.sim.state.players.filter(p => p.team === 0 && p.onPitch && p.role !== 'GK').map(p => p.id);
  const cmd = (id: number, kind: 'forward_run' | null) =>
    ({ team: 0 as const, tick: m.tick, type: 'instruction' as const, playerId: id, kind });
  m.submit(cmd(mids[0], 'forward_run'));
  m.step();
  m.submit(cmd(mids[0], 'forward_run'));
  m.step();
  assert.equal(rejects(m).at(-1)?.reason, 'cooldown');
  const t0 = m.tick - 2;
  advance(m, t0 + INSTRUCTION_COOLDOWN - 1);
  m.submit(cmd(mids[0], 'forward_run'));
  m.step();
  assert.equal(rejects(m).length, 2);
  m.submit(cmd(mids[0], 'forward_run'));
  m.step();
  assert.equal(rejects(m).length, 2, '第 400 tick 起可再下');
  m.submit(cmd(mids[1], 'forward_run'));
  m.submit(cmd(mids[2], 'forward_run'));
  m.submit(cmd(mids[3], 'forward_run'));
  m.step();
  assert.equal(rejects(m).at(-1)?.reason, 'limit');
  assert.equal(m.instructed(0).length, 3);
  m.submit(cmd(mids[1], null));
  m.step();
  assert.equal(m.instructed(0).length, 2);
  m.submit(cmd(mids[3], 'forward_run'));
  m.step();
  assert.equal(rejects(m).length, 3);
  assert.equal(m.instructed(0).length, 3);
  // 中场：冷却清零
  m.submit(cmd(mids[3], null));
  m.step();
  advance(m, m.sim.state.halfTicks);
  assert.deepEqual(m.state.sides[0].instructionReady, {});
  m.submit(cmd(mids[1], 'forward_run'));
  m.step();
  assert.equal(rejects(m).length, 3);
});

test('验收 6：战术字段 200 tick 冷却；第 6 次换人被拒', () => {
  const m = new Match(opts(3));
  m.submit({ team: 0, tick: 0, type: 'tactic', field: 'pressing', value: 'high' });
  m.submit({ team: 0, tick: 5, type: 'tactic', field: 'pressing', value: 'low' });
  m.submit({ team: 0, tick: 5, type: 'tactic', field: 'style', value: 'direct' });
  m.submit({ team: 0, tick: TACTIC_COOLDOWN, type: 'tactic', field: 'pressing', value: 'low' });
  advance(m, TACTIC_COOLDOWN + 1);
  assert.deepEqual(rejects(m).map(e => [e.tick, e.reason]), [[5, 'cooldown']]);
  assert.equal(m.sim.state.tactics[0].pressing, 'low');
  assert.equal(m.sim.state.tactics[0].style, 'direct');
  const outs = [1, 2, 3, 4, 5, 6];
  const ins = [12, 13, 14, 15, 16, 17];
  outs.forEach((o, k) => m.submit({ team: 0, tick: 300 + k, type: 'substitute', outPlayerId: o, inPlayerId: ins[k] }));
  advance(m, 320);
  assert.equal(m.state.sides[0].subsUsed, 5);
  assert.equal(rejects(m).at(-1)?.reason, 'subs');
  assert.equal(m.sim.state.events.filter(e => e.type === 'substitution').length, 5);
});

test('验收 8：一次性卡待命→本队定位球触发→到期；同组顶替；变阵到期改回；紧逼核心', () => {
  const m = new Match(opts(3));
  const i = force(m, 0, 'set_piece');
  m.submit({ team: 0, tick: 0, type: 'playCard', handIndex: i });
  m.step();
  assert.equal(m.state.sides[0].active[0].armed, true);
  assert.deepEqual(m.sim.state.bonuses[0], {});
  while (!m.state.events.some(e => e.type === 'card_triggered')) m.step();
  const trig = m.state.events.find(e => e.type === 'card_triggered')!;
  // 引擎在 tick T 触发（expires = T + 200），比赛层在这一步结束后（tick = T + 1）记事件。
  assert.equal(m.state.sides[0].active[0].expires, trig.tick - 1 + 200);
  assert.equal(m.sim.state.bonuses[0].setPlay, 1);
  advance(m, m.state.sides[0].active[0].expires + 1);
  assert.equal(m.state.sides[0].active.length, 0);
  assert.ok(m.state.events.some(e => e.type === 'card_expired' && e.card === 'set_piece'));

  // 同组顶替：高位逼抢被低位防守顶掉
  const g = new Match(opts(4));
  advance(g, 1200);
  g.submit({ team: 0, tick: g.tick, type: 'playCard', handIndex: force(g, 0, 'high_press') });
  g.step();
  g.submit({ team: 0, tick: g.tick, type: 'playCard', handIndex: force(g, 0, 'low_block') });
  g.step();
  assert.deepEqual(g.state.sides[0].active.map(a => a.card), ['low_block']);
  assert.equal(g.sim.state.modifiers[0].length, 1);
  assert.equal(g.sim.state.bonuses[0].line, cardById.low_block.effects.line);

  // 三中卫变阵：到期改回；期间手动改阵型则不改回
  const f = new Match(opts(5, { decks: [['back_three', ...deck.slice(0, 7)], deck] }));
  f.submit({ team: 0, tick: 0, type: 'playCard', handIndex: force(f, 0, 'back_three') });
  f.step();
  assert.equal(f.sim.state.tactics[0].formation, '3-5-2');
  assert.equal(f.sim.state.players.filter(p => p.team === 0 && p.onPitch && p.role === 'DF').length, 3);
  advance(f, 601);
  assert.equal(f.sim.state.tactics[0].formation, '4-3-3');
  const f2 = new Match(opts(5, { decks: [['back_three', ...deck.slice(0, 7)], deck] }));
  f2.submit({ team: 0, tick: 0, type: 'playCard', handIndex: force(f2, 0, 'back_three') });
  f2.submit({ team: 0, tick: 100, type: 'formation', formation: '4-4-2' });
  f2.submit({ team: 0, tick: 400, type: 'formation', formation: '3-5-2' });
  advance(f2, 700);
  assert.equal(f2.sim.state.tactics[0].formation, '3-5-2');
  // 已是 3-5-2 时再出变阵被拒
  f2.state.sides[0].energy = 10 * ENERGY_UNIT;
  f2.submit({ team: 0, tick: f2.tick, type: 'playCard', handIndex: force(f2, 0, 'back_three') });
  f2.step();
  assert.equal(rejects(f2).at(-1)?.reason, 'noop');

  // 紧逼核心：盯人者 = 中场 defending 最高；落空被拒；到期取消
  const k = new Match(opts(6));
  const target = k.sim.state.players.find(p => p.team === 1 && p.role === 'MF')!;
  const marker = k.markerFor(0)!;
  const best = Math.max(...k.sim.state.players.filter(p => p.team === 0 && p.onPitch && ['DM', 'MF', 'AM'].includes(p.role))
    .map(p => p.attributes.defending));
  assert.equal(marker.attributes.defending, best);
  const ti = force(k, 0, 'tight_mark');
  k.submit({ team: 0, tick: 0, type: 'playCard', handIndex: ti, targetPlayerId: 3 });
  k.step();
  assert.equal(rejects(k).at(-1)?.reason, 'target');
  k.submit({ team: 0, tick: 1, type: 'playCard', handIndex: ti, targetPlayerId: target.id });
  k.step();
  assert.deepEqual(k.sim.state.players[marker.id].instruction?.mark, target.id);
  assert.equal(k.instructed(0).length, 0, '不占指令名额');
  advance(k, 602);
  assert.equal(k.sim.state.players[marker.id].instruction, null);
  assert.equal(k.state.sides[0].active.length, 0);
});

test('验收 2：教练对战两次哈希一致；≥10 条玩家命令的比赛重放每 600 tick 一致', () => {
  for (const seed of [0, 1, 2, 3, 5, 42, 99, 237, 2026, 4294967295]) {
    const run = () => {
      const m = new Match(opts(seed, { coaches: ['hard', 'normal'] }));
      while (m.step()) { /* run */ }
      return hashMatch(m);
    };
    assert.equal(run(), run(), `seed ${seed}`);
  }
  const options = opts(11, { coaches: [null, 'normal'] });
  const live = new Match(options);
  const plan: Omit<MatchCommand, 'tick'>[] = [];
  const samples = new Map<number, string>();
  let submitted = 0;
  while (!live.finished) {
    const t = live.tick;
    if (t > 0 && t % 450 === 0 && submitted < 14) {
      const cmds: MatchCommand[] = [
        { team: 0, tick: t, type: 'playCard', handIndex: (t / 450) % 4, targetPlayerId: 26 },
        { team: 0, tick: t, type: 'instruction', playerId: 1 + (t / 450) % 9, kind: 'forward_run' },
      ];
      if (t === 2700) cmds.push({ team: 0, tick: t, type: 'substitute', outPlayerId: 9, inPlayerId: 15 });
      if (t === 1800) cmds.push({ team: 0, tick: t, type: 'tactic', field: 'pressing', value: 'high' });
      for (const c of cmds) { live.submit(c); plan.push(c); submitted++; }
    }
    live.step();
    if (live.tick % 600 === 0) samples.set(live.tick, hashMatch(live));
  }
  assert.ok(plan.length >= 10);
  assert.ok(live.state.events.filter(e => e.type === 'card_played' && e.source === 'player').length >= 3);
  const { options: o, commands } = live.getReplay();
  const rerun = replayMatch(JSON.parse(JSON.stringify(o)), JSON.parse(JSON.stringify(commands)));
  for (const [tick, expected] of samples) {
    advance(rerun, tick);
    assert.equal(hashMatch(rerun), expected, `tick ${tick}`);
  }
});
