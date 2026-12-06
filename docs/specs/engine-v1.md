# 比赛引擎 v1 规格

本阶段只做比赛引擎核心 + 调试用俯视观察器；不做正式画面、卡牌、真实球队数据。

## 交付
1. 纯 TypeScript 确定性比赛模拟引擎（`src/sim`，不依赖 DOM），完整模拟一场 11 对 11。
2. 无头批量测试脚本 `scripts/batch.ts`（Node / tsx），输出统计报告。
3. 调试观察器：打包成单个自包含 `viewer.html`（JS 内联，断网可用），iPad Safari 可直接打开。

## A. 时间
- 固定步长：每 tick = 1/20 秒球场时间（球员按真实速度移动）。
- 比赛时钟加速：现实时长可配 5–8 分钟，默认 6 分钟 → 每半场 3600 tick；时钟每 tick 前进 0.75 秒。
- 上下半场 + 中场事件；v1 不做补时。

## B. 确定性（硬性）
- 随机数只用可设种子的 PRNG（如 mulberry32），种子来自比赛输入。
- `src/sim` 禁止 Math.random、Date、performance.now，禁止 Math.sin/cos/tan/atan2/exp/pow/log；只用 + - * / 与 Math.sqrt/abs/min/max/floor。方向用向量归一化。
- 实体按球员 id 升序每 tick 更新。
- `hashState(state)` 返回状态哈希。
- 同一种子 + 同一命令序列 → 每 tick 状态一致；可凭「种子 + 命令日志」重放整场。

## C. 球场与实体
- 球场 105×68 米，原点中圈，x 沿长边。
- 球：(x, y, z) + 速度；地面摩擦、空中重力、落地反弹衰减；出界后按规则重开（界外球、球门球、角球、开球）。
- 球员属性 0–99：pace、acceleration、passing、shooting、dribbling、defending、tackling、positioning、vision、stamina、strength；门将另有 goalkeeping。
- 球员状态：位置、速度、当前体能、角色、黄牌数、是否在场。

## D. 战术输入（每队）
formation（4-3-3、4-2-3-1、4-4-2、3-5-2、5-3-2）、style（possession / counter / direct）、defensiveLine（low/mid/high）、pressing（low/mid/high）、width（narrow/normal/wide）、mentality（-2…+2）。

## E. AI
- 每名球员每 5 tick 决策一次，按 id 错开。
- 无球跑位：阵型锚点随球位置平移和收缩；defensiveLine 定防线高度，width 定宽度；前锋做前插。
- 持球：对「传给每个队友 / 带球推进 / 射门 / 解围」打分。传球成功率看距离、线路拦截者、passing、接球点价值；射门价值类 xG（距离、角度、封堵、shooting）。取最高分，加按 vision 缩放的种子噪声。style 改变权重：possession 偏短传保球权，counter 抢断后快速向前，direct 偏长传身后。
- 防守：最近者按 pressing 上抢，其余盯人/区域；抢断成功率 tackling 对 dribbling+strength；有犯规概率 → 任意球，少量黄牌，两黄变红。
- 越位：传球瞬间判定 → 间接任意球。
- 门将：角度站位；扑救概率看射门力量、落点、goalkeeping；可能脱手补射。
- 体能：随跑动、冲刺、pressing 下降；低于 50% 时 pace 与准确度按比例下降。

## F. 命令接口
- `sim.queueCommand(cmd)`，命令带 targetTick，在该 tick 开始时生效，全部写入命令日志。
- 命令：`setTactic(team, field, value)`、`setFormation(team, f)`、`substitute(team, out, in)`、`playerInstruction(team, playerId, kind, targetPlayerId?)`（forward_run / drop_deep / man_mark / hold_position，持续到取消或换下）、`addModifier(team, {id, durationTicks, effects})`（通用临时加成，到期移除；以后战术卡都走它）。

## G. 输出
- 事件流（开球、传球成败、射门、扑救、进球、出界重开、犯规、红黄牌、越位、换人、半场/全场结束），带 tick 与时钟。
- 统计：控球率、射门、射正、xG、传球数与成功率、抢断、犯规、跑动距离。
- 状态快照供观察器每帧读取。

## H. 测试数据
种子生成两支 18 人测试队（11+7），属性围绕可调均值随机。

## I. 观察器 viewer.html
俯视球场；两队不同颜色圆点 + 号码，球为白点带高度阴影；顶部比分与时钟；开始/暂停、1x/2x/4x、可输入种子重开；侧栏切换双方 formation/style/pressing/defensiveLine，点选球员下 playerInstruction，全部经 queueCommand；按钮 ≥ 44pt，iPad 横屏可用。

## 验收标准
1. 确定性：10 个种子各跑两次，最终 hashState 一致；含 ≥5 条命令的一场用「种子 + 命令日志」重放，每 600 tick 抽样哈希一致。
2. 随机性：100 场不全是同一比分。
3. 真实感（均值相同两队 1000 场）：场均总进球 2.0–3.5；平局率 15%–35%；单队场均射门 8–18；无单队进球 >10。
4. 实力：一队属性均值高 15，1000 场强队胜率 ≥ 65%。
5. 战术（各 500 场）：a. possession 平均控球率比 counter 高 ≥ 5 个百分点；b. pressing high 比 low 在对方半场抢断更多、体能消耗更大；c. defensiveLine high 时后卫平均 x 比 low 靠前 ≥ 8 米。
6. 指令：中场 forward_run 一个半场内平均位置前移 ≥ 5 米。
7. 稳定：1000 场无 NaN 与异常；球员出界 ≤ 3 米；每次出界都有重开事件。
8. 禁用函数：对 `src/sim` 搜索 Math.random、Date、Math.sin/cos/tan/atan2/exp/pow/log，均为 0 处。
9. 性能：Node 下单场无头模拟 < 2 秒。
10. 观察器：单文件、断网可播放整场；侧栏操作全部走 queueCommand（iPad 实机由用户确认）。
