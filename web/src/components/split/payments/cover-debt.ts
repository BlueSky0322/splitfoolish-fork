import type { Person } from '@shared/types';
import type { SplitActions } from '../../../split/actions';
import { newId } from '../../../utils/id';
import { formatMoney } from '../../../utils/money';
import { showUndo } from '../../common/undo-toast';

/**
 * Takes on what someone owes: they owe that much less and you that much more, at once,
 * with Undo. It's listed with the payments, where it can be taken back later. What they
 * come to owe after it is their own again.
 */
export function coverDebt(
  actions: SplitActions,
  person: Person,
  me: Person,
  amountCents: number,
  currency: string,
) {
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
