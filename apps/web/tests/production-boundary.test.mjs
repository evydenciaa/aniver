import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../src/', import.meta.url));

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (/\.(js|jsx|mjs)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

const IMPORT_RE = /(?:^|\n)\s*import\s+(?:[^'"]*from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
function extractImports(src) {
  const out = [];
  for (const m of src.matchAll(IMPORT_RE)) out.push(m[1] || m[2]);
  return out;
}

test('production entry and src/app never import src/preview', () => {
  const mainImports = extractImports(readFileSync(join(root, 'main.jsx'), 'utf8'));
  assert.ok(mainImports.every((x) => !x.includes('preview/')), 'main.jsx must not import preview');

  for (const file of walk(join(root, 'app'))) {
    const src = readFileSync(file, 'utf8');
    const imps = extractImports(src);
    assert.ok(imps.every((x) => !x.includes('preview/')), `${file} must not import preview`);
    assert.ok(!src.includes('PreviewProvider'), `${file} must not reference PreviewProvider`);
  }
});

test('public GalleryPage and WallPage never import admin or Uppy modules', () => {
  for (const name of ['GalleryPage.jsx', 'WallPage.jsx']) {
    const imps = extractImports(readFileSync(join(root, 'app', 'pages', name), 'utf8'));
    assert.ok(imps.every((x) => !x.includes('@uppy/')), `${name} must not import @uppy`);
    assert.ok(imps.every((x) => !x.includes('/admin/')), `${name} must not import admin modules`);
  }
});
