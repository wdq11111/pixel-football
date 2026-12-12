# 第 3 步验收对照（规格 docs/specs/iso-pixel-v1.md）

2026-12-06，分支 `claude/project-thread-n8tpbs`。`npm test` 79 项全过；`npm run game-check` 全过（结果 `game-check.txt`）；第 2 步 `viewer-check` 复跑通过。

| # | 验收 | 结果 | 证据 |
|---|---|---|---|
| 1 | 模拟不动 | ✓ `src/sim/` 与第 2 步收尾提交 ae66abb 相比零改动；金标准与原有测试全过 | `git diff ae66abb -- src/sim` 为空；`npm test` |
| 2 | 投影 | ✓ 往返误差 < 1e-9，角旗/中点公式一致，深度键单调 | `tests/render-iso.test.ts` |
| 3 | 球场位图 | ✓ 只用 48 色、背景铺满、线点位置、12 条条纹交替、远侧看台/近侧无、阴影带 | `tests/render-pitch.test.ts`，`pitch.png` |
| 4 | 小人 | ✓ 8×8 帧数对表、无裁切、不悬空、外沿轮廓、帧与朝向互不相同、只用调色板、蓝红色差 > 150 | `tests/render-sprites.test.ts`，`sprites.png` |
| 5 | 动画器 | ✓ 种子 3 整场（3-1）逐 tick：出脚/抢断/扑救/犯规/进球对应动作，8 种动作全出现，跑动朝向对齐 98.7%，两次哈希一致 | `tests/render-anim.test.ts` |
| 6 | 镜头 | ✓ 跟球 100% 帧球在中间 70%；双指定点误差 < 0.5 像素；缩放有界；全场四角在内（iPad 与手机两种视口） | `tests/render-camera.test.ts` |
| 7a | 单文件离线 | ✓ 一个内联脚本、无外部请求、无报错 | `game-check.txt` |
| 7b | 缓冲区只含调色板 | ✓ 3 个时刻全图检查，0 个调色板外像素 | 同上 |
| 7c | 点人轮盘 + 冷却 | ✓ | 同上 |
| 7d | 拖卡、点卡、紧逼核心落点 | ✓ 目标就是落点上的对方球员 | 同上 |
| 7e | 双指缩放 + 全场 | ✓ zoom 2.27 → 5.00，中点漂移 0 像素 | 同上，`game-zoom.png`、`game-full.png` |
| 7f | 战术抽屉 | ✓ | 同上 |
| 7g | 中场暂停、踢完全场、终场浮层 | ✓ | `game-halftime.png`、`game-final.png` |
| 7h | 可点 ≥ 44、无横向滚动 | ✓ 赛前、比赛中、抽屉展开时都检查 | `game-check.txt` |
| 7i | 画面不改模拟 | ✓ 页面 `getReplay()` 在 Node 重放，终场 `hashMatch` 一致 | 同上 |
| 7j | 手机横屏 844×390 | ✓ 画面可见高度 60% | `game-phone.png` |
| 7k | 截图 | ✓ `game-intro / follow / zoom / full / goal / halftime / final / phone.png` | `reports/step3/` |
| 8 | 性能 | ✓ 无头 Chromium dpr 2：单帧绘制中位数 0.5 ms、95 分位 0.6 ms（门槛 8 / 16 ms） | `game-check.txt` |
| 9 | 禁用函数 | ✓ `src/sim` 禁用函数 0 处；`src/render` 无 Math.random / Date | grep |
| 10 | iPad 实机 | 待用户 | 打开 `game.html` 试玩 |

另：进球定格（模拟暂停 2.5 秒、画面停在进球前一 tick 播庆祝）也在 `game-check` 里自动检查。
