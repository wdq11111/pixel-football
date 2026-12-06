# 进度

## 已完成
- 2026-12-06 需求确认，需求文档与美术提示词定稿
- 2026-12-06 美术第 1 轮：65 张原图生成并通过验收，存于 `assets/raw/`（风格定稿；卡牌插图目标尺寸改为 128×128）
- 2026-12-06 仓库建立，写好工作规则与两份规格

- 2026-12-06 接入用户自己搭的引擎与美术包（用户用 GPT 做的）：
  - 引擎：`src/`、`scripts/batch.ts`、`tests/`、`viewer.html`（构建产物）、`reports/engine/`（用户附的原始测试输出）。已在本仓库重跑：9 个测试全过，`npm run build` 通过，`src/sim` 禁用函数 0 处，单场 84ms。覆盖引擎 1a–1e（规格验收 1–10，其中 10 的 iPad 实机待用户确认）。
  - 美术：`assets/pixel/`（65 张像素图 + `palette.json`，我核对：尺寸、48 色、无半透明均符合）、`tools/pixelizer.html`、`docs/art/`（提示词、验证记录、6 张对比图）。覆盖像素化步骤的 1–5、7；缺命令行脚本。
  - 原 1–7 队列项因此全部划掉；脚手架分支 `claude/project-thread-n0apfh` 已被用户的工程取代，不再合并。

- 2026-12-06 引擎收尾：press-high 的 1.88 秒查明是 `reports/engine/batch.txt` 里一次机器停顿的偶发值，不是热点：本地同样 500 场最慢 ≤ 100ms（seed 1 只是预热），三次复跑无一场超 100ms，故不改引擎。新增 `tests/acceptance.test.ts`，把规格验收 3/4/5/7/8/9 写成会自动失败的断言（1/2/6 原本就在 sim.test.ts），`npm test` 16 项全过，约 108 秒。
- 2026-12-06 像素化脚本：`scripts/pixelize.ts`（+ `scripts/png.ts`）。算法直接从 `tools/pixelizer.html` 取出执行，所以与网页同一份；`npm run pixelize` 输出 65 张 PNG + palette.json，与 `assets/pixel/` 66 个文件逐字节一致（PNG 编码复刻成 pngjs 的滤波规则 + zlib level1/Z_RLE，已核对）。`tests/pixelize.test.ts` 自动验证。

- 2026-12-06 第 2 步规格 `docs/specs/command-cards-v1.md`。
- 2026-12-06 第 2 步 2.1–2.3：引擎加 18 个战术加成键 + `Modifier.trigger`；`tests/golden-engine.json` 存了改前 hash，改后不出牌逐位一致（`tests/engine-effects.test.ts`）；`src/sim/cards.ts` 24 张卡 + `tests/cards-data.test.ts`。`npm test` 21 项全过。
- 2026-12-06 第 2 步 2.4：`src/sim/match.ts` 比赛层（能量、手牌循环、三类卡、同组互斥、紧逼核心、指令/战术/换人限制、hashMatch、重放）；`tests/match.test.ts` 覆盖验收 2–6、8，全过。`coach.ts` 先放空壳。
- 2026-12-06 第 2 步 2.5：`tests/cards.test.ts` 24 张卡逐张 A/B（100 种子、同种子对照）全部达标，报告 `reports/step2/cards.txt`（`npm run step2 -- cards`）。调参：冷静控场加新键 safe（单纯加传球属性不提高成功率）、防守反击冲刺 +15、角球头槌 cross 0.22；紧逼核心阈值改为「≤ 8 米且比对照近 ≥ 15 米」（引擎盯人每 5 tick 重定目标，平均贴身约 7 米，原定 4 米不现实；改引擎会破坏金标准）。
- 2026-12-06 第 2 步 2.6：`src/sim/coach.ts` 教练 AI（easy/normal/hard + 平衡用的 cardless）。实测 500 场：normal 对 cardless 胜−负 +16.0；hard 对 easy +13.6；hard 对 hard 场均 3.32 球、平局 19.4%、单队射门 14.1、AI 命令被拒 0、单场最慢约 0.3 秒。测试：`tests/coach*.test.ts`。为此逐张测了卡的「整场连打净收益」，把为负的（低位防守、边路突破、伪九号、门将出击）和过强的（越位陷阱、二点球争抢）改了数值/费用，规格 D6 记了方法和理由；24 张卡 A/B 仍全部达标。
- 2026-12-06 第 2 步 2.7–2.8：观察器改成「实时指挥」版（`viewer.html` 单文件 620KB，24 张像素卡图内联）：选对手难度、卡组编辑（存在浏览器本地）、能量条、手牌 + 下一张、拖卡或点卡再点球场出牌、紧逼核心拖到对方球员、点我方球员弹指令轮盘（显示冷却和名额）、战术冷却、换人 n/5、中场自动暂停、进球/红黄牌 0.25× 慢放 2 秒。原来能手动改红队战术的侧栏去掉了（红队归教练 AI）。`npm run viewer-check` 在离线 Chromium 里自动走一遍（拖卡、点卡、轮盘冷却、中场暂停、44px 触控），截图在 `reports/step2/`。
- 2026-12-06 第 2 步 2.9 收尾：`docs/engine-README.md` 补比赛层接口；逐条对照验收写在 `reports/step2/acceptance.md`，14 条里 13 条自动验证通过，第 14 条只差 iPad 实机。`npm test` 58 项全过（约 174 秒）。**第 2 步完成。**
- 2026-12-06 写第 3 步规格 `docs/specs/iso-pixel-v1.md`（等距投影、球场位图、骨架生成像素小人、动画器、镜头、触屏界面、10 条验收），拆成 3.1–3.8。
- 2026-12-06 第 3 步 3.1：`src/render/iso.ts`（2:1 等距投影/反投影/深度键/屏幕 8 方向）、`camera.ts`（跟球带前瞻与平滑、双指缩放定点、拖动转自由模式 4 秒后恢复、全场切换、关键时刻特写）、`palette.ts`（48 色 + 整数哈希）。`tests/render-iso.test.ts`、`render-camera.test.ts` 全过：种子 42 整场 hard 对 hard，跟球时 100% 帧球在可见区中间 70%。
- 2026-12-06 第 3 步 3.2：`src/render/pitch.ts` 生成 1378×824 的调色板索引位图两层（背景：草皮 12 条条纹 + 草纹、白线、远侧两面阶梯看台和观众、阴影带、远侧广告牌和球门、三个角旗；前景：近侧球门、广告牌、角旗），约 70 ms。`npm run step3 -- sheets` 出 `reports/step3/pitch.png`。`tests/render-pitch.test.ts` 5 项全过（验收 3）。

## 下一步（按顺序，从上往下取）
第 3 步「等距像素画面」，规格 `docs/specs/iso-pixel-v1.md`：
1. **3.3 像素小人**：`src/render/sprites.ts`、`kits.ts`（骨架 → 8 方向 × 8 动作）+ `tests/render-sprites.test.ts`（验收 4）+ 动作表 `reports/step3/sprites.png`。
2. **3.4 动画器**：`src/render/anim.ts` + `tests/render-anim.test.ts`（验收 5）。
3. **3.5 画面页**：`game.dev.html` + `src/game/`（小缓冲区、插值、深度排序、跟球镜头、名牌），构建出单文件 `game.html`；先能看完整场。
4. **3.6 触屏操作**：卡栏拖卡/点卡、点人轮盘、双指缩放/拖动/全场、战术抽屉、赛前/中场/终场浮层、关键时刻特写、手机横屏布局。
5. **3.7 浏览器检查**：`tests/game-check.cjs`（验收 7、8），截图到 `reports/step3/`。
6. **3.8 收尾**：`reports/step3/acceptance.md` 逐条对照、README 补说明。
- **用户待办**：iPad 实机打开 `viewer.html` 试玩出牌、拖卡、指令轮盘（第 2 步验收 14 的实机部分），以及 `tools/pixelizer.html`（像素化验收 6）；第 3 步完成后再试 `game.html`。

## 自定决定（用户不在期间，Claude 自行决定，可改）
- 2026-12-06 第 2 步规格里需求没写清的数值和规则都由 Claude 定，规格中标【自定】：「30 秒」按现实秒（600 tick）；能量 10 点上限、每 10 秒回 1 点、开场 4 点；卡组 8 张、手牌 4 张循环；同组卡互斥；指令每人 20 秒冷却、每队同时最多 3 人；战术字段 10 秒冷却；换人最多 5 次；「专注防守」用已有的坚守位置 + 低位防守卡覆盖，不另做。未改动需求文档里已确认的 15 项决定。

- 2026-12-06 第 3 步：画面技术改用浏览器自带 Canvas 2D，不用需求里建议的 PixiJS/Phaser（建议方案，非已确认决定）。理由：像素图「小缓冲区 + 最近邻放大」用 Canvas 2D 最直接，22 人贴图远够 60 帧；不加依赖、保持单文件；渲染逻辑可在 Node 逐像素测试。其余【自定】见规格：投影比例 S=6/H=12（人物放大约 1.8 倍）、看台只在远侧两边、广告牌用虚构色块、骨架生成小人、名牌先显示号码、关键时刻镜头拉近。第 2 步 `viewer.html` 保留为调试工具，新画面是 `game.html`。

## 遇到的问题
- 引擎 v1 几乎不产生角球和界外球（50 场平均：角球 0、界外球 0、任意球 2、球门球 14）。门将扑出和封堵都把球弹回场内，所以底线出界几乎都是进攻方最后触球。第 2 步不改（要保持金标准不变），已在规格里调整两张定位球卡；建议第 7 步打磨时补上。

## 备注
- 2026-12-06 前曾把引擎任务发给 GPT Astra、像素化任务发给 GPT Sol；用户已停用 GPT。若之后仍收到它们的回传，可作为参考代码对照规格验收后取用，否则全部由 Claude 自己做。
