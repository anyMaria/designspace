import { marked, type Token, type Tokens } from 'marked';

/** Pages of a notebook as Markdown, and back: how Claude reads and writes them
 * (docs/CLAUDE_PLAN.md). */

export interface DocNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}
type Marks = NonNullable<DocNode['marks']>;

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};
const plain = (text: string): string =>
  text.replace(/&(?:amp|lt|gt|quot|nbsp|#39);/g, (e) => ENTITIES[e]);

const ITEM_HREF = /^item:(\w+)$/;

/** The item that a line `![name](item:<id>)` shows. */
const itemOf = (token: Token): string | null =>
  token.type === 'image' ? (ITEM_HREF.exec(String(token.href))?.[1] ?? null) : null;

function inline(tokens: Token[] = [], marks: Marks = []): DocNode[] {
  const text = (value: string): DocNode[] =>
    value ? [{ type: 'text', text: value, ...(marks.length > 0 ? { marks } : {}) }] : [];
  return tokens.flatMap((token): DocNode[] => {
    const inner = (token as { tokens?: Token[] }).tokens;
    const within = (mark: Marks[number]): DocNode[] => inline(inner, [...marks, mark]);
    switch (token.type) {
      case 'strong':
        return within({ type: 'bold' });
      case 'em':
        return within({ type: 'italic' });
      case 'del':
        return within({ type: 'strike' });
      case 'codespan':
        // Code is never bold or a link at the same time.
        return [{ type: 'text', text: plain(token.text as string), marks: [{ type: 'code' }] }];
      case 'link': {
        const itemId = ITEM_HREF.exec(String(token.href))?.[1];
        if (itemId) {
          const label = inline(inner)
            .map((n) => n.text ?? '')
            .join('')
            .replace(/^@/, '');
          return [
            { type: 'itemLink', attrs: { itemId, label }, ...(marks.length > 0 ? { marks } : {}) },
          ];
        }
        return /^(https?:|mailto:)/i.test(String(token.href))
          ? within({ type: 'link', attrs: { href: token.href as string } })
          : inline(inner, marks);
      }
      case 'image':
        return text(plain(token.text as string));
      case 'br':
        return [{ type: 'hardBreak' }];
      case 'html':
      case 'checkbox':
        return [];
      default:
        return token.type === 'text' && inner
          ? inline(inner, marks)
          : text(plain(String((token as Tokens.Text).text ?? '')).replace(/\n/g, ' '));
    }
  });
}

const paragraph = (content: DocNode[]): DocNode =>
  content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' };

/** A paragraph, with the pictures in it on lines of their own. */
function lines(tokens: Token[] = []): DocNode[] {
  const out: DocNode[] = [];
  let run: Token[] = [];
  const flush = (): void => {
    const content = inline(run);
    if (content.some((n) => n.type === 'itemLink' || n.text?.trim())) out.push(paragraph(content));
    run = [];
  };
  for (const token of tokens) {
    const itemId = itemOf(token);
    if (!itemId) {
      run.push(token);
      continue;
    }
    flush();
    out.push({ type: 'libraryItem', attrs: { itemId, size: 'medium' } });
  }
  flush();
  return out;
}

function listItem(item: Tokens.ListItem, task: boolean): DocNode {
  const content = blocks(item.tokens.filter((t) => t.type !== 'checkbox'));
  // An item of a list begins with a line of text.
  if (content[0]?.type !== 'paragraph') content.unshift(paragraph([]));
  return task
    ? { type: 'taskItem', attrs: { checked: item.checked === true }, content }
    : { type: 'listItem', content };
}

/** Markdown lets a list have some items with a box; on a page these are lists of their own. */
function lists(list: Tokens.List): DocNode[] {
  const out: DocNode[] = [];
  list.items.forEach((item, i) => {
    const type = item.task ? 'taskList' : list.ordered ? 'orderedList' : 'bulletList';
    if (out.at(-1)?.type !== type)
      out.push({
        type,
        ...(type === 'orderedList' ? { attrs: { start: (Number(list.start) || 1) + i } } : {}),
        content: [],
      });
    out.at(-1)?.content?.push(listItem(item, item.task));
  });
  return out;
}

function blocks(tokens: Token[]): DocNode[] {
  return tokens.flatMap((token): DocNode[] => {
    switch (token.type) {
      case 'heading': {
        const { depth, tokens: inner } = token as Tokens.Heading;
        return [{ type: 'heading', attrs: { level: Math.min(depth, 3) }, content: inline(inner) }];
      }
      case 'paragraph':
      case 'text':
        return lines(token.tokens ?? [token]);
      case 'list':
        return lists(token as Tokens.List);
      case 'blockquote': {
        const content = blocks((token as Tokens.Blockquote).tokens);
        return content.length > 0 ? [{ type: 'blockquote', content }] : [];
      }
      case 'code': {
        const text = (token as Tokens.Code).text;
        return [{ type: 'codeBlock', ...(text ? { content: [{ type: 'text', text }] } : {}) }];
      }
      case 'hr':
        return [{ type: 'horizontalRule' }];
      case 'table': {
        // Pages have no tables: a line for each row, with the names of the columns.
        const { header, rows } = token as Tokens.Table;
        return [
          {
            type: 'bulletList',
            content: rows.map((row) => ({
              type: 'listItem',
              content: [
                paragraph(
                  row.flatMap((cell, i): DocNode[] => {
                    const value = inline(cell.tokens);
                    if (value.length === 0) return [];
                    const name = plain(header[i]?.text ?? '');
                    const label: DocNode[] = name
                      ? [{ type: 'text', text: `${name}: `, marks: [{ type: 'bold' }] }]
                      : [];
                    return [...(i > 0 ? [{ type: 'text', text: ' · ' }] : []), ...label, ...value];
                  }),
                ),
              ],
            })),
          },
        ].filter((list) => list.content.length > 0);
      }
      default:
        return []; // empty lines, HTML, definitions
    }
  });
}

/** The blocks of a page for a text in Markdown. */
export function markdownToBlocks(markdown: string): DocNode[] {
  return blocks(marked.lexer(markdown, { gfm: true }));
}

// ---------------------------------------------------------------------------- To Markdown

const WRAP: Record<string, string> = { bold: '**', italic: '*', strike: '~~', code: '`' };

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function inlineText(nodes: DocNode[] = [], nameOf: (id: string) => string): string {
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '  \n';
      if (node.type === 'itemLink')
        return `[[${nameOf(String(node.attrs?.itemId)) || str(node.attrs?.label)}]]`;
      const text = node.text ?? '';
      if (!text.trim()) return text;
      // Marks hold on to the words: `**word** `, not `**word **`.
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ['', '', text, ''];
      const marked = (node.marks ?? []).reduce(
        (inner, { type, attrs }) =>
          type === 'link'
            ? `[${inner}](${str(attrs?.href)})`
            : `${WRAP[type] ?? ''}${inner}${WRAP[type] ?? ''}`,
        words,
      );
      return `${before}${marked}${after}`;
    })
    .join('');
}

const indent = (text: string, first: string): string =>
  first + text.split('\n').join(`\n${' '.repeat(first.length)}`);

/** A page as Markdown. `nameOf` gives the title of an item of the library. */
export function docToMarkdown(body: unknown, nameOf: (id: string) => string): string {
  const all = (nodes: DocNode[] = [], between = '\n\n'): string =>
    nodes
      .map(block)
      .filter((text) => text.trim() !== '')
      .join(between);
  function block(node: DocNode, index: number): string {
    const { type, attrs, content } = node;
    switch (type) {
      case 'heading':
        return `${'#'.repeat(Number(attrs?.level) || 1)} ${inlineText(content, nameOf)}`;
      case 'orderedList':
        return (content ?? [])
          .map((n, i) => indent(all(n.content, '\n'), `${Number(attrs?.start ?? 1) + i}. `))
          .join('\n');
      case 'bulletList':
      case 'taskList':
        return all(content, '\n');
      case 'listItem':
        return indent(all(content, '\n'), '- ');
      case 'taskItem':
        return indent(all(content, '\n'), attrs?.checked ? '- [x] ' : '- [ ] ');
      case 'blockquote':
        return all(content)
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');
      case 'codeBlock':
        return `\`\`\`\n${inlineText(content, nameOf)}\n\`\`\``;
      case 'horizontalRule':
        return '---';
      case 'libraryItem':
        return `[[${nameOf(String(attrs?.itemId)) || 'item'}]]`;
      case 'drawing':
        return '(a drawing)';
      case 'paragraph':
      case 'detailsSummary':
        return inlineText(content, nameOf);
      default:
        return index >= 0 ? all(content) : '';
    }
  }
  return all((body as DocNode | null)?.content);
}
