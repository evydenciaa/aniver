import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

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

test('E12 backup-restore script is fail-closed against prod, hml, and non-disposable targets', () => {
  const e12 = readFileSync(join(repoRoot, 'scripts', 'e2e-backup-restore.sh'), 'utf8');
  assert.ok(e12.includes('ANIVER_E12_CONFIRM_DESTRUCTIVE'), 'must require explicit destructive opt-in');
  assert.ok(e12.includes('ANIVER_DISPOSABLE_TEST_ENV'), 'must verify disposable container env');
  assert.ok(e12.includes('compose.integration.yaml'), 'must restrict compose file');

  const prodCompose = readFileSync(join(repoRoot, 'deploy', 'vps', 'compose.prod.yaml'), 'utf8');
  const hmlCompose = readFileSync(join(repoRoot, 'deploy', 'vps', 'compose.hml.yaml'), 'utf8');
  assert.ok(!prodCompose.includes('ANIVER_DISPOSABLE_TEST_ENV'), 'prod compose must never set disposable flag');
  assert.ok(!hmlCompose.includes('ANIVER_DISPOSABLE_TEST_ENV'), 'hml compose must never set disposable flag');

  if (process.platform !== 'win32') {
    const cases = [
      {label: 'missing opt-in', env: {}},
      {label: 'prod project', env: {ANIVER_E12_CONFIRM_DESTRUCTIVE: 'YES_WIPE_DISPOSABLE_E2E', COMPOSE_PROJECT_NAME: 'aniver-prod'}},
      {label: 'hml project', env: {ANIVER_E12_CONFIRM_DESTRUCTIVE: 'YES_WIPE_DISPOSABLE_E2E', COMPOSE_PROJECT_NAME: 'aniver-hml'}},
      {label: 'prod compose file', env: {ANIVER_E12_CONFIRM_DESTRUCTIVE: 'YES_WIPE_DISPOSABLE_E2E', COMPOSE_FILE: 'deploy/vps/compose.prod.yaml'}},
      {label: 'non-loopback url', env: {ANIVER_E12_CONFIRM_DESTRUCTIVE: 'YES_WIPE_DISPOSABLE_E2E', ANIVER_E2E_URL: 'https://foto.etijucas.com.br'}},
    ];
    for (const c of cases) {
      const res = spawnSync('bash', [join(repoRoot, 'scripts', 'e2e-backup-restore.sh')], {
        env: {...process.env, ...c.env},
        encoding: 'utf8',
      });
      assert.equal(res.status, 2, `E12 must exit 2 for ${c.label}, got ${res.status}: ${res.stderr}`);
      assert.match(res.stderr, /BLOCKED:/, `E12 stderr must mention BLOCKED for ${c.label}`);
    }
  }
});

test('LiveBulkUpload guards against duplicate X-Aniver-Upload-Token header concatenation on Tus PATCH', () => {
  const src = readFileSync(join(root, 'app', 'admin', 'LiveBulkUpload.jsx'), 'utf8');
  assert.ok(src.includes("req.getHeader?.('X-Aniver-Upload-Token')"), 'onBeforeRequest must skip setHeader if token already attached');
  assert.ok(src.includes('withCredentials: true'), 'Tus client must include same-origin credentials');
});

test('vite config isolates react-vendor so built index.html never preloads admin-uppy or gallery-lightbox', () => {
  const viteCfg = readFileSync(join(repoRoot, 'apps', 'web', 'vite.config.js'), 'utf8');
  assert.ok(viteCfg.includes("return 'react-vendor'"), 'vite.config.js must split react-vendor cleanly');

  const distHtmlPath = join(repoRoot, 'apps', 'web', 'dist', 'index.html');
  try {
    const html = readFileSync(distHtmlPath, 'utf8');
    assert.ok(!html.includes('admin-uppy'), 'dist/index.html must never preload admin-uppy on public / or /tela');
    assert.ok(!html.includes('gallery-lightbox'), 'dist/index.html must never preload gallery-lightbox on /tela');
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
});
