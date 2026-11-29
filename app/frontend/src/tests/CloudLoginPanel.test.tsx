import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudLoginPanel } from '../components/deploy/CloudLoginPanel';

const identity = { provider: 'aws', account: '123456789012', identity: 'arn:aws:iam::123456789012:user/test', region: 'us-east-1', profile: 'sentryphi-console' };
const ready = { provider: 'aws', available: true, implemented: true, code: 'READY', message: 'AWS CLI is ready' };
let command: ReturnType<typeof vi.fn>;
beforeEach(() => {
  command = vi.fn(async ({ action }) => ({ ok: true, result: action === 'check_cli' ? ready : identity }));
  window.electronAPI = { cloudAuth: command, onCloudAuthProgress: vi.fn(() => () => {}), openExternal: vi.fn() } as any;
});

describe('current browser cloud sign-in', () => {
  it('does not automatically log in and requires identity/account/region confirmation', async () => {
    const confirmed = vi.fn();
    render(<CloudLoginPanel provider="aws" onConfirmed={confirmed} onBack={() => {}} />);
    expect(screen.getByText(/no CLI installation needed/)).toBeInTheDocument();
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    await screen.findByText(identity.identity);
    expect(screen.getByText(identity.account)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm account and continue' })).toBeDisabled();
    expect(confirmed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Use this account and region for deployment'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm account and continue' }));
    await waitFor(() => expect(confirmed).toHaveBeenCalledWith(identity));
    expect(command.mock.calls[command.mock.calls.length - 1]?.[0]).toMatchObject({ action: 'select_scope', options: identity });
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });

  it('cancel invokes the adapter and shows the cancellation result', async () => {
    let finish: (result: any) => void = () => {};
    command.mockImplementation(({ action }) => {
      if (action === 'login') return new Promise(resolve => { finish = resolve; });
      if (action === 'cancel') finish({ ok: false, message: 'Sign-in cancelled' });
      return Promise.resolve({ ok: true, result: ready });
    });
    render(<CloudLoginPanel provider="aws" onConfirmed={() => {}} onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in cancelled');
    expect(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' })).toBeEnabled();
  });

  it('shows browser authentication errors without allowing account confirmation', async () => {
    const confirmed = vi.fn();
    command.mockResolvedValue({ ok:false, message:'Sign-in window closed before authentication completed' });
    render(<CloudLoginPanel provider="aws" onConfirmed={confirmed} onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', {name:'Sign in with AWS (opens browser)'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in window closed');
    expect(screen.queryByRole('button', {name:'Confirm account and continue'})).toBeNull();
    expect(confirmed).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledWith({provider:'aws',action:'login',options:{region:'us-east-1'}});
  });

  it('does not continue when the identity expires during confirmation', async () => {
    const confirmed = vi.fn();
    command.mockImplementation(async ({ action }) => action === 'select_scope'
      ? { ok: false, message: 'Session expired; sign in again' }
      : { ok: true, result: action === 'check_cli' ? ready : identity });
    render(<CloudLoginPanel provider="aws" onConfirmed={confirmed} onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    await screen.findByText(identity.identity);
    fireEvent.click(screen.getByLabelText('Use this account and region for deployment'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm account and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Session expired');
    expect(confirmed).not.toHaveBeenCalled();
  });

  it('unmounting an active sign-in cancels it', async () => {
    command.mockImplementation(({ action }) => action === 'login' ? new Promise(() => {}) : Promise.resolve({ ok: true, result: ready }));
    const view = render(<CloudLoginPanel provider="aws" onConfirmed={() => {}} onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    view.unmount();
    expect(command).toHaveBeenLastCalledWith({ provider: 'aws', action: 'cancel', options: {} });
  });
});
