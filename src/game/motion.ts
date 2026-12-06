// 第 7 步界面动效辅助（规格 polish-v1.md E）：系统「减少动态效果」打开时不播任何动画。
export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Web Animations API；减少动效时返回 null（直接是终态）。 */
export function animate(el: Element | null | undefined, frames: Keyframe[], ms: number): Animation | null {
  if (!el || reducedMotion() || typeof (el as HTMLElement).animate !== 'function') return null;
  return (el as HTMLElement).animate(frames, { duration: ms, easing: 'ease-out' });
}

/** 经费等数字滚动：600 毫秒内从旧值滚到新值（setTimeout，不占用比赛的 requestAnimationFrame）。 */
export function rollNumber(el: HTMLElement, value: number, format: (v: number) => string, ms = 600) {
  const old = el.dataset.value === undefined ? null : Number(el.dataset.value);
  el.dataset.value = String(value);
  const timer = Number(el.dataset.timer ?? 0);
  if (timer) clearTimeout(timer);
  if (old === null || old === value || reducedMotion()) { el.textContent = format(value); return; }
  animate(el, [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], ms);
  const steps = 10;
  let k = 0;
  const tick = () => {
    k++;
    el.textContent = format(k >= steps ? value : Math.round(old + (value - old) * k / steps));
    if (k < steps) el.dataset.timer = String(window.setTimeout(tick, ms / steps));
    else delete el.dataset.timer;
  };
  tick();
}
