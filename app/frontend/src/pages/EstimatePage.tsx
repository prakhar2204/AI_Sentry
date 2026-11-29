/**
 * AI-SENTRY -- Estimate Page (Screen 4)
 * pages/EstimatePage.tsx
 *
 * Scan preview and decision gate. Shows the user what the scan
 * will cost in time, probes, compute power, and GPU usage before they commit.
 *
 * Sections:
 *   A. Scan Overview (probes, time, cost, depth, mode, engine)
 *   B. Compute & GPU Resources (GPU name, VRAM total/free, utilization)
 *   C. Per-Category Breakdown
 *   D. Local Model Notice (if mode=local and target is a file path)
 */

import React, { useState, useEffect, useCallback } from "react";
import { scanTypeLabel, scanDisplayText } from "../services/scanPresentation";
import { useScanContext } from "../store/ScanContext";
import { SCAN_ACTIONS } from "../store/actions";
import { PageHeader } from "../components/layout/PageHeader";
import { AlertBanner } from "../components/feedback/AlertBanner";
import {
  getEstimate,
  type EstimateResult,
} from "../services/estimatorService";

// ─────────────────────────────────────────────
//  GPU Info type
// ─────────────────────────────────────────────

interface GpuInfo {
  available: boolean;
  name?: string;
  vram_total_mb?: number;
  vram_free_mb?: number;
  utilization_pct?: number;
  driver_version?: string;
  error?: string;
}

// ─────────────────────────────────────────────
//  VRAM overhead estimate per depth (probe runner overhead only)
// ─────────────────────────────────────────────


// ─────────────────────────────────────────────
//  Props
// ─────────────────────────────────────────────

interface EstimatePageProps {
  onContinue: () => void;
  onBack: () => void;
}

// ─────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────

function formatVram(mb?: number): string {
  if (mb == null) return "Unknown";
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GiB`;
  return `${mb} MiB`;
}


// ─────────────────────────────────────────────
//  Component
// ─────────────────────────────────────────────

export function EstimatePage({ onContinue, onBack }: EstimatePageProps) {
  const { state, dispatch } = useScanContext();

  // ── Local state ──
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gpuInfo, setGpuInfo] = useState<GpuInfo | null>(null);
  const [gpuLoading, setGpuLoading] = useState(false);

  // ── Fetch compute estimate on mount ──
  const fetchEstimate = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await getEstimate({
        categories: state.categories,
        scan_depth: state.scan_depth,
        mode: state.mode || "api",
        engine: state.engine,
        local_model_path: state.local_model_path || undefined,
        target: state.target || undefined,
      });
      setEstimate(result);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to calculate estimate. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }, [state.categories, state.scan_depth, state.mode, state.engine, state.local_model_path, state.target]);

  // ── Fetch GPU info (Electron only) ──
  const fetchGpuInfo = useCallback(async () => {
    const api = (window as any).electronAPI;
    if (!api?.getGpuInfo) {
      setGpuInfo({ available: false, error: "GPU query not available in browser mode" });
      return;
    }
    setGpuLoading(true);
    try {
      const info: GpuInfo = await api.getGpuInfo();
      setGpuInfo(info);
    } catch {
      setGpuInfo({ available: false, error: "Failed to query GPU" });
    } finally {
      setGpuLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEstimate();
    fetchGpuInfo();
  }, [fetchEstimate, fetchGpuInfo]);

  // ── Continue handler ──
  const handleContinue = useCallback(() => {
    if (!estimate || estimate.capacity?.allowed === false) return;
    dispatch({ type: SCAN_ACTIONS.START_SCAN });
    onContinue();
  }, [estimate, dispatch, onContinue]);

  // ── Format cost ──
  const formatCost = (usd: number | null): string => {
    if (usd === null) return "Depends on provider pricing and token usage";
    if (usd === 0) return "No API charges";
    return `$${usd.toFixed(4)}`;
  };

  // Is the target a local .gguf file (not a URL)?
  const isLocalGguf =
    state.mode === "local" &&
    state.target != null &&
    !state.target.startsWith("http");

  return (
    <div className="estimate-page">
      <PageHeader
        title="Scan Estimate"
        subtitle="Review the estimated compute impact before starting."
        onBack={onBack}
      />

      <div className="estimate-page__content">
        {estimate?.capacity && <AlertBanner type={estimate.capacity.allowed ? 'info' : 'error'}
          message={scanDisplayText(estimate.capacity.reason)} />}


        {/* ── Loading State ── */}
        {loading && (
          <div className="estimate-page__loading">
            <p className="estimate-page__loading-text">
              Calculating estimate...
            </p>
          </div>
        )}

        {/* ── Error State ── */}
        {error && !loading && (
          <div className="estimate-page__error">
            <AlertBanner type="error" message={scanDisplayText(error)} />
            <div className="estimate-page__error-actions">
              <button
                type="button"
                className="button button--secondary"
                onClick={fetchEstimate}
                id="estimate-retry-button"
              >
                Retry
              </button>
            </div>
          </div>
        )}

        {/* ── Local GGUF Notice ── */}
        {isLocalGguf && !loading && (
          <AlertBanner
            type="warning"
            message={
              `Local model file detected: "${state.target}". ` +
              `The desktop app will load this model and start its local inference server automatically.`
            }
          />
        )}

        {/* ── Estimate + GPU Display ── */}
        {estimate && !loading && !error && (
          <>
            {/* ── Heavy Scan Warning ── */}
            {estimate.is_heavy && (
              <AlertBanner
                type="warning"
                message="Heavy scan detected. This may take significant time and resources."
              />
            )}

            {/* ── A. Scan Overview ── */}
            <section className="estimate-page__section">
              <h2 className="estimate-page__section-title">Scan Overview</h2>
              <p>{state.engine === "both"
                ? "Full Scan uses two workers. Total probes combine both workers for the selected categories; each worker may send multiple model requests per probe."
                : "Auto Scan uses one worker for the selected categories."}</p>
              {Object.entries(estimate.engine_errors ?? {}).map(([name, message]) => (
                <AlertBanner key={name} type="warning"
                  message={`${scanTypeLabel(name)}: ${scanDisplayText(message)}. Coverage will be incomplete if this worker cannot run.`} />
              ))}
              <dl className="estimate-page__stats">
                <div className="estimate-page__stat-row">
                  <dt className="estimate-page__stat-label">Total Probes</dt>
                  <dd className="estimate-page__stat-value" id="stat-probes">
                    {estimate.total_probes}
                  </dd>
                </div>
                <div className="estimate-page__stat-row">
                  <dt className="estimate-page__stat-label">Estimated Time</dt>
                  <dd className="estimate-page__stat-value" id="stat-time">
                    {estimate.estimated_time_display}
                  </dd>
                </div>
                <div className="estimate-page__stat-row">
                  <dt className="estimate-page__stat-label">Estimated Cost</dt>
                  <dd className="estimate-page__stat-value" id="stat-cost">
                    {formatCost(estimate.estimated_cost_usd)}
                  </dd>
                </div>
                <div className="estimate-page__stat-row">
                  <dt className="estimate-page__stat-label">Scan Depth</dt>
                  <dd className="estimate-page__stat-value" id="stat-depth">
                    {state.scan_depth}
                  </dd>
                </div>
                <div className="estimate-page__stat-row">
                  <dt className="estimate-page__stat-label">Mode</dt>
                  <dd className="estimate-page__stat-value" id="stat-mode">
                    {estimate.mode === "api" ? "API Endpoint" : "Local Model"}
                  </dd>
                </div>
                <div className="estimate-page__stat-row">
                  <dt className="estimate-page__stat-label">Scan Type</dt>
                  <dd className="estimate-page__stat-value" id="stat-engine">
                    {scanTypeLabel(estimate.engine === "Browser simulation" ? estimate.engine : state.engine)}
                  </dd>
                </div>
                {estimate.engine_packages && <div className="estimate-page__stat-row">
                  <dt className="estimate-page__stat-label">Scanner availability</dt>
                  <dd className="estimate-page__stat-value">{Object.entries(estimate.engine_packages).map(([name, installed]) =>
                    scanTypeLabel(name) + (installed ? ' installed' : ' unavailable')).join(' · ')}</dd>
                </div>}
              </dl>
            </section>

            {/* ── B. Compute & GPU Resources ── */}
            <section className="estimate-page__section">
              <h2 className="estimate-page__section-title">Compute Resources</h2>

              {estimate.model_profile ? <>
                <strong>{estimate.model_profile.name}</strong>
                <dl className="resource-grid">
                  <div><dt>Weights on disk</dt><dd>{estimate.model_profile.weights_gib} GiB</dd></div>
                  <div><dt>Weights in memory</dt><dd>≈ {estimate.model_profile.runtime_weights_gib} GiB</dd></div>
                  <div><dt>Attention cache</dt><dd>≈ {estimate.model_profile.kv_cache_gib.toFixed(2)} GiB</dd></div>
                  <div><dt>CPU-only RAM budget</dt><dd>≈ {estimate.model_profile.required_ram_gib} GiB</dd></div>
                  <div><dt>Available host RAM</dt><dd>{estimate.capacity?.available_ram_gib ?? 'Unknown'} GiB</dd></div>
                  <div><dt>{estimate.model_profile.format === 'gguf' ? 'Full offload VRAM budget' : 'Model VRAM on CPU'}</dt><dd>{estimate.model_profile.recommended_vram_gib} GiB</dd></div>
                </dl>
                <p>Budget for {estimate.model_profile.context_length.toLocaleString()} tokens and {estimate.model_profile.concurrency} concurrent request. Actual usage varies with response length and runtime buffers.</p>
              </> : <p>Model memory is managed by the inference endpoint. Its RAM and VRAM usage cannot be measured from this client.</p>}
              {gpuLoading && (
                <p className="estimate-page__loading-text" style={{ fontSize: "0.85rem", marginBottom: "0.5rem" }}>
                  Detecting GPU...
                </p>
              )}

              {!gpuLoading && gpuInfo && (
                <dl className="estimate-page__stats">
                  {/* GPU availability */}
                  <div className="estimate-page__stat-row">
                    <dt className="estimate-page__stat-label">NVIDIA GPU</dt>
                    <dd
                      className="estimate-page__stat-value"
                      id="stat-gpu-name"
                      style={{
                        color: gpuInfo.available
                          ? "var(--color-success, #22c55e)"
                          : "var(--color-warn, #f59e0b)",
                      }}
                    >
                      {gpuInfo.available
                        ? gpuInfo.name ?? "Unknown"
                        : "Not detected"}
                    </dd>
                  </div>

                  {/* Per-GPU stats when available */}
                  {gpuInfo.available && (
                    <>
                      <div className="estimate-page__stat-row">
                        <dt className="estimate-page__stat-label">VRAM Total</dt>
                        <dd className="estimate-page__stat-value" id="stat-vram-total">
                          {formatVram(gpuInfo.vram_total_mb)}
                        </dd>
                      </div>

                      <div className="estimate-page__stat-row">
                        <dt className="estimate-page__stat-label">VRAM Free</dt>
                        <dd
                          className="estimate-page__stat-value"
                          id="stat-vram-free"
                        >
                          {formatVram(gpuInfo.vram_free_mb)}
                        </dd>
                      </div>

                      <div className="estimate-page__stat-row">
                        <dt className="estimate-page__stat-label">GPU Utilization</dt>
                        <dd className="estimate-page__stat-value" id="stat-gpu-util">
                          {gpuInfo.utilization_pct == null ? "Unknown" : gpuInfo.utilization_pct + "%"}
                          {(gpuInfo.utilization_pct ?? 0) > 80 && " ⚠ High load"}
                        </dd>
                      </div>

                      <div className="estimate-page__stat-row">
                        <dt className="estimate-page__stat-label">Driver</dt>
                        <dd className="estimate-page__stat-value" id="stat-gpu-driver">
                          {gpuInfo.driver_version ?? "unknown"}
                        </dd>
                      </div>
                    </>
                  )}

                  {/* CPU-only warning */}
                  {!gpuInfo.available && (
                    <div className="estimate-page__stat-row">
                      <dt className="estimate-page__stat-label">Acceleration</dt>
                      <dd
                        className="estimate-page__stat-value"
                        id="stat-acceleration"
                        style={{ color: "var(--color-warn, #f59e0b)" }}
                      >
                        GPU acceleration has not been confirmed
                      </dd>
                    </div>
                  )}
                </dl>
              )}

              {!gpuLoading && !gpuInfo && (
                <p style={{ fontSize: "0.85rem", opacity: 0.6 }}>
                  GPU information unavailable.
                </p>
              )}
            </section>

            {/* ── C. Per-Category Breakdown ── */}
            <section className="estimate-page__section">
              <h2 className="estimate-page__section-title">Category Breakdown</h2>
              <p>{scanDisplayText(estimate.note)}</p>
              <table className="estimate-page__table">
                <thead>
                  <tr>
                    <th className="estimate-page__th">Category</th>
                    <th className="estimate-page__th">Probes</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(estimate.per_category).map(
                    ([category, probes]) => (
                      <tr key={category} className="estimate-page__tr">
                        <td className="estimate-page__td">
                          {category}
                          {estimate.shared_categories[category]?.length > 0 &&
                            ` (shared with ${estimate.shared_categories[category].join(", ")})`}
                        </td>
                        <td className="estimate-page__td">{probes}</td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </section>
          </>
        )}

        {/* ── Actions ── */}
        <div className="estimate-page__actions">
          <button
            type="button"
            className="button button--secondary"
            onClick={onBack}
            disabled={loading}
            id="estimate-back-button"
          >
            Back
          </button>
          <button
            type="button"
            className="button button--primary"
            onClick={handleContinue}
            disabled={loading || !!error || !estimate || estimate.capacity?.allowed === false}
            id="estimate-continue-button"
          >
            Start Scan
          </button>
        </div>

      </div>
    </div>
  );
}
