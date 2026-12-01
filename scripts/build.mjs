import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makeIcons } from './icons.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(project, 'dist');
await rm(dist, { recursive: true, force: true });
await mkdir(path.join(dist, 'icons'), { recursive: true });
await makeIcons(path.join(dist, 'icons'));
await build({
  absWorkingDir: project,
  entryPoints: ['extension/background.mjs', 'extension/popup.mjs', 'extension/sidepanel.mjs', 'extension/drawn.mjs', 'extension/newtab.mjs'],
  outdir: dist, bundle: true, minify: true, format: 'iife', target: 'chrome128',
  loader: { '.css': 'text' }, define: { __LIGHT_RAIL_TEST_OPEN__: 'false' }, charset: 'utf8', logLevel: 'warning',
});
for (const name of ['manifest.json', 'popup.html', 'sidepanel.html', 'newtab.html']) await cp(path.join(project, 'extension', name), path.join(dist, name));
for (const name of ['LICENSE', 'NOTICE', 'PRIVACY.md']) await cp(path.join(project, name), path.join(dist, name));
const manifest = JSON.parse(await readFile(path.join(dist, 'manifest.json'), 'utf8'));
for (const name of [manifest.background.service_worker, manifest.side_panel.default_path, ...Object.values(manifest.icons), 'drawn.js', 'popup.js', 'newtab.js']) await access(path.join(dist, name));
await mkdir(path.join(project, 'artifacts'), { recursive: true });
console.log('Built extension ' + manifest.version + ' in dist/');
