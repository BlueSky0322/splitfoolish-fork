import { ActionIcon } from '@mantine/core';
import { ArrowsInLineVertical, ArrowsOutLineVertical } from '@phosphor-icons/react';

/** Folding every group of items into its card, or opening them all */
export interface CollapseAll {
  /** Every group is folded, so the button opens them */
  collapsed: boolean;
  run: () => void;
}

/** Folds every group, or opens them all, in the toolbar over the items */
export const CollapseAllButton = ({ collapsed, run, size }: CollapseAll & { size: number }) => {
  const label = collapsed ? 'Expand all' : 'Collapse all';
  const Icon = collapsed ? ArrowsOutLineVertical : ArrowsInLineVertical;
  return (
    <ActionIcon
      variant="subtle"
      color="gray"
      size={size}
      title={label}
      aria-label={label}
      aria-keyshortcuts="C"
      onClick={run}
    >
      <Icon size={16} />
    </ActionIcon>
  );
};
