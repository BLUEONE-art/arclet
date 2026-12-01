import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const forbidden = [
  /(?:bytedance\.(?:net|com)|byted\.org|byteintl\.net|bnpm\.)/i,
  /(?:\/Users\/|\/home\/)\w+/,
  /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
];
const scan = async directory => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'artifacts'].includes(entry.name)) continue;
    const file = path.join(directory, entry.name);
    assert.ok(!entry.isSymbolicLink(), 'Do not publish symlinks: ' + file);
    if (entry.isDirectory()) await scan(file);
    else if (/\.(?:mjs|js|json|md|html|css)$/.test(entry.name) || ['LICENSE', 'NOTICE'].includes(entry.name)) {
      const source = await readFile(file, 'utf8');
      for (const pattern of forbidden) assert.ok(!pattern.test(source), 'Potential private data: ' + path.relative(root, file));
    }
  }
};
await scan(root);
const manifest = JSON.parse(await readFile(path.join(root, 'dist/manifest.json'), 'utf8'));
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
assert.equal(manifest.version, pkg.version);
assert.equal(manifest.manifest_version, 3);
assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0');
assert.ok(!manifest.permissions.includes('nativeMessaging'));
assert.ok(!manifest.permissions.includes('history'));
assert.equal(manifest.chrome_url_overrides.newtab, 'newtab.html');
const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
for (const value of Object.values(lock.packages)) if (value.resolved) assert.ok(value.resolved.startsWith('https://registry.npmjs.org/'));
for (const name of ['LICENSE', 'NOTICE', 'PRIVACY.md']) assert.equal(await readFile(path.join(root, name), 'utf8'), await readFile(path.join(root, 'dist', name), 'utf8'));
const files = await readdir(path.join(root, 'dist'));
assert.ok(!files.some(name => /audit|trace|feedback|record/i.test(name)));
console.log('Public source/dependency/manifest/notices checks passed for ' + pkg.version);
