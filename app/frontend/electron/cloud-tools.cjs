'use strict';
// Public executable discovery only. Never inspect cloud credential stores.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const NAMES = { aws: 'aws', azure: 'az', gcp: 'gcloud' };
function windowsTool(name, env = process.env) {
  return path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', name);
}
function registeredPath(env = process.env) {
  const values = [];
  for (const key of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) {
    const result = cp.spawnSync(windowsTool('reg.exe', env), ['query', key, '/v', 'Path'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const value = result.stdout?.match(/\s+Path\s+REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i)?.[1];
    if (value) values.push(value.replace(/%([^%]+)%/g, (s, name) => Object.entries(env).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] || s));
  }
  return values.join(';');
}
function discoverCli(provider, { env = process.env, platform = process.platform, exists = p => { try { return fs.statSync(p).isFile(); } catch { return false; } }, registryPath = registeredPath } = {}) {
  const name = NAMES[provider];
  if (!name) throw new Error('Unknown cloud provider');
  const p = platform === 'win32' ? path.win32 : path.posix;
  const directories = [];
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA;
    if (local) directories.push(...({
      aws: [p.join(local, 'Programs', 'Amazon', 'AWSCLIV2')],
      azure: [], gcp: [p.join(local, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin')],
    }[provider]));
    for (const root of [env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
      directories.push(p.join(root, ...({ aws: ['Amazon', 'AWSCLIV2'], azure: ['Microsoft SDKs', 'Azure', 'CLI2', 'wbin'], gcp: ['Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'] }[provider])));
    }
  }
  const inherited = Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1] || '';
  directories.push(...inherited.split(platform === 'win32' ? ';' : ':'));
  const names = platform === 'win32' ? [name + (provider === 'aws' ? '.exe' : '.cmd'), name + '.exe'] : [name];
  function search(dirs) {
    for (const dir of dirs) {
      const clean = dir.trim().replace(/^"|"$/g, '');
      if (!p.isAbsolute(clean)) continue; // Never search current directory.
      for (const filename of names) { const full = p.join(clean, filename); if (exists(full)) return full; }
    }
    return null;
  }
  return search(directories) || (platform === 'win32' ? search(registryPath(env).split(';')) : null);
}
module.exports = { discoverCli, windowsTool, registeredPath, NAMES };
