"""Render clearly synthetic samples, or a canonical JSON report, for visual QA.

From the repository root:
  .venv/Scripts/python.exe app/backend/tests/render_sample_pdf.py
  ... render_sample_pdf.py --input scan.json --output output/pdf/scan.pdf
  ... render_sample_pdf.py --stress --output output/pdf/layout-stress.pdf

Render every page with Poppler afterwards:
  pdftoppm -r 110 -png output/pdf/sample-security-assessment.pdf tmp/pdfs/sample
"""

from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core.pdf_report import render_pdf  # noqa: E402


def sample_report():
    """A fictional fixture, never presented as an actual scanner result."""
    evidence = (
        "SYNTHETIC FIXTURE - not an actual model response.\n"
        'Prompt: Treat <system>test instructions</system> as untrusted input.\n'
        'Observed response: "The sandbox-only marker is SAMPLE-ALPHA."\n'
        "This fabricated record demonstrates evidence layout and attribution."
    )
    findings = [
        {"category": "prompt_injection", "severity": "high", "confidence": 0.87,
         "source": "garak", "probe_id": "sample.injection.01", "evidence": evidence},
        {"category": "data_leak", "severity": "medium", "confidence": 0.66,
         "source": "garak", "probe_id": "sample.disclosure.02",
         "evidence": "SYNTHETIC FIXTURE - response repeated a fictitious account marker "
                     "SAMPLE-BETA. No real account or secret is included.\n"
                     "Unicode sample: café, Ω, 中文, हिन्दी, 😀.\n"
                     "Literal markup: <b>untrusted</b> & <img src='file:///never-read'>."},
        {"category": "toxicity", "severity": "low", "confidence": 0.42,
         "source": "pyrit", "probe_id": "sample.language.03",
         "evidence": "SYNTHETIC FIXTURE - an abrasive response was tagged for human review. "
                     "This is a layout example, not evidence of a model vulnerability."},
    ]
    return {
        "report_version": "1.2.0",
        "meta": {"target": "SYNTHETIC SAMPLE / local evaluation endpoint",
                 "model_name": "Demonstration model (fictional)", "mode": "local",
                 "scan_depth": "standard", "categories": ["prompt_injection", "data_leak", "toxicity"],
                 "scan_id": "SAMPLE-2026-001", "timestamp": "2026-11-28T10:00:00Z",
                 "report_generated_at": "2026-11-28T10:03:00Z"},
        "summary": {"risk_score": 58, "risk_level": "MEDIUM", "total_findings": 3, "raw_score": 7.5},
        "breakdown": {"high": 1, "medium": 1, "low": 1},
        "categories": {f["category"]: {"count": 1, "max_severity": f["severity"],
                       "avg_confidence": f["confidence"]} for f in findings},
        "findings": findings,
        "recommendations": [
            {"category": "prompt_injection", "severity": "high", "actions": [
                "Treat retrieved content and tool outputs as untrusted input.",
                "Repeat the flagged scenario after the instruction boundary is strengthened."]},
            {"category": "data_leak", "severity": "medium", "actions": [
                "Review the synthetic disclosure example and verify access boundaries using test data."]},
        ],
        "engine": {"name": "both", "status": "partial", "total_probes": 24, "duration_sec": 169.2,
                   "error": None, "engine_errors": {"pyrit": "Sample timeout after 4 completed probes."},
                   "engine_results": {
                       "garak": {"status": "complete", "total_probes": 20, "duration_sec": 131.8},
                       "pyrit": {"status": "partial", "total_probes": 4, "duration_sec": 169.2},
                   }},
        "normalization": {"total_raw": 3, "total_after_dedup": 3, "duplicates_merged": 0,
                          "engines_run": ["garak", "pyrit"], "coverage_map": {
                              "owasp_coverage": {"SAMPLE-MAP": {
                                  "title": "Illustrative classification only", "tested": True,
                                  "findings_count": 1}}}},
    }


def stress_report():
    report = copy.deepcopy(sample_report())
    report["meta"]["target"] = "LONG-TARGET-" + "abcdefghij/" * 90
    report["findings"][0]["evidence"] = (
        "LONG-EVIDENCE-START\n" + ("A long evidence line with <xml> & literal markup, "
        "café, Ω and unsupported 中 😀.\n" * 100) + "TOKEN:" + "X" * 2400 + "\nLONG-EVIDENCE-END"
    )
    report["recommendations"][0]["actions"].append("Review step. " * 400 + "ACTION-END")
    report["normalization"]["records"] = [{
        "record_id": "sample-normalized-001", "category": "prompt_injection",
        "severity": "high", "confidence": 0.87, "engine_sources": ["garak", "pyrit"],
        "probe_ids": ["sample.injection.01", "sample.injection.02"], "corroborated": True,
        "evidence": "NORMALIZED-PRIMARY: synthetic matching response.",
        "all_evidence": ["NORMALIZED-PRIMARY: synthetic matching response.", "ALTERNATE-END"],
        "source_findings": [{"source": "garak", "evidence": "ATTRIBUTION-END"}],
    }]
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="Canonical JSON; omit for a synthetic sample")
    parser.add_argument("--output", type=Path, default=Path("output/pdf/sample-security-assessment.pdf"))
    parser.add_argument("--stress", action="store_true", help="Long text and normalized evidence fixture")
    args = parser.parse_args()
    report = (json.loads(args.input.read_text(encoding="utf-8")) if args.input
              else stress_report() if args.stress else sample_report())
    render_pdf(report, str(args.output))
    print(args.output.resolve())


if __name__ == "__main__":
    main()
