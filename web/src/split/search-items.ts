import { findLinks } from '@shared/links';
import { categoryLabel } from './categories';
import type { SplitItem } from './state';

/** Without case or accents, so "cafe" finds "Café" */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** What an item is found by: its name, notes, category, payer, place and amounts */
const foundBy = (item: SplitItem) =>
  plain(
    [
      item.name,
      // The words in the notes, not the letters of their addresses
      ...findLinks(item.notes ?? '').flatMap((p) => (p.href == null ? [p.text] : [])),
      categoryLabel(item.category),
      item.payer.name,
      item.place?.name ?? '',
      item.cost.toFixed(2),
      item.original ? `${item.original.currency} ${item.original.amount.toFixed(2)}` : '',
    ].join('\n'),
  );

/** The items with every word of the search somewhere in them, in the order given */
export function searchItems(items: SplitItem[], search: string): SplitItem[] {
  const words = plain(search).split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((item) => {
    const text = foundBy(item);
    return words.every((word) => text.includes(word));
  });
}
