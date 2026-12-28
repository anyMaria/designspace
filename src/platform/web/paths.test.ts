// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { rangeResponse } from './paths';

const file = new Blob(['0123456789']);
const get = (range: string | null) => rangeResponse(file, range, 'video/mp4');

describe('rangeResponse', () => {
  it('sends the whole file when no part is asked for', () => {
    const response = get(null);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Length')).toBe('10');
  });

  // Safari starts every video with "bytes=0-1".
  it.each([
    ['bytes=0-1', '0-1', '2'],
    ['bytes=4-', '4-9', '6'],
    ['bytes=-3', '7-9', '3'],
    ['bytes=5-100', '5-9', '5'],
  ])('answers %s', (range, part, length) => {
    const response = get(range);
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe(`bytes ${part}/10`);
    expect(response.headers.get('Content-Length')).toBe(length);
  });

  it('refuses a part that is not there', () => {
    expect(get('bytes=20-30').status).toBe(416);
  });
});
