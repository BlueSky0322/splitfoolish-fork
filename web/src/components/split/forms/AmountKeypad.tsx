import { UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import type { useKeypad } from '../../../hooks/useKeypad';
import { otherCurrencies } from '../../../split/derive';
import { useSplitState } from '../../../split/SplitStateContext';
import type { AmountConversion } from '../../../split/useAmountConversion';
import Keypad from '../../ui/Keypad';
import { useSplitPage } from '../SplitPageContext';
import { AMOUNT } from './PhoneAmount';
import classes from './PhoneForm.module.css';

/**
 * Phones: the keypad at the bottom of the item and payment forms while an amount is being
 * typed, with the currencies this split's items were paid in a tap away above it
 */
export function AmountKeypad({
  keypad,
  conversion,
  onDone,
}: {
  keypad: ReturnType<typeof useKeypad>;
  conversion: AmountConversion;
  onDone: () => void;
}) {
  const { currency } = useSplitPage();
  const { items } = useSplitState().state;
  const { entryCurrency, setEntryCurrency } = conversion;
  // As the keypad came up, so the one picked before stays there to go back to
  const [used] = useState(() => [...new Set([currency, entryCurrency, ...otherCurrencies(items)])]);
  return (
    <Keypad
      {...keypad.padProps}
      onDone={onDone}
    >
      {keypad.field === AMOUNT && used.length > 1 && (
        <div
          className={classes.currencies}
          role="radiogroup"
          aria-label="Currencies used in this split"
        >
          {used.map((code) => (
            <UnstyledButton
              key={code}
              role="radio"
              aria-checked={code === entryCurrency}
              className={classes.currencyTab}
              data-selected={code === entryCurrency || undefined}
              onClick={() => setEntryCurrency(code)}
            >
              {code}
            </UnstyledButton>
          ))}
        </div>
      )}
    </Keypad>
  );
}
