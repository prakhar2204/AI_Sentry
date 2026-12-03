import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cloudAuth, type CloudIdentity, type CloudProvider, type CliStatus, type CloudScope } from '../../services/cloudAuthService';
import '../../styles/cloud-auth.css';

const LABEL = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud' };
export function CloudLoginPanel({ provider, initialRegion, onConfirmed, onBack }: {
  provider: CloudProvider; initialRegion?: string;
  onConfirmed: (identity: CloudIdentity) => void; onBack: () => void;
}) {
  const auth = useMemo(() => cloudAuth(provider), [provider]);
  const [identity, setIdentity] = useState<CloudIdentity | null>(null);
  const [cli, setCli] = useState<CliStatus | null>(null);
  const [scopes, setScopes] = useState<CloudScope[]>([]);
  const [region, setRegion] = useState(initialRegion || ({ aws: 'us-east-1', azure: 'eastus', gcp: 'us-central1' })[provider]);
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [message, setMessage] = useState('Checking official sign-in tools…');
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [remote, setRemote] = useState(false);
  const [mode, setMode] = useState<'console' | 'sso'>('console');
  const [sso, setSso] = useState({ start_url: '', account: '', role: '', sso_region: '' });
  const [tenant, setTenant] = useState('');
  const mounted = useRef(true);
  const pendingLogin = useRef(false);
  const attempt = useRef(0);

  async function checkTools(force = false) {
    setChecking(true); setError('');
    try { const result = await auth.check_cli(force); if (mounted.current) { setCli(result); setMessage(result.message); } }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (mounted.current) setChecking(false); }
  }
  async function installTools() {
    setBusy(true); setInstalling(true); setError(''); setMessage('Preparing official provider setup…');
    try {
      const result = await auth.install_cli();
      if (mounted.current) { setCli(result); setMessage(result.message); }
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (mounted.current) { setBusy(false); setInstalling(false); } }
  }
  useEffect(() => {
    mounted.current = true;
    void checkTools();
    const unsubscribe = window.electronAPI?.onCloudAuthProgress?.(event => {
      if (event.provider === provider && mounted.current) setMessage(event.message);
    });
    return () => { mounted.current = false; attempt.current++; unsubscribe?.(); if (pendingLogin.current) void auth.cancel().catch(() => {}); };
  }, [auth, provider]);

  async function login(recovery = remote) {
    const id = ++attempt.current;
    setBusy(true); setError(''); setErrorCode(''); setIdentity(null); setConfirmed(false); pendingLogin.current = true;
    try {
      const result = await auth.login({ region, mode, remote: recovery, ...sso, tenant });
      if (!mounted.current || id !== attempt.current) return;
      setIdentity(result); setAccount(result.account);
      try {
        const choices = await auth.list_scopes();
        if (mounted.current && id === attempt.current) setScopes(choices);
      } catch { if (mounted.current) setMessage('Signed in. Enter your subscription or project ID if it is not listed; access is checked before confirmation.'); }
    } catch (e) { if (mounted.current && id === attempt.current) { setError(e instanceof Error ? e.message : String(e)); setErrorCode((e as {code?:string})?.code || ''); } }
    finally { pendingLogin.current = false; if (mounted.current && id === attempt.current) setBusy(false); }
  }
  async function confirmScope() {
    if (!identity || !confirmed) return;
    setBusy(true); setError('');
    try {
      if (provider === 'azure') await auth.prepare_deployment();
      const selected = await auth.select_scope({ ...identity, account, region });
      if (mounted.current) onConfirmed(selected);
    } catch (e) { if (mounted.current) { setConfirmed(false); setError(e instanceof Error ? e.message : String(e)); } }
    finally { if (mounted.current) setBusy(false); }
  }
  async function signOut() {
    setBusy(true); setError('');
    try { await auth.logout(); setMessage('Signed out. The isolated local session has been removed.'); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { if (mounted.current) { setIdentity(null); setScopes([]); setConfirmed(false); setBusy(false); } }
  }
  async function installExtension() {
    setBusy(true); setError('');
    try { const result = await auth.prepare_deployment(); if (mounted.current) setMessage(result.message); }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (mounted.current) setBusy(false); }
  }
  const label = LABEL[provider];
  return <section className="deploy-flow__panel cloud-connect" aria-label={label + ' connection'}>
    <div className="cloud-connect__heading">
      <div><span className="cloud-connect__eyebrow">CLOUD CONNECTION</span><h2 className="deploy-flow__panel-title">{identity ? 'Confirm your account' : 'Connect to ' + label}</h2></div>
      <span className={'cloud-connect__badge' + (identity ? ' cloud-connect__badge--ready' : '')}>{identity ? 'Identity verified' : 'Official browser sign-in'}</span>
    </div>
    <ol className="cloud-connect__steps" aria-label="Connection progress">
      <li className={cli?.available ? 'is-done' : 'is-current'}><b>01</b> Prepare</li>
      <li className={identity ? 'is-done' : cli?.available ? 'is-current' : ''}><b>02</b> Sign in</li>
      <li className={identity ? 'is-current' : ''}><b>03</b> Confirm account</li>
    </ol>
    <p className="deploy-flow__panel-desc">Sign in on the official {label} website in your system browser. After verification, SentryPhi returns to the foreground with your account ready to review.</p>
    <div className="cloud-connect__status" role="status" aria-live="polite">{message}</div>
    {error && <p role="alert" className="deploy-error__message">{error}</p>}
    {!busy && errorCode === 'BROWSER_CALLBACK_TIMEOUT' && <div className="cloud-connect__status">
      <p>Recovery uses the official AWS CLI terminal. Open the link it displays, approve AWS access, then paste the returned code into that terminal only. SentryPhi will verify your account and return here.</p>
      <button className="deploy-flow__btn deploy-flow__btn--secondary" onClick={()=>{setRemote(true);void login(true);}}>Use official CLI recovery</button>
    </div>}
    {!identity && <>
      <div className="cloud-connect__tools">
        <span>{checking ? 'Checking provider tools…' : cli?.available ? 'Provider CLI ' + cli.version : 'Provider CLI setup required'}</span>
        {cli?.can_install && !cli.available && <button className="deploy-flow__btn deploy-flow__btn--primary" disabled={busy || checking} onClick={installTools}>{installing ? 'Setting up tools…' : 'Install / repair ' + label + ' tools'}</button>}
        {cli?.install_url && !cli.available && <button className="deploy-flow__btn deploy-flow__btn--ghost" onClick={() => window.electronAPI?.openExternal?.(cli.install_url!)}>Official installation guide</button>}
        <button className="deploy-flow__btn deploy-flow__btn--ghost" disabled={checking || busy} onClick={() => checkTools(true)}>Check again</button>
      </div>
      {cli && !cli.available && <p>{cli.can_install ? 'Set up the official provider tools once. SentryPhi downloads the provider installer, verifies its signature and checks the installation automatically. Windows may ask for installation permission. Setup needs internet access and disk space; no cloud account is accessed.' : 'Use the official installation guide for your operating system, then select Check again.'}</p>}
      {cli?.available && cli.executable_path && <small className="cloud-connect__tool-path">Detected: {cli.executable_path}</small>}
      <div className="deploy-auth__field">
        <label htmlFor="cloud-region">Deployment region</label>
        <input id="cloud-region" className="deploy-auth__input" value={region} disabled={busy || !!initialRegion}
          onChange={e => setRegion(e.target.value)} />
        {initialRegion && <small>Carried over from your reviewed model configuration.</small>}
      </div>
      <details className="cloud-connect__advanced">
        <summary>Sign-in options</summary>
        {provider === 'aws' && <>
          <label className="deploy-auth__field">AWS account type<select aria-label="AWS account type" value={mode} disabled={busy} onChange={e => setMode(e.target.value as 'console' | 'sso')}>
            <option value="console">AWS console account</option><option value="sso">IAM Identity Center</option></select></label>
          {mode === 'sso' && (['start_url', 'account', 'role', 'sso_region'] as const).map(key => <label className="deploy-auth__field" key={key}>
            {{ start_url: 'Identity Center start URL', account: 'AWS account ID', role: 'Permission-set role', sso_region: 'Identity Center region' }[key]}
            <input value={sso[key]} disabled={busy} onChange={e => setSso({ ...sso, [key]: e.target.value })} /></label>)}
        </>}
        {provider === 'azure' && <label className="deploy-auth__field">Tenant ID or domain (optional)<input value={tenant} disabled={busy} onChange={e => setTenant(e.target.value)} /></label>}
        <label className="cloud-connect__check"><input type="checkbox" checked={remote} disabled={busy} onChange={e => setRemote(e.target.checked)} /> Use another-device sign-in in an official CLI terminal (Windows)</label>
      </details>
      <div className="deploy-flow__actions">
        <button id="cloud-login" className="deploy-flow__btn deploy-flow__btn--primary" disabled={busy || checking || !cli?.available} onClick={()=>void login()}>
          {installing ? 'Preparing provider tools…' : busy ? 'Waiting for sign-in…' : 'Sign in with ' + label + ' (opens browser)'}
        </button>
        {busy && pendingLogin.current && <button id="cloud-login-cancel" className="deploy-flow__btn deploy-flow__btn--ghost" onClick={() => void auth.cancel().catch(e => setError(String(e)))}>Cancel sign-in</button>}
      </div>
      {busy && !installing && <p>Complete the browser prompts. Closing the browser does not cancel the attempt; use Cancel sign-in here. Sign-in times out after five minutes.</p>}
    </>}
    {identity && <>
      {identity.notice && <div className="cloud-connect__status" role="status">{identity.notice}
        {provider === 'azure' && <button className="deploy-flow__btn deploy-flow__btn--secondary" onClick={()=>window.electronAPI?.openExternal?.('https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBlade')}>Open Azure subscriptions</button>}
      </div>}
      <div className="cloud-connect__identity">
        <div><span>Signed-in identity</span><strong>{identity.identity}</strong></div>
        <div><span>Provider</span><strong>{label}</strong></div>
        <div><span>Region</span><strong>{region}</strong></div>
        {identity.tenant && <div><span>Tenant</span><strong>{identity.tenant}</strong></div>}
      </div>
      {provider !== 'aws' ? <div className="deploy-auth__field">
        <label htmlFor="cloud-account">{provider === 'azure' ? 'Azure subscription ID' : 'Google Cloud project ID'}</label>
        <input id="cloud-account" list="cloud-scopes" className="deploy-auth__input" value={account} disabled={busy}
          onChange={e => { setAccount(e.target.value.trim()); setConfirmed(false); }} />
        <datalist id="cloud-scopes">{scopes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</datalist>
        <small>Choose an available account or enter its ID. Access is verified when you continue.</small>
      </div> : <p className="cloud-connect__account">AWS account <strong>{account}</strong></p>}
      {provider === 'azure' && <div className="cloud-connect__tools"><span>Continuing checks and installs the official Azure ML extension if needed.</span>
        <button className="deploy-flow__btn deploy-flow__btn--ghost" disabled={busy} onClick={installExtension}>Prepare Azure ML tools</button></div>}
      <label className="cloud-connect__check"><input id="cloud-scope-confirm" type="checkbox" checked={confirmed} disabled={busy || !account}
        onChange={e => setConfirmed(e.target.checked)} /> Use account {account || '(select above)'} in {region} for deployment</label>
      <div className="deploy-flow__actions">
        <button id="cloud-scope-continue" className="deploy-flow__btn deploy-flow__btn--primary" disabled={!confirmed || busy || !account} onClick={confirmScope}>Confirm account and continue</button>
        <button className="deploy-flow__btn deploy-flow__btn--ghost" disabled={busy} onClick={signOut}>Sign out</button>
      </div>
      <p>Continuing prepares a resource plan. You will review and confirm it before any billable resources are created.</p>
    </>}
    <div className="cloud-connect__privacy"><strong>Your session stays separate.</strong> SentryPhi never reads or displays tokens. Official tools keep a temporary isolated cache, removed on sign-out or normal app exit. Browser cookies are controlled by the provider.</div>
    <button className="deploy-flow__btn deploy-flow__btn--ghost" disabled={busy} onClick={onBack}>Back to providers</button>
  </section>;
}
