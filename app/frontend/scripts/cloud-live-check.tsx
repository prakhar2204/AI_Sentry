// Development-only acceptance screen using the real preload and auth component.
// No deployment commands or fabricated account data.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import '../src/styles/workspace.css';
import { CloudLoginPanel } from '../src/components/deploy/CloudLoginPanel';
function Check() {
  const [confirmed, setConfirmed] = useState(false);
  const selected=new URLSearchParams(location.search).get('provider');
  const provider=selected==='aws'?'aws':selected==='azure'?'azure':'gcp';
  return <main className="deploy-flow" style={{maxWidth:1040,margin:'auto',padding:32}}>
    <p role="status">{{aws:'AWS',azure:'Azure',gcp:'Google Cloud'}[provider]} sign-in verification · No deployment or resource creation</p>
    <CloudLoginPanel provider={provider} initialRegion={{aws:'us-east-1',azure:'eastus',gcp:'us-central1'}[provider]} onConfirmed={()=>setConfirmed(true)} onBack={()=>window.close()}/>
    {confirmed && <p role="status">Account verified. No deployment was started. You can sign out or close this window.</p>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Check/>);
