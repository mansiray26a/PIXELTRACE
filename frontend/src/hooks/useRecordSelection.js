import { useCallback, useState } from "react";

export default function useRecordSelection() {
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const toggle = useCallback((id) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const togglePage = useCallback((pageIds) => {
    if (!pageIds.length) return;
    setSelectedIds((current) => {
      const next = new Set(current);
      const allSelected = pageIds.every((id) => next.has(id));
      if (allSelected) {
        pageIds.forEach((id) => next.delete(id));
      } else {
        pageIds.forEach((id) => next.add(id));
      }
      return next;
    });
  }, []);

  const selectAll = useCallback((ids) => {
    setSelectedIds(new Set(ids));
  }, []);

  const clear = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const prune = useCallback((validIds) => {
    const allowed = validIds instanceof Set ? validIds : new Set(validIds);
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => allowed.has(id)));
      return next.size === current.size ? current : next;
    });
  }, []);

  const getPageState = useCallback(
    (pageIds) => {
      const pageSelectedCount = pageIds.filter((id) => selectedIds.has(id)).length;
      const allPageSelected = pageIds.length > 0 && pageSelectedCount === pageIds.length;
      const partiallyPageSelected = pageSelectedCount > 0 && !allPageSelected;
      return { pageSelectedCount, allPageSelected, partiallyPageSelected };
    },
    [selectedIds],
  );

  return {
    selectedIds,
    selectedCount: selectedIds.size,
    toggle,
    togglePage,
    selectAll,
    clear,
    prune,
    getPageState,
    has: (id) => selectedIds.has(id),
    toArray: () => Array.from(selectedIds),
  };
}
