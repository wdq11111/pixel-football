// 球员卡与阵容（规格 squad-v1.md B、C 节）：卡片属性/总评/稀有度、属性换算、位置适配、阵容校验、自动选阵。
// 纯逻辑，遵守 src/sim 的确定性禁令（见 docs/specs/engine-v1.md B 节）。
import { attributes } from './types';
import type { Attributes, Formation, Role, TeamSetup } from './types';
import { formations, shape } from './model';

export type Pos = 'GK' | 'DF' | 'MF' | 'FW';
export const positions: readonly Pos[] = ['GK', 'DF', 'MF', 'FW'];
export const posName: Record<Pos, string> = { GK: '门将', DF: '后卫', MF: '中场', FW: '前锋' };
export const styles = {
  GK: ['keeper'],
  DF: ['stopper', 'fullback', 'ballplayer'],
  MF: ['anchor', 'playmaker', 'box', 'attacker'],
  FW: ['poacher', 'winger', 'target', 'false9'],
} as const;
export type Style = typeof styles[Pos][number];
export const cardKeys = ['pac', 'sho', 'pas', 'dri', 'def', 'sta', 'gk'] as const;
export type CardKey = typeof cardKeys[number];
export type CardAttrs = Record<CardKey, number>;
export const cardKeyName: Record<CardKey, string> = {
  pac: '速度', sho: '射门', pas: '传球', dri: '盘带', def: '防守', sta: '体能', gk: '扑救',
};
/** 卡面 6 项：门将用扑救代替射门。 */
export const faceKeys = (pos: Pos): CardKey[] =>
  pos === 'GK' ? ['gk', 'pac', 'pas', 'dri', 'def', 'sta'] : ['pac', 'sho', 'pas', 'dri', 'def', 'sta'];

export type Rarity = 'bronze' | 'silver' | 'gold' | 'legend';
export const rarityName: Record<Rarity, string> = { bronze: '铜卡', silver: '银卡', gold: '金卡', legend: '传奇卡' };

/** 数据文件里的一行（规格 A 节）。 */
export interface PlayerRow {
  number: number; name: string; short?: string; pos: Pos; overall: number; style?: Style;
  attrs?: Partial<CardAttrs>;
}
export interface PlayerCard {
  id: string; club: string; number: number; name: string; short: string; pos: Pos; style: Style;
  attrs: CardAttrs; overall: number; rarity: Rarity; level: number; form: number;
  /** 年龄（规格 age-v1.md A 节）：数据卡 = 2026/27 赛季年龄；经营里 cardIn 按赛季折算。 */
  age?: number;
}

/** 字符串整数哈希（FNV-1a + 混合），返回 0..2^32-1。 */
export function strHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
const jitter = (seed: string) => strHash(seed) % 7 - 3;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.floor(v + 0.5);

// B3 基础形状（相对总评的偏移；null = 固定值见下）。
const base: Record<Pos, Partial<CardAttrs>> = {
  GK: { gk: 0, pas: -25, def: -30, pac: -30, sta: -25, dri: -35 },
  DF: { def: 4, pac: -4, pas: -8, dri: -12, sho: -30, sta: -2 },
  MF: { pas: 3, dri: 0, def: -10, sho: -8, pac: -6, sta: 0 },
  FW: { sho: 3, dri: 0, pac: 0, pas: -8, def: -45, sta: -8 },
};
const styleShift: Record<Style, Partial<CardAttrs>> = {
  keeper: {},
  stopper: { def: 3, pac: -4, dri: -4 }, fullback: { pac: 8, sta: 4, dri: 6, def: -4 }, ballplayer: { pas: 7, def: -1 },
  anchor: { def: 14, sho: -8 }, playmaker: { pas: 5, dri: 4, def: -6 }, box: { sta: 6, def: 8, sho: 2 },
  attacker: { sho: 8, dri: 5, def: -12 },
  poacher: { sho: 3, pac: 2, pas: -4 }, winger: { pac: 6, dri: 5, sho: -4 }, target: { sho: 2, pac: -8, sta: 2 },
  false9: { pas: 7, dri: 3 },
};
// B4 总评权重（百分比）。
const weights: Record<Pos, Partial<CardAttrs>> = {
  GK: { gk: 80, pas: 10, def: 10 },
  DF: { def: 50, pac: 15, pas: 15, dri: 5, sta: 15 },
  MF: { pas: 30, dri: 20, def: 15, sho: 15, pac: 10, sta: 10 },
  FW: { sho: 40, dri: 20, pac: 20, pas: 10, sta: 10 },
};
const mainKey: Record<Pos, CardKey> = { GK: 'gk', DF: 'def', MF: 'pas', FW: 'sho' };

export function overallOf(pos: Pos, a: CardAttrs): number {
  let sum = 0;
  for (const k of cardKeys) sum += (weights[pos][k] ?? 0) * a[k];
  return Math.floor((sum + 50) / 100);
}
export function rarityOf(overall: number): Rarity {
  return overall >= 85 ? 'legend' : overall >= 75 ? 'gold' : overall >= 65 ? 'silver' : 'bronze';
}
export function styleFor(row: Pick<PlayerRow, 'pos' | 'style' | 'name'>): Style {
  const list = styles[row.pos] as readonly Style[];
  if (row.style) {
    if (!list.includes(row.style)) throw new RangeError(`类型 ${row.style} 不属于位置 ${row.pos}`);
    return row.style;
  }
  return list[strHash(row.name) % list.length];
}

/** 由数据行生成球员卡（B3）。同输入永远同结果。 */
export function makeCard(club: string, row: PlayerRow): PlayerCard {
  const { pos, overall: O } = row;
  if (!positions.includes(pos)) throw new RangeError(`位置 ${pos} 不合法`);
  if (!Number.isInteger(O) || O < 45 || O > 95) throw new RangeError(`${row.name} 总评 ${O} 超出 45–95`);
  const id = `${club}-${row.number}`;
  const style = styleFor(row);
  const a = {} as CardAttrs;
  for (const k of cardKeys) {
    if (pos === 'GK' && k === 'sho') { a.sho = 15; continue; }
    if (pos !== 'GK' && k === 'gk') { a.gk = 10 + strHash(id + ':gk') % 10; continue; }
    const v = O + (base[pos][k] ?? 0) + (styleShift[style][k] ?? 0) + jitter(id + ':' + k);
    a[k] = clamp(v, 20, 99);
  }
  // 微调到总评恰好等于 O：先动主属性，主属性到顶/到底再按权重顺序动其他计分项。
  const scored = (Object.keys(weights[pos]) as CardKey[]).sort((x, y) => (weights[pos][y]! - weights[pos][x]!));
  const order = [mainKey[pos], ...scored.filter(k => k !== mainKey[pos])];
  for (let guard = 0; guard < 400; guard++) {
    const diff = O - overallOf(pos, a);
    if (diff === 0) break;
    const step = diff > 0 ? 1 : -1;
    const k = order.find(key => a[key] + step >= 20 && a[key] + step <= 99);
    if (!k) break;
    a[k] += step;
  }
  if (row.attrs) for (const k of cardKeys) if (row.attrs[k] !== undefined) a[k] = row.attrs[k]!;
  const overall = overallOf(pos, a);
  const short = row.short ?? row.name.trim().split(/\s+/).pop()!;
  return { id, club, number: row.number, name: row.name, short, pos, style, attrs: a, overall,
    rarity: rarityOf(overall), level: 1, form: 0 };
}

// C2 位置适配。
export type Fit = 'good' | 'ok' | 'bad' | 'no';
const fitTable: Record<Role, Record<Pos, Fit>> = {
  GK: { GK: 'good', DF: 'no', MF: 'no', FW: 'no' },
  DF: { GK: 'no', DF: 'good', MF: 'ok', FW: 'bad' },
  DM: { GK: 'no', DF: 'ok', MF: 'good', FW: 'bad' },
  MF: { GK: 'no', DF: 'ok', MF: 'good', FW: 'ok' },
  AM: { GK: 'no', DF: 'bad', MF: 'good', FW: 'good' },
  FW: { GK: 'no', DF: 'bad', MF: 'ok', FW: 'good' },
};
export const fitOf = (role: Role, pos: Pos): Fit => fitTable[role][pos];
export const FIT_PENALTY: Record<Fit, number> = { good: 0, ok: 4, bad: 10, no: 99 };
export const slotOverall = (card: PlayerCard, role: Role) => card.overall - FIT_PENALTY[fitOf(role, card.pos)];

/** 有效属性：卡面 + 等级/状态 + 位置适配（role 为 null 表示替补，不算适配）。 */
export function effective(card: PlayerCard, role: Role | null = null): CardAttrs {
  const boost = (card.level - 1) + 2 * card.form;
  const penalty = role ? FIT_PENALTY[fitOf(role, card.pos)] : 0;
  if (penalty >= 99) throw new RangeError(`${card.name} 不能踢 ${role}`);
  const e = { ...card.attrs };
  for (const k of cardKeys) {
    if (k === 'gk' ? card.pos === 'GK' : true) e[k] += boost;
    if (k !== 'pac' && k !== 'sta' && k !== 'gk') e[k] -= penalty;
  }
  return e;
}

/** C1 校准系数：v → 50 + (v − 50)·k。 */
export const ENGINE_SCALE = 0.65;
/** 第 7 步（规格 polish-v1.md B1）：攻防分开校准。进攻组放大拉开强弱差，防守组保持 0.65 免得强队互踢太闷。 */
export const ENGINE_SCALES = { attack: 1.1, defense: 0.85 };
const attackKeys = new Set<string>(['pace', 'acceleration', 'shooting', 'passing', 'dribbling', 'vision']);
export const scaleOf = (key: string) => attackKeys.has(key) ? ENGINE_SCALES.attack : ENGINE_SCALES.defense;
const strengthShift: Partial<Record<Style, number>> = { stopper: 10, target: 10, anchor: 5, box: 5, winger: -6, attacker: -6 };

/** C1：卡片 → 引擎 12 项属性。 */
export function engineAttributes(card: PlayerCard, role: Role | null = null): Attributes {
  const e = effective(card, role);
  const j = (key: string) => jitter(card.id + '#' + key);
  const raw: Attributes = {
    pace: e.pac, acceleration: e.pac + j('acceleration'),
    shooting: e.sho, passing: e.pas, dribbling: e.dri, stamina: e.sta,
    vision: (2 * e.pas + e.dri) / 3,
    defending: e.def, tackling: e.def + j('tackling'),
    positioning: card.pos === 'GK' ? e.gk - 2 : card.pos === 'FW' ? (e.sho + e.dri) / 2 : (e.def + e.pas) / 2,
    strength: (e.def + e.sta) / 2 + (strengthShift[card.style] ?? 0),
    goalkeeping: e.gk,
  };
  const out = {} as Attributes;
  for (const k of attributes) out[k] = clamp(round(50 + (raw[k] - 50) * scaleOf(k)), 0, 99);
  return out;
}

// C3 阵容。
export interface Lineup { formation: Formation; starters: string[]; bench: string[] }
export const lineupErrors = {
  formation: '阵型不合法',
  starters: '首发必须 11 人',
  bench: '替补必须 7 人',
  unknown: '有球员不在本队名单里',
  duplicate: '同一名球员出现了两次',
  keeper: '门将位置必须放门将',
  outfieldKeeper: '门将不能踢场上位置',
  benchKeeper: '替补里至少要有 1 名门将',
} as const;
export type LineupError = keyof typeof lineupErrors;
export const rolesOf = (formation: Formation): Role[] => shape[formation].map(s => s.role);

export function validateLineup(squad: readonly PlayerCard[], lineup: Lineup): LineupError | null {
  if (!lineup || !formations.includes(lineup.formation)) return 'formation';
  if (!Array.isArray(lineup.starters) || lineup.starters.length !== 11) return 'starters';
  if (!Array.isArray(lineup.bench) || lineup.bench.length !== 7) return 'bench';
  const byId = new Map(squad.map(c => [c.id, c]));
  const all = [...lineup.starters, ...lineup.bench];
  if (all.some(id => !byId.has(id))) return 'unknown';
  if (new Set(all).size !== all.length) return 'duplicate';
  if (byId.get(lineup.starters[0])!.pos !== 'GK') return 'keeper';
  if (lineup.starters.slice(1).some(id => byId.get(id)!.pos === 'GK')) return 'outfieldKeeper';
  if (!lineup.bench.some(id => byId.get(id)!.pos === 'GK')) return 'benchKeeper';
  return null;
}

const wide: ReadonlySet<Style> = new Set(['fullback', 'winger', 'attacker']);
/** 自动选阵的「本职位置」小加分（只用于排人，不进总评）：同样合适时让后腰踢后腰、射手踢中锋。 */
const natural: Partial<Record<Style, Partial<Record<Role, number>>>> = {
  anchor: { DM: 2, MF: 1 }, box: { MF: 2, DM: 1 }, playmaker: { MF: 2, DM: 1, AM: 1 }, attacker: { AM: 2, MF: 1 },
  poacher: { FW: 2 }, target: { FW: 2 }, false9: { FW: 2, AM: 1 }, winger: { AM: 2, FW: 1 },
};
const byQuality = (a: PlayerCard, b: PlayerCard) => b.overall - a.overall || a.number - b.number;

/** 自动选阵（C3）：门将选扑救最高；其余按位置总评贪心；同排边路类型排两边；替补 = 次好门将 + 6 人。 */
export function autoLineup(squad: readonly PlayerCard[], formation: Formation, exclude: readonly string[] = [],
  benchFromAll = false): Lineup {
  const pool = squad.filter(c => !exclude.includes(c.id));
  const keepers = pool.filter(c => c.pos === 'GK').sort((a, b) => b.attrs.gk - a.attrs.gk || a.number - b.number);
  if (keepers.length < 2) throw new RangeError('至少需要 2 名门将');
  const roles = rolesOf(formation);
  const starters: (PlayerCard | null)[] = roles.map(() => null);
  starters[0] = keepers[0];
  const pairs: [number, number, PlayerCard][] = [];
  for (let s = 1; s < 11; s++) {
    for (const c of pool) if (c.pos !== 'GK' && fitOf(roles[s], c.pos) !== 'no') pairs.push([slotOverall(c, roles[s]) + (natural[c.style]?.[roles[s]] ?? 0), s, c]);
  }
  pairs.sort((a, b) => b[0] - a[0] || a[1] - b[1] || a[2].number - b[2].number);
  const used = new Set<string>([keepers[0].id]);
  for (const [, s, c] of pairs) {
    if (starters[s] || used.has(c.id)) continue;
    starters[s] = c; used.add(c.id);
  }
  if (starters.some(c => !c)) throw new RangeError('人数不够排满首发');
  // 同排（同角色、同 x）里把边路类型放到两端。
  const rows = shape[formation];
  for (let s = 1; s < 11;) {
    let e = s;
    while (e + 1 < 11 && rows[e + 1].role === rows[s].role && rows[e + 1].x === rows[s].x) e++;
    const n = e - s + 1;
    if (n >= 3) {
      const group = starters.slice(s, e + 1) as PlayerCard[];
      const wides = group.filter(c => wide.has(c.style)).sort(byQuality);
      const middles = group.filter(c => !wide.has(c.style)).sort(byQuality);
      const outer = wides.slice(0, 2);
      const inner = [...wides.slice(2), ...middles];
      while (outer.length < 2) outer.push(inner.pop()!);
      const ordered = [outer[0], ...inner, outer[1]];
      for (let i = 0; i < n; i++) starters[s + i] = ordered[i];
    }
    s = e + 1;
  }
  const benchPool = benchFromAll ? squad : pool;
  const spare = benchPool.filter(c => c.pos === 'GK' && !used.has(c.id)).sort((a, b) => b.attrs.gk - a.attrs.gk || a.number - b.number)[0];
  const rest = benchPool.filter(c => !used.has(c.id) && c.id !== spare.id).sort(byQuality);
  const bench: PlayerCard[] = [spare];
  for (const pos of ['DF', 'MF', 'FW'] as const) {
    const best = rest.find(c => c.pos === pos && !bench.includes(c));
    if (best) bench.push(best);
  }
  for (const c of rest) if (bench.length < 7 && !bench.includes(c) && c.pos !== 'GK') bench.push(c);
  for (const c of rest) if (bench.length < 7 && !bench.includes(c)) bench.push(c);
  if (bench.length < 7) throw new RangeError('人数不够排满替补');
  return { formation, starters: (starters as PlayerCard[]).map(c => c.id), bench: bench.map(c => c.id) };
}

/** 首发位置总评之和（自动选阵最优性检查用）。 */
export function lineupScore(squad: readonly PlayerCard[], lineup: Lineup): number {
  const byId = new Map(squad.map(c => [c.id, c]));
  const roles = rolesOf(lineup.formation);
  return lineup.starters.reduce((sum, id, i) => sum + slotOverall(byId.get(id)!, roles[i]), 0);
}
/** 首发平均总评（不计位置适配）。 */
export function lineupOverall(squad: readonly PlayerCard[], lineup: Lineup): number {
  const byId = new Map(squad.map(c => [c.id, c]));
  return lineup.starters.reduce((sum, id) => sum + byId.get(id)!.overall, 0) / 11;
}

/** 阵容 → 引擎 TeamSetup（C4）。首发按位置算适配，替补用原始属性。 */
export function teamSetup(squad: readonly PlayerCard[], lineup: Lineup): TeamSetup {
  const error = validateLineup(squad, lineup);
  if (error) throw new RangeError(lineupErrors[error]);
  const byId = new Map(squad.map(c => [c.id, c]));
  const roles = rolesOf(lineup.formation);
  return {
    formation: lineup.formation,
    players: [...lineup.starters, ...lineup.bench].map((id, i) => {
      const c = byId.get(id)!;
      return { number: c.number, goalkeeper: c.pos === 'GK', attributes: engineAttributes(c, i < 11 ? roles[i] : null) };
    }),
  };
}
