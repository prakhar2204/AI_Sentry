'use strict';
// Exercise the actual Windows terminal wrapper with cmd exit fixtures only.
// No provider CLI, browser, account or credential files are accessed.
const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {spawn}=require('node:child_process');
const {AwsCloudAuth}=require('../electron/cloud-auth.cjs');
(async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sentryphi-terminal-check-'));
  const auth=new AwsCloudAuth(root,{
    resolveExecutable:()=>path.join(process.env.SystemRoot,'System32','cmd.exe'),
    spawn:(exe,args,options)=>spawn(exe,args.map(a=>a.replace('-WindowStyle Normal','-WindowStyle Hidden')),options),
  });
  try {
    await auth.run(['/d','/c','exit','0'],{remote:true,login:true,timeoutMs:20000});
    await assert.rejects(auth.run(['/d','/c','exit','7'],{remote:true,login:true,timeoutMs:20000}),{code:'LOGIN_FAILED'});
    console.log('PASS: real Windows remote wrapper propagates success and failure; no cloud access');
  } finally { auth.dispose();fs.rmdirSync(root); }
})().catch(error=>{console.error(error.code,error.message);process.exitCode=1;});
