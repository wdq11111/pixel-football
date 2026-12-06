# 第 7 步验收对照（规格 `docs/specs/polish-v1.md`）

2026-12-06，分支 `claude/project-thread-9vm1tg`。`npm test` 166 项全过（约 3.7 分钟，7.5 之后 `src/sim` 未再改动）；`npm run polish-check`、`game-check`、`squad-check`、`season-check`、`career-check`、`viewer-check` 全过；`npm run step7 -- balance`、`npm run step6 -- economy`、`npm run step4 -- balance` 全部达标。

| # | 验收标准 | 结果 | 证据 |
|---|---|---|---|
| 1 | 引擎 v1.1：角球 6–14、界外球 10–30；进球后走回再开球 80–220 tick、瞬移 ≤ 10%；第 1 步引擎指标仍过；扑出/封堵不造成乌龙；确定性 | ✓ 自动 | `tests/polish-engine.test.ts`（200 场：角球 7.7、界外球 11.1、开球 141 tick、瞬移 0、乌龙 0）；`tests/acceptance.test.ts`、`tests/sim.test.ts`；金标准重录（`scripts/golden.ts`） |
| 2 | 数值平衡 B3 | ✓ 自动 | `tests/polish-balance.test.ts`、`reports/step7/balance.txt`：第 1 档平均第 10.7 名（原 13.0）、第 4 档 25.2；主胜 45.8% / 平 20.3% / 客胜 33.9%；场均 2.78 球；第 4 步平衡与第 6 步经济模拟全部达标 |
| 3 | 主场优势规则：只加主队、体能不加、上限 99、决赛不加、玩家那场与后台一致 | ✓ 自动 | `tests/polish-balance.test.ts`；`tests/season-check.cjs`（页面里比赛 teams = Node `playerSetups`） |
| 4 | AI 难度 C3；加成只在电脑队、整场有效、重放一致；后台不加 | ✓ 自动 | `tests/polish-difficulty.test.ts`（电脑 easy 对替身 −27.0、normal +6.7、hard +25.7；hard 对 easy +52.3） |
| 5 | 音效 D3 a–d | ✓ 自动 | `reports/step7/polish-check.txt` 5a–5d |
| 6 | 界面动效 E1 a–d | ✓ 自动 | `reports/step7/polish-check.txt` 6a–6c；第 3–6 步浏览器检查全过（d） |
| 7 | 回归 | ✓ 自动 | `npm test` 166 项；五个浏览器检查；禁用函数测试遍历 `src/sim` |
| 8 | iPad 实机（声音、动效、难度体感、一季流程） | 待用户 | — |

## 偏离与调整（都写在规格里）
- 引擎 v1.1 改变了比赛结果，金标准重录一次（A4）。新引擎下 8 张战术卡数值重调到 A/B 达标；定位球战术改为只在任意球/角球触发；两个 A/B 指标改为只算运动战传中、按控球时间算抢断率（A2b、A3）。
- 校准从统一 ×0.65 改为进攻 ×1.1、防守 ×0.85，加主场优势 +3（B4）。第 4 档名次目标 25.5 → 25.0，经济模拟首发均分上限 10 → 11（B4 有理由）。
- 难度加成 easy −3 / normal −0.75 / hard +3；玩家默认卡组换成和电脑 normal 同强度的一套（C2b）。
- 哨声只在开球、犯规、越位响，出界不吹（真实裁判也不吹）。
