import { evaluateSum } from './math';

// What the phone's keypad does to an amount as it's typed: one number, or a sum like
// "12.50+8×2". Keys go in where the caret is, as on a keyboard.

export type KeypadKey =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '00'
  | '.'
  | '+'
  | '-'
  | '×'
  | '÷'
  | 'back'
  | 'clear'
  | 'equals';

/** An amount being typed, and where the caret or selection is in it */
export interface Typing {
  text: string;
  start: number;
  end: number;
}

const OPERATOR = /[-+*/×÷]/;

/** A sum without what's still waiting for a number: "12+8×" is "12+8" so far */
export const sumSoFar = (text: string) => text.replace(/[-+*/×÷.\s]+$/, '');

/** Whether it's a sum rather than one number; a minus in front of a number isn't one */
export const isSum = (text: string) => OPERATOR.test(text.trim().slice(1));

/**
 * What it comes to, to the cent, as the amount left in the box: "30×3" is "90", "12+" is
 * "12". A number stays as typed ("5.50"), and so does a sum that doesn't work out.
 */
export function finishSum(text: string): string {
  const open = sumSoFar(text);
  if (!isSum(open)) return open;
  const value = evaluateSum(open);
  if (value == null) return text;
  const rounded = String(Math.round(value * 100) / 100);
  return rounded.includes('e') ? text : rounded;
}

/** The amount after a key */
export function pressKey({ text, start, end }: Typing, key: KeypadKey): Typing {
  const at = (next: string, caret: number): Typing => ({ text: next, start: caret, end: caret });
  const before = text.slice(0, start);
  const after = text.slice(end);

  if (key === 'clear') return at('', 0);
  if (key === 'equals') {
    const done = finishSum(text);
    return at(done, done.length);
  }
  if (key === 'back') {
    if (start !== end) return at(before + after, start);
    return at(before.slice(0, -1) + after, Math.max(0, start - 1));
  }

  if (OPERATOR.test(key)) {
    // One operator at a time: another replaces it, and a sum starts with a number. With
    // something selected, such as the whole amount, it goes on from that.
    const left = sumSoFar(text.slice(0, end));
    if (left === '') return { text, start, end };
    return at(left + key + after, left.length + 1);
  }

  // The number the caret is in, on either side of it
  const left = /[\d.]*$/.exec(before)![0];
  const right = /^[\d.]*/.exec(after)![0];
  if (key === '.') {
    if ((left + right).includes('.')) return { text, start, end };
    const typed = left === '' ? '0.' : '.';
    return at(before + typed + after, start + typed.length);
  }
  // No zeros in front: "0" then "5" is "5", and "00" starts a number as "0"
  if (left === '0') {
    return key === '0' || key === '00'
      ? { text, start, end }
      : at(before.slice(0, -1) + key + after, start);
  }
  const typed = key === '00' && left === '' ? '0' : key;
  return at(before + typed + after, start + typed.length);
}
