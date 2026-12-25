import { describe, expect, it } from 'vitest';
import { creatorOf } from './creator';

const meta = (finalUrl: string, title = '', description = '', author: string | null = null) => ({
  finalUrl,
  title,
  description,
  author,
});

describe('creatorOf', () => {
  it('reads the ways Instagram names someone', () => {
    const reel = 'https://www.instagram.com/reel/abc/';
    const says = (title: string, description = '') =>
      creatorOf(reel, meta(reel, title, description));
    expect(says('Ana Pop on Instagram: "Grids - the basics"')).toBe('Ana Pop');
    expect(
      says('Ana Pop on Instagram: "x"', '1,204 likes, 9 comments - ana.pop on May 1, 2026: "x"'),
    ).toBe('Ana Pop (@ana.pop)');
    expect(says('Ana Pop (@ana.pop) • Instagram reel')).toBe('Ana Pop (@ana.pop)');
    expect(says('Instagram')).toBeNull();
    expect(creatorOf('https://www.instagram.com/ana.pop/reel/abc/', null)).toBe('@ana.pop');
  });

  it('takes the name the site gives, with the account from the address', () => {
    const video = 'https://www.tiktok.com/@typemaker/video/1';
    expect(creatorOf('https://vm.tiktok.com/Z1/', meta(video, 'x', '', 'Type Maker'))).toBe(
      'Type Maker (@typemaker)',
    );
    expect(creatorOf(video, meta(video, 'x', '', 'typemaker'))).toBe('typemaker');
    expect(creatorOf(video, null)).toBe('@typemaker');
    expect(creatorOf('https://x.com/i/status/1', null)).toBeNull();
    expect(creatorOf('https://youtu.be/a', meta('https://youtu.be/a', 'x', '', 'The Futur'))).toBe(
      'The Futur',
    );
  });
});
