import {
  ActionIcon,
  Button,
  Select,
  TextInput,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  ArrowClockwise,
  ArrowsDownUp,
  ArrowsLeftRight,
  CaretDown,
  CaretLeft,
  CaretRight,
  CaretUpDown,
  MagnifyingGlass,
  Plus,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { COMMON_CURRENCIES, convertCents, isCurrency, toCents } from '@shared/rates';
import { useIsDesktop, useIsMobile } from '../../hooks/useBreakpoints';
import { useKeypad } from '../../hooks/useKeypad';
import { useMySplits } from '../../my-splits/useMySplits';
import { navigate } from '../../hooks/useRoute';
import { useProfile } from '../../profile/ProfileContext';
import { formatAmount, formatMoney, homeCurrency, listCurrencies } from '../../utils/money';
import type { CurrencyOption } from '../../utils/money';
import { SOURCE_LABELS, describeRate, describeWhen } from '../../utils/rate-labels';
import CurrencySelect from '../ui/CurrencySelect';
import Keypad from '../ui/Keypad';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import SplitAvatar from '../common/SplitAvatar';
import Skeleton from '../ui/Skeleton';
import classes from './Convert.module.css';
import { type SplitSummary } from '@shared/api';
import { showError } from '../../utils/notify';
import { useRate } from '../../hooks/useRate';
import { useSelectOnFocus } from '../../hooks/useSelectOnFocus';
import { isSum, sumSoFar } from '../../utils/keypad';
import { evaluateSum } from '../../utils/math';
import { quietly } from '../../utils/quietly';

const RECENT_KEY = 'sf-convert-recent';
const MAX_RECENT = 5;

type Pair = [from: string, to: string];

function readRecent(): Pair[] {
  const saved = quietly(() => JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown);
  return Array.isArray(saved)
    ? saved.filter((p): p is Pair => Array.isArray(p) && p.length === 2 && p.every(isCurrency))
    : [];
}

function saveRecent(pairs: Pair[]) {
  // Without storage, recents just aren't kept
  quietly(() => localStorage.setItem(RECENT_KEY, JSON.stringify(pairs)));
}

/** "3,000" or "12.50" as a number; null while it isn't one */
const readAmount = (text: string) => {
  const cleaned = text.replace(/,/g, '').trim();
  if (cleaned === '' || !/^\d*\.?\d*$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

/** The same, or a sum from the phone's keypad: "12.50×3+", while it's being typed too */
const readSum = (text: string) => {
  const value = evaluateSum(sumSoFar(text.replace(/,/g, '')));
  return value == null || value < 0 ? null : value;
};

/** Picks a currency on a phone: suggestions first, then every currency, searchable */
function CurrencySheet({
  opened,
  title,
  value,
  suggested,
  onPick,
  onClose,
}: {
  opened: boolean;
  title: string;
  value: string;
  suggested: string[];
  onPick: (code: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (opened) setQuery('');
  }, [opened]);
  const all = listCurrencies();
  const q = query.trim().toLowerCase();
  const matches = q === '' ? all : all.filter((c) => c.label.toLowerCase().includes(q));
  const top = q === '' ? suggested.flatMap((code) => all.filter((c) => c.value === code)) : [];
  const row = (c: CurrencyOption) => {
    return (
      <UnstyledButton
        key={c.value}
        className={classes.currencyRow}
        data-selected={c.value === value || undefined}
        onClick={() => {
          onPick(c.value);
          onClose();
        }}
      >
        <span className={classes.currencyCode}>{c.value}</span>
        <span className="sf-muted min-w-0 flex-1 truncate text-sm">{c.detail}</span>
      </UnstyledButton>
    );
  };
  return (
    <ResponsiveDialog
      opened={opened}
      onClose={onClose}
      title={title}
    >
      <div className="flex flex-col gap-3">
        <TextInput
          placeholder="Search, e.g. yen or JPY"
          leftSection={<MagnifyingGlass size={16} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search currencies"
        />
        <div className={classes.currencyList}>
          {top.length > 0 && (
            <>
              <div className="sf-label">Suggested</div>
              {top.map(row)}
              <div className="sf-label mt-2">All currencies</div>
            </>
          )}
          {matches.map(row)}
          {matches.length === 0 && <p className="sf-muted text-sm">No currency matches that.</p>}
        </div>
      </div>
    </ResponsiveDialog>
  );
}

/** Which split to add the amount to, on a phone */
function SplitSheet({
  opened,
  splits,
  label,
  onPick,
  onClose,
}: {
  opened: boolean;
  splits: SplitSummary[];
  label: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <ResponsiveDialog
      opened={opened}
      onClose={onClose}
      title={label}
    >
      {splits.length === 0 ? (
        <p className="sf-muted text-sm">Make a split first, then add to it from here.</p>
      ) : (
        <div className={classes.splitList}>
          {splits.map((s) => (
            <UnstyledButton
              key={s.id}
              className={classes.splitRow}
              onClick={() => onPick(s.id)}
            >
              <SplitAvatar
                splitId={s.id}
                name={s.name}
                pictureVersion={s.pictureVersion}
                size={36}
              />
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="sf-muted text-xs">{s.currency}</span>
              <CaretRight size={14} />
            </UnstyledButton>
          ))}
        </div>
      )}
    </ResponsiveDialog>
  );
}

// Convert: a quick converter at the split's rates, that can
// drop the amount straight into a split as a new item
const ConvertPage = () => {
  const isDesktop = useIsDesktop();
  const isMobile = useIsMobile();
  const { profile } = useProfile();
  const { splits } = useMySplits();

  const home = homeCurrency(profile?.settings);
  const [recent, setRecent] = useState(readRecent);
  const [from, setFrom] = useState(() => recent[0]?.[0] ?? (home === 'USD' ? 'MYR' : 'USD'));
  const [to, setTo] = useState(() => recent[0]?.[1] ?? home);
  const [amountText, setAmountText] = useState('100');
  const selectOnFocus = useSelectOnFocus();
  const [splitId, setSplitId] = useState<string | null>(null);
  // Phones type it on the app's own keypad, a calculator, over the bottom of the page
  const keypad = useKeypad();
  const keypadInput = keypad.inputProps('amount', setAmountText);
  const amount = isMobile ? readSum(amountText) : readAmount(amountText);

  const rate = useRate(from, to);

  // A pair that converted is worth offering again, whether its rate was fetched just
  // now or was already on hand
  const converted = rate.data != null;
  useEffect(() => {
    if (!converted || from === to) return;
    setRecent((list) => {
      if (list[0]?.[0] === from && list[0]?.[1] === to) return list;
      return [[from, to] as Pair, ...list.filter(([f, t]) => !(f === from && t === to))].slice(
        0,
        MAX_RECENT,
      );
    });
  }, [converted, from, to]);
  useEffect(() => saveRecent(recent), [recent]);

  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await rate.refresh();
    } catch (err) {
      showError(err, "Couldn't get a rate right now");
    } finally {
      setRefreshing(false);
    }
  };

  const convertedCents =
    amount == null
      ? null
      : from === to
        ? toCents(amount)
        : rate.data
          ? convertCents(toCents(amount), rate.data.rate)
          : null;

  // The rate is on its way: the result and its rate line hold their place until it lands
  const awaitingRate = from !== to && rate.data == null && !rate.isError;
  const rateSkeleton = (
    <>
      <Skeleton
        width={220}
        height={11}
      />
      <span className="sr-only">Getting the rate…</span>
    </>
  );

  const splitOptions = (splits ?? []).map((s) => ({ value: s.id, label: s.name }));
  const chosenSplit = splitId ?? splitOptions[0]?.value ?? null;
  const addTo = (id: string) => {
    if (amount == null) return;
    navigate(
      `?s=${encodeURIComponent(id)}&add=1&from=${from}&amount=${encodeURIComponent(
        String(amount),
      )}`,
    );
  };
  const addAsItem = () => {
    if (chosenSplit != null) addTo(chosenSplit);
  };

  // Phones: currency and split pickers open as sheets
  const [picking, setPicking] = useState<'from' | 'to' | 'split' | null>(null);
  const suggested = [...new Set([home, ...recent.flat(), ...COMMON_CURRENCIES])].slice(0, 6);

  const refreshButton = from !== to && (
    <Tooltip label="Fetch the live rate">
      <Button
        variant="subtle"
        size="compact-sm"
        leftSection={<ArrowClockwise size={14} />}
        loading={rate.isFetching || refreshing}
        onClick={() => void refresh()}
      >
        Refresh
      </Button>
    </Tooltip>
  );

  // Phones: one line, "1 JPY = 0.0297 MYR, Wise, today 14:20", with Refresh by the title
  const phoneRateLine = (
    <div className={classes.rateLine}>
      {from === to
        ? 'Same currency'
        : rate.data
          ? `${describeRate(rate.data.rate, from, to)}, ${SOURCE_LABELS[rate.data.source]}, ${describeWhen(rate.data.fetchedAt)}`
          : rate.isError
            ? "Couldn't get a rate right now"
            : rateSkeleton}
    </div>
  );

  const rateLine = (
    <div className={classes.rateLine}>
      {from === to ? (
        <span>Same currency</span>
      ) : rate.data ? (
        <>
          <span className="sf-tabular">{describeRate(rate.data.rate, from, to)}</span>
          <span>
            {SOURCE_LABELS[rate.data.source]}, {describeWhen(rate.data.fetchedAt)}
          </span>
        </>
      ) : rate.isError ? (
        <span>Couldn't get a rate right now</span>
      ) : (
        rateSkeleton
      )}
      {refreshButton}
    </div>
  );

  const recentChips = recent.length > 0 && (
    <div className={classes.recent}>
      <h2 className="sf-label">Recent</h2>
      <div className={classes.chips}>
        {recent.map(([f, t]) => (
          <UnstyledButton
            key={`${f}${t}`}
            className={classes.chip}
            onClick={() => {
              setFrom(f);
              setTo(t);
            }}
          >
            {f} → {t}
          </UnstyledButton>
        ))}
      </div>
    </div>
  );

  if (!isDesktop) {
    const pill = (side: 'from' | 'to', code: string) => (
      <UnstyledButton
        className={classes.pill}
        onClick={() => setPicking(side)}
        aria-label={`${side === 'from' ? 'From' : 'To'} ${code}, change`}
      >
        {code}
        <CaretDown size={12} />
      </UnstyledButton>
    );
    const canAdd = amount != null && amount > 0;
    return (
      <div className={classes.mobilePage}>
        {isMobile ? (
          <div className={classes.mobileTitleRow}>
            <h1 className={classes.mobileTitle}>Convert</h1>
            {refreshButton}
          </div>
        ) : (
          <UnstyledButton
            className={classes.back}
            onClick={() => navigate('')}
            aria-label="Back to My splits"
          >
            <CaretLeft size={20} />
            <span>Convert</span>
          </UnstyledButton>
        )}

        {/* Two rows, like a calculator: what you have on top, what it comes to below */}
        <div className={classes.converter}>
          <label className={classes.side}>
            <span className={classes.sideLabel}>
              From
              {isMobile && amount != null && isSum(amountText) && (
                <span className={classes.sum}>= {formatAmount(toCents(amount), from)}</span>
              )}
            </span>
            <span className={classes.sideRow}>
              {pill('from', from)}
              <input
                className={classes.bigInput}
                inputMode="decimal"
                placeholder="0"
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                {...selectOnFocus}
                {...(isMobile && {
                  ...keypadInput,
                  onFocus: (e) => {
                    selectOnFocus.onFocus(e);
                    keypadInput.onFocus(e);
                  },
                  onBlur: (e) => {
                    selectOnFocus.onBlur();
                    keypadInput.onBlur(e);
                  },
                })}
                aria-label="Amount"
                aria-invalid={amount == null && amountText.trim() !== ''}
              />
            </span>
          </label>
          <div className={classes.swapLine}>
            <ActionIcon
              variant="default"
              radius="xl"
              size={40}
              className={classes.swapRound}
              aria-label="Swap currencies"
              onClick={() => {
                setFrom(to);
                setTo(from);
              }}
            >
              <ArrowsDownUp size={18} />
            </ActionIcon>
          </div>
          <div className={classes.side}>
            <span className={classes.sideLabel}>To</span>
            <span className={classes.sideRow}>
              {pill('to', to)}
              <output
                className={classes.bigResult}
                data-empty={convertedCents == null || undefined}
                aria-live="polite"
              >
                {awaitingRate && amount != null ? (
                  <Skeleton
                    width={120}
                    height={30}
                    style={{ display: 'inline-block', verticalAlign: 'middle' }}
                  />
                ) : convertedCents == null ? (
                  '0'
                ) : (
                  formatAmount(convertedCents, to)
                )}
              </output>
            </span>
          </div>
        </div>
        {isMobile ? phoneRateLine : rateLine}
        {recentChips}

        {/* The split to add it to, and adding it: it opens the item sheet filled in */}
        <div className={classes.mobileFooter}>
          <UnstyledButton
            className={classes.splitPicker}
            onClick={() => setPicking('split')}
            disabled={splitOptions.length === 0}
            aria-label="Split to add to"
          >
            <span className="min-w-0 flex-1 truncate">
              {splits == null ? (
                <Skeleton
                  width={110}
                  height={12}
                />
              ) : (
                splitOptions.find((o) => o.value === chosenSplit)?.label ?? 'No splits yet'
              )}
            </span>
            <CaretUpDown size={16} />
          </UnstyledButton>
          <Button
            fullWidth
            size="lg"
            leftSection={<Plus size={18} />}
            disabled={!canAdd || chosenSplit == null}
            onClick={addAsItem}
          >
            Add as item
          </Button>
        </div>

        {isMobile && keypad.field != null && (
          <div className={classes.keypad}>
            <Keypad
              {...keypad.padProps}
              onDone={keypad.close}
            />
          </div>
        )}

        <CurrencySheet
          opened={picking === 'from' || picking === 'to'}
          title={picking === 'to' ? 'Convert to' : 'Convert from'}
          value={picking === 'to' ? to : from}
          suggested={suggested}
          onPick={(code) => (picking === 'to' ? setTo(code) : setFrom(code))}
          onClose={() => setPicking(null)}
        />
        <SplitSheet
          opened={picking === 'split'}
          splits={splits ?? []}
          label="Add to"
          onPick={(id) => {
            setPicking(null);
            setSplitId(id);
          }}
          onClose={() => setPicking(null)}
        />
      </div>
    );
  }

  // The computer layout: the fields beside the result, and adding it to a split
  const fields = (
    <div className={classes.fields}>
      <TextInput
        label="Amount"
        className={classes.amount}
        classNames={{ input: classes.amountInput }}
        inputMode="decimal"
        value={amountText}
        onChange={(e) => setAmountText(e.target.value)}
        {...selectOnFocus}
        error={amount == null && amountText.trim() !== '' ? 'Enter a number' : undefined}
      />
      <div className={classes.pair}>
        <CurrencySelect
          label="From"
          first={suggested}
          value={from}
          onChange={setFrom}
          className={classes.currency}
          classNames={{ input: classes.currencyInput }}
          comboboxProps={{ width: 240, position: 'bottom-start' }}
        />
        <Tooltip label="Swap">
          <ActionIcon
            variant="subtle"
            color="gray"
            size={40}
            className={classes.swap}
            aria-label="Swap currencies"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
          >
            <ArrowsLeftRight size={18} />
          </ActionIcon>
        </Tooltip>
        <CurrencySelect
          label="To"
          first={suggested}
          value={to}
          onChange={setTo}
          className={classes.currency}
          classNames={{ input: classes.currencyInput }}
          comboboxProps={{ width: 240, position: 'bottom-start' }}
        />
      </div>
    </div>
  );

  const addToSplitRow = (
    <div className={classes.addRow}>
      <Select
        label="Add to a split"
        placeholder={splits != null && splitOptions.length === 0 ? 'No splits yet' : undefined}
        data={splitOptions}
        value={chosenSplit}
        onChange={setSplitId}
        allowDeselect={false}
        disabled={splitOptions.length === 0}
        className="min-w-0 flex-1"
      />
      <Button
        leftSection={<Plus size={16} />}
        onClick={addAsItem}
        disabled={chosenSplit == null || amount == null || amount === 0}
      >
        Add as item
      </Button>
    </div>
  );

  const resultPanel = (
    <div>
      <div className={classes.result}>
        {awaitingRate && amount != null ? (
          <Skeleton
            width={200}
            height={38}
            style={{ margin: '4px 0' }}
          />
        ) : convertedCents == null ? (
          '—'
        ) : (
          formatMoney(convertedCents, to)
        )}
      </div>
      {rateLine}
    </div>
  );

  return (
    <div className={classes.page}>
      <Title order={1}>Convert</Title>
      <div className={classes.card}>
        {fields}
        {resultPanel}
        <hr className="sf-rule" />
        {addToSplitRow}
      </div>
      {recentChips}
    </div>
  );
};

export default ConvertPage;
