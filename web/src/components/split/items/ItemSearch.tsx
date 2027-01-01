import { ActionIcon } from '@mantine/core';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import { useEffect } from 'react';
import type { ItemSearchState } from './useItemSearch';
import classes from './ItemSearch.module.css';

/** Starts a search, in the toolbar over the items */
export const SearchButton = ({ search, size }: { search: ItemSearchState; size: number }) => (
  <ActionIcon
    variant="subtle"
    color="gray"
    size={size}
    title="Search items"
    aria-label="Search items"
    aria-keyshortcuts="/"
    onClick={search.start}
  >
    <MagnifyingGlass size={16} />
  </ActionIcon>
);

/** The search itself, in place of the toolbar's grouping and sorting */
export function SearchField({ search }: { search: ItemSearchState }) {
  const { input } = search;
  useEffect(() => input.current?.focus(), [input]);
  return (
    <div className={classes.field}>
      <MagnifyingGlass size={16} />
      <input
        ref={input}
        value={search.text}
        onChange={(e) => search.setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            search.close();
          }
          // The results are already there: this puts the phone's keyboard away
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        placeholder="Name, notes, payer or amount"
        aria-label="Search items"
        enterKeyHint="search"
        autoComplete="off"
      />
      <ActionIcon
        variant="subtle"
        color="gray"
        size={30}
        aria-label="Close search"
        onClick={search.close}
      >
        <X size={14} />
      </ActionIcon>
    </div>
  );
}
