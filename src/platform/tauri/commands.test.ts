import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/** Windows refuses a command that is not in all of these lists, and nothing else notices: the
 * browser build that the other tests use has no such lists. */

const read = (path: string): string => readFileSync(path, 'utf8');
const found = (text: string, pattern: RegExp): string[] =>
  [...new Set([...text.matchAll(pattern)].map((match) => match[1]))].sort();
const between = (text: string, start: string, end: string): string =>
  text.split(start)[1].split(end)[0];

const registered = found(
  between(read('src-tauri/src/lib.rs'), 'generate_handler![', ']'),
  /::(\w+),/g,
);
const listed = found(between(read('src-tauri/build.rs'), '&[&str] = &[', ']'), /"(\w+)"/g);
const { permissions } = JSON.parse(read('src-tauri/capabilities/default.json')) as {
  permissions: string[];
};

it('allows every command of the app', () => {
  expect(registered.length).toBeGreaterThan(50);
  expect(listed).toEqual(registered);
  const allowed = permissions
    .filter((name) => name.startsWith('allow-'))
    .map((name) => name.slice('allow-'.length).replaceAll('-', '_'));
  expect(allowed.sort()).toEqual(registered);
});

it('only calls commands that exist', () => {
  const code = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file))
    .map((file) => read(join('src', file)))
    .join('\n');
  const called = found(code, /\binvoke(?:<[^(]*>)?\(\s*'(\w+)'/g);
  expect(called.length).toBeGreaterThan(50);
  expect(called.filter((name) => !registered.includes(name))).toEqual([]);
});
