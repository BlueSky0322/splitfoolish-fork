import type { UnstyledButtonProps } from '@mantine/core';
import { ActionIcon, UnstyledButton } from '@mantine/core';
import type { ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CaretDown,
  CaretRight,
  Note,
  Paperclip,
  PencilSimple,
  Plus,
  Receipt,
  Trash,
} from '@phosphor-icons/react';
import type { SplitItem } from '../../../split/state';
import type { Person } from '@shared/types';
import { useSplitState } from '../../../split/SplitStateContext';
import { useSplitPage } from '../SplitPageContext';
import { categoryIcon } from '../../../split/categories';
import type { ItemGroup, SortDir, SortKey } from '../../../split/grouping';
import { currencySymbol, formatAmount, formatMoney } from '../../../utils/money';
import type { RowSelection } from './useItemSelection';
import { useLongPress } from '../../../hooks/useLongPress';
import { RowCheck } from './ItemSelection';
import PersonAvatar, { PersonName, PersonNames } from '../PersonAvatar';
import { ForWhom, PaidBy } from './PaidBy';
import { onlyFor } from './only-for';
import classes from './ItemViews.module.css';
import { toCents } from '@shared/rates';
import { plural, shortLink } from '../../../utils/text';
import { isMapsLink, withoutMapsLinks } from '@shared/links';
import LinkedText from '../../ui/LinkedText';
import { MapsLinkName, MapsLinkNames } from '../../common/MapsLinks';

interface ItemViewProps {
  groups: ItemGroup[];
  /** Hide group headers when there's only the one "all items" group */
  grouped: boolean;
  mobile: boolean;
  onEdit: (item: SplitItem) => void;
  onDelete: (item: SplitItem) => void;
  /** Receipt photos per item id */
  photoCounts: Map<string, number>;
  /** Picking several items at once; absent where items can't be picked */
  selection?: RowSelection;
  /** Grouped by day: adds an item to that day, from its heading */
  onAddToDay?: (day: number) => void;
  /** Whether a group is folded into one card */
  isCollapsed: (key: string) => boolean;
  /** Folds a group, or opens it; absent while a search shows all it finds */
  onCollapse?: (key: string, on: boolean) => void;
}

/**
 * A group's name in its heading, which stays at the top while its items scroll past.
 * Pressing anywhere on the heading folds the group, or opens it in the table.
 */
function GroupToggle({
  group,
  className,
  collapsed,
  onCollapse,
}: {
  group: ItemGroup;
  className: string;
  collapsed: boolean;
} & Pick<ItemViewProps, 'onCollapse'>) {
  if (onCollapse == null) return <span className={className}>{group.label}</span>;
  return (
    <UnstyledButton
      className={`${classes.groupToggle} ${className}`}
      aria-expanded={!collapsed}
      onClick={(e) => {
        const section = e.currentTarget.closest<HTMLElement>('[data-group]');
        onCollapse(group.key, !collapsed);
        // Folded from partway down: its card comes to where its heading was, rather than
        // leaving the page somewhere in the days after it
        requestAnimationFrame(() => {
          if (section == null) return;
          const stuck = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
          if (section.getBoundingClientRect().top < stuck) {
            section.scrollIntoView({ block: 'start' });
          }
        });
      }}
    >
      {collapsed ? (
        <CaretRight
          size={12}
          weight="bold"
        />
      ) : (
        <CaretDown
          size={12}
          weight="bold"
        />
      )}
      {group.label}
    </UnstyledButton>
  );
}

/** A whole group as one card: how many items and which, your share, and the total */
function CollapsedGroup({
  group,
  mobile,
  onOpen,
}: {
  group: ItemGroup;
  mobile: boolean;
  onOpen: () => void;
}) {
  const { currency } = useSplitPage();
  const myShare = useMyShare();
  const shares = group.items.map(myShare).filter((s) => s != null);
  const mine = shares.length > 0 ? shares.reduce((sum, s) => sum + s, 0) : null;
  return (
    <UnstyledButton
      className={classes.collapsed}
      aria-expanded={false}
      onClick={onOpen}
    >
      <CaretRight
        size={14}
        weight="bold"
        className={classes.collapsedCaret}
      />
      <span className={classes.collapsedText}>
        <span className={classes.itemName}>{group.label}</span>
        <span className={classes.collapsedItems}>
          {plural(group.items.length, 'item')}
          {mobile && mine != null && `, yours ${formatAmount(mine, currency)}`}
          {' · '}
          {group.items.map((i) => i.name).join(', ')}
        </span>
      </span>
      {!mobile && mine != null && (
        <span className={classes.itemShare}>Your share {formatMoney(mine, currency)}</span>
      )}
      <span className={classes.itemAmount}>{formatMoney(group.subtotalCents, currency)}</span>
    </UnstyledButton>
  );
}

/** On a day's heading: adds an item to that day. Computers widen it to say so on hover. */
function AddToDay({
  group,
  mobile,
  onAdd,
}: {
  group: ItemGroup;
  mobile: boolean;
  onAdd?: (day: number) => void;
}) {
  if (onAdd == null || group.day == null) return null;
  const day = group.day;
  return (
    <UnstyledButton
      className={classes.addToDay}
      onClick={() => onAdd(day)}
      aria-label={`Add to ${group.label}`}
    >
      {!mobile && <span className={classes.addToDayText}>Add to {group.label}</span>}
      <span className={classes.addToDayIcon}>
        <Plus size={mobile ? 18 : 14} />
      </span>
    </UnstyledButton>
  );
}

/**
 * An item's tap target: opens it, or while selecting picks it. A long press with a
 * finger starts selecting.
 */
function ItemButton({
  id,
  selection,
  onOpen,
  children,
  ...props
}: UnstyledButtonProps & {
  id: string;
  selection?: RowSelection;
  onOpen: () => void;
  children: ReactNode;
  role?: string;
}) {
  const { consumeClick, ...press } = useLongPress(() => selection?.toggle(id));
  return (
    <UnstyledButton
      {...props}
      {...(selection ? press : {})}
      onClick={(e) => {
        if (consumeClick()) return;
        if (selection?.active) selection.toggle(id, e.shiftKey);
        else onOpen();
      }}
    >
      {children}
    </UnstyledButton>
  );
}

/** The tick in a row, while picking items */
function CheckSlot({ item, selection }: { item: SplitItem; selection?: RowSelection }) {
  if (selection == null || !selection.active) return null;
  return (
    <span
      className={classes.checkSlot}
      data-active={selection.active || undefined}
    >
      <RowCheck
        id={item.id}
        name={item.name}
        selection={selection}
      />
    </span>
  );
}

function PhotoBadge({ count }: { count?: number }) {
  if (!count) return null;
  return (
    <span
      className={classes.photoBadge}
      title={plural(count, 'photo')}
    >
      <Paperclip size={12} />
      {count > 1 && count}
    </span>
  );
}

/** Shown when an item has notes; hovering shows them */
function NotesBadge({ notes }: { notes?: string | null }) {
  if (!notes) return null;
  return (
    <span
      className={classes.photoBadge}
      title={notes}
      aria-label="Has notes"
    >
      <Note size={12} />
    </span>
  );
}

const MODE_LABELS = { equal: 'Equal', shares: 'Shares', exact: 'Exact' } as const;

/** What an item in another currency came to as paid, under its converted amount */
function OriginalAmount({ item }: { item: SplitItem }) {
  if (item.original == null) return null;
  return (
    <span className={classes.originalAmount}>
      {formatMoney(toCents(item.original.amount), item.original.currency)}
    </span>
  );
}

const who = (item: SplitItem, people: Person[]) =>
  item.participants.length === people.length && people.length > 1 ? (
    'everyone'
  ) : (
    <PersonNames people={item.participants} />
  );

/** Your part of an item; null when you're not on it, so no "yours 0.00" is shown */
function useMyShare() {
  const { totals, me } = useSplitPage();
  return (item: SplitItem) =>
    me == null || !item.participants.some((p) => p.id === me.id)
      ? null
      : totals.sharesByItem.get(item.id)?.get(me.id) ?? 0;
}

function RowActions({
  item,
  onEdit,
  onDelete,
}: { item: SplitItem } & Pick<ItemViewProps, 'onEdit' | 'onDelete'>) {
  return (
    <div className={classes.rowActions}>
      <ActionIcon
        variant="subtle"
        color="gray"
        size={28}
        aria-label={`Edit ${item.name}`}
        onClick={(e) => {
          e.stopPropagation();
          onEdit(item);
        }}
      >
        <PencilSimple size={16} />
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        color="gray"
        size={28}
        aria-label={`Delete ${item.name}`}
        onClick={(e) => {
          e.stopPropagation();
          onDelete(item);
        }}
      >
        <Trash size={16} />
      </ActionIcon>
    </div>
  );
}

export function ItemCards({
  photoCounts,
  groups,
  grouped,
  mobile,
  onEdit,
  onDelete,
  selection,
  onAddToDay,
  isCollapsed,
  onCollapse,
}: ItemViewProps) {
  const { currency } = useSplitPage();
  // Hidden while picking items, when a tap on the page picks rather than adds
  const onAdd = selection?.active ? undefined : onAddToDay;
  const { people } = useSplitState().state;
  const myShare = useMyShare();
  return (
    <div
      // On phones the items take the phone's styles (ItemViews.module.css)
      className={`${classes.groups} ${mobile ? classes.mobile : ''}`}
      data-selecting={selection?.active || undefined}
    >
      {groups.map((group) => (
        <section
          key={group.key}
          className={classes.group}
          data-group
          data-collapsed={isCollapsed(group.key) || undefined}
        >
          {isCollapsed(group.key) && (
            <CollapsedGroup
              group={group}
              mobile={mobile}
              onOpen={() => onCollapse?.(group.key, false)}
            />
          )}
          {grouped && !isCollapsed(group.key) && (
            <div className={classes.groupHeader}>
              <GroupToggle
                group={group}
                className={classes.groupLabel}
                collapsed={false}
                onCollapse={onCollapse}
              />
              <span className={classes.groupTotal}>
                {formatMoney(group.subtotalCents, currency)}
              </span>
              <AddToDay
                group={group}
                mobile={mobile}
                onAdd={onAdd}
              />
            </div>
          )}
          {!isCollapsed(group.key) && (
            <div
              className={classes.itemCard}
              role="list"
            >
              {group.items.map((item) => {
                const share = myShare(item);
                const Icon = categoryIcon(item.category);
                // Its Maps links show as places under the notes, so those ending a line go
                // from them
                const notes = item.notes ? withoutMapsLinks(item.notes) : '';
                return (
                  <div
                    key={item.id}
                    className={classes.itemRow}
                    role="listitem"
                    data-selected={selection?.selected.has(item.id) || undefined}
                  >
                    <CheckSlot
                      item={item}
                      selection={selection}
                    />
                    {mobile ? (
                      // Phones: every item gets a tile, its category's icon or a receipt
                      <span className={classes.iconTile}>
                        {Icon ? <Icon size={18} /> : <Receipt size={18} />}
                      </span>
                    ) : (
                      Icon && (
                        <Icon
                          size={18}
                          className={classes.categoryIcon}
                        />
                      )
                    )}
                    <div className={classes.itemText}>
                      {/* The whole row opens the item (the name's button reaches over it);
                        edit, delete and the links in the notes sit above it */}
                      <ItemButton
                        id={item.id}
                        selection={selection}
                        className={classes.stretched}
                        onOpen={() => onEdit(item)}
                      >
                        <div className={classes.itemName}>
                          {item.name}
                          <PhotoBadge count={photoCounts.get(item.id)} />
                        </div>
                      </ItemButton>
                      {notes && (
                        // One line of the notes, its line breaks run together, each link
                        // short and opening; a Maps link left in a sentence by its name
                        <div className={classes.itemNotes}>
                          <LinkedText
                            text={notes.replace(/\s*\n+\s*/g, ' · ')}
                            renderLink={(href) =>
                              isMapsLink(href) ? (
                                <MapsLinkName
                                  url={href}
                                  className={classes.noteLink}
                                  plain
                                />
                              ) : (
                                <a
                                  className={classes.noteLink}
                                  href={href}
                                  title={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  {shortLink(href)}
                                </a>
                              )
                            }
                          />
                        </div>
                      )}
                      {/* The places its notes link to, on a line of their own */}
                      <MapsLinkNames
                        notes={item.notes ?? ''}
                        shown={notes}
                        className={classes.itemPlaces}
                        linkClassName={classes.notePlace}
                      />
                      <div className={classes.itemMeta}>
                        <PaidBy item={item} />
                        {mobile
                          ? share != null && `, yours ${formatAmount(share, currency)}`
                          : !onlyFor(item) && (
                              <>
                                {` · ${MODE_LABELS[item.splitMode]} between `}
                                {who(item, people)}
                              </>
                            )}
                      </div>
                    </div>
                    {!mobile && share != null && (
                      <span className={classes.itemShare}>
                        Your share {formatMoney(share, currency)}
                      </span>
                    )}
                    <span className={classes.itemAmount}>
                      {/* Phones leave the split's own symbol off, as the day total carries it */}
                      {mobile
                        ? formatAmount(toCents(item.cost), currency)
                        : formatMoney(toCents(item.cost), currency)}
                      <OriginalAmount item={item} />
                    </span>
                    {!mobile && !selection?.active && (
                      <RowActions
                        item={item}
                        onEdit={onEdit}
                        onDelete={onDelete}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

interface ItemTableProps extends ItemViewProps {
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
  totalCents: number;
}

function SortHeader({
  label,
  column,
  sortKey,
  sortDir,
  onSort,
  align,
}: {
  label: string;
  column: SortKey;
  align?: 'right';
} & Pick<ItemTableProps, 'sortKey' | 'sortDir' | 'onSort'>) {
  const active = sortKey === column;
  return (
    <UnstyledButton
      className={`${classes.sortButton} ${align === 'right' ? classes.right : ''}`}
      data-active={active || undefined}
      onClick={() => onSort(column)}
      aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      {label}
      {active &&
        (sortDir === 'asc' ? (
          <ArrowUp
            size={12}
            weight="bold"
          />
        ) : (
          <ArrowDown
            size={12}
            weight="bold"
          />
        ))}
    </UnstyledButton>
  );
}

export function ItemTable({
  photoCounts,
  groups,
  grouped,
  mobile,
  onEdit,
  onDelete,
  sortKey,
  sortDir,
  onSort,
  totalCents,
  selection,
  onAddToDay,
  isCollapsed,
  onCollapse,
}: ItemTableProps) {
  const { totals, me, currency } = useSplitPage();
  const onAdd = selection?.active ? undefined : onAddToDay;
  const { people } = useSplitState().state;
  const myShare = useMyShare();
  const sort = { sortKey, sortDir, onSort };

  return (
    <div
      className={`${classes.table} ${mobile ? classes.mobile : ''}`}
      role="table"
      data-selecting={selection?.active || undefined}
    >
      <div
        className={classes.tableHead}
        role="row"
      >
        <SortHeader
          label="Item"
          column="name"
          {...sort}
        />
        {mobile ? (
          <>
            <span className={classes.right}>Yours</span>
            <span className={classes.right}>{currencySymbol(currency)}</span>
          </>
        ) : (
          <>
            <SortHeader
              label="Paid by"
              column="payer"
              {...sort}
            />
            <span>Split</span>
            <span className={classes.right}>Your share</span>
            <SortHeader
              label="Amount"
              column="amount"
              align="right"
              {...sort}
            />
          </>
        )}
      </div>

      {groups.map((group) => (
        <div
          key={group.key}
          role="rowgroup"
          data-group
        >
          {grouped && (
            <div className={classes.tableGroup}>
              <GroupToggle
                group={group}
                className={classes.tableGroupLabel}
                collapsed={isCollapsed(group.key)}
                onCollapse={onCollapse}
              />
              <span className={classes.tableGroupCount}>{plural(group.items.length, 'item')}</span>
              <span className={classes.tableGroupTotal}>
                {formatMoney(group.subtotalCents, currency)}
              </span>
              <AddToDay
                group={group}
                mobile={mobile}
                onAdd={onAdd}
              />
            </div>
          )}
          {!isCollapsed(group.key) &&
            group.items.map((item) => {
              const share = myShare(item);
              const shareText = share == null ? '' : formatMoney(share, currency);
              if (mobile) {
                return (
                  <ItemButton
                    key={item.id}
                    id={item.id}
                    selection={selection}
                    className={classes.tableRow}
                    role="row"
                    data-selected={selection?.selected.has(item.id) || undefined}
                    onOpen={() => onEdit(item)}
                  >
                    <span className={classes.payerCell}>
                      <CheckSlot
                        item={item}
                        selection={selection}
                      />
                      <PersonAvatar
                        person={item.payer}
                        size={26}
                      />
                      <span className="min-w-0">
                        <span className={`${classes.cellEllipsis} block text-[14px]`}>
                          {item.name}
                        </span>
                        <span className={`${classes.cellEllipsis} block text-[11px] sf-muted`}>
                          {onlyFor(item) ? (
                            <ForWhom item={item} />
                          ) : (
                            <>
                              {MODE_LABELS[item.splitMode]} · {who(item, people)}
                            </>
                          )}
                        </span>
                      </span>
                    </span>
                    <span className={`${classes.num} sf-muted text-[13px]`}>
                      {share == null ? '' : (share / 100).toFixed(2)}
                    </span>
                    <span className={classes.num}>
                      {item.cost.toFixed(2)}
                      <OriginalAmount item={item} />
                    </span>
                  </ItemButton>
                );
              }
              return (
                <div
                  key={item.id}
                  className={classes.tableRow}
                  role="row"
                  data-selected={selection?.selected.has(item.id) || undefined}
                  onClick={(e) => selection?.active && selection.toggle(item.id, e.shiftKey)}
                  onDoubleClick={() => !selection?.active && onEdit(item)}
                >
                  <span className={classes.nameCell}>
                    <CheckSlot
                      item={item}
                      selection={selection}
                    />
                    <span className={classes.cellEllipsis}>
                      {/* The name opens the item, like double-clicking the row */}
                      <UnstyledButton
                        className={classes.nameLink}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (selection?.active) selection.toggle(item.id, e.shiftKey);
                          else onEdit(item);
                        }}
                      >
                        {item.name}
                      </UnstyledButton>
                      <PhotoBadge count={photoCounts.get(item.id)} />
                      <NotesBadge notes={item.notes} />
                    </span>
                  </span>
                  <span className={classes.payerCell}>
                    <PersonAvatar
                      person={item.payer}
                      size={22}
                    />
                    <span className={classes.cellEllipsis}>
                      <PersonName person={item.payer} />
                    </span>
                  </span>
                  <span className={classes.cellEllipsis}>
                    {onlyFor(item) ? (
                      <ForWhom item={item} />
                    ) : (
                      <>
                        <span className={classes.modePill}>{MODE_LABELS[item.splitMode]}</span>
                        {who(item, people)}
                      </>
                    )}
                  </span>
                  <span className={`${classes.num} sf-muted`}>{shareText}</span>
                  <span className={classes.num}>
                    {formatMoney(toCents(item.cost), currency)}
                    <OriginalAmount item={item} />
                  </span>
                  {!selection?.active && (
                    <RowActions
                      item={item}
                      onEdit={onEdit}
                      onDelete={onDelete}
                    />
                  )}
                </div>
              );
            })}
        </div>
      ))}

      <div
        className={classes.tableFoot}
        role="row"
      >
        <span>Total</span>
        {mobile ? (
          <>
            <span className={classes.num}>
              {me ? ((totals.balances.get(me.id)?.shareCents ?? 0) / 100).toFixed(2) : ''}
            </span>
            <span className={classes.num}>{(totalCents / 100).toFixed(2)}</span>
          </>
        ) : (
          <>
            <span />
            <span />
            <span className={`${classes.num} sf-muted`}>
              {me ? formatMoney(totals.balances.get(me.id)?.shareCents ?? 0, currency) : ''}
            </span>
            <span className={classes.num}>{formatMoney(totalCents, currency)}</span>
          </>
        )}
      </div>
    </div>
  );
}
