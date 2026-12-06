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

## 下一步（按顺序，从上往下取）
1. **等 Opus 出规格**：第 2 步「实时指挥 + 战术卡」（规格待写）。写好后再拆任务。
2. **用户待办**：iPad 实机打开 `viewer.html` 和 `tools/pixelizer.html`，确认可用（规格验收 10 / 像素化验收 6）。

## 遇到的问题
- 无

## 备注
- 2026-12-06 前曾把引擎任务发给 GPT Astra、像素化任务发给 GPT Sol；用户已停用 GPT。若之后仍收到它们的回传，可作为参考代码对照规格验收后取用，否则全部由 Claude 自己做。
