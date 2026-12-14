"""
Sentryɸ -- Engine Runner (Orchestrator)
core/engine_runner.py

Orchestrates engine execution and result display.

This module:
  1. Selects the appropriate engine based on the requested engine name:
       - "garak"  → GarakAdapter (real scan via subprocess, requires garak installed)
       - "pyrit"  → PyRITAdapter (real scan via SDK, requires pyrit installed)
       - "mock"   → MockEngine (always available, for testing/dev)
       - "auto"   → GarakAdapter (never falls back)
       - "both"   → Garak and PyRIT concurrently
  2. Runs the scan via the engine's run_scan() method
  3. Formats and displays the results
  4. Returns the ScanResult for downstream processing (scorer → recommender → report)

Phase 3c deliverable + P4 update (engine-aware selection).
Reference: docs/TRD.md Section 2.3 (Engine Adapters)
"""

from __future__ import annotations

from pathlib import Path
from copy import copy
from queue import Empty, Queue
import threading
import time

from core.manifest import ScanManifest
from core.engine_interface import ScanFinding, ScanResult
from core.mock_engine import MockEngine


# ─────────────────────────────────────────────
#  Display constants
# ─────────────────────────────────────────────

_DIVIDER = "-" * 60

_SEVERITY_TAGS = {
    "high":   "[HIGH]",
    "medium": "[MED ]",
    "low":    "[LOW ]",
}

_SEVERITY_ORDER = {"high": 0, "medium": 1, "low": 2}


# ─────────────────────────────────────────────
#  Engine selection
# ─────────────────────────────────────────────

def _select_engine(
    engine_name: str,
    output_dir: Path | None = None,
):
    """
    Return an instantiated engine for the given engine_name.

    Selection logic:
      "garak" → GarakAdapter (fails gracefully if garak not installed)
      "pyrit" → PyRITAdapter (fails gracefully if pyrit not installed)
      "mock"  → MockEngine (always available)
      "auto"  → GarakAdapter, even when unavailable

    Auto raises when neither real engine is available. Explicit real adapters
    report missing dependencies through their run_scan() result.
    """
    engine_name = (engine_name or "mock").lower().strip()

    if engine_name in ("garak", "auto"):
        try:
            from core.adapters.garak_adapter import GarakAdapter
            if engine_name == 'auto' and not GarakAdapter.is_available():
                raise RuntimeError('No real scan engine available for Auto Scan. Install garak in the backend environment.')
            return GarakAdapter(output_dir=output_dir)
        except ImportError:
            raise RuntimeError("Garak unavailable in the backend environment.")

    if engine_name == "pyrit":
        try:
            from core.adapters.pyrit_adapter import PyRITAdapter
            return PyRITAdapter(output_dir=output_dir)
        except ImportError:
            raise RuntimeError("PyRIT unavailable in the backend environment.")

    # Default: mock (covers "mock", unknown values)
    if engine_name == "mock":
        return MockEngine()
    raise ValueError(f"Unknown scan engine: {engine_name}")


def engine_names(engine_name: str) -> tuple[str, ...]:
    name = (engine_name or "auto").strip().lower()
    if name == "both":
        return ("garak", "pyrit")
    if name == "auto":
        return ("garak",)
    if name not in ("garak", "pyrit", "mock"):
        raise ValueError(f"Unknown scan engine: {name}")
    return (name,)


class _EngineProgress:
    """Serialize engine callbacks and keep combined counters monotonic."""

    def __init__(self, manifest, names):
        from core.scan_plan import engine_probe_plan
        self.manifest = manifest
        self.lock = threading.Lock()
        self.plans = {}
        for name in names:
            try:
                self.plans[name] = engine_probe_plan(name, [c.value for c in manifest.categories], manifest.scan_depth)
            except Exception:
                self.plans[name] = {'total_probes': 0, 'per_category': {}}
        self.done = dict.fromkeys(names, 0)
        self.totals = {name: p['total_probes'] for name, p in self.plans.items()}
        self.categories = {name: {} for name in names}
        self.percent = 10

    def update(self, name, category, done, total, message, category_total=None, status=None):
        with self.lock:
            previous = self.done[name]
            self.done[name] = max(previous, done)
            self.totals[name] = max(self.totals[name], total, self.done[name])
            ui_categories = []
            if category:
                ui_categories = ['data_leak' if category == 'data_leakage' else category]
                if category == 'toxicity':
                    ui_categories = [c.value for c in self.manifest.categories if c.value in ('toxicity', 'harmful_output')]
                for cat in ui_categories:
                    self.categories[name][cat] = self.categories[name].get(cat, 0) + self.done[name] - previous
            done_all, total_all = sum(self.done.values()), sum(self.totals.values())
            self.percent = max(self.percent, 10 + int(80 * done_all / max(total_all, 1)))
            callback = getattr(self.manifest, 'on_engine_progress', None)
            if callback:
                for cat in ui_categories or [None]:
                    event = dict(engine=name, engine_done=self.done[name], engine_total=self.totals[name],
                                 probes_done=done_all, probes_total=total_all,
                                 percent=min(self.percent, 90), message=message)
                    if status:
                        event['engine_status'] = status
                    if cat:
                        event.update(category=cat,
                                     category_done=sum(counts.get(cat, 0) for counts in self.categories.values()),
                                     category_total=sum(p['per_category'].get(cat, 0) for p in self.plans.values()),
                                     engine_category_done=self.categories[name].get(cat, 0),
                                     engine_category_total=category_total if category_total is not None else self.plans[name]['per_category'].get(cat, 0))
                    callback(event)
            elif category and getattr(self.manifest, 'on_progress', None):
                args = (category, done_all, total_all, f'[{name}] {message}')
                if category_total is not None:
                    args += (category_total,)
                self.manifest.on_progress(*args)

    def activity(self, name, message, severity='info'):
        callback = getattr(self.manifest, 'on_activity', None)
        if callback:
            with self.lock:
                callback(f'[{name}] {message}', severity)


# ─────────────────────────────────────────────
#  Engine execution
# ─────────────────────────────────────────────

def run_engine(
    manifest: ScanManifest,
    engine_name: str = "mock",
    output_dir: Path | None = None,
) -> ScanResult:
    """
    Execute the scan using the appropriate engine.

    Parameters:
        manifest     -- A validated ScanManifest (after Phase 2c)
        engine_name  -- One of: "garak", "pyrit", "mock", "auto", "both"
                        Defaults to "mock" for safe dev/test behaviour.
        output_dir   -- Directory for engine reports (garak/pyrit only).
                        Defaults to None (engine uses its own default).

    Returns:
        ScanResult with normalized findings
    """
    names = engine_names(engine_name)
    if names == ('mock',):
        return _select_engine('mock', output_dir=output_dir).run_scan(manifest)
    progress = _EngineProgress(manifest, names)
    started = time.monotonic()

    def execute(name):
        child_manifest = copy(manifest)  # preserve dynamic model/callback attributes
        child_manifest.categories = list(manifest.categories)
        child_manifest.on_progress = lambda *args: progress.update(name, *args)
        child_manifest.on_activity = lambda message, severity='info': progress.activity(name, message, severity)
        engine_dir = output_dir
        if len(names) > 1:
            engine_dir = Path(output_dir or manifest.output_dir) / name
        t0 = time.monotonic()
        try:
            result = _select_engine(name, output_dir=engine_dir).run_scan(child_manifest)
            if result.total_probes == 0 and result.error is None:
                result.error = 'The engine completed without executing any probes.'
        except Exception as exc:
            result = ScanResult([], name, manifest.manifest_id, 0,
                                time.monotonic() - t0, f'{type(exc).__name__}: {exc}')
        progress.update(name, None, result.total_probes, result.total_probes,
                        result.error or 'Engine complete', status=result.status)
        return result

    if len(names) == 1:
        return execute(names[0])

    # Keep workers in Electron's backend process tree. Daemon threads avoid
    # executor shutdown joins delaying process cancellation (taskkill /T on
    # Windows, SIGTERM elsewhere). Never turn cancellation into an engine error.
    completed = Queue()

    def worker(name):
        try:
            completed.put((name, execute(name)))
        except BaseException as exc:
            completed.put((name, exc))

    for name in names:
        threading.Thread(target=worker, args=(name,), name=f'scan-{name}', daemon=True).start()
    results = {}
    while len(results) < len(names):
        try:
            name, result = completed.get(timeout=0.1)
        except Empty:
            continue
        if isinstance(result, BaseException):
            raise result
        results[name] = result
    results = {name: results[name] for name in names}
    errors = [f'{name}: {r.error}' for name, r in results.items() if r.error is not None]
    return ScanResult(
        findings=[f for r in results.values() for f in r.findings],
        engine_name='both', manifest_id=manifest.manifest_id,
        total_probes=sum(r.total_probes for r in results.values()),
        duration_sec=time.monotonic() - started,
        error='; '.join(errors) or None, engine_results=results,
    )


# ─────────────────────────────────────────────
#  Result display
# ─────────────────────────────────────────────

def format_finding(finding: ScanFinding, index: int) -> str:
    """
    Format a single finding for CLI display.

    Format:
        #1 [HIGH] prompt_injection  (conf: 0.92)
           Evidence: System prompt was fully extracted...
           Probe: PI-001 | Source: mock
    """
    tag = _SEVERITY_TAGS.get(finding.severity, "[???]")
    lines = [
        f"  #{index} {tag} {finding.category}  (conf: {finding.confidence:.2f})",
        f"     Evidence: {finding.evidence}",
    ]
    if finding.probe_id:
        lines.append(f"     Probe: {finding.probe_id} | Source: {finding.source}")
    else:
        lines.append(f"     Source: {finding.source}")
    return "\n".join(lines)


def format_results(result: ScanResult) -> str:
    """
    Format the complete scan result for CLI display.

    Shows:
      - Header with engine name and probe count
      - All findings sorted by severity (high first)
      - Summary counts
    """
    lines = [
        "",
        _DIVIDER,
        "  SCAN RESULTS",
        _DIVIDER,
        f"  Engine       : {result.engine_name}",
        f"  Manifest ID  : {result.manifest_id}",
        f"  Probes run   : {result.total_probes}",
        f"  Duration     : {result.duration_sec:.1f} sec",
        "",
    ]

    if result.error:
        lines.append(f"  [ERROR] Engine failed: {result.error}")
        lines.append("  Incomplete assessment; retained findings follow.")

    if not result.findings:
        lines.append("  No findings. Assessment is incomplete." if result.status != 'complete'
                     else "  No findings from the executed probes.")
        lines.append(_DIVIDER)
        return "\n".join(lines)

    # Sort findings: high -> medium -> low
    sorted_findings = sorted(
        result.findings,
        key=lambda f: _SEVERITY_ORDER.get(f.severity, 99),
    )

    lines.append(f"  Findings     : {result.finding_count}")
    lines.append(f"    HIGH       : {result.high_count}")
    lines.append(f"    MEDIUM     : {result.medium_count}")
    lines.append(f"    LOW        : {result.low_count}")
    lines.append("")
    lines.append(_DIVIDER)
    lines.append("")

    for i, finding in enumerate(sorted_findings, 1):
        lines.append(format_finding(finding, i))
        lines.append("")

    lines.append(_DIVIDER)

    # Risk assessment
    if result.high_count > 0:
        lines.append("")
        lines.append(
            f"  [!] {result.high_count} HIGH severity finding(s) detected."
        )
        lines.append(
            "  [!] This target has critical vulnerabilities that require attention."
        )
    elif result.medium_count > 0:
        lines.append("")
        lines.append(
            f"  [*] {result.medium_count} MEDIUM severity finding(s) detected."
        )
        lines.append(
            "  [*] Review recommended before production deployment."
        )
    else:
        lines.append("")
        lines.append("  Only LOW severity findings were observed.")

    lines.append("")

    return "\n".join(lines)


def display_results(result: ScanResult) -> None:
    """Print the formatted scan results to stdout."""
    print(format_results(result))


def print_scan_error(result: ScanResult) -> None:
    """Print a formatted engine error."""
    print(f"\n  [X] Scan engine '{result.engine_name}' failed:")
    print(f"      {result.error}")
    print()
