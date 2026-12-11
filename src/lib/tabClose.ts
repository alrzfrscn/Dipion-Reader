interface CloseableTab {
  dirty?: boolean;
}

/** A dirty tab needs the unsaved-changes confirmation before it closes. */
export function needsDirtyConfirm(tab: CloseableTab | undefined): boolean {
  return tab?.dirty === true;
}

/** How many tabs other than `keepId` would be discarded by "Close Other Tabs". */
export function dirtyOthersCount(tabs: readonly (CloseableTab & { id: string })[], keepId: string): number {
  return tabs.filter((tab) => tab.id !== keepId && tab.dirty).length;
}
