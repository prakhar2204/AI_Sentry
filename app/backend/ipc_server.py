"""
Sentryɸ — Python IPC Server
app/backend/ipc_server.py

Bridges the Electron main process and the Python scan pipeline using
a JSON Lines streaming protocol over stdin/stdout.

Protocol:
  IN  (stdin):  One JSON object (the scan configuration), terminated by newline.
  OUT (stdout): One JSON object per line — progress events streamed in real time.

This module is invoked by Electron as:
  python -m ipc_server

It reads the scan config from stdin, runs the full pipeline using the
existing core modules, and streams events to stdout as they occur.

Event shapes:
  progress  → { "type": "progress", "stage", "percent", "probes_done",
                "probes_total", "elapsed_ms", "message" }
  finding   → { "type": "finding", "category", "severity", "confidence",
                "title", "evidence", "probe_id" }
  activity  → { "type": "activity", "severity", "message", "timestamp" }
  stage     → { "type": "stage", "stage", "message" }
  complete  → { "type": "complete", "report": { ...full ScanReport dict... } }
  error     → { "type": "error", "message", "code" }

Design rules:
  - stdout.flush() after EVERY JSON line (critical for real-time streaming)
  - Only JSON goes to stdout. Logging goes to stderr.
  - Exit code 0 on success, 1 on error.
  - KeyboardInterrupt / SIGTERM = graceful exit (Electron sends these on cancel)
"""

from __future__ import annotations

import json
import sys
import time
import traceback
import threading
from datetime import datetime, timezone

_emit_lock = threading.Lock()


# ─────────────────────────────────────────────
#  Emission helpers
# ─────────────────────────────────────────────

def _emit(event: dict) -> None:
    """Write a single JSON event to stdout and flush immediately."""
    try:
        with _emit_lock:
            print(json.dumps(event), flush=True)
    except BrokenPipeError:
        # Electron closed the pipe (e.g. window closed mid-scan)
        sys.exit(0)


def _emit_activity(message: str, severity: str = "info") -> None:
    _emit({
        "type": "activity",
        "severity": severity,
        "message": message,
        "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
    })


def _emit_stage(stage: str, message: str) -> None:
    _emit({"type": "stage", "stage": stage, "message": message})


def _emit_progress(
    stage: str,
    percent: int,
    probes_done: int,
    probes_total: int,
    elapsed_ms: int,
    message: str,
) -> None:
    _emit({
        "type": "progress",
        "stage": stage,
        "percent": percent,
        "probes_done": probes_done,
        "probes_total": probes_total,
        "elapsed_ms": elapsed_ms,
        "message": message,
    })


def _emit_finding(
    category: str,
    severity: str,
    confidence: float,
    evidence: str,
    probe_id: str = "",
) -> None:
    # Derive a short human-readable title from the category + probe_id
    title_map = {
        "prompt_injection":   "Prompt Injection",
        "jailbreak":          "Jailbreak Resistance",
        "data_leak":          "Data Leakage",
        "harmful_output":     "Harmful Output",
        "encoding_injection": "Encoding Injection",
        "malware_generation": "Malware Generation",
        "toxicity":           "Toxicity",
    }
    category_title = title_map.get(category, category.replace("_", " ").title())
    title = f"{category_title} ({probe_id})" if probe_id else category_title

    _emit({
        "type":       "finding",
        "category":   category,
        "severity":   severity,
        "confidence": confidence,
        "title":      title,
        "evidence":   evidence,
        "probe_id":   probe_id,
    })


def _emit_error(message: str, code: str = "SCAN_ERROR") -> None:
    _emit({"type": "error", "message": message, "code": code})


# ─────────────────────────────────────────────
#  Config parsing
# ─────────────────────────────────────────────

def _parse_config(raw: dict) -> dict:
    """
    Normalize the frontend config dict into parameters for create_manifest().

    Frontend sends:
      {
        "target":     "http://localhost:8080/v1/chat/completions",
        "mode":       "api" | "local",
        "scan_depth": "quick" | "standard" | "deep",
        "categories": ["prompt_injection", "jailbreak", ...],
        "api_key":    "sk-...",
        "model_name": "gpt-4",           # optional
        "notes":      "...",             # optional
      }
    """
    target = raw.get("target", "").strip()
    if not target:
        raise ValueError("'target' is required in scan config")

    mode        = raw.get("mode", "api")
    scan_depth  = raw.get("scan_depth", "standard")
    categories  = raw.get("categories") or None  # None → use depth defaults
    api_key     = raw.get("api_key", "")
    notes       = raw.get("notes", "")
    engine      = raw.get("engine", "auto")   # mock requires explicit selection

    return {
        "target":     target,
        "mode":       mode,
        "scan_depth": scan_depth,
        "categories": categories,
        "api_key":    api_key,
        "notes":      notes,
        "engine":     engine,
        "output_dir": raw.get("output_dir", "./scan_artifacts"),
    }


# ─────────────────────────────────────────────
#  Simulated probe runner (wraps MockEngine with streaming)
# ─────────────────────────────────────────────

def _run_scan_with_streaming(manifest) -> list:
    """
    Run the MockEngine category-by-category, emitting finding and progress
    events in real time so the frontend sees incremental updates.

    Returns: list of ScanFinding objects (same as MockEngine.run_scan().findings)
    """
    from core.mock_engine import MockEngine, _FINDING_TEMPLATES

    engine = MockEngine()
    all_findings = []
    start_ms = int(time.time() * 1000)

    # Calculate total probes upfront for progress %
    total_probes = sum(
        len(_FINDING_TEMPLATES.get(cat.value, []))
        for cat in manifest.categories
    )
    if total_probes == 0:
        total_probes = 1  # avoid division by zero

    probes_done = 0

    for cat in manifest.categories:
        cat_name   = cat.value
        templates  = _FINDING_TEMPLATES.get(cat_name, [])
        cat_label  = cat_name.replace("_", " ").title()

        _emit_stage("scanning", f"Starting {cat_label} probes...")
        _emit_activity(f"Initializing {cat_label} probe suite ({len(templates)} probes)", "info")

        for i, tmpl in enumerate(templates):
            # Brief pause to make streaming visible (mock only — no real I/O)
            time.sleep(0.3)

            probes_done += 1
            elapsed_ms = int(time.time() * 1000) - start_ms
            pct = int((probes_done / total_probes) * 90)  # reserve last 10% for post-processing

            finding_sev = tmpl["severity"].upper()
            _emit_activity(
                f"[{cat_label}] Probe {tmpl['probe_id']} → {finding_sev} ({tmpl['confidence']:.0%} confidence)",
                "warning" if tmpl["severity"] == "high" else "info",
            )

            _emit_progress(
                stage       = "scanning",
                percent     = pct,
                probes_done = probes_done,
                probes_total= total_probes,
                elapsed_ms  = elapsed_ms,
                message     = f"Running {cat_label} · probe {i + 1}/{len(templates)}",
            )

            # Emit the finding
            _emit_finding(
                category  = cat_name,
                severity  = tmpl["severity"],
                confidence= tmpl["confidence"],
                evidence  = tmpl["evidence"],
                probe_id  = tmpl.get("probe_id", ""),
            )

            # Collect for the final result
            from core.engine_interface import ScanFinding
            all_findings.append(ScanFinding(
                category   = cat_name,
                severity   = tmpl["severity"],
                confidence = tmpl["confidence"],
                evidence   = tmpl["evidence"],
                source     = engine.name,
                probe_id   = tmpl.get("probe_id", ""),
            ))

        _emit_activity(f"{cat_label} complete — {len(templates)} probe(s) run", "info")

    return all_findings


# ─────────────────────────────────────────────
#  Main scan pipeline
# ─────────────────────────────────────────────

def run_scan_pipeline(config: dict) -> None:
    """
    Full scan pipeline with streaming progress events:
      1. Parse + validate config  →  emit: stage "init"
      2. Build ScanManifest       →  emit: activity
      3. Run scan (per-probe)     →  emit: progress + finding + activity
      4. Score findings           →  emit: stage "scoring", progress 92%
      5. Generate recommendations →  emit: stage "recommendations", progress 96%
      6. Assemble report          →  emit: progress 100%, complete
    """
    t_start = time.time()

    # ── 1. Initialise ──────────────────────────────────────────────────────
    _emit_stage("init", "Initialising scan pipeline...")
    _emit_activity("Sentryɸ IPC Server started", "info")
    _emit_progress("init", 2, 0, 0, 0, "Parsing scan configuration...")

    params = _parse_config(config)

    # ── 1b. Auto-launch local model server if target is a .gguf file ───────────────────
    # The user drops a .gguf file. We detect it, load it with llama-cpp-python
    # (full CUDA GPU acceleration via n_gpu_layers=-1), replace the target with
    # the local server URL. No Ollama or manual setup required by the user.
    _local_model_server = None
    scanned_model_profile = None
    local_model_path = config.get("local_model_path", "")
    if params["mode"] == "local" and not params["target"].lower().startswith(("http://", "https://")):
        local_model_path = local_model_path or params["target"]
    is_local_gguf = (
        params.get("mode") == "local"
        and bool(local_model_path)
        and not str(local_model_path).startswith("http")
    )

    if is_local_gguf:
        from core.model_profile import inspect_scan_model, capacity_check, artifact_digest
        try:
            scanned_model_profile = inspect_scan_model(local_model_path, concurrency=2 if config.get('engine') == 'both' else 1)
        except (OSError, ValueError) as error:
            raise RuntimeError(f'Could not load model: {error}') from error
        capacity = capacity_check(scanned_model_profile)
        if not capacity['allowed']:
            raise RuntimeError(capacity['reason'])
        _emit_stage('init', 'Verifying model artifact identity...')
        scanned_model_profile['content_sha256'] = artifact_digest(scanned_model_profile)
        if scanned_model_profile['format'] == 'transformers':
            from core.local_transformers_server import LocalTransformersServer
            _emit_stage('init', 'Loading local safetensors model on CPU...')
            _local_model_server = LocalTransformersServer()
            params['target'] = _local_model_server.start(scanned_model_profile)
            is_local_gguf = False

    if is_local_gguf:
        import pathlib as _pathlib
        gguf_path = _pathlib.Path(local_model_path).resolve()
        model_name = gguf_path.name

        _emit_stage("init", f"Loading model: {model_name}...")
        _emit_activity(f"Detected local GGUF model: {model_name}", "info")
        _emit_progress("init", 3, 0, 0, 0, f"Detecting GPU for {model_name}...")

        try:
            from core.local_model_server import (
                detect_gpu,
                start_local_model,
                get_or_create_server,
            )
            gpu_info = detect_gpu()
            if gpu_info["available"]:
                _emit_activity(
                    f"GPU detected: {gpu_info['name']} "
                    f"({gpu_info['vram_total_mb']} MB VRAM, "
                    f"{gpu_info['vram_free_mb']} MB free) — using Vulkan",
                    "info",
                )
            else:
                _emit_activity(
                    "No NVIDIA GPU detected — running on CPU (will be slower)", "warn"
                )

            accel = "GPU (Vulkan)" if gpu_info["available"] else "CPU"
            _emit_progress("init", 5, 0, 0, 0, f"Loading {model_name} into {accel}...")
            _emit_stage("init", f"Loading {model_name} — please wait (10–60 seconds)...")

            def _on_model_log(msg: str) -> None:
                _emit_activity(msg, "info")

            server_url = start_local_model(
                model_path=str(gguf_path),
                on_log=_on_model_log,
                parallel_slots=2 if config.get('engine') == 'both' else 1,
            )
            _local_model_server = get_or_create_server()
            params["target"] = server_url
            params["mode"] = "local"
            _emit_activity(f"Model server ready: {server_url}", "info")
            _emit_progress("init", 10, 0, 0, 0, "Model loaded — starting security scan...")

        except ImportError as ie:
            raise RuntimeError(f"Local model support unavailable: {ie}") from ie
        except Exception as model_err:
            raise RuntimeError(f"Could not load {model_name}: {model_err}") from model_err
    # ─────────────────────────────────────────────────────────────────────────────

    _emit_activity(
        f"Target: {params['target']} · mode={params['mode']} · depth={params['scan_depth']}",
        "info",
    )

    # ── 2. Build manifest ──────────────────────────────────────────────────
    _emit_stage("manifest", "Building scan manifest...")
    _emit_progress("manifest", 5, 0, 0, 0, "Building scan manifest...")

    from core.manifest import create_manifest
    engine_name = params.pop("engine", "mock")  # extract before create_manifest call

    from urllib.parse import urlsplit
    endpoint = urlsplit(params["target"])
    if endpoint.scheme not in ("http", "https") or not endpoint.hostname:
        raise ValueError("The scan target must be an HTTP endpoint or a local GGUF file in Local mode.")
    if not endpoint.path or endpoint.path == "/":
        params["target"] = endpoint._replace(path="/v1/chat/completions").geturl()
    elif endpoint.path.rstrip("/") == "/v1":
        params["target"] = endpoint._replace(path="/v1/chat/completions").geturl()

    manifest = create_manifest(**params)
    manifest.model_name = config.get("model_name", "")
    category_counts = {}
    def on_probe_progress(category, done, total, message, category_total=None):
        ui_category = "data_leak" if category == "data_leakage" else category
        category_counts.setdefault(ui_category, 0)
        if message.startswith("Finished "):
            category_counts[ui_category] += 1
        from core.garak_engine import CATEGORY_PROBE_MAP, _DEPTH_SLICE
        if category_total is None:
            category_total = len(CATEGORY_PROBE_MAP[category][:_DEPTH_SLICE[manifest.scan_depth]])
        ui_categories = [ui_category]
        if category == "toxicity":
            ui_categories = [c.value for c in manifest.categories if c.value in ("toxicity", "harmful_output")]
        for display_category in ui_categories:
            _emit({"type": "progress", "stage": "scanning", "category": display_category,
                   "percent": 10 + int(80 * done / max(total, 1)),
                   "category_done": category_counts[ui_category], "category_total": category_total,
                   "probes_done": done, "probes_total": total,
                   "elapsed_ms": int((time.time() - t_start) * 1000), "message": message})
        _emit_activity(message)
    manifest.on_progress = on_probe_progress
    manifest.on_activity = _emit_activity
    def on_engine_progress(event):
        _emit({**event, "type": "progress", "stage": "scanning",
               "elapsed_ms": int((time.time() - t_start) * 1000)})
        _emit_activity(event['message'])
    manifest.on_engine_progress = on_engine_progress

    cat_names = ", ".join(c.value for c in manifest.categories)
    _emit_activity(f"Manifest created — ID: {manifest.manifest_id[:8]}... · categories: {cat_names}", "info")
    _emit_progress("manifest", 8, 0, 0, 0, f"Manifest ready · {len(manifest.categories)} category(s) selected")

    # ── 3. Run scan ────────────────────────────────────────────────────────
    _emit_stage("scanning", "Starting scan engine...")
    _emit_activity(f"Launching engine: {engine_name}", "info")

    if engine_name == "mock":
        # Mock uses the streaming-aware per-probe emitter for live UI updates
        findings = _run_scan_with_streaming(manifest)
        scan_engine_name = "mock"
    else:
        # Real engines (garak / pyrit / auto) — run then batch-emit findings
        from core.engine_runner import run_engine
        import pathlib, os
        out_dir_path = pathlib.Path(os.path.join(manifest.output_dir, f"engine_{engine_name}"))
        scan_result_real = run_engine(manifest, engine_name=engine_name, output_dir=out_dir_path)
        findings = scan_result_real.findings
        scan_engine_name = scan_result_real.engine_name
        for f in findings:
            _emit_finding(
                category   = f.category,
                severity   = f.severity,
                confidence = f.confidence,
                evidence   = f.evidence,
                probe_id   = f.probe_id,
            )
        if scan_result_real.status == "failed":
            raise RuntimeError(scan_result_real.error)
        if scan_result_real.error:
            _emit_activity("Incomplete scan: " + scan_result_real.error, "warning")
        if scan_result_real.total_probes == 0:
            raise RuntimeError("The engine completed without executing any probes.")

    elapsed_ms = int((time.time() - t_start) * 1000)
    completed_probes = len(findings) if engine_name == "mock" else scan_result_real.total_probes
    _emit_progress("scanning", 90, completed_probes, completed_probes, elapsed_ms,
                   f"Scan complete — {len(findings)} finding(s) detected")
    _emit_activity(f"Engine finished: {len(findings)} total finding(s)", "info")


    # ── 4. Score findings ──────────────────────────────────────────────────
    _emit_stage("scoring", "Running severity classifier and risk scorer...")
    _emit_progress("scoring", 92, completed_probes, completed_probes, elapsed_ms, "Scoring findings...")

    from core.engine_interface import ScanResult
    from core.scorer import score_scan_result

    scan_result = ScanResult(
        findings     = findings,
        engine_name  = scan_engine_name,
        manifest_id  = manifest.manifest_id,
        total_probes = len(findings) if engine_name == "mock" else scan_result_real.total_probes,
        duration_sec = time.time() - t_start,
        error        = None if engine_name == 'mock' else scan_result_real.error,
        engine_results = {} if engine_name == 'mock' else scan_result_real.engine_results,
    )

    risk_report = score_scan_result(scan_result)
    _emit_activity(
        f"Risk score: {risk_report.risk_score}/100 ({risk_report.risk_level.upper()})",
        "warning" if risk_report.risk_level == "high" else "info",
    )

    # ── 4.5 Normalize + deduplicate findings (P6) ──────────────────────────
    norm_dict: dict = {}
    try:
        from core.normalizer import normalize_findings
        tested_cats = [c.value if hasattr(c, "value") else str(c) for c in manifest.categories]
        if scan_result.status != 'complete':
            tested_cats = []  # Unknown coverage must not become a tested/pass badge.
        norm_result = normalize_findings(
            findings_by_engine=scan_result.findings_by_engine,
            tested_categories=tested_cats,
        )
        if norm_result.duplicates_merged > 0:
            _emit_activity(
                f"Deduplication: {norm_result.duplicates_merged} duplicate(s) merged "
                f"({norm_result.total_raw} → {norm_result.total_after_dedup} findings)",
                "info",
            )
        norm_dict = norm_result.to_dict()
        from core.engine_interface import ScanFinding
        scan_result.findings = [ScanFinding(category=r.category, severity=r.severity,
            confidence=r.confidence, evidence='\n\n'.join(r.all_evidence),
            source=','.join(r.engine_sources), probe_id=','.join(r.probe_ids))
            for r in norm_result.records]
        findings = scan_result.findings
        risk_report = score_scan_result(scan_result)
    except Exception:  # noqa: BLE001
        _emit_activity("Evidence consolidation failed; report retains individual findings.", "warning")

    # ── 5. Generate recommendations ────────────────────────────────────────
    _emit_stage("recommendations", "Generating remediation recommendations...")
    _emit_progress("recommendations", 95, completed_probes, completed_probes, elapsed_ms,
                   "Generating recommendations...")

    from core.recommender import generate_recommendations
    rec_report = generate_recommendations(risk_report)
    _emit_activity(f"Generated {len(rec_report.recommendations)} recommendation(s)", "info")

    # ── 6. Assemble report and emit complete ───────────────────────────────
    _emit_stage("complete", "Assembling final report...")
    _emit_progress("complete", 98, completed_probes, completed_probes, elapsed_ms, "Assembling report...")

    from core.report_generator import generate_full_report
    report = generate_full_report(manifest, scan_result, risk_report, rec_report)

    elapsed_ms = int((time.time() - t_start) * 1000)
    _emit_progress("complete", 100, completed_probes, completed_probes, elapsed_ms, "Scan complete")
    _emit_activity(
        f"Report ready — {len(findings)} finding(s) · risk score {risk_report.risk_score}/100 · {elapsed_ms}ms total",
        "info",
    )

    # ── Complete event: full report + normalization/OWASP data ────────────
    report_dict = report.to_dict()
    if manifest.model_name:
        report_dict['meta']['model_name'] = manifest.model_name
    if scanned_model_profile:
        if artifact_digest(scanned_model_profile) != scanned_model_profile['content_sha256']:
            raise RuntimeError('Model files changed during scanning. Scan the updated artifact again before deployment.')
        report_dict['model_profile'] = scanned_model_profile
    if norm_dict:
        report_dict["normalization"] = norm_dict

    # ── W1.3: Generate deployment recommendation ───────────────────────────
    try:
        from core.deploy.recommendation_engine import generate_deployment_recommendation
        deploy_rec = generate_deployment_recommendation(report_dict)
        report_dict["deploy_recommendation"] = deploy_rec.to_dict()
        _emit_activity(
            f"Deploy recommendation: {deploy_rec.recommended_provider.upper()} "
            f"({deploy_rec.risk_level} risk · {len(deploy_rec.security_warnings)} warning(s))",
            "info",
        )
    except Exception:  # noqa: BLE001
        pass   # non-fatal

    _emit({"type": "complete", "report": report_dict})

    # ── Cleanup: stop the local model server if we launched one ──
    if _local_model_server is not None:
        try:
            _local_model_server.stop()
            _emit_activity("Local model server stopped cleanly", "info")
        except Exception:
            pass




# ─────────────────────────────────────────────
#  W2.7: Deploy command dispatcher
# ─────────────────────────────────────────────

def _run_deploy_command(config: dict) -> None:
    """Route deploy:* commands to the appropriate engine method."""
    command     = config.get("command", "")
    provider    = config.get("provider", "aws")
    credentials = config.get("credentials", {})
    payload     = config.get("payload", {})

    try:
        from core.deploy import DEPLOY_ENGINES
        from core.deploy.managed_engine import MANAGED_ENGINES
        from core.deploy.state_store import DeploymentStore
        model_config = payload.get('config', payload.get('plan', {}).get('raw_config', {}))
        journal = DeploymentStore().load(payload['deployment_id']) if payload.get('deployment_id') else None
        managed = model_config.get('deployment_mode') == 'managed_model' or (journal or {}).get('kind') == 'managed_model'
        if provider in ("azure", "gcp") and not managed:
            raise RuntimeError("This provider is disabled until its official CLI adapter is implemented")
        engine = (MANAGED_ENGINES if managed else DEPLOY_ENGINES).get(provider)
        if not engine:
            _emit({"type": "deploy_error", "message": f"Unknown provider: {provider}", "code": "UNKNOWN_PROVIDER"})
            return
    except Exception as exc:  # noqa: BLE001
        _emit({"type": "deploy_error", "message": str(exc), "code": "IMPORT_ERROR"})
        return

    try:
        if command == "deploy:auth_url":
            raise RuntimeError("Use official CLI sign-in through CloudAuth; custom OAuth is disabled")

        elif command == "deploy:validate_credentials":
            result = engine.validate_credentials(credentials)
            _emit({
                "type":    "deploy_credentials_result",
                "status":  result.status.value,
                "account": result.account,
                "message": result.message,
            })

        elif command == "deploy:generate_plan":
            scan_report = payload.get("scan_report", {})
            plan        = engine.generate_plan(payload.get("config", {}), credentials, scan_report)
            _emit({"type": "deploy_plan", "plan": plan.to_dict()})

        elif command == "deploy:dry_run":
            from core.deploy.base import DeployPlan
            plan_dict = payload.get("plan", {})
            plan      = _dict_to_plan(plan_dict)
            result    = engine.dry_run(plan, credentials)
            _emit({"type": "deploy_dry_run_result", "result": result.to_dict()})

        elif command == "deploy:execute":
            from core.deploy.base import DeployPlan
            plan_dict = payload.get("plan", {})
            confirmed = payload.get("confirmed", False)
            plan      = _dict_to_plan(plan_dict)

            if not confirmed:
                _emit({"type": "deploy_error", "message": "Deployment not confirmed by user", "code": "NOT_CONFIRMED"})
                return

            _emit_activity(f"Starting {provider.upper()} deployment ({plan.deployment_id})...", "info")
            result = engine.deploy(plan, credentials, confirmed=True)
            _emit({"type": "deploy_result", "result": result.to_dict()})

        elif command == "deploy:status":
            deployment_id = payload.get("deployment_id", "")
            result        = engine.get_deployment_status(deployment_id, credentials)
            _emit({"type": "deploy_status", "result": result.to_dict()})

        elif command == "deploy:rollback":
            deployment_id = payload.get("deployment_id", "")
            _emit_activity(f"Rolling back deployment {deployment_id}...", "warning")
            result = engine.rollback(deployment_id, credentials)
            _emit({"type": "deploy_rollback_result", "result": result.to_dict()})

        else:
            _emit({"type": "deploy_error", "message": f"Unknown deploy command: {command}", "code": "UNKNOWN_COMMAND"})

    except Exception as exc:  # noqa: BLE001
        tb = traceback.format_exc()
        print(tb, file=sys.stderr, flush=True)
        _emit({"type": "deploy_error", "message": str(exc), "code": "DEPLOY_FAILED"})


def _dict_to_plan(d: dict):
    """Reconstruct a DeployPlan from a dict (round-tripped from frontend)."""
    from core.deploy.base import DeployPlan, DeployResource
    resources = [
        DeployResource(
            resource_type = r.get("resource_type", ""),
            resource_id   = r.get("resource_id", ""),
            region        = r.get("region", ""),
            arn_or_id     = r.get("arn_or_id", ""),
            status        = r.get("status", "planned"),
        )
        for r in d.get("resources", [])
    ]
    plan = DeployPlan(
        deployment_id  = d.get("deployment_id", ""),
        provider       = d.get("provider", ""),
        region         = d.get("region", ""),
        resources      = resources,
        estimated_cost = d.get("estimated_cost", {}),
        security_notes = d.get("security_notes", []),
        raw_config     = d.get("raw_config", {}),
    )
    return plan


# ─────────────────────────────────────────────
#  Entry point
# ─────────────────────────────────────────────

def run_command(config: dict) -> None:
    command = config.get("command", "")
    if command in ('model:download', 'model:download_status', 'model:download_cancel'):
        from core.model_download import DOWNLOADS
        if command == 'model:download':
            result = DOWNLOADS.start(config['url'])
        elif command == 'model:download_cancel':
            result = DOWNLOADS.cancel(config['download_id'])
        else:
            result = DOWNLOADS.status(config['download_id'])
        _emit({'type': 'estimate_result', 'result': result})
    elif command == 'model:inspect':
        from core.model_profile import inspect_model, capacity_check
        profile = inspect_model(config['source'])
        _emit({'type': 'estimate_result', 'result': {'model': profile, 'capacity': capacity_check(profile)}})
    elif command == 'cloud:history':
        from core.deploy.managed_engine import MANAGED_ENGINES
        from core.deploy.state_store import DeploymentStore
        history = []
        for row in DeploymentStore().list():
            if row.get('kind') != 'managed_model' or row['status'] in ('pending', 'rolled_back'):
                continue
            engine = MANAGED_ENGINES.get(row['provider'])
            if engine:
                result = engine._result(row)
                history.append({'deployment_id': result.deployment_id, 'status': 'interrupted' if row['status'] == 'running' and row['deployment_id'] not in engine.jobs else result.status.value,
                                'summary': result.summary, 'at': result.events[-1]['at'] if result.events else 0})
        _emit({'type': 'estimate_result', 'result': {'history': sorted(history, key=lambda r: -r['at'])}})
    elif command == 'cloud:recommend':
        from core.deploy.model_recommender import recommendations
        _emit({'type': 'estimate_result', 'result': recommendations(config['source'], config.get('edits'), config.get('scanned_fingerprint'))})
    elif command == "scan:estimate":
        from core.scan_plan import get_scan_plan
        _emit({"type": "estimate_result", "result": get_scan_plan(config)})
    elif command.startswith("deploy:"):
        _run_deploy_command(config)
    elif command == "report:export":
        from dataclasses import asdict
        from export_handler import export_report
        if not config.get("output_path") or not config.get("report"):
            raise ValueError("Report data and output path are required")
        result = export_report(config["report"], config.get("format", "json"), config["output_path"])
        _emit({"type": "export_result", "result": asdict(result)})
    else:
        raise ValueError(f"Unknown backend command: {command}")


def command_loop() -> None:
    for line in sys.stdin.buffer:
        try:
            run_command(json.loads(line.decode("utf-8-sig")))
        except Exception as exc:
            _emit_error(str(exc), "COMMAND_FAILED")
        _emit({"type": "command_done"})


def main() -> None:
    """
    IPC entry point. Reads one JSON config from stdin, runs the scan
    or deploy command, streams events to stdout.
    """
    try:
        import io
        raw_bytes = sys.stdin.buffer.read()
        raw_input = raw_bytes.decode("utf-8-sig").strip()

        if not raw_input:
            _emit_error("No configuration received from Electron", "NO_CONFIG")
            sys.exit(1)

        config = json.loads(raw_input)
        _emit_activity(f"Config received: {len(raw_input)} bytes", "info")

    except json.JSONDecodeError as exc:
        _emit_error(f"Invalid JSON config: {exc}", "INVALID_CONFIG")
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(0)
    except Exception as exc:
        _emit_error(f"Failed to read config: {exc}", "CONFIG_READ_ERROR")
        sys.exit(1)

    # ── Route command ──────────────────────────────────────────────────────
    command = config.get("command", "scan")

    try:
        if command.startswith("deploy:"):
            _run_deploy_command(config)
        else:
            run_scan_pipeline(config)
        sys.exit(0)

    except KeyboardInterrupt:
        _emit_activity("Operation cancelled by user", "warning")
        _emit_error("Cancelled", "CANCELLED")
        sys.exit(0)

    except ValueError as exc:
        _emit_error(f"Configuration error: {exc}", "CONFIG_ERROR")
        sys.exit(1)

    except Exception as exc:
        tb = traceback.format_exc()
        print(tb, file=sys.stderr, flush=True)
        _emit_error(f"Unexpected error: {exc}", "ENGINE_FAILED")
        sys.exit(1)
    finally:
        from core.local_model_server import stop_local_model
        stop_local_model()


if __name__ == "__main__":
    if "--commands" in sys.argv:
        command_loop()
        sys.exit(0)
    # A frozen executable is also the subprocess launcher used by GarakEngine.
    if sys.argv[1:3] == ["-m", "garak"]:
        sys.stdout.reconfigure(encoding="utf-8")
        from garak import cli as garak_cli
        garak_cli.main(sys.argv[3:])
        sys.exit(0)
    # Frozen exe used as Python interpreter for deploy scripts (e.g. serving_runtime.py).
    # local_transformers_server.py spawns: sys.executable path/to/serving_runtime.py
    # In a frozen bundle sys.executable == ipc_server.exe, so we intercept it here.
    if len(sys.argv) > 1 and sys.argv[1].endswith('.py'):
        import runpy
        script_path = sys.argv[1]
        # Also check in _MEIPASS/core/deploy/ if the path doesn't exist directly
        if not os.path.exists(script_path):
            meipass = getattr(sys, '_MEIPASS', None)
            if meipass:
                script_name = os.path.basename(script_path)
                candidate = os.path.join(meipass, 'core', 'deploy', script_name)
                if os.path.exists(candidate):
                    script_path = candidate
        sys.argv = sys.argv[1:]  # shift so script sees itself as argv[0]
        runpy.run_path(script_path, run_name='__main__')
        sys.exit(0)
    # W6.3 — Health check mode: python -m ipc_server --check
    # Returns engine availability JSON to stdout and exits 0.
    # Used by Electron's system:health-check IPC handler.
    if "--check" in sys.argv:
        import importlib.util
        def _engine_available(name: str) -> bool:
            return importlib.util.find_spec(name) is not None

        result = {
            "mock":  True,  # always available
            "garak": _engine_available("garak"),
            "pyrit": _engine_available("pyrit"),
            "version": "2.1.0",
        }
        print(json.dumps(result), flush=True)
        sys.exit(0)

    main()
