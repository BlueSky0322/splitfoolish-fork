import { ArrowRight } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import type { Person } from '@shared/types';
import { formatMoney } from '../../../utils/money';
import PersonAvatar, { PersonName } from '../PersonAvatar';
import classes from './Balances.module.css';

interface TransferRowProps {
  from: Person;
  to: Person;
  amountCents: number;
  currency: string;
  /** lg for Settle up on phones, xl for the share image */
  size?: 'md' | 'lg' | 'xl';
  /** Reads "You pay …" */
  fromMe?: boolean;
  /** What `from` owed, which you took on: reads "You cover …" */
  covered?: boolean;
  /** A line under it, e.g. how to pay */
  payLine?: ReactNode;
  /** What to do about it, such as marking it paid: buttons of equal width, side by side */
  actions?: ReactNode;
}

// "Chen pays Ben RM 102.50", used in the balance panel, Settle up and the share image: who
// pays whom and the amount on one line (the names under the avatars in the image, which is
// read from afar), and what to do about it under them
const TransferRow = ({
  from,
  to,
  amountCents,
  currency,
  size = 'md',
  fromMe = false,
  covered = false,
  payLine,
  actions,
}: TransferRowProps) => {
  const avatar = { md: 24, lg: 24, xl: 52 }[size];
  const names = (
    <span
      className={classes.transferText}
      title={fromMe ? `You pay ${to.name}` : `${from.name} pays ${to.name}`}
    >
      {fromMe ? (
        <span className={classes.transferPays}>You pay </span>
      ) : (
        <>
          <span className={classes.transferName}>
            <PersonName person={from} />
          </span>
          <span className={classes.transferPays}> pays </span>
        </>
      )}
      <span className={classes.transferName}>
        <PersonName person={to} />
      </span>
    </span>
  );
  return (
    <div
      className={classes.transfer}
      data-size={size}
      data-covered={covered || undefined}
    >
      <div className={classes.transferTop}>
        <span className={classes.transferPair}>
          <PersonAvatar
            person={from}
            size={avatar}
          />
          {!covered && (
            <>
              <ArrowRight
                size={size === 'xl' ? 28 : 12}
                className={classes.transferArrow}
              />
              <PersonAvatar
                person={to}
                size={avatar}
              />
            </>
          )}
        </span>
        {covered ? (
          <span className={classes.transferText}>
            <span className={classes.transferPays}>You cover </span>
            <span className={classes.transferName}>
              <PersonName person={from} />
            </span>
          </span>
        ) : (
          size !== 'xl' && names
        )}
        <span className={classes.transferAmount}>{formatMoney(amountCents, currency)}</span>
      </div>
      {size === 'xl' && names}
      {payLine != null && <div className={classes.payLine}>{payLine}</div>}
      {actions != null && <div className={classes.transferActions}>{actions}</div>}
    </div>
  );
};

export default TransferRow;
