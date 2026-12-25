import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Item } from '@/state/types';
import { Button } from '@/design/components';
import { captionOf, sourceOf } from '@/lib/source';
import { en } from '@/i18n/en';
import './source.css';

/** Where an item came from: its post or page, one click away, and what the author wrote with it. */
export function SourceLine({
  platform,
  item,
  caption = false,
}: {
  platform: Platform;
  item: Item;
  /** Where the description isn't shown anyway. */
  caption?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const source = sourceOf(item);
  const words = caption ? captionOf(item) : '';
  if (!source && !words) return null;
  return (
    <div className="ds-source">
      {source && (
        <Button
          variant="secondary"
          icon={<ExternalLink size={14} />}
          title={source.href}
          onClick={() => void platform.shell.openExternal(source.href)}
        >
          {en.source.open(source.hostname.replace(/^www\./, ''))}
        </Button>
      )}
      {words && (
        <button
          type="button"
          className="ds-source__caption"
          aria-expanded={open}
          title={open ? undefined : en.source.showCaption}
          onClick={() => setOpen(!open)}
        >
          {words}
        </button>
      )}
    </div>
  );
}
