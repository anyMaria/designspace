import type { Platform } from '@/platform';
import { Button } from '@/design/components';
import { openInboxTriage } from '@/features/triage/openInboxTriage';
import { en } from '@/i18n/en';
import { ItemGrid } from './ItemGrid';
import { useInboxItems } from './libraryItems';

const t = en.mobile;

export function InboxScreen({
  platform,
  onOpen,
}: {
  platform: Platform;
  onOpen: (id: string) => void;
}) {
  const items = useInboxItems();
  return (
    <section className="ds-m-screen" aria-label={t.inbox}>
      <header className="ds-m-head">
        <h1 className="font-display">{t.inbox}</h1>
        {items.length > 0 && (
          <Button variant="primary" onClick={openInboxTriage}>
            {t.sort}
          </Button>
        )}
      </header>
      <ItemGrid platform={platform} items={items} onOpen={onOpen} empty={t.inboxEmpty} />
    </section>
  );
}
