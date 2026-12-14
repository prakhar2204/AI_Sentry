'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { discoverCli } = require('./cloud-tools.cjs');
const { CloudInstaller, installerScript } = require('./cloud-install.cjs');

for (const [provider, relative] of Object.entries({aws:'Programs\\Amazon\\AWSCLIV2\\aws.exe',gcp:'Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd'})) {
  test(provider + ' discovery works with stale PATH and standard user installation', () => {
    const expected = 'C:\\Users\\Example\\AppData\\Local\\' + relative;
    assert.equal(discoverCli(provider, { platform:'win32',env:{LOCALAPPDATA:'C:\\Users\\Example\\AppData\\Local',Path:'C:\\Windows'},exists:p=>p===expected,registryPath:()=>{throw Error('unnecessary registry read');} }), expected);
  });
}
test('Azure default installation, custom registered paths, and missing CLI', () => {
  const expected = 'C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd';
  assert.equal(discoverCli('azure',{platform:'win32',env:{ProgramFiles:'C:\\Program Files'},exists:p=>p===expected,registryPath:()=>''}),expected);
  assert.equal(discoverCli('azure',{platform:'win32',env:{},exists:p=>p==='D:\\Tools\\az.cmd',registryPath:()=> 'D:\\Tools'}),'D:\\Tools\\az.cmd');
  assert.equal(discoverCli('aws',{platform:'win32',env:{Path:'.;relative'},exists:()=>true,registryPath:()=>''}),null);
});
test('installer commands have fixed official URLs and require a valid provider signature', () => {
  for(const provider of ['aws','azure','gcp']) {
    const script = installerScript(provider,"C:\\Temp\\User's folder");
    assert.match(script,/Get-AuthenticodeSignature/);
    assert.ok(script.indexOf("$signature.Status -ne 'Valid'") < script.indexOf('Start-Process'));
    assert.match(script,/SignerCertificate.Subject/);
    assert.match(script,/User''s folder/);
    assert.ok(!script.includes('auth login') && !script.includes('gcloud init'));
  }
  assert.throws(()=>installerScript('evil', 'anything'),/Unknown/);
});
test('installer serializes setup, emits bounded stage events and cleans its own temporary files', async () => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cloud-install-test-')),events=[];
  let child, command;
  const installer=new CloudInstaller({platform:'win32',tempRoot:directory,onProgress:e=>events.push(e),spawn:(exe,args,opts)=>{
    assert.equal(opts.shell,false); assert.equal(opts.windowsHide,true);
    command=Buffer.from(args.at(-1),'base64').toString('utf16le');
    child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();return child;
  }});
  try {
    const pending=installer.install('aws');
    await assert.rejects(installer.install('azure'),{code:'INSTALL_BUSY'});
    child.stdout.emit('data',Buffer.from('STAGE:downloading\r\nSTAGE:verifying\r\nSTAGE:installing\r\nSTAGE:installed\r\n'));
    child.emit('close',0);await pending;
    assert.match(command,/awscli.amazonaws.com\/AWSCLIV2-User.msi/);
    assert.deepEqual(events.map(e=>e.stage),['setup-downloading','setup-verifying','setup-installing','setup-installed']);
    assert.equal(installer.active,null);assert.deepEqual(fs.readdirSync(directory),[]);
  } finally { fs.rmdirSync(directory); }
});
test('failed signature or declined elevation stays actionable and does not claim success', async () => {
  for(const code of ['INSTALL_SIGNATURE','INSTALL_CANCELLED','INSTALL_EXIT_1618']) {
    const installer=new CloudInstaller({platform:'win32',spawn:()=>{
      const c=new EventEmitter();c.stdout=new EventEmitter();c.stderr=new EventEmitter();
      queueMicrotask(()=>{c.stdout.emit('data',Buffer.from('ERROR:'+code+'\n'));c.emit('close',1);});return c;
    }});
    await assert.rejects(installer.install('azure'),{code});assert.equal(installer.active,null);
  }
});
