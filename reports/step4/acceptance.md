# 第 4 步验收对照（规格 `docs/specs/squad-v1.md`）

2026-12-06，分支 `claude/project-thread-mv6zh5`。`npm test` 95 项全过（约 3 分钟）；`npm run squad-check`、`npm run game-check` 全过。

| # | 验收标准 | 结果 | 证据 |
|---|---|---|---|
| 1 | 引擎兼容：原测试与金标准不变；`teams` 输入逐项生效；带 `teams` 的比赛确定、可重放 | ✓ 自动 | `tests/teams.test.ts`、`tests/engine-effects.test.ts`（金标准）、`tests/sim.test.ts` |
| 2 | 数据：36 队与档位表一致；人数/位置/号码/名字/总评范围；第 1 档首发均分比第 4 档高 ≥ 8 | ✓ 自动 | `tests/data.test.ts`；`reports/step4/clubs.txt`（第 1 档 85.1、第 4 档 71.4）。雅典 AEK 官网名单只有 22 人，按规格全收 |
| 3 | 卡片：属性 0–99、总评回算相等、生成确定、稀有度分档、等级/状态加成 | ✓ 自动 | `tests/roster.test.ts`（总评 45–95 × 4 位置 × 3 个名字全量检查） |
| 4 | 阵容：8 种错误各有原因；36 队 × 5 阵型自动选阵合法；交换不会让位置总评之和多 3 以上 | ✓ 自动 | `tests/roster.test.ts`、`tests/data.test.ts` |
| 5 | 换算与适配：与 C1 公式一致；勉强/不适合位置有效属性 −4/−10 | ✓ 自动 | `tests/roster.test.ts` |
| 6 | 平衡：E 节 1–5 | ✓ 自动 | `tests/squad-balance.test.ts`；`reports/step4/balance.txt`（校准系数 0.65：皇马对萨巴赫胜率 82.5%；最佳阵容对替补 +31.5；对后卫前锋对调 +40.0；第 1 档互踢场均 2.27 球、平局 25.5%；第 1 档对第 4 档场均 2.39 球；单场最慢约 0.1 秒） |
| 7 | 球衣：全部调色板颜色；1260 种对阵撞色处理后都 ≥ 120 | ✓ 自动 | `tests/kits.test.ts` |
| 8 | 浏览器检查 a–h | ✓ 自动 | `reports/step4/squad-check.txt`，截图 `reports/step4/check-*.png` |
| 9 | 禁用函数：`src/sim`（含 `roster.ts`）与 `src/data` 为 0 处 | ✓ 自动 | `tests/data.test.ts`、`tests/coach.test.ts`（验收 12） |
| 10 | iPad 实机（组阵手感、卡片清晰度、名牌可读性） | 待用户 | — |

## 备注
- 第 3 步 `game-check` 已改为先走赛前三步，全部通过（`reports/step3/game-check.txt`）；默认对阵（阿森纳对拜仁，种子 42）那一段没进球，进球定格检查按脚本设计跳过，进球定格本身由 `tests/render-anim.test.ts` 覆盖。
- 规格里写明的调整：缺省总评估算规则（B6）、门将色顺序放宽到全部色族（D）、校准系数 k = 0.65（C1）。
