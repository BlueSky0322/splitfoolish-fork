import { useState } from 'react';
import type { GroupBy } from '../../../split/grouping';
import { quietly } from '../../../utils/quietly';

const storageKey = (splitId: string) => `sf-collapsed:${splitId}`;

const read = (splitId: string): string[] => {
  const saved = quietly(
    () => JSON.parse(localStorage.getItem(storageKey(splitId)) ?? '[]') as unknown,
  );
  return Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string') : [];
};

/**
 * The groups (days, weeks, payers...) of a split's items folded into a card each, kept on
 * this device so a long trip's earlier days stay folded
 */
export function useCollapsedGroups(splitId: string, groupBy: GroupBy) {
  const [folded, setFolded] = useState(() => new Set(read(splitId)));
  const id = (key: string) => `${groupBy}:${key}`;

  const save = (next: Set<string>) => {
    setFolded(next);
    quietly(() =>
      next.size === 0
        ? localStorage.removeItem(storageKey(splitId))
        : localStorage.setItem(storageKey(splitId), JSON.stringify([...next])),
    );
  };
  /** Folds these groups, or opens them */
  const fold = (keys: string[], on: boolean) => {
    const next = new Set(folded);
    for (const key of keys) {
      if (on) next.add(id(key));
      else next.delete(id(key));
    }
    save(next);
  };
  return { isCollapsed: (key: string) => folded.has(id(key)), fold };
}
