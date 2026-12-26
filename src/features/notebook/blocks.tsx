import type { ChainedCommands } from '@tiptap/core';
import {
  AtSign,
  Code,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Images,
  List,
  ListOrdered,
  ListTodo,
  ListCollapse,
  Minus,
  PenLine,
  Quote,
} from 'lucide-react';
import { en } from '@/i18n/en';

const t = en.notebook.blocks;

/** What needs more than the editor itself. */
export interface PageActions {
  chooseFiles: () => void;
  chooseFromLibrary: () => void;
  writeByHand: () => void;
}

export interface Block {
  id: string;
  label: string;
  icon: typeof Code;
  /** Also a button above the page, not only in the `/` list. */
  onBar: boolean;
  active?: [name: string, attrs?: Record<string, unknown>];
  run: (chain: ChainedCommands, actions: PageActions) => ChainedCommands;
}

const heading = (level: 1 | 2 | 3, icon: Block['icon'], onBar: boolean): Block => ({
  id: `h${level}`,
  label: t.heading(level),
  icon,
  onBar,
  active: ['heading', { level }],
  run: (chain) => chain.toggleHeading({ level }),
});

export const BLOCKS: Block[] = [
  heading(1, Heading1, true),
  heading(2, Heading2, true),
  heading(3, Heading3, false),
  {
    id: 'bullets',
    label: t.bullets,
    icon: List,
    onBar: true,
    active: ['bulletList'],
    run: (chain) => chain.toggleBulletList(),
  },
  {
    id: 'numbers',
    label: t.numbers,
    icon: ListOrdered,
    onBar: false,
    active: ['orderedList'],
    run: (chain) => chain.toggleOrderedList(),
  },
  {
    id: 'todo',
    label: t.todo,
    icon: ListTodo,
    onBar: true,
    active: ['taskList'],
    run: (chain) => chain.toggleTaskList(),
  },
  {
    id: 'toggle',
    label: t.toggle,
    icon: ListCollapse,
    onBar: true,
    active: ['details'],
    run: (chain) => chain.setDetails().updateAttributes('details', { open: true }),
  },
  {
    id: 'files',
    label: t.files,
    icon: ImagePlus,
    onBar: true,
    run: (chain, actions) => {
      actions.chooseFiles();
      return chain;
    },
  },
  {
    id: 'library',
    label: t.library,
    icon: Images,
    onBar: true,
    run: (chain, actions) => {
      actions.chooseFromLibrary();
      return chain;
    },
  },
  {
    id: 'mention',
    label: t.mention,
    icon: AtSign,
    onBar: true,
    run: (chain) => chain.insertContent('@'),
  },
  {
    id: 'drawing',
    label: t.drawing,
    icon: PenLine,
    onBar: false, // it has a button of its own
    run: (chain, actions) => {
      actions.writeByHand();
      return chain;
    },
  },
  {
    id: 'quote',
    label: t.quote,
    icon: Quote,
    onBar: true,
    active: ['blockquote'],
    run: (chain) => chain.toggleBlockquote(),
  },
  {
    id: 'code',
    label: t.code,
    icon: Code,
    onBar: false,
    active: ['codeBlock'],
    run: (chain) => chain.toggleCodeBlock(),
  },
  {
    id: 'line',
    label: t.line,
    icon: Minus,
    onBar: false,
    run: (chain) => chain.setHorizontalRule(),
  },
];
