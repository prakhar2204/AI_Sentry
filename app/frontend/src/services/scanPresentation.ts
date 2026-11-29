import { hasIncompleteCoverage, type ReportEngine } from "./reportTypes";

export const INCOMPLETE_SCAN_NOTICE = "Incomplete assessment: some checks did not complete. Findings and scores reflect only completed work and do not establish that the target is safe.";

/** Product labels only. Keep raw engine IDs in IPC requests and saved reports. */
export function scanTypeLabel(engine: string = "auto"): string {
  const id = engine.toLowerCase();
  if (id === "both" || (id.includes("garak") && id.includes("pyrit"))) return "Full Scan";
  if (id === "auto" || id === "garak") return "Auto Scan";
  if (id === "pyrit") return "Extended Scan";
  if (id.includes("mock") || id.includes("simulat")) return "Simulation";
  return "Security Scan";
}

/** Also covers module paths and exception messages supplied by the backend. */
export function scanDisplayText(text: string): string {
  return text.replace(/garak/gi, "standard scanner").replace(/pyrit/gi, "extended scanner");
}

export function scanOutcomeDetails(engine: ReportEngine): string[] {
  const details = [`Status: ${scanDisplayText(engine.status ?? (hasIncompleteCoverage(engine) ? "incomplete" : "complete"))}`];
  if (engine.error) details.push(`Scan error: ${scanDisplayText(engine.error)}`);
  for (const [name, result] of Object.entries(engine.engine_results ?? {})) {
    details.push(`${scanTypeLabel(name)}: ${scanDisplayText(result.status)} (${result.total_probes} probes)`);
    if (result.error && !engine.engine_errors?.[name]) details.push(`${scanTypeLabel(name)}: ${scanDisplayText(result.error)}`);
  }
  for (const [name, error] of Object.entries(engine.engine_errors ?? {})) {
    details.push(`${scanTypeLabel(name)}: ${scanDisplayText(error)}`);
  }
  return details;
}
