// scripts/pixelize.ts 对 assets/raw 的输出，必须与已验收的 assets/pixel 逐字节一致（含 palette.json）。
// 算法直接取自 tools/pixelizer.html，所以这条同时保证网页版与命令行版一致。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { pixelize } from '../scripts/pixelize';

const walk = (dir: string): string[] => readdirSync(dir).sort().flatMap(f =>
  statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]);

test('pixelize 输出与 assets/pixel 逐字节一致', () => {
  const out = mkdtempSync(join(tmpdir(), 'pixelize-'));
  try {
    const files = pixelize('assets/raw', out);
    assert.equal(files.size, 66);
    const expected = walk('assets/pixel').map(p => relative('assets/pixel', p));
    assert.deepEqual([...files.keys()].sort(), expected.sort());
    for (const p of expected) {
      assert(Buffer.from(files.get(p)!).equals(readFileSync(join('assets/pixel', p))), `${p} 与现有文件不一致`);
    }
    const again = pixelize('assets/raw', out);
    assert(Buffer.from(again.get('palette.json')!).equals(Buffer.from(files.get('palette.json')!)), '调色板两次生成不一致');
  } finally { rmSync(out, { recursive: true, force: true }); }
});
