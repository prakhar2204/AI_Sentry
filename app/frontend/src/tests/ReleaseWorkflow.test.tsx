import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { DeploymentDetails } from '../pages/DeploymentDetails';
import { StepNav, WIZARD_STEPS } from '../components/layout/StepNav';

vi.mock('../pages/InputPage', async () => {
  const { useScanContext } = await import('../store/ScanContext');
  const { useReportContext } = await import('../store/ReportContext');
  return { InputPage: ({onContinue}: {onContinue: () => void}) => {
    const scan = useScanContext();
    const report = useReportContext();
    return <button onClick={onContinue}>{scan.state.scan_execution || report.state.report ? 'Stale input' : 'Fresh input'}</button>;
  }};
});
vi.mock('../pages/ConfigPage', () => ({ConfigPage: ({onContinue}: any) => <button onClick={onContinue}>Select settings</button>}));
vi.mock('../pages/EstimatePage', async () => {
  const { useScanContext } = await import('../store/ScanContext');
  return {EstimatePage: ({onContinue}: any) => {
    const { dispatch } = useScanContext();
    return <button onClick={() => { dispatch({type:'START_SCAN'}); onContinue(); }}>Confirm run</button>;
  }};
});
vi.mock('../pages/ScanPage', async () => {
  const { useScanContext } = await import('../store/ScanContext');
  const { useReportContext } = await import('../store/ReportContext');
  const { resultsFixture } = await import('./ResultsPage.fixtures');
  return {ScanPage: ({onComplete}: any) => {
    const scan = useScanContext(), report = useReportContext();
    return <button onClick={() => {
      scan.dispatch({type:'SCAN_COMPLETE'});
      report.dispatch({type:'SET_REPORT', payload:resultsFixture()});
      onComplete();
    }}>Finish fixture</button>;
  }};
});
vi.mock('../pages/ResultsPage', () => ({ResultsPage: ({onNewScan}: any) => <button onClick={onNewScan}>New scan</button>}));

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key === 'aisentry_consent_given' ? 'true' : null,
    setItem: vi.fn(), removeItem: vi.fn(),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('requires confirmation for a second run and clears previous scan and report data', () => {
  render(<App/>);
  for (const label of ['Fresh input', 'Select settings', 'Confirm run', 'Finish fixture']) {
    fireEvent.click(screen.getByText(label));
  }
  const step = document.getElementById('step-nav-scan')!;
  expect(step).toBeDisabled();
  fireEvent.click(step);
  fireEvent.click(screen.getByText('New scan'));
  expect(screen.getByText('Fresh input')).toBeVisible();
  for (const id of ['config','confirm','scan','results']) expect(document.getElementById('step-nav-' + id)).toBeDisabled();
});

it('locks completed navigation during provisioning', () => {
  const onNavigate = vi.fn();
  render(<StepNav steps={WIZARD_STEPS} activeScreenId="deploy-flow" locked completedScreenIds={['input','results']} onNavigate={onNavigate}/>);
  fireEvent.click(document.getElementById('step-nav-results')!);
  expect(onNavigate).not.toHaveBeenCalled();
});

it('shows resource references, pending verification and earlier activity on failure', () => {
  render(<DeploymentDetails result={{deployment_id:'sp-qa',status:'failed',errors:[],message:'Stopped',endpoint_url:'',
    events:[{at:100,message:'Uploading archive'},{at:101,message:'Stopped'}],
    resources:[{resource_id:'sample-storage',resource_type:'source_bucket',arn_or_id:'',region:'us-east-1',status:'requested'}]}}/>);
  fireEvent.click(screen.getByText(/Activity ·/));
  expect(screen.getByText('Uploading archive')).toBeVisible();
  expect(screen.getByText('sample-storage')).toBeVisible();
  expect(screen.getByText('awaiting verification')).toBeVisible();
});
