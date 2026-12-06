# 实时指挥 + 战术卡 v1 规格（开发顺序第 2 步）

本阶段在引擎 v1 之上加：能量条、手牌与卡组循环、24 张战术卡生效、关键球员指令冷却、全队战术冷却与换人上限、对手教练 AI（出牌 + 换人），以及观察器里能在 iPad 上试玩这些操作的界面。不做等距画面、真实球员数据、卡牌获取（分别是第 3、4、6 步）。

标 **【自定】** 的条目是需求文档没写清、由 Claude 决定的，后面附理由；以后可改。

## 交付
1. 引擎扩展（`src/sim/index.ts`、`types.ts`）：`Effects` 增加若干「战术加成键」，`Modifier` 增加一次性触发（`trigger`）。不出牌时引擎行为与 v1 完全一致。
2. 卡牌数据 `src/sim/cards.ts`：24 张战术卡（对应 `assets/pixel/05-战术卡插图/21–44`）。
3. 比赛层 `src/sim/match.ts`：`Match` 类包住 `Simulation`，管理能量、手牌、冷却、换人上限、卡牌到期/回退，所有玩家操作都经它校验后再变成引擎命令。
4. 教练 AI `src/sim/coach.ts`：easy / normal / hard 三档，负责出牌、换人、少量战术调整。
5. 观察器 `viewer.html` 升级：选卡组、能量条、手牌（含像素插图）、拖卡到球场出牌、点球员弹指令轮盘（显示冷却）、对手难度选择、中场自动暂停、关键时刻放慢。
6. 测试：`tests/match.test.ts`（规则）、`tests/cards.test.ts`（24 张卡逐张 A/B）、`tests/coach.test.ts`（AI 与平衡）；`npm run step2 -- cards` 输出卡牌效果报告到 `reports/step2/`。

`match.ts`、`cards.ts`、`coach.ts` 都放在 `src/sim/`，同样遵守引擎 v1 的确定性禁令（无 DOM、Math.random、Date、三角/指数函数）。

## A. 时间换算
- 1 tick = 1/20 秒现实时间（1× 速度），比赛时钟每 tick 0.75 秒（6 分钟默认时长）。
- 本规格里「秒」一律指**现实秒**（玩家感受到的时间）：30 秒 = 600 tick。**【自定】** 需求写「高位逼抢 30 秒」，按玩家视角理解为现实 30 秒（≈ 比赛 7.5 分钟），否则效果只持续 40 tick，玩家看不出来。

## B. 能量条 【自定：数值】
- 每队独立。内部用整数「能量单位」：1 点能量 = 200 单位；每 tick +1 单位（每 10 秒回 1 点）；上限 10 点（2000 单位）。
- 开场 4 点；中场不额外回复；下半场延续上半场余量。
- 一场约可回 36 点 + 开场 4 点 ≈ 40 点，平均费用 3 点 ≈ 一场 12–13 张，覆盖大约一半比赛时间。理由：卡要常打、但打不满全场，留出取舍。
- 出牌扣费用；不够则拒绝（原因 `energy`），不扣任何东西。

## C. 卡组与手牌 【自定】
- 卡组固定 8 张，不能重复，必须都是合法卡 id；否则 `new Match()` 抛 `RangeError`。理由：需求只说「固定数量」；8 张配 4 张手牌是成熟的循环结构，保证每张卡一场能出现多次。
- 开场按种子把 8 张洗牌（`Match` 自己的 PRNG，与引擎 rng 分开），前 4 张为手牌，其余为牌库队列。
- 打出手牌后：这张卡放到队列末尾，队首一张补进手牌的**同一位置**。被拒绝的出牌不改变手牌。
- 手牌和「下一张」对双方都公开在状态里（观察器只显示自己一方）。

## D. 战术卡
### D1. 卡的字段
`id`（英文 slug）、`name`（中文）、`art`（插图文件名）、`cost`（2–5）、`kind`、`durationTicks`、`group?`、`effects`、`target`（`none` | `opponent`）、`description`（中文一句话）。

`kind` 三种：
- `sustained` 持续型：打出后立即生效 `durationTicks`。
- `oneshot` 一次性：打出后「待命」，本队下一次指定类型的定位球（`trigger`）开出时才生效 `durationTicks`，之后移除；待命期间不会过期，直到触发或比赛结束。对方的定位球不会触发。
- `formation` 变阵型：把阵型临时改成卡上写的阵型，到期时改回打出前的阵型；如果期间玩家自己改过阵型，就不再改回。当前已是该阵型时拒绝（原因 `noop`）。

### D2. 同组互斥 【自定】
`group` 相同的持续卡互相顶替：新卡生效时移除同组旧卡。组：`block`（高位逼抢 / 低位防守 / 全员压上）、`tempo`（控球渗透 / 长传冲吊 / 冷静控场）、`width`（边路突破 / 中路密集）。同一张卡再打一次＝刷新时长。理由：防止相反效果叠加抵消，也让「变招」有意义。实现：引擎 modifier 的 id 用 `group ?? card.id`（引擎已支持同 id 顶替）。

### D3. 出牌方式
- 观察器里把手牌拖到球场上松手即打出；也可先点卡、再点球场（鼠标与单手操作兜底）。
- `target: 'opponent'` 的卡（只有「紧逼核心」）必须落在一名对方场上球员身上，该球员就是目标；落空则不出牌。
- 拖到球场外或拖回卡栏 = 取消，不扣费。

### D4. 24 张卡（数值为初值，可在测试中调，见 G7）
效果键见 E 节。时长 600 = 30 秒。

| # | 名称 | id | 费 | 类型 | 时长 | 组 | 效果 | A/B 指标（见 G7） |
|---|---|---|---|---|---|---|---|---|
| 21 | 高位逼抢 | high_press | 4 | 持续 | 600 | block | pressing +1, line +4, drain +0.5 | 前场抢断 ↑ ≥ 30%，体能消耗 ↑ |
| 22 | 低位防守 | low_block | 3 | 持续 | 600 | block | line −5, width −0.25, pressing −0.2, defending +8, tackling +6, positioning +6 | 后卫平均 x ↓ ≥ 4 米，全队平均 \|y\| ↓ ≥ 2 米 |
| 23 | 防守反击 | counter_attack | 3 | 持续 | 600 | — | counter +1, line −3 | 抢回球后 145 tick 内本队平均跑速 ↑ ≥ 5%，后卫平均 x ↓ ≥ 2 米 |
| 24 | 控球渗透 | possession_play | 3 | 持续 | 600 | tempo | passLength −1, passing +5 | 传球平均距离 ↓ ≥ 1.5 米 |
| 25 | 长传冲吊 | long_ball | 2 | 持续 | 600 | tempo | passLength +1, strength +4 | 传球平均距离 ↑ ≥ 2 米 |
| 26 | 边路突破 | wing_play | 3 | 持续 | 600 | width | wide +0.6, dribbling +6, pace +4 | 传向边路（\|y\|>18）占比 ↑ ≥ 5 个百分点 |
| 27 | 肋部插上 | half_space | 3 | 持续 | 600 | — | halfSpace +1 | 控球时中场（MF/AM/DM）平均 x ↑ ≥ 3 米 |
| 28 | 全员压上 | all_out | 5 | 持续 | 600 | block | mentality +2, line +6, pressing +0.4, drain +0.3 | 全队平均 x ↑ ≥ 4 米 |
| 29 | 越位陷阱 | offside_trap | 4 | 持续 | 600 | — | trap +0.7, line +2 | 对方越位次数 ↑ ≥ 50% 且多 ≥ 8 次 |
| 30 | 定位球战术 | set_piece | 2 | 一次性：本队下一次定位球（开球除外） | 200 | — | setPlay +1, shooting +10, passing +10, vision +8 | 本队定位球后 200 tick 内射门 ↑ ≥ 25% |
| 31 | 角球头槌 | corner_header | 3 | 持续 | 600 | — | cross +0.6, strength +10, shooting +8, passing +6, vision +4 | 传进禁区的球 ↑ ≥ 15% |
| 32 | 远射授权 | long_shots | 3 | 持续 | 600 | — | longShot +1, shooting +4 | 25 米外射门 ↑ ≥ 50% |
| 33 | 快速换位 | rotation | 3 | 持续 | 600 | — | dribbling +6, positioning +6, vision +5, acceleration +4 | 被对方抢断 ↓ ≥ 8% |
| 34 | 中路密集 | narrow_block | 2 | 持续 | 600 | width | width −0.3, positioning +4 | 全队平均 \|y\| ↓ ≥ 2 米 |
| 35 | 门将出击 | sweeper_keeper | 3 | 持续 | 600 | — | keeper +1, goalkeeping +4 | 门将平均 x ↑ ≥ 3 米 |
| 36 | 拖延时间 | time_wasting | 2 | 持续 | 600 | — | stall +1 | 本队定位球等待 tick ↑ ≥ 30% |
| 37 | 激励呐喊 | rally_cry | 4 | 持续 | 600 | — | pace +4, acceleration +4, strength +4, drain −0.5 | 体能消耗 ↓ ≥ 25% |
| 38 | 冷静控场 | composure | 3 | 持续 | 600 | tempo | safe +1.5, passing +6, vision +6, pressing −0.3 | 传球成功率 ↑ ≥ 2 个百分点 |
| 39 | 紧逼核心 | tight_mark | 3 | 持续（指定对方球员） | 600 | — | 本队一名中场盯防目标（见 D5）；全队 tackling +6, defending +4 | 盯人者与目标平均距离 ≤ 8 米，且比对照组近 ≥ 15 米 |
| 40 | 二点球争抢 | second_ball | 3 | 持续 | 600 | — | secondBall +0.3 | 抢到无主球次数 ↑ ≥ 10% |
| 41 | 反越位直塞 | through_ball | 3 | 持续 | 600 | — | beatTrap +2, passLength +0.3, vision +4 | 对方开着越位陷阱时，本队越位次数 ↓ ≥ 40% |
| 42 | 套边传中 | overlap | 3 | 持续 | 600 | — | fullbacks +1, wide +0.5 | 控球时边后卫平均 x ↑ ≥ 5 米 |
| 43 | 伪九号 | false_nine | 3 | 持续 | 600 | — | falseNine +0.35, passing +6, vision +6, dribbling +6, shooting +4 | 控球时前锋平均 x ↓ ≥ 1.5 米 |
| 44 | 三中卫变阵 | back_three | 3 | 变阵型 3-5-2 | 600 | — | 阵型改 3-5-2，到期改回 | 期间阵型为 3-5-2、后卫 3 人；到期恢复 |

### D6. 平衡方法 【自定】
除 G7 的「效果方向」外，还测了每张卡的「净收益」：一方整场只要这张卡到期就再打（能量不限），对不出牌的一方 200 场，看场均净胜球。初版里低位防守、边路突破、伪九号、门将出击明显为负（−0.5 到 −0.8 球），越位陷阱、二点球争抢过强（+0.7 到 +1.0）。原因都在引擎机制：后撤和拉宽会让对方离球门更近、空档更大；中锋回撤直接少进球；对方传球人看不到越位陷阱。按此改了上表数值和费用，目标是多数卡净收益在 0 到 +0.5 球之间、强卡更贵。教练 AI 预设卡组优先选净收益为正的卡。

**【自定】角球与定位球**：引擎 v1 实测每场几乎没有角球和界外球（50 场平均：角球 0、界外球 0、任意球约 2、球门球约 14），所以「角球头槌」改为持续型「边路传中找头球」，「定位球战术」的触发扩大到本队任何定位球（开球除外，球门球也算）。以后引擎补上角球时，可把角球头槌改回一次性。

**【自定】** 需求里「专注防守」不单独做卡或指令：引擎已有的 `hold_position`（坚守位置）+ 低位防守卡覆盖了它。

### D5. 紧逼核心
- 目标：拖卡落点上的对方球员。
- 盯人者：本队场上角色为 DM / MF / AM 的球员中，`defending` 最高者（并列取 id 小的）；没有则取 DF 中 `defending` 最高者。
- 通过引擎 `playerInstruction(man_mark)` 实现，不占 F 节的指令名额、不触发冷却；到期时若盯人者的指令仍是这条盯人，就取消；若期间被玩家改了，就不动。目标或盯人者离场，引擎会自动清除，卡提前结束。

## E. 引擎扩展：战术加成键
`Effects` 新增以下键（全部可选、同队多张卡相加；未出现时视为 0）。设 `b = state.bonuses[team]`，`d` = 进攻方向符号。**硬性要求：所有新键为 0 时，计算结果与 v1 逐位相同**（只能写成 `原值 + 0` 或 `原值 * (1 + 0)` 这类不改变浮点结果的形式，不得新增无条件的 `random()` 调用）。

| 键 | 合理范围 | 作用（在哪个函数） |
|---|---|---|
| line | −12…12 米 | `target`：DF 目标 x += line·d；DM += line·0.5·d |
| width | −0.4…0.4 | `target`：横向系数 += width |
| mentality | −2…2 | 所有用到 `t.mentality` 的地方改用 `clamp(t.mentality + mentality, −3, 3)` |
| drain | −0.6…0.6 | `move`：体能消耗 ×(1 + drain) |
| passLength | −1…1 | `decide`：每个传球选项得分 += passLength·(dist − 15)·0.004 |
| longShot | 0…1 | `decide`：射门最远距离 39 + 8·longShot；射门得分 += 0.10·longShot |
| counter | 0…1 | 抢回球后 85 + 60·counter tick 内：本队 pace/acceleration +15·counter（`rating`），持球推进得分 +0.12·counter，射门得分 +0.05·counter |
| wide | 0…1 | `decide`：接球点 \|y\| > 18 的传球得分 += 0.06·wide；持球推进的目标 y 更靠边 |
| trap | 0…3 米 | `offside`：对方传球时，本队（防守方）后卫按前移 trap 米判罚；对方传球人选传球时**看不到**这次上提（预判不含 trap），所以会传出越位球 |
| beatTrap | 0…2 米 | `offside`：本队接球人按后撤 beatTrap 米判罚，且传球人预判时能看穿对方的 trap |
| keeper | 0…1 | `target`：门将目标 x 前移 4·keeper 米；手球范围 +0.3·keeper；扑救率 +0.12·keeper（引擎扑救公式会惩罚离线距离，这里抵消） |
| secondBall | 0…1 | `integrate`：无主球拾取半径 +0.3·secondBall；`move`：抢无主球时速度 ×(1 + 0.06·secondBall) |
| stall | 0…1 | 本队定位球开出等待 +40·stall tick；持球推进得分 +0.08·stall |
| fullbacks | 0…1 | `target`：本队控球时，锚点 \|y\| ≥ 14 的 DF 目标 x += 14·fullbacks·d |
| falseNine | 0…1 | `target`：本队控球且球在本方半场时，FW 目标 x −= 10·falseNine·d |
| halfSpace | 0…1 | `target`：本队控球时，MF/AM/DM 目标 x += 6·halfSpace·d，y 向 ±13 靠拢 |
| setPlay | 0…1 | `decide`：本队开任意球且离球门 < 30 米时允许直接射门（射门得分 +0.10）；开角球/任意球时传向禁区（x > 36）得分 +0.15 |
| cross | 0…1 | `decide`：持球人在边路（\|y\| > 14）时，传进禁区（x > 36 且 \|y\| < 20）得分 += 0.22·cross |
| safe | 0…2 | `decide`：传球得分 −= safe·(线路风险·0.2 + max(0, 距离 − 20)·0.004)，挑更稳的球 |

`addModifier` 的校验同步扩充为接受这些键（数值有限且 \|值\| ≤ 99）。

**一次性触发**：`Modifier` 加可选 `trigger: RestartKind[]`。带 trigger 的 modifier 加入时处于待命（`armed: true`，不计入 bonuses、不按时间过期）；本队开出 trigger 中任一种定位球的那一 tick 转为生效，`expires = tick + durationTicks`。没有 trigger 的 modifier 与 v1 完全一样（状态里不出现 `armed` 字段，保证不出牌时 `hashState` 不变）。

## F. 指令、战术与换人的限制 【自定：数值】
需求只写了「每条指令有冷却时间，避免变成逐个操控」。
- **关键球员指令**（前插 / 回撤接应 / 盯防某人 / 坚守位置）：同一名球员 400 tick（20 秒）内只能下一次指令（原因 `cooldown`）；每队同时最多 3 名球员带着玩家指令（原因 `limit`）。取消指令（`kind: null`）随时可下、不触发冷却，会腾出名额。
- **全队战术**（阵型、风格、防线、逼抢、宽度、心态）：每个字段改完后 200 tick（10 秒）内不能再改（原因 `cooldown`）。
- **换人**：每队最多 5 次（原因 `subs`），引擎原有的其他规则不变。
- **中场休息**：所有冷却清零；观察器在中场自动暂停，玩家改完点继续。
- 理由：20 秒/3 人能让玩家盯住「关键球员」，又不至于每秒点人；10 秒战术冷却挡住来回切换刷效果。

## G. Match 接口
```ts
const match = new Match({
  seed, minutes?, means?,
  decks: [CardId[], CardId[]],               // 各 8 张
  coaches?: [CoachLevel | null, CoachLevel | null], // null = 玩家操控；默认 [null, 'normal']；另有 'cardless'（只换人不出牌，平衡测试的对照组）
});
match.submit(cmd: MatchCommand): void       // 记到 cmd.tick（必须 ≥ 当前 tick），在该 tick 开始时校验并执行
match.canPlay(team, handIndex): { ok: boolean; reason?: string } // 界面预检，不改状态
match.step(): boolean
match.state                                 // { sim: State, sides: [Side, Side], events: MatchEvent2[] }
match.getReplay(): { options, commands }    // commands 只含玩家提交的；教练 AI 在重放时按种子重新算
replayMatch(options, commands): Match
hashMatch(match): string                    // 引擎状态 + 双方 Side 的哈希
```
`MatchCommand` = `{ team, tick } & (`
`| { type: 'playCard'; handIndex: number; targetPlayerId?: number }`
`| { type: 'instruction'; playerId: number; kind: Instruction | null; targetPlayerId?: number }`
`| { type: 'tactic'; field; value } | { type: 'formation'; formation } | { type: 'substitute'; outPlayerId; inPlayerId })`

每 tick 顺序：① 到期卡回退（变阵/紧逼核心）→ ② 教练 AI 决策（产出的命令与玩家命令一样走校验）→ ③ 本 tick 的命令按提交顺序校验，合格的转成引擎命令（`targetTick` = 当前 tick）入引擎队列，不合格的记 `rejected` 事件（带 reason）→ ④ `sim.step()` → ⑤ 能量 +1 单位。

`Side`：`energy`（单位）、`hand`（4 个 CardId）、`queue`（4 个）、`active`（生效/待命中的卡及到期 tick）、`instructionReady`（playerId → 可再下指令的 tick）、`tacticReady`（字段 → tick）、`subsUsed`、`coachRng`、`plays`（出牌计数）。

`MatchEvent2`：`card_played`、`card_armed`、`card_triggered`、`card_expired`、`rejected`、`instruction`，带 tick、team、card/player、reason。

## H. 教练 AI 【自定】
需求：「教练 AI 负责对手的换人、战术调整和出牌，分难度档」。
- 决策间隔：easy 200 tick、normal 100 tick、hard 50 tick（按队伍错开）。
- 出牌：先算手牌里每张可负担卡的情境分，取最高者；低于阈值不出（攒能量）。easy 用随机挑一张可负担卡、50% 概率出；normal/hard 用情境分（见下）；hard 额外留 2 点能量给落后/领先的最后 15 分钟。
- 情境分（normal/hard 共用，加上 `coachRng` 产生的 ±0.1 噪声）：
  - 落后且比赛 > 60 分钟：全员压上、远射授权、长传冲吊 +0.6
  - 领先且 > 70 分钟：拖延时间、低位防守、中路密集 +0.6
  - 对方近 600 tick 控球 > 58%：高位逼抢、紧逼核心 +0.4（紧逼核心目标 = 对方场上 `passing` 最高的非门将）
  - 本队近 600 tick 控球 > 58%：控球渗透、肋部插上、伪九号、边路突破 +0.3
  - 一次性卡：任何时候 +0.25（待命期间同卡不重复出）
  - 本队全队平均体能 < 60%：激励呐喊 +0.5
  - 其他卡基础分 0.2；同效果已在生效中 −1
  - 出牌阈值：normal 0.3，hard 0.35
- 换人：normal 在 55 分钟后、hard 在 50 分钟后，把体能 < 55%（hard < 60%）的场上球员换成同类替补（门将只换门将），每次决策最多换 1 人，总数 ≤ 5；easy 只在 70 分钟后换体能 < 45% 的。
- 战术调整：仅 hard。落后且 > 65 分钟：心态 +1（最多 +2）；领先且 > 75 分钟：心态 −1（最少 −1）。
- AI 发出的命令必须先用 `canPlay` 等预检，保证不会因能量、冷却、名额被拒。

## I. 观察器（在 v1 观察器上改）
- 赛前：选对手难度（easy/normal/hard），选我方 8 张卡组（24 张网格勾选，默认一套预设）；对手用该难度的预设卡组。
- 底部卡栏：能量条（10 格 + 当前小数进度）、4 张手牌（像素插图 + 卡框 + 名称 + 费用，能量不够时变灰）、下一张预览、生效中的卡和剩余秒数（一次性卡显示「待命」）。
- 拖卡到球场打出；或点卡再点球场。紧逼核心要落在对方球员上。
- 点我方球员弹出指令轮盘（前插 / 回撤接应 / 盯防某人 / 坚守位置 / 取消）；冷却中的按钮显示剩余秒数并禁用；名额满时提示。选「盯防某人」后再点一名对方球员。
- 侧栏战术选择框显示冷却；换人选择器显示「已换 n/5」。
- 中场自动暂停，弹出提示，点继续进入下半场。
- 关键时刻（进球、红牌、黄牌）：播放速度降到 0.25× 持续 2 秒现实时间，再恢复原速；纯显示效果，不影响模拟。
- 所有操作走 `match.submit`；单文件、断网可用；按钮和卡牌 ≥ 44pt；iPad 横屏可用。

## 验收标准
1. **引擎不回退**：改引擎前把 10 个种子（0,1,2,3,5,42,99,237,2026,4294967295）无命令跑完的 `hashState` 存入 `tests/golden-engine.json`；改后逐个相等。引擎 v1 原有测试全部通过。
2. **确定性**：10 个种子 × 两支教练 AI（hard 对 normal）各跑两次，`hashMatch` 一致；一场含 ≥ 10 条玩家命令（含出牌、指令、换人）的比赛用 `replayMatch(options, commands)` 重放，每 600 tick 抽样 `hashMatch` 一致。
3. **能量**：开场 4.0；每 200 tick +1；上限 10；出牌后扣费；能量不足的出牌被拒（reason `energy`），能量、手牌、引擎状态都不变。
4. **手牌循环**：同种子开局手牌相同、不同种子能不同；打出第 i 张后，该卡到队列末尾，原队首补到位置 i；卡组非 8 张 / 有重复 / 有未知卡 → 构造抛错。
5. **指令限制**：同一球员 400 tick 内第二条指令被拒（`cooldown`），第 400 tick 起可再下；同队第 4 名带指令球员被拒（`limit`）；取消随时成功并腾出名额；中场后冷却清零。
6. **战术与换人限制**：同字段 200 tick 内第二次修改被拒；第 6 次换人被拒（`subs`）。
7. **卡牌效果（逐张 A/B）**：每张卡 100 个种子，出牌组在 tick 600 打出、统计 600–1200（一次性卡在 tick 0 打出，每次触发结束后立刻重新待命，统计整场），对照组同种子不出牌；按 D4 表中的指标在窗口内统计，24 张全部达到方向和阈值。调参优先改卡的效果数值；若要改阈值，在 `PROGRESS.md` 记录原因。
8. **一次性与互斥**：一次性卡打出后状态为待命、对方开定位球不触发、本队开出指定定位球时生效并在 `durationTicks` 后移除；同组新卡顶掉旧卡；三中卫变阵到期改回原阵型，期间手动改过阵型则不改回；紧逼核心盯人者正确、到期取消。
9. **教练 AI**：100 场 normal 对 normal，场均每队出牌 ≥ 6 张，easy ≥ 3 张；AI 命令被拒次数为 0；每队换人 ≤ 5。
10. **平衡**：同实力 500 场：normal AI（出牌）对「只换人不出牌」的 AI，出牌方胜率 − 负率在 +5 到 +30 个百分点之间；hard 对 easy，hard 胜率 − 负率 ≥ +5 个百分点。
11. **真实感不崩**：hard 对 hard 500 场：场均总进球 2.0–3.8；平局率 12%–35%；单队场均射门 8–20；无单队进球 > 10；无 NaN；球员出界 ≤ 3 米。
12. **禁用函数**：`src/sim` 全部文件（含新文件）搜索 Math.random、Date、Math.sin/cos/tan/atan2/exp/pow/log 为 0 处。
13. **性能**：Node 下含两支教练 AI 的一场 < 2 秒。
14. **观察器**：`npm run build` 生成单文件 `viewer.html`，断网可打开；自动浏览器检查（`tests/viewer-check.cjs` 扩充）：拖卡出牌和点卡-点场出牌都会产生 `card_played`；能量不足的卡显示禁用；指令轮盘下指令后同一球员按钮显示冷却；中场自动暂停；所有可点元素 ≥ 44×44 CSS 像素。iPad 实机由用户确认。
