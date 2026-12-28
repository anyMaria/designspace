import { newId } from '../../../src/lib/ids';
import type {
  NewThing,
  SentPicture,
  SharedItem,
  SharedPage,
  SharedPlace,
} from '../../../src/sync/claudeTypes';
import type { Env } from '../env';
import { addOp, allPlaces } from './store';
import { keepPicture, PictureError, webAddress } from './pictures';

/** What Claude can do: read what is shared, and add to it. There is deliberately nothing that
 * removes or replaces. */

export type Content =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

export interface Call {
  env: Env;
  /** The Worker's own address. */
  own: string;
  now: number;
}

/** Something Claude can put right itself: it reads the message and tries again. */
export class ToolError extends Error {}

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
  run: (args: Record<string, unknown>, call: Call) => Promise<Content[]>;
}

const MAX_TEXT = 60_000;
const MAX_THINGS = 12;
const MAX_TAGS = 10;
const READS = { readOnlyHint: true, openWorldHint: false };
const ADDS = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

const say = (data: unknown): Content[] => [
  { type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) },
];

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

function tagsOf(value: unknown): string[] {
  const list = Array.isArray(value) ? value.map((t) => text(t, 60).replace(/^#/, '')) : [];
  return [...new Set(list.filter(Boolean))].slice(0, MAX_TAGS);
}

async function place(call: Call, id: unknown, kind: SharedPlace['kind']): Promise<SharedPlace> {
  const found = (await allPlaces(call.env)).find((p) => p.id === id && p.kind === kind);
  if (found) return found;
  throw new ToolError(
    `There is no shared ${kind} with this id. Use list_shared to see what is shared. If it is missing, the owner can turn on "Share with Claude" for it in Designspace.`,
  );
}

async function pageAt(call: Call, id: unknown): Promise<{ in: SharedPlace; page: SharedPage }> {
  for (const p of await allPlaces(call.env)) {
    const page = p.pages?.find((x) => x.id === id);
    if (page) return { in: p, page };
  }
  throw new ToolError('There is no shared page with this id. Use read_notebook to see the pages.');
}

const ITEM = /(!?)\[([^\]]*)\]\(\s*<?item:(\w+)>?\s*\)/g;

/** Links to what is in the library: only to what is shared, the rest becomes plain words. */
async function withLinks(
  call: Call,
  markdown: string,
): Promise<{ text: string; linked: string[]; problems: string[] }> {
  const linked = new Set<string>();
  const problems: string[] = [];
  if (!markdown.includes('item:')) return { text: markdown, linked: [], problems };
  const places = await allPlaces(call.env);
  const items = new Set(places.flatMap((p) => p.items?.map((i) => i.id) ?? []));
  const pages = new Set(places.flatMap((p) => p.pages?.map((x) => x.id) ?? []));
  const text = markdown.replace(ITEM, (_whole, shown: string, name: string, id: string) => {
    if (!items.has(id) && !pages.has(id)) {
      problems.push(`item:${id}: nothing with this id is shared`);
      return name;
    }
    linked.add(id);
    // A page is named, not shown.
    return `${items.has(id) ? shown : ''}[${name || 'item'}](item:${id})`;
  });
  return { text, linked: [...linked], problems };
}

const IMAGE = /!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** Fetches the pictures of a text, and leaves each on a line of its own. One that can't be fetched
 * becomes a link. */
async function withPictures(
  call: Call,
  written: string,
): Promise<{ text: string; pictures: SentPicture[]; linked?: string[]; problems: string[] }> {
  const pictures: SentPicture[] = [];
  const { text: markdown, linked, problems } = await withLinks(call, written);
  let out = '';
  let from = 0;
  for (const match of markdown.matchAll(IMAGE)) {
    const [whole, alt, address] = match;
    out += markdown.slice(from, match.index);
    from = match.index + whole.length;
    if (address.startsWith('item:')) {
      out += `\n\n${whole}\n\n`;
      continue;
    }
    try {
      if (pictures.length >= MAX_THINGS)
        throw new PictureError(`one call can add ${MAX_THINGS} pictures`);
      const picture = await keepPicture(call.env, address, { ...call, title: text(alt, 200) });
      pictures.push(picture);
      out += `\n\n![${picture.title}](item:${picture.id})\n\n`;
    } catch (err) {
      if (!(err instanceof PictureError)) throw err;
      problems.push(`${address}: ${err.message}`);
      out += webAddress(address, call.own) ? `[${alt || address}](${address})` : alt;
    }
  }
  out += markdown.slice(from);
  return { text: out.trim(), pictures, problems, ...(linked.length > 0 ? { linked } : {}) };
}

const result = (data: Record<string, unknown>, problems: string[]): Content[] =>
  say({
    ...data,
    ...(problems.length > 0 ? { not_added: problems } : {}),
    note: 'Saved. It shows in Designspace as soon as one of the owner’s devices is open.',
  });

const string = (description: string) => ({ type: 'string', description });
const tags = {
  type: 'array',
  items: { type: 'string' },
  description: 'A few short tags. Prefer the ones that are used on the board already.',
};

export const TOOLS: Tool[] = [
  {
    name: 'list_shared',
    title: 'List what is shared',
    description:
      'Lists the notebooks and mood boards that the owner shared with Claude, with their ids. Nothing else in Designspace can be seen or changed.',
    inputSchema: { type: 'object', properties: {} },
    annotations: READS,
    run: async (_args, { env }) => {
      const places = await allPlaces(env);
      if (places.length === 0)
        return say(
          'Nothing is shared yet. In Designspace, the owner can turn on "Share with Claude" for a notebook or mood board (Settings → Claude). It takes a moment to arrive.',
        );
      return say({
        notebooks: places
          .filter((p) => p.kind === 'notebook')
          .map((p) => ({ id: p.id, name: p.name, pages: p.pages?.length ?? 0 })),
        mood_boards: places
          .filter((p) => p.kind === 'board')
          .map((p) => ({ id: p.id, name: p.name, items: p.items?.length ?? 0 })),
      });
    },
  },
  {
    name: 'read_notebook',
    title: 'Read a notebook',
    description: 'Lists the pages of a shared notebook, with how each begins.',
    inputSchema: {
      type: 'object',
      properties: { notebook_id: string('From list_shared') },
      required: ['notebook_id'],
    },
    annotations: READS,
    run: async (args, call) => {
      const { name, pages = [] } = await place(call, args.notebook_id, 'notebook');
      return say({
        name,
        pages: pages.map((p) => ({ id: p.id, title: p.title, begins: p.text.slice(0, 160) })),
      });
    },
  },
  {
    name: 'read_page',
    title: 'Read a page',
    description:
      'Reads a page of a shared notebook as Markdown. Pictures and other things from the library are written as [[name]].',
    inputSchema: {
      type: 'object',
      properties: { page_id: string('From read_notebook') },
      required: ['page_id'],
    },
    annotations: READS,
    run: async (args, call) => {
      const { page } = await pageAt(call, args.page_id);
      return say(`# ${page.title || 'Untitled page'}\n\n${page.text}`);
    },
  },
  {
    name: 'read_board',
    title: 'Read a mood board',
    description:
      'Lists what is on a shared mood board: titles, tags, notes, sources and colours. 60 at a time.',
    inputSchema: {
      type: 'object',
      properties: {
        board_id: string('From list_shared'),
        from: { type: 'integer', minimum: 0, description: 'Where to go on. Starts at 0.' },
      },
      required: ['board_id'],
    },
    annotations: READS,
    run: async (args, call) => {
      const { name, items = [] } = await place(call, args.board_id, 'board');
      const from = Number.isSafeInteger(args.from) ? Math.max(0, args.from as number) : 0;
      const next = from + 60;
      return say({
        name,
        items_in_all: items.length,
        items: items.slice(from, next).map(({ thumb, ...item }) => ({
          ...item,
          ...(thumb ? { has_picture: true } : {}),
        })),
        ...(next < items.length ? { go_on_from: next } : {}),
      });
    },
  },
  {
    name: 'look_at_item',
    title: 'Look at an item',
    description:
      'Shows the picture of one item on a shared mood board. Use it when how something looks matters.',
    inputSchema: {
      type: 'object',
      properties: { item_id: string('From read_board') },
      required: ['item_id'],
    },
    annotations: READS,
    run: async (args, { env }) => {
      const item = (await allPlaces(env))
        .flatMap((p) => p.items ?? [])
        .find((i) => i.id === args.item_id);
      if (!item) throw new ToolError('There is no item with this id on a shared mood board.');
      const file = item.thumb ? await env.FILES.get(`t/${item.id}/${item.thumb}-t512`) : null;
      const type = file?.httpMetadata?.contentType ?? '';
      if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(type))
        throw new ToolError('Its picture is not online yet. Try again in a few minutes.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return [
        { type: 'text', text: item.title },
        { type: 'image', data: btoa(binary), mimeType: type },
      ];
    },
  },
  {
    name: 'write_page',
    title: 'Write a new page',
    description:
      'Adds a new page to a shared notebook. The text is Markdown: headings, lists, to-do lists (- [ ]), quotes, bold, italic and links. A picture is ![what it shows](https://address-of-the-picture.jpg). To name something from a shared mood board in a sentence, as the owner does with @, write [its name](item:ID) with the id from read_board; ![its name](item:ID) shows it on the page. A page id from read_notebook works too. If the title says nothing (such as "image"), look at the item and give it a short name that does. Name the sources.',
    inputSchema: {
      type: 'object',
      properties: {
        notebook_id: string('From list_shared'),
        title: string('Short title of the page'),
        text: string('The page, in Markdown, without its title'),
      },
      required: ['notebook_id', 'title', 'text'],
    },
    annotations: ADDS,
    run: async (args, call) => {
      const notebook = await place(call, args.notebook_id, 'notebook');
      const title = text(args.title, 200);
      const made = await withPictures(call, text(args.text, MAX_TEXT));
      if (!title && !made.text) throw new ToolError('The page needs a title or some text.');
      const id = newId();
      const { pictures } = made;
      await addOp(
        call.env,
        {
          type: 'page',
          id,
          notebookId: notebook.id,
          title,
          text: made.text,
          pictures,
          ...(made.linked ? { linked: made.linked } : {}),
        },
        [{ ...notebook, pages: [...(notebook.pages ?? []), { id, title, text: made.text }] }],
        call.now,
      );
      return result(
        { page_id: id, pictures: pictures.length, links: made.linked?.length ?? 0 },
        made.problems,
      );
    },
  },
  {
    name: 'add_to_page',
    title: 'Add to a page',
    description:
      'Adds Markdown to the end of a page in a shared notebook. What is there already stays as it is.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id: string('From read_notebook'),
        text: string(
          'What to add, in Markdown. Pictures and links to items work as in write_page.',
        ),
      },
      required: ['page_id', 'text'],
    },
    annotations: ADDS,
    run: async (args, call) => {
      const found = await pageAt(call, args.page_id);
      const made = await withPictures(call, text(args.text, MAX_TEXT));
      if (!made.text) throw new ToolError('There is nothing to add.');
      const { pictures } = made;
      const pages = found.in.pages?.map((p) =>
        p.id === found.page.id ? { ...p, text: `${p.text}\n\n${made.text}` } : p,
      );
      await addOp(
        call.env,
        {
          type: 'append',
          pageId: found.page.id,
          text: made.text,
          pictures,
          ...(made.linked ? { linked: made.linked } : {}),
        },
        [{ ...found.in, pages }],
        call.now,
      );
      return result(
        { page_id: found.page.id, pictures: pictures.length, links: made.linked?.length ?? 0 },
        made.problems,
      );
    },
  },
  {
    name: 'add_to_board',
    title: 'Add to a mood board',
    description: `Adds up to ${MAX_THINGS} things to a shared mood board. Each is one of: a picture (picture_url is the address of the picture file itself, page_url the page it is from), a link (only page_url), or a note (only note). Give every picture and link a title and tags. If a picture can't be fetched, its page is added as a link instead.`,
    inputSchema: {
      type: 'object',
      properties: {
        board_id: string('From list_shared'),
        things: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_THINGS,
          items: {
            type: 'object',
            properties: {
              picture_url: string('Address of the picture file (JPEG, PNG, WebP, GIF or AVIF)'),
              page_url: string('The page to link to, or the page the picture is from'),
              title: string('Short title, with who made it if known'),
              note: string('Why it is here, or the text of a note'),
              tags,
            },
          },
        },
      },
      required: ['board_id', 'things'],
    },
    annotations: ADDS,
    run: async (args, call) => {
      const board = await place(call, args.board_id, 'board');
      const wanted = (Array.isArray(args.things) ? args.things : []).slice(0, MAX_THINGS);
      const problems: string[] = [];
      const things: NewThing[] = [];
      for (const raw of wanted as Record<string, unknown>[]) {
        const title = text(raw?.title, 200);
        const note = text(raw?.note, 4000);
        const own = { tags: tagsOf(raw?.tags), ...(note ? { note } : {}) };
        const page = webAddress(raw?.page_url, call.own)?.toString();
        if (raw?.picture_url) {
          try {
            const picture = await keepPicture(call.env, raw.picture_url, {
              ...call,
              title,
              source: page ?? webAddress(raw.picture_url, call.own)?.toString(),
            });
            things.push({ kind: 'picture', id: picture.id, picture, ...own });
            continue;
          } catch (err) {
            if (!(err instanceof PictureError)) throw err;
            problems.push(
              `${text(raw.picture_url, 300)}: ${err.message}${page ? '. Its page was added as a link' : ''}`,
            );
          }
        }
        if (page)
          things.push({
            kind: 'link',
            id: newId(),
            url: page,
            ...(title ? { title } : {}),
            ...own,
          });
        else if (note && !raw?.picture_url)
          things.push({
            kind: 'note',
            id: newId(),
            text: title ? `${title}\n${note}` : note,
            tags: own.tags,
          });
        else if (!raw?.picture_url) problems.push('A thing without a web address or a note');
      }
      if (things.length === 0)
        throw new ToolError(`Nothing could be added. ${problems.join('; ')}`.trim());
      const items = things.map((t): SharedItem => ({
        id: t.id,
        kind: t.kind === 'picture' ? 'image' : t.kind,
        title: t.kind === 'picture' ? t.picture.title : t.kind === 'link' ? (t.title ?? t.url) : '',
        tags: t.tags,
        ...(t.kind === 'note' ? { text: t.text } : {}),
        ...(t.kind === 'link' ? { url: t.url } : {}),
        ...(t.kind === 'picture' && t.picture.source ? { url: t.picture.source } : {}),
        ...(t.kind !== 'note' && t.note ? { why: t.note } : {}),
      }));
      await addOp(
        call.env,
        { type: 'things', boardId: board.id, things },
        [{ ...board, items: [...items, ...(board.items ?? [])] }],
        call.now,
      );
      return result(
        { added: things.map((t, i) => ({ id: t.id, kind: t.kind, title: items[i].title })) },
        problems,
      );
    },
  },
  {
    name: 'add_tags',
    title: 'Add tags',
    description: 'Adds tags to items on a shared mood board. Tags that are there stay.',
    inputSchema: {
      type: 'object',
      properties: {
        board_id: string('From list_shared'),
        item_ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 60 },
        tags,
      },
      required: ['board_id', 'item_ids', 'tags'],
    },
    annotations: { ...ADDS, openWorldHint: false },
    run: async (args, call) => {
      const board = await place(call, args.board_id, 'board');
      const more = tagsOf(args.tags);
      const asked = new Set(Array.isArray(args.item_ids) ? args.item_ids : []);
      const itemIds = (board.items ?? []).filter((i) => asked.has(i.id)).map((i) => i.id);
      if (itemIds.length === 0) throw new ToolError('None of these items is on this mood board.');
      if (more.length === 0) throw new ToolError('Give at least one tag.');
      const items = board.items?.map((i) =>
        asked.has(i.id) ? { ...i, tags: [...new Set([...(i.tags ?? []), ...more])] } : i,
      );
      await addOp(call.env, { type: 'tags', itemIds, tags: more }, [{ ...board, items }], call.now);
      return result({ tagged: itemIds.length, tags: more }, []);
    },
  },
];
