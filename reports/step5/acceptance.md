# 第 5 步验收对照（规格 `docs/specs/season-v1.md`）

2026-12-06，分支 `claude/project-thread-q3zrep`。`npm test` 119 项全过（约 3 分钟）；`npm run season-check`（连跑 4 次稳定）、`npm run squad-check`、`npm run game-check` 全过。

| # | 验收标准 | 结果 | 证据 |
|---|---|---|---|
| 1 | 抽签：200 个种子全部满足 B1；同种子一致；≥ 190 份不同；平均 < 200 毫秒、最慢 < 2 秒 | ✓ 自动 | `tests/season-draw.test.ts`（平均约 24 毫秒、最慢约 115 毫秒） |
| 2 | 赛程：8 轮 × 18 场、每队每轮 1 场、144 场各一次、无连续 3 主/3 客 | ✓ 自动 | `tests/season-draw.test.ts` |
| 3 | 积分榜：11 条排名规则逐条用例；胜平负积分 | ✓ 自动 | `tests/season-table.test.ts`（12 项） |
| 4 | 淘汰赛：附加赛/16 强配对、排名靠前方次回合主场、第 1/2 名分处两半区、总比分与点球晋级、决赛一场、一个冠军 | ✓ 自动 | `tests/season-flow.test.ts`（整季逐对核对 + 构造用例） |
| 5 | 点球大战：确定、必分胜负、5 轮内提前结束、突然死亡脚数相同、命中率 70%–82%、射门高者胜率高 | ✓ 自动 | `tests/season-sim.test.ts`（1000 次逐脚检查结构，命中率约 76%） |
| 6 | 后台模拟：与直接跑引擎一致；同种子整季一致；中途存读档接着跑一致；一整季 < 40 秒 | ✓ 自动 | `tests/season-sim.test.ts`、`tests/season-flow.test.ts`（一整季 189 场约 14 秒） |
| 7 | 真实感：场均 2.2–3.8 球；第 8 名 13–19 分、第 24 名 7–12 分；第 1 档比第 4 档平均名次靠前 ≥ 10；冠军来自第 1–3 档 | ✓ 自动 | `tests/season-realism.test.ts`；`reports/step5/season.txt`（2.47 球；14.8 分 / 8.7 分；13.0 对 25.1；冠军第 3、1 档） |
| 8 | 赛季流程：玩家每轮一场直到出局；出局后能跑到决赛；序列化往返相等；坏档返回空；17 个轮次名 | ✓ 自动 | `tests/season-flow.test.ts` |
| 9 | 浏览器检查 a–h | ✓ 自动 | `reports/step5/season-check.txt`，截图 `reports/step5/*.png`（后台一轮 17 场约 0.6 秒，进度更新 17 次） |
| 10 | 禁用函数：`src/sim/season.ts` 为 0 处 | ✓ 自动 | `tests/acceptance.test.ts`（验收 8）、`tests/coach.test.ts`（验收 12）都遍历整个 `src/sim`，含 `season.ts`、`campaign.ts` |
| 11 | iPad 实机（赛季主页可读性、积分榜滚动、一季流程） | 待用户 | — |

## 备注
- 需求文档已确认的决定没有偏离。规格【自定】的主要几条：淘汰赛平局直接点球（引擎没有加时）、后台场次用同一引擎跑满 90 分钟、不加主场优势、比赛中途关页面则本场重踢。
- 真实感达标但爆冷偏多（第 1 档平均名次 13.0，真实约 8–10），来自第 4 步校准系数 0.65 压缩了强弱差距；已记入 PROGRESS「遇到的问题」，留给第 7 步数值打磨。
- `season-check` 新赛季用随机种子（与真实游戏一致），断言都与种子无关；抽签结果与 Node 用同一种子重算比对。
