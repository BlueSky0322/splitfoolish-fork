import { type FocusEvent, useLayoutEffect, useRef, useState } from 'react';
import { type KeypadKey, finishSum, pressKey } from '../utils/keypad';
import { useBackDismiss } from './useBackDismiss';

const KEYPAD_INPUT = 'data-keypad';

/**
 * The phone's own keypad for amounts, in place of the on-screen keyboard, whose number
 * pad has no + − × ÷. It's up while one of its inputs has the focus: spread `inputProps`
 * on each and draw the Keypad (components/ui) while `field` is set. Leaving an input
 * works its sum out, and Back puts the keypad away first.
 */
export function useKeypad() {
  /** The input being typed in, by the id it was given; null while the keypad is away */
  const [field, setField] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const pad = useRef<HTMLDivElement>(null);
  const change = useRef(new Map<string, (text: string) => void>());
  // Where the caret goes once the key's change is drawn (a change moves it to the end)
  const caret = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = input.current;
    const at = caret.current;
    if (el == null || at == null) return;
    caret.current = null;
    el.setSelectionRange(at, at);
    // A sum longer than the box keeps its end in view
    if (at === el.value.length) el.scrollLeft = el.scrollWidth;
  });

  // The keypad takes the bottom of the form, where the input may have been
  useLayoutEffect(() => {
    if (field != null) input.current?.scrollIntoView?.({ block: 'nearest' });
  }, [field]);

  const close = () => input.current?.blur();
  useBackDismiss(field != null, close);

  const inputProps = (id: string, onChange: (text: string) => void) => {
    change.current.set(id, onChange);
    return {
      // No on-screen keyboard; one that's plugged in still types
      inputMode: 'none' as const,
      [KEYPAD_INPUT]: '',
      onFocus: (e: FocusEvent<HTMLInputElement>) => {
        input.current = e.currentTarget;
        setField(id);
      },
      onBlur: (e: FocusEvent<HTMLInputElement>) => {
        const to = e.relatedTarget;
        // A key reached with a keyboard or a screen reader is still typing in it
        if (to != null && pad.current?.contains(to)) return;
        const text = e.currentTarget.value;
        const done = finishSum(text);
        if (done !== text) onChange(done);
        if (to?.hasAttribute(KEYPAD_INPUT)) return;
        input.current = null;
        setField(null);
      },
    };
  };

  const onKey = (key: KeypadKey) => {
    const el = input.current;
    if (el == null || field == null) return;
    const text = el.value;
    const next = pressKey(
      { text, start: el.selectionStart ?? text.length, end: el.selectionEnd ?? text.length },
      key,
    );
    caret.current = next.start;
    if (next.text !== text) change.current.get(field)?.(next.text);
    else el.setSelectionRange(next.start, next.end);
  };

  return { field, inputProps, close, padProps: { padRef: pad, onKey } };
}

export type KeypadInputProps = ReturnType<typeof useKeypad>['inputProps'];
