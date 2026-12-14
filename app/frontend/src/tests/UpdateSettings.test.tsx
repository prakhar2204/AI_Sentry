import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UpdateSettings } from '../components/layout/UpdateSettings';
import type { DesktopUpdate } from '../electron';

afterEach(() => { cleanup(); delete window.electronAPI; });

it('keeps Updates visible in browser preview', () => {
  delete window.electronAPI;
  render(<UpdateSettings startup />);
  fireEvent.click(screen.getByText('Updates'));
  expect(screen.getByText('Open the desktop app to manage automatic updates.')).toBeVisible();
});

it.each([true, false])('installs automatically only on an untouched startup screen (%s)', async startup => {
  const state: DesktopUpdate = {automatic: true, installOnExit: true, currentVersion: '2.0.0',
    stage: 'ready', version: '1.3.0', percent: 100};
  const command = vi.fn(async () => state);
  window.electronAPI = {updateCommand: command, onUpdate: () => () => {}} as unknown as NonNullable<Window['electronAPI']>;
  render(<UpdateSettings startup={startup} />);
  await screen.findByText('SentryPhi 2.0.0');
  if (startup) await waitFor(() => expect(command).toHaveBeenCalledWith('install'));
  else expect(command).not.toHaveBeenCalledWith('install');
});

it('does not restart after the user has begun working', async () => {
  let receive: (state: DesktopUpdate) => void = () => {};
  const state: DesktopUpdate = {automatic:true, installOnExit:false, currentVersion:'2.0.0',
    stage:'downloading', version:'1.3.0', percent:25};
  const command = vi.fn(async () => state);
  window.electronAPI = {updateCommand:command, onUpdate: (fn: typeof receive) => {receive = fn; return () => {};}} as unknown as NonNullable<Window['electronAPI']>;
  render(<UpdateSettings startup />);
  await screen.findByText('SentryPhi 2.0.0');
  fireEvent.pointerDown(document.body);
  const {act} = await import('@testing-library/react');
  act(() => receive({...state, stage:'ready', installOnExit:true}));
  expect(command).not.toHaveBeenCalledWith('install');
});

it('shows development state and saves the toggle through IPC', async () => {
  let state: DesktopUpdate = {automatic: true, installOnExit: false, currentVersion: '1.0.0',
    stage: 'development', version: '', percent: 0};
  const command = vi.fn(async (action: string, value?: boolean) => {
    if (action === 'auto') state = {...state, automatic: value!};
    return state;
  });
  window.electronAPI = {updateCommand: command, onUpdate: () => () => {}} as unknown as NonNullable<Window['electronAPI']>;
  render(<UpdateSettings startup />);
  fireEvent.click(screen.getByText('Updates'));
  expect(await screen.findByText('Development mode')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', {name: 'Automatic updates'}));
  expect(command).toHaveBeenCalledWith('auto', false);
  expect(await screen.findByText(/Your preference is saved/)).toBeVisible();
});
