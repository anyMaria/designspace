import type { Platform } from '@/platform/types';
import { Thumb } from '@/design/components';
import { useLibraryStore } from '@/state/libraryStore';
import type { Notebook } from '@/state/types';
import { coverCss, coverInk } from './coverColor';

/** A notebook as it looks when it is closed: its colour or picture, a spine, its emoji and, when it
 * is large, its name. */
export function NotebookCover({
  platform,
  notebook,
  large = false,
}: {
  platform: Platform;
  notebook: Notebook;
  large?: boolean;
}) {
  const picture = useLibraryStore((s) => s.items.get(notebook.coverId ?? ''));
  const hasPicture = !!picture && !picture.deletedAt;
  return (
    <span
      className="ds-cover"
      data-large={large || undefined}
      data-picture={hasPicture || undefined}
      style={{ background: coverCss(notebook.color), color: coverInk(notebook.color) }}
    >
      {hasPicture && (
        <span className="ds-cover__picture">
          <Thumb
            platform={platform}
            item={picture}
            size={large ? 512 : 128}
            enabled={picture.status === 'ok'}
          />
        </span>
      )}
      <span className="ds-cover__spine" />
      {notebook.icon && <span className="ds-cover__icon">{notebook.icon}</span>}
      {large && <span className="ds-cover__name">{notebook.name}</span>}
    </span>
  );
}
