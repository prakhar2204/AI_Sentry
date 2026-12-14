'use strict';
// Provider CLIs own browser callbacks, tokens, refresh and credential files.
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { discoverCli, windowsTool } = require('./cloud-tools.cjs');
const INFO = {
  aws: { executable: 'aws', region: 'us-east-1', install_url: 'https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html' },
  azure: { executable: 'az', region: 'eastus', install_url: 'https://learn.microsoft.com/en-us/cli/azure/install-azure-cli' },
  gcp: { executable: 'gcloud', region: 'us-central1', install_url: 'https://cloud.google.com/sdk/docs/install' },
};
class CloudAuthError extends Error { constructor(code, message) { super(message); this.code = code; } }
const fail = (code, message) => new CloudAuthError(code, message);

function isolatedEnvironment(provider, root, parent = process.env, profile = 'sentryphi-console') {
  const env = { ...parent };
  for (const key of Object.keys(env)) {
    if (/^(AWS_|AZURE_|CLOUDSDK_|GOOGLE_APPLICATION_CREDENTIALS$|GOOGLE_OAUTH_ACCESS_TOKEN$|GCLOUD_|BOTO_CONFIG$|BOTO_PATH$)/i.test(key)) delete env[key];
  }
  const directory = path.resolve(root, provider);
  if (provider === 'aws') Object.assign(env, {
    HOME: path.join(directory, 'home'), USERPROFILE: path.join(directory, 'home'),
    AWS_CONFIG_FILE: path.join(directory, 'config'), AWS_SHARED_CREDENTIALS_FILE: path.join(directory, 'credentials'),
    AWS_LOGIN_CACHE_DIRECTORY: path.join(directory, 'login-cache'), AWS_PROFILE: profile, AWS_DEFAULT_PROFILE: profile,
    AWS_PAGER: '', AWS_CLI_AUTO_PROMPT: 'off', AWS_EC2_METADATA_DISABLED: 'true',
  });
  if (provider === 'azure') Object.assign(env, {
    AZURE_CONFIG_DIR: directory, AZURE_CORE_ENABLE_BROKER_ON_WINDOWS: 'false',
    AZURE_CORE_ENABLE_BROKER_ON_MAC: 'false', AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off',
    AZURE_CORE_COLLECT_TELEMETRY: 'false', AZURE_EXTENSION_USE_DYNAMIC_INSTALL: 'no',
  });
  if (provider === 'gcp') Object.assign(env, {
    CLOUDSDK_CONFIG: directory, CLOUDSDK_CORE_DISABLE_PROMPTS: '1', CLOUDSDK_CORE_DISABLE_USAGE_REPORTING: 'true',
  });
  return env;
}
function classify(stderr, login) {
  const aad = stderr.match(/AADSTS\d+/i)?.[0]?.toUpperCase();
  if (/no subscriptions|no subscription|doesn't have any subscriptions/i.test(stderr))
    return fail('NO_SUBSCRIPTION', 'Azure sign-in completed, but this identity has no accessible subscription. Select the correct tenant or activate a subscription in the Azure portal.');
  if (aad) {
    const reason = ({AADSTS50020:'This account is not a member of the selected Azure tenant. Choose another tenant or ask its administrator for access.',
      AADSTS50076:'Your organization requires multifactor authentication. Complete the browser prompts.',
      AADSTS53003:'Your organization’s Conditional Access policy blocked this sign-in. Ask its administrator which sign-in method is allowed.',
      AADSTS65001:'Your organization requires consent for Azure CLI. Ask its administrator to approve access.',
      AADSTS700016:'Azure rejected the client application for this tenant. Check the tenant and update the official CLI.',
      AADSTS9002332:'This account type is not supported by the selected tenant. Use the Azure account associated with your subscription.'})[aad];
    return fail('AZURE_IDENTITY_ERROR', (reason || 'Azure rejected this sign-in. Use this reference with your tenant administrator or try another-device sign-in.') + ' Reference: ' + aad + '.');
  }
  if (/authentication_canceled|user.cancel|consent.*denied|access_denied/i.test(stderr)) return fail('LOGIN_CANCELLED', 'The provider sign-in or consent was cancelled. Retry and complete the browser prompts.');
  if (/certificate|CERTIFICATE_VERIFY_FAILED|proxy|connection.*(failed|refused)|unable to resolve|NameResolution/i.test(stderr)) return fail('PROVIDER_NETWORK', 'The provider CLI could not reach its sign-in service. Check your network, proxy and trusted certificates.');
  if (/SignInLocalDevelopmentAccess|signin:.*(Create|OAuth)|signin:AuthorizeOAuth2Access/i.test(stderr))
    return fail('MISSING_POLICY', 'Ask your AWS administrator to grant SignInLocalDevelopmentAccess to the identity you use to sign in.');
  if (/expired|invalid_grant|reauth|ExpiredToken|InvalidClientTokenId|please run.*login|not logged in/i.test(stderr))
    return fail('EXPIRED_SESSION', 'Your cloud session has expired. Sign in again and confirm your account.');
  if (/not recognized|not found|ENOENT/i.test(stderr)) return fail('CLI_MISSING', 'Provider tools are missing or damaged. Use Install / repair tools, then check again.');
  return fail(login ? 'LOGIN_FAILED' : 'PROVIDER_FAILED', login
    ? 'Sign-in did not complete. Retry in your system browser; check account access or use another-device sign-in.'
    : 'The provider could not verify this request. Check your account access, network and selected subscription or project.');
}
class CloudAuth {
  constructor(provider, root, options = {}) {
    if (!INFO[provider] || !root) throw new Error('An isolated cloud session directory is required');
    this.provider = provider; this.root = path.resolve(root); this.options = options;
    this.spawn = options.spawn || cp.spawn;
    this.mkdir = options.mkdir || fs.mkdirSync; this.remove = options.remove || fs.rmSync;
    this.platform = options.platform || process.platform;
    this.onProgress = options.onProgress || (() => {});
    this.profile = 'sentryphi-console'; this.region = INFO[provider].region;
    this.scope = null; this.identity = null; this.active = null; this.children = new Set();
    this.cliCache = null; this.cliCheck = null;
  }
  env() { return isolatedEnvironment(this.provider, this.root, this.options.env || process.env, this.profile); }
  executable() {
    const executable = (this.options.resolveExecutable || discoverCli)(this.provider, { env: this.options.env || process.env, platform: this.platform });
    if (!executable) throw fail('CLI_MISSING', 'The official ' + INFO[this.provider].executable + ' CLI is not installed. Select Install tools to set it up here.');
    return executable;
  }
  progress(stage, message) { this.onProgress({ provider: this.provider, stage, message }); }
  prepare() {
    this.mkdir(path.join(this.root, this.provider), { recursive: true, mode: 0o700 });
    if (this.provider === 'aws') this.mkdir(path.join(this.root, 'aws', 'home'), { recursive: true, mode: 0o700 });
  }
  clearCache() {
    // Fixed provider child of a main-process session root, never renderer input.
    const target = path.resolve(this.root, this.provider);
    if (path.dirname(target) !== this.root || !INFO[path.basename(target)]) throw new Error('Invalid session directory');
    this.remove(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
  kill(child) {
    if (this.options.killTree) return this.options.killTree(child);
    if (this.platform === 'win32' && child.pid) {
      cp.spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    } else child.kill();
  }
  async run(args, { json = false, login = false, remote = false, timeoutMs = 60000 } = {}) {
    if (this.active?.signal.aborted) throw this.active.signal.reason;
    this.prepare();
    let exe = this.executable(), argv = args;
    // Windows az/gcloud use .cmd launchers. Reject shell metacharacters.
    if (this.platform === 'win32' && this.provider !== 'aws' && !remote) {
      if ([exe, ...args].some(a => /["&|<>^%\r\n!]/.test(a))) throw fail('INVALID_SCOPE', 'Unsupported character in cloud settings or the CLI installation path.');
      const launcher = /\.(cmd|exe)$/i.test(exe) ? exe : exe + '.cmd';
      argv = ['/d', '/s', '/c', '"' + [launcher, ...args].map(a => '"' + a + '"').join(' ') + '"']; exe = windowsTool('cmd.exe');
    }
    if (remote) {
      if (this.platform !== 'win32') throw fail('REMOTE_UNAVAILABLE', 'Another-device sign-in is available on Windows. Use browser sign-in on this system.');
      const quote = s => "'" + s.replace(/'/g, "''") + "'";
      const command = '& ' + quote(exe) + ' ' + args.map(quote).join(' ') + '; exit $LASTEXITCODE';
      const encoded = Buffer.from(command, 'utf16le').toString('base64');
      // User explicitly selected interactive terminal login. Codes stay in CLI.
      const script = "$p=Start-Process powershell.exe -ArgumentList '-NoProfile','-EncodedCommand','" + encoded + "' -WindowStyle Normal -PassThru -Wait; exit $p.ExitCode";
      exe = 'powershell.exe'; argv = ['-NoProfile', '-NonInteractive', '-Command', script];
    }
    return new Promise((resolve, reject) => {
      let stdout = '', stderr = '', done = false, child;
      const signal = this.active?.signal;
      const finish = (err, value) => {
        if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort);
        if (child) this.children.delete(child);
        err ? reject(err) : resolve(value);
      };
      const stop = err => { finish(err); if (child) this.kill(child); };
      const abort = () => stop(signal.reason);
      const timer = setTimeout(() => stop(fail('TIMEOUT', 'Cloud sign-in or verification timed out. Close the old login tab and retry.')), timeoutMs);
      const env = this.env();
      if (remote && this.provider === 'gcp') env.CLOUDSDK_CORE_DISABLE_PROMPTS = '0';
      try { child = this.spawn(exe, argv, { env, shell: false, windowsHide: true,
        windowsVerbatimArguments: path.basename(exe).toLowerCase() === 'cmd.exe', stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch { finish(fail('CLI_START_FAILED', 'Windows could not start the installed provider CLI. Use Install / repair tools and check antivirus or application-control restrictions.')); return; }
      this.children.add(child); signal?.addEventListener('abort', abort, { once: true });
      child.stdout.on('data', data => {
        if (!login && !remote) stdout += data.toString();
        if (stdout.length > 4 * 1024 * 1024) stop(fail('INVALID_RESPONSE', 'Provider response exceeded the supported size.'));
      });
      child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-16384); });
      child.on('error', err => finish(fail(err.code === 'ENOENT' || /ENOENT/.test(err.message) ? 'CLI_MISSING' : 'CLI_START_FAILED', 'The provider CLI could not start. Use Install / repair tools, then check again.')));
      child.once('exit', code => {
        // Login output is deliberately discarded. A browser launched by a CLI
        // can inherit its pipe handles, delaying `close` after the CLI exited.
        // The successful process exit is sufficient; whoami still verifies it.
        if (login && code === 0 && !done) {
          finish(null, '');
          child.stdout.destroy?.(); child.stderr.destroy?.();
        }
      });
      child.on('close', code => {
        if (done) return;
        if (code !== 0) { finish(classify(stderr, login)); return; }
        if (!json) { finish(null, stdout); return; }
        try { finish(null, JSON.parse(stdout)); }
        catch { finish(fail('INVALID_RESPONSE', 'The provider returned an invalid identity response. Retry sign-in.')); }
      });
    });
  }
  async check_cli({ force = false } = {}) {
    if (this.cliCheck) return this.cliCheck;
    if (!force && this.cliCache && Date.now() - this.cliCache.time < 120000) {
      try { if (this.executable() === this.cliCache.value.executable_path) return this.cliCache.value; } catch { this.cliCache = null; }
    }
    this.cliCheck = this.inspect_cli();
    try { const result = await this.cliCheck; if (result.available) this.cliCache = {time:Date.now(),value:result}; else this.cliCache = null; return result; }
    finally { this.cliCheck = null; }
  }
  async inspect_cli() {
    const info = { provider: this.provider, implemented: true, can_install: this.platform === 'win32', ...INFO[this.provider] };
    try {
      const raw = await this.run(this.provider === 'azure' ? ['version', '--output', 'json'] : this.provider === 'gcp' ? ['version', '--format=json'] : ['--version'], {timeoutMs:20000});
      const version = this.provider === 'aws' ? raw.match(/aws-cli\/(\d+\.\d+\.\d+)/)?.[1]
        : JSON.parse(raw)[this.provider === 'azure' ? 'azure-cli' : 'Google Cloud SDK'];
      if (!version) throw fail('CLI_OLD', 'The CLI version could not be identified. Install the current official release.');
      if (this.provider === 'aws') {
        const [major, minor] = version.split('.').map(Number);
        if (major < 2 || (major === 2 && minor < 32)) return { ...info, available: false, version, minimum_version: '2.32.0', code: 'CLI_OLD', message: 'Upgrade AWS CLI to 2.32.0 or newer for official browser sign-in.' };
      }
      return { ...info, available: true, version, executable_path: this.executable(), code: 'READY', message: 'Official CLI ' + version + ' is ready.' };
    } catch (error) {
      if (error.code === 'CANCELLED' || error.code === 'TIMEOUT') throw error;
      return { ...info, available: false, code: error.code || 'CLI_MISSING', message: error.message || 'Install the official cloud CLI.' };
    }
  }
  async login(options = {}) {
    if (this.active) throw fail('LOGIN_BUSY', 'A sign-in is already running. Cancel it before starting another.');
    this.region = options.region || INFO[this.provider].region;
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(this.region)) throw fail('INVALID_SCOPE', 'Enter a valid provider region.');
    this.scope = null; this.identity = null;
    const controller = new AbortController(); this.active = controller;
    const timer = setTimeout(() => controller.abort(fail('TIMEOUT', 'Sign-in timed out. Close the old browser tab and retry.')), this.options.timeoutMs || 300000);
    let browserStarted = false;
    try {
      const status = await this.check_cli();
      if (!status.available) throw fail(status.code, status.message);
      this.clearCache(); this.prepare();
      this.progress('browser', options.remote ? 'Complete sign-in in the official CLI terminal. The app will return after verification.' : 'Sign in on the provider page in your system browser. This window will return after verification.');
      browserStarted = true;
      await this.startLogin(options);
      browserStarted = false;
      this.progress('validating', 'Sign-in completed. Verifying your cloud identity and available accounts…');
      this.identity = await this.whoami();
      this.progress('verified', 'Identity verified. Choose and confirm the deployment account.');
      return this.identity;
    } catch (error) {
      this.scope = null; this.identity = null;
      try { this.clearCache(); } catch { /* normal exit retries cleanup */ }
      if (error.code === 'TIMEOUT' && browserStarted && !options.remote && this.provider === 'aws') {
        throw fail('BROWSER_CALLBACK_TIMEOUT', 'AWS CLI did not finish the browser sign-in. If you already approved it, the browser callback or provider response may be blocked. Close the old login tab and use official CLI recovery below; no reinstall is needed.');
      }
      throw error;
    } finally { clearTimeout(timer); this.active = null; }
  }
  cancel() { this.scope = null; this.active?.abort(fail('CANCELLED', 'Sign-in cancelled. You can close the provider login tab.')); return { cancelled: true }; }
  async select_scope(selection) {
    if (this.active) throw fail('LOGIN_BUSY', 'Wait for sign-in to finish.');
    if (!this.identity) throw fail('NOT_AUTHENTICATED', 'Sign in first.');
    if (!selection.account) throw fail('INVALID_SCOPE', 'Choose a deployment account.');
    const actual = await this.whoami({ account: selection.account });
    if (actual.identity !== this.identity.identity || selection.identity !== actual.identity || selection.account !== actual.account || selection.region !== this.region)
      throw fail('IDENTITY_CHANGED', 'Account or region changed. Sign in and confirm your settings again.');
    this.scope = { ...actual, region: this.region }; return this.scope;
  }
  async require_confirmed_scope(region) {
    if (!this.scope || region && region !== this.scope.region) throw fail('SCOPE_UNCONFIRMED', 'Sign in and confirm your cloud account and region first.');
    const confirmed = this.scope;
    try {
      const actual = await this.whoami({ account: confirmed.account });
      if (actual.identity !== confirmed.identity || actual.account !== confirmed.account || actual.tenant !== confirmed.tenant)
        throw fail('IDENTITY_CHANGED', 'Cloud identity changed. Sign in and confirm the account again.');
      return confirmed;
    } catch (error) { this.scope = null; throw error; }
  }
  async logout() {
    if (this.active) throw fail('LOGIN_BUSY', 'Cancel the current sign-in before signing out.');
    this.scope = null; this.identity = null;
    let failed = false;
    try {
      const commands = this.provider === 'gcp' ? [['auth', 'application-default', 'revoke', '--quiet'], ['auth', 'revoke', '--all', '--quiet']]
        : [this.provider === 'azure' ? ['logout'] : this.profile === 'sentryphi-sso' ? ['sso', 'logout'] : ['logout', '--profile', this.profile]];
      for (const args of commands) {
        try { await this.run(args, { login: true }); } catch { failed = true; }
      }
    } finally { this.clearCache(); }
    if (failed) throw fail('LOGOUT_INCOMPLETE', 'The local session was removed, but provider revocation could not be confirmed. Check your network or provider account security settings.');
    return { logged_out: true };
  }
  async prepare_deployment() { return { ready: true, message: 'Provider tools are ready.' }; }
  dispose() { this.cancel(); for (const child of this.children) this.kill(child); this.clearCache(); }
}
class AwsCloudAuth extends CloudAuth {
  constructor(root, options) { super('aws', root, options); }
  async startLogin(options) {
    this.profile = options.mode === 'sso' ? 'sentryphi-sso' : 'sentryphi-console';
    const configure = (key, value) => this.run(['configure', 'set', key, value, '--profile', this.profile]);
    await configure('region', this.region);
    let args = ['login', '--profile', this.profile, '--region', this.region, '--no-cli-pager'];
    if (options.mode === 'sso') {
      if (!/^https:\/\/[a-zA-Z0-9-]+\.awsapps\.com\/start\/?$/.test(options.start_url || '') || !/^\d{12}$/.test(options.account || '') || !/^[\w+=,.@-]{1,128}$/.test(options.role || '') || !/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(options.sso_region || this.region))
        throw fail('INVALID_SCOPE', 'Enter the Identity Center start URL, 12-digit account, permission-set role and SSO region.');
      for (const [key, value] of Object.entries({ sso_start_url: options.start_url, sso_region: options.sso_region || this.region, sso_account_id: options.account, sso_role_name: options.role })) await configure(key, value);
      args = ['sso', 'login', '--profile', this.profile];
      if (options.remote) args.push('--use-device-code');
    } else if (options.remote) args.push('--remote');
    await this.run(args, { login: true, remote: !!options.remote, timeoutMs: this.options.timeoutMs || 300000 });
  }
  async whoami() {
    const value = await this.run(['sts', 'get-caller-identity', '--profile', this.profile, '--region', this.region, '--output', 'json', '--no-cli-pager'], { json: true });
    if (!/^\d{12}$/.test(value.Account || '') || !/^arn:aws[^:]*:(iam|sts):/.test(value.Arn || '')) throw fail('INVALID_IDENTITY', 'AWS did not return a valid account identity.');
    return { provider: 'aws', account: value.Account, identity: value.Arn, user_id: value.UserId, region: this.region, profile: this.profile };
  }
  async list_scopes() { const v = await this.whoami(); return [{ id: v.account, name: v.account }]; }
}
class AzureCloudAuth extends CloudAuth {
  constructor(root, options) { super('azure', root, options); }
  async prepare_deployment() {
    if (this.active) throw fail('LOGIN_BUSY', 'Wait for sign-in to finish.');
    try {
      await this.run(['extension', 'show', '--name', 'ml', '--output', 'none']);
      return { ready: true, message: 'Azure ML tools are ready.' };
    } catch (error) { if (error.code !== 'PROVIDER_FAILED' && error.code !== 'CLI_MISSING') throw error; }
    this.progress('preparing', 'Installing the official Azure ML extension for this session. This can take a few minutes…');
    await this.run(['extension', 'add', '--name', 'ml', '--yes', '--output', 'none'], { timeoutMs: 180000 });
    return { ready: true, message: 'Azure ML deployment extension is installed for this session.' };
  }
  async startLogin(options) {
    const args = ['login', '--allow-no-subscriptions', '--output', 'none'];
    if (options.remote) args.push('--use-device-code');
    if (options.tenant) {
      if (!/^[a-zA-Z0-9.-]{1,128}$/.test(options.tenant)) throw fail('INVALID_SCOPE', 'Enter a valid Azure tenant ID or domain.');
      args.push('--tenant', options.tenant);
    }
    await this.run(args, { login: true, remote: !!options.remote, timeoutMs: this.options.timeoutMs || 300000 });
  }
  async list_scopes() {
    const values = await this.run(['account', 'list', '--all', '--output', 'json'], { json: true });
    if (!Array.isArray(values)) throw fail('INVALID_RESPONSE', 'Azure subscriptions could not be read.');
    return values.filter(v => v.state === 'Enabled' && !/tenant level account/i.test(v.name || '')).map(v => ({ id: v.id, name: v.name, tenant: v.tenantId }));
  }
  async whoami({ account } = {}) {
    const args = ['account', 'show', '--output', 'json'];
    if (account) {
      if (!/^[\da-f-]{36}$/i.test(account)) throw fail('INVALID_SCOPE', 'Choose a valid Azure subscription.');
      args.push('--subscription', account);
    }
    const value = await this.run(args, { json: true });
    if (!/^[\da-f-]{36}$/i.test(value.id || '') || !value.user?.name || value.state !== 'Enabled') throw fail('NO_SUBSCRIPTION', 'No enabled Azure subscription is available for this login.');
    if (/tenant level account/i.test(value.name || '')) {
      if (account) throw fail('NO_SUBSCRIPTION', 'Choose an enabled Azure subscription, not a tenant-only account.');
      return {provider:'azure',account:'',identity:value.user.name,tenant:value.tenantId,region:this.region,
        notice:'Signed in successfully. This tenant has no accessible subscription. Add a subscription or enter an existing subscription ID before deployment.'};
    }
    // account show reads cached metadata; ARM proves that the session works.
    await this.run(['rest', '--method', 'get', '--url', 'https://management.azure.com/subscriptions/' + value.id + '?api-version=2020-01-01', '--output', 'none']);
    return { provider: 'azure', account: value.id, identity: value.user.name, tenant: value.tenantId, region: this.region };
  }
}
class GcpCloudAuth extends CloudAuth {
  constructor(root, options) { super('gcp', root, options); }
  async startLogin(options) {
    const remoteArgs = options.remote ? ['--no-launch-browser'] : [];
    await this.run(['auth', 'login', '--force', '--brief', ...remoteArgs], { login: true, remote: !!options.remote, timeoutMs: this.options.timeoutMs || 300000 });
    const user = await this.activeAccount();
    this.progress('browser', 'Google CLI access is connected. Complete the second official Google consent for application credentials.');
    await this.run(['auth', 'application-default', 'login', user, '--disable-quota-project', ...remoteArgs], { login: true, remote: !!options.remote, timeoutMs: this.options.timeoutMs || 300000 });
  }
  async activeAccount() {
    const values = await this.run(['auth', 'list', '--filter=status:ACTIVE', '--format=json'], { json: true });
    if (!Array.isArray(values) || values.length !== 1 || !/^[^\s<>"&|]+@[^\s<>"&|]+$/.test(values[0].account || '')) throw fail('NOT_AUTHENTICATED', 'Google Cloud did not return an active user account.');
    return values[0].account;
  }
  async list_scopes() {
    const values = await this.run(['projects', 'list', '--filter=lifecycleState:ACTIVE', '--format=json'], { json: true });
    if (!Array.isArray(values)) throw fail('INVALID_RESPONSE', 'Google Cloud projects could not be read.');
    return values.map(v => ({ id: v.projectId, name: v.name || v.projectId }));
  }
  async whoami({ account } = {}) {
    const identity = await this.activeAccount();
    if (!account) account = (await this.list_scopes())[0]?.id || '';
    if (account) {
      if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(account)) throw fail('INVALID_SCOPE', 'Enter a valid Google Cloud project ID.');
      const project = await this.run(['projects', 'describe', account, '--format=json'], { json: true });
      if (project.projectId !== account || project.lifecycleState !== 'ACTIVE') throw fail('INVALID_SCOPE', 'Choose an active project available to this account.');
    }
    return { provider: 'gcp', account, identity, region: this.region };
  }
}
module.exports = { CloudAuth, AwsCloudAuth, AzureCloudAuth, GcpCloudAuth, CloudAuthError, isolatedEnvironment };
