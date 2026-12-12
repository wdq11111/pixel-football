// 经营档（规格 career-v1.md A、I、J 节）：结构、新建、世界归属与名单、比赛用球队、序列化/校验/导出导入/旧档升级。
// 纯逻辑，遵守 src/sim 的确定性禁令（不碰 DOM、不用随机数和时间函数、不用三角/指数/幂/对数函数）。
import { clubById, clubs } from '../data/index';
import type { Club } from '../data/index';
import { cardById, presetDecks } from './cards';
import { autoLineup, makeCard, positions, styles, teamSetup, validateLineup } from './roster';
import type { Lineup, PlayerCard, Pos, Style } from './roster';
import { deserializeSeason, mix, newSeason } from './season';
import type { Season, SeasonLevel } from './season';
import type { TeamSetup } from './types';

// ———————————————————————— 结构 ————————————————————————

/** 自有球员状态（B 节）。 */
export interface PlayerState {
  fitness: number; form: number; level: number; xp: number;
  injury: number; ban: number; yellows: number; starts: number; idle: number;
  /** 本季出场、进球。 */
  apps: number; goals: number;
}
export interface FinanceEntry { kind: string; amount: number; note: string }
export interface HistoryEntry { seasonNo: number; outcome: string; champion: string }
/** 一张奖励/开包得到的卡：球员卡（id）或战术卡（tactic）。 */
export type Prize = { type: 'player'; id: string } | { type: 'tactic'; id: string };
export interface Offer { id: string; player: string; club: string; amount: number }
export interface PendingEvent { id: number; target?: string }
/** 青训新人（规格 age-v1.md B3）：age = 第 season 季时的年龄。 */
export interface YouthRow { club: string; number: number; name: string; pos: Pos; style: Style; overall: number; age: number; season: number }
export interface Career {
  version: 1;
  seed: number; club: string; seasonNo: number; money: number;
  season: Season;
  /** 归属变化：卡片 id → 现归属球队（只记和数据不同的）。 */
  owners: Record<string, string>;
  /** 号码变化：卡片 id → 新号码（加入新球队时撞号才有）。 */
  numbers: Record<string, number>;
  /** 自有球员状态，键 = 玩家球队当前名单。 */
  players: Record<string, PlayerState>;
  /** 拥有的战术卡与赛季卡组（H 节）。 */
  tactics: string[]; deck: string[];
  lineup: Lineup;
  pending: { reward?: Prize[]; event?: PendingEvent; offers: Offer[]; report?: string[] };
  /** 已处理过的东西：开包次数、已生成报价的窗口、已结算的比赛等。 */
  counters: Record<string, number>;
  done: string[];
  finance: FinanceEntry[];
  history: HistoryEntry[];
  recentEvents: number[];
  /** 下一场玩家比赛对手教练难度升档（事件 58B）。 */
  leak?: boolean;
  /** 第 9 步：总评变化过的人（id → 新总评）、青训新人。退役 = 归属 RETIRED。 */
  ratings?: Record<string, number>;
  youth?: Record<string, YouthRow>;
}

// ———————————————————————— 常量（C、H 节） ————————————————————————

export const MIN_SQUAD = 18;
export const MAX_SQUAD = 30;
export const PARTICIPATION = 1860;
export const tierBudget: Record<1 | 2 | 3 | 4, number> = { 1: 12000, 2: 6000, 3: 4000, 4: 2500 };
export const STARTER_TACTICS: readonly string[] = [
  ...presetDecks.player, 'counter_attack', 'long_ball', 'narrow_block', 'wing_play',
];
export const FINANCE_KEEP = 50;

/** 「8,000 万」「1.52 亿」。 */
export function moneyText(v: number): string {
  if (Math.abs(v) >= 10000) {
    const yi = Math.floor(Math.abs(v) / 100 + 0.5) / 100;
    return `${v < 0 ? '−' : ''}${yi.toFixed(2).replace(/0$/, '').replace(/\.$/, '')} 亿`;
  }
  return `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US')} 万`;
}

// ———————————————————————— 球员卡与归属（A 节） ————————————————————————

const baseCards = new Map<string, PlayerCard>();
for (const c of clubs) for (const p of c.squad) baseCards.set(p.id, p);
export const allCards = (): PlayerCard[] => [...baseCards.values()];
export const baseCard = (id: string) => baseCards.get(id);
export const dataClubOf = (id: string) => baseCards.get(id)!.club;
export const ownerOf = (c: Career, id: string) => c.owners[id] ?? dataClubOf(id);
/** 退役球员的「归属」。 */
export const RETIRED = 'retired';
export const isRetired = (c: Career, id: string) => c.owners[id] === RETIRED;
/** 青训新人的卡片（club 记成 'youth'，归属只看 owners）。全局登记，id 带经营种子，不同经营档不会撞。 */
export function registerYouth(id: string, row: YouthRow) {
  if (baseCards.has(id)) return;
  const card = makeCard('youth', { number: row.number, name: row.name, pos: row.pos, overall: row.overall, style: row.style });
  baseCards.set(id, { ...card, id, club: 'youth', age: row.age });
}
const remade = new Map<string, PlayerCard>();
/** 总评变了的卡：按新总评重新生成属性（同类型、同号码）。 */
function rated(b: PlayerCard, overall: number): PlayerCard {
  const key = `${b.id}|${overall}`;
  let card = remade.get(key);
  if (!card) {
    card = { ...makeCard(b.club, { number: b.number, name: b.name, short: b.short, pos: b.pos, overall, style: b.style }), id: b.id, club: b.club, age: b.age };
    if (remade.size > 5000) remade.clear();
    remade.set(key, card);
  }
  return card;
}
/** 本季年龄（A2）：数据卡 = 数据年龄 + (赛季序号 − 1)；青训 = 生成时年龄 + (赛季序号 − 生成季)。 */
export function ageOf(c: Career, id: string): number {
  const y = c.youth?.[id];
  if (y) return y.age + c.seasonNo - y.season;
  return (baseCards.get(id)!.age ?? 25) + c.seasonNo - 1;
}
export const clubIds = clubs.map(x => x.id);

/** 某队当前名单的卡片 id（数据顺序；转入的排在后面，按 id）。 */
export function squadIds(c: Career, club: string): string[] {
  const own = clubById(club)!.squad.map(p => p.id).filter(id => ownerOf(c, id) === club);
  const moved = Object.keys(c.owners).filter(id => c.owners[id] === club && dataClubOf(id) !== club).sort();
  return [...own, ...moved];
}

export const freshState = (): PlayerState => ({
  fitness: 100, form: 0, level: 1, xp: 0, injury: 0, ban: 0, yellows: 0, starts: 0, idle: 0, apps: 0, goals: 0,
});

/** 一张卡在经营档里的样子：号码、（玩家球队的）等级与状态。 */
export function cardIn(c: Career, id: string): PlayerCard {
  const raw = baseCards.get(id)!;
  const r = c.ratings?.[id];
  const b = r !== undefined && r !== raw.overall ? rated(raw, r) : raw;
  const st = c.players[id];
  const number = c.numbers[id] ?? b.number;
  return { ...b, number, ...(st ? { level: st.level, form: st.form } : {}), club: ownerOf(c, id), age: ageOf(c, id) };
}
export const squadOf = (c: Career, club: string): PlayerCard[] => squadIds(c, club).map(id => cardIn(c, id));
export const isPlayerClub = (c: Career, id: string) => ownerOf(c, id) === c.club;

/** 把一名球员转到 to 队：改归属、撞号改号、玩家球队增删状态（A、D 节）。 */
export function moveCard(c: Career, id: string, to: string) {
  if (dataClubOf(id) === to) delete c.owners[id]; else c.owners[id] = to;
  const taken = new Set(squadIds(c, to).filter(x => x !== id).map(x => c.numbers[x] ?? baseCards.get(x)!.number));
  const original = baseCards.get(id)!.number;
  const current = c.numbers[id] ?? original;
  let number = current;
  if (taken.has(number)) {
    number = taken.has(original) ? 2 : original;
    while (taken.has(number)) number++;
  }
  if (number === original) delete c.numbers[id]; else c.numbers[id] = number;
  if (to === c.club) c.players[id] = c.players[id] ?? freshState();
  else delete c.players[id];
}

// ———————————————————————— 新建 ————————————————————————

export function addMoney(c: Career, amount: number, kind: string, note: string) {
  if (c.money + amount < 0) throw new RangeError('经费不足');
  c.money += amount;
  c.finance.unshift({ kind, amount, note });
  if (c.finance.length > FINANCE_KEEP) c.finance.length = FINANCE_KEEP;
}

/** 新经营（A 节）：首季种子 = 经营种子（与第 5 步同种子抽签一致）。 */
export function newCareer(seed: number, club: string, level: SeasonLevel): Career {
  const info = clubById(club);
  if (!info) throw new RangeError(`没有这支球队：${club}`);
  const season = newSeason(clubs.map(x => ({ id: x.id, tier: x.tier, country: x.country })), seed, club, level);
  return fromSeason(seed, season);
}

function fromSeason(seed: number, season: Season): Career {
  const info = clubById(season.club)!;
  const c: Career = {
    version: 1, seed: seed >>> 0, club: season.club, seasonNo: 1, money: 0, season,
    owners: {}, numbers: {}, players: {}, tactics: [...STARTER_TACTICS], deck: [...presetDecks.player],
    lineup: autoLineup(info.squad, info.formation),
    pending: { offers: [] }, counters: {}, done: [], finance: [], history: [], recentEvents: [],
  };
  for (const p of info.squad) c.players[p.id] = freshState();
  addMoney(c, tierBudget[info.tier], 'budget', '首季预算');
  addMoney(c, PARTICIPATION, 'prize', '欧冠参赛奖金');
  return c;
}

/** 第 5 步旧档升级（I 节）：已赛场次不补发奖金。 */
export const careerFromSeason = (season: Season): Career => fromSeason(season.seed, season);

// ———————————————————————— 比赛用球队 ————————————————————————

const aiCache = new Map<string, Lineup>();
/** 电脑球队阵容：按当前名单自动选阵 + 常用阵型（缓存，名单变了重算）。 */
export function aiLineupOf(c: Career, club: string): Lineup {
  const ids = squadIds(c, club);
  const key = `${club}|${ids.map(id => `${id}:${c.ratings?.[id] ?? ''}`).join(',')}`;
  let l = aiCache.get(key);
  if (!l) {
    l = autoLineup(ids.map(id => cardIn(c, id)), clubById(club)!.formation);
    if (aiCache.size > 500) aiCache.clear();
    aiCache.set(key, l);
  }
  return l;
}

/** 开场体能（B1、B6）：fitness / 100，不低于 0.3；带伤上场按 50。 */
export function startEnergy(st: PlayerState | undefined): number {
  if (!st) return 1;
  const f = st.injury > 0 ? Math.min(st.fitness, 50) : st.fitness;
  return Math.max(0.3, f / 100);
}

/** 一队的引擎设置与 18 人卡片 id。玩家球队用经营档阵容、带体能/等级/状态。 */
export function careerTeam(c: Career, club: string, lineup?: Lineup): { setup: TeamSetup; ids: string[]; lineup: Lineup } {
  if (club !== c.club) {
    const l = aiLineupOf(c, club);
    const squad = squadOf(c, club);
    return { setup: teamSetup(squad, l), ids: [...l.starters, ...l.bench], lineup: l };
  }
  const l = lineup ?? c.lineup;
  const base = teamSetup(squadOf(c, club), l);
  const ids = [...l.starters, ...l.bench];
  return {
    setup: { ...base, players: base.players.map((p, i) => ({ ...p, energy: startEnergy(c.players[ids[i]]) })) },
    ids, lineup: l,
  };
}

/** 赛季主页、组阵页用的「玩家球队」：数据球队信息 + 当前名单（带等级、状态、号码）。 */
export const playerClub = (c: Career): Club => ({ ...clubById(c.club)!, squad: squadOf(c, c.club) });

// ———————————————————————— 存档（I 节） ————————————————————————

export const serializeCareer = (c: Career) => JSON.stringify(c);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const intIn = (v: unknown, lo: number, hi: number) => isInt(v) && v >= lo && v <= hi;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function validState(s: unknown): boolean {
  if (!isObj(s)) return false;
  return intIn(s.fitness, 0, 100) && intIn(s.form, -2, 2) && intIn(s.level, 1, 5) && intIn(s.xp, 0, 999)
    && intIn(s.injury, 0, 9) && intIn(s.ban, 0, 9) && intIn(s.yellows, 0, 99) && intIn(s.starts, 0, 99)
    && intIn(s.idle, 0, 99) && intIn(s.apps, 0, 99) && intIn(s.goals, 0, 999);
}
const validPrize = (p: unknown) => isObj(p) && ((p.type === 'player' && baseCards.has(p.id as string))
  || (p.type === 'tactic' && Object.hasOwn(cardById, p.id as string)));

/** 读档：版本、结构、球员 id、归属不对就返回 null（不抛错）。 */
export function deserializeCareer(text: string | null): Career | null {
  if (!text) return null;
  let c: Career;
  try { c = JSON.parse(text) as Career; } catch { return null; }
  try { return validCareer(c) ? c : null; } catch { return null; }
}

function validCareer(c: Career): boolean {
  if (!isObj(c) || c.version !== 1 || !isInt(c.seed) || !clubIds.includes(c.club)) return false;
  if (!intIn(c.seasonNo, 1, 999) || !intIn(c.money, 0, 1e9)) return false;
  const season = deserializeSeason(JSON.stringify(c.season), clubIds);
  if (!season || season.club !== c.club) return false;
  if (!isObj(c.owners) || !isObj(c.numbers) || !isObj(c.players)) return false;
  if (c.youth !== undefined) {
    if (!isObj(c.youth)) return false;
    for (const [id, y] of Object.entries(c.youth)) {
      if (!isObj(y) || !clubIds.includes(y.club) || !intIn(y.number, 1, 99) || !isStr(y.name) || !positions.includes(y.pos)
        || !(styles[y.pos] as readonly string[]).includes(y.style) || !intIn(y.overall, 45, 95) || !intIn(y.age, 14, 60)
        || !intIn(y.season, 1, 999)) return false;
      registerYouth(id, y);
    }
  }
  if (c.ratings !== undefined && !(isObj(c.ratings) && Object.entries(c.ratings).every(([id, v]) => baseCards.has(id) && intIn(v, 45, 95)))) return false;
  for (const [id, club] of Object.entries(c.owners)) if (!baseCards.has(id) || !(clubIds.includes(club as string) || club === RETIRED)) return false;
  for (const [id, n] of Object.entries(c.numbers)) if (!baseCards.has(id) || !intIn(n, 1, 99)) return false;
  const squad = squadIds(c, c.club);
  if (squad.length < MIN_SQUAD || squad.length > MAX_SQUAD) return false;
  const keys = Object.keys(c.players);
  if (keys.length !== squad.length || !squad.every(id => Object.hasOwn(c.players, id))) return false;
  if (!keys.every(id => validState(c.players[id]))) return false;
  if (!Array.isArray(c.tactics) || !c.tactics.every(id => Object.hasOwn(cardById, id)) || new Set(c.tactics).size !== c.tactics.length) return false;
  if (!Array.isArray(c.deck) || c.deck.length !== 8 || new Set(c.deck).size !== 8 || !c.deck.every(id => c.tactics.includes(id))) return false;
  if (validateLineup(squad.map(id => cardIn(c, id)), c.lineup) !== null) return false;
  const p = c.pending;
  if (!isObj(p) || !Array.isArray(p.offers)) return false;
  if (p.reward !== undefined && !(Array.isArray(p.reward) && p.reward.every(validPrize))) return false;
  if (p.event !== undefined && !(isObj(p.event) && intIn(p.event.id, 45, 60))) return false;
  if (p.report !== undefined && !(Array.isArray(p.report) && p.report.every(x => typeof x === 'string'))) return false;
  for (const o of p.offers) if (!isObj(o) || !isStr(o.id) || !baseCards.has(o.player) || !clubIds.includes(o.club) || !intIn(o.amount, 0, 1e9)) return false;
  if (!isObj(c.counters) || !Object.values(c.counters).every(isInt)) return false;
  if (!Array.isArray(c.done) || !c.done.every(isStr)) return false;
  if (!Array.isArray(c.finance) || !c.finance.every(f => isObj(f) && isStr(f.kind) && isInt(f.amount) && typeof f.note === 'string')) return false;
  if (!Array.isArray(c.history) || !c.history.every(h => isObj(h) && isInt(h.seasonNo) && typeof h.outcome === 'string' && clubIds.includes(h.champion))) return false;
  if (!Array.isArray(c.recentEvents) || !c.recentEvents.every(e => intIn(e, 45, 60))) return false;
  if (c.leak !== undefined && typeof c.leak !== 'boolean') return false;
  return true;
}

/** 导出文件内容（I 节）。 */
export const exportCareer = (c: Career) =>
  JSON.stringify({ game: 'pixel-football', kind: 'career', version: 1, career: c });
/** 导入：文件头和经营档都合法才返回。 */
export function importCareer(text: string): Career | null {
  let x: { game?: unknown; kind?: unknown; version?: unknown; career?: unknown };
  try { x = JSON.parse(text); } catch { return null; }
  if (!isObj(x) || x.game !== 'pixel-football' || x.kind !== 'career' || x.version !== 1) return null;
  return deserializeCareer(JSON.stringify(x.career));
}
/** 文件名只用 ASCII：Chromium 会忽略含中文的 download 文件名（实测变成 "download"）。 */
export const exportName = (c: Career) => `pixel-football-${c.club}-s${c.seasonNo}.json`;

/** 经营里的随机种子（A 节）。 */
export const careerSeed = (c: Career, purpose: string) => mix(c.seed, `${c.seasonNo}:${purpose}`);
