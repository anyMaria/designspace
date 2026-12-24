import { useState, type InputHTMLAttributes } from 'react';
import { Button } from '@/design/components';
import { en } from '@/i18n/en';
import { Sheet } from './Sheet';

/** One line of text: the name of a board, the address of a link. */
export function NameSheet({
  title,
  label,
  onSave,
  onClose,
  input,
}: {
  title: string;
  label: string;
  onSave: (value: string) => void;
  onClose: () => void;
  input?: InputHTMLAttributes<HTMLInputElement>;
}) {
  const [value, setValue] = useState('');
  return (
    <Sheet title={title} onClose={onClose}>
      <form
        className="ds-m-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSave(value.trim());
        }}
      >
        <input
          {...input}
          className="ds-web-input"
          aria-label={label}
          placeholder={label}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button variant="primary" type="submit" disabled={!value.trim()}>
          {en.mobile.save}
        </Button>
      </form>
    </Sheet>
  );
}
