import { type RefObject, useRef } from 'react';
import type { useKeypad } from '../../../hooks/useKeypad';
import type { AmountConversion } from '../../../split/useAmountConversion';
import { isSum } from '../../../utils/keypad';
import CurrencySelect from '../../ui/CurrencySelect';
import classes from './PhoneForm.module.css';

/** What an amount is called to the keypad it's typed on */
export const AMOUNT = 'amount';

/**
 * Phones: the amount at the top of the item and payment forms, with the currency it was
 * paid in and what a sum comes to. It's typed on the app's own keypad (AmountKeypad).
 */
export function PhoneAmount({
  conversion,
  currency,
  keypad,
  autoFocus,
}: {
  conversion: AmountConversion;
  /** The split's own, listed first */
  currency: string;
  keypad: ReturnType<typeof useKeypad>;
  /** Ready to type in as the sheet opens */
  autoFocus: boolean;
}) {
  const input: RefObject<HTMLInputElement> = useRef(null);
  const { expression, setExpression, entryCurrency, setEntryCurrency, enteredCents } = conversion;
  return (
    <div className={classes.amount}>
      <CurrencySelect
        aria-label="Currency"
        className={classes.currency}
        first={[currency]}
        value={entryCurrency}
        onChange={(code) => {
          setEntryCurrency(code);
          // On to the amount, rather than leaving the phone's keyboard up
          input.current?.focus();
        }}
        variant="unstyled"
        comboboxProps={{ withinPortal: false, width: 240, position: 'bottom-start' }}
      />
      <input
        ref={input}
        className={classes.amountInput}
        value={expression}
        onChange={(e) => setExpression(e.target.value)}
        placeholder="0.00"
        aria-label="Amount"
        data-autofocus={autoFocus || undefined}
        autoComplete="off"
        {...keypad.inputProps(AMOUNT, setExpression)}
      />
      {enteredCents != null && isSum(expression) && (
        <span className={classes.evaluated}>= {(enteredCents / 100).toFixed(2)}</span>
      )}
    </div>
  );
}
