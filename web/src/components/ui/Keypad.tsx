import { UnstyledButton } from '@mantine/core';
import { Backspace, Divide, Equals, Minus, Plus, X } from '@phosphor-icons/react';
import type { PointerEvent, ReactNode, RefObject } from 'react';
import type { KeypadKey } from '../../utils/keypad';
import classes from './Keypad.module.css';

const icon = { size: 20, weight: 'bold' } as const;

/** Each key in order, four to a row; Done comes last */
const KEYS: { key: KeypadKey; label?: string; face?: ReactNode; quiet?: boolean }[] = [
  { key: 'clear', label: 'Clear', face: 'AC', quiet: true },
  { key: '÷', label: 'Divide', face: <Divide {...icon} />, quiet: true },
  { key: '×', label: 'Multiply', face: <X {...icon} />, quiet: true },
  { key: 'back', label: 'Delete', face: <Backspace size={24} />, quiet: true },
  { key: '7' },
  { key: '8' },
  { key: '9' },
  { key: '-', label: 'Minus', face: <Minus {...icon} />, quiet: true },
  { key: '4' },
  { key: '5' },
  { key: '6' },
  { key: '+', label: 'Plus', face: <Plus {...icon} />, quiet: true },
  { key: '1' },
  { key: '2' },
  { key: '3' },
  { key: 'equals', label: 'Equals', face: <Equals {...icon} />, quiet: true },
  { key: '00' },
  { key: '0' },
  { key: '.', label: 'Point' },
];

/**
 * A calculator's keys, docked at the bottom of a phone sheet to type an amount or a sum
 * with (see hooks/useKeypad). Pressing one never takes the focus from the amount.
 */
const Keypad = ({
  padRef,
  onKey,
  onDone,
  children,
}: {
  padRef: RefObject<HTMLDivElement>;
  onKey: (key: KeypadKey) => void;
  onDone: () => void;
  /** Above the keys, such as the currencies to pick from */
  children?: ReactNode;
}) => (
  <div
    ref={padRef}
    className={classes.pad}
    role="group"
    aria-label="Keypad"
    onMouseDown={(e) => e.preventDefault()}
  >
    {children}
    <div className={classes.keys}>
      {KEYS.map(({ key, label, face, quiet }) => (
        <UnstyledButton
          key={key}
          className={classes.key}
          aria-label={label}
          data-quiet={quiet || undefined}
          // Types as the finger lands, as a keyboard does, so fast typing misses nothing
          onPointerDown={(e: PointerEvent) => {
            if (e.button === 0) onKey(key);
          }}
          // A press without a finger or mouse (a keyboard, a screen reader)
          onClick={(e) => {
            if (e.detail === 0) onKey(key);
          }}
        >
          {face ?? key}
        </UnstyledButton>
      ))}
      <UnstyledButton
        className={classes.key}
        data-done
        onClick={onDone}
      >
        Done
      </UnstyledButton>
    </div>
  </div>
);

export default Keypad;
