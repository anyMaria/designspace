import type { Platform } from '@/platform';
import { Button } from '@/design/components';
import { en } from '@/i18n/en';
import { useToastStore } from '@/state/toastStore';

/** Something to paste elsewhere, with a button that copies it. */
export function CopyRow({ platform, value }: { platform: Platform; value: string }) {
  return (
    <div className="ds-sync__row">
      <code className="ds-sync__code">{value}</code>
      <Button
        variant="secondary"
        onClick={() =>
          void platform.clipboard
            .writeText(value)
            .then(() => useToastStore.getState().show(en.sync.copied))
        }
      >
        {en.sync.copy}
      </Button>
    </div>
  );
}
