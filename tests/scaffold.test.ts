import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SIM_VERSION } from '../src/sim/index';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('脚手架', () => {
  it('sim 可导入', () => {
    expect(SIM_VERSION).toBe(0);
  });
  it('src/sim 不含禁用函数', () => {
    const bad = /Math\.(random|sin|cos|tan|atan2|exp|pow|log)\b|\bDate\b|performance\.now|\bdocument\b|\bwindow\b/;
    for (const f of files('src/sim')) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(bad);
    }
  });
});
