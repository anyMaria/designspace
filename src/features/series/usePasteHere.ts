import { useEffect, useRef } from 'react';
import { isTypingTarget } from '@/lib/isTypingTarget';

/** Pasting anywhere in a full-window place, except in a text field. */
export function usePasteHere(onPaste: (data: DataTransfer) => void): void {
  const latest = useRef(onPaste);
  useEffect(() => {
    latest.current = onPaste;
  });
  useEffect(() => {
    function listen(e: ClipboardEvent): void {
      if (isTypingTarget(e.target) || !e.clipboardData) return;
      e.preventDefault();
      latest.current(e.clipboardData);
    }
    window.addEventListener('paste', listen);
    return () => window.removeEventListener('paste', listen);
  }, []);
}
