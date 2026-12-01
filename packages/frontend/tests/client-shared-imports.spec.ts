// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The `@ipr/shared` root entry also exports server-only security helpers that use
 * `node:crypto`. If a browser bundle imports runtime values from it, Next.js fails
 * to compile and every route returns 500 — which unit tests (running in Node) do
 * not notice. Client code must import runtime values from browser-safe subpaths
 * such as `@ipr/shared/stages`; `import type` from the root is fine.
 */
function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p) : /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe('client bundles do not import runtime values from the @ipr/shared root', () => {
  it('only type imports from @ipr/shared in client components', () => {
    const srcDir = path.resolve(__dirname, '../src');
    const offenders: string[] = [];
    for (const file of listFiles(srcDir)) {
      const rel = path.relative(srcDir, file).split(path.sep).join('/');
      if (rel.startsWith('server/') || rel.startsWith('app/api/')) continue;
      const src = fs.readFileSync(file, 'utf-8');
      const isClient = /^\s*['"]use client['"]/.test(src) || rel.startsWith('components/');
      if (!isClient) continue;
      for (const m of src.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+'@ipr\/shared'/g)) {
        if (m[1]) continue;
        const values = m[2].split(',').map((n) => n.trim()).filter((n) => n && !n.startsWith('type '));
        if (values.length > 0) offenders.push(`${rel}: ${values.join(', ')}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
