import { isPageUrl, normalizeUrl } from './core.mjs';

// Local known-page catalogue, not Chrome's saved-group database.
export function createGroupLibrary(api) {
  let queue = Promise.resolve(), loading, dirtyPending = false, linksPending = false;
  const id = () => api.newId();
  async function state() {
    return loading ||= Promise.all([api.readLibrary(), api.readLibraryLinks()]).then(([entries, links]) =>
      ({ entries: entries || [], links: links || {} }));
  }
  function transaction(work) {
    const task = queue.catch(() => {}).then(work); queue = task.then(() => {}, () => {}); return task;
  }
  return {
    capture(groups, tabs, { partial = false } = {}) {
      return transaction(async () => {
        const { entries, links } = await state();
        let dirty = false, linksDirty = false;
        const byId = new Map(entries.map(entry => [entry.id, entry]));
        const membersByGroup = new Map();
        for (const tab of tabs) {
          if (tab.incognito || !isPageUrl(tab.url || tab.pendingUrl)) continue;
          if (!membersByGroup.has(tab.groupId)) membersByGroup.set(tab.groupId, []);
          membersByGroup.get(tab.groupId).push(tab);
        }
        for (const group of groups) {
          if (group.shared || !group.title) continue;
          const members = membersByGroup.get(group.id) || [];
          if (!members.length) continue;
          const key = String(group.id);
          let entry = byId.get(links[key]);
          if (!entry) {
            const urls = new Set(members.map(tab => normalizeUrl(tab.url || tab.pendingUrl)));
            // Two simultaneously open same-name groups must remain distinct.
            const used = new Set(Object.entries(links).filter(([other]) => other !== key).map(([, value]) => value));
            const matches = entries.filter(entry => !used.has(entry.id) && entry.title === group.title &&
              entry.pages.some(page => urls.has(page.url)));
            if (matches.length === 1) entry = matches[0];
          }
          if (!entry) {
            entry = { id: id(), title: group.title, color: group.color || 'grey', pages: [] };
            entries.push(entry); byId.set(entry.id, entry); dirty = true;
          }
          if (links[key] !== entry.id) { links[key] = entry.id; linksDirty = true; }
          if (entry.title !== group.title || entry.color !== (group.color || 'grey')) {
            entry.title = group.title; entry.color = group.color || 'grey'; dirty = true;
          }
          const byUrl = new Map(entry.pages.map(page => [page.url, page]));
          for (const tab of members) {
            const url = normalizeUrl(tab.url || tab.pendingUrl), page = byUrl.get(url);
            if (page) {
              const title = tab.title || page.title || url;
              if (page.title !== title) { page.title = title; dirty = true; }
            } else if (entry.pages.length < 500) {
              const page = { id: id(), url, title: tab.title || url };
              entry.pages.push(page); byUrl.set(url, page); dirty = true;
            }
          }
        }
        if (!partial) {
          const live = new Set(groups.filter(group => !group.shared).map(group => String(group.id)));
          for (const key of Object.keys(links)) if (!live.has(key)) { delete links[key]; linksDirty = true; }
        }
        if (entries.length > 200) {
          const removed = new Set(entries.splice(0, entries.length - 200).map(entry => entry.id)); dirty = true;
          for (const key of Object.keys(links)) if (removed.has(links[key])) { delete links[key]; linksDirty = true; }
        }
        dirtyPending ||= dirty; linksPending ||= linksDirty;
        if (dirtyPending) { await api.writeLibrary(entries); dirtyPending = false; }
        if (linksPending) { await api.writeLibraryLinks(links); linksPending = false; }
        return entries;
      });
    },
    async entries() { await queue; return (await state()).entries; },
    async get(libraryId) { return (await this.entries()).find(entry => entry.id === libraryId); },
    async target(libraryId, windowId, groups) {
      await queue;
      const { links } = await state();
      const candidates = groups.filter(group => group.windowId === windowId && !group.shared && links[String(group.id)] === libraryId);
      return candidates.length === 1 ? candidates[0] : null;
    },
    unbind(groupId) {
      return transaction(async () => {
        const { links } = await state(), key = String(groupId);
        if (!(key in links)) return;
        delete links[key]; linksPending = true; await api.writeLibraryLinks(links); linksPending = false;
      });
    },
    bind(groupId, libraryId) {
      return transaction(async () => {
        const { links } = await state(), key = String(groupId);
        if (links[key] === libraryId && !linksPending) return;
        links[key] = libraryId; linksPending = true; await api.writeLibraryLinks(links); linksPending = false;
      });
    },
  };
}
