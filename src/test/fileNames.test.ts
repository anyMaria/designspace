// @vitest-environment node
import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

it('has no two modules that are the same file to Windows', () => {
  // `./PageEditor` finds `pageEditor.ts` there, whichever of the two was meant.
  const names = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => f.replace(/\.tsx?$/, '').toLowerCase());
  expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
});
