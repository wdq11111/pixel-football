// 战术卡逐张 A/B（规格 command-cards-v1.md 验收 7）。tests/cards.test.ts 和 scripts/batch.ts cards 共用。
import { cards } from '../../src/sim/cards';
import type { Card, CardId } from '../../src/sim/cards';
import { ENERGY_MAX, Match } from '../../src/sim/match';
import type { Rules, Team } from '../../src/sim/index';
import { Recorder, aggregate } from './metrics';

/** 第 8 步抽查用：给 A/B 的比赛加引擎规则（默认不加，与第 2–7 步一致）。 */
export const abOptions: { rules?: Rules } = {};

const filler: CardId[] = ['high_press', 'low_block', 'possession_play', 'long_ball', 'wing_play', 'half_space',
  'all_out', 'offside_trap', 'rally_cry'];
const deckWith = (id: CardId) => [id, ...filler.filter(c => c !== id)].slice(0, 8);

/** 把卡放进手牌第 0 位并补满能量，然后在当前 tick 打出。 */
function play(m: Match, team: Team, id: CardId, targetPlayerId?: number) {
  const side = m.state.sides[team];
  if (side.hand[0] !== id) {
    const h = side.hand.indexOf(id);
    if (h >= 0) [side.hand[0], side.hand[h]] = [side.hand[h], side.hand[0]];
    else { const q = side.queue.indexOf(id); [side.hand[0], side.queue[q]] = [side.queue[q], side.hand[0]]; }
  }
  side.energy = ENERGY_MAX;
  m.submit({ team, tick: m.tick, type: 'playCard', handIndex: 0, ...(targetPlayerId === undefined ? {} : { targetPlayerId }) });
}

export interface Check { key: string; base: number; card: number; pass: boolean; rule: string }

function runOne(card: Card, withCard: boolean, seeds: number) {
  const list = [];
  let formationOk = true;
  for (let seed = 1; seed <= seeds; seed++) {
    const m = new Match({ seed, decks: [deckWith(card.id), deckWith('offside_trap')], coaches: [null, null], ...abOptions });
    const oneshot = card.kind === 'oneshot';
    const start = oneshot ? 0 : 600, end = oneshot ? m.sim.state.halfTicks * 2 : 1200;
    advanceTo(m, start);
    let mark: { marker: number; target: number } | undefined;
    if (card.target === 'opponent') {
      const target = m.sim.state.players.filter(p => p.team === 1 && p.onPitch && p.role !== 'GK')
        .sort((a, b) => b.attributes.passing - a.attributes.passing || a.id - b.id)[0];
      mark = { marker: m.markerFor(0)!.id, target: target.id };
    }
    if (withCard) play(m, 0, card.id, mark?.target);
    if (card.id === 'through_ball') play(m, 1, 'offside_trap'); // 反越位直塞在对方开越位陷阱时测
    const r = new Recorder(0, mark);
    r.begin(m.sim.state);
    while (m.tick < end) {
      m.step();
      r.sample(m.sim.state);
      if (withCard && card.kind === 'formation' && m.tick < 1200 && m.sim.state.tactics[0].formation !== card.formation) formationOk = false;
      if (withCard && oneshot && !m.finished && !m.state.sides[0].active.length) play(m, 0, card.id);
    }
    if (withCard && card.kind === 'formation') {
      m.step();
      if (m.sim.state.tactics[0].formation !== '4-3-3') formationOk = false;
    }
    list.push(r.end(m.sim.state));
  }
  return { metrics: aggregate(list), formationOk };
}

function advanceTo(m: Match, tick: number) { while (m.tick < tick) m.step(); }

type Rule = [key: string, kind: 'delta' | 'ratio' | 'max', value: number];
export const rules: Record<string, Rule[]> = {
  high_press: [['atkTackles', 'ratio', 1.3], ['energyUsed', 'ratio', 1.0001]],
  low_block: [['dfX', 'delta', -4], ['spread', 'delta', -2]],
  counter_attack: [['burstSpeed', 'ratio', 1.05], ['dfX', 'delta', -2]],
  possession_play: [['passDist', 'delta', -1.5]],
  long_ball: [['passDist', 'delta', 2]],
  wing_play: [['wideShare', 'delta', 0.05]],
  half_space: [['mfX', 'delta', 3]],
  all_out: [['teamX', 'delta', 4]],
  offside_trap: [['oppOffsides', 'ratio', 1.5], ['oppOffsides', 'delta', 8]],
  set_piece: [['setShots', 'ratio', 1.25]],
  corner_header: [['boxPasses', 'ratio', 1.15]],
  long_shots: [['longShots', 'ratio', 1.5]],
  rotation: [['oppTackleRate', 'ratio', 0.92]],
  narrow_block: [['spread', 'delta', -2]],
  sweeper_keeper: [['gkX', 'delta', 3]],
  time_wasting: [['deadTicks', 'ratio', 1.3]],
  rally_cry: [['energyUsed', 'ratio', 0.75]],
  composure: [['passAcc', 'delta', 0.02]],
  tight_mark: [['markDist', 'max', 8], ['markDist', 'delta', -15]],
  second_ball: [['recoveries', 'ratio', 1.1]],
  through_ball: [['ownOffsides', 'ratio', 0.6]],
  overlap: [['fbX', 'delta', 5]],
  false_nine: [['fwX', 'delta', -1.5]],
  back_three: [],
};

export function abCard(id: CardId, seeds = 100): { id: CardId; name: string; checks: Check[]; pass: boolean } {
  const card = cards.find(c => c.id === id)!;
  const base = runOne(card, false, seeds).metrics;
  const { metrics: got, formationOk } = runOne(card, true, seeds);
  const checks: Check[] = rules[id].map(([key, kind, value]) => {
    const b = base[key], c = got[key];
    const pass = kind === 'max' ? c <= value
      : kind === 'ratio' ? (value >= 1 ? c >= b * value : c <= b * value)
      : (value >= 0 ? c - b >= value : c - b <= value);
    const rule = kind === 'max' ? `≤ ${value}` : kind === 'ratio' ? `×${value}` : `${value >= 0 ? '+' : ''}${value}`;
    return { key, base: b, card: c, pass, rule };
  });
  if (card.kind === 'formation') checks.push({ key: 'formation', base: 0, card: formationOk ? 1 : 0, pass: formationOk, rule: '3-5-2 → 改回' });
  return { id, name: card.name, checks, pass: checks.every(c => c.pass) };
}
