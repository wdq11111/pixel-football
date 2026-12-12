# 足球比赛引擎与调试观察器

解压后，直接用浏览器打开根目录的 `viewer.html`。选择种子，点击“重新开始”，然后点“开始”。这是自包含的离线文件，也可单独拷贝。比赛默认 1× 时约 6 分钟，4× 时约 90 秒。暂停时可以排入命令，继续时按输入顺序应用。

## 开发与验证

需要 Node.js 20.19 或以上版本和 npm。首次安装开发依赖需要访问 npm，已构建的观察器可离线使用。

```sh
npm ci
npm test
npm run batch -- all
npm run build
npm run dev -- --open /viewer.dev.html
```

Vite 以 `viewer.dev.html` 为开发入口，并将所有代码内联到 `dist/viewer.html`。只改模拟逻辑时也可独立运行 Node 测试。批量脚本支持 `equal`、`strength`、`possession`、`pressing`、`line` 子命令和可选的每组场次数，例如 `npm run batch -- equal 100`。默认种子为每组 1 至 N，战术对照组使用相同种子。控球率以双方实际持球时间为分母。跑动按仿真米数累计。后卫位置沿各自进攻方向统一坐标，下半场同样适用。体能消耗用全队累计消耗除以 11，按初始满体能百分比显示。计时包含创建比赛和推进所有 tick，等强组还同时逐 tick 审核球与球员状态。

`reports/` 内附统计、规则、构建、禁用函数扫描与离线浏览器检查的原始输出。可选浏览器检查需要 Playwright Core 和本地 Chromium，设置 `VIEWER_CHROMIUM` 指向该可执行文件后运行 `node --import tsx tests/viewer-check.cjs`。该测试用虚拟帧时间加速走完整场，触控尺寸为模拟横屏视口。

## 接口

```ts
import { Simulation, hashState, replay } from './src/sim/index';

const sim = new Simulation({ seed: 42 });
sim.queueCommand({ type: 'setFormation', team: 0, targetTick: 0, formation: '4-2-3-1' });
sim.queueCommand({
  type: 'playerInstruction', team: 0, targetTick: 0, playerId: 6, kind: 'forward_run',
});
while (sim.step()) {}
const recording = sim.getReplay();
const rerun = replay(recording.options, recording.commands);
while (rerun.step()) {}
console.assert(hashState(sim.state) === hashState(rerun.state));
```

- `targetTick` 从 0 开始，等于当前 tick 的指令在下一次 `step()` 开始执行。同一 tick 按入队顺序执行。过期或越出比赛范围的 tick 会抛错。
- 默认比赛可以使用 `replay({ seed }, sim.getCommandLog())`。自定义时长或测试队均值用 `getReplay()` 保留初始配置。哈希覆盖比赛状态和已有事件，外部待执行命令另存于日志。
- `state.events` 保存事件流。出界事件后记录判给哪队何种重开，实际发球会等开球人到位。界外球用带速度的传球近似。
- `getSnapshot()` 返回看板需要的独立快照。`getStats()` 返回两队统计。ID 0–17 属蓝队，18–35 属红队，显示号码 1–18。队伍接受统一数值均值或各属性均值。
- `playerInstruction` 的 `kind: null` 表示取消。换人清除该球员的指令，盯防目标离场也会移除对应盯防。已下场球员不能再次替换上场。
- 临时加成使用 `addModifier`，同队同 ID 会刷新并替换，其他 ID 可叠加。`pressing` 的有效数值范围是 0 到 2，各属性为 0 到 99。命令在应用时条件不成立会产出 `command_rejected` 事件。
- 本轮将球视为质点，未模拟点球、门柱反弹、裁判有利、伤停和补时。犯规在犯规地点判任意球，越位在向目标队友传球时直接判定。门将扑救由几何位置、来球力量和能力决定，脱手后球依然可争抢。

## 第 2 步：实时指挥 + 战术卡（`src/sim/match.ts`）

规格见 `docs/specs/command-cards-v1.md`。玩家操作都经比赛层 `Match` 校验，再变成引擎命令；引擎本身只多了可选的战术加成键（不出牌时与 v1 逐位一致，`tests/golden-engine.json` 守着）。

```ts
import { Match, hashMatch, replayMatch } from './src/sim/match';
import { presetDecks } from './src/sim/cards';

const match = new Match({
  seed: 42,
  decks: [[...presetDecks.player], [...presetDecks.normal]], // 各 8 张，不重复
  coaches: [null, 'normal'],                                // null = 玩家；easy / normal / hard / cardless
});
match.submit({ team: 0, tick: match.tick, type: 'playCard', handIndex: 0 });
match.submit({ team: 0, tick: match.tick, type: 'instruction', playerId: 6, kind: 'forward_run' });
while (match.step()) {}
const { options, commands } = match.getReplay();           // 只含玩家命令；教练 AI 重放时按种子重算
const rerun = replayMatch(options, commands);
while (rerun.step()) {}
console.assert(hashMatch(rerun) === hashMatch(match));
```

- 命令：`playCard`（`handIndex`，紧逼核心要 `targetPlayerId`）、`instruction`、`tactic`、`formation`、`substitute`。在 `tick` 开始时校验，不合格记 `rejected` 事件（`energy` / `cooldown` / `limit` / `subs` / `target` / `noop` …），不改任何状态。
- 界面预检：`canPlay`、`canInstruct`、`canTactic`、`canSubstitute`，返回 `{ ok, reason }`。
- 状态：`match.state.sides[team]`（能量单位、手牌、队列、生效中的卡、冷却、换人数），`match.state.events`（出牌/触发/到期/被拒）。引擎事件仍在 `match.sim.state.events`。
- 数值：能量 1 点 = 200 单位，每 tick +1，上限 10 点，开场 4 点；指令每人 400 tick 冷却、每队同时 3 人；战术字段 200 tick 冷却；换人 5 次；中场清零冷却。
- 报告与检查：`npm run step2 -- cards`（24 张卡 A/B，写 `reports/step2/cards.txt`）、`npm run viewer-check`（构建并在离线 Chromium 里自动操作观察器）。

## 第 3 步：等距像素画面（`game.html`）

规格见 `docs/specs/iso-pixel-v1.md`。直接用浏览器打开根目录的 **`game.html`**（单文件、断网可用），点「开始比赛」。模拟层一行没改，画面只读状态。

- 操作：把卡拖到球场上出牌（或点卡再点球场），紧逼核心拖到红衣球员身上；点蓝衣球员弹指令轮盘；双指缩放、单指拖动看别处（4 秒后自动回到跟球），电脑上用滚轮；右上「全场/跟球」切换；「☰」展开战术抽屉（战术、换人、对手难度、种子、卡组、重新开始）。进球时画面定格 2.5 秒播庆祝，红黄牌慢放并拉近。
- 代码：`src/render/`（纯逻辑，可在 Node 里测）= `iso.ts` 投影、`camera.ts` 镜头、`pitch.ts` 球场位图、`sprites.ts` 骨架生成像素小人、`kits.ts` 球衣、`anim.ts` 动画器、`palette.ts` 48 色；`src/game/` = 页面（`main.ts` 界面与循环、`render.ts` 绘制）。
- 画法：所有东西先画在「美术像素」小缓冲区里（只用调色板颜色，不用半透明），再最近邻放大到屏幕；名牌在放大后用系统字体画。
- 构建与检查：`npm run build` 同时输出 `dist/viewer.html`（第 2 步俯视调试）和 `dist/game.html`（并复制到根目录）；`npm run step3 -- sheets` 出 `reports/step3/pitch.png` 和小人动作表 `sprites.png`；`npm run game-check` 在离线 Chromium 里自动走验收 7、8，结果写 `reports/step3/game-check.txt`。

## 第 4 步：球员卡与阵容

规格见 `docs/specs/squad-v1.md`。打开 `game.html`：先选执教球队（2026/27 欧冠联赛阶段 36 队），再组阵（点两张卡交换，或拖到另一张上），再选对手和难度开赛。比赛里两队用真实阵容、各自球衣，头顶名牌显示球员名字。

- 数据：`src/data/`（`clubs.ts` 36 队、`tier1–4.ts` 名单、`kits.ts` 球衣、`index.ts` 汇总），来源与更新方法见 `src/data/README.md`。名单取自欧足联官网报名页，能力值是估算。
- 逻辑：`src/sim/roster.ts`（卡片属性/总评/稀有度、属性 → 引擎换算与校准系数 `ENGINE_SCALE`、位置适配、阵容校验、自动选阵、`teamSetup`）。引擎新增可选输入 `Options.teams` / `MatchOptions.teams`（18 人属性 + 开场阵型），不给时与原来逐位一致。
- 界面：`src/game/squad.ts`（赛前三步、像素球员卡），阵容存浏览器本地（每队一份）。
- 检查：`npm test`（新增 `teams`、`roster`、`data`、`kits`、`squad-balance` 测试）；`npm run step4 -- report` 出球队实力表 `reports/step4/clubs.txt`；`npm run step4 -- balance` 出平衡报告 `reports/step4/balance.txt`；`npm run squad-check` 在离线 Chromium 里走验收 8，结果 `reports/step4/squad-check.txt`。

## 第 5 步：欧冠赛季

规格见 `docs/specs/season-v1.md`。打开 `game.html` 先到主菜单：「新赛季」选执教球队和难度 → 联赛阶段抽签（8 个对手）→ 赛季主页。每轮玩家踢自己那一场（实时指挥，或「自动模拟本场」），其余 17 场后台用同一引擎无头模拟；8 轮联赛阶段后按排名进 16 强 / 附加赛 / 出局，淘汰赛两回合、决赛一场，平局直接点球。赛季进度自动存在浏览器本地（`pf-season`），主菜单「继续赛季」接着打。原来的单场对战在主菜单「友谊赛」。

- 逻辑：`src/sim/season.ts`（抽签与排赛程、积分榜 11 条排名规则、点球大战、单场结果、淘汰赛对阵树、赛季推进、存档校验），`src/sim/campaign.ts`（用 36 队真实数据建赛季、生成阵容、后台模拟）。都遵守 `src/sim` 的确定性禁令：同一赛季种子永远同样的抽签和比分。
- 界面：`src/game/season-ui.ts`（主菜单、新赛季、抽签页、赛季主页、本轮比分、赛季结束页），`src/game/main.ts` 负责把赛季那一场放进比赛页（主客球衣、轮次名、终场记录结果）。
- 检查：`npm test`（新增 `season-draw`、`season-table`、`season-sim`、`season-flow`、`season-realism`）；`npm run step5 -- season` 出真实感报告 `reports/step5/season.txt`；`npm run season-check` 在离线 Chromium 里走验收 9，结果 `reports/step5/season-check.txt`，截图 `reports/step5/`。

## 第 6 步：经营与卡牌获取

规格见 `docs/specs/career-v1.md`。主菜单「新经营」选球队和难度开始一个经营档（存在浏览器本地 `pf-career`，第 5 步的 `pf-season` 自动升级）。在欧冠赛季之上加了：经费、体能/状态/伤停/停赛/成长、转会市场（夏窗、冬窗、AI 报价）、两种卡包、赢球三选一、16 张事件卡、战术卡收藏、存档导出导入、多赛季。

- 逻辑（都在 `src/sim`，遵守确定性禁令）：`career.ts`（经营档结构、归属与改号、比赛用球队、存档与导出导入）、`manage.ts`（赛后更新、奖金、伤停与自动选阵、经营里的模拟）、`market.ts`（身价、窗口、买卖、AI 报价、电脑球队保底）、`packs.ts`（卡包、三选一）、`events.ts`（事件卡）、`flow.ts`（把一场比赛之后的流程串起来、开赛前阻塞项、自动推进、下一季）。引擎加了可选的开场体能 `TeamSetup.players[].energy`，`Result.detail` 记玩家球队每人的上场/体能/牌/被犯规。
- 界面：`src/game/season-ui.ts`（主页经费、球队/转会/卡包分页、开包动画、三选一与事件卡弹窗、下一季、导出导入），`src/game/squad.ts`（卡片上的体能条、状态箭头、等级、伤停锁定），`src/game/main.ts`（赛季卡组只能用拥有的卡）。
- 检查：`npm test`（新增 `career-*` 7 个文件）；`npm run step6 -- economy` 出经济模拟报告 `reports/step6/economy.txt`；`npm run career-check` 在离线 Chromium 里走验收 11，结果 `reports/step6/career-check.txt`，截图 `reports/step6/`。

## 第 7 步：打磨

规格见 `docs/specs/polish-v1.md`。

- 引擎 v1.1（`src/sim/index.ts`）：有了角球（扑出/封堵/禁区受压断球出底线、射偏擦人）和界外球（边路抢断、边路受压断球、往边路长传传大），概率在 `SET_PIECE`；进球后不再瞬移，所有人跑回开球站位后开球（`GOAL_PAUSE`、`KICKOFF_WAIT`）。金标准用 `node --import tsx scripts/golden.ts` 重录（只在有意改引擎时用）。
- 数值：`roster.ts` 的 `ENGINE_SCALES`（进攻组 1.1、防守组 0.85）；`season.ts` 的 `HOME`、`withHome`、`fixtureSetups`（后台）、`playerSetups`（玩家那场）。
- 难度：`match.ts` 的 `DIFFICULTY_BOOST`（电脑队开场整场引擎加成）和 `MatchOptions.boost`；`coach.ts` 的 hard 逼抢/防线调整。
- 音效：`src/game/audio.ts`（Web Audio 合成，`sfx.play(name)`、`sfx.ambient(on, intensity)`、`renderSound` 离线渲染），开关存 `pf-sound`。
- 动效：`src/game/motion.ts`（`animate` 用 Web Animations API，`rollNumber` 数字滚动）+ `game.dev.html` 里的 CSS；`prefers-reduced-motion: reduce` 时全部关闭。
- 检查：`npm test`（新增 `polish-engine`、`polish-balance`、`polish-difficulty`）；`npm run step7 -- balance` 出 `reports/step7/balance.txt`；`npm run polish-check`（离线 Chromium，音效 + 动效）结果 `reports/step7/polish-check.txt`。

## 第 8 步：比赛中的伤病与点球

规格见 `docs/specs/injury-penalty-v1.md`。

- 引擎 v1.2（`src/sim/index.ts`）：可选输入 `Options.rules = { penalties, injuries, autoSub }`，不给时与 v1.1 逐位一致（金标准不变）。游戏里用 `GAME_RULES`；后台/自动模拟用 `BACKGROUND_RULES`（`season.ts`，多了引擎自动换伤员）。数值在 `PENALTY`、`INJURY`。点球结果和伤病只用第二随机数流 `state.rng2`。
- 新事件：`penalty`（重开，player = 罚球人）、`injury`、`drop_ball`（非接触伤病停表后的坠球）；点球射门和点球进球带 `reason: 'penalty'`；`Player.injured`。
- 比赛层：`MatchOptions.rules`；`coach.ts` 的 `injurySub`（电脑马上换伤员，玩家的「换上 X」提示用同一规则）。经营：`Result.detail.injured`，`manage.ts` 的 `POST_MATCH_INJURY`。
- 检查：`npm test`（新增 `injury-penalty`、`injury-career`）；`npm run step8-check`（离线 Chromium：点球横幅、伤病提示与一键换人、重放一致），结果 `reports/step8/injury-check.txt`。

## 第 9 步：年龄、成长衰退与退役

规格见 `docs/specs/age-v1.md`。

- 数据：`src/data/ages.ts`（2026/27 年龄，欧足联报名页），`PlayerCard.age`。
- 逻辑：`src/sim/aging.ts`（`GROWTH` 成长表、`RETIRE` 退役概率、`ageFactor` 身价系数、`seasonAging` 赛季结算）；`career.ts` 的 `ageOf`、`registerYouth`、`RETIRED`，经营档新字段 `ratings`、`youth`；`flow.ts` 的 `nextSeason` 返回年龄报告。
- 检查：`npm test`（新增 `age`）；`npm run step9-check`（离线 Chromium），结果 `reports/step9/age-check.txt`。

## 第 10 步：实时在线对战

规格见 `docs/specs/online-v1.md`。

- 锁步：`src/net/lockstep.ts`（纯逻辑，Node 可测）。`Lockstep` 包一场 `Match`：`local(cmd)` 本地指令排到 当前 tick + 6 并发给对方；`receive(msg)`；`canStep()` / `step()`（同 tick 先 0 队后 1 队提交）；`ready(stage)` 开球/中场准备关口；`pulse(now)` 心跳与 10 秒掉线；每 100 tick 互发哈希。`engineFingerprint()`、`NET_VERSION` 用于握手。
- 连接：`src/net/peer.ts`（浏览器 WebRTC 数据通道）。`hostRoom` / `joinRoom` 走 PeerJS 公共信令协议（`wss://0.peerjs.com/peerjs`，可用 `?signal=` 或 localStorage `pf-signal` 改）；`manualHost` / `manualGuest` 手动连接码（`PF1Z…`，deflate + base64）。STUN 可用 localStorage `pf-ice` 改。
- 界面：`src/game/online-ui.ts`（在线对战页、握手）；`main.ts` 的 `online` / `me`（客人是 1 队，卡栏等都按 `me`），联机时不能暂停变速。
- 注意：打包器会把「对象字面量里的空回调」当无副作用调用删掉，所以 `Link` 用类实现（踩过的坑）。
- 检查：`npm test`（新增 `online-lockstep`）；`npm run step10-check`（两个无头 Chromium 页面 + 本地仿真信令 `tests/helpers/mock-signal.cjs`），结果 `reports/step10/online-check.txt`。
