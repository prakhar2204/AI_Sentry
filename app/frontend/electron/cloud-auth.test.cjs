'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { AwsCloudAuth, AzureCloudAuth, GcpCloudAuth, isolatedEnvironment } = require('./cloud-auth.cjs');
const AWS = { Account: '123456789012', Arn: 'arn:aws:iam::123456789012:user/test', UserId: 'test' };
const SUB = '12345678-1234-1234-1234-123456789abc';
function fixture(provider = 'aws', handler = () => undefined, options = {}) {
  const calls = [], events = [], removed = [], killed = [];
  const spawn = (exe, args, opts) => {
    calls.push({ exe, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 123;
    child.kill = () => { killed.push(child.pid); child.emit('close', -1); };
    queueMicrotask(() => {
      const result = handler(args, exe) || {};
      if (result.hang) return;
      if (result.exitedWithOpenPipes) { child.emit('exit',0); return; }
      if (result.missing) { child.emit('error', new Error('ENOENT')); return; }
      let output = '';
      if (args[0] === '--version') output = 'aws-cli/2.32.0 Python/3.13';
      if (args[0] === 'version') output = JSON.stringify({ 'azure-cli': '2.80.0', 'Google Cloud SDK': '548.0.0' });
      if (args[0] === 'sts') output = JSON.stringify(AWS);
      if (args[0] === 'account' && args[1] === 'show') output = JSON.stringify({ id: SUB, state: 'Enabled', user: { name: 'user@example.test' }, tenantId: 'tenant' });
      if (args[0] === 'account' && args[1] === 'list') output = JSON.stringify([{ id: SUB, name: 'Example subscription', state: 'Enabled', tenantId: 'tenant' }]);
      if (args[0] === 'auth' && args[1] === 'list') output = JSON.stringify([{ account: 'user@example.test', status: 'ACTIVE' }]);
      if (args[0] === 'projects' && args[1] === 'list') output = JSON.stringify([{ projectId: 'example-project', name: 'Example' }]);
      if (args[0] === 'projects' && args[1] === 'describe') output = JSON.stringify({ projectId: args[2], lifecycleState: 'ACTIVE' });
      child.stdout.emit('data', Buffer.from(result.output ?? output));
      if (result.stderr) child.stderr.emit('data', Buffer.from(result.stderr));
      child.emit('close', result.code || 0);
    });
    return child;
  };
  const Auth = { aws: AwsCloudAuth, azure: AzureCloudAuth, gcp: GcpCloudAuth }[provider];
  const auth = new Auth('isolated-cloud', { spawn, mkdir: () => {}, remove: p => removed.push(p),
    killTree: c => c.kill(), platform: 'linux', resolveExecutable: () => ({aws:'aws',azure:'az',gcp:'gcloud'}[provider]), onProgress: e => events.push(e), ...options });
  return { auth, calls, events, removed, killed };
}
for (const provider of ['aws', 'azure', 'gcp']) {
  test(provider + ': official sign-in, verified account, explicit confirmation, recheck, logout', async () => {
    const { auth, calls, events, removed } = fixture(provider, args => args.includes('login') ? { output: 'TOKEN_SENTINEL' } : undefined);
    assert.equal((await auth.check_cli()).available, true);
    const identity = await auth.login();
    assert.equal(identity.provider, provider);
    assert.ok(identity.account);
    await assert.rejects(auth.require_confirmed_scope(identity.region), { code: 'SCOPE_UNCONFIRMED' });
    await auth.select_scope(identity);
    assert.equal((await auth.require_confirmed_scope(identity.region)).identity, identity.identity);
    assert.ok((await auth.list_scopes()).length);
    assert.ok(calls.every(c => c.opts.shell === false));
    assert.ok(!JSON.stringify(events).includes('TOKEN_SENTINEL'));
    assert.equal(auth.credentials, undefined);
    if (provider === 'azure') {
      assert.ok(calls.some(c => c.args[0] === 'rest'));
      assert.equal(calls[0].opts.env.AZURE_CORE_LOGIN_EXPERIENCE_V2, 'off');
      assert.equal(calls[0].opts.env.AZURE_CORE_ENABLE_BROKER_ON_WINDOWS, 'false');
    }
    if (provider === 'gcp') assert.ok(calls.some(c => c.args.slice(0, 3).join(' ') === 'auth application-default login'));
    await auth.logout();
    assert.equal(auth.scope, null); assert.equal(auth.identity, null);
    assert.ok(removed.length >= 2);
  });
  test(provider + ': total timeout and cancellation settle login without leaking output', async () => {
    const timeout = fixture(provider, args => args.includes('login') ? { hang: true } : undefined, { timeoutMs: 15 });
    await assert.rejects(timeout.auth.login(), { code: provider === 'aws' ? 'BROWSER_CALLBACK_TIMEOUT' : 'TIMEOUT' });
    assert.equal(timeout.auth.active, null); assert.ok(timeout.killed.length);
    const cancelled = fixture(provider, args => args.includes('login') ? { hang: true } : undefined);
    const pending = cancelled.auth.login();
    const rejected = assert.rejects(pending, { code: 'CANCELLED' });
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(cancelled.auth.login(), { code: 'LOGIN_BUSY' });
    await assert.rejects(cancelled.auth.logout(), { code: 'LOGIN_BUSY' });
    cancelled.auth.cancel(); await rejected;
    assert.equal(cancelled.auth.active, null);
  });
  test(provider + ': identity changes invalidate confirmed scope', async () => {
    let changed = false;
    const { auth } = fixture(provider, args => {
      if (!changed) return;
      if (args[0] === 'sts') return { output: JSON.stringify({ ...AWS, Arn: AWS.Arn + 'other' }) };
      if (args[0] === 'account' && args[1] === 'show') return { output: JSON.stringify({ id: SUB, state: 'Enabled', user: { name: 'other@example.test' } }) };
      if (args[0] === 'auth' && args[1] === 'list') return { output: JSON.stringify([{ account: 'other@example.test' }]) };
    });
    await auth.select_scope(await auth.login());
    changed = true;
    await assert.rejects(auth.require_confirmed_scope(auth.region), { code: 'IDENTITY_CHANGED' });
    assert.equal(auth.scope, null);
  });
}
test('missing and old CLI have installation guidance; no login is attempted', async () => {
  for (const [version, available] of [['2.31.9', false], ['1.99.0', false], ['2.32.0', true], ['3.0.0', true]]) {
    const { auth } = fixture('aws', () => ({ output: 'aws-cli/' + version }));
    assert.equal((await auth.check_cli()).available, available);
  }
  const { auth, calls } = fixture('aws', () => ({ missing: true }));
  const status = await auth.check_cli();
  assert.equal(status.code, 'CLI_MISSING'); assert.match(status.install_url, /^https:\/\/docs.aws.amazon.com/);
  await assert.rejects(auth.login(), { code: 'CLI_MISSING' });
  assert.ok(!calls.some(c => c.args[0] === 'login'));
});
test('provider errors are classified without secrets', async () => {
  for (const [stderr, code] of [['SignInLocalDevelopmentAccess TOKEN_SENTINEL', 'MISSING_POLICY'], ['Browser closed TOKEN_SENTINEL', 'LOGIN_FAILED'], ['ExpiredToken TOKEN_SENTINEL', 'EXPIRED_SESSION']]) {
    const { auth } = fixture('aws', args => args[0] === 'login' ? { code: 1, stderr } : undefined);
    await assert.rejects(auth.login(), e => e.code === code && !e.message.includes('SENTINEL'));
  }
});

test('CLI checks coalesce, cache success and support a forced refresh', async () => {
  const { auth, calls } = fixture();
  const statuses = await Promise.all([auth.check_cli(), auth.check_cli(), auth.check_cli()]);
  assert.ok(statuses.every(s => s.available));
  assert.equal(calls.length, 1);
  await auth.check_cli(); assert.equal(calls.length, 1);
  await auth.check_cli({force:true}); assert.equal(calls.length, 2);
  auth.cliCache.time -= 120001;
  await auth.check_cli(); assert.equal(calls.length, 3);
  await auth.login();
  assert.equal(calls.filter(c => c.args[0] === '--version').length, 3);
  assert.ok(calls.some(c => c.args[0] === 'sts'));
});

test('successful login exits do not wait for browser-inherited pipe handles', async () => {
  const {auth,calls} = fixture('aws',args => args[0] === 'login' ? {exitedWithOpenPipes:true} : undefined,{timeoutMs:1000});
  const identity=await auth.login();
  assert.equal(identity.account,AWS.Account);
  assert.ok(calls.some(c=>c.args[0]==='sts'));
});

test('Azure reports provider error references without exposing provider output', async () => {
  for (const [stderr, code] of [['AADSTS53003 TOKEN_SENTINEL user@example.test', 'AZURE_IDENTITY_ERROR'],
    ['No subscriptions found for TOKEN_SENTINEL', 'NO_SUBSCRIPTION'],
    ['CERTIFICATE_VERIFY_FAILED TOKEN_SENTINEL', 'PROVIDER_NETWORK']]) {
    const {auth} = fixture('azure', args => args[0] === 'login' ? {code:1, stderr} : undefined);
    await assert.rejects(auth.login(), e => e.code === code && !e.message.includes('SENTINEL') && !e.message.includes('user@example.test'));
  }
});

test('Azure tenant-only sign-in succeeds but cannot confirm a deployment subscription', async () => {
  const tenant = {id:SUB, name:'N/A(tenant level account)', state:'Enabled', tenantId:SUB, user:{name:'user@example.test'}};
  const {auth,calls} = fixture('azure', args => {
    if (args[0] === 'account') return {output:JSON.stringify(args[1] === 'list' ? [tenant] : tenant)};
  });
  const identity = await auth.login();
  assert.equal(identity.account, '');
  assert.match(identity.notice, /no accessible subscription/);
  assert.deepEqual(await auth.list_scopes(), []);
  await assert.rejects(auth.select_scope({...identity,account:SUB}), {code:'NO_SUBSCRIPTION'});
  assert.ok(calls.find(c => c.args[0] === 'login').args.includes('--allow-no-subscriptions'));
  assert.ok(!calls.some(c => c.args[0] === 'rest'));
});
test('SSO inputs are validated and configure only the dedicated profile', async () => {
  const { auth, calls } = fixture();
  await auth.login({ mode: 'sso', start_url: 'https://example.awsapps.com/start', account: AWS.Account, role: 'Developer', sso_region: 'us-east-1' });
  assert.ok(calls.some(c => c.args.slice(0, 2).join(' ') === 'sso login'));
  assert.equal(calls.at(-1).opts.env.AWS_PROFILE, 'sentryphi-sso');
  await assert.rejects(auth.login({ mode: 'sso', start_url: 'https://evil.test' }), { code: 'INVALID_SCOPE' });
});
test('verified scopes cannot be forged by renderer metadata or different region', async () => {
  const { auth } = fixture();
  const identity = await auth.login();
  await assert.rejects(auth.select_scope({ ...identity, account: '000000000000' }), { code: 'IDENTITY_CHANGED' });
  await auth.select_scope(identity);
  await assert.rejects(auth.require_confirmed_scope('us-west-2'), { code: 'SCOPE_UNCONFIRMED' });
});
test('selected GCP project is verified, not merely copied', async () => {
  const { auth, calls } = fixture('gcp');
  const identity = await auth.login();
  await auth.select_scope({ ...identity, account: 'second-project' });
  assert.equal(auth.scope.account, 'second-project');
  assert.ok(calls.some(c => c.args.slice(0, 3).join(' ') === 'projects describe second-project'));
});
test('isolation removes all ambient provider overrides without mutating parent', () => {
  const parent = { AWS_ACCESS_KEY_ID: 'secret', aws_endpoint_url: 'evil', AZURE_CLIENT_SECRET: 'secret', CLOUDSDK_AUTH_ACCESS_TOKEN: 'secret', GOOGLE_APPLICATION_CREDENTIALS: 'secret', PATH: 'keep', USERPROFILE: 'original' };
  for (const provider of ['aws', 'azure', 'gcp']) {
    const env = isolatedEnvironment(provider, 'cloud', parent);
    assert.equal(env.AWS_ACCESS_KEY_ID, undefined); assert.equal(env.CLOUDSDK_AUTH_ACCESS_TOKEN, undefined);
    assert.equal(env.GOOGLE_APPLICATION_CREDENTIALS, undefined); assert.equal(env.PATH, 'keep');
  }
  assert.equal(parent.USERPROFILE, 'original');
});
test('Windows remote login delegates interaction to official CLI in a visible terminal', async () => {
  const { auth, calls } = fixture('aws', undefined, { platform: 'win32' });
  await auth.login({ remote: true });
  const remote = calls.find(c => c.exe === 'powershell.exe');
  assert.match(remote.args.at(-1), /-WindowStyle Normal/);
  const encoded = remote.args.at(-1).match(/'-EncodedCommand','([^']+)'/)[1];
  assert.match(Buffer.from(encoded, 'base64').toString('utf16le'), /'login'.*'--remote'/);
});
test('Windows command wrappers reject metacharacters and never use shell:true', async () => {
  const { auth, calls } = fixture('azure', () => ({ output: '{}' }), { platform: 'win32' });
  await auth.run(['version', '--output', 'json']);
  assert.ok(calls[0].exe.endsWith('cmd.exe')); assert.equal(calls[0].opts.shell, false);
  await assert.rejects(auth.run(['account', 'show', '--subscription', 'x&calc']), { code: 'INVALID_SCOPE' });
});
test('Windows executes real .cmd launchers with isolated environment', { skip: process.platform !== 'win32' }, async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sentryphi-cli-test-'));
  try {
    fs.writeFileSync(path.join(directory, 'az.cmd'), '@echo off\r\necho {"azure-cli":"2.80.0"}\r\n');
    fs.writeFileSync(path.join(directory, 'gcloud.cmd'), '@echo off\r\necho {"Google Cloud SDK":"548.0.0"}\r\n');
    const env = { ...process.env };
    const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
    env[pathKey] = directory + path.delimiter + (env[pathKey] || '');
    for (const Auth of [AzureCloudAuth, GcpCloudAuth]) {
      const auth = new Auth(path.join(directory, 'session'), { env, resolveExecutable: p => path.join(directory, (p === 'azure' ? 'az' : 'gcloud') + '.cmd') });
      assert.equal((await auth.check_cli()).available, true);
      auth.dispose();
    }
  } finally {
    assert.equal(path.dirname(directory), os.tmpdir());
    assert.ok(path.basename(directory).startsWith('sentryphi-cli-test-'));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
