// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { dayLabel } from '../../split/grouping';
import { fakeServer, item, renderApp, setupAppTests, splitDetail } from '../../testing/app';

// Finding your way in a long list of items: searching it, and folding its days into a
// card each

setupAppTests();

const OCT_10 = new Date(2026, 9, 10, 12).getTime();
const OCT_9 = new Date(2026, 9, 9, 12).getTime();
const trip = () =>
  splitDetail('trip', [
    item({ id: 'dinner', name: 'Dinner', cost: 80, category: 'food', createdAt: OCT_10 }),
    item({ id: 'taxi', name: 'Taxi', cost: 30, notes: 'To the airport', createdAt: OCT_10 }),
    item({ id: 'lunch', name: 'Lunch', cost: 20, category: 'food', createdAt: OCT_9 }),
  ]);

async function open(size: 'phone' | 'desktop' = 'desktop') {
  const server = fakeServer(trip());
  renderApp(server, '/?s=trip', { size });
  const user = userEvent.setup();
  await screen.findByText('Dinner');
  return { server, user };
}
/** The items on show, by name */
const shown = () =>
  screen.queryAllByRole('listitem').map((row) => within(row).getAllByRole('button')[0].textContent);
const heading = (day: number) => screen.getByRole('button', { name: dayLabel(day) });
/** A folded day's card, which reads as its day, items and total */
const card = (day: number) =>
  screen.getByRole('button', { name: new RegExp(`^${dayLabel(day)}.*items?.* ·`) });

describe.each(['desktop', 'phone'] as const)('searching a split on a %s', (size) => {
  test('shows what matches, how many and their total, and all again once closed', async () => {
    const { user } = await open(size);
    await user.click(screen.getByRole('button', { name: 'Search items' }));
    const field = screen.getByRole('textbox', { name: 'Search items' });
    expect(document.activeElement).toBe(field);
    await user.keyboard('food');
    expect(shown()).toEqual(['Dinner', 'Lunch']);
    expect(screen.getByText('2 items, RM 100.00')).toBeTruthy();

    await user.clear(field);
    await user.keyboard('airport');
    expect(shown()).toEqual(['Taxi']);

    await user.clear(field);
    await user.keyboard('museum');
    expect(shown()).toEqual([]);
    expect(screen.getByText('No items match')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show all items' }));
    expect(shown()).toEqual(['Dinner', 'Taxi', 'Lunch']);
    expect(screen.queryByRole('textbox', { name: 'Search items' })).toBeNull();
  });
});

test('on a computer, "/" starts a search and Escape ends it', async () => {
  const { user } = await open();
  await user.keyboard('/taxi');
  expect(screen.getByRole('textbox', { name: 'Search items' })).toHaveProperty('value', 'taxi');
  expect(shown()).toEqual(['Taxi']);
  await user.keyboard('{Escape}');
  expect(shown()).toHaveLength(3);
});

test('on a phone, Back ends the search and stays on the split', async () => {
  const { user } = await open('phone');
  await user.click(screen.getByRole('button', { name: 'Search items' }));
  await user.keyboard('taxi');
  window.history.back();
  await waitFor(() => expect(shown()).toHaveLength(3));
  expect(window.location.search).toBe('?s=trip');
});

describe.each(['desktop', 'phone'] as const)('own expenses on a %s', (size) => {
  // Ryan paid for Snacks alone: it's on nobody else
  const withOwn = () => {
    const split = trip();
    split.items.push(
      item({
        id: 'snacks',
        name: 'Snacks',
        cost: 15,
        category: 'food',
        payerId: 'me',
        participantIds: ['me'],
        createdAt: OCT_9,
      }),
    );
    return split;
  };
  const start = async () => {
    const server = fakeServer(withOwn());
    renderApp(server, '/?s=trip', { size });
    const user = userEvent.setup();
    await screen.findByText('Dinner');
    return { server, user };
  };
  /** Switches them off or back on in the filter, and puts it away */
  const toggle = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: /^Filter items/ }));
    await user.click(await screen.findByRole('switch', { name: /^Hide own expenses/ }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('switch')).toBeNull());
  };
  /** What the spending says it comes to, over how many items */
  const spent = async (user: ReturnType<typeof userEvent.setup>) => {
    if (size === 'phone') {
      await user.click(screen.getByRole('tab', { name: 'Settle up' }));
      await user.click(await screen.findByRole('button', { name: /^Spending/ }));
    }
    const ring = await screen.findByRole('group', { name: 'Spending by categories' });
    return within(ring.parentElement!).getByRole('status').textContent;
  };

  test('can be left out of the items, and are remembered as left out', async () => {
    const { server, user } = await start();
    expect(shown()).toContain('Snacks');
    await toggle(user);
    expect(shown()).toEqual(['Dinner', 'Taxi', 'Lunch']);
    // The button says so, so a shorter list is no surprise
    expect(screen.getByRole('button', { name: 'Filter items, 1 hidden' })).toBeTruthy();

    cleanup();
    renderApp(server, '/?s=trip', { size });
    await screen.findByText('Dinner');
    expect(shown()).toEqual(['Dinner', 'Taxi', 'Lunch']);
    await toggle(user);
    expect(shown()).toContain('Snacks');
    expect(screen.getByRole('button', { name: 'Filter items' })).toBeTruthy();
  });

  test('are left out of the spending with them, and can be shown again from there', async () => {
    const { user } = await start();
    await toggle(user);
    expect(await spent(user)).toBe('130.00MYR · 3 items');
    expect(screen.getByText('1 own expense hidden, RM 15.00')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show own expenses' }));
    expect(screen.getByText('145.00')).toBeTruthy();
  });

  test('a search counts the hidden ones it leaves out', async () => {
    const { user } = await start();
    await toggle(user);
    await user.click(screen.getByRole('button', { name: 'Search items' }));
    await user.keyboard('food');
    expect(shown()).toEqual(['Dinner', 'Lunch']);
    expect(screen.getByText('2 items, RM 100.00, and 1 own expense hidden')).toBeTruthy();
  });

  test('a search for a hidden one says so, and shows it', async () => {
    const { user } = await start();
    await toggle(user);
    await user.click(screen.getByRole('button', { name: 'Search items' }));
    await user.keyboard('snacks');
    expect(shown()).toEqual([]);
    expect(screen.getByText('Only own expenses here')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show them' }));
    expect(shown()).toEqual(['Snacks']);
  });
});

test('hiding own expenses takes yours off what you paid and your share, not your balance', async () => {
  const split = trip();
  split.items = [
    item({ id: 'dinner', name: 'Dinner', cost: 80, payerId: 'me', createdAt: OCT_10 }),
    item({ id: 'snacks', name: 'Snacks', cost: 15, payerId: 'me', participantIds: ['me'] }),
  ];
  renderApp(fakeServer(split), '/?s=trip');
  const user = userEvent.setup();
  const stat = (label: string) => screen.getByText(label).nextElementSibling!.textContent;
  await screen.findByText('You paid');
  const owed = stat("You're owed");
  expect([stat('You paid'), stat('Your share')]).toEqual(['RM 95.00', 'RM 55.00']);
  await user.click(screen.getByRole('button', { name: 'Hide own expenses' }));
  expect([stat('You paid'), stat('Your share')]).toEqual(['RM 80.00', 'RM 40.00']);
  expect(stat("You're owed")).toBe(owed);
});

test('a split without own expenses has nothing to hide', async () => {
  const { user } = await open();
  expect(screen.queryByRole('button', { name: /own expenses/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Filter items' }));
  await screen.findByRole('group', { name: 'Group by' });
  expect(screen.queryByRole('switch')).toBeNull();
});

describe('folding days', () => {
  test.each(['desktop', 'phone'] as const)(
    "a day's heading folds it into one card, kept when the split is opened again, on a %s",
    async (size) => {
      const { server, user } = await open(size);
      await user.click(heading(OCT_10));
      expect(shown()).toEqual(['Lunch']);
      expect(card(OCT_10).textContent).toContain('2 items');
      expect(card(OCT_10).textContent).toContain('Dinner, Taxi');
      expect(card(OCT_10).textContent).toContain('RM 110.00');

      cleanup();
      renderApp(server, '/?s=trip', { size });
      await screen.findByText('Lunch');
      expect(shown()).toEqual(['Lunch']);
      await user.click(card(OCT_10));
      expect(shown()).toEqual(['Dinner', 'Taxi', 'Lunch']);
    },
  );

  test.each(['desktop', 'phone'] as const)(
    'every day folds and opens from one button on a %s',
    async (size) => {
      const { user } = await open(size);
      await user.click(screen.getByRole('button', { name: 'Collapse all' }));
      expect(shown()).toEqual([]);
      expect(card(OCT_9)).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Expand all' }));
      expect(shown()).toHaveLength(3);
    },
  );

  test('on a computer, C folds every day, and opens them again', async () => {
    const { user } = await open();
    await user.keyboard('c');
    expect(shown()).toEqual([]);
    await user.keyboard('c');
    expect(shown()).toHaveLength(3);
  });

  test('a search finds items in folded days, which stay folded after it', async () => {
    const { user } = await open();
    await user.click(heading(OCT_10));
    await user.keyboard('/dinner');
    expect(shown()).toEqual(['Dinner']);
    await user.keyboard('{Escape}');
    expect(shown()).toEqual(['Lunch']);
  });

  test('Select all leaves out what is folded away', async () => {
    const { user } = await open();
    await user.click(heading(OCT_10));
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('checkbox', { name: /Lunch/ }));
    expect(screen.getByText(/^1 selected/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Select all/ })).toBeNull();
  });
});
