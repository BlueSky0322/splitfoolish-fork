import { useMemo, useState } from 'react';
import { toCents } from '@shared/rates';
import type { SplitItem } from '../../../split/state';
import { quietly } from '../../../utils/quietly';
import { isOwn } from './only-for';

const storageKey = (splitId: string) => `sf-hide-own:${splitId}`;

/**
 * Own expenses, paid by someone for only themselves: counted in the items and the
 * spending, or left out of both. Nobody owes anything for them, so the balances are the
 * same either way. Kept per split on this device.
 */
export function useOwnExpenses(splitId: string, items: SplitItem[]) {
  const [hidden, setHidden] = useState(
    () => quietly(() => localStorage.getItem(storageKey(splitId))) === '1',
  );
  const own = useMemo(() => items.filter(isOwn), [items]);
  return {
    hidden,
    toggle: () => {
      setHidden(!hidden);
      quietly(() =>
        hidden
          ? localStorage.removeItem(storageKey(splitId))
          : localStorage.setItem(storageKey(splitId), '1'),
      );
    },
    /** All of the split's own expenses */
    items: own,
    /** What to take off a total while they're hidden: everyone's, or one person's */
    hiddenCents: (personId?: string) =>
      hidden
        ? own
            .filter((i) => personId == null || i.payer.id === personId)
            .reduce((sum, i) => sum + toCents(i.cost), 0)
        : 0,
  };
}

export type OwnExpenses = ReturnType<typeof useOwnExpenses>;
