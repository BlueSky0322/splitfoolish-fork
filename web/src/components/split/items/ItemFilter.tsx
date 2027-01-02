import { Button, Popover, Switch, UnstyledButton } from '@mantine/core';
import { Funnel } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { toCents } from '@shared/rates';
import { useIsMobile } from '../../../hooks/useBreakpoints';
import type { GroupBy, SortDir, SortKey } from '../../../split/grouping';
import { formatMoney } from '../../../utils/money';
import { plural } from '../../../utils/text';
import ResponsiveDialog from '../../ui/ResponsiveDialog';
import { useSplitPage } from '../SplitPageContext';
import page from '../Split.module.css';
import classes from './ItemFilter.module.css';
import { GROUP_ORDER, useItemViewPrefs } from './useItemViewPrefs';

const GROUP_LABELS: Record<GroupBy, string> = {
  none: 'None',
  day: 'Day',
  week: 'Week',
  month: 'Month',
  payer: 'Payer',
  category: 'Category',
};

const SORT_LABELS: Record<SortKey, string> = {
  date: 'Date',
  amount: 'Amount',
  name: 'Name',
  payer: 'Payer',
};

/** Each way round, as it reads for that sort: "Newest first", "A to Z"; its usual way first */
const DIRECTIONS: Record<SortKey, [SortDir, string][]> = {
  date: [
    ['desc', 'Newest first'],
    ['asc', 'Oldest first'],
  ],
  amount: [
    ['desc', 'Largest first'],
    ['asc', 'Smallest first'],
  ],
  name: [
    ['asc', 'A to Z'],
    ['desc', 'Z to A'],
  ],
  payer: [
    ['asc', 'A to Z'],
    ['desc', 'Z to A'],
  ],
};

/** One choice among a few, all in view, with the one in use tinted */
function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <div
      className={classes.choices}
      role="group"
      aria-label={label}
    >
      {options.map(([key, name]) => (
        <UnstyledButton
          key={key}
          className={classes.choice}
          aria-pressed={key === value}
          onClick={() => key !== value && onChange(key)}
        >
          {name}
        </UnstyledButton>
      ))}
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className={classes.section}>
    <h6 className="sf-label">{title}</h6>
    {children}
  </section>
);

/** How the items are grouped and sorted, and leaving own expenses out; each applies at once */
function FilterOptions() {
  const { own, currency } = useSplitPage();
  const { prefs, setPref, sortBy } = useItemViewPrefs();
  const ownCents = own.items.reduce((sum, i) => sum + toCents(i.cost), 0);
  return (
    <div className={classes.options}>
      <Section title="Group by">
        <Choices
          label="Group by"
          options={GROUP_ORDER.map((g) => [g, GROUP_LABELS[g]] as const)}
          value={prefs.groupBy}
          onChange={(groupBy) => setPref({ groupBy })}
        />
      </Section>
      <Section title="Sort by">
        <Choices
          label="Sort by"
          options={Object.entries(SORT_LABELS) as [SortKey, string][]}
          value={prefs.sortKey}
          onChange={sortBy}
        />
        <Choices
          label="Order"
          options={DIRECTIONS[prefs.sortKey]}
          value={prefs.sortDir}
          onChange={(sortDir) => setPref({ sortDir })}
        />
      </Section>
      {own.items.length > 0 && (
        <Switch
          className={classes.own}
          labelPosition="left"
          label="Hide own expenses"
          description={`${plural(own.items.length, 'item')} only for whoever paid, ${formatMoney(ownCents, currency)}`}
          checked={own.hidden}
          onChange={own.toggle}
        />
      )}
    </div>
  );
}

/**
 * The toolbar's one button for how the items are shown: a panel under it, or a sheet on
 * phones. It says how many are hidden, so a shorter list is never a surprise.
 */
const ItemFilter = () => {
  const { own } = useSplitPage();
  const isMobile = useIsMobile();
  const [opened, setOpened] = useState(false);
  const hidden = own.hidden ? own.items.length : 0;
  const text = hidden > 0 ? `${hidden} hidden` : 'Filter';
  const label = hidden > 0 ? `Filter items, ${hidden} hidden` : 'Filter items';
  const icon = (
    <Funnel
      size={16}
      weight={hidden > 0 ? 'fill' : 'regular'}
    />
  );
  if (isMobile) {
    return (
      <>
        <UnstyledButton
          className={page.pill}
          data-active={hidden > 0 || undefined}
          aria-label={label}
          aria-haspopup="dialog"
          onClick={() => setOpened(true)}
        >
          {icon}
          {text}
        </UnstyledButton>
        <ResponsiveDialog
          opened={opened}
          onClose={() => setOpened(false)}
          title="Filter items"
        >
          <FilterOptions />
        </ResponsiveDialog>
      </>
    );
  }
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      width={340}
      shadow="md"
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Button
          variant="subtle"
          color="gray"
          className={hidden > 0 ? classes.hiding : undefined}
          leftSection={icon}
          aria-label={label}
          onClick={() => setOpened(!opened)}
        >
          {text}
        </Button>
      </Popover.Target>
      <Popover.Dropdown
        className={classes.panel}
        aria-label="Filter items"
      >
        <FilterOptions />
      </Popover.Dropdown>
    </Popover>
  );
};

export default ItemFilter;
