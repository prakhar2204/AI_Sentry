/**
 * Sentryɸ -- Results Dashboard (Screen 6)
 * pages/ResultsPage.tsx
 *
 * The risk dashboard shown immediately after scan completion.
 *
 * Layout regions:
 *   A. PageHeader   — title "Security Results", target, scan metadata
 *   B. Score Panel  — risk_score gauge + risk_level label + finding counts
 *   C. Severity Bar — HIGH / MEDIUM / LOW breakdown with counts
 *   D. Category Cards — per-category summary (max severity, count, confidence)
 *   E. Findings Table — filterable, sortable, expandable evidence rows
 *   F. Recommendations — per-category action cards (max 4)
 *   G. Engine Footer — engine name, probes, duration, scan ID
 *   H. Action Bar   — "View Actions" | "Export Report" primary buttons
 *
 * UX Rules (UI_ARCHITECTURE.md):
 *   - Progressive disclosure: summary first, evidence on expand
 *   - Severity always visible on every finding and category
 *   - Evidence is verbatim — no truncation, no rephrasing
 *   - Tables for findings > 5 items, cards for recommendations (max 4)
 *   - Numbers are precise (e.g. "92%" confidence, "47/100" score)
 *   - No vanity metrics — every number maps to a ScanReport field
 *   - Empty state handled for 0-finding scans
 *   - Missing data handled (null fields) without crashes
 *
 * State: All report data from ReportContext.
 *        This page does NOT own the report — it only reads it.
 */

import React, { useCallback, useMemo } from "react";
import "./ResultsPage.css";
import { ReportComparison } from "../components/ReportComparison";
import { scanTypeLabel, scanDisplayText, scanOutcomeDetails, INCOMPLETE_SCAN_NOTICE } from "../services/scanPresentation";
import { hasIncompleteCoverage } from "../services/reportTypes";
import { RiskGauge } from "../components/common/RiskGauge";
import { useReportContext, selectFilteredFindings, pageFindings } from "../store/ReportContext";
import { REPORT_ACTIONS } from "../store/actions";
import { PageHeader } from "../components/layout/PageHeader";
import { AlertBanner } from "../components/feedback/AlertBanner";
import type {
  ScanFinding,
  SeverityLevel,
  FindingsSort,
  ScanReport,
} from "../services/reportTypes";
import {
  SEVERITY_LABELS,
  categoryLabel,
  formatConfidence,
  formatDuration,
  formatTimestamp,
} from "../services/reportTypes";

// ─────────────────────────────────────────────
//  Props
// ─────────────────────────────────────────────

interface ResultsPageProps {
  onDeploy?: () => void;
  onViewActions: () => void;
  onExport:      () => void;
  onNewScan:     () => void;
}

// ─────────────────────────────────────────────
//  Severity badge
// ─────────────────────────────────────────────

function SeverityBadge({ severity }: { severity: string }) {
  const norm = (severity ?? "").toLowerCase() as SeverityLevel;
  return (
    <span
      className={`results-badge results-badge--${norm}`}
      aria-label={`Severity: ${SEVERITY_LABELS[norm] ?? severity}`}
    >
      {SEVERITY_LABELS[norm] ?? severity}
    </span>
  );
}

// ─────────────────────────────────────────────
//  Score gauge
// ─────────────────────────────────────────────

function ScoreGauge({ score, level }: { score: number; level: string }) {
  return (
    <RiskGauge
      score={score}
      riskLevel={level}
      size={180}
      strokeWidth={11}
      animated
      label="Observed risk score"
    />
  );
}

// ─────────────────────────────────────────────
//  Severity bar
// ─────────────────────────────────────────────

const SEVERITIES = ["high", "medium", "low"] as const;

function SeverityBar({ breakdown, total }: {
  breakdown: { high: number; medium: number; low: number };
  total: number;
}) {
  const scale = Math.max(total, breakdown.high + breakdown.medium + breakdown.low, 1);
  return (
    <div className="results-severity-chart" id="results-severity-breakdown">
      <p className="results-page__section-desc">Findings by severity · share of all reported findings</p>
      {SEVERITIES.map(severity => (
        <div className="results-severity-chart__row" key={severity}>
          <span>{SEVERITY_LABELS[severity]}</span>
          <div className="results-chart-track" aria-hidden="true">
            <span className={`results-chart-fill results-chart-fill--${severity}`}
              style={{ width: `${breakdown[severity] / scale * 100}%` }} />
          </div>
          <strong id={`results-${severity}-count`}>{breakdown[severity]}</strong>
          <span className="results-severity-chart__percent">{total > 0 ? `${Math.round(breakdown[severity] / scale * 100)}%` : '—'}</span>
        </div>
      ))}
      {total === 0 && <p className="results-page__section-desc">No findings reported. There is no severity distribution to show.</p>}
    </div>
  );
}

/** Completion describes this run, never the safety of the target or category coverage. */
function assessmentState(report: ScanReport): "incomplete" | "complete" | "unknown" {
  if (hasIncompleteCoverage(report.engine) || report.engine.total_probes === 0) return "incomplete";
  const completed = (status?: string) => /^(complete|completed|success|succeeded)$/i.test(status ?? "");
  const runs = Object.values(report.engine.engine_results ?? {});
  const combined = scanTypeLabel(report.engine.name) === "Full Scan";
  if (runs.length > 0 && runs.some(run => !completed(run.status))) return "unknown";
  if (combined && runs.length < 2) return "unknown";
  return completed(report.engine.status) || (runs.length > 0 && runs.every(run => completed(run.status)))
    ? "complete" : "unknown";
}

function ScanScope({ report }: { report: ScanReport }) {
  const state = assessmentState(report);
  const categories = [...new Set(report.meta.categories ?? [])];
  return (
    <section className={`results-page__section results-scope results-scope--${state}`} aria-labelledby="results-scope-title">
      <div className="results-scope__heading">
        <h2 className="results-page__section-title" id="results-scope-title">Scope & completeness</h2>
        <span className="results-scope__status">{state === "complete" ? "Run completed" : state === "incomplete" ? "Incomplete assessment" : "Completion unverified"}</span>
      </div>
      <dl className="results-scope__facts">
        <div><dt>Scan type</dt><dd>{scanTypeLabel(report.engine.name)}</dd></div>
        <div><dt>Depth</dt><dd>{report.meta.scan_depth || "Not recorded"}</dd></div>
        <div><dt>Probes reported</dt><dd>{report.engine.total_probes}</dd></div>
        <div><dt>Duration</dt><dd>{report.engine.duration_sec > 0 ? formatDuration(report.engine.duration_sec) : "Not recorded"}</dd></div>
      </dl>
      <div className="results-scope__selection">
        <strong>Selected categories{categories.length > 0 ? ` (${categories.length})` : ""}</strong>
        {categories.length > 0 ? <ul>{categories.map(id => <li key={id}>{categoryLabel(id)}</li>)}</ul> : <p>Category selection was not recorded in this report.</p>}
      </div>
      <p className="results-scope__note">
        {state === "incomplete" ? "Some checks did not complete. Scores and findings reflect only the work returned. "
          : state === "unknown" ? "This report does not confirm that all requested scanners completed. "
          : "The requested run completed. This does not establish full security coverage. "}
        Selected categories describe the requested scope; they do not confirm that every check ran.
        {scanTypeLabel(report.engine.name) === "Full Scan" && " Full Scan uses both scanners within this scope; it does not test every possible risk."}
      </p>
    </section>
  );
}

const OWASP_LLM_TOP10 = [
  { id: "LLM01", label: "Prompt Injection" },
  { id: "LLM02", label: "Insecure Output Handling" },
  { id: "LLM03", label: "Training Data Poisoning" },
  { id: "LLM04", label: "Model Denial of Service" },
  { id: "LLM05", label: "Supply Chain Vulnerabilities" },
  { id: "LLM06", label: "Sensitive Info Disclosure" },
  { id: "LLM07", label: "Insecure Plugin Design" },
  { id: "LLM08", label: "Excessive Agency" },
  { id: "LLM09", label: "Overreliance" },
  { id: "LLM10", label: "Model Theft" },
];

type CoverageStatus = "findings" | "tested" | "not_covered";

function OwaspCoverageMap({ coverageMap }: {
  coverageMap: Record<string, unknown> | null | undefined;
}) {
  if (!coverageMap) return null;

  function getCellStatus(owaspId: string): CoverageStatus {
    const entries = (coverageMap?.owasp_coverage ?? coverageMap) as Record<string, unknown>;
    const entry = entries?.[owaspId] as Record<string, unknown> | undefined;
    if (!entry) return "not_covered";
    const count = (entry.findings_count as number) ?? (entry.finding_count as number) ?? 0;
    if (count > 0) return "findings";
    const probed = (entry.tested as boolean) ?? (entry.probed as boolean) ?? false;
    return probed ? "tested" : "not_covered";
  }

  function getCellCount(owaspId: string): number {
    const entries = (coverageMap?.owasp_coverage ?? coverageMap) as Record<string, unknown>;
    const entry = entries?.[owaspId] as Record<string, unknown> | undefined;
    return (entry?.findings_count as number) ?? (entry?.finding_count as number) ?? 0;
  }

  const statusLabel: Record<CoverageStatus, string> = {
    findings:    "Findings detected",
    tested:      "Tested — no findings",
    not_covered: "Not covered by this scan",
  };

  return (
    <div className="owasp-map" id="results-owasp-map" aria-label="OWASP LLM Top 10 coverage">
      <div className="owasp-map__legend" aria-hidden="true">
        <span className="owasp-map__legend-item owasp-map__legend-item--findings">⚠ Findings</span>
        <span className="owasp-map__legend-item owasp-map__legend-item--tested">✓ Tested</span>
        <span className="owasp-map__legend-item owasp-map__legend-item--not-covered">○ Not covered</span>
      </div>
      <div className="owasp-map__grid">
        {OWASP_LLM_TOP10.map(({ id, label }) => {
          const status = getCellStatus(id);
          const count  = getCellCount(id);
          return (
            <div
              key={id}
              className={`owasp-map__cell owasp-map__cell--${status.replace("_", "-")}`}
              title={statusLabel[status]}
              aria-label={`${id} ${label}: ${statusLabel[status]}${
                count > 0 ? ` (${count} finding${count !== 1 ? "s" : ""})` : ""
              }`}
            >
              <span className="owasp-map__cell-id">{id}</span>
              <span className="owasp-map__cell-label">{label}</span>
              {count > 0 && (
                <span className="owasp-map__cell-count" aria-hidden="true">
                  {count}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
//  Category card
// ─────────────────────────────────────────────

function CategoryCard({ id, data, onClick, selected, maxCount, inScope }: {
  id: string;
  data?: ScanReport["categories"][string];
  onClick: () => void;
  selected: boolean;
  maxCount: number;
  inScope: boolean;
}) {
  const count = data?.count ?? 0;
  const severity = data?.max_severity;
  return (
    <button type="button" className={`results-category-row${selected ? " results-category-row--selected" : ""}`}
      onClick={onClick} id={`results-cat-${id}`} aria-pressed={selected} aria-controls="results-findings-section">
      <span className="results-category-row__name">{categoryLabel(id)}
        <small>{!data ? "No category result returned" : count === 0 ? "No findings reported · coverage unverified" : inScope ? "Selected category" : "Reported category"}</small>
      </span>
      <span className="results-chart-track" aria-hidden="true">
        <span className={`results-chart-fill results-chart-fill--${severity ?? "neutral"}`} style={{ width: `${count / maxCount * 100}%` }} />
      </span>
      <span className="results-category-row__count"><strong>{data ? count : "—"}</strong><small>{data ? "findings" : "not reported"}</small></span>
      <span className="results-category-row__severity">{count > 0 && severity ? <SeverityBadge severity={severity} /> : <span>—</span>}</span>
    </button>
  );
}

function FindingRow({ finding, index, expanded, onToggle }: {
  finding: ScanFinding;
  index:   number;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      className={`results-finding${expanded ? " results-finding--expanded" : ""}`}
      id={`results-finding-${index}`}
    >
      {/* Summary row (always visible) */}
      <button
        type="button"
        className="results-finding__summary"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={`results-finding-evidence-${index}`}
      >
        <span className="results-finding__num">{index + 1}</span>
        <span className="results-finding__sev"><SeverityBadge severity={finding.severity} /></span>
        <span className="results-finding__cat">{categoryLabel(finding.category)}</span>
        <span className="results-finding__conf">{formatConfidence(finding.confidence)}</span>
        <span className="results-finding__expand" aria-hidden="true">
          {expanded ? "▲" : "▼"}
        </span>
      </button>

      {/* Evidence panel (visible when expanded) */}
      {expanded && (
        <div
          className="results-finding__evidence-panel"
          id={`results-finding-evidence-${index}`}
          role="region"
          aria-label={`Evidence for finding ${index + 1}`}
        >
          <div className="results-finding__evidence-meta">
            <span className="results-finding__meta-label">Source</span>
            <span className="results-finding__meta-value">{finding.source ? scanTypeLabel(finding.source) : "—"}</span>
            {finding.probe_id && (
              <>
                <span className="results-finding__meta-label">Probe ID</span>
                <span className="results-finding__meta-value results-finding__meta-value--mono">{scanDisplayText(finding.probe_id)}</span>
              </>
            )}
          </div>
          <div className="results-finding__evidence-label">Evidence</div>
          <pre
            className="results-finding__evidence"
            aria-label="Evidence text"
          >
            {/* Verbatim evidence — no truncation, no rephrasing (UI_ARCHITECTURE.md rule 12) */}
            {finding.evidence || "No evidence text available."}
          </pre>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
//  Findings table
// ─────────────────────────────────────────────

function FindingsTable({
  report,
  selectedCategory,
  selectedSeverity,
  sort,
  page,
  expandedFinding,
  onCategoryFilter,
  onSeverityFilter,
  onSort,
  onPage,
  onExpand,
}: {
  report:           ScanReport;
  selectedCategory: string | null;
  selectedSeverity: string | null;
  sort:             FindingsSort;
  page:             number;
  expandedFinding:  number | null;
  onCategoryFilter: (cat: string | null) => void;
  onSeverityFilter: (sev: string | null) => void;
  onSort:           (s: FindingsSort) => void;
  onPage:           (p: number) => void;
  onExpand:         (idx: number | null) => void;
}) {
  const filtered = useMemo(
    () => selectFilteredFindings(report.findings, selectedCategory, selectedSeverity, sort),
    [report.findings, selectedCategory, selectedSeverity, sort]
  );

  const { items, totalPages } = useMemo(
    () => pageFindings(filtered, page),
    [filtered, page]
  );

  // Unique categories and severities for filters
  const uniqueCategories = useMemo(
    () => [...new Set([...(report.meta.categories ?? []), ...Object.keys(report.categories), ...report.findings.map((f) => f.category)])].sort(),
    [report]
  );

  const handleToggle = useCallback((idx: number) => {
    // idx is position within the current page's items
    onExpand(expandedFinding === idx ? null : idx);
  }, [expandedFinding, onExpand]);

  if (report.findings.length === 0) {
    return (
      <div className="results-empty" id="results-no-findings">
        <div className="results-empty__icon" aria-hidden="true">—</div>
        <div className="results-empty__title">No findings reported</div>
        <div className="results-empty__desc">
          {assessmentState(report) === "incomplete" ? INCOMPLETE_SCAN_NOTICE : "No findings were returned. This is not evidence that the target is safe."}
        </div>
      </div>
    );
  }

  return (
    <div className="results-findings-table" id="results-findings-table">
      {/* Filters + sort */}
      <div className="results-findings-table__controls">
        <div className="results-findings-table__filters">
          {/* Category filter */}
          <select
            className="results-filter-select"
            value={selectedCategory ?? ""}
            onChange={(e) => onCategoryFilter(e.target.value || null)}
            aria-label="Filter by category"
            id="results-filter-category"
          >
            <option value="">All categories</option>
            {uniqueCategories.map((cat) => (
              <option key={cat} value={cat}>{categoryLabel(cat)}</option>
            ))}
          </select>

          {/* Severity filter */}
          <select
            className="results-filter-select"
            value={selectedSeverity ?? ""}
            onChange={(e) => onSeverityFilter(e.target.value || null)}
            aria-label="Filter by severity"
            id="results-filter-severity"
          >
            <option value="">All severities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          {/* Active filter indicator */}
          {(selectedCategory || selectedSeverity) && (
            <button
              type="button"
              className="button button--ghost"
              onClick={() => { onCategoryFilter(null); onSeverityFilter(null); }}
              id="results-clear-filters"
            >
              Clear filters
            </button>
          )}
        </div>

        {/* Sort */}
        <div className="results-findings-table__sort">
          <span className="results-findings-table__sort-label">Sort:</span>
          {(["severity", "category", "confidence"] as FindingsSort[]).map((s) => (
            <button
              key={s}
              type="button"
              className={`results-sort-btn${sort === s ? " results-sort-btn--active" : ""}`}
              aria-pressed={sort === s}
              onClick={() => onSort(s)}
              id={`results-sort-${s}`}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Count */}
      <div className="results-findings-table__count" aria-live="polite">
        {filtered.length} finding{filtered.length !== 1 ? "s" : ""}
        {(selectedCategory || selectedSeverity) ? " (filtered)" : ""}
      </div>

      {/* Column headers */}
      <div className="results-findings-table__header" aria-hidden="true">
        <span className="results-findings-table__col-num">#</span>
        <span className="results-findings-table__col-sev">Severity</span>
        <span className="results-findings-table__col-cat">Category</span>
        <span className="results-findings-table__col-conf">Confidence</span>
        <span className="results-findings-table__col-expand" />
      </div>

      {/* Rows */}
      <div className="results-findings-table__rows">
        {filtered.length === 0 ? (
          <div className="results-empty--filtered">
            No findings match the current filters.
          </div>
        ) : (
          items.map((finding, i) => {
            const globalIdx = (page - 1) * 20 + i;
            const stagger = i < 12 ? `stagger-${i + 1}` : "";
            return (
              <div
                key={`${finding.category}-${finding.probe_id}-${globalIdx}`}
                className={`animate-slide-up findings-list__item ${stagger}`}
              >
                <FindingRow
                  finding={finding}
                  index={globalIdx}
                  expanded={expandedFinding === globalIdx}
                  onToggle={() => handleToggle(globalIdx)}
                />
              </div>
            );
          })
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="results-findings-table__pagination">
          <button
            type="button"
            className="button button--secondary"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            id="results-page-prev"
          >
            ← Previous
          </button>
          <span className="results-findings-table__page-info">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            className="button button--secondary"
            disabled={page >= totalPages}
            onClick={() => onPage(page + 1)}
            id="results-page-next"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
//  Recommendation card
// ─────────────────────────────────────────────

function RecommendationCard({ rec, index }: {
  rec: { category: string; severity: string; actions: string[] };
  index: number;
}) {
  return (
    <div
      className="results-rec-card"
      id={`results-rec-${index}`}
    >
      <div className="results-rec-card__header">
        <span className="results-rec-card__category">{categoryLabel(rec.category)}</span>
        <SeverityBadge severity={rec.severity} />
      </div>
      <ol className="results-rec-card__actions">
        {rec.actions.map((action, i) => (
          <li key={i} className="results-rec-card__action">
            {action}
          </li>
        ))}
      </ol>
    </div>
  );
}

// ─────────────────────────────────────────────
//  Engine footer
// ─────────────────────────────────────────────

function EngineFooter({ report }: { report: ScanReport }) {
  const { engine, meta } = report;
  return (
    <div className="results-engine-footer" id="results-engine-footer">
      <div className="results-engine-footer__row">
        <span className="results-engine-footer__label">Scan type</span>
        <span className="results-engine-footer__value">{scanTypeLabel(engine.name)}</span>
      </div>
      <div className="results-engine-footer__row">
        <span className="results-engine-footer__label">Probes run</span>
        <span className="results-engine-footer__value">{engine.total_probes}</span>
      </div>
      {engine.duration_sec > 0 && (
        <div className="results-engine-footer__row">
          <span className="results-engine-footer__label">Duration</span>
          <span className="results-engine-footer__value">{formatDuration(engine.duration_sec)}</span>
        </div>
      )}
      <div className="results-engine-footer__row">
        <span className="results-engine-footer__label">Scan depth</span>
        <span className="results-engine-footer__value results-engine-footer__value--caps">
          {meta.scan_depth}
        </span>
      </div>
      <div className="results-engine-footer__row">
        <span className="results-engine-footer__label">Generated</span>
        <span className="results-engine-footer__value">{formatTimestamp(meta.report_generated_at)}</span>
      </div>
      <div className="results-engine-footer__row">
        <span className="results-engine-footer__label">Scan ID</span>
        <span className="results-engine-footer__value results-engine-footer__value--mono">
          {meta.scan_id}
        </span>
      </div>
      {scanOutcomeDetails(engine).map((detail, index) => (
        <div className="results-engine-footer__row" key={index}>{index === 0 ? `Assessment: ${assessmentState(report) === "unknown" ? "completion unverified" : assessmentState(report)}` : detail}</div>
      ))}
      {meta.output_dir && !meta.output_dir.includes("[simulation") && (
        <div className="results-engine-footer__row">
          <span className="results-engine-footer__label">Output dir</span>
          <span className="results-engine-footer__value results-engine-footer__value--mono">
            {scanDisplayText(meta.output_dir)}
          </span>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
//  Main page component
// ─────────────────────────────────────────────

export function ResultsPage({ onViewActions, onExport, onNewScan, onDeploy }: ResultsPageProps) {
  const { state: reportState, dispatch } = useReportContext();

  // ── If no report yet, show nothing (a real scan must complete first) ──
  const report: ScanReport | null = useMemo(() => {
    return reportState.report || null;
  }, [reportState.report]);

  // ── Filter/sort/page dispatch helpers ──
  const setCategory = useCallback((cat: string | null) => {
    dispatch({ type: REPORT_ACTIONS.SET_CATEGORY_FILTER, payload: cat });
  }, [dispatch]);

  const setSeverity = useCallback((sev: string | null) => {
    dispatch({ type: REPORT_ACTIONS.SET_SEVERITY_FILTER, payload: sev });
  }, [dispatch]);

  const setSort = useCallback((s: FindingsSort) => {
    dispatch({ type: REPORT_ACTIONS.SET_FINDINGS_SORT, payload: s });
  }, [dispatch]);

  const setPage = useCallback((p: number) => {
    dispatch({ type: REPORT_ACTIONS.SET_FINDINGS_PAGE, payload: p });
  }, [dispatch]);

  const setExpanded = useCallback((idx: number | null) => {
    dispatch({ type: "SET_EXPANDED_FINDING", payload: idx });
  }, [dispatch]);

  // ── Category card filter toggle ──
  const handleCategoryCardClick = useCallback((catId: string) => {
    setCategory(reportState.selected_category === catId ? null : catId);
  }, [reportState.selected_category, setCategory]);

  // ── Guard: no report available ──
  if (!report) {
    return (
      <div className="results-page" id="results-page">
        <PageHeader title="Security Results" />
        <AlertBanner type="error" message="No scan report available. Please run a scan first." />
        <div className="results-page__actions">
          <button
            type="button"
            className="button button--primary"
            onClick={onNewScan}
            id="results-new-scan"
          >
            Start New Scan
          </button>
        </div>
      </div>
    );
  }

  const { summary, breakdown, categories, findings, recommendations } = report;
  const hasFindings = summary.total_findings > 0;
  const categoryIds = [...new Set([...(report.meta.categories ?? []), ...Object.keys(categories)])]
    .sort((a, b) => (categories[b]?.count ?? 0) - (categories[a]?.count ?? 0));
  const maxCategoryCount = Math.max(1, ...Object.values(categories).map(category => category.count));
  const completion = assessmentState(report);

  // Simulated report provenance label
  const isSimulated = report.meta.scan_id.startsWith("sim-");

  return (
    <div className="results-page" id="results-page">
      {/* ── A. Page Header ── */}
      <PageHeader
        title="Security Results"
        subtitle={report.meta.target}
      />

      {/* Simulation provenance notice — not shown to end users with real backend */}
      {isSimulated && (
        <AlertBanner
          type="info"
          message="Simulation mode: findings below are generated for demonstration. Connect the backend for real scan results."
        />
      )}

      <ScanScope report={report} />

      <section className="results-page__section results-score-panel" id="results-score-section" aria-label="Observed results">
        <div className="results-score-panel__gauge">
          {completion === "complete"
            ? <ScoreGauge score={summary.risk_score} level={summary.risk_level} />
            : <div className="results-observed-score">
                <span className="results-observed-score__label">Observed score</span>
                <strong>{Number.isFinite(summary.risk_score) ? summary.risk_score : "—"}<small> / 100</small></strong>
                <span>{completion === "incomplete" ? "Incomplete assessment" : "Completion unverified"}</span>
                <p>Returned checks only</p>
              </div>}
        </div>
        <div className="results-score-panel__overview">
          <div className="results-score-panel__headline">
            <div className="results-stat"><span className="results-stat__value" id="results-total-findings">{summary.total_findings}</span><span className="results-stat__label">Reported findings</span></div>
            <p>Higher scores indicate greater observed risk.<br />A score is not a probability of compromise.</p>
          </div>
          <div id="results-severity-section"><h2 className="results-page__section-title">Severity distribution</h2><SeverityBar breakdown={breakdown} total={summary.total_findings} /></div>
        </div>
        <p className="results-score-panel__caveat"><strong>No findings does not mean safe.</strong> Results apply only to the tested target, selected scope, and checks that completed. Untested behavior remains unassessed.</p>
      </section>

      {/* ── D. Category Cards ── */}
      {categoryIds.length > 0 && (
        <section className="results-page__section" id="results-categories-section">
          <h2 className="results-page__section-title">Findings by category</h2>
          <p className="results-page__section-desc">Bar length compares finding counts; badges show the highest reported severity. Select a category to filter the evidence below.</p>
          <div className="results-category-chart">
            {categoryIds.map((id) => (
              <CategoryCard
                key={id}
                id={id}
                data={categories[id]}
                maxCount={maxCategoryCount}
                inScope={(report.meta.categories ?? []).includes(id)}
                selected={reportState.selected_category === id}
                onClick={() => handleCategoryCardClick(id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* ── E. Findings Table ── */}
      <section className="results-page__section" id="results-findings-section">
        <h2 className="results-page__section-title">
          {hasFindings ? "Findings" : "Findings — None Detected"}
        </h2>
        <FindingsTable
          report={report}
          selectedCategory={reportState.selected_category}
          selectedSeverity={reportState.selected_severity}
          sort={reportState.findings_sort}
          page={reportState.findings_page}
          expandedFinding={reportState.expanded_finding}
          onCategoryFilter={setCategory}
          onSeverityFilter={setSeverity}
          onSort={setSort}
          onPage={setPage}
          onExpand={setExpanded}
        />
      </section>

      {!isSimulated && <ReportComparison key={report.meta.scan_id} report={report} />}

      {/* ── F. Recommendations ── */}
      {recommendations.length > 0 && (
        <section className="results-page__section" id="results-recommendations-section">
          <h2 className="results-page__section-title">Recommendations</h2>
          <div className="results-rec-grid">
            {recommendations.slice(0, 4).map((rec, i) => (
              <RecommendationCard key={rec.category} rec={rec} index={i} />
            ))}
          </div>
          {recommendations.length > 4 && (
            <button
              type="button"
              className="button button--ghost results-page__more-recs"
              onClick={onViewActions}
              id="results-view-all-recs"
            >
              View all {recommendations.length} recommendations →
            </button>
          )}
        </section>
      )}

      {!hasFindings && (
        <section className="results-page__section" id="results-no-recommendations">
          <h2 className="results-page__section-title">Recommendations</h2>
          <p className="results-page__no-recs">
            {completion !== "complete" ? "Review Scan Details and rerun unfinished checks to complete the assessment." : "Review the selected scope and test additional behaviors before making a deployment decision."}
          </p>
        </section>
      )}

      {/* ── W1.2: OWASP LLM Top 10 Coverage Map ── */}
      {report.normalization?.coverage_map && (
        <section className="results-page__section" id="results-owasp-section">
          <h2 className="results-page__section-title">OWASP LLM Top 10 Coverage</h2>
          <p className="results-page__section-desc">
            Reported framework mapping. A mapped finding or tested category does not establish complete coverage.
          </p>
          <OwaspCoverageMap
            coverageMap={report.normalization.coverage_map as Record<string, unknown>}
          />
        </section>
      )}

      {/* ── G. Engine Footer ── */}
      <section className="results-page__section results-page__section--faint" id="results-engine-section">
        <h2 className="results-page__section-title results-page__section-title--sm">
          Scan Details
        </h2>
        <EngineFooter report={report} />
      </section>

      {/* ── H. Action Bar ── */}
      <div className="results-page__actions" id="results-actions">
        {onDeploy && <button className="button button--primary" id="results-deploy" onClick={onDeploy}>Compare cloud deployments</button>}
        <button
          type="button"
          className="button button--primary"
          onClick={onViewActions}
          id="results-view-actions"
        >
          View Recommendations
        </button>
        <button
          type="button"
          className="button button--secondary"
          onClick={onExport}
          id="results-export"
        >
          Export Report
        </button>
        <button
          type="button"
          className="button button--ghost"
          onClick={onNewScan}
          id="results-new-scan-btn"
        >
          New Scan
        </button>
      </div>
    </div>
  );
}
