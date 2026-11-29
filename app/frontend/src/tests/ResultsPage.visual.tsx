// Manual browser fixture: /src/tests/ResultsPage.visual.html?state=partial|empty|unknown
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import { ResultsPage } from "../pages/ResultsPage";
import { ReportProvider, useReportContext } from "../store/ReportContext";
import { REPORT_ACTIONS } from "../store/actions";
import { resultsFixture } from "./ResultsPage.fixtures";

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') ?? 'dark');
const report = resultsFixture();
if (params.get('state') === 'partial') {
  report.engine.engine_results!.pyrit = { status: 'failed', total_probes: 0, error: 'Target connection closed before checks completed.' };
}
if (params.get('state') === 'unknown') delete report.engine.engine_results;
if (params.get('state') === 'empty') {
  report.summary = { risk_score: 0, risk_level: 'NONE', total_findings: 0, raw_score: 0 };
  report.breakdown = { high: 0, medium: 0, low: 0 };
  report.categories = {}; report.findings = []; report.recommendations = [];
}
function Preview() {
  const { dispatch } = useReportContext();
  useEffect(() => { dispatch({ type: REPORT_ACTIONS.SET_REPORT, payload: report }); }, [dispatch]);
  return <main style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}><ResultsPage onExport={() => {}} onViewActions={() => {}} onNewScan={() => {}} onDeploy={() => {}} /></main>;
}
createRoot(document.getElementById('root')!).render(<ReportProvider><Preview /></ReportProvider>);
