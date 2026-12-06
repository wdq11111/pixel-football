// 36 队元数据（规格 squad-v1.md A、B6 节）。中文名与档位照需求文档「赛季结构」表；
// base = 实力基准（首发平均总评目标，Claude 估算）；formation = 常用阵型（就近取引擎的 5 种）；uefa = 欧足联官网球队编号。
import type { Formation } from '../sim/types';

export interface ClubInfo {
  id: string; name: string; short: string; tier: 1 | 2 | 3 | 4; base: number; formation: Formation; uefa: number;
  /** 协会（国家）代码，抽签同协会回避用（规格 season-v1.md A 节）。 */
  country: string;
}
const country: Record<string, string> = {
  liverpool: 'ENG', mancity: 'ENG', arsenal: 'ENG', astonvilla: 'ENG', manutd: 'ENG',
  real: 'ESP', barcelona: 'ESP', atletico: 'ESP', betis: 'ESP', villarreal: 'ESP',
  bayern: 'GER', dortmund: 'GER', leipzig: 'GER', stuttgart: 'GER',
  inter: 'ITA', roma: 'ITA', napoli: 'ITA', como: 'ITA',
  psg: 'FRA', lille: 'FRA', lens: 'FRA', sporting: 'POR', porto: 'POR', psv: 'NED', feyenoord: 'NED',
  galatasaray: 'TUR', fenerbahce: 'TUR', bodo: 'NOR', viking: 'NOR', brugge: 'BEL', shakhtar: 'UKR',
  slavia: 'CZE', lask: 'AUT', sabah: 'AZE', slovan: 'SVK', aek: 'GRE',
};
const c = (id: string, name: string, short: string, tier: ClubInfo['tier'], base: number, formation: Formation, uefa: number): ClubInfo =>
  ({ id, name, short, tier, base, formation, uefa, country: country[id] });

export const clubInfo: readonly ClubInfo[] = [
  c('psg', '巴黎圣日耳曼', '巴黎', 1, 85, '4-3-3', 52747),
  c('bayern', '拜仁', '拜仁', 1, 85, '4-2-3-1', 50037),
  c('real', '皇马', '皇马', 1, 86, '4-3-3', 50051),
  c('liverpool', '利物浦', '利物浦', 1, 85, '4-2-3-1', 7889),
  c('inter', '国米', '国米', 1, 83, '3-5-2', 50138),
  c('mancity', '曼城', '曼城', 1, 85, '4-2-3-1', 52919),
  c('arsenal', '阿森纳', '阿森纳', 1, 86, '4-3-3', 52280),
  c('barcelona', '巴萨', '巴萨', 1, 86, '4-2-3-1', 50080),
  c('atletico', '马竞', '马竞', 1, 83, '4-4-2', 50124),
  c('astonvilla', '阿斯顿维拉', '维拉', 2, 79, '4-2-3-1', 52683),
  c('manutd', '曼联', '曼联', 2, 80, '3-5-2', 52682),
  c('dortmund', '多特蒙德', '多特', 2, 80, '3-5-2', 52758),
  c('roma', '罗马', '罗马', 2, 79, '3-5-2', 50137),
  c('sporting', '葡萄牙体育', '葡体', 2, 78, '3-5-2', 50149),
  c('porto', '波尔图', '波尔图', 2, 78, '4-3-3', 50064),
  c('brugge', '布鲁日', '布鲁日', 2, 75, '4-2-3-1', 50043),
  c('psv', '埃因霍温', '埃因霍温', 2, 76, '4-3-3', 50062),
  c('betis', '皇家贝蒂斯', '贝蒂斯', 2, 77, '4-2-3-1', 52265),
  c('feyenoord', '费耶诺德', '费耶诺德', 3, 76, '4-3-3', 52749),
  c('lille', '里尔', '里尔', 3, 77, '4-2-3-1', 75797),
  c('napoli', '那不勒斯', '那不勒斯', 3, 82, '4-3-3', 50136),
  c('leipzig', 'RB 莱比锡', '莱比锡', 3, 79, '4-4-2', 2603790),
  c('villarreal', '比利亚雷亚尔', '黄潜', 3, 79, '4-4-2', 70691),
  c('shakhtar', '顿涅茨克矿工', '矿工', 3, 74, '4-3-3', 52707),
  c('galatasaray', '加拉塔萨雷', '加拉塔', 3, 79, '4-2-3-1', 50067),
  c('bodo', '博德闪耀', '博德', 3, 74, '4-3-3', 59333),
  c('fenerbahce', '费内巴切', '费内', 3, 78, '4-2-3-1', 52692),
  c('slavia', '布拉格斯拉维亚', '斯拉维亚', 4, 73, '3-5-2', 52498),
  c('stuttgart', '斯图加特', '斯图加特', 4, 78, '4-2-3-1', 50107),
  c('lask', '林茨（LASK）', '林茨', 4, 69, '3-5-2', 63405),
  c('como', '科莫', '科莫', 4, 77, '4-2-3-1', 79946),
  c('lens', '朗斯', '朗斯', 4, 76, '3-5-2', 52277),
  c('sabah', '萨巴赫', '萨巴赫', 4, 66, '4-2-3-1', 2609356),
  c('viking', '维京', '维京', 4, 67, '4-3-3', 52319),
  c('slovan', '布拉迪斯拉发斯洛万', '斯洛万', 4, 68, '4-3-3', 52797),
  c('aek', '雅典 AEK', 'AEK', 4, 72, '4-2-3-1', 50129),
];
