import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConfigPage } from '../pages/ConfigPage';
import { SCAN_ACTIONS } from '../store/actions';
const { dispatch } = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock('../store/ScanContext', () => ({useScanContext: () => ({dispatch, state: {
  target: 'http://localhost:8000', mode: 'api', engine: 'auto',
  scan_strategy:'manual', categories:['prompt_injection'], scan_depth:'quick',
  manifest_file:null, manifest_config:null,
}})}));

describe('scan mode configuration', () => {
  it('sends both for Full Scan while keeping category selection independent', () => {
    dispatch.mockClear();
    const proceed = vi.fn();
    render(<ConfigPage onContinue={proceed} onBack={vi.fn()} />);
    expect(screen.getByRole('radio', {name:'Auto Scan'})).toBeChecked();
    fireEvent.click(screen.getByRole('radio', {name:'Full Scan'}));
    fireEvent.click(screen.getByRole('button', {name:'Continue'}));
    expect(dispatch).toHaveBeenCalledWith({type:SCAN_ACTIONS.SET_ENGINE, payload:'both'});
    expect(proceed).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toMatch(/garak|pyrit/i);
  });
});
