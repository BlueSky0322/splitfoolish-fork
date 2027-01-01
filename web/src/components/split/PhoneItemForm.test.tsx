// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import {
  type FakeServer,
  fakeServer,
  item,
  renderApp,
  setupAppTests,
  splitDetail,
} from '../../testing/app';

// The phone's item and payment forms: amounts are typed on the app's own keypad, a calculator, which
// takes the main button's place at the bottom while one is being typed

setupAppTests();

function trip() {
  return splitDetail('trip', [
    item({ id: 'dinner', name: 'Dinner', cost: 80 }),
    item({
      id: 'metro',
      name: 'Metro',
      cost: 12,
      original: {
        currency: 'CNY',
        amount: 20,
        rate: 0.6,
        rateSource: 'manual',
        rateAt: Date.UTC(2026, 9, 10),
      },
    }),
  ]);
}

/** Opens Add item, and gives its keys a tap by name */
async function addItem(server: FakeServer) {
  renderApp(server, '/?s=trip', { size: 'phone' });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Add item' }));
  const sheet = within(await screen.findByRole('dialog', { name: /Add item/ }));
  const amount = () => sheet.getByRole('textbox', { name: 'Amount' });
  const keypad = () => screen.queryByRole('group', { name: 'Keypad' });
  const press = async (...keys: string[]) => {
    for (const name of keys) {
      await user.click(within(keypad()!).getByRole('button', { name }));
    }
  };
  await waitFor(() => expect(keypad()).toBeTruthy());
  return { user, sheet, amount, keypad, press };
}

const added = (server: FakeServer) =>
  waitFor(() => {
    const found = server.splits.get('trip')!.items.find((i) => i.name === 'Snacks');
    expect(found).toBeTruthy();
    return found!;
  });

describe('the keypad for amounts on a phone', () => {
  test('types a sum, shows what it comes to, and Done goes on to what it was for', async () => {
    const server = fakeServer(trip());
    const { user, sheet, amount, keypad, press } = await addItem(server);
    // The phone's own keyboard stays away, and the keypad is where Add item goes
    expect(amount().getAttribute('inputmode')).toBe('none');
    expect(sheet.queryByRole('button', { name: 'Add item' })).toBeNull();

    await press('1', '2', 'Point', '5', 'Multiply', '4');
    expect(amount()).toHaveProperty('value', '12.5×4');
    expect(sheet.getByText('= 50.00')).toBeTruthy();
    expect(sheet.getByText('2 of 2 people, RM 25.00 each')).toBeTruthy();
    // An operator waiting for its number keeps what it comes to so far
    await press('Plus');
    expect(sheet.getByText('2 of 2 people, RM 25.00 each')).toBeTruthy();

    await press('Done');
    expect(keypad()).toBeNull();
    expect(amount()).toHaveProperty('value', '50');
    expect(document.activeElement).toBe(sheet.getByRole('textbox', { name: 'What it was for' }));

    await user.keyboard('Snacks');
    await user.click(sheet.getByRole('button', { name: 'Add item' }));
    expect(await added(server)).toMatchObject({ cost: 50, original: null });
  });

  test('takes the last figure off, clears, and works a sum out with equals', async () => {
    const { amount, press } = await addItem(fakeServer(trip()));
    await press('9', '00', 'Delete');
    expect(amount()).toHaveProperty('value', '90');
    await press('Divide', '4', 'Equals');
    expect(amount()).toHaveProperty('value', '22.5');
    await press('Clear');
    expect(amount()).toHaveProperty('value', '');
  });

  test('offers the currencies the split has used', async () => {
    const server = fakeServer(trip());
    const { user, sheet, press } = await addItem(server);
    const tabs = within(sheet.getByRole('radiogroup', { name: /^Currencies used/ }));
    expect(tabs.getAllByRole('radio').map((t) => t.textContent)).toEqual(['MYR', 'CNY']);
    await user.click(tabs.getByRole('radio', { name: 'CNY' }));
    await press('3', '0', 'Done');
    await user.keyboard('Snacks');
    await user.click(sheet.getByRole('button', { name: 'Add item' }));
    expect((await added(server)).original).toMatchObject({ currency: 'CNY', amount: 30 });
  });

  test('Back puts the keypad away first, and then asks about what was entered', async () => {
    const { sheet, amount, keypad, press } = await addItem(fakeServer(trip()));
    await press('5', 'Plus', '5');
    window.history.back();
    await waitFor(() => expect(keypad()).toBeNull());
    expect(amount()).toHaveProperty('value', '10');
    expect(screen.queryByText('Discard this item?')).toBeNull();
    expect(sheet.getByRole('button', { name: 'Add item' })).toBeTruthy();

    window.history.back();
    expect(await screen.findByText('Discard this item?')).toBeTruthy();
  });

  test("types someone's exact amount, sums included", async () => {
    const server = fakeServer(trip());
    const { user, sheet, press } = await addItem(server);
    await press('3', '0', 'Done');
    await user.keyboard('Snacks');
    await user.click(sheet.getByText('Exact'));
    await user.click(sheet.getByRole('textbox', { name: "Ryan's amount" }));
    await press('1', '2', 'Plus', '8');
    expect(sheet.getByText('RM 10.00 left of RM 30.00')).toBeTruthy();
    // Going on to someone else works it out
    await user.click(sheet.getByRole('textbox', { name: "Ann's amount" }));
    expect(sheet.getByRole('textbox', { name: "Ryan's amount" })).toHaveProperty('value', '20');
    await press('1', '0', 'Done');
    expect(sheet.getByText('All of RM 30.00 assigned')).toBeTruthy();
    await user.click(sheet.getByRole('button', { name: 'Add item' }));
    expect(await added(server)).toMatchObject({
      cost: 30,
      splitMode: 'exact',
      exact: { me: 20, ann: 10 },
    });
  });
});

describe('recording a payment on a phone', () => {
  test('types the amount on the keypad, sums included, in a currency the split has used', async () => {
    const server = fakeServer(trip());
    server.rates.set('CNYMYR', 0.5);
    renderApp(server, '/?s=trip&payments', { size: 'phone' });
    const user = userEvent.setup();
    const record = await screen.findByRole('button', { name: 'Record payment' });
    await waitFor(() => expect(record).toHaveProperty('disabled', false));
    await user.click(record);
    const sheet = within(await screen.findByRole('dialog', { name: 'Record payment' }));
    const keypad = within(await screen.findByRole('group', { name: 'Keypad' }));
    for (const name of ['2', '0', 'Plus', '5', 'Multiply', '4']) {
      await user.click(keypad.getByRole('button', { name }));
    }
    expect(sheet.getByText('= 40.00')).toBeTruthy();
    await user.click(keypad.getByRole('radio', { name: 'CNY' }));
    await user.click(keypad.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('group', { name: 'Keypad' })).toBeNull();
    expect(sheet.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '40');
    expect(await sheet.findByText(/RM\s?20\.00/)).toBeTruthy();

    await user.click(sheet.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(server.splits.get('trip')!.payments).toHaveLength(1));
    expect(server.splits.get('trip')!.payments[0].original).toMatchObject({
      currency: 'CNY',
      amount: 40,
    });
  });

  test('Mark as paid comes with its amount, ready to record without the keypad', async () => {
    const server = fakeServer(trip());
    renderApp(server, '/?s=trip', { size: 'phone' });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: 'Settle up' }));
    await user.click(await screen.findByRole('button', { name: 'Mark as paid' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Record payment' }));
    expect(sheet.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '46.00');
    expect(screen.queryByRole('group', { name: 'Keypad' })).toBeNull();
    await user.click(sheet.getByRole('button', { name: 'Record payment' }));
    await waitFor(() =>
      expect(server.splits.get('trip')!.payments).toMatchObject([{ amount: 46 }]),
    );
  });
});

test('a computer types amounts on its own keyboard', async () => {
  renderApp(fakeServer(trip()), '/?s=trip');
  const user = userEvent.setup();
  await screen.findByText('Dinner');
  await user.click(screen.getByRole('button', { name: /^Add item$/ }));
  const form = within(await screen.findByRole('dialog', { name: 'Add item' }));
  await user.click(form.getByRole('textbox', { name: 'Amount' }));
  expect(screen.queryByRole('group', { name: 'Keypad' })).toBeNull();
  expect(form.getByRole('button', { name: 'Add item' })).toBeTruthy();
});
