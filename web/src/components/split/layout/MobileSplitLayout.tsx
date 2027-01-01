import { ActionIcon, Button, UnstyledButton } from '@mantine/core';
import {
  ArrowsLeftRight,
  CaretLeft,
  CaretRight,
  DotsThreeVertical,
  ShareNetwork,
  SortDescending,
  StackSimple,
} from '@phosphor-icons/react';
import {
  type CSSProperties,
  type TouchEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useBackDismiss } from '../../../hooks/useBackDismiss';
import { useIsMobile } from '../../../hooks/useBreakpoints';
import { navigate } from '../../../hooks/useRoute';
import { otherCurrencyCount } from '../../../split/derive';
import { GROUP_LABELS, type GroupBy, MOBILE_SORTS } from '../../../split/grouping';
import { useSplitState } from '../../../split/SplitStateContext';
import { formatAmount } from '../../../utils/money';
import SplitAvatar from '../../common/SplitAvatar';
import { setTabsHidden } from '../../shell/tabs-visibility';
import ErrorBoundary from '../../ui/ErrorBoundary';
import Skeleton from '../../ui/Skeleton';
import { ToolbarSkeleton } from './SplitSkeletons';
import Fab from '../../ui/Fab';
import { BalanceHero } from '../balances/BalancePanel';
import { CollapseAllButton } from '../items/CollapseAllButton';
import { SearchButton, SearchField } from '../items/ItemSearch';
import { MobileSelectionBar } from '../items/ItemSelection';
import { GROUP_ORDER, useItemViewPrefs } from '../items/useItemViewPrefs';
import PhotosTab from '../photos/PhotosTab';
import PillMenu from '../PillMenu';
import { usePhotoSelection } from '../photos/usePhotoSelection';
import { useSplitPage } from '../SplitPageContext';
import { SaveStatus, type SelectionUi, type SplitPageParts, SplitNotices } from './SplitPageParts';
import page from '../Split.module.css';
import classes from './MobileSplitLayout.module.css';

type SplitTab = 'items' | 'settle' | 'photos';
const TABS: { key: SplitTab; label: string }[] = [
  { key: 'items', label: 'Items' },
  { key: 'settle', label: 'Settle up' },
  { key: 'photos', label: 'Photos' },
];

/** A sideways swipe at least this long, and mostly sideways, moves between tabs */
const SWIPE_PX = 60;

/** Where you stand, in a card on the Items tab, with Settle up a tap away */
function BalanceCard({ onSettle }: { onSettle: () => void }) {
  const { meta } = useSplitPage();
  return (
    <div className={classes.balanceCard}>
      <BalanceHero size={28} />
      <UnstyledButton
        className={classes.settleLink}
        onClick={onSettle}
        disabled={meta == null}
      >
        Settle up <CaretRight size={12} />
      </UnstyledButton>
    </div>
  );
}

/** The Settle up tab: where you stand, then who pays whom and how */
function SettleTab({ panel }: { panel: SplitPageParts['panel'] }) {
  const { me, totals, own, currency } = useSplitPage();
  const mine = me ? totals.balances.get(me.id) : null;
  const left = own.hiddenCents(me?.id);
  return (
    <div className={classes.settle}>
      <BalanceHero size={32} />
      {mine && totals.hasItems && (
        <p className="sf-muted text-[13px]">
          You paid {formatAmount(mine.paidCents - left, currency)}, your share{' '}
          {formatAmount(mine.shareCents - left, currency)}
        </p>
      )}
      {panel}
    </div>
  );
}

/**
 * The split page on phones and tablets: a header with the split's menu, then its items,
 * settling up and photos as tabs (swipe or tap). Phones go back with the gesture or the
 * bottom tabs; tablets keep a Splits button.
 */
const MobileSplitLayout = ({
  parts,
  selection,
}: {
  parts: SplitPageParts;
  selection: SelectionUi;
}) => {
  const { splitId, myEmail, meta, status, currency, pictureVersion, openDialog } = useSplitPage();
  const { state } = useSplitState();
  const { prefs, setPref, shownSort } = useItemViewPrefs();
  const isMobile = useIsMobile();
  const [tab, setTab] = useState<SplitTab>('items');
  const at = TABS.findIndex((x) => x.key === tab);
  // A swipe in progress: how far the finger has moved sideways, once it's clearly sideways
  const touch = useRef<{ x: number; y: number; sideways: boolean | null } | null>(null);
  const [dragX, setDragX] = useState<number | null>(null);
  // Which side the tab now showing came in from, so it slides in from there
  const [enter, setEnter] = useState<'left' | 'right' | null>(null);

  const loaded = meta != null;
  const noPeople = loaded && state.people.length === 0;
  const others = otherCurrencyCount(state.items);

  // Photos picked on the Photos tab; picking them or items puts a bar over the header
  const photoPick = usePhotoSelection();
  const picking = selection.active || photoPick.active;
  // Back lets go of the picked photos, rather than leaving the split
  useBackDismiss(photoPick.active, photoPick.clear);

  // Picking takes the bottom of the screen from the tabs
  useEffect(() => {
    if (!picking) return;
    setTabsHidden(true);
    return () => setTabsHidden(false);
  }, [picking]);

  // How much of the top of the screen the header and tabs keep, so the day being scrolled
  // through can stay right under them (--sf-stuck in ItemViews.module.css)
  const root = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = top.current;
    if (el == null) return;
    const measure = () => root.current?.style.setProperty('--sf-stuck', `${el.offsetHeight}px`);
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, []);

  const goTo = (next: SplitTab) => {
    const to = TABS.findIndex((x) => x.key === next);
    if (to === at) return;
    photoPick.clear();
    setEnter(to > at ? 'right' : 'left');
    setTab(next);
  };

  const swipeStart = (e: TouchEvent) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY, sideways: null };
  };
  const swipeMove = (e: TouchEvent) => {
    const start = touch.current;
    if (start == null || picking) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    // Decided once, by the first few pixels: scrolling the page, or swiping between tabs
    if (start.sideways == null && Math.abs(dx) + Math.abs(dy) > 10) {
      start.sideways = Math.abs(dx) > 1.5 * Math.abs(dy);
    }
    if (!start.sideways) return;
    // Past the first or last tab it drags, but only a little
    const edge = (dx > 0 && at === 0) || (dx < 0 && at === TABS.length - 1);
    setDragX(edge ? dx * 0.25 : dx);
  };
  const swipeEnd = (e: TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    setDragX(null);
    if (start == null || picking || start.sideways === false) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < 2 * Math.abs(t.clientY - start.y)) return;
    const next = TABS[at + (dx < 0 ? 1 : -1)];
    if (next) goTo(next.key);
  };

  // How far along the tabs the underline sits, following a swipe as it happens
  const width = window.innerWidth || 1;
  const indicatorAt =
    dragX == null ? at : Math.min(TABS.length - 1, Math.max(0, at - dragX / width));

  return (
    <>
      <div
        ref={root}
        className={`${page.mobile} ${classes.page}`}
      >
        {selection.active && <MobileSelectionBar {...selection.bar} />}
        {selection.moveDialog}
        <div
          ref={top}
          className={classes.sticky}
          // Picking: the bar above takes the header's place
          data-selecting={picking || undefined}
        >
          {!isMobile && (
            <Button
              variant="subtle"
              color="gray"
              className="self-start"
              leftSection={<CaretLeft size={16} />}
              onClick={() => navigate('')}
            >
              Splits
            </Button>
          )}
          <header
            className={classes.header}
            hidden={picking}
            // Tapping the bar (not its buttons) goes back to Items, at the top
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('button, a')) return;
              goTo('items');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            {meta && (
              <SplitAvatar
                splitId={splitId}
                name={meta.name}
                pictureVersion={pictureVersion}
                size={36}
                preview
              />
            )}
            {meta == null && status === 'loading' && (
              <Skeleton
                circle
                width={36}
                height={36}
              />
            )}
            <div className="min-w-0 flex-1">
              {meta == null && status === 'loading' ? (
                <div
                  className="flex flex-col justify-center gap-2"
                  style={{ minHeight: 51 }}
                >
                  <Skeleton
                    width={140}
                    height={16}
                  />
                  <Skeleton
                    width={110}
                    height={10}
                  />
                </div>
              ) : (
                <h1 className={classes.name}>{meta?.name ?? ' '}</h1>
              )}
              {meta && (
                <div className={classes.tags}>
                  <span className="sf-tag">{currency}</span>
                  {others > 0 && (
                    <UnstyledButton
                      className={page.currenciesTag}
                      onClick={() => openDialog({ kind: 'currencies' })}
                      aria-label={`${others} other currencies`}
                    >
                      <ArrowsLeftRight size={12} />+{others}
                    </UnstyledButton>
                  )}
                  <SaveStatus quietRefresh />
                </div>
              )}
            </div>
            <ActionIcon
              variant="subtle"
              color="gray"
              size={44}
              aria-label="Share split"
              onClick={() => openDialog({ kind: 'members' })}
              disabled={!loaded || myEmail == null}
            >
              <ShareNetwork size={20} />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              color="gray"
              size={44}
              aria-label="More"
              onClick={() => openDialog({ kind: 'menu' })}
              disabled={!loaded}
            >
              <DotsThreeVertical
                size={20}
                weight="bold"
              />
            </ActionIcon>
          </header>
          {tab === 'items' && !selection.active && <BalanceCard onSettle={() => goTo('settle')} />}
          <div
            className={classes.tabs}
            role="tablist"
            aria-label="Split"
          >
            {TABS.map((t) => (
              <UnstyledButton
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                className={classes.tab}
                data-active={tab === t.key || undefined}
                onClick={() => goTo(t.key)}
              >
                {t.label}
              </UnstyledButton>
            ))}
            <span
              className={classes.indicator}
              aria-hidden
              data-swiping={dragX != null || undefined}
              style={{ '--tab-at': indicatorAt } as CSSProperties}
            />
          </div>
        </div>
        <SplitNotices />

        <div
          className={classes.content}
          onTouchStart={swipeStart}
          onTouchMove={swipeMove}
          onTouchEnd={swipeEnd}
          onTouchCancel={swipeEnd}
        >
          <div
            // A new tab is a new pane, which slides in from the side it came from
            key={tab}
            className={classes.pane}
            data-enter={enter ?? undefined}
            data-swiping={dragX != null || undefined}
            style={dragX == null ? undefined : { transform: `translateX(${dragX}px)` }}
          >
            {tab === 'items' && (
              <>
                {!noPeople && state.items.length > 0 && (
                  <div className={page.toolbar}>
                    {parts.search.open ? (
                      <SearchField search={parts.search} />
                    ) : (
                      <>
                        <PillMenu
                          title="Group by"
                          label={`Group items: ${GROUP_LABELS[prefs.groupBy]}`}
                          icon={<StackSimple size={14} />}
                          options={GROUP_ORDER.map((g) => ({ key: g, label: GROUP_LABELS[g] }))}
                          value={prefs.groupBy}
                          onChange={(g) => void setPref({ groupBy: g as GroupBy })}
                        />
                        <PillMenu
                          title="Sort by"
                          label={`Sort items: ${shownSort.label}`}
                          icon={<SortDescending size={14} />}
                          options={MOBILE_SORTS.map((o) => ({
                            key: `${o.key} ${o.dir}`,
                            label: o.label,
                          }))}
                          value={`${shownSort.key} ${shownSort.dir}`}
                          onChange={(key) => {
                            const o = MOBILE_SORTS.find((s) => `${s.key} ${s.dir}` === key)!;
                            void setPref({ sortKey: o.key, sortDir: o.dir });
                          }}
                        />
                        <span className={page.toolbarSpacer} />
                        <div className={page.toolbarActions}>
                          {parts.collapseAll && (
                            <CollapseAllButton
                              {...parts.collapseAll}
                              size={34}
                            />
                          )}
                          <SearchButton
                            search={parts.search}
                            size={34}
                          />
                        </div>
                      </>
                    )}
                    {parts.viewToggle}
                  </div>
                )}
                {meta == null && status === 'loading' && <ToolbarSkeleton />}
                {parts.filterChip}
                {parts.ownExpenses && (
                  <div className={classes.ownExpenses}>{parts.ownExpenses}</div>
                )}
                {parts.found}
                <ErrorBoundary fallback={<div>Something went wrong showing the items.</div>}>
                  {parts.list}
                </ErrorBoundary>
              </>
            )}
            {tab === 'settle' && <SettleTab panel={parts.panel} />}
            {tab === 'photos' && <PhotosTab pick={photoPick} />}
          </div>
        </div>
      </div>
      {tab === 'items' && !noPeople && loaded && !selection.active && (
        <Fab
          label="Add item"
          onClick={() => openDialog({ kind: 'add' })}
        />
      )}
      {parts.dialogs}
    </>
  );
};

export default MobileSplitLayout;
