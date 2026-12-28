import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { Image } from 'lucide-react';
import { en } from '@/i18n/en';
import { showOnPage } from './itemFormat';

/** An item named with @. Tapping the name opens it (see `PageEditor`); the small button puts the item
 * itself on the page. */
export function ItemLinkView({ node, editor, getPos }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper as="span" className="ds-item-link" data-item-link={String(node.attrs.itemId)}>
      {String(node.attrs.label)}
      <button
        type="button"
        contentEditable={false}
        aria-label={en.notebook.showHere}
        title={en.notebook.showHere}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          const pos = getPos();
          if (pos !== undefined) showOnPage(editor, pos);
        }}
      >
        <Image size={14} aria-hidden />
      </button>
    </NodeViewWrapper>
  );
}
