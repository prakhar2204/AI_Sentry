'use strict';
// Explicitly approved Google Cloud login only. No resource/deploy commands.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const directory=path.resolve(__dirname,'../../../scan_artifacts/live-gcp-login');
fs.mkdirSync(directory,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(directory,'profile-')));
process.env.ELECTRON_DEV='1';
const auth=require('../electron/cloud-auth.cjs');
const Original=auth.GcpCloudAuth;
const evidence={provider:'gcp',liveLogin:true,resourceCreation:false,loginVerified:false,returnedToApp:false};
const write=()=>fs.writeFileSync(path.join(directory,'status.json'),JSON.stringify(evidence,null,2));
auth.GcpCloudAuth=class extends Original {
  async login(options) {
    try { const value=await super.login(options); evidence.loginVerified=true;write();return value; }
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
  win.webContents.once('did-finish-load',()=>{
    win.loadURL('http://127.0.0.1:5173/scripts/cloud-live-check.html');
    win.webContents.once('did-finish-load',async()=>{
      // Readiness comes from real official gcloud version, not mocked output.
      await win.webContents.executeJavaScript(`new Promise(resolve=>{
        const start=Date.now();const timer=setInterval(()=>{
          const button=document.getElementById('cloud-login');
          if(button&&!button.disabled){clearInterval(timer);button.click();resolve(true);}
          else if(Date.now()-start>90000){clearInterval(timer);resolve(false);}
        },250);
      })`);
    });
  });
});
require('../electron/main.cjs');
