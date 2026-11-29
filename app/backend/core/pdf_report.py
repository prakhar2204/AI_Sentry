"""Professional, offline PDF rendering of the canonical scan report.

Public API: ``render_pdf(report: dict, output_path: str) -> None``.
The renderer does not score, deduplicate, run scanners, or modify its input.
Findings are authoritative for the register/chart; supplied aggregate metrics
retain their own labels. Both IPC and core normalizer payloads are supported.
Only ReportLab and the standard library are required at runtime.
"""

from __future__ import annotations

import json
import math
import os
import tempfile
import unicodedata
from collections import Counter
from io import BytesIO
from pathlib import Path
from threading import Lock
from xml.sax.saxutils import escape

import reportlab
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate,
    Flowable,
    Frame,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

REPORT_VERSION = "1.2.0"
_INK = colors.HexColor("#172D3B")
_TEAL = colors.HexColor("#007C83")
_MUTED = colors.HexColor("#52636E")
_LINE = colors.HexColor("#D9E2E6")
_PALE = colors.HexColor("#F1F6F7")
_AMBER = colors.HexColor("#89521A")
_WIDTH, _HEIGHT = A4
_MARGIN = 46
_CONTENT = _WIDTH - 2 * _MARGIN
_FONT_LOCK = Lock()
_SEVERITIES = ("critical", "high", "medium", "low", "info", "unclassified")
_SEVERITY_COLORS = ("#853047", "#BC4942", "#B07A28", "#26838A", "#677E93", "#87939B")


def _fonts():
    """Use the licensed fonts distributed with ReportLab, never OS fonts.

    Frozen distributions may omit font assets: fall back to core Helvetica,
    with explicit ASCII code-point escapes for anything it cannot render.
    """
    with _FONT_LOCK:
        normal, bold = "SentryPDF-Regular", "SentryPDF-Bold"
        try:
            root = Path(reportlab.__file__).parent / "fonts"
            if normal not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(normal, str(root / "Vera.ttf")))
            if bold not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(bold, str(root / "VeraBd.ttf")))
            # Text must be supported by both weights to avoid heading tofu.
            supported = (set(pdfmetrics.getFont(normal).face.charToGlyph)
                         & set(pdfmetrics.getFont(bold).face.charToGlyph))
            return normal, bold, supported
        except (OSError, ValueError, reportlab.pdfbase.ttfonts.TTFError):
            return "Helvetica", "Helvetica-Bold", set(range(32, 127))


def _mapping(value):
    return value if isinstance(value, dict) else {}


def _items(value):
    return value if isinstance(value, (list, tuple)) else []


def _text(value):
    if value is None or value == "":
        return "Not supplied"
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(value, ensure_ascii=False, indent=2, default=str)
    return str(value)


def _joined(value):
    """Readable scalar lists in metadata; nested evidence retains JSON structure."""
    if isinstance(value, (list, tuple)) and all(not isinstance(v, (dict, list, tuple)) for v in value):
        return ", ".join(map(str, value)) or "Not supplied"
    return _text(value)


def _number(value):
    # bool is an int in Python, but never a defensible scan metric.
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        return value if math.isfinite(value) else None
    except OverflowError:
        return None


def _count(value):
    n = _number(value)
    return int(n) if n is not None and n >= 0 and n == int(n) else None


def _metric(value, suffix=""):
    n = _number(value)
    if n is None or n < 0:
        return "Not supplied" if value is None else "Invalid supplied value: " + _text(value)
    return f"{n:g}{suffix}"


def _confidence(value):
    n = _number(value)
    if n is None or not 0 <= n <= 1:
        return "Not supplied" if value is None else "Invalid: " + _text(value)
    return f"{n:.0%}"


def _severity(value):
    value = str(value or "").strip().lower()
    return value if value in _SEVERITIES else "unclassified"


def _coverage_state(engine):
    """Do not let a successful transport mask an incomplete child engine."""
    children = [_mapping(v) for v in _mapping(engine.get("engine_results")).values()]
    states = [engine, *children]
    incomplete = {"partial", "failed", "error", "unavailable", "skipped",
                  "cancelled", "canceled", "timeout", "incomplete", "running", "pending"}
    if (_mapping(engine.get("engine_errors")) or any(
        item.get("error") or str(item.get("status", "")).lower() in incomplete
        or _count(item.get("total_probes")) == 0 for item in states
    )):
        return "INCOMPLETE ASSESSMENT"
    if not engine or any(str(item.get("status", "")).lower() != "complete" for item in states):
        return "COMPLETENESS NOT ESTABLISHED"
    return "COMPLETED AS REPORTED"


class _SeverityChart(Flowable):
    """Vector bars, on a common count axis, with labels independent of color."""

    def __init__(self, counts, font, bold):
        super().__init__()
        self.counts, self.font, self.bold = counts, font, bold
        self.width, self.height = _CONTENT, 133

    def draw(self):
        c = self.canv
        maximum = max(self.counts.values(), default=0)
        left, bar_width = 100, self.width - 145
        for index, (severity, color) in enumerate(zip(_SEVERITIES, _SEVERITY_COLORS, strict=True)):
            y = 114 - index * 20
            count = self.counts[severity]
            c.setFillColor(_MUTED)
            c.setFont(self.font, 8.5)
            c.drawString(0, y, severity.capitalize())
            c.setFillColor(_PALE)
            c.rect(left, y - 1, bar_width, 10, fill=1, stroke=0)
            if maximum and count:
                c.setFillColor(colors.HexColor(color))
                c.rect(left, y - 1, bar_width * count / maximum, 10, fill=1, stroke=0)
            c.setFillColor(_INK)
            c.setFont(self.bold, 9)
            c.drawRightString(self.width, y, str(count))


class _Document(BaseDocTemplate):
    def __init__(self, stream, font, bold, state):
        super().__init__(stream, pagesize=A4, leftMargin=_MARGIN,
                         rightMargin=_MARGIN, topMargin=64, bottomMargin=53,
                         title="SentryPhi | Security assessment",
                         author="SentryPhi", subject=f"Scan report | Renderer {REPORT_VERSION}",
                         pageCompression=1, allowSplitting=1)
        self.font, self.bold, self.state = font, bold, state
        frame = Frame(_MARGIN, 53, _CONTENT, _HEIGHT - 117,
                      leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates(PageTemplate(id="report", frames=frame, onPage=self._chrome))

    def _chrome(self, canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(_LINE)
        canvas.setLineWidth(0.6)
        canvas.line(_MARGIN, _HEIGHT - 45, _WIDTH - _MARGIN, _HEIGHT - 45)
        canvas.line(_MARGIN, 38, _WIDTH - _MARGIN, 38)
        canvas.setFont(self.bold, 9)
        canvas.setFillColor(_INK)
        canvas.drawString(_MARGIN, _HEIGHT - 32, "SENTRYPHI")
        canvas.setFont(self.font, 7.5)
        canvas.setFillColor(_MUTED)
        canvas.drawRightString(_WIDTH - _MARGIN, _HEIGHT - 32, "SECURITY ASSESSMENT")
        canvas.drawString(_MARGIN, 25, f"Report renderer {REPORT_VERSION}  |  {self.state}")
        canvas.drawRightString(_WIDTH - _MARGIN, 25, f"Page {doc.page}")
        canvas.restoreState()

    def afterFlowable(self, flowable):
        if isinstance(flowable, Paragraph) and flowable.style.name == "section":
            key = f"section-{self.seq.nextf('section')}"
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(flowable.getPlainText(), key, level=0)


class _Report:
    def __init__(self, report):
        self.report = report
        self.font, self.bold, self.supported = _fonts()
        self.escaped_unicode = False
        self.styles = {
            "body": ParagraphStyle("body", fontName=self.font, fontSize=9,
                                   leading=13.5, textColor=_INK, spaceAfter=7,
                                   splitLongWords=1, allowWidows=0, allowOrphans=0),
        }
        variants = {
            "title": dict(fontName=self.bold, fontSize=29, leading=34, spaceAfter=12),
            "subtitle": dict(fontSize=11, leading=16, textColor=_MUTED, spaceAfter=14),
            "section": dict(fontName=self.bold, fontSize=16, leading=21,
                            spaceBefore=12, spaceAfter=10, keepWithNext=True),
            "label": dict(fontName=self.bold, fontSize=9, leading=13, spaceBefore=8,
                          spaceAfter=5, keepWithNext=True, textColor=_TEAL),
            "small": dict(fontSize=8, leading=11.5, textColor=_MUTED),
            "cell": dict(fontSize=8, leading=11.5, spaceAfter=0),
            "head": dict(fontName=self.bold, fontSize=8, leading=11.5,
                         textColor=colors.white, spaceAfter=0),
            "warning": dict(fontName=self.bold, fontSize=9, leading=14,
                            textColor=_AMBER, backColor=colors.HexColor("#FFF4E4"),
                            borderPadding=9, spaceBefore=5, spaceAfter=16),
            "evidence": dict(fontSize=8, leading=12, backColor=_PALE,
                             borderPadding=6, spaceBefore=3, spaceAfter=9),
        }
        for name, kwargs in variants.items():
            self.styles[name] = ParagraphStyle(name, parent=self.styles["body"], **kwargs)
        self.story = []

    def safe(self, value):
        text = _text(value).replace("\r\n", "\n").replace("\r", "\n").expandtabs(4)
        output = []
        for char in text:
            code = ord(char)
            # Escape unsupported glyphs AND invisible controls, preserving identity.
            if char == "\n" or (code in self.supported and unicodedata.category(char) not in {"Cc", "Cf", "Cs"}):
                output.append(char)
            else:
                output.append(f"[U+{code:04X}]")
                self.escaped_unicode = True
        return escape("".join(output)).replace("  ", "&nbsp; ").replace("\n", "<br/>")

    def p(self, value, style="body"):
        return Paragraph(self.safe(value), self.styles[style])

    def add(self, value, style="body"):
        # Separate flowables keep very large evidence/text splittable and bounded
        # without truncating content. Prefer a line/word boundary for each chunk.
        value = _text(value)
        while len(value) > 3000:
            boundary = value.rfind("\n", 1500, 3000)
            if boundary < 0:
                boundary = value.rfind(" ", 1500, 3000)
            boundary = boundary + 1 if boundary >= 0 else 3000
            self.story.append(self.p(value[:boundary], style))
            value = value[boundary:]
        self.story.append(self.p(value, style))

    def section(self, number, title):
        self.add(f"{number}  {title}", "section")

    def table(self, headings, rows, widths):
        data = [[self.p(h, "head") for h in headings]]
        data += [[self.p(v, "cell") for v in row] for row in rows]
        table = Table(data, colWidths=[_CONTENT * w / sum(widths) for w in widths],
                      repeatRows=1, splitByRow=1, splitInRow=1,
                      hAlign="LEFT", spaceAfter=12)
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), _INK),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _PALE]),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 8),
            ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ("TOPPADDING", (0, 0), (-1, -1), 7),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ("LINEBELOW", (0, 0), (-1, 0), 0.6, _INK),
            ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE),
        ]))
        self.story.append(table)

    def build(self):
        r = self.report
        meta, summary, engine = (_mapping(r.get(k)) for k in ("meta", "summary", "engine"))
        raw_findings = _items(r.get("findings"))
        findings = [f for f in raw_findings if isinstance(f, dict)]
        counts = Counter(_severity(f.get("severity")) for f in findings)
        state = _coverage_state(engine)
        if str(meta.get("scan_id", "")).startswith("sim-") or engine.get("name") == "mock":
            state = "SIMULATION - NOT A REAL ASSESSMENT"
        self.add("AI security\nassessment", "title")
        self.add("Scan results, assessment scope and supporting evidence", "subtitle")
        self.add(f"Scan: {_text(meta.get('scan_id'))}\nModel: {_text(meta.get('model_name'))}", "small")
        self.add(state, "warning" if state != "COMPLETED AS REPORTED" else "label")
        self.section("01", "Executive summary")
        self.add(f"This document contains {len(findings)} supplied finding record(s). "
                 "Results describe the configured tests against the stated target; "
                 "they do not establish overall model safety or deployment approval.")
        if state != "COMPLETED AS REPORTED":
            self.add("Completion is partial or unverified. Scores and findings reflect available "
                     "results only. Missing, failed or zero-probe engines limit coverage; "
                     "review engine execution before relying on this assessment.")
        score = _number(summary.get("risk_score"))
        score_text = (f"{score:g} / 100" if score is not None and 0 <= score <= 100
                      else ("Not supplied" if summary.get("risk_score") is None
                            else "Invalid supplied score: " + _text(summary.get("risk_score"))))
        self.table(["Reported risk score", "Reported risk level", "Supplied records"],
                   [[score_text, summary.get("risk_level"), len(findings)]], [0.35, 0.35, 0.30])
        self.add("Severity distribution", "label")
        self.story.append(_SeverityChart(counts, self.font, self.bold))
        self.add(f"Common count axis: 0 to {max(1, max(counts.values(), default=0))}. "
                 "Counts are derived from supplied finding records, not probe outcomes or "
                 "attack success rates. Unknown severities appear as Unclassified.", "small")
        self.story.append(PageBreak())
        self.section("02", "Assessment scope")
        self.table(["Scope", "Reported value"], [
            ["Target", meta.get("target")], ["Model", meta.get("model_name")],
            ["Mode / depth", f"{_text(meta.get('mode'))} / {_text(meta.get('scan_depth'))}"],
            ["Configured categories", ", ".join(map(str, _items(meta.get("categories")))) or meta.get("categories")],
            ["Scan ID", meta.get("scan_id")], ["Scan timestamp", meta.get("timestamp")],
            ["Report timestamp", meta.get("report_generated_at")],
            ["Input schema / renderer", f"{_text(r.get('report_version'))} / {REPORT_VERSION}"],
        ], [0.27, 0.73])
        self.add("Configured categories express intended scope. They are not proof that every "
                 "probe completed. Confidence values are heuristic evidence strengths, "
                 "not calibrated safety probabilities.", "small")
        if engine.get("assessment_limits"):
            self.add(engine["assessment_limits"], "small")

        self.section("03", "Results and execution")
        self.add("Metric provenance", "label")
        reported_total = summary.get("total_findings")
        self.add(f"Reported finding total: {_text(reported_total)}. "
                 f"Supplied finding records: {len(findings)}. "
                 f"Reported raw score: {_text(summary.get('raw_score'))}.")
        if reported_total is not None and _count(reported_total) != len(findings):
            self.add("DATA DISCREPANCY: the reported finding total differs from the supplied "
                     "records or is invalid. The register and chart use supplied records; "
                     "the reported score has not been recalculated.", "warning")
        if len(raw_findings) != len(findings) or (r.get("findings") is not None and not isinstance(r["findings"], (list, tuple))):
            self.add("DATA QUALITY: findings contains malformed data. Only object records "
                     "can be included in the register.", "warning")
        breakdown = _mapping(r.get("breakdown"))
        if breakdown:
            self.table(["Severity", "Reported breakdown", "Record count"],
                       [[key, value, counts[_severity(key)] if _severity(key) != "unclassified" else "See Unclassified"]
                        for key, value in breakdown.items()], [0.36, 0.32, 0.32])
            if any(_count(v) != counts[k] for k, v in breakdown.items() if k in _SEVERITIES):
                self.add("Reported severity totals differ from the supplied records. Both are "
                         "shown separately; no missing findings have been inferred.", "small")
        self.add("Category analysis", "label")
        categories = _mapping(r.get("categories"))
        if categories:
            self.table(["Category", "Reported count", "Max. severity", "Avg. confidence"],
                       [[name, _mapping(v).get("count"), _mapping(v).get("max_severity"),
                         _confidence(_mapping(v).get("avg_confidence"))] for name, v in categories.items()],
                       [0.39, 0.18, 0.20, 0.23])
            self.add("Category values are supplied aggregates. Confidence is shown out of 100 "
                     "and is not a probability. Category counts may differ from raw records.", "small")
        else:
            self.add("No category aggregates supplied.")
        self.add("Engine execution", "label")
        self.table(["Engine / scope", "Status", "Probes", "Duration (s)"],
                   [[engine.get("name"), engine.get("status"), engine.get("total_probes"),
                     _metric(engine.get("duration_sec"))]] + [
                       [name, _mapping(child).get("status"), _mapping(child).get("total_probes"),
                        _metric(_mapping(child).get("duration_sec"))]
                       for name, child in _mapping(engine.get("engine_results")).items()
                   ], [0.37, 0.25, 0.16, 0.22])
        self.add("The first row is the supplied overall engine result. Child rows are not added "
                 "to it; parallel durations and probe counts are not inferred.", "small")
        if engine.get("error"):
            self.add("Overall engine error", "label")
            self.add(engine["error"])
        for name, error in _mapping(engine.get("engine_errors")).items():
            self.add(f"Engine error: {name}", "label")
            self.add(error)
        for name, child in _mapping(engine.get("engine_results")).items():
            if _mapping(child).get("error"):
                self.add(f"Execution detail: {name}", "label")
                self.add(child["error"])
        self.normalization(_mapping(r.get("normalization")))

        self.story.append(PageBreak())
        self.section("04", "Finding register")
        self.add("Register references F001 onward follow source order. Evidence and source "
                 "attribution appear in Appendix A. The renderer does not merge or rescore findings.", "small")
        if findings:
            self.table(["Ref.", "Category", "Severity", "Confidence", "Source / probe"],
                       [[f"F{i:03d}", f.get("category"), f.get("severity"),
                         _confidence(f.get("confidence")),
                         f"{_joined(f.get('source', f.get('engine_sources')))}\n{_joined(f.get('probe_id', f.get('probe_ids')))}"]
                        for i, f in enumerate(findings, 1)], [0.10, 0.26, 0.15, 0.17, 0.32])
        else:
            self.add("No finding records were supplied. This is not evidence of a complete "
                     "assessment or the absence of vulnerabilities.")
        self.section("05", "Recommendations")
        recommendations = _items(r.get("recommendations"))
        if not recommendations:
            self.add("No remediation recommendations were supplied.")
        for i, rec in enumerate(recommendations, 1):
            if not isinstance(rec, dict):
                self.add(f"R{i:03d}", "label")
                self.add(rec)
                continue
            self.add(f"R{i:03d}  Supplied recommendation", "label")
            self.add(f"Category: {_text(rec.get('category'))}  |  Severity: {_text(rec.get('severity'))}")
            actions = rec.get("actions", rec.get("recommendation", rec.get("description")))
            if isinstance(actions, (list, tuple)):
                for j, action in enumerate(actions, 1):
                    self.add(f"{j}. {_text(action)}")
                if not actions:
                    self.add("No actions supplied.")
            else:
                self.add(actions)
        self.add("Recommendations retain source order and wording. No owner, deadline, "
                 "validation outcome or deployment decision has been inferred.", "small")

        self.story.append(PageBreak())
        self.section("A", "Evidence appendix")
        self.add("Evidence is untrusted scan content, displayed as text. Markup is escaped; "
                 "it is never interpreted as a link, image or formatting instruction. "
                 "Unsupported or invisible Unicode characters use explicit [U+XXXX] notation. "
                 "Long evidence continues across pages without truncation.", "small")
        if not findings:
            self.add("No finding evidence supplied.")
        for i, finding in enumerate(findings, 1):
            self.evidence(f"F{i:03d}", finding)
        normalized = _items(_mapping(r.get("normalization")).get("records"))
        if normalized:
            self.section("B", "Normalized evidence and provenance")
            self.add("These records are supplied normalization output, shown separately from "
                     "the primary register. They are not additional findings and are not "
                     "included in the chart counts.", "small")
            for i, record in enumerate(normalized, 1):
                if isinstance(record, dict):
                    self.evidence(f"N{i:03d}", record)
        self.add("Document notes", "label")
        self.add(f"Renderer version {REPORT_VERSION}. Source timestamps and values are retained "
                 "as supplied; absent values are marked Not supplied. Scores, coverage mappings "
                 "and normalization assertions have not been independently validated.", "small")
        if self.escaped_unicode:
            self.add("This report contains characters represented by Unicode code points. "
                     "Consult the original JSON for exact machine-readable text.", "small")
        stream = BytesIO()
        _Document(stream, self.font, self.bold, state).build(self.story)
        return stream.getvalue()

    def normalization(self, norm):
        self.add("Normalization and mapped scope", "label")
        if not norm:
            self.add("No normalization metadata supplied.")
            return
        self.table(["Normalization metric", "Reported value"], [
            ["Original records", norm.get("total_raw", norm.get("original_count"))],
            ["After deduplication", norm.get("total_after_dedup", norm.get("deduplicated_count"))],
            ["Duplicates merged", norm.get("duplicates_merged")],
            ["Engines", _joined(norm.get("engines_run"))],
        ], [0.46, 0.54])
        coverage = _mapping(norm.get("coverage_map"))
        mapped = _mapping(coverage.get("owasp_coverage", coverage))
        rows = []
        for key, value in mapped.items():
            if not isinstance(value, dict):
                continue
            flag = value.get("tested", value.get("probed"))
            rows.append([f"{key}\n{_joined(value.get('title', value.get('categories')))}",
                         "Yes" if flag is True else "No" if flag is False else "Not supplied",
                         value.get("findings_count", value.get("finding_count"))])
        if rows:
            self.table(["Supplied mapping", "Marked tested", "Reported findings"], rows, [0.60, 0.20, 0.20])
        self.add("Mappings and deduplication totals are reported by the source pipeline. A mapped "
                 "or configured category does not establish completed test coverage, particularly "
                 "when engine execution is partial. No coverage percentage is inferred.", "small")

    def evidence(self, reference, finding):
        self.add(f"{reference}  Evidence record", "label")
        for key, label in (("record_id", "Record ID"), ("category", "Category"),
                           ("severity", "Severity"), ("confidence", "Confidence (heuristic)"),
                           ("source", "Source"), ("engine_sources", "Engine sources"),
                           ("probe_id", "Probe ID"), ("probe_ids", "Probe IDs"),
                           ("owasp_ids", "Supplied classification"),
                           ("corroborated", "Corroborated (source assertion)")):
            if key in finding:
                self.add(f"{label}: {_joined(finding[key])}", "small")
        self.add(finding.get("evidence"), "evidence")
        # Retain all alternate evidence and original per-engine attribution.
        for i, alternate in enumerate(_items(finding.get("all_evidence")), 1):
            if alternate != finding.get("evidence"):
                self.add(f"{reference} / additional evidence {i}", "label")
                self.add(alternate, "evidence")
        for i, source in enumerate(_items(finding.get("source_findings")), 1):
            self.add(f"{reference} / source finding {i}", "label")
            self.add(source, "evidence")
        self.story.append(Spacer(1, 7))


def render_pdf(report: dict, output_path: str) -> None:
    """Render a canonical report as a paginated PDF, creating parent folders.

    The input is never modified. Missing sections are shown explicitly. Invalid
    root input raises TypeError; render/file errors propagate to the export
    caller. Build in memory and atomically replace the destination only after a
    successful render, so an existing report survives a failed export.
    """
    if not isinstance(report, dict):
        raise TypeError("report must be a canonical scan report dictionary")
    data = _Report(report).build()
    destination = Path(output_path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=".sentry-report-",
                                         suffix=".pdf", delete=False) as handle:
            temporary = handle.name
            handle.write(data)
        os.replace(temporary, destination)
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)
