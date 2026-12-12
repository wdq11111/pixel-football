# 第 2 步验收对照（规格 docs/specs/command-cards-v1.md）

2026-12-06，本机 `npm test` 58 项全过（约 174 秒），`npm run viewer-check` 通过。

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | 引擎不回退 | 通过 | `tests/engine-effects.test.ts`：10 个种子 + 一场带 v1 命令的比赛，hashState 与改前金标准逐位一致 |
| 2 | 确定性与重放 | 通过 | `tests/match.test.ts`：10 个种子 hard 对 normal 两次哈希一致；14 条玩家命令的比赛每 600 tick 重放一致 |
| 3 | 能量 | 通过 | `tests/match.test.ts` |
| 4 | 手牌循环与卡组校验 | 通过 | `tests/match.test.ts` |
| 5 | 指令冷却/名额/取消/中场清零 | 通过 | `tests/match.test.ts` |
| 6 | 战术冷却、换人上限 | 通过 | `tests/match.test.ts` |
| 7 | 24 张卡逐张 A/B | 通过（24/24） | `tests/cards.test.ts`，明细 `reports/step2/cards.txt`；紧逼核心阈值改为 ≤ 8 米（理由见 PROGRESS.md） |
| 8 | 一次性、互斥、变阵回退、紧逼核心 | 通过 | `tests/match.test.ts`、`tests/engine-effects.test.ts` |
| 9 | 教练 AI 出牌量、零被拒、换人 ≤ 5 | 通过 | `tests/coach.test.ts`：normal 场均每队约 14.6 张，easy 约 12.5 张，被拒 0 |
| 10 | 平衡 | 通过 | normal 对 cardless 胜−负 +16.0；hard 对 easy +13.6（各 500 场） |
| 11 | 真实感不崩 | 通过 | hard 对 hard 500 场：场均 3.32 球、平局 19.4%、单队射门 14.1、单队最多 7 球、无 NaN、出界 ≤ 1 米 |
| 12 | 禁用函数 | 通过 | `tests/coach.test.ts` + `tests/acceptance.test.ts` 扫描 `src/sim` 全部文件，0 处 |
| 13 | 性能 | 通过 | 含两支教练 AI 单场最慢约 0.3 秒 |
| 14 | 观察器 | 自动部分通过；iPad 实机待用户 | `npm run viewer-check`：离线、0 外部请求、0 报错；点卡和拖卡都出牌；能量不足变灰；轮盘冷却；中场暂停；最小可点 44×44。截图 `viewer-halftime.png`、`viewer.png` |
