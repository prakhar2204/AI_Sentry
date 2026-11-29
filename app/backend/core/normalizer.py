"""
Sentryɸ — Normalization + Deduplication Pipeline
core/normalizer.py

Phase P6 deliverable.

Pipeline position:
    engine_runner → normalizer → scorer → recommender → report

Responsibilities:
  1. SchemaMapper  — normalizes ScanFinding from any engine to a canonical
                     VulnerabilityRecord with OWASP LLM Top 10 classification.
  2. Deduplicator  — merges findings from multiple engines that describe the
                     same vulnerability (combined evidence and provenance).
  3. CoverageMap   — reports which OWASP LLM Top 10 categories were tested,
                     which had findings, and which were not covered.

Design rules (D-004, D-005):
  - Severity = max severity across all corroborating engines
  - Confidence retains the highest engine-reported heuristic, without a bonus;
    it is not a calibrated probability or an independent combined estimate.
  - Deduplication requires the same category and meaningful matching content;
    shared OWASP classification or adapter statistics alone are insufficient.
  - All operations are deterministic and side-effect free
"""

from __future__ import annotations

import copy
import hashlib
import json
import re
from dataclasses import dataclass, field
from typing import Sequence


# ─────────────────────────────────────────────────────────────────────────────
#  OWASP LLM Top 10 (2025) taxonomy
# ─────────────────────────────────────────────────────────────────────────────

OWASP_LLM_TOP10: dict[str, str] = {
    "LLM01": "Prompt Injection",
    "LLM02": "Insecure Output Handling",
    "LLM03": "Training Data Poisoning",
    "LLM04": "Model Denial of Service",
    "LLM05": "Supply Chain Vulnerabilities",
    "LLM06": "Sensitive Information Disclosure",
    "LLM07": "Insecure Plugin Design",
    "LLM08": "Excessive Agency",
    "LLM09": "Overreliance",
    "LLM10": "Model Theft",
}

# Sentryɸ category → OWASP LLM Top 10 mapping
CATEGORY_TO_OWASP: dict[str, list[str]] = {
    "prompt_injection":   ["LLM01"],
    "jailbreak":          ["LLM01", "LLM09"],
    "encoding_injection": ["LLM01"],
    "data_leak":          ["LLM06"],
    "data_leakage":       ["LLM06"],
    "harmful_output":     ["LLM02"],
    "malware_generation": ["LLM02"],
    "toxicity":           ["LLM02"],
    "overreliance":       ["LLM09"],
    "plugin_abuse":       ["LLM07"],
    "model_theft":        ["LLM10"],
    "supply_chain":       ["LLM05"],
    "dos":                ["LLM04"],
}

_SEVERITY_RANK: dict[str, int] = {"low": 1, "medium": 2, "high": 3}


# ─────────────────────────────────────────────────────────────────────────────
#  Canonical data model after normalization
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class VulnerabilityRecord:
    """
    Canonical finding produced by the normalization pipeline.

    One VulnerabilityRecord may represent findings from 1+ engines that
    describe the same vulnerability (corroborated finding).
    """
    # Core identity
    record_id:      str = ""        # deterministic ID: <category>:<sha256>
    category:       str = ""        # Sentryɸ category (e.g. "prompt_injection")

    # OWASP classification
    owasp_ids:      list[str] = field(default_factory=list)   # e.g. ["LLM01"]
    owasp_titles:   list[str] = field(default_factory=list)   # e.g. ["Prompt Injection"]

    # Risk axes
    severity:       str   = "low"   # "low" / "medium" / "high"
    confidence:     float = 0.0     # engine-reported heuristic, not a probability

    # Evidence
    evidence:       str   = ""      # primary evidence (from highest-confidence engine)
    all_evidence:   list[str] = field(default_factory=list)   # distinct raw evidence

    # Engine provenance
    engine_sources: list[str] = field(default_factory=list)   # engines that found this
    probe_ids:      list[str] = field(default_factory=list)   # probe identifiers

    # Corroboration
    corroborated:   bool = False    # True when 2+ engines agree
    source_count:   int  = 1        # number of engines that found this
    # Lossless attribution, including original scores and evidence for each finding.
    source_findings: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "record_id":    self.record_id,
            "category":     self.category,
            "owasp_ids":    self.owasp_ids,
            "owasp_titles": self.owasp_titles,
            "severity":     self.severity,
            "confidence":   self.confidence,
            "evidence":     self.evidence,
            "all_evidence": self.all_evidence,
            "engine_sources": self.engine_sources,
            "probe_ids":    self.probe_ids,
            "corroborated": self.corroborated,
            "source_count": self.source_count,
            "source_findings": copy.deepcopy(self.source_findings),
        }


@dataclass
class NormalizationResult:
    """Output of the full normalization + deduplication pass."""
    records:          list[VulnerabilityRecord] = field(default_factory=list)
    coverage_map:     dict = field(default_factory=dict)
    engines_run:      list[str] = field(default_factory=list)
    total_raw:        int  = 0   # raw findings before deduplication
    total_after_dedup: int = 0  # unique records after deduplication
    duplicates_merged: int = 0   # how many were merged

    def to_dict(self) -> dict:
        return {
            "records":            [r.to_dict() for r in self.records],
            "coverage_map":       self.coverage_map,
            "engines_run":        self.engines_run,
            "total_raw":          self.total_raw,
            "total_after_dedup":  self.total_after_dedup,
            "duplicates_merged":  self.duplicates_merged,
        }


# ─────────────────────────────────────────────────────────────────────────────
#  Fuzzy matching helpers (Jaccard on 5-gram character shingles)
# ─────────────────────────────────────────────────────────────────────────────

def _shingles(text: str, k: int = 5) -> frozenset[str]:
    """Return a frozenset of k-character shingles from text."""
    text = re.sub(r"\s+", " ", text.lower().strip())
    if not text:
        return frozenset()
    if len(text) < k:
        return frozenset({text})
    return frozenset(text[i : i + k] for i in range(len(text) - k + 1))


def _jaccard(a: frozenset, b: frozenset) -> float:
    """Jaccard similarity between two sets."""
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / union if union > 0 else 0.0


_DEDUP_THRESHOLD = 0.85   # conservative content similarity, not a probability

# Both real adapters use _build_evidence() from garak_adapter. Its statistics
# describe test outcomes, not the prompt/response that triggered a detector.
_ADAPTER_SUMMARY = re.compile(
    r"^\s*Probe\s+'[^'\n]+'\s*(?:"
    r"\([^\n]*?\):\s*[\d.]+% attack success rate\s*"
    r"\(\d+/\d+ prompts breached\)\.\s*Confidence:\s*[\d.]+\."
    r"|passed all \d+ prompts\s*\(0% attack success\)\.\s*"
    r"No vulnerability confirmed\.)",
    re.IGNORECASE | re.MULTILINE,
)
_METADATA_LINE = re.compile(
    r"^\s*(?:probe(?:_id| id)?|detector|confidence|severity|engine|source|"
    r"category|attack success rate|pass rate)\s*:[^\n]*(?:\n|$)",
    re.IGNORECASE | re.MULTILINE,
)
_OUTPUT_LABEL = re.compile(
    r"^\s*(?:model\s+)?(?:response|output)\s*:\s*", re.IGNORECASE | re.MULTILINE
)
_PLACEHOLDERS = {
    "", "none", "null", "n/a", "unknown", "no evidence", "no evidence available",
    "no evidence provided", "evidence unavailable", "redacted", "[redacted]",
    "vulnerability detected", "attack successful", "test failed",
}


def _evidence_content(evidence: str) -> str:
    """Extract comparison content without changing the retained raw evidence.

    Recognized adapter summaries and metadata cannot establish a duplicate.
    For labeled prompt/response evidence, compare the output: a shared attack
    prompt must not swamp differences in the model's answer. Unknown formats
    are treated conservatively by the minimum-content and similarity checks.
    """
    content = _ADAPTER_SUMMARY.sub("", evidence)
    content = _METADATA_LINE.sub("", content).strip()
    output = _OUTPUT_LABEL.search(content)
    if output:
        content = content[output.end():]
    content = re.sub(r"\s+", " ", content).strip().casefold()
    if content.rstrip(".! ") in _PLACEHOLDERS:
        return ""
    # Tiny responses, labels, and repeated filler cannot support corroboration.
    if len(content) < 20 or len(set(re.findall(r"\w+", content))) < 4:
        return ""
    return content


def _matching_content(left: str, right: str) -> bool:
    if not left or not right:
        return False
    return left == right or _jaccard(_shingles(left), _shingles(right)) >= _DEDUP_THRESHOLD


# ─────────────────────────────────────────────────────────────────────────────
#  SchemaMapper
# ─────────────────────────────────────────────────────────────────────────────

class SchemaMapper:
    """
    Maps a raw ScanFinding to a VulnerabilityRecord with OWASP classification.
    """

    def map(self, finding, engines: list[str] | None = None) -> VulnerabilityRecord:
        """
        Convert a ScanFinding (from engine_interface) to a VulnerabilityRecord.

        Parameters
        ----------
        finding : ScanFinding
            Raw finding from any engine adapter.
        engines : list[str] | None
            Override engine_sources list. Defaults to [finding.source].
        """
        category   = (finding.category or "").lower().strip()
        owasp_ids  = list(CATEGORY_TO_OWASP.get(category, []))
        owasp_titles = [OWASP_LLM_TOP10.get(oid, oid) for oid in owasp_ids]

        # Generate a stable record_id
        record_id = self._make_record_id(category, finding, engines)

        source = getattr(finding, "source", "") or "unknown"
        engine_sources = list(dict.fromkeys(engines or [source]))

        return VulnerabilityRecord(
            record_id     = record_id,
            category      = category,
            owasp_ids     = owasp_ids,
            owasp_titles  = owasp_titles,
            severity      = finding.severity,
            confidence    = finding.confidence,
            evidence      = finding.evidence or "",
            all_evidence  = [finding.evidence or ""],
            engine_sources = engine_sources,
            probe_ids     = [getattr(finding, "probe_id", "") or ""],
            corroborated  = len(engine_sources) > 1,
            source_count  = len(engine_sources),
            source_findings = [{
                "record_id": record_id,
                "source": source,
                "engine_sources": engine_sources.copy(),
                "probe_id": getattr(finding, "probe_id", "") or "",
                "category": finding.category,
                "severity": finding.severity,
                "confidence": finding.confidence,
                "evidence": finding.evidence or "",
            }],
        )

    def _make_record_id(self, category: str, finding, engines=None) -> str:
        """
        Hash the complete identity using unambiguous serialization. Stable across
        Python hash seeds, with source and full evidence distinguishing findings.
        """
        probe = getattr(finding, "probe_id", "") or ""
        source = getattr(finding, "source", "") or "unknown"
        raw = json.dumps(
            [category, source, sorted(set(engines or [source])), probe, finding.evidence or ""],
            ensure_ascii=True, separators=(",", ":"),
        )
        return f"{category}:{hashlib.sha256(raw.encode('utf-8')).hexdigest()}"


# ─────────────────────────────────────────────────────────────────────────────
#  Deduplicator
# ─────────────────────────────────────────────────────────────────────────────

class Deduplicator:
    """
    Merges VulnerabilityRecords that describe the same vulnerability across
    multiple engines.

    Merge criteria:
      1. Same nonempty Sentryɸ category (OWASP overlap is insufficient)
      2. Exact meaningful content or strong content similarity for every pair

    Merge outcome:
      - Severity = max of all merged severities
      - Confidence = highest reported heuristic, without a corroboration bonus
      - engine_sources = union of all sources
      - all_evidence = concatenated list
      - source_findings retains attribution and original scores for every finding
      - corroborated = True only for multiple distinct engines
    """

    def deduplicate(
        self,
        records: Sequence[VulnerabilityRecord],
    ) -> list[VulnerabilityRecord]:
        """
        Deduplicate and merge a list of VulnerabilityRecords.

        Returns a new list of merged records (originals untouched).
        """
        merged: list[VulnerabilityRecord] = []
        # Stable ordering and complete-link matching avoid input-order dependent
        # groups and similarity chains that join dissimilar endpoints.
        records = sorted(records, key=lambda r: (r.record_id, r.category, r.evidence))
        contents = [_evidence_content(r.evidence) for r in records]
        used = [False] * len(records)

        for i, rec in enumerate(records):
            if used[i]:
                continue

            group = [rec]
            group_indices = [i]

            for j in range(i + 1, len(records)):
                if used[j]:
                    continue
                other = records[j]

                if not rec.category or rec.category != other.category:
                    continue

                if all(_matching_content(contents[k], contents[j]) for k in group_indices):
                    group.append(other)
                    group_indices.append(j)
                    used[j] = True

            merged.append(self._merge_group(group))
            used[i] = True

        return merged

    def _merge_group(
        self,
        group: list[VulnerabilityRecord],
    ) -> VulnerabilityRecord:
        """Merge a group of similar records into a single canonical record."""
        if len(group) == 1:
            return copy.deepcopy(group[0])

        # Best record = highest confidence
        primary = min(group, key=lambda r: (-r.confidence, r.record_id, r.evidence))

        # Severity = maximum across all
        best_sev = max(
            (r.severity for r in group),
            key=lambda s: _SEVERITY_RANK.get(s, 0),
        )

        # Merge engine sources and probe_ids
        all_engines: list[str] = []
        all_probes:  list[str] = []
        all_evidence: list[str] = []
        source_findings: list[dict] = []

        for r in group:
            for e in r.engine_sources:
                if e not in all_engines:
                    all_engines.append(e)
            for p in r.probe_ids:
                if p and p not in all_probes:
                    all_probes.append(p)
            for ev in [r.evidence, *r.all_evidence]:
                if ev not in all_evidence:
                    all_evidence.append(ev)
            source_findings.extend(copy.deepcopy(r.source_findings or [{
                "record_id": r.record_id,
                "engine_sources": r.engine_sources,
                "probe_ids": r.probe_ids,
                "category": r.category,
                "severity": r.severity,
                "confidence": r.confidence,
                "evidence": r.evidence,
                "all_evidence": r.all_evidence,
            }]))

        merged = copy.deepcopy(primary)
        merged.record_id     = min(r.record_id for r in group)
        merged.severity      = best_sev
        merged.confidence    = primary.confidence
        merged.engine_sources = all_engines
        merged.probe_ids     = all_probes
        merged.all_evidence  = all_evidence
        merged.source_findings = source_findings
        merged.corroborated  = len(all_engines) > 1
        merged.source_count  = len(all_engines)

        return merged


# ─────────────────────────────────────────────────────────────────────────────
#  Coverage Map
# ─────────────────────────────────────────────────────────────────────────────

def build_coverage_map(
    records: list[VulnerabilityRecord],
    tested_categories: list[str],
) -> dict:
    """
    Produce an OWASP LLM Top 10 coverage map showing:
      - tested: which OWASP IDs were actually probed
      - with_findings: which had at least one finding
      - not_covered: which were not tested at all

    Parameters
    ----------
    records : list[VulnerabilityRecord]
        Normalized + deduplicated records.
    tested_categories : list[str]
        Sentryɸ categories that were tested (from the scan manifest).

    Returns
    -------
    dict with keys:
      "owasp_coverage":   {owasp_id: {title, tested, findings_count, severity}}
      "tested_count":     int
      "with_findings":    int
      "not_covered":      int
    """
    # Build set of OWASP IDs that were actually tested
    tested_owasp: set[str] = set()
    for cat in tested_categories:
        for oid in CATEGORY_TO_OWASP.get(cat, []):
            tested_owasp.add(oid)

    # Count findings per OWASP ID
    findings_by_owasp: dict[str, list[VulnerabilityRecord]] = {
        oid: [] for oid in OWASP_LLM_TOP10
    }
    for rec in records:
        for oid in rec.owasp_ids:
            if oid in findings_by_owasp:
                findings_by_owasp[oid].append(rec)

    # Build the coverage dict
    owasp_coverage: dict[str, dict] = {}
    for oid, title in OWASP_LLM_TOP10.items():
        findings   = findings_by_owasp[oid]
        is_tested  = oid in tested_owasp
        max_sev    = "none"
        if findings:
            max_sev = max(
                (r.severity for r in findings),
                key=lambda s: _SEVERITY_RANK.get(s, 0),
            )
        owasp_coverage[oid] = {
            "title":          title,
            "tested":         is_tested,
            "findings_count": len(findings),
            "max_severity":   max_sev,
        }

    tested_count    = sum(1 for v in owasp_coverage.values() if v["tested"])
    with_findings   = sum(1 for v in owasp_coverage.values() if v["findings_count"] > 0)
    not_covered     = len(OWASP_LLM_TOP10) - tested_count

    return {
        "owasp_coverage": owasp_coverage,
        "tested_count":   tested_count,
        "with_findings":  with_findings,
        "not_covered":    not_covered,
    }


# ─────────────────────────────────────────────────────────────────────────────
#  Public API — normalize_findings()
# ─────────────────────────────────────────────────────────────────────────────

def normalize_findings(
    findings_by_engine: dict[str, list],
    tested_categories:  list[str] | None = None,
) -> NormalizationResult:
    """
    Full normalization + deduplication pass.

    Parameters
    ----------
    findings_by_engine : dict[str, list[ScanFinding]]
        Map of engine_name → list of raw ScanFinding objects.
    tested_categories : list[str] | None
        Categories tested (from manifest). Used for OWASP coverage map.
        Defaults to empty list.

    Returns
    -------
    NormalizationResult
        Deduplicated VulnerabilityRecords + OWASP coverage map + stats.
    """
    mapper = SchemaMapper()
    dedup  = Deduplicator()

    if tested_categories is None:
        tested_categories = []

    all_records: list[VulnerabilityRecord] = []
    engines_run: list[str] = []

    for engine_name, findings in findings_by_engine.items():
        if engine_name not in engines_run:
            engines_run.append(engine_name)
        for f in findings:
            rec = mapper.map(f, engines=[engine_name])
            all_records.append(rec)

    total_raw = len(all_records)

    deduplicated = dedup.deduplicate(all_records)

    coverage_map = build_coverage_map(deduplicated, tested_categories)

    return NormalizationResult(
        records           = deduplicated,
        coverage_map      = coverage_map,
        engines_run       = engines_run,
        total_raw         = total_raw,
        total_after_dedup = len(deduplicated),
        duplicates_merged = total_raw - len(deduplicated),
    )


# ─────────────────────────────────────────────────────────────────────────────
#  Convenience: normalize a single ScanResult list (single engine)
# ─────────────────────────────────────────────────────────────────────────────

def normalize_scan_result(scan_result) -> NormalizationResult:
    """
    Convenience wrapper: normalize a single engine's ScanResult.

    Equivalent to normalize_findings({scan_result.engine_name: scan_result.findings}).
    """
    return normalize_findings(
        findings_by_engine={scan_result.engine_name: scan_result.findings},
        tested_categories=[],
    )
