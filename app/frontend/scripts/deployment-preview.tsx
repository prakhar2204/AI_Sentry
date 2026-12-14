// Development-only visual fixture. No provider login or resource creation.
import React, {useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import '../src/index.css';
import '../src/styles/workspace.css';
import DeployFlowPage from '../src/pages/DeployFlowPage';
import {DeployFlowProvider,useDeployFlow} from '../src/store/DeployFlowContext';
import {ReportProvider} from '../src/store/ReportContext';
const requirement={code:'BILLING_REQUIRED',title:'Link an active billing account',message:'Your model configuration and plan are ready. Google Cloud requires active project billing before creating the build, storage and Vertex AI endpoint. Link billing, then check again here.',url:'https://console.cloud.google.com/billing/linkedaccount?project=example-project'};
window.electronAPI={openExternal:async()=>{},runBackendCommand:async({command}:any)=>command==='deploy:status'
  ? {deployment_id:'sp-preview',status:'running',endpoint_url:'',resources:[],errors:[],message:'Uploading the scanned model and building the serving image.'}
  : {success:false,errors:[],warnings:[],requirements:[requirement],message:'Your plan is saved. Complete provider setup, then check again. No resources were created.'}} as any;
function Preview(){
  const {dispatch}=useDeployFlow();
  function seed(mode:string){
    dispatch({type:'SET_PROVIDER',provider:'gcp'});
    dispatch({type:'SET_PLAN',plan:{deployment_id:'sp-preview',provider:'gcp',region:'us-central1',resources:[],estimated_cost:{low_usd:180,high_usd:220},security_notes:['Authenticated endpoint'],raw_config:{}} as any});
    if(mode==='error')dispatch({type:'SET_ERROR',error:'Cloud session expired. Sign in again to resume your saved plan.'});
    else if(mode==='deploying')dispatch({type:'SET_DEPLOY_RESULT',result:{deployment_id:'sp-preview',status:'running',endpoint_url:'',resources:[],errors:[],message:'Uploading the scanned model and building the serving image.'}});
    else dispatch({type:'SET_DRY_RUN',result:{success:false,errors:[],warnings:[],requirements:[requirement],message:'Your plan is saved. Complete provider setup, then check again. No resources were created.'}});
  }
  useEffect(()=>seed('setup'),[]);
  return <><aside style={{padding:'16px 32px',color:'#ffcb7b'}}>LOCAL UI FIXTURE — no cloud access
    {['setup','error','deploying'].map(mode=><button className="deploy-flow__btn deploy-flow__btn--secondary" key={mode} onClick={()=>seed(mode)}>{mode}</button>)}
  </aside><DeployFlowPage/></>;
}
createRoot(document.getElementById('root')!).render(<ReportProvider><DeployFlowProvider><Preview/></DeployFlowProvider></ReportProvider>);
