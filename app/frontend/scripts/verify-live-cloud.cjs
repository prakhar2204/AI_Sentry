'use strict';
// Run only after explicit approval for the selected provider. No resource commands.
const {app,BrowserWindow}=require('electron');
app.disableHardwareAcceleration();
const fs=require('node:fs'),path=require('node:path');
const provider=process.argv.includes('--aws')?'aws':process.argv.includes('--azure')?'azure':'gcp';
const directory=path.resolve(__dirname,'../../../scan_artifacts/live-'+provider+'-login');
fs.mkdirSync(directory,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(directory,'profile-')));
process.env.ELECTRON_DEV='1';
const auth=require('../electron/cloud-auth.cjs');
const authClass={aws:'AwsCloudAuth',azure:'AzureCloudAuth',gcp:'GcpCloudAuth'}[provider];
const Original=auth[authClass];
const recovery=process.argv.includes('--remote');
const evidence={provider,recovery,startedAt:new Date().toISOString(),liveLogin:true,resourceCreation:false,loginVerified:false,returnedToApp:false};
const write=()=>fs.writeFileSync(path.join(directory,'status.json'),JSON.stringify(evidence,null,2));
app.on('ready',()=>{evidence.appReady=true;write();});
auth[authClass]=class extends Original {
  constructor(root,options) {
    super(root,{...options,spawn:(exe,args,opts)=>{
      const child=require('node:child_process').spawn(exe,args,opts);
      if(args.includes('login')) {
        child.once('exit',code=>{evidence.providerProcessExit={code,at:new Date().toISOString()};write();});
        child.once('close',code=>{evidence.providerStreamsClosed={code,at:new Date().toISOString()};write();});
      }
      return child;
    }});
  }
  progress(stage,message) { evidence.stage=stage;write();return super.progress(stage,message); }
  async login(options) {
    try {
      const value=await super.login(options); evidence.loginVerified=true;write();
      if(provider==='aws') {
        const result=await new Promise(resolve=>{
          const child=require('node:child_process').spawn(path.resolve(__dirname,'../../../.venv/Scripts/python.exe'),
            [path.join(__dirname,'verify-live-cloud-backend.py')],{env:{...process.env,SENTRYPHI_CLOUD_AUTH_ROOT:this.root},windowsHide:true,stdio:['pipe','pipe','ignore']});
          let output='';const timer=setTimeout(()=>{child.kill();resolve({verified:false,code:'BACKEND_TIMEOUT'});},120000);
          child.stdout.on('data',data=>{output+=data.toString();});
          child.on('error',()=>{clearTimeout(timer);resolve({verified:false,code:'BACKEND_START_FAILED'});});
          child.on('close',()=>{clearTimeout(timer);try{resolve(JSON.parse(output));}catch{resolve({verified:false,code:'BACKEND_INVALID_RESPONSE'});}});
          child.stdin.on('error',()=>{});
          child.stdin.end(JSON.stringify({...value,profile:this.profile}));
        });
        evidence.backendVerification=result;write();
      }
      return value;
    }
    catch(e) { evidence.errorCode=e.code;evidence.errorMessage=e.message;write();throw e; }
  }
};
const originalFocus=BrowserWindow.prototype.focus;
BrowserWindow.prototype.focus=function(...args){
  const result=originalFocus.apply(this,args);
  if(evidence.loginVerified){evidence.returnedToApp=true;write();setTimeout(async()=>{
    if(!this.isDestroyed()) fs.writeFileSync(path.join(directory,'verified.png'),(await this.webContents.capturePage()).toPNG());
  },1500);}
  return result;
};
write();
app.on('browser-window-created',(_event,win)=>{
  evidence.windowCreated=true;write();
  win.webContents.on('did-fail-load',(_event,code)=>{evidence.loadErrorCode=code;write();});
  win.webContents.once('did-finish-load',async()=>{
      evidence.checkPageLoaded=true;write();win.show();win.focus();
      // Readiness comes from real official gcloud version, not mocked output.
      evidence.loginButtonClicked=await win.webContents.executeJavaScript(`new Promise(resolve=>{
        const start=Date.now();const timer=setInterval(()=>{
          const button=document.getElementById('cloud-login');
          if(button&&!button.disabled){clearInterval(timer);
            if(${recovery}) { const option=document.querySelector('.cloud-connect__advanced input[type=checkbox]'); if(option&&!option.checked)option.click(); }
            setTimeout(()=>button.click(),50);resolve(true);}
          else if(Date.now()-start>90000){clearInterval(timer);resolve(false);}
        },250);
      })`);
      write();
  });
});
const originalLoadURL=BrowserWindow.prototype.loadURL;
BrowserWindow.prototype.loadURL=function(url,...args){
  return originalLoadURL.call(this,url==='http://127.0.0.1:5173'?'http://127.0.0.1:5173/scripts/cloud-live-check.html?provider='+provider:url,...args);
};
require('../electron/main.cjs');
