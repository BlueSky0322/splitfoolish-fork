import { ActionIcon, Button, Select, Textarea } from '@mantine/core';
import { X } from '@phosphor-icons/react';
import { useState } from 'react';
import { fitsItemCents, isValidRate, toCents } from '@shared/rates';
import { MAX_COST, MAX_NOTES_LENGTH } from '@shared/types';
import type { PaymentInput } from '../../../api';
import { useIsMobile } from '../../../hooks/useBreakpoints';
import { useKeypad } from '../../../hooks/useKeypad';
import type { SplitPayment } from '../../../split/state';
import { useSplitState } from '../../../split/SplitStateContext';
import { useAmountConversion } from '../../../split/useAmountConversion';
import {
  atTimeNow,
  fromDateInput,
  isPastDay,
  keepTimeOf,
  toDateInput,
} from '../../../utils/date-input';
import CurrencySelect from '../../ui/CurrencySelect';
import { AmountKeypad } from '../forms/AmountKeypad';
import { ConversionRow } from '../forms/ConversionRow';
import { DayField } from '../forms/DayField';
import { PhoneAmount } from '../forms/PhoneAmount';
import phone from '../forms/PhoneForm.module.css';
import type { PaymentPrefill } from '../SplitPageContext';
import { useSplitPage } from '../SplitPageContext';
import classes from './Payments.module.css';

/**
 * Recording that one person paid another, or editing such a payment: who, how much (in
 * the split's currency or another, converted like an item), when, what it was for and
 * any notes. Opened prefilled from a transfer in Settle up; one recorded for an item
 * before says so.
 */
const PaymentForm = ({
  payment,
  prefill,
  onSave,
  onCancel,
}: {
  payment?: SplitPayment;
  prefill?: PaymentPrefill;
  /** True when saved, so the form can close */
  onSave: (input: PaymentInput) => boolean;
  onCancel: () => void;
}) => {
  const { currency, me } = useSplitPage();
  const { people, items } = useSplitState().state;
  const isMobile = useIsMobile();
  const original = payment?.original ?? null;
  const [fromId, setFromId] = useState<string | null>(
    payment?.from.id ?? prefill?.fromId ?? me?.id ?? people[0]?.id ?? null,
  );
  const [toId, setToId] = useState<string | null>(
    payment?.to.id ?? prefill?.toId ?? people.find((p) => p.id !== fromId)?.id ?? null,
  );
  const [dayText, setDayText] = useState(() =>
    toDateInput(new Date(payment?.createdAt ?? Date.now())),
  );
  const [notes, setNotes] = useState(payment?.notes ?? '');
  const [itemId, setItemId] = useState(payment?.itemId ?? prefill?.itemId ?? null);
  const [tried, setTried] = useState(false);
  const item = itemId == null ? null : items.find((i) => i.id === itemId);

  const chosenDay = isPastDay(dayText) ? fromDateInput(dayText) : null;
  // When it was paid, which decides the rate; a saved payment keeps its time of day
  const paidAt =
    chosenDay == null
      ? undefined
      : payment
        ? keepTimeOf(chosenDay, payment.createdAt)
        : atTimeNow(chosenDay);
  const conversion = useAmountConversion({
    currency,
    original,
    initialExpression: payment
      ? String(payment.amount)
      : prefill?.amountCents != null
        ? (prefill.amountCents / 100).toFixed(2)
        : '',
    initialCurrency: currency,
    paidAt,
    onKeypad: isMobile,
  });
  // Phones type the amount on the app's own keypad, docked where the button is
  const keypad = useKeypad();
  const { expression, setExpression, entryCurrency, setEntryCurrency, foreign } = conversion;
  const { ownRateChosen, ownRate, enteredCents, costCents: amountCents } = conversion;

  const problems = {
    amount:
      enteredCents == null || enteredCents <= 0
        ? 'Enter an amount above 0'
        : enteredCents > toCents(MAX_COST)
          ? `Amounts go up to ${MAX_COST.toLocaleString()}`
          : amountCents != null && !fitsItemCents(amountCents)
            ? `That comes to more than the split can hold in ${currency}`
            : null,
    rate: foreign && ownRateChosen && !isValidRate(ownRate) ? 'Enter the rate, like 0.03' : null,
    people:
      fromId == null || toId == null
        ? 'Choose who paid whom'
        : fromId === toId
          ? 'Choose two different people'
          : null,
    day: chosenDay == null ? 'Pick a day that has already come' : null,
  };
  const valid = Object.values(problems).every((p) => p == null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid || enteredCents == null || fromId == null || toId == null || paidAt == null) return;
    // Without a rate yet (offline, say), the amount as typed stands in until the server converts it
    const shownCents = amountCents ?? enteredCents;
    onSave({
      fromId,
      toId,
      amount: shownCents / 100,
      itemId,
      notes: notes.trim() === '' ? null : notes.trim(),
      createdAt: paidAt,
      original: foreign
        ? {
            currency: entryCurrency,
            amount: enteredCents / 100,
            ...(ownRateChosen && isValidRate(ownRate)
              ? { rate: ownRate, rateSource: 'manual' as const }
              : {}),
          }
        : null,
    });
  };

  const personOptions = people.map((p) => ({ value: p.id, label: p.name }));
  // Inside a dialog, so screen readers can reach the options (the dialog hides other popups)
  const combobox = { withinPortal: false };

  const row = isMobile ? phone.row : undefined;
  const bare = isMobile ? 'unstyled' : 'default';
  const whoPaid = (
    <>
      <Select
        className={row}
        variant={bare}
        label="Who paid"
        data={personOptions}
        value={fromId}
        onChange={setFromId}
        allowDeselect={false}
        comboboxProps={combobox}
      />
      <Select
        className={row}
        variant={bare}
        label="Paid to"
        data={personOptions}
        value={toId}
        onChange={setToId}
        allowDeselect={false}
        comboboxProps={combobox}
      />
    </>
  );
  const error = isMobile ? phone.error : classes.error;
  const peopleError = tried && problems.people && <div className={error}>{problems.people}</div>;
  const amountError = tried && problems.amount && <div className={error}>{problems.amount}</div>;
  const rateRow = foreign && (
    <ConversionRow
      {...conversion.view}
      rateError={tried ? problems.rate : null}
      compact={isMobile}
    />
  );
  const paidForItem = item && (
    <div className={classes.forItem}>
      <span>For {item.name}</span>
      <ActionIcon
        variant="subtle"
        color="gray"
        size={20}
        aria-label="Not for an item"
        onClick={() => setItemId(null)}
      >
        <X size={12} />
      </ActionIcon>
    </div>
  );
  const details = (
    <>
      <DayField
        rowClassName={row}
        value={dayText}
        onChange={setDayText}
        error={tried ? problems.day : undefined}
      />
      <Textarea
        className={row}
        variant={bare}
        label="Notes"
        placeholder="Optional"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        maxLength={MAX_NOTES_LENGTH}
        autosize
        minRows={1}
      />
    </>
  );

  if (isMobile) {
    return (
      <form
        className={phone.form}
        onSubmit={submit}
      >
        <div className={phone.fields}>
          <PhoneAmount
            conversion={conversion}
            currency={currency}
            keypad={keypad}
            // One that comes with its amount (Mark as paid) is ready to record as it is
            autoFocus={payment == null && prefill?.amountCents == null}
          />
          {amountError}
          {rateRow && <div className={phone.rate}>{rateRow}</div>}
          {whoPaid}
          {peopleError}
          {details}
          {paidForItem && <div className={phone.rate}>{paidForItem}</div>}
        </div>
        {keypad.field != null ? (
          <AmountKeypad
            keypad={keypad}
            conversion={conversion}
            onDone={keypad.close}
          />
        ) : (
          <div className={phone.mainAction}>
            <Button
              type="submit"
              size="lg"
              fullWidth
            >
              {payment ? 'Save' : 'Record payment'}
            </Button>
          </div>
        )}
      </form>
    );
  }

  return (
    <form
      className={classes.form}
      onSubmit={submit}
    >
      <div className={classes.people}>{whoPaid}</div>
      {peopleError}
      <div className={classes.amountRow}>
        <CurrencySelect
          aria-label="Currency"
          className={classes.currency}
          first={[currency]}
          value={entryCurrency}
          onChange={setEntryCurrency}
          variant="unstyled"
          comboboxProps={{ ...combobox, width: 240, position: 'bottom-start' }}
        />
        <input
          className={classes.amountInput}
          value={expression}
          onChange={(e) => setExpression(e.target.value)}
          placeholder="0.00"
          inputMode="decimal"
          aria-label="Amount"
          data-autofocus={payment ? undefined : true}
          autoComplete="off"
        />
      </div>
      {amountError}
      {rateRow}
      {paidForItem}
      {details}
      <div className={classes.actions}>
        <Button
          variant="subtle"
          color="gray"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit">{payment ? 'Save' : 'Record payment'}</Button>
      </div>
    </form>
  );
};

export default PaymentForm;
