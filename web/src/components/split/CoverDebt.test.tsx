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

test('takes on what someone owes, and gives it back from the payments', async () => {
  const server = fakeServer(trip());
  renderApp(server, '/?s=trip');
  const user = userEvent.setup();
  const pay = await screen.findByRole('button', { name: 'Pay for Lucy' });
  expect(transfers()).toMatch(/Lucy pays Ann/);
  await user.click(pay);

  // Lucy owes nothing, and you owe Ann for both
  await waitFor(() => expect(transfers()).not.toMatch(/Lucy/));
  expect(transfers()).toMatch(/RM\s?60\.00.*You pay Ann/);
  await waitFor(() =>
    expect(server.splits.get('trip')!.payments).toMatchObject([
      { fromId: 'lucy', toId: 'me', amount: 30, covered: true },
    ]),
  );
  // Listed as covered, never as Lucy paying
  const payments = section('Payments');
  expect(payments.textContent).toMatch(/Ryan covered Lucy/);
  await user.click(within(payments).getByRole('button', { name: 'Payment actions' }));
  expect(screen.queryByRole('menuitem', { name: 'Edit payment' })).toBeNull();
  await user.click(await screen.findByRole('menuitem', { name: 'Stop covering' }));
  await waitFor(() => expect(transfers()).toMatch(/Lucy pays Ann/));
  await waitFor(() => expect(server.splits.get('trip')!.payments).toEqual([]));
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
