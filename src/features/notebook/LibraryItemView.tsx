import { useState } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { AtSign, Maximize, Maximize2, Minimize2, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { Platform } from '@/platform/types';
import { createRestoreItemCommand } from '@/commands/itemCommands';
import { useHistoryStore } from '@/commands/history';
import { IconButton, Thumb } from '@/design/components';
import { kindLabelOf } from '@/lib/kindMeta';
import { swatchColorsOf } from '@/lib/palette';
import type { ItemSize } from '@/lib/tiptap/pageNodes';
import { useLibraryStore } from '@/state/libraryStore';
import type { Item } from '@/state/types';
import { en } from '@/i18n/en';
import { showAsLink } from './itemFormat';
import { openItem } from './openItem';
import { pageName } from './pageName';

const t = en.notebook;

/** The picture itself where it can be reached; a phone may only have the small one. */
function Picture({ platform, item }: { platform: Platform; item: Item }) {
  const [failed, setFailed] = useState(false);
  if (item.kind === 'image' && item.filePath && item.status === 'ok' && !failed)
    return (
      <img
        src={platform.media.originalUrl(item.filePath)}
        alt={item.title}
        loading="lazy"
        draggable={false}
        onError={() => setFailed(true)}
      />
    );
  return (
    <Thumb
      platform={platform}
      item={item}
      size={512}
      enabled={item.status === 'ok'}
      fit="contain"
    />
  );
}

function Card({ platform, item }: { platform: Platform; item: Item }) {
  const colors = item.kind === 'swatch' ? swatchColorsOf(item) : [];
  return (
    <span className="ds-page-card">
      {colors.length > 0 ? (
        <span className="ds-page-card__colors">
          {colors.map((c) => (
            <span key={c.hex} style={{ background: c.hex }} />
          ))}
        </span>
      ) : (
        <span className="ds-page-card__thumb">
          <Thumb
            platform={platform}
            item={item}
            size={512}
            enabled={item.status === 'ok' && (item.kind !== 'link' || !!item.coverPath)}
          />
        </span>
      )}
      <span className="ds-page-card__text">
        <strong>{item.title || item.bodyText?.split('\n')[0] || kindLabelOf(item)}</strong>
        <span className="ds-place__muted">{item.url ? hostOf(item.url) : kindLabelOf(item)}</span>
      </span>
    </span>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** A library item on a page. Tapping it opens it; the small bar changes its size. */
export function LibraryItemView({
  node,
  updateAttributes,
  deleteNode,
  extension,
  editor,
  getPos,
}: ReactNodeViewProps) {
  const { platform } = extension.options as { platform: Platform };
  const id = String(node.attrs.itemId);
  const size = node.attrs.size as ItemSize;
  const item = useLibraryStore((s) => s.items.get(id));

  if (!item || item.deletedAt)
    return (
      <NodeViewWrapper className="ds-page-item ds-page-item--gone" contentEditable={false}>
        <span>{t.gone}</span>
        <IconButton
          icon={<RotateCcw size={16} />}
          label={t.restore}
          onClick={() =>
            void useHistoryStore.getState().execute(createRestoreItemCommand(platform, id))
          }
        />
        <IconButton icon={<Trash2 size={16} />} label={t.takeOff} onClick={deleteNode} />
      </NodeViewWrapper>
    );

  const isPicture = item.kind === 'image' || item.kind === 'video' || item.kind === 'pdf';
  const setSize = (next: ItemSize): void => updateAttributes({ size: next });
  return (
    <NodeViewWrapper
      className="ds-page-item"
      data-size={isPicture ? size : 'card'}
      contentEditable={false}
    >
      <button
        type="button"
        className="ds-page-item__open"
        aria-label={en.series.openItem(item.title || kindLabelOf(item))}
        style={
          isPicture
            ? { aspectRatio: `${item.width ?? 4} / ${item.height ?? 3}`, cursor: 'zoom-in' }
            : undefined
        }
        onClick={() => openItem(id)}
      >
        {isPicture ? (
          <Picture platform={platform} item={item} />
        ) : (
          <Card platform={platform} item={item} />
        )}
        {item.kind === 'video' && (
          <span className="ds-page-item__play">
            <Play size={24} fill="currentColor" aria-hidden />
          </span>
        )}
      </button>
      <span className="ds-page-item__bar" data-drag-handle>
        {isPicture && (
          <>
            <IconButton
              icon={<Minimize2 size={16} />}
              label={t.sizeSmall}
              active={size === 'small'}
              onClick={() => setSize('small')}
            />
            <IconButton
              icon={<Maximize2 size={16} />}
              label={t.sizeMedium}
              active={size === 'medium'}
              onClick={() => setSize('medium')}
            />
            <IconButton
              icon={<Maximize size={16} />}
              label={t.sizeFull}
              active={size === 'full'}
              onClick={() => setSize('full')}
            />
          </>
        )}
        <IconButton
          icon={<AtSign size={16} />}
          label={t.showAsLink}
          onClick={() => {
            const pos = getPos();
            if (pos !== undefined) showAsLink(editor, pos, pageName(item));
          }}
        />
        <IconButton icon={<Trash2 size={16} />} label={t.takeOff} onClick={deleteNode} />
      </span>
    </NodeViewWrapper>
  );
}
