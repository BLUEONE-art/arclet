import { buildIndex } from './core.mjs';
export function createGrouper(api) {
  let queue = Promise.resolve();
  return (tab, bookmark, folderId, groupId) => {
    const task = queue.catch(() => {}).then(async () => {
      if (!api.group || (!folderId && !Number.isInteger(groupId))) return;
      const groups = await api.groups();
      if (Number.isInteger(groupId)) {
        const target = groups.find(group => group.id === groupId && group.windowId === tab.windowId);
        if (!target) throw new Error('目标分组已关闭，请重新搜索。');
        await api.group(tab.id, target.id);
        return target.id;
      }
      const index = buildIndex(await api.tree(), true);
      const folder = index.nodes.get(folderId);
      let parent = index.parents.get(String(bookmark.id));
      while (parent && parent !== folderId) parent = index.parents.get(parent);
      if (!folder || folder.url || parent !== folderId) throw new Error('收藏文件夹已发生变化，请重新搜索。');
      const key = tab.windowId + ':' + folderId;
      const bindings = await api.bindings();
      const available = groups.filter(group => group.windowId === tab.windowId && group.title === folder.title && !group.shared);
      const linked = available.find(group => group.id === bindings[key]);
      const target = linked || (available.length === 1 ? available[0] : null);
      const id = await api.group(tab.id, target?.id);
      if (!target) await api.nameGroup(id, folder.title);
      await api.saveBindings({ ...bindings, [key]: id });
      return id;
    });
    queue = task; return task;
  };
}
