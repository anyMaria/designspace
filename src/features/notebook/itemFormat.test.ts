import { Editor, type JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { pageExtensions } from '@/lib/tiptap/pageNodes';
import { showAsLink, showOnPage } from './itemFormat';

const text = (value: string): JSONContent => ({ type: 'text', text: value });
const link: JSONContent = { type: 'itemLink', attrs: { itemId: 'a', label: 'Wig' } };
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });

function page(...content: JSONContent[]): Editor {
  return new Editor({ extensions: pageExtensions, content: { type: 'doc', content } });
}
function find(editor: Editor, type: string): number {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === type) at = pos;
  });
  return at;
}
/** The blocks of the page, without the empty line at its end. */
function shape(editor: Editor): string[] {
  const list: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'libraryItem') list.push(`[${String(node.attrs.itemId)}]`);
    if (node.isTextblock)
      list.push(node.textBetween(0, node.content.size, '', (n) => `@${String(n.attrs.label)}`));
  });
  return list.at(-1) === '' ? list.slice(0, -1) : list;
}

describe('an @ reference as a link or as the picture', () => {
  it.each([
    ['in a sentence', p(text('I like the '), link, text(' most.')), ['I like the', '[a]', 'most.']],
    ['before a comma', p(text('See '), link, text(', it is pink')), ['See', '[a]', ', it is pink']],
    ['at the start', p(link, text(' is pink')), ['[a]', 'is pink']],
    ['at the end', p(text('Like '), link), ['Like', '[a]']],
    ['alone', p(link), ['[a]']],
  ])('%s: goes there and back', (_name, block, shown) => {
    const editor = page(block);
    const before = shape(editor);
    showOnPage(editor, find(editor, 'itemLink'));
    expect(shape(editor)).toEqual(shown);
    showAsLink(editor, find(editor, 'libraryItem'), 'Wig');
    expect(shape(editor)).toEqual(before);
  });

  it('works in a list', () => {
    const editor = page({
      type: 'bulletList',
      content: [{ type: 'listItem', content: [p(link, text(' first'))] }],
    });
    showOnPage(editor, find(editor, 'itemLink'));
    expect(shape(editor)).toEqual(['', '[a]', 'first']);
    showAsLink(editor, find(editor, 'libraryItem'), 'Wig');
    expect(shape(editor)).toEqual(['@Wig first']);
  });

  it('comes under the title of a folding list, which keeps its words', () => {
    const editor = page({
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [text('About '), link] },
        { type: 'detailsContent', content: [p(text('inside'))] },
      ],
    });
    showOnPage(editor, find(editor, 'itemLink'));
    expect(shape(editor)).toEqual(['About Wig', 'inside', '[a]']);
  });

  it('does not join a picture that was put there by itself with the text around it', () => {
    const editor = page(
      p(text('one')),
      { type: 'libraryItem', attrs: { itemId: 'a' } },
      p(text('two')),
    );
    showAsLink(editor, find(editor, 'libraryItem'), 'Wig');
    expect(shape(editor)).toEqual(['one', '@Wig', 'two']);
  });

  it('is one step to undo', () => {
    const editor = page(p(text('a '), link, text(' b')));
    const before = shape(editor);
    showOnPage(editor, find(editor, 'itemLink'));
    editor.commands.undo();
    expect(shape(editor)).toEqual(before);
  });
});
