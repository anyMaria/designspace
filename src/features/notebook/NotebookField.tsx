import { useMemo } from 'react';
import { FileText, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import { useHistoryStore } from '@/commands/history';
import {
  createPutInNewNotebookCommand,
  createPutInNotebookCommand,
  createPutOnPageCommand,
  createTakeOffPageCommand,
} from '@/commands/notebookCommands';
import type { Command } from '@/commands/types';
import { TermCombobox } from '@/design/components';
import { itemsOnPage, pagesByNotebook, pagesMentioning } from '@/lib/pages';
import type { TermOption } from '@/lib/termMatch';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import type { Item, Notebook } from '@/state/types';
import { en } from '@/i18n/en';
import { openItem } from './openItem';
import { pageName } from './pageName';
import './notebook.css';

const t = en.notebook;
const run = (command: Command): void => void useHistoryStore.getState().execute(command);

/** In an item's properties: the pages it is on, and putting it on one more, or just in a notebook
 * (docs/PATCH_4_PLAN.md, part 5). */
export function NotebookField({ platform, items }: { platform: Platform; items: Item[] }) {
  const all = useLibraryStore((s) => s.items);
  const notebooks = usePlaygroundStore((s) => s.notebooks);
  const ids = items.map((i) => i.id);
  const [first, ...others] = ids;
  const on = pagesMentioning(first, all, notebooks).filter((page) =>
    others.every((id) => itemsOnPage(page.body).includes(id)),
  );

  /** The notebooks first, each followed by its pages. */
  const targets = useMemo(() => {
    const list: { option: TermOption; notebook: Notebook; page?: Item }[] = [];
    const pages = pagesByNotebook(all, notebooks);
    for (const notebook of notebooks.values()) {
      if (notebook.deletedAt) continue;
      const mine = pages.get(notebook.id) ?? [];
      const { id, name } = notebook;
      list.push({ option: { id, name, count: mine.length }, notebook });
      for (const page of mine) {
        const count = itemsOnPage(page.body).length;
        const option = { id: page.id, name: t.pageIn(name, pageName(page)), count };
        list.push({ option, notebook, page });
      }
    }
    return list;
  }, [all, notebooks]);
  const options = targets.filter((x) => !x.page || !on.includes(x.page)).map((x) => x.option);

  function add(name: string): void {
    const target = targets.find((x) => x.option.name === name);
    if (target?.page) run(createPutOnPageCommand(platform, target.page, ids));
    else if (target) run(createPutInNotebookCommand(platform, target.notebook.id, ids));
    else run(createPutInNewNotebookCommand(platform, name, ids));
  }

  return (
    <div className="ds-linked">
      {on.map((page) => {
        const name = t.pageIn(notebooks.get(page.notebookId ?? '')?.name ?? '', pageName(page));
        return (
          <span key={page.id} className="ds-linked__row">
            <button type="button" className="ds-linked__open" onClick={() => openItem(page.id)}>
              <FileText size={16} aria-hidden />
              <span>{name}</span>
            </button>
            <button
              type="button"
              className="ds-linked__remove"
              aria-label={t.takeOffPage(name)}
              onClick={() => run(createTakeOffPageCommand(platform, page, ids))}
            >
              <X size={14} aria-hidden />
            </button>
          </span>
        );
      })}
      <TermCombobox
        label={t.title}
        values={[]}
        options={options}
        onAdd={add}
        onRemove={() => undefined}
        placeholder={t.linkPlaceholder}
        dotColor="var(--accent)"
        newWordLabel={t.newWord}
      />
    </div>
  );
}
