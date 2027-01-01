import { describe, expect, test } from 'vitest';
import { type KeypadKey, type Typing, finishSum, isSum, pressKey, sumSoFar } from './keypad';

const KEYS: Record<string, KeypadKey> = { '<': 'back', 'C': 'clear', '=': 'equals', 'z': '00' };

/** The amount after these keys, from `from` with the caret at its end */
const press = (keys: string, from = '') =>
  [...keys].reduce<Typing>((typing, k) => pressKey(typing, KEYS[k] ?? (k as KeypadKey)), {
    text: from,
    start: from.length,
    end: from.length,
  }).text;

describe('the keypad', () => {
  test.each([
    ['12.50', '12.50'],
    ['30×3', '30×3'],
    // One point to a number, which starts with 0 when nothing is before it
    ['.5', '0.5'],
    ['1.2.5', '1.25'],
    ['1.5+.5', '1.5+0.5'],
    // No zeros in front
    ['007', '7'],
    ['z5', '5'],
    ['1z', '100'],
    ['5+0z3', '5+3'],
    ['0.05', '0.05'],
    // An operator needs a number before it, and the last one pressed counts
    ['+5', '5'],
    ['5+-×2', '5×2'],
    ['5.+2', '5+2'],
    // Back takes the last one off, clear takes all
    ['125<', '12'],
    ['<', ''],
    ['12+5C7', '7'],
    // Equals works the sum out, and it goes on from there
    ['30×3=', '90'],
    ['30×3=+5', '90+5'],
    ['10÷3=', '3.33'],
    ['12+=', '12'],
    ['5.50=', '5.50'],
    ['5÷0=', '5÷0'],
  ])('%s types %s', (keys, text) => {
    expect(press(keys)).toBe(text);
  });

  test('a saved amount goes on from where it ends', () => {
    expect(press('+5', '240')).toBe('240+5');
  });

  test('keys go in at the caret, over what is selected', () => {
    expect(pressKey({ text: '1250', start: 2, end: 2 }, '.')).toEqual({
      text: '12.50',
      start: 3,
      end: 3,
    });
    expect(pressKey({ text: '12+50', start: 2, end: 2 }, 'back').text).toBe('1+50');
    expect(pressKey({ text: '12+50', start: 0, end: 2 }, '7')).toEqual({
      text: '7+50',
      start: 1,
      end: 1,
    });
    // An operator goes on from the amount selected, rather than replacing it
    expect(pressKey({ text: '100', start: 0, end: 3 }, '×').text).toBe('100×');
    // The number it's in already has a point, past the caret
    expect(pressKey({ text: '1.5', start: 1, end: 1 }, '.').text).toBe('1.5');
  });
});

test('a sum so far leaves out what still waits for a number', () => {
  expect(sumSoFar('12+8×')).toBe('12+8');
  expect(sumSoFar('12.')).toBe('12');
  expect(sumSoFar('12')).toBe('12');
});

test('a minus in front of a number is not a sum', () => {
  expect(isSum('-5')).toBe(false);
  expect(isSum('10-5')).toBe(true);
});

test('finishing a sum rounds to the cent and keeps what cannot be worked out', () => {
  expect(finishSum('0.1+0.2')).toBe('0.3');
  expect(finishSum('(3+4')).toBe('(3+4');
  expect(finishSum('')).toBe('');
});
