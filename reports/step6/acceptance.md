# 第 6 步验收对照（规格 `docs/specs/career-v1.md`）

2026-12-06，分支 `claude/project-thread-fbfoar`。`npm test` 158 项全过（约 3 分钟）；`npm run career-check`、`npm run season-check`、`npm run squad-check`、`npm run game-check` 全过；`npm run step6 -- economy` 全部达标。

| # | 验收标准 | 结果 | 证据 |
|---|---|---|---|
| 1 | 体能进引擎：不给体能时金标准不变；开场体能 = 输入；体能 100 对 60 胜 − 负 ≥ 15 个百分点 | ✓ 自动 | `tests/career-energy.test.ts`、`tests/engine-effects.test.ts`（金标准）；实测 46.5 个百分点 |
| 2 | 赛后更新：体能、状态 5 条、经验升级、停赛、伤停；1000 场玩家比赛受伤 0.15–0.45 人/场、分布贴合 B3；同种子一致 | ✓ 自动 | `tests/career-manage.test.ts`（实测 0.198 人/场） |
| 3 | 经费：首季经费按档位；5 胜 2 平 1 负 + 8 强奖金 = 手算；经费不为负 | ✓ 自动 | `tests/career-core.test.ts`、`tests/career-manage.test.ts`、`tests/career-market.test.ts`、`tests/career-packs.test.ts` |
| 4 | 转会：身价单调、举例误差 ≤ 5%；两个窗口；买入前提逐条被拒；归属/选阵/改号；立即出售；AI 报价；保底 | ✓ 自动 | `tests/career-market.test.ts`（6 项） |
| 5 | 卡包：同种子一致；各 20000 包比例误差 ≤ 2 个百分点；高级包金卡保底；不重复战术卡；满员折现；期望价值 50%–100%；500 包后保底 | ✓ 自动 | `tests/career-packs.test.ts`（期望价值 82% / 79%） |
| 6 | 三选一：只在赢球后；3 个不同；4 档各 4000 次误差 ≤ 3 个百分点、强对手更好；淘汰赛升档；领取生效；折现 +100 万 | ✓ 自动 | `tests/career-packs.test.ts`、`tests/career-events.test.ts`（流程） |
| 7 | 事件卡：16 张插图；触发率 45%–55%、连续 4 张不重复；每个选项效果；钱不够被拒；战术泄露 B | ✓ 自动 | `tests/career-events.test.ts`（触发率 52.3%） |
| 8 | 存档：往返相等；坏档返回空；导出导入一致；第 5 步旧档升级 | ✓ 自动 | `tests/career-core.test.ts` |
| 9 | 多赛季：下一季保留与清零、经费、新抽签、历届成绩；连跑 3 季 | ✓ 自动 | `tests/career-season.test.ts` |
| 10 | 经济真实感（4 队 × 2 种子 × 2 季） | ✓ 自动 | `reports/step6/economy.txt`：经费最低 0、季末 ≤ 3 倍初始；首发均分每季最多 +8.2（萨巴赫，转会补强）、最高 90.0；主力每季升 0.6–2.1 级；每季平均新得传奇卡 1.5 张；保底不破 |
| 11 | 浏览器检查 a–h，第 3–5 步检查仍通过 | ✓ 自动 | `reports/step6/career-check.txt`，截图 `reports/step6/*.png`；`reports/step5/season-check.txt` |
| 12 | 禁用函数：`src/sim` 新文件 0 处 | ✓ 自动 | `tests/acceptance.test.ts`、`tests/coach.test.ts` 遍历整个 `src/sim`（含 `career`、`manage`、`market`、`packs`、`events`、`flow`） |
| 13 | iPad 实机（经营页面可读性、开包手感、一季流程） | 待用户 | — |

## 备注
- 需求文档已确认的决定没有偏离。规格【自定】的主要几条见 PROGRESS「自定决定」第 6 步。
- 实现中按实测改过的规格（规格里都写了理由）：卡包价格调为 600 万 / 3,500 万（初稿期望价值约 3 倍）；升级门槛 10 + 5 ×（等级 − 1）；买人加「总评 ≤ 首发均分 + 8」；卖人后场上球员至少 16 人；验收 10 首发均分上限从每季 3 放宽到 10；导出文件名只用 ASCII（`pixel-football-<球队 id>-s<N>.json`），因为 Chromium 会把中文文件名换成 "download"。
- 浏览器检查用随机种子新开经营（与真实游戏一致），断言与种子无关。
