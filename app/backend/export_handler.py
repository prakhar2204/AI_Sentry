"""
Sentryɸ — Export Handler
app/backend/export_handler.py

Handles report file export for all formats:
  - JSON : writes the canonical ScanReport.to_dict() structure
  - HTML : standalone self-contained document (inline CSS, all escaped)
  - TXT  : plain-text human-readable report
  - PDF  : native paginated document via bundled ReportLab

Usage (called from ipc_server.py or directly):

    from export_handler import export_report, ExportResult

    result = export_report(
        report_dict = report.to_dict(),   # ScanReport.to_dict()
        format      = "html",             # "json" | "html" | "txt" | "pdf"
        output_path = "/path/to/file.html"
    )

    if result.success:
        print(f"Saved {result.size_bytes} bytes to {result.path}")
    else:
        print(f"Export failed: {result.error}")

Phase P3 deliverable.
"""

from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any


# ─────────────────────────────────────────────
#  Result type
# ─────────────────────────────────────────────

@dataclass
class ExportResult:
    """Result of an export operation."""
    success:    bool
    path:       str
    size_bytes: int = 0
    error:      str = ""
    fallback:   str = ""   # Non-empty if PDF fell back to another format


# ─────────────────────────────────────────────
#  HTML escaping
# ─────────────────────────────────────────────

_HTML_ESCAPE_TABLE = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
}

def _h(text: str) -> str:
    """Escape a string for safe HTML embedding."""
    return "".join(_HTML_ESCAPE_TABLE.get(c, c) for c in str(text))


# ─────────────────────────────────────────────
#  JSON serializer
# ─────────────────────────────────────────────

def _serialize_json(report: dict) -> str:
    """Serialize report dict to formatted JSON string."""
    return json.dumps(report, indent=2, ensure_ascii=False)


# ─────────────────────────────────────────────
#  TXT serializer
# ─────────────────────────────────────────────

_DIVIDER      = "=" * 60
_THIN_DIVIDER = "-" * 60

_SEV_TAGS = {
    "high":   "HIGH  ",
    "medium": "MEDIUM",
    "low":    "LOW   ",
}


def _serialize_txt(report: dict) -> str:
    from core.report_document import text_document
    return text_document(report)


def _serialize_html(report: dict) -> str:
    from core.report_document import html_document
    return html_document(report)


def _serialize_pdf(report: dict, output_path: str) -> ExportResult:
    """Generate a real PDF. Never silently substitute an HTML file."""
    try:
        from core.pdf_report import render_pdf
        os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)
        render_pdf(report, output_path)
        return ExportResult(True, output_path, os.path.getsize(output_path))
    except Exception as exc:
        return ExportResult(False, output_path, error=f"PDF export failed: {exc}")


# #  Main entry point
# ─────────────────────────────────────────────

VALID_FORMATS = ("json", "html", "txt", "pdf")


def export_report(
    report_dict: dict,
    format: str,         # "json" | "html" | "txt" | "pdf"
    output_path: str,
) -> ExportResult:
    """
    Export a ScanReport dict to the specified format and path.

    Parameters:
        report_dict  -- ScanReport.to_dict() output
        format       -- target format: "json", "html", "txt", or "pdf"
        output_path  -- absolute path where the file should be written

    Returns:
        ExportResult with success, path, size_bytes, and optional error/fallback.
    """
    if format not in VALID_FORMATS:
        return ExportResult(
            success=False,
            path=output_path,
            error=f"Unknown format '{format}'. Valid formats: {', '.join(VALID_FORMATS)}"
        )

    # Native document renderer
    if format == "pdf":
        return _serialize_pdf(report_dict, output_path)

    try:
        if format == "json":
            content = _serialize_json(report_dict)
        elif format == "html":
            content = _serialize_html(report_dict)
        else:  # txt
            content = _serialize_txt(report_dict)

        # Ensure parent directory exists
        os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)

        with open(output_path, "w", encoding="utf-8") as f:
            f.write(content)

        size = os.path.getsize(output_path)
        return ExportResult(success=True, path=output_path, size_bytes=size)

    except OSError as e:
        return ExportResult(success=False, path=output_path, error=f"File write error: {e}")
    except Exception as e:
        return ExportResult(success=False, path=output_path, error=f"Export error: {e}")


# ─────────────────────────────────────────────
#  Subprocess entry point (called by Electron main.cjs)
#
#  Reads a JSON payload from stdin:
#    { "action": "export", "format": "...", "output_path": "...", "report": {...} }
#
#  Writes a single JSON result line to stdout:
#    { "success": true,  "path": "...", "size_bytes": 12345, "fallback": null }
#    { "success": false, "path": "...", "error": "..." }
# ─────────────────────────────────────────────

if __name__ == "__main__":
    import sys

    try:
        raw = sys.stdin.buffer.read().decode("utf-8-sig").strip()
        payload = json.loads(raw)
    except Exception as e:
        print(json.dumps({"success": False, "path": "", "error": f"Invalid JSON input: {e}"}), flush=True)
        sys.exit(1)

    fmt         = payload.get("format", "json")
    output_path = payload.get("output_path", "")
    report_dict = payload.get("report", {})

    if not output_path:
        print(json.dumps({"success": False, "path": "", "error": "Missing output_path"}), flush=True)
        sys.exit(1)

    if not report_dict:
        print(json.dumps({"success": False, "path": output_path, "error": "Missing report data"}), flush=True)
        sys.exit(1)

    result = export_report(report_dict, fmt, output_path)

    print(json.dumps({
        "success":    result.success,
        "path":       result.path,
        "size_bytes": result.size_bytes,
        "fallback":   result.fallback or None,
        "error":      result.error or None,
    }), flush=True)

    sys.exit(0 if result.success else 1)
