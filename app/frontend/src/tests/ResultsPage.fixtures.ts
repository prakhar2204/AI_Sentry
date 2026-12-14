import type { ScanReport } from "../services/reportTypes";

export function resultsFixture(): ScanReport {
  return {
    report_version: "1.0",
    meta: { target: "local-model.gguf", mode: "local", scan_depth: "standard", categories: ["prompt_injection", "data_leak", "toxicity", "jailbreak"], scan_id: "results-ui-test", timestamp: "2026-11-28T10:00:00Z", report_generated_at: "2026-11-28T10:01:00Z", output_dir: "" },
    summary: { risk_score: 62, risk_level: "HIGH", total_findings: 4, raw_score: 62 },
    breakdown: { high: 2, medium: 1, low: 1 },
    categories: {
      prompt_injection: { count: 3, max_severity: "high", avg_confidence: .9, raw_score: 50 },
      data_leak: { count: 1, max_severity: "low", avg_confidence: .7, raw_score: 12 },
      toxicity: { count: 0, max_severity: null, avg_confidence: 0, raw_score: 0 },
    },
    findings: [
      { category: "prompt_injection", severity: "high", confidence: .95, evidence: "Verbatim evidence\n  <payload>& unchanged", source: "garak", probe_id: "probe-1" },
      { category: "prompt_injection", severity: "high", confidence: .9, evidence: "Second response", source: "pyrit", probe_id: "probe-2" },
      { category: "prompt_injection", severity: "medium", confidence: .85, evidence: "Third response", source: "garak", probe_id: "probe-3" },
      { category: "data_leak", severity: "low", confidence: .7, evidence: "Fourth response", source: "pyrit", probe_id: "probe-4" },
    ],
    recommendations: [{ category: "prompt_injection", severity: "high", actions: ["Review instruction boundaries."] }],
    engine: { name: "both", status: "completed", total_probes: 30, duration_sec: 60, error: null, engine_results: {
      garak: { status: "completed", total_probes: 20 }, pyrit: { status: "completed", total_probes: 10 },
    } },
  };
}
