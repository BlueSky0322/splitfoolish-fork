import { ActionIcon, SegmentedControl, UnstyledButton } from '@mantine/core';
import { Check, Minus, Plus } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import type { SplitMode } from '@shared/settle';
import { MAX_SHARES } from '@shared/settle';
import type { Person } from '@shared/types';
import type { KeypadInputProps } from '../../../hooks/useKeypad';
import { sumSoFar } from '../../../utils/keypad';
import { evaluateSum } from '../../../utils/math';
import { currencySymbol, formatAmount, formatMoney } from '../../../utils/money';
import PersonAvatar, { PersonName } from '../PersonAvatar';
import classes from './SplitBetween.module.css';

const MODES: { value: SplitMode; label: string }[] = [
  { value: 'equal', label: 'Equally' },
  { value: 'shares', label: 'By shares' },
  { value: 'exact', label: 'Exact' },
];

interface SplitBetweenProps {
  people: Person[];
  included: Set<string>;
  mode: SplitMode;
  shares: Record<string, number>;
  exact: Record<string, number | ''>;
  /** Each person's part in the split's currency, as it stands */
  preview: Map<string, number>;
  /** The amount in the split's currency; null until it's known */
  costCents: number | null;
  /** The amount as typed, and what's left of it to assign in Exact */
  enteredCents: number | null;
  leftCents: number;
  entryCurrency: string;
  currency: string;
  error: string | null | undefined;
  onMode: (mode: SplitMode) => void;
  onToggle: (id: string) => void;
  onAll: () => void;
  onShares: (id: string, shares: number) => void;
  onExact: (id: string, amount: number | '') => void;
  /** Exact amounts are typed on the form's keypad, sums included */
  keypadInput: KeypadInputProps;
}

/**
 * Phones: who an item is split between, always on show, under a line saying how it works
 * out. Equally, everyone is a chip to tap in or out, as their parts are the same; by
 * shares or exact amounts, each has a row with theirs.
 */
const SplitBetween = (props: SplitBetweenProps) => {
  const { people, included, mode, onMode, onAll, error } = props;
  return (
    <div className={classes.root}>
      <div className={classes.labelRow}>
        <div>
          <div className={classes.label}>Split between</div>
          <Summary {...props} />
        </div>
        <UnstyledButton
          className={classes.all}
          onClick={onAll}
        >
          All
        </UnstyledButton>
      </div>
      <SegmentedControl
        fullWidth
        data={MODES}
        value={mode}
        onChange={(v) => onMode(v as SplitMode)}
        aria-label="How it's split"
        withItemsBorders={false}
        classNames={{
          root: classes.modes,
          indicator: classes.modeIndicator,
          label: classes.modeLabel,
        }}
      />
      {mode === 'equal' ? (
        <div className={classes.chips}>
          {people.map((p) => (
            <PersonToggle
              key={p.id}
              person={p}
              on={included.has(p.id)}
              className={classes.chip}
              onToggle={props.onToggle}
            />
          ))}
        </div>
      ) : (
        <div className={classes.list}>
          {people.map((p) => (
            <PersonRow
              key={p.id}
              person={p}
              on={included.has(p.id)}
              {...props}
            />
          ))}
        </div>
      )}
      {error && <div className={classes.error}>{error}</div>}
    </div>
  );
};

export default SplitBetween;

/** "3 of 4 people, RM 29.70 each", "4 shares, RM 22.28 a share" or what's left to assign */
function Summary({
  people,
  included,
  mode,
  shares,
  costCents,
  enteredCents,
  leftCents,
  entryCurrency,
  currency,
}: SplitBetweenProps) {
  const chosen = people.filter((p) => included.has(p.id));
  if (chosen.length === 0) return <p className={classes.summary}>Nobody yet</p>;
  if (mode === 'exact') {
    const of = formatMoney(enteredCents ?? 0, entryCurrency);
    if (leftCents === 0) return <p className={classes.summary}>All of {of} assigned</p>;
    const off = formatMoney(Math.abs(leftCents), entryCurrency);
    return (
      <p className={`${classes.summary} sf-negative`}>
        {leftCents > 0 ? `${off} left of ${of}` : `${off} more than ${of}`}
      </p>
    );
  }
  if (mode === 'shares') {
    const total = chosen.reduce((sum, p) => sum + (shares[p.id] ?? 1), 0);
    const each =
      costCents == null ? '' : `, ${formatMoney(Math.round(costCents / total), currency)} a share`;
    return (
      <p className={classes.summary}>
        {total} {total === 1 ? 'share' : 'shares'}
        {each}
      </p>
    );
  }
  const each =
    costCents == null
      ? ''
      : `, ${formatMoney(Math.round(costCents / chosen.length), currency)} each`;
  return (
    <p className={classes.summary}>
      {chosen.length} of {people.length} {people.length === 1 ? 'person' : 'people'}
      {each}
    </p>
  );
}

/** Someone's avatar and name: tap to include them, or leave them out */
function PersonToggle({
  person,
  on,
  className,
  onToggle,
  children,
}: {
  person: Person;
  on: boolean;
  className: string;
  onToggle: (id: string) => void;
  children?: ReactNode;
}) {
  return (
    <UnstyledButton
      role="checkbox"
      aria-checked={on}
      aria-label={person.name}
      className={className}
      data-off={!on || undefined}
      onClick={() => onToggle(person.id)}
    >
      <span className={classes.avatar}>
        <PersonAvatar
          person={person}
          size={26}
        />
        {on && (
          <span className={classes.tick}>
            <Check
              size={8}
              weight="bold"
            />
          </span>
        )}
      </span>
      <span className={classes.name}>
        <PersonName person={person} />
      </span>
      {children}
    </UnstyledButton>
  );
}

/** One person by shares or exact: tap their name to include them; their part on the right */
function PersonRow({
  person,
  on,
  mode,
  shares,
  exact,
  preview,
  entryCurrency,
  currency,
  onToggle,
  onShares,
  onExact,
  keypadInput,
}: SplitBetweenProps & { person: Person; on: boolean }) {
  const part = preview.get(person.id);
  const count = shares[person.id] ?? 1;
  return (
    <div className={classes.row}>
      <PersonToggle
        person={person}
        on={on}
        className={classes.toggle}
        onToggle={onToggle}
      >
        {!on && <span className={classes.notIn}>Not in</span>}
      </PersonToggle>
      {on && mode === 'shares' && (
        <>
          <span className={classes.sharePart}>
            {part == null ? '' : formatAmount(part, currency)}
          </span>
          <ActionIcon
            variant="default"
            size={36}
            radius={9}
            aria-label={`Fewer shares for ${person.name}`}
            disabled={count <= 1}
            onClick={() => onShares(person.id, Math.max(1, count - 1))}
          >
            <Minus size={14} />
          </ActionIcon>
          <span className={classes.count}>{count}</span>
          <ActionIcon
            variant="default"
            size={36}
            radius={9}
            aria-label={`More shares for ${person.name}`}
            disabled={count >= MAX_SHARES}
            onClick={() => onShares(person.id, Math.min(MAX_SHARES, count + 1))}
          >
            <Plus size={14} />
          </ActionIcon>
        </>
      )}
      {on && mode === 'exact' && (
        <ExactInput
          person={person}
          amount={exact[person.id]}
          entryCurrency={entryCurrency}
          onExact={onExact}
          keypadInput={keypadInput}
        />
      )}
    </div>
  );
}

/** Someone's exact amount, or a sum of what they had ("12.50+8") */
function ExactInput({
  person,
  amount,
  entryCurrency,
  onExact,
  keypadInput,
}: {
  person: Person;
  amount: number | '' | undefined;
  entryCurrency: string;
  onExact: SplitBetweenProps['onExact'];
  keypadInput: KeypadInputProps;
}) {
  // As typed, which a number can't hold: "5.", "5.50" or an unfinished sum
  const [text, setText] = useState(amount == null ? '' : String(amount));
  const change = (next: string) => {
    setText(next);
    const value = evaluateSum(sumSoFar(next));
    onExact(person.id, value == null || value < 0 ? '' : Math.round(value * 100) / 100);
  };
  return (
    <label className={classes.exact}>
      <span className={classes.symbol}>{currencySymbol(entryCurrency)}</span>
      <input
        aria-label={`${person.name}'s amount`}
        value={text}
        onChange={(e) => change(e.target.value)}
        placeholder="0.00"
        autoComplete="off"
        {...keypadInput(`exact-${person.id}`, change)}
      />
    </label>
  );
}
