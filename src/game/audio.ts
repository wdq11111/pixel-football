// 第 7 步音效（规格 polish-v1.md D）：Web Audio 现场合成，不带音频文件。
// 每个声音是一段「配方」：在任意 BaseAudioContext 上搭节点（离线渲染测试也用同一份）。

export type SoundName = 'kick' | 'whistle' | 'whistle_long' | 'goal' | 'save' | 'card' | 'foul_card' | 'click' | 'pack' | 'coin';
/** 规格 D2 的时长（秒），测试按 ±30% 检查。 */
export const SOUND_DURATION: Record<SoundName, number> = {
  kick: 0.09, whistle: 0.25, whistle_long: 1.2, goal: 2.5, save: 0.8, card: 0.22, foul_card: 0.3, click: 0.03, pack: 0.5, coin: 0.25,
};
export interface PlayOptions { count?: number; legend?: boolean }

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();
/** 2 秒确定性白噪声（整数线性同余，不用 Math.random）。 */
function noise(ctx: BaseAudioContext) {
  let b = noiseBuffers.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    let x = 12345;
    for (let i = 0; i < d.length; i++) { x = (x * 1103515245 + 12345) >>> 0; d[i] = (x / 4294967296) * 2 - 1; }
    noiseBuffers.set(ctx, b);
  }
  return b;
}
function env(ctx: BaseAudioContext, out: AudioNode, t: number, points: [number, number][]) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  for (const [dt, v] of points) g.gain.linearRampToValueAtTime(v, t + dt);
  g.connect(out);
  return g;
}
function tone(ctx: BaseAudioContext, out: AudioNode, t: number, type: OscillatorType, freq: number, dur: number, vol: number, to?: number) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  o.connect(env(ctx, out, t, [[0.005, vol], [dur, 0]]));
  o.start(t); o.stop(t + dur + 0.02);
}
function burst(ctx: BaseAudioContext, out: AudioNode, t: number, filter: BiquadFilterType, freq: number, q: number,
  points: [number, number][]) {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = filter; f.frequency.value = freq; f.Q.value = q;
  src.connect(f); f.connect(env(ctx, out, t, points));
  const end = points[points.length - 1][0];
  src.start(t); src.stop(t + end + 0.02);
}
function whistle(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number) {
  const o = ctx.createOscillator();
  o.type = 'square';
  o.frequency.value = 2100;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 28;
  const depth = ctx.createGain();
  depth.gain.value = 70;
  lfo.connect(depth); depth.connect(o.frequency);
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = 2200; f.Q.value = 3;
  o.connect(f); f.connect(env(ctx, out, t, [[0.01, 0.22], [dur - 0.03, 0.2], [dur, 0]]));
  o.start(t); lfo.start(t); o.stop(t + dur + 0.02); lfo.stop(t + dur + 0.02);
}

/** 搭一个声音，返回时长（秒）。 */
export function recipe(ctx: BaseAudioContext, out: AudioNode, name: SoundName, t: number, opts: PlayOptions = {}): number {
  switch (name) {
    case 'kick':
      tone(ctx, out, t, 'sine', 150, 0.08, 0.6, 50);
      burst(ctx, out, t, 'lowpass', 1800, 0.7, [[0.003, 0.25], [0.04, 0]]);
      return 0.09;
    case 'whistle': whistle(ctx, out, t, 0.25); return 0.25;
    case 'whistle_long': {
      const n = opts.count ?? 3;
      // 两声：短 + 长；三声：短 短 长（总长约 1.2 秒）。
      const parts = n === 2 ? [0.3, 0.7] : [0.2, 0.2, 0.5];
      let at = t;
      for (const d of parts) { whistle(ctx, out, at, d); at += d + 0.1; }
      return at - t - 0.1;
    }
    case 'goal':
      burst(ctx, out, t, 'bandpass', 900, 0.6, [[0.25, 0.55], [0.9, 0.7], [1.6, 0.5], [2.5, 0]]);
      burst(ctx, out, t, 'bandpass', 2400, 1.2, [[0.3, 0.18], [1.2, 0.22], [2.4, 0]]);
      burst(ctx, out, t, 'highpass', 3000, 0.5, [[0.01, 0.3], [0.15, 0]]); // 球网
      return 2.5;
    case 'save':
      burst(ctx, out, t, 'lowpass', 700, 1, [[0.2, 0.55], [0.45, 0.4], [0.8, 0]]);
      return 0.8;
    case 'card':
      tone(ctx, out, t, 'square', 660, 0.09, 0.18);
      tone(ctx, out, t + 0.1, 'square', 990, 0.12, 0.18);
      return 0.22;
    case 'foul_card':
      tone(ctx, out, t, 'square', 520, 0.3, 0.2, 260);
      return 0.3;
    case 'click':
      tone(ctx, out, t, 'triangle', 1800, 0.025, 0.25);
      return 0.03;
    case 'pack': {
      [523, 659, 784, 1047].forEach((f, i) => tone(ctx, out, t + i * 0.07, 'triangle', f, 0.2, 0.22));
      if (opts.legend) [1568, 2093].forEach((f, i) => tone(ctx, out, t + 0.28 + i * 0.06, 'sine', f, 0.16, 0.16));
      return 0.5;
    }
    case 'coin':
      tone(ctx, out, t, 'square', 1320, 0.08, 0.15);
      tone(ctx, out, t + 0.09, 'square', 1760, 0.15, 0.15);
      return 0.25;
  }
}

const STORE = 'pf-sound';

class Sfx {
  enabled = true;
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private amb: { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  readonly log: { name: SoundName | 'ambient'; at: number }[] = [];
  private lastAt: Partial<Record<SoundName, number>> = {};

  constructor() {
    try { this.enabled = localStorage.getItem(STORE) !== 'off'; } catch { /* 无痕模式 */ }
    // iPad Safari 只允许在用户手势里创建/恢复声音。
    const unlock = () => { this.ensure(); if (this.ctx?.state === 'suspended') void this.ctx.resume(); };
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
  }

  ensure() {
    if (!this.enabled || this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 6;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.7;
    this.master.connect(comp); comp.connect(this.ctx.destination);
    return this.ctx;
  }

  /** 播一个声音。关着声音时什么都不做（不建节点、不记日志）。同名声音 30 毫秒内只响一次。 */
  play(name: SoundName, opts: PlayOptions = {}) {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - (this.lastAt[name] ?? -1e9) < 30) return;
    this.lastAt[name] = now;
    this.log.push({ name, at: now });
    if (this.log.length > 500) this.log.shift();
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    recipe(ctx, this.master, name, ctx.currentTime + 0.01, opts);
  }

  /** 现场氛围声：循环噪声经带通；intensity 0–1（球越靠近球门越响）。 */
  ambient(on: boolean, intensity = 0) {
    if (!on || !this.enabled) {
      if (this.amb && this.ctx) {
        const { src, gain } = this.amb;
        gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
        src.stop(this.ctx.currentTime + 0.8);
        this.amb = null;
      }
      return;
    }
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    if (!this.amb) {
      const src = ctx.createBufferSource();
      src.buffer = noise(ctx); src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass'; filter.frequency.value = 650; filter.Q.value = 0.5;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter); filter.connect(gain); gain.connect(this.master);
      src.start();
      this.amb = { src, gain, filter };
      this.log.push({ name: 'ambient', at: performance.now() });
    }
    const v = 0.05 + 0.1 * Math.max(0, Math.min(1, intensity));
    this.amb.gain.gain.setTargetAtTime(v, ctx.currentTime, 0.4);
    this.amb.filter.frequency.setTargetAtTime(600 + 400 * intensity, ctx.currentTime, 0.4);
  }
  get ambientOn() { return this.amb !== null; }

  setEnabled(v: boolean) {
    if (!v) this.ambient(false);
    this.enabled = v;
    try { localStorage.setItem(STORE, v ? 'on' : 'off'); } catch { /* 无痕模式 */ }
    if (v) { this.ensure(); void this.ctx?.resume(); } else void this.ctx?.suspend();
  }
}

export const sfx = new Sfx();

/** 测试用：离线渲染一个声音，返回 RMS、峰值、有声时长（秒）。 */
export async function renderSound(name: SoundName, opts: PlayOptions = {}) {
  const rate = 44100;
  const ctx = new OfflineAudioContext(1, rate * 3, rate);
  recipe(ctx, ctx.destination, name, 0, opts);
  const buf = await ctx.startRendering();
  const d = buf.getChannelData(0);
  let sum = 0, peak = 0, last = 0;
  for (let i = 0; i < d.length; i++) {
    const a = Math.abs(d[i]);
    sum += d[i] * d[i];
    if (a > peak) peak = a;
    if (a > 0.003) last = i;
  }
  const length = (last + 1) / rate;
  return { rms: Math.sqrt(sum / Math.max(1, last + 1)), peak, length };
}
