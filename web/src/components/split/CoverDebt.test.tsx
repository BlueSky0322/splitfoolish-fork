// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';
import { afterEach, expect, test } from 'vitest';
import { fakeServer, item, renderApp, setupAppTests, splitDetail } from '../../testing/app';

// Paying for someone: what they owe moves to you

setupAppTests();
// Messages outlast the page they were shown on
afterEach(() => notifications.clean());

/** Ann paid 90 for the three of them, so Ryan (you) and Lucy each owe her 30 */
const trip = () => ({
  ...splitDetail('trip', [
    item({
      id: 'dinner',
      name: 'Dinner',
      cost: 90,
      payerId: 'ann',
      participantIds: ['me', 'ann', 'lucy'],
    }),
  ]),
  people: [
    { id: 'me', name: 'Ryan', memberEmail: 'ryan@example.com' },
    { id: 'ann', name: 'Ann', memberEmail: null },
    { id: 'lucy', name: 'Lucy', memberEmail: null },
  ],
});
const section = (name: string) =>
  screen.getByRole('heading', { name }).closest('section') as HTMLElement;
/** Who pays who, as read: "You pay Ann 30.00" */
const transfers = () => section('Who pays who').textContent;

/** The payment kept for it, once the server has it */
const saved = (server: ReturnType<typeof fakeServer>) => server.splits.get('trip')!.payments;

test('is a toggle: on takes on what someone owes, and off gives it back', async () => {
  const server = fakeServer(trip());
  renderApp(server, '/?s=trip');
  const user = userEvent.setup();
  const off = await screen.findByRole('button', { name: 'Pay for Lucy', pressed: false });
  expect(transfers()).toMatch(/Lucy pays Ann/);
  await user.click(off);

  // Lucy owes nothing, you owe Ann for both, and it says what you cover
  const on = await screen.findByRole('button', { name: 'Paying for Lucy', pressed: true });
  expect(transfers()).not.toMatch(/Lucy pays/);
  expect(transfers()).toMatch(/You pay Ann\s*RM\s?60\.00.*You cover Lucy\s*RM\s?30\.00/);
  await waitFor(() =>
    expect(saved(server)).toMatchObject([
      { fromId: 'lucy', toId: 'me', amount: 30, covered: true },
    ]),
  );

  await user.click(on);
  expect(await screen.findByRole('button', { name: 'Pay for Lucy', pressed: false })).toBeTruthy();
  expect(transfers()).toMatch(/Lucy pays Ann/);
  expect(transfers()).not.toMatch(/You cover/);
  await waitFor(() => expect(saved(server)).toEqual([]));
});

test('takes on all they owe at once, whoever to, so they owe nothing', async () => {
  const split = trip();
  // Lucy owes Ann 30, Bob 20 and you 10; everyone else is square
  split.people.push({ id: 'bob', name: 'Bob', memberEmail: null });
  split.items = (
    [
      ['ann', 30],
      ['bob', 20],
      ['me', 10],
    ] as const
  ).map(([payerId, cost]) =>
    item({ id: payerId, name: `From ${payerId}`, cost, payerId, participantIds: ['lucy'] }),
  );
  const server = fakeServer(split);
  renderApp(server, '/?s=trip');
  const user = userEvent.setup();
  await user.click((await screen.findAllByRole('button', { name: 'Pay for Lucy' }))[0]);
  await screen.findByRole('button', { name: 'Paying for Lucy' });
  await waitFor(() => expect(saved(server)).toMatchObject([{ amount: 60 }]));
  expect(transfers()).not.toMatch(/Lucy pays/);
});

test('is listed in the payments as covered, never as them paying, and ends there too', async () => {
  const server = fakeServer(trip());
  renderApp(server, '/?s=trip');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Pay for Lucy' }));
  const payments = section('Payments');
  await waitFor(() => expect(payments.textContent).toMatch(/Ryan covered Lucy/));
  await user.click(within(payments).getByRole('button', { name: 'Payment actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Stop covering' }));
  expect(screen.queryByRole('menuitem', { name: 'Edit payment' })).toBeNull();
  await waitFor(() => expect(transfers()).toMatch(/Lucy pays Ann/));
});

test('can be undone straight away', async () => {
  renderApp(fakeServer(trip()), '/?s=trip');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Pay for Lucy' }));
  expect(await screen.findByText(/^You're paying RM\s?30\.00 for Lucy$/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(transfers()).toMatch(/Lucy pays Ann/));
});

test('is offered only on what someone else owes another', async () => {
  const split = trip();
  split.items[0].payerId = 'me';
  renderApp(fakeServer(split), '/?s=trip');
  await screen.findByText('Dinner');
  expect(transfers()).toMatch(/Lucy pays Ryan/);
  expect(screen.queryByRole('button', { name: /^Pay for/ })).toBeNull();
});

test('the Payments page counts it apart from what was paid back', async () => {
  const split = trip();
  split.payments = [
    {
      id: 'c1',
      fromId: 'lucy',
      toId: 'me',
      amount: 30,
      itemId: null,
      notes: null,
      createdAt: Date.now(),
      original: null,
      covered: true,
    },
  ];
  renderApp(fakeServer(split), '/?s=trip&payments');
  expect(await screen.findByRole('button', { name: 'Payment actions' })).toBeTruthy();
  expect(screen.getByText('Who paid whom back, as it happens')).toBeTruthy();
});
