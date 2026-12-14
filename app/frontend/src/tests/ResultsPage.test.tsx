import React, { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { ResultsPage } from "../pages/ResultsPage";
import { ReportProvider, useReportContext } from "../store/ReportContext";
import { REPORT_ACTIONS } from "../store/actions";
import type { ScanReport } from "../services/reportTypes";
import { resultsFixture } from "./ResultsPage.fixtures";

function mount(report: ScanReport | null = resultsFixture()) {
  const actions = { onExport: vi.fn(), onViewActions: vi.fn(), onNewScan: vi.fn(), onDeploy: vi.fn() };
  function Harness() {
    const { dispatch } = useReportContext();
    useEffect(() => { if (report) dispatch({ type: REPORT_ACTIONS.SET_REPORT, payload: report }); }, []);
    return <ResultsPage {...actions} />;
  }
  return { ...render(<ReportProvider><Harness /></ReportProvider>), actions };
}

describe("results scope and visualizations", () => {
  it("shows Full Scan scope without treating category selection as tested coverage", () => {
    const { container } = mount();
    const scope = screen.getByRole("region", { name: "Scope & completeness" });
    expect(within(scope).getByText("Full Scan")).toBeInTheDocument();
    expect(within(scope).getByText("Run completed")).toBeInTheDocument();
    expect(within(scope).getByText("Selected categories (4)")).toBeInTheDocument();
    expect(scope).toHaveTextContent("it does not test every possible risk");
    expect(screen.getByText("No findings does not mean safe.")).toBeInTheDocument();
    expect(container.querySelector('#results-cat-jailbreak')).toHaveTextContent("No category result returned");
    expect(container.querySelector('#results-cat-toxicity')).toHaveTextContent("coverage unverified");
    expect(document.body.textContent).not.toMatch(/garak|pyrit/i);
  });

  it("shows quantitative severity and category bars with counts and accessible filters", () => {
    const { container } = mount();
    expect(container.querySelector('#results-severity-breakdown .results-chart-fill--high')).toHaveStyle({ width: "50%" });
    expect(container.querySelector('#results-cat-prompt_injection .results-chart-fill')).toHaveStyle({ width: "100%" });
    expect(container.querySelector('#results-high-count')).toHaveTextContent("2");
    const category = container.querySelector('#results-cat-data_leak')!;
    fireEvent.click(category);
    expect(category).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 finding (filtered)')).toBeInTheDocument();
    fireEvent.click(category);
    expect(screen.getByText('4 findings')).toBeInTheDocument();
    fireEvent.click(container.querySelector('#results-cat-jailbreak')!);
    expect(screen.getByRole('combobox', { name: 'Filter by category' })).toHaveValue('jailbreak');
    expect(screen.getByText('No findings match the current filters.')).toBeInTheDocument();
  });

  it("keeps evidence verbatim, severity filters, sorting, and every action", () => {
    const { container, actions } = mount();
    fireEvent.click(container.querySelector('#results-finding-0 button')!);
    expect(screen.getByLabelText('Evidence text').textContent).toBe(resultsFixture().findings[0].evidence);
    fireEvent.change(screen.getByLabelText('Filter by severity'), { target: { value: 'low' } });
    expect(screen.getByText('1 finding (filtered)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confidence' }));
    expect(screen.getByRole('button', { name: 'Confidence' })).toHaveAttribute('aria-pressed', 'true');
    for (const [name, callback] of [['Export Report', actions.onExport], ['View Recommendations', actions.onViewActions], ['New Scan', actions.onNewScan], ['Compare cloud deployments', actions.onDeploy]] as const) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(callback).toHaveBeenCalledOnce();
    }
  });

  it("preserves evidence pagination", () => {
    const report = resultsFixture();
    report.findings = Array.from({ length: 21 }, (_, i) => ({ ...report.findings[0], probe_id: `probe-${i}`, evidence: `Evidence ${i}` }));
    report.summary.total_findings = 21;
    const { container } = mount(report);
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    fireEvent.click(container.querySelector('#results-finding-20 button')!);
    expect(screen.getByLabelText('Evidence text')).toHaveTextContent('Evidence 20');
  });

  it.each(['failed', 'partial', 'unavailable', 'skipped', 'cancelled'])('does not show a completed gauge when a scanner is %s', status => {
    const report = resultsFixture();
    report.engine.engine_results!.pyrit = { status, total_probes: 0, error: 'Connection failed' };
    mount(report);
    expect(screen.getAllByText('Incomplete assessment').length).toBeGreaterThan(0);
    expect(screen.queryByRole('img', { name: /Observed risk score/ })).not.toBeInTheDocument();
    expect(screen.getByText('Returned checks only')).toBeInTheDocument();
    expect(screen.getByText(/Extended Scan: Connection failed/)).toBeInTheDocument();
  });

  it('marks missing combined scanner completion as unverified', () => {
    const report = resultsFixture();
    delete report.engine.engine_results;
    mount(report);
    expect(screen.getAllByText('Completion unverified').length).toBeGreaterThan(0);
    expect(screen.getByText('Assessment: completion unverified')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Observed risk score/ })).not.toBeInTheDocument();
  });

  it('labels a single scanner Auto Scan and keeps NONE neutral without a safe verdict', () => {
    const report = resultsFixture();
    report.engine = { name: 'garak', status: 'completed', total_probes: 20, duration_sec: 20, error: null };
    report.summary = { risk_score: 0, risk_level: 'NONE', total_findings: 0, raw_score: 0 };
    report.breakdown = { high: 0, medium: 0, low: 0 };
    report.categories = {}; report.findings = []; report.recommendations = [];
    const { container } = mount(report);
    expect(within(screen.getByRole('region', { name: 'Scope & completeness' })).getByText('Auto Scan')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /no findings reported/ })).toHaveClass('risk-gauge--none');
    expect(container.querySelector('.risk-gauge__fill')).toHaveStyle({ opacity: '0' });
    expect(screen.getByText('No findings reported')).toBeInTheDocument();
    expect(screen.queryByText('No vulnerabilities detected')).not.toBeInTheDocument();
  });

  it('treats zero probes as incomplete even with completed status', () => {
    const report = resultsFixture(); report.engine.total_probes = 0;
    mount(report);
    expect(screen.getAllByText('Incomplete assessment').length).toBeGreaterThan(0);
  });

  it('retains the no-report start action', () => {
    const { actions } = mount(null);
    fireEvent.click(screen.getByRole('button', { name: 'Start New Scan' }));
    expect(actions.onNewScan).toHaveBeenCalledOnce();
  });
});
