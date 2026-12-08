// 教练 AI（规格 command-cards-v1.md H 节）：出牌、换人、少量战术调整。
// 纯逻辑；随机只用比赛层里本队的 coachRng。产出的命令和玩家命令走同一套校验。
import { cardById } from './cards';
import type { Card } from './cards';
import type { Match, MatchCommand } from './match';
import { ENERGY_UNIT } from './match';
import { random } from './model';
import type { Player, Team } from './types';

export type CoachLevel = 'easy' | 'normal' | 'hard' | 'cardless';

const interval: Record<CoachLevel, number> = { easy: 200, normal: 100, hard: 50, cardless: 100 };

function roll(match: Match, team: Team) {
  const side = match.state.sides[team];
  const source = { rng: side.coachRng };
  const value = random(source);
  side.coachRng = source.rng;
  return value;
}

/** 近 600 tick 本队控球率（数据不足时用已有的最早样本）。 */
export function recentPossession(match: Match, team: Team) {
  const list = match.state.possession;
  const s = match.sim.state;
  const now: [number, number, number] = [s.tick, s.totals[0].possessionTicks, s.totals[1].possessionTicks];
  const then = list.find(e => e[0] >= s.tick - 600) ?? list[0];
  const own = now[1 + team] - then[1 + team];
  const opp = now[2 - team] - then[2 - team];
  return own + opp ? own / (own + opp) : 0.5;
}

/** 第 8 步（injury-penalty-v1.md C3）：场上有伤员且还有名额 → 马上换（门将换门将，否则挑伤员位置对应属性最好的替补）。 */
export function injurySub(match: Match, team: Team): MatchCommand | null {
  if (match.state.sides[team].subsUsed >= 5) return null;
  const players = match.sim.state.players;
  const out = players.find(p => p.team === team && p.onPitch && p.injured);
  if (!out) return null;
  const keeper = out.role === 'GK';
  // 替补在引擎里都记成 MF，按伤员位置看对应属性挑最像的人。
  const keys: Record<string, (keyof Player['attributes'])[]> = {
    GK: ['goalkeeping'], DF: ['defending', 'tackling'], DM: ['tackling', 'passing'], MF: ['passing', 'vision'],
    AM: ['dribbling', 'vision'], FW: ['shooting', 'dribbling'],
  };
  const fit = (p: Player) => keys[out.role].reduce((a, k) => a + p.attributes[k], 0);
  const bench = players.filter(p => p.team === team && !p.used && !p.onPitch && !p.sentOff && p.goalkeeper === keeper)
    .sort((a, b) => fit(b) - fit(a) || b.energy - a.energy || a.id - b.id);
  const into = bench.find(p => match.canSubstitute(team, out.id, p.id).ok);
  return into ? { team, tick: match.tick, type: 'substitute', outPlayerId: out.id, inPlayerId: into.id } : null;
}

function substitution(match: Match, team: Team, level: CoachLevel, minute: number): MatchCommand | null {
  const rule = level === 'hard' ? [50, 0.6] : level === 'easy' ? [70, 0.45] : [55, 0.55];
  if (minute < rule[0] || match.state.sides[team].subsUsed >= 5) return null;
  const players = match.sim.state.players;
  let out: Player | undefined;
  for (const p of players) {
    if (p.team !== team || !p.onPitch || p.goalkeeper || p.energy >= rule[1]) continue;
    if (!out || p.energy < out.energy) out = p;
  }
  if (!out) return null;
  const bench = players.filter(p => p.team === team && !p.used && !p.onPitch && !p.sentOff && !p.goalkeeper);
  const into = bench.find(p => p.role === out!.role) ?? bench[0];
  if (!into || !match.canSubstitute(team, out.id, into.id).ok) return null;
  return { team, tick: match.tick, type: 'substitute', outPlayerId: out.id, inPlayerId: into.id };
}

function score(match: Match, team: Team, card: Card, minute: number, diff: number, ownPoss: number) {
  const side = match.state.sides[team];
  const players = match.sim.state.players.filter(p => p.team === team && p.onPitch);
  const stamina = players.reduce((a, p) => a + p.energy, 0) / players.length;
  let v = 0.25;
  const losingLate = diff < 0 && minute > 60;
  const leadingLate = diff > 0 && minute > 70;
  if (['all_out', 'long_shots', 'long_ball'].includes(card.id)) v += losingLate ? 0.6 : 0;
  if (['time_wasting', 'low_block', 'narrow_block'].includes(card.id)) v += leadingLate ? 0.6 : 0;
  if (card.id === 'time_wasting' && diff <= 0) v -= 0.5;
  if (card.id === 'all_out' && diff > 0) v -= 0.4;
  if (card.id === 'low_block' && diff < 0) v -= 0.3;
  if (['high_press', 'tight_mark'].includes(card.id) && ownPoss < 0.42) v += 0.4;
  if (['possession_play', 'half_space', 'false_nine', 'wing_play'].includes(card.id) && ownPoss > 0.58) v += 0.3;
  if (card.kind === 'oneshot') v += 0.25;
  if (card.id === 'rally_cry' && stamina < 0.6) v += 0.5;
  if (card.id === 'offside_trap' || card.id === 'through_ball') v -= 0.1;
  const group = card.group ?? card.id;
  if (side.active.some(a => a.card === card.id || (cardById[a.card].group ?? a.card) === group)) v -= 1;
  // 能量越多越愿意出（每多 1 点余量 +0.05）。
  v += 0.05 * (side.energy / ENERGY_UNIT - card.cost);
  return v;
}

export function coachCommands(match: Match, team: Team, level: CoachLevel): MatchCommand[] {
  const s = match.sim.state;
  if (s.phase === 'finished') return [];
  const hurt = injurySub(match, team);
  if (hurt) return [hurt];
  if ((s.tick + team * 25) % interval[level] !== 0) return [];
  const minute = s.clock / 60;
  const diff = s.score[team] - s.score[1 - team];
  const commands: MatchCommand[] = [];
  const sub = substitution(match, team, level, minute);
  if (sub) commands.push(sub);

  if (level === 'hard') {
    const m = s.tactics[team].mentality;
    const want = diff < 0 && minute > 65 ? Math.min(2, m + 1) : diff > 0 && minute > 75 ? Math.max(-1, m - 1) : m;
    if (want !== m && match.canTactic(team, 'mentality', want).ok) {
      commands.push({ team, tick: s.tick, type: 'tactic', field: 'mentality', value: want as -2 | -1 | 0 | 1 | 2 });
    }
    // 第 7 步（polish-v1.md C2）：落后 60 分钟后压上逼抢、提防线；领先 75 分钟后防线后撤。
    const t = s.tactics[team];
    const press = diff < 0 && minute > 60 ? 'high' : 'mid';
    const line = diff < 0 && minute > 60 ? 'high' : diff > 0 && minute > 75 ? 'low' : 'mid';
    if (t.pressing !== press && match.canTactic(team, 'pressing', press).ok) {
      commands.push({ team, tick: s.tick, type: 'tactic', field: 'pressing', value: press });
    } else if (t.defensiveLine !== line && match.canTactic(team, 'defensiveLine', line).ok) {
      commands.push({ team, tick: s.tick, type: 'tactic', field: 'defensiveLine', value: line });
    }
  }

  if (level === 'cardless') return commands;
  const side = match.state.sides[team];
  const opponents = s.players.filter(p => p.team !== team && p.onPitch && !p.goalkeeper);
  const playmaker = opponents.sort((a, b) => b.attributes.passing - a.attributes.passing || a.id - b.id)[0];
  const options: { index: number; card: Card; target?: number }[] = [];
  side.hand.forEach((id, index) => {
    const card = cardById[id];
    const target = card.target === 'opponent' ? playmaker?.id : undefined;
    if (match.canPlay(team, index, target).ok) options.push({ index, card, ...(target === undefined ? {} : { target }) });
  });
  if (!options.length) return commands;

  let choice: typeof options[number] | undefined;
  if (level === 'easy') {
    const pick = options[Math.floor(roll(match, team) * options.length)];
    if (roll(match, team) < 0.5) choice = pick;
  } else {
    const ownPoss = recentPossession(match, team);
    let best = level === 'hard' ? 0.35 : 0.3;
    for (const o of options) {
      // hard 在 75 分钟前至少留 2 点能量。
      if (level === 'hard' && minute < 75 && side.energy - o.card.cost * ENERGY_UNIT < 2 * ENERGY_UNIT) continue;
      const v = score(match, team, o.card, minute, diff, ownPoss) + (roll(match, team) - 0.5) * 0.2;
      if (v > best) { best = v; choice = o; }
    }
  }
  if (choice) {
    commands.push({ team, tick: s.tick, type: 'playCard', handIndex: choice.index,
      ...(choice.target === undefined ? {} : { targetPlayerId: choice.target }) });
  }
  return commands;
}
