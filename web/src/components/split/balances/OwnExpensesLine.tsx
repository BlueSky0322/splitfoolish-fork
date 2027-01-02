import { toCents } from '@shared/rates';
import { formatMoney } from '../../../utils/money';
import { plural } from '../../../utils/text';
import { useSplitPage } from '../SplitPageContext';
import page from '../Split.module.css';
import classes from './OwnExpensesLine.module.css';

/**
 * "5 own expenses, RM 233.33  Hide", over the spending chart: how many items people paid
 * for only themselves, and leaving them out of it and the items (as the items' filter
 * does), or counting them again. Nothing when there are none.
 */
const OwnExpensesLine = () => {
  const { own, currency } = useSplitPage();
  const { items } = own;
  if (items.length === 0) return null;
  const cents = items.reduce((sum, i) => sum + toCents(i.cost), 0);
  return (
    <div className={classes.line}>
      <span title="Paid by someone for only themselves, so nobody owes anything for them">
        {plural(items.length, 'own expense')}
        {own.hidden ? ' hidden' : ''}, {formatMoney(cents, currency)}
      </span>
      <button
        type="button"
        className={page.linkButton}
        aria-label={own.hidden ? 'Show own expenses' : 'Hide own expenses'}
        onClick={own.toggle}
      >
        {own.hidden ? 'Show' : 'Hide'}
      </button>
    </div>
  );
};

export default OwnExpensesLine;
