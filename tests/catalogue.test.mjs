import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogue } from '../extension/catalogue.mjs';

test('会话目录累积已选页面，重启仍保留，关闭后清理，隐身页不进入目录', async () => {
  let saved = [];
  const api = { catalogue: async () => saved, saveCatalogue: async ids => { saved = ids; } };
  const first = { id: 1, groupId: 7, active: true };
  const second = { id: 2, groupId: 7 };
  const unseen = { id: 3, groupId: 7 };
  const catalogue = createCatalogue(api);
  assert.deepEqual(await catalogue.reconcile([first, second, unseen]), [1]);
  await Promise.all([catalogue.remember(second), catalogue.remember(first), catalogue.remember(second)]);
  assert.deepEqual(saved, [1, 2]);
  const restarted = createCatalogue(api);
  assert.deepEqual(await restarted.reconcile([{ ...first, active: false }, { ...second, active: true }, unseen]), [1, 2]);
  await restarted.remember({ id: 8, groupId: 7, incognito: true });
  await restarted.remember({ id: 9, groupId: -1 });
  assert.deepEqual(saved, [1, 2]);
  assert.deepEqual(await restarted.reconcile([{ ...second, active: true }, unseen]), [2]);
});

test('保存失败不阻断后续队列，不丢掉并发打开的页面', async () => {
  let saved = [], fail = true;
  const catalogue = createCatalogue({
    catalogue: async () => saved,
    saveCatalogue: async ids => { if (fail) { fail = false; throw Error('write failed'); } saved = ids; },
  });
  await assert.rejects(catalogue.remember({ id: 1, groupId: 7 }), /write failed/);
  await Promise.all([2, 3, 4].map(id => catalogue.remember({ id, groupId: 7 })));
  assert.deepEqual(saved, [2, 3, 4]);
});
