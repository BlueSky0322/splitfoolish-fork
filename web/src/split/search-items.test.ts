import { expect, test } from 'vitest';
import { searchItems } from './search-items';
import type { SplitItem } from './state';

const ryan = { id: 'ryan', name: 'Ryan', memberEmail: null };
const ann = { id: 'ann', name: 'Ann', memberEmail: null };
const item = (over: Partial<SplitItem> & Pick<SplitItem, 'id' | 'name'>): SplitItem => ({
  cost: 10,
  payer: ryan,
  participants: [ryan, ann],
  notes: null,
  category: null,
  splitMode: 'equal',
  original: null,
  createdAt: 0,
  ...over,
});
const items = [
  item({ id: 'cafe', name: 'Café breakfast', category: 'food', cost: 48.5 }),
  item({ id: 'taxi', name: 'Taxi', category: 'transport', payer: ann, notes: 'To the airport' }),
  item({
    id: 'goose',
    name: 'Roast goose',
    category: 'food',
    notes: 'https://maps.app.goo.gl/AbCd',
    original: { currency: 'CNY', amount: 188, rate: 0.6, rateSource: 'wise', rateAt: 0 },
  }),
];
const found = (search: string) => searchItems(items, search).map((i) => i.id);

test.each([
  // By name, whatever the case and accents
  ['cafe', ['cafe']],
  ['ROAST', ['goose']],
  // By notes, category, who paid and amount, in either currency
  ['airport', ['taxi']],
  ['food', ['cafe', 'goose']],
  ['ann', ['taxi']],
  ['48.5', ['cafe']],
  ['cny 188', ['goose']],
  // Every word, in any order, each anywhere
  ['breakfast ryan', ['cafe']],
  ['breakfast ann', []],
  // Not by the letters of an address in the notes
  ['maps.app', []],
  ['  ', ['cafe', 'taxi', 'goose']],
])('"%s" finds %j', (search, ids) => {
  expect(found(search)).toEqual(ids);
});
