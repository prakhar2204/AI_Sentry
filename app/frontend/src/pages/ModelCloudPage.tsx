import React, { useEffect, useState } from 'react';
import '../styles/model-cloud.css';
import { useReportContext } from '../store/ReportContext';
import { useScanContext } from '../store/ScanContext';
import type { DeployProvider, ManagedModelConfig } from '../services/deployIpcTypes';

interface ModelProfile { source: string; name: string; format: string; fingerprint: string; weights_gib: number; required_ram_gib: number; recommended_vram_gib: number; }
interface Offer {
  provider: DeployProvider; service: string; config: ManagedModelConfig; fits: boolean; reason: string;
  model: ModelProfile; instances: { id: string; ram_gib: number; vcpus: number; vram_gib: number }[];
  estimate: { monthly_usd: number; hourly_usd: number; source: string; as_of: string; warnings: string[]; breakdown?: Record<string, number>; first_month_usd?: number; custom_rate?: boolean };
}
interface Comparison { model: ModelProfile; offers: Offer[]; }
const NAMES = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud', private: 'Personal / private cloud' };

export function ModelCloudPage({ onBack, onSelect }: {
  onBack: () => void; onSelect: (provider: DeployProvider, config: ManagedModelConfig) => void;
}) {
  const { state: reportState } = useReportContext();
  const { state: scanState } = useScanContext();
  const report = reportState.report as unknown as { model_profile?: ModelProfile; meta?: { scan_id?: string }; engine?: { error?: string } } | null;
  const source = report?.model_profile?.source || scanState.local_model_path;
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [edits, setEdits] = useState<Record<string, Record<string, string | number>>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function calculate(reset = false) {
    if (!source || !report?.model_profile?.fingerprint) return;
    setBusy(true); setError('');
    try {
      if (!window.electronAPI) throw new Error('Model inspection requires the desktop application');
      const result = await window.electronAPI.runBackendCommand({ command: 'cloud:recommend', source,
        scanned_fingerprint: report.model_profile.fingerprint, edits: reset ? {} : edits }) as Comparison;
      setComparison(result); setDirty(false);
      if (reset) setEdits({});
      else {
        const accepted = { ...edits };
        for (const offer of result.offers) {
          const settings = accepted[offer.provider];
          if (settings && !offer.estimate.custom_rate) {
            accepted[offer.provider] = { ...settings };
            delete accepted[offer.provider].rate_usd_hour;
            delete accepted[offer.provider].rate_instance;
          }
        }
        setEdits(accepted);
      }
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void calculate(true); }, [source, report?.model_profile?.fingerprint]);
  function edit(provider: string, field: string, value: string | number) {
    setEdits(previous => {
      const next = { ...previous[provider], [field]: value };
      if (field === 'instance_type') {
        delete next.rate_usd_hour;
        delete next.rate_instance;
        delete next.image_gib;
      }
      if (field === 'rate_usd_hour') {
        next.rate_instance = next.instance_type || comparison?.offers.find(o => o.provider === provider)?.config.instance_type || '';
      }
      return { ...previous, [provider]: next };
    });
    setDirty(true);
  }
  return <div className="deploy-flow model-cloud">
    <h1>Deploy the scanned model</h1>
    <p>Compare configurations for your model, edit them if needed, then select a provider and sign in. Report download is optional.</p>
    {!report?.model_profile && <p role="alert">A completed artifact scan is required to recommend hosting for your own model. An API URL alone does not provide model weights to deploy; scan a local model package first.</p>}
    {report?.model_profile && <p><strong>{report.model_profile.name}</strong> · {report.model_profile.format} · {report.model_profile.weights_gib} GiB weights · Scan {report.meta?.scan_id}</p>}
    {error && <p role="alert" className="deploy-error__message">{error}</p>}
    {busy && <p role="status">Inspecting model and calculating configurations…</p>}
    <div className="deploy-flow__actions">
      <button className="button button--secondary" onClick={onBack}>Back to results</button>
      <button className="button button--primary" disabled={busy || !report?.model_profile} onClick={() => calculate(true)}>Recommend settings</button>
      <button className="button button--secondary" disabled={busy || !dirty} onClick={() => calculate()}>Recalculate edited costs</button>
    </div>
    {dirty && <p role="status">Settings changed. Recalculate before selecting a deployment.</p>}
    <div className="model-cloud-grid">
      {comparison?.offers.map(offer => {
        const changed = edits[offer.provider] || {};
        const price = offer.estimate;
        const isPrivate = offer.provider === 'private';
        const value = (key: string, fallback: string | number) => {
          if (changed[key] != null) return changed[key];
          if ((key === 'rate_usd_hour' || key === 'image_gib') && changed.instance_type != null &&
              changed.instance_type !== '' && changed.instance_type !== offer.config.instance_type) return '';
          return fallback;
        };
        const numeric = (key: string, label: string, fallback: number, min: number, max: number) => <label className="deploy-cfg__field" key={key}>
          {label}<input className="deploy-cfg__input" type="number" step={['context_length', 'concurrency', 'replicas'].includes(key) ? 1 : 'any'} min={min} max={max} disabled={busy}
            value={value(key, fallback)} onChange={e => edit(offer.provider, key, e.target.value)} />
        </label>;
        return <section className="deploy-flow__panel" key={offer.provider} aria-label={NAMES[offer.provider]}>
          <header><h2>{NAMES[offer.provider]}</h2><p>{offer.service} · {offer.config.region}</p></header>
          <div className="model-quote">
            <strong>${price.monthly_usd.toFixed(2)} / month</strong>
            <span>{dirty ? 'Previous estimate' : 'Recurring estimate'}</span>
            {price.first_month_usd != null && <p>First month including setup · ${price.first_month_usd.toFixed(2)}</p>}
            <p>${price.hourly_usd} / hour × {offer.config.hours_per_month} h{!isPrivate && <> × {offer.config.replicas} replica(s)</>}</p>
            <dl>{Object.entries(price.breakdown || {}).map(([part, amount]) =>
              <div key={part}><dt>{part}</dt><dd>${amount.toFixed(2)}</dd></div>)}</dl>
          </div>
          <p>{offer.reason} {offer.config.instance_type} · Estimated RAM per instance · {offer.model.required_ram_gib} GiB
            {offer.config.accelerator === 'gpu' && <> · VRAM {offer.model.recommended_vram_gib} GiB</>}</p>
          {offer.provider !== 'private' && <label className="deploy-cfg__field">Instance
            <select className="deploy-cfg__select" value={value('instance_type', offer.config.instance_type)} disabled={busy}
              onChange={e => edit(offer.provider, 'instance_type', e.target.value)}>
              <option value="">Automatic · lowest eligible rate</option>
              {offer.instances.map(instance => <option key={instance.id} value={instance.id}>
                {instance.id} · {instance.ram_gib} GiB RAM{instance.vram_gib ? ` · ${instance.vram_gib} GiB GPU` : ' · CPU'}
              </option>)}
            </select>
          </label>}
          <div className="model-fields">
          {numeric('context_length', 'Context tokens', offer.config.context_length, 256, 131072)}
          {numeric('concurrency', 'Concurrent requests', offer.config.concurrency, 1, 32)}
          {numeric('hours_per_month', 'Deployed hours per month', offer.config.hours_per_month, 1, 744)}
          {offer.provider !== 'private' ? numeric('replicas', 'Replicas', offer.config.replicas, 1, 10) : <>
            {numeric('power_watts', 'Average hardware watts', 200, 0, 10000)}
            {numeric('electricity_usd_kwh', 'Electricity USD/kWh', .15, 0, 100)}
            {numeric('hardware_monthly_usd', 'Monthly hardware cost (USD)', 0, 0, 100000)}
          </>}
          </div>
          <details className="model-cost-inputs">
            <summary>Pricing assumptions and adjustments</summary>
            {!isPrivate && <>
              {numeric('rate_usd_hour', 'Instance USD/hour', offer.config.rate_usd_hour ?? price.hourly_usd, .000001, 100000)}
              <small>{price.custom_rate ? 'Custom rate for this machine.' : 'Reference rate. Enter a provider quote to override it.'} Clear to restore.</small>
              {numeric('image_gib', 'Retained image size (GiB)', offer.config.image_gib ?? 0, 0, 100000)}
              {numeric('extras_usd', 'Traffic, logs and other USD/month', offer.config.extras_usd ?? 0, 0, 1000000)}
            </>}
            {numeric('setup_usd', 'One-time build and setup (USD)', offer.config.setup_usd ?? 0, 0, 1000000)}
            <ul>{price.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
          </details>
          {!offer.fits && <p role="alert">This instance does not meet the estimated model memory requirement. Choose a larger instance or reduce context/concurrency.</p>}
          <small>{isPrivate ? 'Local estimate based on your electricity and hardware costs.' :
            'Reference rates · ' + price.as_of + '. Idle hours count. No automatic shutdown. Add unlisted costs under adjustments.'}</small>
          {offer.estimate.source.startsWith('https://') && <button className="deploy-flow__btn deploy-flow__btn--ghost"
            onClick={() => window.electronAPI?.openExternal?.(offer.estimate.source)}>View pricing source</button>}
          {dirty && <button className="button button--secondary" disabled={busy} onClick={() => calculate()}>Update comparison</button>}
          <button className="button button--primary" disabled={busy || dirty || !offer.fits || !!error}
            onClick={() => onSelect(offer.provider, { ...offer.config, scan_id: report?.meta?.scan_id || '' })}>
            {offer.provider === 'private' ? 'Prepare private deployment' : `Select ${NAMES[offer.provider]} and sign in`}
          </button>
        </section>;
      })}
    </div>
  </div>;
}
