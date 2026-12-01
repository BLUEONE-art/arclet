// Bounded session journal: only explicitly changed bookmark nodes / metadata
// keys. No whole-tree snapshot, history permission, polling, or resident port.
const clone = value => value === undefined ? undefined : structuredClone(value);
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
const info = node => node ? { id: String(node.id), parentId: node.parentId, index: node.index, title: node.title || '', ...(node.url ? { url: node.url } : {}) } : null;
const shape = node => node ? { ...info(node), ...(!node.url ? { children: (node.children || []).map(shape) } : {}) } : null;
const flatten = node => node ? [node, ...(node.children || []).flatMap(flatten)] : [];
const descriptors = [
  ['writeGroupStyles', 'readGroupStyles'], ['writeLibraryFolders', 'readLibraryFolders'], ['saveBindings', 'bindings'],
  ['writeWorkspace', 'readWorkspace', true], ['writeTabAliases', 'readTabAliases'], ['writeTabOrders', 'readTabOrders'], ['writeFavorites', 'readFavorites'],
];
const object = (value, array) => array ? Object.fromEntries((value || []).map(record => [record.scope + '|' + record.tabId, record])) : value || {};
export function createUndoJournal(base) {
  let active;
  const stacks = new Map();
  const note = op => { if (active) active.ops.push(op); };
  const api = { ...base };
  for (const [write, read, array] of descriptors) if (base[write] && base[read]) api[write] = async value => {
    const before = clone(await base[read]()); await base[write](value);
    const a = object(before, array), b = object(value, array), changes = [];
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[key], b[key])) changes.push({ key, beforeExists: key in a, before: clone(a[key]), afterExists: key in b, after: clone(b[key]) });
    if (changes.length) note({ kind: 'metadata', write, read, array: Boolean(array), changes });
  };
  if (base.createBookmark) api.createBookmark = async data => { const node = await base.createBookmark(data); note({ kind: 'created', after: info(node) }); return node; };
  for (const method of ['updateBookmark', 'moveBookmark']) if (base[method]) api[method] = async (id, data) => {
    const before = info(await base.bookmarkSubtree(String(id))), value = await base[method](id, data);
    note({ kind: method === 'updateBookmark' ? 'updated' : 'moved', before, after: info(await base.bookmarkSubtree(String(id))) }); return value;
  };
  for (const method of ['removeBookmark', 'removeBookmarkTree']) if (base[method]) api[method] = async id => {
    const before = shape(await base.bookmarkSubtree(String(id)));
    if (active && before && (flatten(before).length > 500 || bytes(before) > 131072)) throw Error('可撤销删除每次最多500个节点或128KB，请分批整理');
    await base[method](id); note({ kind: 'deleted', before });
  };
  for (const [method, field] of [['pin', 'pinned'], ['group', 'groupId'], ['move', 'index']]) if (base[method]) api[method] = async (id, value) => {
    const before = clone((await base.tabs()).find(tab => tab.id === id));
    const group = before?.groupId >= 0 ? (await base.groups()).find(group => group.id === before.groupId) : null;
    const result = await base[method](id, value), after = clone((await base.tabs()).find(tab => tab.id === id));
    if (method === 'pin' && before && after && before.groupId !== after.groupId) note({ kind: 'tab', id, field: 'groupId', before: { groupId: before.groupId, windowId: before.windowId, groupTitle: group?.title, groupColor: group?.color }, after: { groupId: after.groupId } });
    if (before && after && before[field] !== after[field]) note({ kind: 'tab', id, field, before: { [field]: before[field], windowId: before.windowId, groupTitle: group?.title, groupColor: group?.color }, after: { [field]: after[field] } }); return result;
  };
  if (base.updateGroup) api.updateGroup = async (id, data) => {
    const before = clone((await base.groups()).find(group => group.id === id)), result = await base.updateGroup(id, data), after = clone((await base.groups()).find(group => group.id === id));
    if (before && after && (before.title !== after.title || before.color !== after.color)) note({ kind: 'group', id, before: { title: before.title, color: before.color }, after: { title: after.title, color: after.color } }); return result;
  };
  async function stack(windowId) {
    if (!stacks.has(windowId)) { stacks.set(windowId, clone(await base.readUndo?.(windowId) || [])); if (stacks.size > 10) stacks.delete(stacks.keys().next().value); }
    return stacks.get(windowId);
  }
  async function persist(context, entry) {
    if (!entry.ops.length) return false;
    const entries = await stack(context.windowId); if (!entries.includes(entry)) entries.push(entry);
    while (entries.length > 20 || bytes(entries) > 262144) entries.shift();
    await base.writeUndo?.(context.windowId, entries); return entries.includes(entry);
  }
  // Validate all touched targets before reversing any operation. Metadata is
  // compared per changed key so an unrelated page activation cannot block undo.
  async function validate(entry, context) {
    const simulated = new Map(), createdIds = new Set(entry.ops.filter(op => op.kind === 'created').map(op => op.after.id));
    for (const op of [...entry.ops].reverse()) {
      if (op.kind === 'metadata') {
        let value = simulated.get(op.read); if (!value) { value = clone(object(await base[op.read](), op.array)); simulated.set(op.read, value); }
        for (const change of op.changes) {
          if ((change.key in value) !== change.afterExists || !same(value[change.key], change.after)) throw Error('相关数据已在其他操作中变化，无法安全撤销');
          if (change.beforeExists) value[change.key] = clone(change.before); else delete value[change.key];
        }
      } else if (op.kind === 'created') {
        const node = await base.bookmarkSubtree(op.after.id);
        if (!node || node.title !== op.after.title || node.url !== op.after.url || node.parentId !== op.after.parentId || flatten(node).slice(1).some(child => !createdIds.has(String(child.id)))) throw Error('新增书签已被其他操作修改，无法安全撤销');
      } else if (op.kind === 'updated' || op.kind === 'moved') {
        const node = await base.bookmarkSubtree(op.after.id);
        if (!node || node.title !== op.after.title || node.url !== op.after.url || op.kind === 'moved' && node.parentId !== op.after.parentId) throw Error('书签已被其他操作修改，无法安全撤销');
        if (op.kind === 'moved' && !(await base.bookmarkSubtree(op.before.parentId))) throw Error('原父目录已不存在');
      } else if (op.kind === 'deleted') {
        if (!(await base.bookmarkSubtree(op.before.parentId))) throw Error('原父目录已不存在，不能恢复');
      } else if (op.kind === 'tab') {
        const key = 'tab:' + op.id; let tab = simulated.get(key);
        if (!tab) { tab = clone((await base.tabs()).find(tab => tab.id === op.id && tab.windowId === context.windowId && !tab.incognito)); if (tab) simulated.set(key, tab); }
        if (!tab || (op.field !== 'index' && tab[op.field] !== op.after[op.field])) throw Error('标签已关闭或归属已变化，不能安全撤销');
        if ((await base.groups()).some(group => group.id === tab.groupId && group.shared)) throw Error('不能撤销共享分组变更');
        tab[op.field] = op.before[op.field];
      } else if (op.kind === 'group') {
        const group = (await base.groups()).find(group => group.id === op.id && group.windowId === context.windowId && !group.shared);
        if (!group || group.title !== op.after.title) throw Error('原生组已变化，无法安全撤销名字');
      }
    }
  }
  async function reverse(op, context, remap, groups) {
    const id = value => remap.get(String(value)) || String(value);
    if (op.kind === 'metadata') {
      const value = clone(object(await base[op.read](), op.array));
      for (const change of op.changes) { if (change.beforeExists) value[change.key] = clone(change.before); else delete value[change.key]; }
      await base[op.write](op.array ? Object.values(value) : value);
    } else if (op.kind === 'created') await (op.after.url ? base.removeBookmark : base.removeBookmarkTree)(id(op.after.id));
    else if (op.kind === 'updated') await base.updateBookmark(id(op.before.id), { title: op.before.title, ...(op.before.url ? { url: op.before.url } : {}) });
    else if (op.kind === 'moved') await base.moveBookmark(id(op.before.id), { parentId: id(op.before.parentId), index: op.before.index });
    else if (op.kind === 'deleted') {
      const restore = async (node, parentId) => {
        const created = await base.createBookmark({ parentId, title: node.title, ...(node.url ? { url: node.url } : {}), ...(Number.isInteger(node.index) ? { index: node.index } : {}) });
        remap.set(node.id, String(created.id)); for (const child of node.children || []) await restore(child, created.id);
      }; await restore(op.before, id(op.before.parentId));
    } else if (op.kind === 'tab') {
      if (op.field === 'pinned') await base.pin(op.id, Boolean(op.before.pinned));
      else if (op.field === 'index') await base.move(op.id, op.before.index);
      else if (op.before.groupId >= 0) {
        let groupId = groups.get(op.before.groupId) || op.before.groupId;
        if (!(await base.groups()).some(group => group.id === groupId && group.windowId === context.windowId)) { groupId = await base.group(op.id); await base.nameGroup(groupId, op.before.groupTitle || '恢复的分组', op.before.groupColor || 'grey'); groups.set(op.before.groupId, groupId); }
        else await base.group(op.id, groupId);
      } else await base.ungroup?.(op.id);
    } else if (op.kind === 'group') await base.updateGroup(groups.get(op.id) || op.id, op.before);
  }
  async function remapState(remap, groups, entries) {
    if (!remap.size && !groups.size) return;
    const scope = key => typeof key === 'string' && key.startsWith('f:') && remap.has(key.slice(2)) ? 'f:' + remap.get(key.slice(2)) : typeof key === 'string' && key.startsWith('g:') && groups.has(Number(key.slice(2))) ? 'g:' + groups.get(Number(key.slice(2))) : key;
    if (base.readWorkspace) await base.writeWorkspace((await base.readWorkspace()).map(record => ({ ...record, scope: scope(record.scope) })));
    for (const [read, write] of [['readGroupStyles', 'writeGroupStyles'], ['readTabOrders', 'writeTabOrders']]) if (base[read]) await base[write](Object.fromEntries(Object.entries(await base[read]()).map(([key, value]) => [scope(key), value])));
    if (base.readLibraryFolders) await base.writeLibraryFolders(Object.fromEntries(Object.entries(await base.readLibraryFolders()).map(([key, value]) => [key, remap.get(String(value)) || value])));
    if (base.bindings) await base.saveBindings(Object.fromEntries(Object.entries(await base.bindings()).map(([key, value]) => { const cut = key.indexOf(':'); return [key.slice(0, cut + 1) + idOr(key.slice(cut + 1)), groups.get(value) || value]; })));
    function idOr(value) { return typeof value === 'string' ? remap.get(value) || value : value; }
    // Older entries must use newly recreated bookmark IDs too.
    const rewrite = value => {
      if (Array.isArray(value)) return value.map(rewrite);
      if (!value || typeof value !== 'object') return value;
      const out = {}; for (const [key, item] of Object.entries(value)) out[key] = ['id', 'parentId'].includes(key) && typeof item === 'string' ? idOr(item) : key === 'scope' ? scope(item) : rewrite(item); return out;
    };
    for (let i = 0; i < entries.length; i++) {
      entries[i] = rewrite(entries[i]);
      for (const op of entries[i].ops) {
        if (op.kind === 'metadata') for (const change of op.changes) {
          if (['readGroupStyles', 'readTabOrders'].includes(op.read)) change.key = scope(change.key);
          if (op.read === 'readWorkspace') { const cut = change.key.lastIndexOf('|'); change.key = scope(change.key.slice(0, cut)) + change.key.slice(cut); }
          if (op.read === 'readLibraryFolders') { change.before = idOr(change.before); change.after = idOr(change.after); }
          if (op.read === 'bindings') { const cut = change.key.indexOf(':'); change.key = change.key.slice(0, cut + 1) + idOr(change.key.slice(cut + 1)); change.before = groups.get(change.before) || change.before; change.after = groups.get(change.after) || change.after; }
        }
        if (op.kind === 'tab' && op.field === 'groupId') { op.before.groupId = groups.get(op.before.groupId) || op.before.groupId; op.after.groupId = groups.get(op.after.groupId) || op.after.groupId; }
        if (op.kind === 'group') op.id = groups.get(op.id) || op.id;
      }
    }
  }
  return {
    api,
    async record(label, context, work) {
      if (active) return work();
      const entry = { label, ops: [] }; active = entry;
      try {
        const result = await work(), stored = await persist(context, entry);
        return stored && result && typeof result === 'object' ? { ...result, undoLabel: label } : result;
      } catch (error) { await persist(context, entry); throw error; }
      finally { active = null; }
    },
    async undo(context) {
      if (context.incognito) throw Error('隐身窗口不使用撤销记录');
      const entries = await stack(context.windowId), entry = entries.at(-1); if (!entry) throw Error('没有可撤销的侧栏操作');
      await validate(entry, context); const remap = new Map(), groups = new Map();
      try { while (entry.ops.length) { await reverse(entry.ops.at(-1), context, remap, groups); entry.ops.pop(); } entries.pop(); await remapState(remap, groups, entries); }
      finally { await base.writeUndo?.(context.windowId, entries); }
      return { undone: true, label: entry.label };
    },
    async label(windowId) { return (await stack(windowId)).at(-1)?.label || ''; },
  };
}
