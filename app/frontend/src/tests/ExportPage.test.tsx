import React, { useEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ExportPage } from '../pages/ExportPage';
import { ReportProvider, useReportContext } from '../store/ReportContext';
import { REPORT_ACTIONS } from '../store/actions';
import { resultsFixture } from './ResultsPage.fixtures';

afterEach(() => { cleanup(); delete window.electronAPI; });

function mount(exportReport: ReturnType<typeof vi.fn>) {
  window.electronAPI = {isElectron:true, exportReport} as unknown as NonNullable<Window['electronAPI']>;
  function Harness() {
    const {dispatch} = useReportContext();
    useEffect(() => {dispatch({type:REPORT_ACTIONS.SET_REPORT, payload:resultsFixture()});}, [dispatch]);
    return <ExportPage onBackToResults={() => {}} onProceedToDeploy={() => {}} />;
  }
  return render(<ReportProvider><Harness /></ReportProvider>);
}

it('loads after an initially empty report and sends the canonical report to the PDF renderer', async () => {
  const save = vi.fn(async () => ({saved:true,filePath:'C:/reports/assessment.pdf'}));
  mount(save);
  fireEvent.click(await screen.findByRole('button', {name:'Download report as PDF'}));
  await waitFor(() => expect(save).toHaveBeenCalledWith(resultsFixture(), 'pdf'));
  expect(await screen.findByText('C:/reports/assessment.pdf')).toBeVisible();
});

it('shows backend export errors even when no file path is returned', async () => {
  mount(vi.fn(async () => ({saved:false,error:'Destination is open in another program'})));
  fireEvent.click(await screen.findByRole('button', {name:'Download report as PDF'}));
  expect(await screen.findByText('Export failed: Destination is open in another program')).toBeVisible();
});

it('treats a cancelled save as cancellation without a success or error notice', async () => {
  const save = vi.fn(async () => ({saved:false}));
  mount(save);
  fireEvent.click(await screen.findByRole('button', {name:'Download report as PDF'}));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole('button', {name:'Download report as PDF'})).not.toBeDisabled());
  expect(screen.queryByText(/Export failed:/)).not.toBeInTheDocument();
  expect(document.getElementById('export-success-banner')).toBeNull();
});
