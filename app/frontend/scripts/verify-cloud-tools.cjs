'use strict';
// --install explicitly opts into real official CLI installation. Never logs in.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const archive=process.argv.includes('--archive');
const appRoot=archive?path.resolve(__dirname,'../release/win-unpacked/resources/app.asar'):path.resolve(__dirname,'..');
const {CloudInstaller}=require(path.join(appRoot,'electron/cloud-install.cjs'));
const {AwsCloudAuth,AzureCloudAuth,GcpCloudAuth}=require(path.join(appRoot,'electron/cloud-auth.cjs'));
const electronApp=process.versions.electron?require('electron').app:null;
if(electronApp) electronApp.setPath('userData',fs.mkdtempSync(path.resolve(__dirname,'../../../scan_artifacts/tools-profile-')));
(async()=>{
  const selected=process.argv.filter(a=>['aws','azure','gcp'].includes(a));
  const providers=selected.length?selected:['aws','azure','gcp'];
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sentryphi-tools-check-'));
  const results=[];
  try {
    const installer=new CloudInstaller({onProgress:event=>console.log(JSON.stringify(event))});
    for(const provider of providers) {
      const Auth={aws:AwsCloudAuth,azure:AzureCloudAuth,gcp:GcpCloudAuth}[provider];
      const auth=new Auth(root);
      try {
        const started=performance.now();
        let status=await auth.check_cli();
        const firstCheckMs=Math.round(performance.now()-started);
        if(!status.available && process.argv.includes('--install')) { await installer.install(provider); status=await auth.check_cli(); }
        const repeatStarted=performance.now();
        await auth.check_cli();
        status={...status,firstCheckMs,cachedCheckMs:Math.round(performance.now()-repeatStarted)};
        results.push(status); console.log(JSON.stringify(status));
        if(!status.available) process.exitCode=1;
      } finally { auth.dispose(); }
    }
    const output=path.resolve(__dirname,'../../../scan_artifacts/cloud-tools-'+(archive?'packaged-':'real-')+providers.join('-')+'.json');
    fs.writeFileSync(output,JSON.stringify({checkedAt:new Date().toISOString(),fromArchive:archive,liveLogin:false,results},null,2));
  } finally { fs.rmdirSync(root); }
})().catch(e=>{console.error(e.code,e.message);process.exitCode=1;}).finally(()=>{if(electronApp) electronApp.whenReady().then(()=>electronApp.exit(process.exitCode||0));});
