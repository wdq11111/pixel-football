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
