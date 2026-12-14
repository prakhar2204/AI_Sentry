'use strict';
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { windowsTool } = require('./cloud-tools.cjs');
const PROVIDERS = {
  aws: { label: 'AWS', url: 'https://awscli.amazonaws.com/AWSCLIV2-User.msi', file: 'aws.msi', publisher: 'Amazon\\.com Services LLC|Amazon Web Services, Inc\\.|Amazon\\.com, Inc\\.', args: '/qn /norestart', elevated: false },
  azure: { label: 'Azure', url: 'https://aka.ms/installazurecliwindowsx64', file: 'azure.msi', publisher: 'Microsoft Corporation', args: '/qn /norestart', elevated: true },
  gcp: { label: 'Google Cloud', url: 'https://dl.google.com/dl/cloudsdk/channels/rapid/GoogleCloudSDKInstaller.exe', file: 'google.exe', publisher: 'Google LLC|Google Inc\\.', args: '/S /singleuser /noreporting /nostartmenu /nodesktop', elevated: false },
};
const error = (code, message) => Object.assign(new Error(message), { code });
const quote = s => "'" + s.replace(/'/g, "''") + "'";
// All parameters originate in main-process constants, never renderer URLs/commands.
function installerScript(provider, directory) {
  const info = PROVIDERS[provider];
  if (!info) throw error('INVALID_PROVIDER', 'Unknown cloud provider');
  const file = path.join(directory, info.file);
  return `$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
try {
  Write-Output 'STAGE:downloading'
  Invoke-WebRequest -UseBasicParsing -Uri ${quote(info.url)} -OutFile ${quote(file)} -TimeoutSec 600
  Write-Output 'STAGE:verifying'
  $signature=Get-AuthenticodeSignature -LiteralPath ${quote(file)}
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|, )O="?(?:${info.publisher})"?(?:,|$)') { Write-Output 'ERROR:INSTALL_SIGNATURE'; exit 1 }
  Write-Output 'STAGE:installing'
  ${info.file.endsWith('.msi')
    ? `$process=Start-Process -FilePath "$env:SystemRoot\\System32\\msiexec.exe" -ArgumentList ('/i "'+${quote(file)}+'" ${info.args}') ${info.elevated ? '-Verb RunAs' : '-WindowStyle Hidden'} -PassThru`
    : `$process=Start-Process -FilePath ${quote(file)} -ArgumentList ${quote(info.args)} -WindowStyle Hidden -PassThru`}
  if (-not $process.WaitForExit(1800000)) { Write-Output 'ERROR:INSTALL_TIMEOUT'; $process.WaitForExit(); exit 1 }
  $process.Refresh()
  if ($process.ExitCode -eq 0 -or $process.ExitCode -eq 3010) { Write-Output 'STAGE:installed'; exit 0 }
  Write-Output ('ERROR:INSTALL_EXIT_'+$process.ExitCode); exit 1
} catch {
  if ($_.Exception.NativeErrorCode -eq 1223) { Write-Output 'ERROR:INSTALL_CANCELLED' }
  else { Write-Output 'ERROR:INSTALL_FAILED' }
  exit 1
}`;
}
class CloudInstaller {
  constructor({ spawn = cp.spawn, platform = process.platform, tempRoot = os.tmpdir(), onProgress = () => {} } = {}) {
    this.spawn = spawn; this.platform = platform; this.tempRoot = tempRoot; this.onProgress = onProgress;
    this.active = null; this.child = null; this.installing = false;
  }
  install(provider) {
    if (this.platform !== 'win32') return Promise.reject(error('INSTALL_UNSUPPORTED', 'Use the official installation guide on this operating system.'));
    if (!PROVIDERS[provider]) return Promise.reject(error('INVALID_PROVIDER', 'Unknown cloud provider'));
    if (this.active) return Promise.reject(error('INSTALL_BUSY', 'Another provider setup is already running. Wait for it to finish.'));
    this.active = provider;
    return this.execute(provider).finally(() => { this.active = null; this.child = null; this.installing = false; });
  }
  async execute(provider) {
    const directory = fs.mkdtempSync(path.join(this.tempRoot, 'sentryphi-cli-install-'));
    const messages = {
      downloading: 'Downloading the official ' + PROVIDERS[provider].label + ' installer. This may take several minutes.',
      verifying: 'Verifying the installer signature and publisher…',
      installing: 'Installing provider tools. Approve the Windows permission prompt if shown. Keep SentryPhi open until setup finishes.',
      installed: 'Installation finished. Checking the provider CLI…',
    };
    try {
      await new Promise((resolve, reject) => {
        let done = false, buffer = '', failure = null;
        const finish = err => { if (done) return; done = true; clearTimeout(timer); err ? reject(err) : resolve(); };
        const timer = setTimeout(() => {
          // Cancel only download/verification, never interrupt Windows Installer.
          if (!this.installing) { this.kill(); finish(error('INSTALL_TIMEOUT', 'Provider download timed out. Check your connection and retry setup.')); }
        }, 12 * 60 * 1000);
        const consume = line => {
          if (line.startsWith('ERROR:')) failure = line.slice(6).trim();
          const stage = line.startsWith('STAGE:') && line.slice(6).trim();
          if (messages[stage]) {
            if (stage === 'installing') { this.installing = true; clearTimeout(timer); }
            this.onProgress({ provider, stage: 'setup-' + stage, message: messages[stage] });
          }
        };
        const encoded = Buffer.from(installerScript(provider, directory), 'utf16le').toString('base64');
        try {
          this.child = this.spawn(windowsTool('WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch { finish(error('INSTALL_START_FAILED', 'Windows could not start provider setup. Check Windows PowerShell access.')); return; }
        this.child.stdout.on('data', chunk => {
          buffer += chunk.toString(); const lines = buffer.split(/\r?\n/); buffer = lines.pop(); lines.forEach(consume);
          if (buffer.length > 4096) buffer = '';
        });
        this.child.stderr.on('data', () => {}); // Do not surface installer diagnostics.
        this.child.on('error', () => finish(error('INSTALL_START_FAILED', 'Windows blocked provider setup. Check application permissions.')));
        this.child.on('close', code => {
          if (buffer) consume(buffer);
          const messages = {
            INSTALL_SIGNATURE: 'Installer signature or publisher verification failed. Nothing was installed. Retry on a trusted network.',
            INSTALL_CANCELLED: 'Windows permission was declined. Retry setup and approve the provider installer.',
            INSTALL_EXIT_1602: 'Provider installation was cancelled. Select Install to retry.',
            INSTALL_EXIT_1618: 'Another Windows installation is running. Wait for it to finish, then retry.',
            INSTALL_TIMEOUT: 'Provider setup exceeded its time limit. Check Windows installed apps, then check again.',
          };
          finish(code === 0 ? null : error(failure || 'INSTALL_FAILED', messages[failure] || 'Provider setup failed. Check your connection, available disk space and Windows installation permissions, then retry.'));
        });
      });
    } finally {
      const resolved = path.resolve(directory);
      if (path.dirname(resolved) === path.resolve(this.tempRoot) && path.basename(resolved).startsWith('sentryphi-cli-install-')) {
        try { fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 }); } catch { /* locked installer: OS temp cleanup */ }
      }
    }
  }
  kill() {
    if (this.child?.pid && !this.installing) cp.spawnSync(windowsTool('taskkill.exe'), ['/pid', String(this.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
  }
}
module.exports = { CloudInstaller, installerScript, PROVIDERS };
