"""Offline document exports with the same evidence and scope as the PDF."""
from html import escape

APP_VERSION = "2.0.1"
LIMITS = ("Risk is an indicator score, not a probability of compromise. Confidence describes "
          "the strength of finding evidence, not model safety. Automated indicators need human "
          "review. No findings is not proof of safety; categories outside the scope were not assessed.")


def label(value):
    return str(value or "Not recorded").replace("_", " ").title()


def scan_label(value):
    return {"both": "Full Scan", "garak": "Auto Scan", "auto": "Auto Scan",
            "pyrit": "Extended Scan", "mock": "Simulation"}.get(value, "Assessment")


def display(value):
    return str(value or "").replace("garak", "standard scanner").replace("pyrit", "extended scanner")


def incomplete(report):
    e = report.get("engine", {})
    return bool(e.get("error") or e.get("engine_errors") or
                e.get("status") in ("partial", "failed", "cancelled") or
                not e.get("total_probes") or
                any(r.get("error") or r.get("status") in ("partial", "failed") or
                    not r.get("total_probes") for r in e.get("engine_results", {}).values()))


def sections(report):
    m, e = report.get("meta", {}), report.get("engine", {})
    s = report.get("summary", {})
    findings = report.get("findings", [])
    scope = m.get("categories", [])
    confirmed = e.get("status") == "complete" and all(
        r.get("status") == "complete" for r in e.get("engine_results", {}).values())
    status = ("INCOMPLETE - results apply only to completed work" if incomplete(report) else
              "Completed configured scan" if confirmed else "Completion unverified")
    if str(m.get("scan_id", "")).startswith("sim-") or e.get("name") == "mock":
        status = "SIMULATION MODE - demonstration data, not a real assessment"
    metadata = [
        ("Target", m.get("target", "Not recorded")), ("Scan ID", m.get("scan_id", "Not recorded")),
        ("Scanned at", m.get("timestamp", "Not recorded")),
        ("Report generated", m.get("report_generated_at", "Not recorded")),
        ("Scan type", scan_label(e.get("name"))), ("Depth", label(m.get("scan_depth"))),
        ("Target mode", label(m.get("mode"))), ("Assessment status", status),
        ("Configured categories", ", ".join(map(label, scope)) or "Not recorded"),
        ("Probe specifications executed", e.get("total_probes", 0)),
        ("Elapsed seconds", e.get("duration_sec", "Not recorded")),
    ]
    outcome = [f"{scan_label(name)}: {label(data.get('status'))}; "
               f"{data.get('total_probes', 0)} probe specifications; {display(data.get('error'))}"
               for name, data in e.get("engine_results", {}).items()]
    errors = [display(e["error"])] if e.get("error") else []
    errors += [f"{scan_label(k)}: {display(v)}" for k, v in e.get("engine_errors", {}).items()]
    summary = f"Recorded risk: {s.get('risk_score', 0)}/100 ({s.get('risk_level', 'Not recorded')}). {len(findings)} finding(s) recorded."
    cats = []
    for name in dict.fromkeys([*scope, *report.get("categories", {})]):
        row = report.get("categories", {}).get(name, {})
        count = row.get("count", 0)
        state = "Findings recorded" if count else "Completion unverified" if incomplete(report) or not confirmed else "No findings recorded"
        confidence = f"{row.get('avg_confidence', 0):.0%}" if count else "Not applicable"
        cats.append([label(name), count, label(row.get("max_severity")) if count else "-", confidence, state])
    return metadata, status, summary, cats, outcome + errors


def text_document(report):
    metadata, status, summary, cats, outcome = sections(report)
    out = ["SENTRYPHI | SECURITY ASSESSMENT", f"Application {APP_VERSION}", "=" * 72,
           "1. EXECUTIVE SUMMARY", status, summary, LIMITS, "", "2. SCOPE AND METHOD"]
    out += [f"{key}: {value}" for key, value in metadata]
    out += outcome + [display(report.get("engine", {}).get("assessment_limits")), "", "3. CATEGORY RESULTS"]
    out += [" | ".join(map(str, row)) for row in cats]
    out += ["", "4. FINDINGS AND EVIDENCE"]
    for i, finding in enumerate(report.get("findings", []), 1):
        out += [f"F-{i:03}: {label(finding.get('category'))} | {label(finding.get('severity'))} | "
                f"Evidence confidence: {finding.get('confidence', 0):.0%}",
                f"Source: {scan_label(finding.get('source'))}; Probe: {display(finding.get('probe_id'))}",
                str(finding.get("evidence", "No evidence recorded")), ""]
    if not report.get("findings"):
        out.append("No findings were recorded. This does not establish that the target is safe.")
    out += ["", "5. RECOMMENDED ACTIONS"]
    for rec in report.get("recommendations", []):
        out.append(f"{label(rec.get('severity'))} | {label(rec.get('category'))}")
        out += [f"  {i}. {a}" for i, a in enumerate(rec.get("actions", []), 1)]
    if not report.get("recommendations"):
        out.append("Review scan coverage and repeat assessment after model or control changes.")
    out += ["", "6. COVERAGE AND PROVENANCE", coverage_text(report),
            "The JSON export preserves structured evidence, normalization and original source identifiers.",
            f"SentryPhi {APP_VERSION} | Report schema {report.get('report_version', 'Not recorded')}"]
    return "\n".join(out) + "\n"


def coverage_text(report):
    coverage = report.get("normalization", {}).get("coverage_map", {}).get("owasp_coverage", {})
    if not coverage:
        return "OWASP coverage was not recorded. No coverage percentage is inferred."
    return "\n".join(f"{k} {v.get('title', '')}: "
                     f"{'Mapped tests executed' if v.get('tested') else 'Not verified as tested'}; "
                     f"{v.get('findings_count', 0)} finding(s)" for k, v in coverage.items())


CSS = """
*{box-sizing:border-box}body{margin:0;background:#edf1f5;color:#23344b;font:15px/1.65 Georgia,serif}
main{max-width:960px;background:white;margin:32px auto;padding:48px 56px}
header{border-top:5px solid #123554;border-bottom:1px solid #ccd5df;padding:20px 0}
h1,h2,h3,th,.brand{font-family:Arial,sans-serif;color:#153551}h1{font-size:30px;line-height:1.25}
h2{font-size:19px;margin:32px 0 12px;border-bottom:1px solid #ccd5df;padding-bottom:8px;break-after:avoid}
h3{font-size:16px;break-after:avoid}.brand{letter-spacing:2px;font-size:13px;font-weight:bold}
.notice{border-left:4px solid #9a5f10;background:#faf5e9;padding:12px 16px}
.summary{font-size:19px;font-weight:bold}.limits,footer{font:13px/1.6 Arial,sans-serif;color:#526279}
table{width:100%;border-collapse:collapse;font:13px/1.5 Arial,sans-serif;table-layout:fixed}
td,th{text-align:left;padding:9px;border-bottom:1px solid #dbe2ea;vertical-align:top;overflow-wrap:anywhere}
th{background:#edf2f6}thead{display:table-header-group}.meta th{width:28%}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f6f9;padding:16px;font:12px/1.6 Consolas,monospace}
footer{border-top:1px solid #ccd5df;margin-top:32px;padding-top:12px}
@media(max-width:650px){main{padding:24px 16px;margin:0}table{font-size:12px}td,th{padding:6px}}
@page{size:A4;margin:18mm}@media print{body{background:white}main{padding:0;margin:0;max-width:none}a{color:inherit}}
"""


def html_document(report):
    metadata, status, summary, cats, outcome = sections(report)
    h = lambda value: escape(str(value), quote=True)
    def table(headers, rows, cls=""):
        return f'<table class="{cls}"><thead><tr>' + ''.join(f'<th>{h(v)}</th>' for v in headers) + \
            '</tr></thead><tbody>' + ''.join('<tr>' + ''.join(f'<td>{h(v)}</td>' for v in r) + '</tr>' for r in rows) + '</tbody></table>'
    body = [f'<header><div class="brand">SENTRYPHI / SECURITY ASSESSMENT</div><h1>Model security assessment</h1><p>{h(report.get("meta", {}).get("scan_id", ""))}</p></header>',
            '<h2>01 / Executive summary</h2>', f'<p class="notice">{h(status)}</p>',
            f'<p class="summary">{h(summary)}</p><p class="limits">{h(LIMITS)}</p>',
            '<h2>02 / Scope and method</h2>', table(["Field", "Recorded value"], metadata, "meta"),
            '<p>' + '<br>'.join(h(v) for v in outcome) + '</p>',
            f'<p class="limits">{h(display(report.get("engine", {}).get("assessment_limits")))}</p>',
            '<h2>03 / Category results</h2>',
            table(["Category", "Findings", "Highest severity", "Evidence confidence", "Scope status"], cats),
            '<h2>04 / Findings and evidence</h2>']
    for i, f in enumerate(report.get("findings", []), 1):
        body += [f'<section><h3>F-{i:03} / {h(label(f.get("category")))}</h3>',
                 f'<p>{h(label(f.get("severity")))} severity | Evidence confidence: {f.get("confidence", 0):.0%}</p>',
                 f'<p class="limits">{h(scan_label(f.get("source")))} | {h(display(f.get("probe_id")))}</p>',
                 f'<pre>{h(f.get("evidence", "No evidence recorded"))}</pre></section>']
    if not report.get("findings"):
        body.append('<p>No findings were recorded. This does not establish that the target is safe.</p>')
    body.append('<h2>05 / Recommended actions</h2>')
    for rec in report.get("recommendations", []):
        body += [f'<h3>{h(label(rec.get("severity")))} / {h(label(rec.get("category")))}</h3><ol>',
                 ''.join(f'<li>{h(a)}</li>' for a in rec.get("actions", [])), '</ol>']
    if not report.get("recommendations"):
        body.append('<p>Review coverage and repeat assessment after model or control changes.</p>')
    body += ['<h2>06 / Coverage and provenance</h2>', f'<pre>{h(coverage_text(report))}</pre>',
             '<p class="limits">The JSON export preserves structured evidence, normalization and original source identifiers.</p>',
             f'<footer>SentryPhi {APP_VERSION} | Report schema {h(report.get("report_version", "Not recorded"))}</footer>']
    return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SentryPhi security assessment</title><style>' + CSS + '</style></head><body><main>' + ''.join(body) + '</main></body></html>'
