import { toCents } from '@shared/rates';
import type { Transfer } from '@shared/settle';
import type { Person } from '@shared/types';
import type { SplitActions } from '../../../split/actions';
import type { SplitPayment } from '../../../split/state';
import { newId } from '../../../utils/id';
import { formatMoney } from '../../../utils/money';
import { showUndo } from '../../common/undo-toast';

// Paying for someone in Who pays who: a toggle, on while you cover what they owed

const isCovered = (p: SplitPayment, person: Person, me: Person) =>
  p.covered === true && p.from.id === person.id && p.to.id === me.id;

/** Who you're paying for, and how much in all, in the order you took them on */
export function coveredBy(payments: SplitPayment[], me: Person) {
  const people = new Map<string, { person: Person; amountCents: number }>();
  for (const p of payments) {
    if (!isCovered(p, p.from, me)) continue;
    const before = people.get(p.from.id)?.amountCents ?? 0;
    people.set(p.from.id, { person: p.from, amountCents: before + toCents(p.amount) });
  }
  return [...people.values()];
}

/**
 * Takes on all that someone owes, so they owe nothing and you that much more, at once,
 * with Undo. That includes any they owe you: transfers only say who settles with whom, so
 * it would show up as owed to someone else. What they come to owe after is their own.
 */
export function coverDebts(
  actions: SplitActions,
  transfers: Transfer[],
  person: Person,
  me: Person,
  currency: string,
) {
  const amountCents = transfers
    .filter((t) => t.fromId === person.id)
    .reduce((sum, t) => sum + t.amountCents, 0);
  const id = newId();
  const added = actions.addPayment(
    {
      fromId: person.id,
      toId: me.id,
      amount: amountCents / 100,
      itemId: null,
      notes: null,
      createdAt: Date.now(),
      original: null,
      covered: true,
    },
    { id },
  );
  if (!added) return;
  showUndo(`You're paying ${formatMoney(amountCents, currency)} for ${person.name}`, () =>
    actions.removePayment(id),
  );
}

/** Gives back all you took on for someone, so they owe it again */
export function stopCovering(
  actions: SplitActions,
  payments: SplitPayment[],
  person: Person,
  me: Person,
) {
  for (const p of payments) if (isCovered(p, person, me)) actions.removePayment(p.id);
}
