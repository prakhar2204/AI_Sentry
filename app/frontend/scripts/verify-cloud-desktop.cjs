'use strict';
// Real Electron window/preload/main-process IPC. Provider subprocesses are mocked;
// no provider login, credential cache or cloud resource is created.
const { app, BrowserWindow } = require('electron');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const fromArchive = process.argv.includes('--archive');
const appRoot = fromArchive ? path.resolve(__dirname, '../release/win-unpacked/resources/app.asar') : path.resolve(__dirname, '..');
const artifacts = path.resolve(__dirname, '../../../scan_artifacts', fromArchive ? 'cloud-desktop-packaged' : 'cloud-desktop');
fs.mkdirSync(artifacts, { recursive: true });
app.setPath('userData', fs.mkdtempSync(path.join(artifacts, 'profile-')));
process.env.SENTRYPHI_USE_BUILD = '1';
if (fromArchive) assert.equal(typeof require(path.join(appRoot, 'node_modules/electron-updater')).NsisUpdater, 'function');
const authModule = require(path.join(appRoot, 'electron/cloud-auth.cjs'));
const calls = [];
for (const [name, provider] of [['AwsCloudAuth', 'aws'], ['AzureCloudAuth', 'azure'], ['GcpCloudAuth', 'gcp']]) {
  const Original = authModule[name];
  authModule[name] = class extends Original {
    constructor(root, options) {
      super(root, { ...options, platform: 'linux', mkdir: () => {}, remove: () => {},
        resolveExecutable: () => ({aws:'aws',azure:'az',gcp:'gcloud'}[provider]),
        spawn: (exe, args, opts) => {
          calls.push({ provider, exe, args, shell: opts.shell });
          const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
          child.kill = () => child.emit('close', -1);
          queueMicrotask(() => {
            let value = {};
            if (args[0] === 'version') value = { 'azure-cli': '2.80.0', 'Google Cloud SDK': '548.0.0' };
            if (args[0] === 'sts') value = { Account: '123456789012', Arn: 'arn:aws:iam::123456789012:user/test', UserId: 'test' };
            if (args[0] === 'account') value = { id: '12345678-1234-1234-1234-123456789abc', state: 'Enabled', user: { name: 'test@example.test' }, tenantId: 'tenant' };
            if (args[0] === 'auth' && args[1] === 'list') value = [{ account: 'test@example.test' }];
            if (args[0] === 'projects') value = args[1] === 'list' ? [{ projectId: 'test-project' }] : { projectId: 'test-project', lifecycleState: 'ACTIVE' };
            child.stdout.emit('data', Buffer.from(args[0] === '--version' ? 'aws-cli/2.32.0' : JSON.stringify(value)));
            child.emit('close', 0);
          });
          return child;
        },
      });
    }
  };
}
let failed = false;
let focused = 0;
BrowserWindow.prototype.show = function () {};
BrowserWindow.prototype.focus = function () { focused++; };
app.on('will-quit', () => { if (failed) app.exit(1); });
const timer = setTimeout(() => { failed = true; console.error('Cloud desktop verification timed out'); app.quit(); }, 60000);
app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const results = await win.webContents.executeJavaScript(`(async () => {
        const output = [];
        for (const provider of ['aws','azure','gcp']) {
          const call = (action, options = {}) => window.electronAPI.cloudAuth({ provider, action, options });
          const cli = await call('check_cli');
          const login = await call('login');
          const confirmed = await call('select_scope', login.result);
          const logout = await call('logout');
          output.push({provider, cli, login, confirmed, logout});
        }
        return output;
      })()`);
      assert.equal(focused, 6, 'Each provider returns focus after browser completion and after identity verification');
      for (const result of results) {
        assert.equal(result.cli.result.available, true);
        assert.equal(result.login.ok, true);
        assert.equal(result.confirmed.result.account, result.login.result.account);
        assert.equal(result.logout.ok, true);
      }
      assert.ok(calls.every(c => c.shell === false));
      assert.ok(await win.webContents.executeJavaScript("document.getElementById('root').textContent.length > 100"), 'Renderer did not mount');
      // Let entry animations finish before assessing the rendered screen.
      await new Promise(resolve => setTimeout(resolve, 1200));
      fs.writeFileSync(path.join(artifacts, 'renderer.png'), (await win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(artifacts, 'verification.json'), JSON.stringify({ fromArchive, liveCloud: false, focusCount: focused, results, calls }, null, 2));
      console.log('PASS: real Electron + preload + trusted IPC; all three providers verify, confirm, return focus and sign out (mocked subprocesses).');
    } catch (error) { failed = true; console.error(error); }
    finally { clearTimeout(timer); app.quit(); }
  });
});
require(path.join(appRoot, 'electron/main.cjs'));
