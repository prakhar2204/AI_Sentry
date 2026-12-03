'use strict';
// Exercise the real updater against a loopback feed and real release assets.
// No GitHub calls, installer execution, installed-app edits or real user preferences.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { NsisUpdater } = require('electron-updater');
const { NodeHttpExecutor } = require('builder-util/out/nodeHttpExecutor');
const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor');
const { registerUpdates } = require('../electron/updates.cjs');
const yaml = require('js-yaml');

async function hash(file) {
  const digest = crypto.createHash('sha512');
  for await (const block of fs.createReadStream(file)) digest.update(block);
  return digest.digest('base64');
}

(async () => {
  const release = path.resolve(__dirname, '../release');
  const metadata = yaml.load(fs.readFileSync(path.join(release, 'latest.yml'), 'utf8'));
  const version = require('../package.json').version;
  assert.equal(metadata.version, version);
  const executable = `Sentryphi-Setup-${version}.exe`;
  const installer = path.join(release, executable);
  assert.equal(metadata.files[0].url, executable);
  assert.equal(metadata.files[0].size, fs.statSync(installer).size);
  assert.equal(await hash(installer), metadata.files[0].sha512);
  assert.ok(fs.statSync(installer + '.blockmap').size > 0);
  const installedConfig = path.join(release, 'win-unpacked/resources/app-update.yml');
  const feed = yaml.load(fs.readFileSync(installedConfig, 'utf8'));
  assert.equal(feed.provider, 'github');
  assert.equal(feed.owner, 'prakhar2204');
  assert.equal(feed.repo, 'AI_Sentry');
  const root = path.resolve(__dirname, '../../../scan_artifacts');
  const cache = fs.mkdtempSync(path.join(root, 'update-verification-'));
  let attemptsToInstall = 0;
  const adapter = {version:'2.0.0', name:'sentryphi-release-verification', isPackaged:true,
    appUpdateConfigPath:installedConfig, userDataPath:cache, baseCachePath:cache,
    whenReady:async () => {}, onQuit:() => {}, relaunch:() => {throw new Error('Unexpected relaunch');},
    quit:() => {throw new Error('Unexpected quit');}};
  const allowed = new Set(['latest.yml', executable, executable + '.blockmap']);
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1);
    if (!allowed.has(name)) {res.writeHead(404);res.end();return;}
    const file = path.join(release, name);
    res.writeHead(200, {'Content-Length':fs.statSync(file).size, 'Cache-Control':'no-store'});
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const updater = new NsisUpdater(null, adapter);
  const executor = new NodeHttpExecutor();
  executor.download = ElectronHttpExecutor.prototype.download;
  updater.httpExecutor = executor;
  updater.disableDifferentialDownload = true; // No old installer is cached in this isolated test.
  updater.disableWebInstaller = true;
  updater.setFeedURL({provider:'generic', url:`http://127.0.0.1:${server.address().port}/`});
  updater.quitAndInstall = () => {attemptsToInstall++; throw new Error('Installer execution forbidden in verification');};
  const states = [];
  const win = {isDestroyed:() => false, webContents:{mainFrame:{},send:(_, state) => {states.push(state.stage);}}};
  let command;
  try {
    const ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Update verification timeout')), 180000);
      updater.once('update-downloaded', info => {clearTimeout(timeout);resolve(info);});
      updater.once('error', error => {clearTimeout(timeout);reject(error);});
    });
    registerUpdates({app:{getPath:() => cache,getVersion:() => '2.0.0'},
      ipcMain:{handle:(_, fn) => {command=fn;}}, currentWindow:() => win, busy:() => true, updater});
    const info = await ready;
    const event = {sender:win.webContents, senderFrame:win.webContents.mainFrame};
    const state = await command(event, 'state');
    assert.equal(info.version, version);
    assert.equal(state.stage, 'ready');
    assert.equal(state.installOnExit, true);
    await command(event, 'install');
    assert.equal(attemptsToInstall, 0, 'Busy app must not run the installer');
    assert.equal(await hash(info.downloadedFile), metadata.files[0].sha512);
    await command(event, 'auto', false);
    assert.equal(updater.autoInstallOnAppQuit, false);
    const evidence = {version,previousVersion:adapter.version,status:'passed',
      checks:['release metadata/hash/size','bundled GitHub update config','startup check',
        'automatic real installer download','downloaded checksum','busy install guard','disable automatic install'],
      stages:[...new Set(states)],publicGitHubTest:false,installerExecuted:false,
      installerSize:metadata.files[0].size,sha512:metadata.files[0].sha512};
    fs.writeFileSync(path.join(root, `v${version}-update-verification.json`), JSON.stringify(evidence,null,2));
    // Delete only this test's downloaded copy; preserve diagnostic preferences/metadata.
    const downloaded = path.resolve(info.downloadedFile);
    assert.ok(downloaded.startsWith(path.resolve(cache) + path.sep));
    fs.unlinkSync(downloaded);
    console.log(`PASS: real ${version} update download and integrity; installation deliberately not executed`);
  } finally {
    updater.autoInstallOnAppQuit = false;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {console.error(error);process.exitCode=1;});
