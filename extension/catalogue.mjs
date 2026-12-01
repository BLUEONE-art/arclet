// Session IDs keep visited group pages visible across worker/helper restarts.
export function createCatalogue(api) {
  let queue = Promise.resolve();
  let fallback = [];
  function transaction(change) {
    const task = queue.catch(() => {}).then(async () => {
      const previous = await api.catalogue?.() || fallback;
      const ids = [...new Set(change(previous.filter(Number.isInteger)))];
      if (JSON.stringify(ids) !== JSON.stringify(previous)) {
        await api.saveCatalogue?.(ids);
        fallback = ids;
      }
      return ids;
    });
    queue = task;
    return task;
  }
  return {
    remember(tab) {
      if (tab.incognito || tab.pinned || !(tab.groupId >= 0)) return Promise.resolve();
      return transaction(ids => [...ids, tab.id]);
    },
    reconcile(tabs) {
      const grouped = tabs.filter(tab => !tab.incognito && !tab.pinned && tab.groupId >= 0);
      const live = new Set(grouped.map(tab => tab.id));
      return transaction(ids => [...ids.filter(id => live.has(id)), ...grouped.filter(tab => tab.active).map(tab => tab.id)]);
    },
  };
}
