import { describe, expect, it } from 'vitest';
import { generateText, getSchema } from '@tiptap/core';
import { pageExtensions } from './tiptap/pageNodes';
import { docToMarkdown, markdownToBlocks } from './markdown';

const schema = getSchema(pageExtensions);
/** The blocks as a page, which must be one the editor accepts. */
function page(markdown: string): { type: string; content: ReturnType<typeof markdownToBlocks> } {
  const doc = { type: 'doc', content: markdownToBlocks(markdown) };
  schema.nodeFromJSON(doc).check();
  return doc;
}
const back = (markdown: string): string =>
  docToMarkdown(page(markdown), (id) => (id === '01ABC' ? 'Poster' : ''));

describe('Markdown and pages', () => {
  it('keeps headings, lists, to-dos, quotes, code and marks both ways', () => {
    const text = [
      '# Bauhaus',
      'A school in **Weimar**, *then* Dessau, see [the archive](https://www.bauhaus.de/en/).',
      '- one\n- two\n  - under two',
      '- [ ] visit\n- [x] read `A & B`',
      '1. first\n2. second',
      '> Less, but *better*',
      '```\nconst a = 1;\n```',
      '---',
    ].join('\n\n');
    // Between two kinds of list there is no empty line to keep.
    expect(back(text).replace(/\n+/g, '\n')).toBe(text.replace(/\n+/g, '\n'));
  });

  it('puts a picture on its own line, also in the middle of a text', () => {
    const { content } = page('Look ![A poster](item:01ABC) at this');
    expect(content.map((n) => n.type)).toEqual(['paragraph', 'libraryItem', 'paragraph']);
    expect(content[1].attrs).toEqual({ itemId: '01ABC', size: 'medium' });
    expect(back('![x](item:01ABC)')).toBe('[[Poster]]');
  });

  it('names an item in a sentence, like @ does', () => {
    const { content } = page('Look at [@A *poster*](item:01ABC), **[bold](item:01ABC)**');
    expect(content[0].content?.[1]).toEqual({
      type: 'itemLink',
      attrs: { itemId: '01ABC', label: 'A poster' },
    });
    expect(page('- [only](item:01ABC)').content[0].type).toBe('bulletList');
    expect(back('See [x](item:01ABC)')).toBe('See [[Poster]]');
  });

  it('makes a valid page of everything else', () => {
    const doc = page(
      [
        '##### Deep',
        '| Who | When |\n|---|---|\n| Klee | 1921 |',
        '<div onclick="x()">html</div>',
        '[bad](javascript:alert(1)) and ![web](https://a.test/b.jpg)',
        '1. a\n2. ![x](item:01ABC)',
        '- [ ] a\n- b',
        '**[`code link`](https://a.test)**',
        '#',
        '>',
        'A &amp; B',
      ].join('\n\n'),
    );
    const text = generateText(doc, pageExtensions);
    expect(text).toContain('Who: Klee · When: 1921');
    expect(text).toContain('A & B');
    expect(JSON.stringify(doc)).not.toMatch(/javascript|onclick/);
  });
});
