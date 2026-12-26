/** What Claude and the app say to each other through the Worker (docs/CLAUDE_PLAN.md). The Worker
 * (cloud/src/claude) and the app share these shapes. */

export type PlaceKind = 'notebook' | 'board';

/** Something on a shared mood board. */
export interface SharedItem {
  id: string;
  kind: string;
  title: string;
  tags?: string[];
  /** The address of a link, or where a picture or video came from. */
  url?: string;
  /** What a note says. */
  text?: string;
  description?: string;
  /** "Why I saved this". */
  why?: string;
  by?: string;
  colors?: string[];
  /** The version of its preview, when it has one. */
  thumb?: number;
}

export interface SharedPage {
  id: string;
  title: string;
  /** Markdown. */
  text: string;
}

/** A notebook or mood board with its "Share with Claude" switch on. */
export interface SharedPlace {
  id: string;
  kind: PlaceKind;
  name: string;
  items?: SharedItem[];
  pages?: SharedPage[];
}

/** A picture that the Worker fetched for Claude, waiting for a device. */
export interface SentPicture {
  /** The id its item gets, so Claude can speak about it before a device has it. */
  id: string;
  /** Where the Worker keeps it: `i/<file>`. */
  file: string;
  name: string;
  type: string;
  title: string;
  /** The page it is from. */
  source?: string;
}

export type NewThing =
  | { kind: 'picture'; id: string; picture: SentPicture; note?: string; tags: string[] }
  | { kind: 'link'; id: string; url: string; title?: string; note?: string; tags: string[] }
  | { kind: 'note'; id: string; text: string; tags: string[] };

/** What Claude did, for a device to do in the library. It can only add. In a text, a picture is a
 * line `![name](item:<id>)`, and `[name](item:<id>)` names an item in a sentence, like @ does.
 * `linked` has the ids of what was in the library already. Only a text with such ids has it: the
 * Worker keeps those from a device that doesn't know them yet. */
export type ClaudeOp =
  | {
      type: 'page';
      id: string;
      notebookId: string;
      title: string;
      text: string;
      pictures: SentPicture[];
      linked?: string[];
    }
  | {
      type: 'append';
      pageId: string;
      text: string;
      pictures: SentPicture[];
      linked?: string[];
    }
  | { type: 'things'; boardId: string; things: NewThing[] }
  | { type: 'tags'; itemIds: string[]; tags: string[] };

export interface ClaimedOp {
  id: string;
  op: ClaudeOp;
}

/** With every sync: what there is to do for Claude. */
export interface ClaudeStatus {
  connected: boolean;
  /** How many things Claude did that no device has taken yet. */
  waiting: number;
  /** The shared places the Worker has, and what each looked like (a hash). */
  places: Record<string, string>;
}
