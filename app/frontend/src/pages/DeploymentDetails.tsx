import React, { useEffect, useRef, useState } from 'react';
import type { DeploymentEntry, DeployExecuteResult } from '../services/deployIpcTypes';
import '../styles/deployment-details.css';

const labels: Record<string, string> = {
  '-build': 'Build stack', '-endpoint': 'Endpoint stack', source_bucket: 'Source bucket',
  build_job: 'Build job', build_account: 'Build service account', resource_group: 'Resource group',
  repository: 'Artifact repository', model: 'Vertex AI model', endpoint: 'Vertex AI endpoint',
  docker_image: 'Docker image', docker_container: 'Docker container',
};

function Duration({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor(now / 1000) - since);
  return <span>{Math.floor(seconds / 60)}m {String(seconds % 60).padStart(2, '0')}s elapsed</span>;
}

export function DeploymentDetails({ result }: { result: DeployExecuteResult }) {
  const { summary, events = [], resources, status } = result;
  const running = status === 'running' || status === 'pending';
  const removed = status === 'rolled_back';
  const current = events[events.length - 1];
  return <section className="job-log" aria-label="Deployment record">
    {summary && <div className="job-log__meta">
      <strong>{summary.model}</strong>
      <span>{summary.provider.toUpperCase()} · {summary.region}</span>
      <span>{summary.replicas} × {summary.instance_type}</span>
      {summary.estimated_monthly_usd != null && <span>${summary.estimated_monthly_usd.toFixed(2)} / mo estimated</span>}
    </div>}
    <div className="job-log__current">
      <strong role="status">{result.message}</strong>
      {running && events.length > 0 && <Duration since={events[0].at} />}
    </div>
    <code>{result.deployment_id}</code>
    {events.length > 0 && <details open={running}>
      <summary>Activity · {events.length} updates</summary>
      <ol>{[...events].reverse().map((event, index) =>
        <li key={events.length - index} aria-current={event === current && running ? 'step' : undefined}>
          <time>{new Date(event.at * 1000).toLocaleTimeString()}</time>
          <span>{event.message}</span>
        </li>)}</ol>
    </details>}
    <h3>{removed ? 'Resource history' : 'Resources and build jobs'} · {resources.length}</h3>
    {!resources.length && <p>No resource identifiers recorded yet.</p>}
    {resources.map((r, index) => <div className="job-log__resource" key={index}>
      <strong>{labels[r.resource_type] || r.resource_type.replace(/_/g, ' ')}</strong>
      <span>{removed ? 'historical' : r.status === 'requested' ? 'awaiting verification' : r.status}</span>
      <code>{r.arn_or_id || r.resource_id || 'Identifier pending'}</code>
    </div>)}
    {!removed && <small>Last recorded by SentryPhi. Changes made directly in the provider console may differ.</small>}
  </section>;
}

export function DeploymentHistory({ onOpen }: { onOpen: (item: DeploymentEntry) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<DeploymentEntry[]>([]);
  const [message, setMessage] = useState('');
  async function open() {
    dialog.current?.showModal();
    setEntries([]);
    setMessage('Reading deployment records…');
    try {
      const { history } = await window.electronAPI!.runBackendCommand({ command: 'cloud:history' }) as { history: DeploymentEntry[] };
      setEntries(history);
      setMessage(history.length ? '' : 'No active or interrupted deployments recorded on this computer.');
    } catch { setMessage('Could not read deployment records. Close and retry.'); }
  }
  return <>
    <button type="button" className="button button--secondary" onClick={open}>Deployments</button>
    <dialog ref={dialog} className="job-history" aria-label="Saved deployments">
      <header><h2>Deployments</h2><button className="button button--secondary" onClick={() => dialog.current?.close()}>Close</button></header>
      <p>Open a local record to review its resources. Use the original account for cloud deployments. Interrupted jobs may still incur charges.</p>
      {message && <p role="status">{message}</p>}
      {entries.map(item => <button className="job-history__entry" key={item.deployment_id} onClick={() => {
        dialog.current?.close();
        onOpen(item);
      }}>
        <strong>{item.summary.model} · {item.summary.provider.toUpperCase()} · {item.summary.region}</strong>
        <span>{item.status}</span>
        <code>{item.deployment_id}{item.at ? ' · ' + new Date(item.at * 1000).toLocaleString() : ''}</code>
      </button>)}
    </dialog>
  </>;
}
