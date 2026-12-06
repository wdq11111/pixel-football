// 24 张战术卡（规格 command-cards-v1.md D4）。数值为初值，按 tests/cards.test.ts 的 A/B 结果调整。
import type { Effects, Formation, RestartKind } from './types';

export type CardKind = 'sustained' | 'oneshot' | 'formation';
export type CardGroup = 'block' | 'tempo' | 'width';
export interface Card {
  id: string; name: string; art: string; cost: number; kind: CardKind; durationTicks: number;
  group?: CardGroup; effects: Effects; target: 'none' | 'opponent';
  trigger?: RestartKind[]; formation?: Formation; description: string;
}

const T = 600; // 30 秒现实时间
const sustained = (id: string, name: string, art: number, cost: number, effects: Effects, description: string,
  group?: CardGroup): Card => ({
  id, name, art: `${art}-${name}.png`, cost, kind: 'sustained', durationTicks: T, effects, target: 'none',
  description, ...(group ? { group } : {}),
});

export const cards: readonly Card[] = [
  sustained('high_press', '高位逼抢', 21, 4, { pressing: 1, line: 4, drain: 0.35 },
    '30 秒内全队前场逼抢、防线前提，体能消耗加大。', 'block'),
  sustained('low_block', '低位防守', 22, 3, { pressing: -0.8, line: -8, width: -0.12 },
    '30 秒内全队退守禁区前，收紧阵型。', 'block'),
  sustained('counter_attack', '防守反击', 23, 3, { counter: 1, line: -3 },
    '30 秒内防线后撤；抢回球后全队冲刺、持球推进。'),
  sustained('possession_play', '控球渗透', 24, 3, { passLength: -1, passing: 5 },
    '30 秒内多打短传配合，传球更准。', 'tempo'),
  sustained('long_ball', '长传冲吊', 25, 2, { passLength: 1, strength: 4 },
    '30 秒内多打长传找前锋，对抗更强。', 'tempo'),
  sustained('wing_play', '边路突破', 26, 3, { wide: 1, width: 0.15, dribbling: 5 },
    '30 秒内拉开宽度，多走边路，盘带更强。', 'width'),
  sustained('half_space', '肋部插上', 27, 3, { halfSpace: 1 },
    '30 秒内控球时中场前插到肋部。'),
  sustained('all_out', '全员压上', 28, 5, { mentality: 2, line: 6, pressing: 0.4, drain: 0.3 },
    '30 秒内全队压上进攻，后防空虚、体能消耗大。', 'block'),
  sustained('offside_trap', '越位陷阱', 29, 3, { trap: 2, line: 3 },
    '30 秒内防线整体上提造越位，对方传球人会上当。'),
  {
    id: 'set_piece', name: '定位球战术', art: '30-定位球战术.png', cost: 2, kind: 'oneshot', durationTicks: 200,
    effects: { setPlay: 1, shooting: 10, passing: 10, vision: 8 }, target: 'none',
    trigger: ['free_kick', 'indirect_free_kick', 'corner', 'throw_in', 'goal_kick'],
    description: '待命；本队下一次定位球开出后 10 秒内配合与射门强化，近距离任意球可直接射门。',
  },
  sustained('corner_header', '角球头槌', 31, 3, { cross: 1, strength: 10, shooting: 6 },
    '30 秒内边路多传中找禁区里的头球。'),
  sustained('long_shots', '远射授权', 32, 3, { longShot: 1, shooting: 4 },
    '30 秒内允许并鼓励禁区外远射。'),
  sustained('rotation', '快速换位', 33, 3, { dribbling: 6, positioning: 6, vision: 5, acceleration: 4 },
    '30 秒内前场频繁换位，更难被抢断。'),
  sustained('narrow_block', '中路密集', 34, 2, { width: -0.3, positioning: 4 },
    '30 秒内全队向中路收缩，封堵中路。', 'width'),
  sustained('sweeper_keeper', '门将出击', 35, 2, { keeper: 1 },
    '30 秒内门将站位前移、更积极出击。'),
  sustained('time_wasting', '拖延时间', 36, 2, { stall: 1 },
    '30 秒内本队定位球慢慢开、多持球。'),
  sustained('rally_cry', '激励呐喊', 37, 4, { pace: 4, acceleration: 4, strength: 4, drain: -0.5 },
    '30 秒内全队提速、体能消耗减半。'),
  sustained('composure', '冷静控场', 38, 3, { passing: 6, vision: 6, passLength: -0.5, pressing: -0.3 },
    '30 秒内放慢节奏，传球更稳。', 'tempo'),
  {
    id: 'tight_mark', name: '紧逼核心', art: '39-紧逼核心.png', cost: 3, kind: 'sustained', durationTicks: T,
    effects: {}, target: 'opponent',
    description: '拖到一名对方球员身上：本队防守最好的中场 30 秒内贴身盯防他。',
  },
  sustained('second_ball', '二点球争抢', 40, 2, { secondBall: 1, strength: 4 },
    '30 秒内更积极地抢无主球。'),
  sustained('through_ball', '反越位直塞', 41, 3, { beatTrap: 1.5, passLength: 0.4, vision: 4 },
    '30 秒内前插时机更好，能看穿越位陷阱，多打身后球。'),
  sustained('overlap', '套边传中', 42, 3, { fullbacks: 1, wide: 0.5 },
    '30 秒内控球时边后卫套上助攻。'),
  sustained('false_nine', '伪九号', 43, 3, { falseNine: 1 },
    '30 秒内控球时中锋回撤，前腰和边锋前插。'),
  {
    id: 'back_three', name: '三中卫变阵', art: '44-三中卫变阵.png', cost: 3, kind: 'formation', durationTicks: T,
    effects: {}, target: 'none', formation: '3-5-2',
    description: '30 秒内阵型改为 3-5-2，到期改回原阵型。',
  },
];

export type CardId = string;
export const cardById: Readonly<Record<string, Card>> = Object.fromEntries(cards.map(c => [c.id, c]));

/** 预设卡组（观察器默认 / 教练 AI 用）。 */
export const presetDecks: Readonly<Record<'player' | 'easy' | 'normal' | 'hard', readonly CardId[]>> = {
  player: ['high_press', 'low_block', 'possession_play', 'long_shots', 'all_out', 'rally_cry', 'set_piece', 'tight_mark'],
  easy: ['high_press', 'low_block', 'long_ball', 'wing_play', 'half_space', 'rally_cry', 'narrow_block', 'second_ball'],
  normal: ['high_press', 'low_block', 'possession_play', 'long_shots', 'all_out', 'rally_cry', 'time_wasting', 'set_piece'],
  hard: ['high_press', 'time_wasting', 'possession_play', 'long_shots', 'all_out', 'rally_cry', 'tight_mark', 'set_piece'],
};

export function validateDeck(deck: readonly CardId[]) {
  if (!Array.isArray(deck) || deck.length !== 8) throw new RangeError('Deck must have 8 cards');
  if (new Set(deck).size !== 8) throw new RangeError('Deck has duplicate cards');
  for (const id of deck) if (!Object.hasOwn(cardById, id)) throw new RangeError('Unknown card: ' + id);
}
