/**
 * Sentryɸ — IPC Scan Service
 * services/ipcScanService.ts
 *
 * Bridges the React scan pipeline to the Python backend via Electron IPC.
 * Provides the SAME public API as scanService.ts:
 *   startScan(config, handlers) → ScanController
 *   buildScanConfig(...)        → ScanExecutionConfig
 *
 * When called inside Electron: spawns Python ipc_server.py and streams
 * real scan events to the UI via window.electronAPI.
 *
 * When called in browser mode (window.electronAPI unavailable): throws
 * an error — callers should fall back to scanService.ts instead.
 *
 * Event mapping (Python IPC → ScanProgressEvent):
 *   Python "progress" → onProgress (maps percent/stage/message)
 *   Python "finding"  → onProgress (increments preliminary_findings)
 *   Python "activity" → onActivity (maps severity/message/timestamp)
 *   Python "stage"    → onProgress (updates lifecycle_stage)
 *   Python "complete" → onComplete (passes report to ReportContext)
 *   Python "error"    → onError
 */

import {
  type ScanExecutionConfig,
  type ScanEventHandlers,
  type ScanController,
  type ScanProgressEvent,
  type ScanActivityEntry,
  type CategoryState,
  type ScanLifecycleStage,
  CATEGORY_LABELS,
} from "./scanTypes";
import { hasIncompleteCoverage, type ScanReport } from "./reportTypes";
import { getEstimate } from "./estimatorService";
import { scanTypeLabel } from "./scanPresentation";

// ─────────────────────────────────────────────
//  Stage mapping: Python stage strings → ScanLifecycleStage
// ─────────────────────────────────────────────

const PYTHON_STAGE_MAP: Record<string, ScanLifecycleStage> = {
  init:             "preparing",
  manifest:         "initializing_scan",
  scanning:         "scanning",
  analyzing:        "analyzing",
  scoring:          "scoring",
  recommendations:  "generating_recommendations",
  complete:         "generating_report",
};

function mapPythonStage(stage: string): ScanLifecycleStage {
  return PYTHON_STAGE_MAP[stage] ?? "scanning";
}

// ─────────────────────────────────────────────
//  Severity mapping: Python severity → LogSeverity
// ─────────────────────────────────────────────

function mapSeverity(sev: string): ScanActivityEntry["severity"] {
  if (sev === "warning" || sev === "warn") return "warn";
  if (sev === "error") return "error";
  if (sev === "debug") return "debug";
  return "info";
}

// ─────────────────────────────────────────────
//  Build initial category state
// ─────────────────────────────────────────────

function buildCategoryStates(categories: string[]): CategoryState[] {
  return categories.map((id) => ({
    id,
    label: CATEGORY_LABELS[id] ?? id,
    status: "queued" as const,
    probes_total: 0,
    probes_completed: 0,
  }));
}

// ─────────────────────────────────────────────
//  Main IPC scan runner
// ─────────────────────────────────────────────

/**
 * Start a scan via the Electron IPC → Python bridge.
 *
 * @param config  - The scan execution config (from buildScanConfig)
 * @param handlers - Progress/activity/complete/error callbacks
 * @param onReport - Called with the full ScanReport when scan completes
 * @returns ScanController with cancel() method
 */
export function startIpcScan(
  config: ScanExecutionConfig,
  handlers: ScanEventHandlers,
  onReport?: (report: ScanReport) => void
): ScanController {
  const api = window.electronAPI;
  if (!api) {
    handlers.onError("Electron API unavailable — cannot start IPC scan", "Not running in Electron");
    return { cancelled: false, cancel: () => {} };
  }

  let isCancelled = false;
  let preliminaryFindings = 0;
  let lifecycleStage: ScanLifecycleStage = "preparing";
  let probesDone = 0;
  let probesTotal = 0; // Unknown until the real engine plan arrives.
  let elapsedSec = 0;
  let activeCategory: string | null = null;
  let engine: string | undefined;
  let perEngine: ScanProgressEvent["per_engine"];
  const startedAt = Date.now();
  let activityLabel = "Connecting to Python backend...";
  const elapsedTimer = setInterval(() => {
    elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
    emitProgress({ activity_label: activityLabel });
  }, 1000);
  const categoryStates = buildCategoryStates(config.categories);

  // ── Cleanup functions to unsubscribe IPC listeners ──
  let unsubProgress: (() => void) | null = null;
  let unsubComplete: (() => void) | null = null;
  let unsubError: (() => void) | null = null;

  function cleanup() {
    clearInterval(elapsedTimer);
    unsubProgress?.();
    unsubComplete?.();
    unsubError?.();
  }

  function emitProgress(overrides: Partial<ScanProgressEvent> = {}) {
    if (overrides.activity_label) activityLabel = overrides.activity_label;
    const event: ScanProgressEvent = {
      stage: lifecycleStage,
      timestamp: new Date().toISOString(),
      probes_completed: probesDone,
      probes_total: probesTotal,
      active_category: activeCategory,
      activity_label: overrides.activity_label ?? "Running...",
      categories: categoryStates.map((c) => ({ ...c })),
      preliminary_findings: preliminaryFindings,
      elapsed_sec: elapsedSec,
      engine,
      per_engine: perEngine,
      ...overrides,
    };
    handlers.onProgress(event);
  }

  // ── Subscribe to scan:progress (covers progress/finding/activity/stage) ──
  unsubProgress = api.onScanProgress((rawData) => {
    if (isCancelled) return;
    const data = rawData as Record<string, unknown>;

    switch (data.type) {
      case "progress": {
        if (typeof data.engine === "string") engine = data.engine;
        if (data.per_engine && typeof data.per_engine === "object") {
          perEngine = data.per_engine as ScanProgressEvent["per_engine"];
        }
        if (data.category) activeCategory = data.category as string;
        const pct = (data.percent as number) ?? 0;
        probesDone = (data.probes_done as number) ?? probesDone;
        probesTotal = (data.probes_total as number) || probesTotal;
        elapsedSec = Math.round(((data.elapsed_ms as number) ?? 0) / 1000);
        const stage = mapPythonStage((data.stage as string) ?? "scanning");
        lifecycleStage = stage;

        // Update category state: mark active category
        const catName = activeCategory;
        if (catName) {
          const catIdx = categoryStates.findIndex((c) => c.id === catName);
          if (catIdx >= 0) {
            categoryStates[catIdx] = {
              ...categoryStates[catIdx],
              status: Number(data.category_done ?? 0) >= Number(data.category_total ?? Infinity) ? "complete" : "active",
              probes_total: (data.category_total as number) ?? categoryStates[catIdx].probes_total,
              probes_completed: (data.category_done as number) ?? categoryStates[catIdx].probes_completed,
            };
          }
        }

        emitProgress({
          activity_label: (data.message as string) ?? PYTHON_STAGE_MAP[data.stage as string] ?? "Running...",
        });
        break;
      }

      case "finding": {
        preliminaryFindings += 1;
        const catId = (data.category as string) ?? "";
        activeCategory = catId;

        // Update category state
        const catIdx = categoryStates.findIndex((c) => c.id === catId);
        if (catIdx >= 0) {
          categoryStates[catIdx] = {
            ...categoryStates[catIdx],
            status: "active",
            probes_completed: categoryStates[catIdx].probes_completed,
          };
        }

        emitProgress({
          activity_label: `Finding: ${(data.title as string) ?? catId} (${(data.severity as string)?.toUpperCase()})`,
        });
        break;
      }

      case "activity": {
        const entry: ScanActivityEntry = {
          timestamp: (data.timestamp as string) ?? new Date().toLocaleTimeString(),
          severity: mapSeverity(data.severity as string),
          message: (data.message as string) ?? "",
        };
        handlers.onActivity(entry);
        break;
      }

      case "stage": {
        const stage = mapPythonStage((data.stage as string) ?? "scanning");
        lifecycleStage = stage;

        // When we enter a new scanning stage, detect which category is active
        const msg = (data.message as string) ?? "";
        const matchedCat = config.categories.find((c) =>
          msg.toLowerCase().includes(c.replace("_", " "))
        );
        if (matchedCat) {
          activeCategory = matchedCat;
          // Mark previous categories complete
          const catIdx = categoryStates.findIndex((c) => c.id === matchedCat);
          if (catIdx >= 0) {
            // Mark all previous as complete
            for (let i = 0; i < catIdx; i++) {
              if (categoryStates[i].status === "active") {
                categoryStates[i] = { ...categoryStates[i], status: "complete" };
              }
            }
            categoryStates[catIdx] = { ...categoryStates[catIdx], status: "active" };
          }
        }

        emitProgress({ activity_label: msg || stage });
        break;
      }
    }
  });

  // ── Subscribe to scan:complete ──
  unsubComplete = api.onScanComplete((rawData) => {
    if (isCancelled) return;
    cleanup();

    const data = rawData as Record<string, unknown>;
    const report = data.report as ScanReport | undefined;

    const incomplete = report ? hasIncompleteCoverage(report.engine) : false;
    // A partial report must not turn unexecuted categories into successes.
    if (!incomplete) {
      for (const cat of categoryStates) cat.status = "complete";
    }
    lifecycleStage = "completed";
    emitProgress({ activity_label: incomplete ? "Scan finished with incomplete coverage" : "Scan complete" });
    if (incomplete) {
      handlers.onActivity({ timestamp: new Date().toLocaleTimeString(), severity: "warn",
        message: "Scan finished with incomplete coverage. Review the partial results." });
    }

    // Deliver the real Python report
    if (report && onReport) {
      onReport(report);
    }

    handlers.onComplete();
  });

  // ── Subscribe to scan:error ──
  unsubError = api.onScanError((rawData) => {
    if (isCancelled) return;
    cleanup();

    const data = rawData as Record<string, unknown>;
    const msg = (data.message as string) ?? "Unknown scan error";
    const code = (data.code as string) ?? "SCAN_ERROR";

    lifecycleStage = "failed";
    handlers.onError(msg, code);
  });

  // ── Start the scan via IPC ──
  const ipcConfig = {
    target:           config.target,
    mode:             config.mode,
    scan_depth:       config.scan_depth,
    categories:       config.categories,
    engine:           config.engine ?? "auto",
    model_name:       config.model_name ?? "",
    api_key:          config.api_key ?? "",
    // Forward local_model_path so Python backend can auto-load GGUF models
    // with GPU acceleration via llama.cpp server (no Ollama required).
    local_model_path: config.local_model_path ?? "",
  };

  getEstimate({ categories: config.categories, scan_depth: config.scan_depth,
    mode: config.mode, engine: config.engine ?? "auto",
    target: config.target, local_model_path: config.local_model_path }).then((plan) => {
    if (isCancelled) return null;
    probesTotal = plan.total_probes;
    for (const category of categoryStates) {
      category.probes_total = plan.per_category[category.id] ?? 0;
    }
    emitProgress({ activity_label: `Starting ${scanTypeLabel(config.engine)}...` });
    return api.startScan(ipcConfig);
  }).then((result) => {
    if (isCancelled) return;
    if (!result) return;
    if (!result.started) {
      cleanup();
      handlers.onError(result.error ?? "Failed to start Python scan", "START_FAILED");
    }
  }).catch((err: Error) => {
    if (isCancelled) return;
    cleanup();
    handlers.onError(err.message ?? "IPC start error", "IPC_ERROR");
  });


  // ── Initial progress event ──
  emitProgress({ activity_label: "Connecting to Python backend..." });

  return {
    get cancelled() { return isCancelled; },
    cancel() {
      if (!isCancelled) {
        isCancelled = true;
        cleanup();
        api.cancelScan().catch(() => {});
      }
    },
  };
}

// ─────────────────────────────────────────────
//  Re-export buildScanConfig (same as scanService)
// ─────────────────────────────────────────────

export { buildScanConfig } from "./scanService";
