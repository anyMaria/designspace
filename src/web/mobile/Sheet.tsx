import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useEscape } from '@/app/useEscape';
import { IconButton } from '@/design/components';
import { en } from '@/i18n/en';

/** A panel that comes up from the bottom of the phone. */
export function Sheet({
  title,
  onClose,
  children,
  full = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** As tall as it can be: for long lists. */
  full?: boolean;
}) {
  useEscape(true, onClose, { allowWhileTyping: true });
  return (
    <div
      className="ds-m-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={full ? 'ds-m-sheet ds-m-sheet--full' : 'ds-m-sheet'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="ds-m-sheet__head">
          <h2 className="font-display">{title}</h2>
          <IconButton icon={<X size={20} />} label={en.mobile.close} onClick={onClose} />
        </header>
        {children}
      </div>
    </div>
  );
}
