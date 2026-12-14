'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const desktop = require('../package.json');
const root = path.resolve(__dirname, '../../..');
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Windows installer, updater and backend use the same release', () => {
  assert.match(desktop.version, /^\d+\.\d+\.\d+$/);
  assert.equal(require('../package-lock.json').packages[''].version, desktop.version);
  assert.equal(desktop.build.artifactName, 'Sentryphi-Setup-${version}.${ext}');
  assert.equal(desktop.build.win.target, 'nsis');
  assert.equal(desktop.build.publish.provider, 'github');
  assert.equal(desktop.build.publish.repo, 'AI_Sentry');
  for (const file of ['pyproject.toml', 'core/pdf_report.py', 'core/report_generator.py',
    'core/report_document.py', 'ipc_server.py', 'cli/main.py']) {
    assert.ok(source('app/backend/' + file).includes('"' + desktop.version + '"'), file);
  }
  assert.ok(source('app/frontend/src/pages/ExportPage.tsx').includes('SentryPhi ' + desktop.version));
  assert.ok(fs.existsSync(path.join(root, 'app/backend/bin/llama-server.exe')));
});

test('the installer carries the project license and dependency notices', () => {
  assert.equal(desktop.license, 'MIT');
  for (const file of ['../../LICENSE', '../backend/THIRD_PARTY_LICENSES.md']) {
    assert.ok(desktop.build.extraResources.some(entry => entry.from === file));
    assert.ok(fs.existsSync(path.resolve(__dirname, '..', file)));
  }
});
