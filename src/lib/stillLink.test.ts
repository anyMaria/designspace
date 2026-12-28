import { expect, it } from 'vitest';
import type { LinkMeta } from '@/platform/types';
import { linkState } from './stillLink';

const link = (url: string, meta: Partial<LinkMeta> = {}) => ({
  kind: 'link' as const,
  url,
  linkMeta: meta as LinkMeta,
  deletedAt: null,
});
const nothing = { files: 'failed', filesProblem: { code: 'nothing' } } as const;

it('marks links to videos and posts, and what was asked for', () => {
  expect(linkState(link('https://www.youtube.com/watch?v=a'))).toBe('link');
  expect(linkState(link('https://www.youtube.com/watch?v=a', { files: 'wanted' }))).toBe('wanted');
  expect(linkState(link('https://www.youtube.com/watch?v=a', nothing))).toBe('link');
  expect(linkState(link('https://example.com/a', { files: 'failed' }))).toBe('link');
});

it('leaves ordinary links alone, and posts that are only words', () => {
  expect(linkState(link('https://example.com/a'))).toBeNull();
  expect(linkState(link('https://x.com/a/status/1', nothing))).toBeNull();
  expect(linkState({ ...link('https://youtu.be/a'), kind: 'video' })).toBeNull();
});
