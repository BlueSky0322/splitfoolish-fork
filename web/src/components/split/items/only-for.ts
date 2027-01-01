import type { Person } from '@shared/types';
import type { SplitItem } from '../../../split/state';

/** The one person an item is for, when it's on no one else */
export const onlyFor = (item: SplitItem): Person | null =>
  item.participants.length === 1 ? item.participants[0] : null;

/** Paid by someone only for themselves: nothing anyone owes */
export const isOwn = (item: SplitItem) => onlyFor(item)?.id === item.payer.id;
