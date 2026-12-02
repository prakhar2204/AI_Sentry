// Local Vite-only visual fixture; not an application entry point or production auth.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import '../src/styles/workspace.css';
import { CloudLoginPanel } from '../src/components/deploy/CloudLoginPanel';
import type { CloudProvider } from '../src/services/cloudAuthService';

let missing = false;
let cancel: (() => void) | undefined;
window.electronAPI = {
  onCloudAuthProgress: () => () => {},
  openExternal: async () => {},
  cloudAuth: async ({ provider, action, options }: any) => {
    const id = { provider, identity: provider === 'aws' ? 'arn:aws:iam::123456789012:user/release-review' : 'reviewer@example.test',
      account: provider === 'gcp' ? 'sentryphi-review' : provider === 'azure' ? '12345678-1234-1234-1234-123456789abc' : '123456789012',
      region: { aws: 'us-east-1', azure: 'eastus', gcp: 'us-central1' }[provider as CloudProvider] };
    if (action === 'install_cli') { await new Promise(resolve => setTimeout(resolve, 1800)); missing = false; return { ok: true, result: { available: true, can_install: true, version: 'fixture', message: 'Tools installed and verified (fixture). No restart needed.' } }; }
    if (action === 'check_cli') return { ok: true, result: { available: !missing, can_install: true, implemented: true, version: 'fixture',
      message: missing ? 'Install the official tools to continue.' : 'Official provider CLI is ready (fixture).',
      install_url: 'https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html' } };
    if (action === 'login') return new Promise(resolve => {
      const timer = setTimeout(() => resolve({ ok: true, result: id }), 6000);
      cancel = () => { clearTimeout(timer); resolve({ ok: false, message: 'Sign-in cancelled.' }); };
    });
    if (action === 'cancel') { cancel?.(); return { ok: true }; }
    if (action === 'list_scopes') return { ok: true, result: [{ id: id.account, name: 'Review account' }] };
    if (action === 'prepare_deployment') return { ok: true, result: { ready: true, message: 'Azure ML extension ready (fixture).' } };
    return { ok: true, result: action === 'select_scope' ? options : id };
  },
} as any;
function Preview() {
  const [provider, setProvider] = useState<CloudProvider>('aws');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState('');
  return <main style={{ maxWidth: 1040, margin: '0 auto', padding: '28px 32px' }}>
    <p style={{ color: '#ffcb7b' }}>LOCAL VERIFICATION — simulated accounts; no provider login or deployment</p>
    <div style={{ display: 'flex', gap: 16, margin: '16px 0' }}>
      {(['aws', 'azure', 'gcp'] as const).map(p => <button key={p} className="deploy-flow__btn" onClick={() => { setProvider(p); setResult(''); }}>{p.toUpperCase()}</button>)}
      <button className="deploy-flow__btn" onClick={() => { missing = !missing; setRevision(v => v + 1); }}>Toggle missing CLI</button>
    </div>
    <CloudLoginPanel key={provider + revision} provider={provider} initialRegion={{ aws: 'us-east-1', azure: 'eastus', gcp: 'us-central1' }[provider]}
      onConfirmed={identity => setResult('Confirmed ' + identity.account + ' — ready for plan review (fixture).')} onBack={() => setResult('Returned to provider comparison (fixture).')} />
    {result && <p role="status">{result}</p>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
