'use strict';
// Inspect the built package without launching providers or installing the app.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const asar = require('@electron/asar');
const frontend = path.resolve(__dirname, '..');
const release = path.join(frontend, 'release');
const resources = path.join(release, 'win-unpacked/resources');
const archive = path.join(resources, 'app.asar');
const version = require('../package.json').version;
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const packed = JSON.parse(asar.extractFile(archive, 'package.json').toString());
assert.equal(packed.version, version);
const entries = asar.listPackage(archive).map(s => s.replaceAll('\\', '/'));
assert.ok(!entries.some(s => s.endsWith('.test.cjs')));
const compared = [];
for (const directory of ['electron', 'dist']) {
  for (const file of fs.readdirSync(path.join(frontend, directory), { recursive: true })) {
    const relative = directory + '/' + file.replaceAll('\\', '/');
    const source = path.join(frontend, relative);
    if (!fs.statSync(source).isFile() || file.endsWith('.test.cjs')) continue;
    assert.equal(digest(asar.extractFile(archive, path.normalize(relative))), digest(fs.readFileSync(source)), relative);
    compared.push(relative);
  }
}
const frozen = path.join(resources, 'backend/ipc_server/_internal');
const frozenSource = path.join(frozen, 'backend');
const forbidden = ['tests', 'scan_artifacts', 't2_test_output', '.pytest_cache', '.ruff_cache', '__pycache__'];
for (const base of [frozenSource, path.join(resources, 'backend_src')]) {
  for (const relative of fs.readdirSync(base, { recursive: true })) {
    assert.ok(!relative.split(/[\\/]/).some(p => forbidden.includes(p)), 'Development artifact in release: ' + relative);
    assert.ok(!/\.env(?:\.|$)|\.pyc$/.test(relative), 'Unexpected cached/config file: ' + relative);
  }
}
for (const relative of ['core/deploy/cloud_environment.py', 'core/deploy/aws_cli.py', 'core/deploy/managed_cli.py', 'core/deploy/managed_engine.py',
  'core/report_document.py', 'core/pdf_report.py', 'core/report_generator.py', 'ipc_server.py']) {
  const source = fs.readFileSync(path.resolve(frontend, '../backend', relative));
  assert.equal(digest(fs.readFileSync(path.join(frozenSource, relative))), digest(source), relative);
  assert.equal(digest(fs.readFileSync(path.join(resources, 'backend_src', relative))), digest(source), relative);
}
assert.ok(fs.existsSync(path.join(frozen, 'bin/llama-server.exe')), 'Local model runtime was not bundled');
const evidence = { version, status: 'passed', asarFilesCompared: compared.length,
  sourceMatchesFrozen: true, developerArtifactsExcluded: true, localModelRuntimeBundled: true };
fs.writeFileSync(path.resolve(frontend, '../../scan_artifacts', 'v' + version + '-package-verification.json'), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence));
