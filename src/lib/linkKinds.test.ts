import { describe, expect, it } from 'vitest';
import { isPost, leadsToFile, linkKey, linksOnly } from './linkKinds';

const url = (text: string): URL => new URL(text);

describe('isPost', () => {
  it.each([
    'https://www.instagram.com/p/DAbc_1-x/?igsh=abc',
    'https://www.instagram.com/reel/DAbc/',
    'https://instagram.com/some.one/reel/DAbc',
    'https://www.tiktok.com/@some.one/video/7301',
    'https://vm.tiktok.com/ZMabc/',
    'https://www.youtube.com/shorts/abc-123',
    'https://www.facebook.com/reel/123',
  ])('%s', (address) => expect(isPost(url(address))).toBe(true));

  it.each([
    'https://www.instagram.com/some.one/',
    'https://www.instagram.com/accounts/login/?next=/p/DAbc/',
    'https://www.youtube.com/watch?v=abc',
    'https://notinstagram.com/p/DAbc/',
  ])('not %s', (address) => expect(isPost(url(address))).toBe(false));
});

it('knows an address that is a file', () => {
  expect(leadsToFile(url('https://example.com/a/clip.MP4?x=1'))).toBe(true);
  expect(leadsToFile(url('https://example.com/guide.pdf'))).toBe(true);
  expect(leadsToFile(url('https://example.com/picture.jpg'))).toBe(false); // its own way in
  expect(leadsToFile(url('https://example.com/video'))).toBe(false);
});

it('reads a list of links, and leaves a sentence with a link alone', () => {
  const links = linksOnly('https://a.com/1\nhttps://a.com/2\n\nhttps://www.a.com/1/ ');
  expect(links.map(String)).toEqual(['https://www.a.com/1/', 'https://a.com/2']);
  expect(linksOnly('look at https://a.com/1')).toEqual([]);
  expect(linksOnly('')).toEqual([]);
});

it('sees through tracking, but not through what makes a page another page', () => {
  const same = 'https://www.instagram.com/p/DAbc/';
  expect(linkKey(url(`${same}?igsh=xyz&utm_source=ig`))).toBe(linkKey(url(same)));
  expect(linkKey(url('https://youtube.com/watch?v=1'))).not.toBe(
    linkKey(url('https://youtube.com/watch?v=2')),
  );
});
