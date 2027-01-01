import { useRef, useState } from 'react';
import { useBackDismiss } from '../../../hooks/useBackDismiss';

/** Looking for some of a split's items: closed, or open with what's typed */
export function useItemSearch() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const close = () => {
    setOpen(false);
    setText('');
  };
  // Back ends the search, rather than leaving the split (tablets too)
  useBackDismiss(open, close, { tablets: true });
  return {
    open,
    text,
    setText,
    input,
    close,
    /** Opens it, or goes back to typing in it */
    start: () => {
      setOpen(true);
      input.current?.focus();
    },
    /** Something is typed, so the list shows only what matches */
    active: open && text.trim() !== '',
  };
}

export type ItemSearchState = ReturnType<typeof useItemSearch>;
