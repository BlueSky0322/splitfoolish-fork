import { ActionIcon, Button, Menu, Title, Tooltip, UnstyledButton } from '@mantine/core';
import {
  ArrowsLeftRight,
  CaretDown,
  CheckSquare,
  DotsThreeOutline,
  Plus,
  ShareNetwork,
  SortAscending,
  SortDescending,
  StackSimple,
} from '@phosphor-icons/react';
import { useHotkeys } from '@mantine/hooks';
import { useState } from 'react';
import { GROUP_LABELS, type SortDir, type SortKey } from '../../../split/grouping';
import { useSplitState } from '../../../split/SplitStateContext';
import { currencySymbol } from '../../../utils/money';
import ErrorBoundary from '../../ui/ErrorBoundary';
import Key from '../../ui/Key';
import { CollapseAllButton } from '../items/CollapseAllButton';
import { SearchButton, SearchField } from '../items/ItemSearch';
import { DesktopSelectionBar } from '../items/ItemSelection';
import SplitAvatar from '../../common/SplitAvatar';
import { useSplitPage } from '../SplitPageContext';
import { otherCurrencyCount } from '../../../split/derive';
import {
  AvatarStack,
  SaveStatus,
  type SelectionUi,
  type SplitPageParts,
  SplitMoreMenu,
  SplitNotices,
} from './SplitPageParts';
import { GROUP_ORDER, useItemViewPrefs } from '../items/useItemViewPrefs';
import Skeleton from '../../ui/Skeleton';
import { TitleSkeleton, ToolbarSkeleton } from './SplitSkeletons';
import classes from '../Split.module.css';
import { isReceipt } from '../../../split/photo-days';
import { PersonNames } from '../PersonAvatar';
import { canChangePeople } from '@shared/rules';
import DesktopPhotos from '../photos/DesktopPhotos';

const SORT_LABELS: Record<SortKey, string> = {
  date: 'Date',
  amount: 'Amount',
  name: 'Item',
  payer: 'Paid by',
};

/** Each way round, as it reads for that sort: "Newest first", "A to Z" */
const DIRECTION_LABELS: Record<SortKey, Record<SortDir, string>> = {
  date: { desc: 'Newest first', asc: 'Oldest first' },
  amount: { desc: 'Largest first', asc: 'Smallest first' },
  name: { asc: 'A to Z', desc: 'Z to A' },
  payer: { asc: 'A to Z', desc: 'Z to A' },
};

type DesktopTab = 'items' | 'photos';

/** Add item keeps the same room, so the buttons beside it stay put */
const MAIN_BUTTON_WIDTH = 136;

/** Whether a key was pressed in a dialog, where the page's keys rest */
const inDialog = (e: KeyboardEvent) =>
  (e.target as HTMLElement | null)?.closest?.('[role="dialog"]') != null;

/** The split page on a computer: the items, with the balances alongside, or its photos */
const DesktopSplitLayout = ({
  parts,
  selection,
}: {
  parts: SplitPageParts;
  selection: SelectionUi;
}) => {
  const { splitId, myEmail, meta, status, currency, pictureVersion, openDialog } = useSplitPage();
  const { state } = useSplitState();
  const { prefs, setPref, sortBy } = useItemViewPrefs();
  const loaded = meta != null;
  const loading = !loaded && status === 'loading';
  const hasPeople = state.people.length > 0;
  const otherCurrencies = otherCurrencyCount(state.items);
  const [tab, setTab] = useState<DesktopTab>('items');
  const photoCount = meta?.attachments.filter(isReceipt).length ?? 0;
  const onItems = tab === 'items';
  const canAdd = loaded && hasPeople;
  const canShare = loaded && myEmail != null;
  const showTab = (next: DesktopTab) => {
    if (next !== tab && selection.active) selection.clear();
    setTab(next);
  };

  // The split's keys (the shortcuts dialog lists them; fields and dialogs don't take them)
  const page = (run: () => void) => (e: KeyboardEvent) => {
    if (!inDialog(e)) run();
  };
  const picking = onItems && selection.active;
  useHotkeys([
    ['n', page(() => canAdd && openDialog({ kind: 'add' }))],
    ['/', page(() => onItems && state.items.length > 0 && parts.search.start())],
    ['c', page(() => onItems && parts.collapseAll?.run())],
    ['i', page(() => loaded && showTab('items'))],
    ['p', page(() => loaded && showTab('photos'))],
    ['s', page(() => canShare && openDialog({ kind: 'members' }))],
    [
      'x',
      page(() => {
        if (!onItems || state.items.length === 0) return;
        if (selection.active) selection.clear();
        else selection.start();
      }),
    ],
    [
      'mod+a',
      (e) => {
        // Elsewhere, Ctrl A selects the page's text as usual
        if (!picking || inDialog(e)) return;
        e.preventDefault();
        selection.bar.onSelectAll();
      },
      { preventDefault: false },
    ],
    ['d', page(() => picking && selection.bar.count > 0 && selection.bar.onMove())],
  ]);

  return (
    <>
      <div
        className={classes.desktop}
        data-wide={!onItems || undefined}
      >
        {/* Across the page on both tabs, so switching tabs only changes what's below */}
        <div className={classes.head}>
          <div className={classes.titleRow}>
            <div className={classes.titleBlock}>
              <div className={classes.title}>
                {meta && (
                  <SplitAvatar
                    splitId={splitId}
                    name={meta.name}
                    pictureVersion={pictureVersion}
                    size={40}
                    preview
                  />
                )}
                {loading ? (
                  <TitleSkeleton size={40} />
                ) : (
                  <Title order={2}>{meta?.name ?? ' '}</Title>
                )}
                {meta && (
                  <span className="sf-tag">
                    {currency} · {currencySymbol(currency)}
                  </span>
                )}
                {otherCurrencies > 0 && (
                  <Tooltip label="Currencies">
                    <UnstyledButton
                      className={classes.currenciesTag}
                      onClick={() => openDialog({ kind: 'currencies' })}
                      aria-label={`${otherCurrencies} other currencies`}
                    >
                      <ArrowsLeftRight size={12} />+{otherCurrencies}
                    </UnstyledButton>
                  </Tooltip>
                )}
              </div>
              <SaveStatus />
            </div>
            <div className={classes.actions}>
              <Button
                variant="default"
                leftSection={<ShareNetwork size={16} />}
                onClick={() => openDialog({ kind: 'members' })}
                disabled={!canShare}
                aria-keyshortcuts="S"
              >
                Share
              </Button>
              <SplitMoreMenu
                onPhotos={() => setTab('photos')}
                target={
                  <ActionIcon
                    variant="default"
                    size={36}
                    aria-label="More"
                  >
                    <DotsThreeOutline size={16} />
                  </ActionIcon>
                }
              />
              <Tooltip label="Add item  N">
                <Button
                  miw={MAIN_BUTTON_WIDTH}
                  leftSection={<Plus size={16} />}
                  rightSection={<Key>N</Key>}
                  onClick={() => openDialog({ kind: 'add' })}
                  disabled={!canAdd}
                  aria-keyshortcuts="N"
                >
                  Add item
                </Button>
              </Tooltip>
            </div>
          </div>

          {/* On both tabs, so switching tabs doesn't move them */}
          {loading && (
            <div className={classes.peopleLine}>
              {[0, 1, 2].map((i) => (
                <Skeleton
                  key={i}
                  circle
                  width={26}
                  height={26}
                />
              ))}
              <Skeleton
                width={180}
                height={11}
              />
            </div>
          )}
          {hasPeople && (
            <div className={classes.peopleLine}>
              <AvatarStack
                people={state.people}
                size={26}
                max={6}
              />
              <span className={classes.peopleNames}>
                <PersonNames people={state.people} />
              </span>
              <button
                type="button"
                className={classes.linkButton}
                onClick={() => openDialog({ kind: 'people' })}
              >
                {meta != null && canChangePeople(meta.role) ? 'Edit people' : 'See people'}
              </button>
            </div>
          )}

          <SplitNotices />

          {loading && (
            <div className={classes.pageTabs}>
              {[60, 64].map((width) => (
                <span
                  key={width}
                  className={classes.pageTab}
                >
                  <Skeleton
                    width={width}
                    height={12}
                    style={{ margin: '6px 0 5px' }}
                  />
                </span>
              ))}
            </div>
          )}
          {loaded && (
            <div
              className={classes.pageTabs}
              role="tablist"
            >
              {(
                [
                  ['items', 'Items', state.items.length],
                  ['photos', 'Photos', photoCount],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  data-active={tab === key || undefined}
                  className={classes.pageTab}
                  onClick={() => showTab(key)}
                  aria-keyshortcuts={key === 'items' ? 'I' : 'P'}
                >
                  {label}
                  <span className={classes.pageTabCount}>{count}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={classes.main}>
          {!onItems && <DesktopPhotos />}
          {onItems && loading && <ToolbarSkeleton />}

          {onItems && hasPeople && state.items.length > 0 && (
            <div className={classes.toolbar}>
              {parts.search.open ? (
                <SearchField search={parts.search} />
              ) : (
                <>
                  <Menu
                    position="bottom-start"
                    withinPortal
                  >
                    <Menu.Target>
                      <Button
                        variant="subtle"
                        color="gray"
                        leftSection={<StackSimple size={16} />}
                        rightSection={<CaretDown size={12} />}
                      >
                        {GROUP_LABELS[prefs.groupBy]}
                      </Button>
                    </Menu.Target>
                    <Menu.Dropdown>
                      {GROUP_ORDER.map((g) => (
                        <Menu.Item
                          key={g}
                          onClick={() => setPref({ groupBy: g })}
                          color={g === prefs.groupBy ? 'accent' : undefined}
                        >
                          {GROUP_LABELS[g]}
                        </Menu.Item>
                      ))}
                    </Menu.Dropdown>
                  </Menu>
                  <Menu
                    position="bottom-start"
                    withinPortal
                  >
                    <Menu.Target>
                      <Button
                        variant="subtle"
                        color="gray"
                        leftSection={
                          prefs.sortDir === 'asc' ? (
                            <SortAscending size={16} />
                          ) : (
                            <SortDescending size={16} />
                          )
                        }
                        rightSection={<CaretDown size={12} />}
                        aria-label={`Sort: ${SORT_LABELS[prefs.sortKey]}, ${DIRECTION_LABELS[prefs.sortKey][prefs.sortDir]}`}
                      >
                        {SORT_LABELS[prefs.sortKey]}
                      </Button>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Label>Sort by</Menu.Label>
                      {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
                        <Menu.Item
                          key={key}
                          // The one already chosen keeps its direction; another starts its usual way
                          onClick={() => key !== prefs.sortKey && sortBy(key)}
                          color={key === prefs.sortKey ? 'accent' : undefined}
                        >
                          {SORT_LABELS[key]}
                        </Menu.Item>
                      ))}
                      <Menu.Divider />
                      {(['desc', 'asc'] as SortDir[]).map((dir) => (
                        <Menu.Item
                          key={dir}
                          leftSection={
                            dir === 'asc' ? (
                              <SortAscending size={14} />
                            ) : (
                              <SortDescending size={14} />
                            )
                          }
                          onClick={() => setPref({ sortDir: dir })}
                          color={dir === prefs.sortDir ? 'accent' : undefined}
                        >
                          {DIRECTION_LABELS[prefs.sortKey][dir]}
                        </Menu.Item>
                      ))}
                    </Menu.Dropdown>
                  </Menu>
                  {parts.filterChip}
                  <span className={classes.toolbarSpacer} />
                </>
              )}
              {/* What to do with the items: one quiet set, apart from how they're shown */}
              <div className={classes.toolbarActions}>
                {!parts.search.open && (
                  <>
                    {parts.collapseAll && (
                      <CollapseAllButton
                        {...parts.collapseAll}
                        size={32}
                      />
                    )}
                    <SearchButton
                      search={parts.search}
                      size={32}
                    />
                  </>
                )}
                <ActionIcon
                  variant={selection.active ? 'light' : 'subtle'}
                  color={selection.active ? undefined : 'gray'}
                  size={32}
                  title={selection.active ? 'Done' : 'Select items'}
                  aria-label={selection.active ? 'Done' : 'Select'}
                  aria-keyshortcuts="X"
                  aria-pressed={selection.active}
                  onClick={selection.active ? selection.clear : selection.start}
                >
                  <CheckSquare size={16} />
                </ActionIcon>
              </div>
              <span className={classes.toolbarDivider} />
              {parts.viewToggle}
            </div>
          )}

          {onItems && parts.search.open && parts.filterChip}
          {onItems && parts.ownExpenses}
          {onItems && parts.found}
          {onItems && (
            <ErrorBoundary fallback={<div>Something went wrong showing the items.</div>}>
              {parts.list}
            </ErrorBoundary>
          )}
          {onItems && selection.active && <DesktopSelectionBar {...selection.bar} />}
          {selection.moveDialog}
        </div>
        {onItems && <aside className={classes.aside}>{parts.panel}</aside>}
      </div>
      {parts.dialogs}
    </>
  );
};

export default DesktopSplitLayout;
