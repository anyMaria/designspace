import type { Editor } from '@tiptap/core';
import { Fragment, type Node as PageNode } from '@tiptap/pm/model';

/** What was around a link when it became the item itself, so that it can go back into its sentence. */
export type Sentence = 'both' | 'before' | 'after' | null;

/** Turns the @ link at `pos` into the picture (or card) of its item. The sentence it stood in goes on
 * under it. */
export function showOnPage(editor: Editor, pos: number): void {
  const { doc, schema, tr } = editor.state;
  const link = doc.nodeAt(pos);
  if (link?.type.name !== 'itemLink') return;
  const $pos = doc.resolve(pos);
  const text = $pos.parent;
  const isSpace = (at: number): boolean => doc.textBetween(at, at + 1) === ' ';
  let from = pos;
  let to = pos + link.nodeSize;
  while (from > $pos.start() && isSpace(from - 1)) from--;
  while (to < $pos.end() && isSpace(to)) to++;
  const before = text.content.cut(0, from - $pos.start());
  const after = text.content.cut(to - $pos.start());

  const around = $pos.node(-1);
  const index = $pos.index(-1);
  const parts = (keepEmpty: boolean): PageNode[] => {
    const hasBefore = keepEmpty || before.size > 0;
    const hasAfter = after.size > 0;
    const sentence: Sentence =
      hasBefore && hasAfter ? 'both' : hasBefore ? 'before' : hasAfter ? 'after' : null;
    return [
      ...(hasBefore ? [text.copy(before)] : []),
      schema.nodes.libraryItem.create({ itemId: link.attrs.itemId as string, sentence }),
      ...(hasAfter ? [schema.nodes.paragraph.create(null, after)] : []),
    ];
  };
  // A list item has to start with text, even with none.
  for (const keepEmpty of [false, true]) {
    const nodes = Fragment.from(parts(keepEmpty));
    if (!around.canReplace(index, index + 1, nodes)) continue;
    editor.view.dispatch(tr.replaceWith($pos.before(), $pos.after(), nodes));
    return;
  }
  // Where only words can be, such as the title of a list that folds: it comes under it.
  const label = String(link.attrs.label);
  tr.insert(
    $pos.after(1),
    schema.nodes.libraryItem.create({ itemId: link.attrs.itemId as string }),
  );
  if (label) tr.replaceWith(pos, pos + link.nodeSize, schema.text(label));
  editor.view.dispatch(tr);
}

/** Turns the picture at `pos` into a link in the text, back in its sentence if it came from one. */
export function showAsLink(editor: Editor, pos: number, label: string): void {
  const { doc, schema, tr } = editor.state;
  const item = doc.nodeAt(pos);
  if (item?.type.name !== 'libraryItem') return;
  const $pos = doc.resolve(pos);
  const sentence = item.attrs.sentence as Sentence;
  const link = schema.nodes.itemLink.create({ itemId: item.attrs.itemId as string, label });
  const near = (node: PageNode | null): PageNode | null =>
    node?.isTextblock && node.type.validContent(Fragment.from(link)) ? node : null;
  const before = sentence === 'both' || sentence === 'before' ? near($pos.nodeBefore) : null;
  const next = doc.resolve(pos + item.nodeSize).nodeAfter;
  const after = sentence === 'both' || sentence === 'after' ? near(next) : null;

  const space = schema.text(' ');
  const goesOnWithWord = !/^[\s.,;:!?)\]…’”»]/u.test(after?.textContent ?? '');
  const content = Fragment.from([
    ...(before?.content.size ? [...before.content.content, space] : []),
    link,
    ...(after?.content.size ? [...(goesOnWithWord ? [space] : []), ...after.content.content] : []),
  ]);
  const text = before ? before.copy(content) : schema.nodes.paragraph.create(null, content);
  editor.view.dispatch(
    tr.replaceWith(
      pos - (before?.nodeSize ?? 0),
      pos + item.nodeSize + (after?.nodeSize ?? 0),
      text,
    ),
  );
}
