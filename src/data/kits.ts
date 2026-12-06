// 36 队主客场球衣（规格 squad-v1.md D 节）：上衣色族 / 短裤色族 / 袜子色族。全部取自 48 色调色板。
// 按球队真实主色就近选；条纹、拼色不画。
export const families = {
  red: ['#F63226', '#B83324', '#851621'],
  claret: ['#B83324', '#851621', '#2D1D22'],
  white: ['#FBF6E1', '#D0D7C8', '#AFBEB6'],
  sky: ['#949BAE', '#597EAE', '#3B537A'],
  royal: ['#597EAE', '#2E53D3', '#1B3F75'],
  navy: ['#3B537A', '#113063', '#02163E'],
  yellow: ['#FCEAA6', '#F9D930', '#B98C4D'],
  black: ['#3F4352', '#111517', '#040612'],
  green: ['#63AE18', '#37861C', '#1C5824'],
  orange: ['#F9AF5A', '#F08939', '#C86832'],
  grey: ['#AFBEB6', '#7F8082', '#5E5854'],
  teal: ['#1EABA0', '#13827C', '#15656E'],
} as const;
export type Family = keyof typeof families;
/** [上衣, 短裤, 袜子] */
export type KitSpec = readonly [Family, Family, Family];
export const clubKits: Record<string, { home: KitSpec; away: KitSpec }> = {
  psg: { home: ['navy', 'navy', 'navy'], away: ['white', 'white', 'white'] },
  bayern: { home: ['red', 'red', 'red'], away: ['white', 'white', 'white'] },
  real: { home: ['white', 'white', 'white'], away: ['navy', 'navy', 'navy'] },
  liverpool: { home: ['red', 'red', 'red'], away: ['teal', 'teal', 'teal'] },
  inter: { home: ['royal', 'black', 'black'], away: ['white', 'white', 'white'] },
  mancity: { home: ['sky', 'white', 'sky'], away: ['navy', 'navy', 'navy'] },
  arsenal: { home: ['red', 'white', 'white'], away: ['yellow', 'navy', 'yellow'] },
  barcelona: { home: ['claret', 'navy', 'navy'], away: ['yellow', 'yellow', 'yellow'] },
  atletico: { home: ['red', 'navy', 'red'], away: ['navy', 'navy', 'navy'] },
  astonvilla: { home: ['claret', 'white', 'sky'], away: ['sky', 'sky', 'sky'] },
  manutd: { home: ['red', 'white', 'black'], away: ['white', 'white', 'white'] },
  dortmund: { home: ['yellow', 'black', 'yellow'], away: ['black', 'black', 'black'] },
  roma: { home: ['claret', 'claret', 'claret'], away: ['white', 'white', 'white'] },
  sporting: { home: ['green', 'black', 'green'], away: ['black', 'black', 'black'] },
  porto: { home: ['royal', 'royal', 'royal'], away: ['orange', 'orange', 'orange'] },
  brugge: { home: ['navy', 'black', 'navy'], away: ['white', 'white', 'white'] },
  psv: { home: ['red', 'white', 'red'], away: ['black', 'black', 'black'] },
  betis: { home: ['green', 'white', 'green'], away: ['navy', 'navy', 'navy'] },
  feyenoord: { home: ['red', 'black', 'black'], away: ['black', 'black', 'black'] },
  lille: { home: ['red', 'navy', 'red'], away: ['white', 'white', 'white'] },
  napoli: { home: ['sky', 'white', 'sky'], away: ['white', 'white', 'white'] },
  leipzig: { home: ['white', 'red', 'white'], away: ['navy', 'navy', 'navy'] },
  villarreal: { home: ['yellow', 'yellow', 'yellow'], away: ['navy', 'navy', 'navy'] },
  shakhtar: { home: ['orange', 'black', 'orange'], away: ['white', 'white', 'white'] },
  galatasaray: { home: ['red', 'red', 'yellow'], away: ['yellow', 'yellow', 'yellow'] },
  bodo: { home: ['yellow', 'yellow', 'yellow'], away: ['black', 'black', 'black'] },
  fenerbahce: { home: ['navy', 'white', 'navy'], away: ['yellow', 'navy', 'yellow'] },
  slavia: { home: ['white', 'red', 'red'], away: ['red', 'red', 'red'] },
  stuttgart: { home: ['white', 'white', 'white'], away: ['red', 'red', 'red'] },
  lask: { home: ['black', 'black', 'black'], away: ['white', 'white', 'white'] },
  como: { home: ['royal', 'royal', 'royal'], away: ['white', 'white', 'white'] },
  lens: { home: ['yellow', 'black', 'yellow'], away: ['black', 'black', 'black'] },
  sabah: { home: ['royal', 'white', 'royal'], away: ['white', 'white', 'white'] },
  viking: { home: ['navy', 'white', 'navy'], away: ['white', 'white', 'white'] },
  slovan: { home: ['sky', 'sky', 'sky'], away: ['navy', 'navy', 'navy'] },
  aek: { home: ['yellow', 'black', 'black'], away: ['black', 'black', 'black'] },
};
/** 门将色（规格 D 节）：按顺序挑第一个不撞色的。 */
export const keeperFamilies: readonly Family[] = ['yellow', 'green', 'orange', 'teal', 'grey', 'black', 'red', 'sky', 'white', 'royal', 'claret', 'navy'];
