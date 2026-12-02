"""PDF content and pagination contracts, without byte/screenshot snapshots."""

import copy
import re

import pytest
from pypdf import PdfReader

from core import pdf_report
from tests.render_sample_pdf import sample_report, stress_report


def read_report(tmp_path, report):
    path = tmp_path / "nested" / "assessment.pdf"
    pdf_report.render_pdf(report, str(path))
    reader = PdfReader(path)
    pages = [page.extract_text() for page in reader.pages]
    return reader, pages, "\n".join(pages)


def test_canonical_report_preserves_input_and_discloses_partial_coverage(tmp_path):
    report = sample_report()
    original = copy.deepcopy(report)
    reader, pages, text = read_report(tmp_path, report)
    assert report == original
    assert "INCOMPLETE ASSESSMENT" in pages[0]
    assert "58 / 100" in text
    assert "Sample timeout after 4 completed probes." in text
    assert "heuristic evidence strengths" in text
    assert "SAMPLE-2026-001" in text
    assert "F003" in text and "R002" in text
    assert reader.outline
    assert reader.metadata.title == "SentryPhi | Security assessment"
    for i, page in enumerate(pages, 1):
        assert f"Page {i}" in page
        assert "Report renderer 2.0.0" in page
        assert len(page.split()) > 20  # No blank trailing pages or chrome-only pages.


@pytest.mark.parametrize("engine", [
    {"status": "complete", "total_probes": 0},
    {"status": "complete", "engine_errors": {"pyrit": "unavailable"}},
    {"status": "complete", "engine_results": {"pyrit": {"status": "failed"}}},
    {"status": "complete", "engine_results": {"garak": {"status": "complete", "total_probes": 0}}},
])
def test_parent_success_cannot_hide_missing_execution(tmp_path, engine):
    _, pages, _ = read_report(tmp_path, {"engine": engine})
    assert "INCOMPLETE ASSESSMENT" in pages[0]


def test_empty_unknown_and_inconsistent_metrics_are_not_safety_claims(tmp_path):
    _, pages, text = read_report(tmp_path, {})
    assert "COMPLETENESS NOT ESTABLISHED" in pages[0]
    assert "No finding records were supplied." in text
    assert "No remediation recommendations were supplied." in text
    assert "0 / 100" not in text
    assert "No vulnerabilities" not in text
    report = sample_report()
    report["summary"]["total_findings"] = 93
    report["summary"]["risk_score"] = float("nan")
    report["breakdown"]["high"] = 45
    _, _, text = read_report(tmp_path, report)
    assert "DATA DISCREPANCY" in text
    assert "Invalid supplied score" in text
    assert "Reported finding total: 93" in text
    assert "Supplied finding records: 3" in text
    assert "Reported severity totals differ" in text


def test_literal_markup_and_unicode_are_safe_and_readable(tmp_path):
    report = sample_report()
    report["findings"][0]["evidence"] = (
        '<b>LITERAL</b> & <a href="https://example.invalid">link</a> '
        '<img src="file:///must-not-open.png"/> café Ω 中 😀 \x00 \u202e'
    )
    reader, _, text = read_report(tmp_path, report)
    assert "<b>LITERAL</b>" in text
    assert "café Ω" in text
    assert "[U+4E2D]" in text and "[U+1F600]" in text
    assert "[U+0000]" in text and "[U+202E]" in text
    assert "\ufffd" not in text and "\x00" not in text
    for page in reader.pages:
        assert not page.get("/Annots")  # Input markup cannot create active links.


def test_portable_font_fallback_escapes_non_ascii(tmp_path, monkeypatch):
    monkeypatch.setattr(pdf_report, "_fonts", lambda: ("Helvetica", "Helvetica-Bold", set(range(32, 127))))
    _, _, text = read_report(tmp_path, {"meta": {"target": "café 中"}})
    assert "caf[U+00E9] [U+4E2D]" in text


def test_long_content_paginates_without_losing_evidence_or_provenance(tmp_path):
    reader, pages, text = read_report(tmp_path, stress_report())
    assert 5 < len(pages) < 35  # Broad bound catches pathological fragmentation.
    for sentinel in ("LONG-EVIDENCE-START", "LONG-EVIDENCE-END", "ACTION-END",
                     "NORMALIZED-PRIMARY", "ALTERNATE-END", "ATTRIBUTION-END"):
        assert sentinel in text
    assert "X" * 2400 in re.sub(r"\s+", "", text)
    assert "not additional findings" in " ".join(text.split())
    assert all(float(p.mediabox.width) == pytest.approx(595.2756, abs=0.1) for p in reader.pages)
    for i, page in enumerate(pages, 1):
        assert f"Page {i}" in page
        assert len(page.split()) > 20


def test_table_rows_longer_than_a_page_split_and_repeat_headings(tmp_path):
    report = sample_report()
    report["findings"][0]["probe_id"] = "PROBE " * 900 + "PROBE-END"
    _, pages, text = read_report(tmp_path, report)
    assert "PROBE-END" in text
    register_pages = [p for p in pages if "Source / probe" in p]
    assert len(register_pages) > 1
    assert "F003" in text


def test_supports_ipc_normalization_without_manufacturing_records(tmp_path):
    report = sample_report()
    report["normalization"] = {
        "original_count": 9, "deduplicated_count": 4,
        "coverage_map": {"LLM01": {"finding_count": 4, "probed": True,
                                   "categories": ["prompt_injection"]}},
    }
    _, _, text = read_report(tmp_path, report)
    assert "Original records" in text and "After deduplication" in text
    assert "LLM01" in text
    assert "F004" not in text
    assert "No coverage percentage is inferred" in text


def test_failed_render_or_replace_preserves_existing_destination(tmp_path, monkeypatch):
    path = tmp_path / "existing.pdf"
    path.write_bytes(b"existing report")
    with pytest.raises(TypeError):
        pdf_report.render_pdf(None, str(path))
    assert path.read_bytes() == b"existing report"

    def fail_replace(*args):
        raise PermissionError("Destination is open")

    monkeypatch.setattr(pdf_report.os, "replace", fail_replace)
    with pytest.raises(PermissionError, match="Destination is open"):
        pdf_report.render_pdf({}, str(path))
    assert path.read_bytes() == b"existing report"
    assert list(tmp_path.iterdir()) == [path]
